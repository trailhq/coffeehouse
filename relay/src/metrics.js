// Usage counts: how many rooms are made and used, how many seats are active
// each day, messages per day, retention and badge views. Off unless a
// deployment binds a D1 database as METRICS (see wrangler.jsonc and
// migrations/); with no binding every call is a no-op.
//
// What's kept is what the relay already sees, and less: rooms and seats are
// stored as hashes, never the room id or the name, and messages are counted,
// never read (they're end-to-end encrypted anyway). A seat is a name in a
// room, so one person in three rooms is three seats; the relay can't link
// them, by design.
//
// A client that connects with count=0 is left out entirely (see index.js);
// the plugin sends that for anyone who opted out.
//
//   GET /metrics   Authorization: Bearer <METRICS_TOKEN>   -> report()

import { safeEqual, sha256 } from "./protocol.js";

const DAY_MS = 24 * 60 * 60 * 1000;

export function utcDay(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

export function addDays(day, n) {
  return utcDay(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS);
}

// Room ids are 96 random bits, so their hash can't be reversed to find a
// room; the seat hash adds the name's skeleton, so a name can't be looked up
// without knowing the room.
async function roomHash(room) {
  return (await sha256(`room\n${room}`)).slice(0, 22);
}

async function seatHash(room, skeleton) {
  return (await sha256(`seat\n${room}\n${skeleton}`)).slice(0, 22);
}

export class Metrics {
  constructor(db) {
    this.db = db ?? null;
  }

  get enabled() {
    return this.db !== null;
  }

  async roomCreated(room, now = Date.now()) {
    if (!this.db) return;
    await this.db
      .prepare(
        `INSERT INTO room_days (day, room, created) VALUES (?, ?, 1)
         ON CONFLICT (day, room) DO UPDATE SET created = 1`,
      )
      .bind(utcDay(now), await roomHash(room))
      .run();
  }

  // A seat connected (messages = 0) or sent a message (messages = 1).
  async seatActive(room, skeleton, { messages = 0, now = Date.now() } = {}) {
    if (!this.db) return;
    await this.db
      .prepare(
        `INSERT INTO seat_days (day, room, seat, messages) VALUES (?, ?, ?, ?)
         ON CONFLICT (day, room, seat) DO UPDATE SET messages = messages + excluded.messages`,
      )
      .bind(utcDay(now), await roomHash(room), await seatHash(room, skeleton), messages)
      .run();
  }

  async badgeViewed(room, now = Date.now()) {
    if (!this.db) return;
    await this.db
      .prepare(
        `INSERT INTO room_days (day, room, badge_views) VALUES (?, ?, 1)
         ON CONFLICT (day, room) DO UPDATE SET badge_views = badge_views + 1`,
      )
      .bind(utcDay(now), await roomHash(room))
      .run();
  }

  // The numbers as of `today` (a UTC YYYY-MM-DD): active seats over 1, 7 and
  // 30 days, a 30-day daily series, and weekly retention by first-seen week.
  // Sessions connect by themselves, so "active" alone overstates use: each
  // count of active seats has a matching count of seats that sent something.
  async report(today = utcDay(Date.now())) {
    if (!this.db) throw new Error("metrics are off: bind a D1 database as METRICS");
    const all = async (sql, ...args) => (await this.db.prepare(sql).bind(...args).all()).results;
    const distinctSince = async (what, from) =>
      (await all(`SELECT COUNT(DISTINCT ${what}) AS n FROM seat_days WHERE day >= ? AND day <= ?`, from, today))[0].n;

    // Seats that sent at least one message in the window, not only connected.
    const sendingSince = async (from) =>
      (
        await all(
          `SELECT COUNT(*) AS n FROM (SELECT seat FROM seat_days WHERE day >= ? AND day <= ?
           GROUP BY seat HAVING SUM(messages) > 0)`,
          from,
          today,
        )
      )[0].n;

    const dau = await distinctSince("seat", today);
    const wau = await distinctSince("seat", addDays(today, -6));
    const mau = await distinctSince("seat", addDays(today, -29));
    const sendingDau = await sendingSince(today);
    const sendingWau = await sendingSince(addDays(today, -6));
    const sendingMau = await sendingSince(addDays(today, -29));

    const from = addDays(today, -29);
    const seatRows = await all(
      `SELECT day, COUNT(*) AS seats, SUM(messages > 0) AS sending, COUNT(DISTINCT room) AS rooms,
              SUM(messages) AS messages
       FROM seat_days WHERE day >= ? AND day <= ? GROUP BY day`,
      from,
      today,
    );
    const roomRows = await all(
      `SELECT day, SUM(created) AS created, SUM(badge_views) AS badge_views
       FROM room_days WHERE day >= ? AND day <= ? GROUP BY day`,
      from,
      today,
    );
    const daily = [];
    for (let d = from; d <= today; d = addDays(d, 1)) {
      const s = seatRows.find((r) => r.day === d);
      const r = roomRows.find((x) => x.day === d);
      daily.push({
        day: d,
        activeSeats: s?.seats ?? 0,
        sendingSeats: s?.sending ?? 0,
        activeRooms: s?.rooms ?? 0,
        messages: s?.messages ?? 0,
        roomsCreated: r?.created ?? 0,
        badgeViews: r?.badge_views ?? 0,
      });
    }

    // Cohort = the Monday of the week a seat was first seen; week n = seats
    // from that cohort active n whole weeks after their first day.
    const cohortRows = await all(
      `WITH firsts AS (SELECT seat, MIN(day) AS first FROM seat_days GROUP BY seat)
       SELECT date(f.first, '-' || ((CAST(strftime('%w', f.first) AS INTEGER) + 6) % 7) || ' days') AS cohort,
              CAST((julianday(s.day) - julianday(f.first)) / 7 AS INTEGER) AS week,
              COUNT(DISTINCT s.seat) AS seats
       FROM seat_days s JOIN firsts f ON f.seat = s.seat
       WHERE s.day <= ?
       GROUP BY cohort, week ORDER BY cohort, week`,
      today,
    );
    const retention = [];
    for (const row of cohortRows) {
      let c = retention.find((x) => x.cohort === row.cohort);
      if (!c) retention.push((c = { cohort: row.cohort, seats: 0, activeByWeek: [] }));
      while (c.activeByWeek.length < row.week) c.activeByWeek.push(0);
      c.activeByWeek[row.week] = row.seats;
      if (row.week === 0) c.seats = row.seats;
    }

    const totals = (
      await all(
        `SELECT (SELECT COUNT(DISTINCT room) FROM (SELECT room FROM seat_days UNION SELECT room FROM room_days WHERE created = 1)) AS rooms,
                (SELECT COUNT(DISTINCT seat) FROM seat_days) AS seats,
                (SELECT COUNT(*) FROM (SELECT seat FROM seat_days GROUP BY seat HAVING SUM(messages) > 0)) AS sendingSeats,
                (SELECT COALESCE(SUM(messages), 0) FROM seat_days) AS messages`,
      )
    )[0];

    return {
      asOf: today,
      note:
        "A seat is a name in a room; one person in three rooms is three seats. " +
        "Active seats connected (sessions connect by themselves); sending seats also sent a message.",
      activeSeats: { day: dau, week: wau, month: mau, stickiness: mau ? Math.round((dau / mau) * 100) / 100 : 0 },
      sendingSeats: {
        day: sendingDau,
        week: sendingWau,
        month: sendingMau,
        stickiness: sendingMau ? Math.round((sendingDau / sendingMau) * 100) / 100 : 0,
      },
      totals,
      daily,
      retention,
    };
  }
}

// GET /metrics. 404 when metrics are off or no METRICS_TOKEN is set, so a
// deployment without them doesn't advertise the route.
export async function metricsResponse(request, env) {
  const token = env.METRICS_TOKEN;
  if (!env.METRICS || !token) return new Response("not found", { status: 404 });
  const given = (request.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!safeEqual(await sha256(given), await sha256(token))) {
    return new Response("wrong metrics token", { status: 401 });
  }
  const url = new URL(request.url);
  const asOf = url.searchParams.get("asOf");
  if (asOf && !/^\d{4}-\d{2}-\d{2}$/.test(asOf)) return new Response("asOf must be YYYY-MM-DD", { status: 400 });
  return Response.json(await new Metrics(env.METRICS).report(asOf ?? undefined), {
    headers: { "Cache-Control": "no-store" },
  });
}
