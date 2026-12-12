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
// Time to first pull request: a session, in a room or not, tells the relay
// once how many minutes passed from its first prompt to its first pull
// request, and whether it was in a room then. That's all it sends: no room,
// name, repo or link, and nothing that ties one report to another. A client
// that opted out sends none.
//
//   GET  /metrics      Authorization: Bearer <METRICS_TOKEN>   -> report()
//   POST /metrics/pr   { minutes, inRoom }                     -> 204 (prResponse)

import { safeEqual, sha256 } from "./protocol.js";

const DAY_MS = 24 * 60 * 60 * 1000;

// The most minutes a report may give: a week. A session open longer than
// that reports a week (the plugin caps it), so the table stays small and an
// outlier can't skew an average without bound.
export const MAX_PR_MINUTES = 7 * 24 * 60;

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

  // A session opened its first pull request `minutes` after its first
  // prompt, in a room or not.
  async prOpened({ minutes, inRoom }, now = Date.now()) {
    if (!this.db) return;
    await this.db
      .prepare(
        `INSERT INTO pr_days (day, in_room, minutes, prs) VALUES (?, ?, ?, 1)
         ON CONFLICT (day, in_room, minutes) DO UPDATE SET prs = prs + 1`,
      )
      .bind(utcDay(now), inRoom ? 1 : 0, minutes)
      .run();
  }

  // The numbers as of `today` (a UTC YYYY-MM-DD): active seats over 1, 7 and
  // 30 days, a 30-day daily series, and weekly retention by first-seen week.
  async report(today = utcDay(Date.now())) {
    if (!this.db) throw new Error("metrics are off: bind a D1 database as METRICS");
    const all = async (sql, ...args) => (await this.db.prepare(sql).bind(...args).all()).results;
    const distinctSince = async (what, from) =>
      (await all(`SELECT COUNT(DISTINCT ${what}) AS n FROM seat_days WHERE day >= ? AND day <= ?`, from, today))[0].n;

    const dau = await distinctSince("seat", today);
    const wau = await distinctSince("seat", addDays(today, -6));
    const mau = await distinctSince("seat", addDays(today, -29));

    const from = addDays(today, -29);
    const seatRows = await all(
      `SELECT day, COUNT(*) AS seats, COUNT(DISTINCT room) AS rooms, SUM(messages) AS messages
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
                (SELECT COALESCE(SUM(messages), 0) FROM seat_days) AS messages`,
      )
    )[0];

    // Time to first PR over the 30 days, in a room and not: how many
    // sessions, and the median minutes.
    const prRows = await all(
      `SELECT in_room, minutes, SUM(prs) AS prs FROM pr_days WHERE day >= ? AND day <= ?
       GROUP BY in_room, minutes ORDER BY in_room, minutes`,
      from,
      today,
    );
    const timeToPr = {
      note: "Sent by plugins without signing in, so anyone can add to it: a rough figure, not a measurement.",
      inRoom: prSummary(prRows.filter((r) => r.in_room === 1)),
      notInRoom: prSummary(prRows.filter((r) => r.in_room === 0)),
    };

    return {
      asOf: today,
      note: "A seat is a name in a room; one person in three rooms is three seats.",
      activeSeats: { day: dau, week: wau, month: mau, stickiness: mau ? Math.round((dau / mau) * 100) / 100 : 0 },
      totals,
      daily,
      retention,
      timeToPr,
    };
  }
}

// { prs, medianMinutes } from rows of { minutes, prs } sorted by minutes.
function prSummary(rows) {
  const prs = rows.reduce((n, r) => n + r.prs, 0);
  if (!prs) return { prs: 0, medianMinutes: null };
  let seen = 0;
  for (const r of rows) {
    seen += r.prs;
    if (seen * 2 >= prs) return { prs, medianMinutes: r.minutes };
  }
}

// A time-to-PR report as the plugin sends it, or null when it isn't one:
// whole minutes from 0 to MAX_PR_MINUTES and a boolean, nothing else.
export function parsePrReport(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const keys = Object.keys(body);
  if (keys.length !== 2 || !keys.includes("minutes") || !keys.includes("inRoom")) return null;
  const { minutes, inRoom } = body;
  if (!Number.isInteger(minutes) || minutes < 0 || minutes > MAX_PR_MINUTES || typeof inRoom !== "boolean") return null;
  return { minutes, inRoom };
}

// POST /metrics/pr. 404 when metrics are off, so a deployment without them
// doesn't advertise the route; the caller rate-limits it per address first.
//
// Anyone can call it: a report needs no sign-in, since sessions outside a room
// have none to give. So the figure it feeds can be skewed, and the report says
// so where it shows it. The body is a few bytes; a longer one is refused before
// it is read, by its Content-Length, and again by what arrives.
export async function prResponse(request, env) {
  if (!env.METRICS) return new Response("not found", { status: 404 });
  const declared = Number(request.headers.get("Content-Length") ?? 0);
  if (!Number.isFinite(declared) || declared > 200) return new Response("too long", { status: 413 });
  const text = await request.text().catch(() => "");
  if (text.length > 200) return new Response("too long", { status: 413 });
  let report = null;
  try {
    report = parsePrReport(JSON.parse(text));
  } catch {}
  if (!report) return new Response("expected { minutes, inRoom }", { status: 400 });
  await new Metrics(env.METRICS).prOpened(report);
  return new Response(null, { status: 204 });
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
