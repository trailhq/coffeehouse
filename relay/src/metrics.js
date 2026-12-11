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

// The install a connection says it is: the id the plugin made for this relay
// ("1." and 22 base64url characters), when the install was made (an ISO 8601
// time) and its time zone (a name, or null when it isn't a real one). Null
// when the id or the time is missing or malformed: that connection is counted
// by seat only.
const INSTALL_ID = /^1\.[A-Za-z0-9_-]{22}$/;
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

export function installFrom(params) {
  const id = params.get("install");
  const installedAt = params.get("installed_at");
  if (!id || !INSTALL_ID.test(id) || !installedAt || !ISO_TIME.test(installedAt) || Number.isNaN(Date.parse(installedAt))) return null;
  const tz = params.get("installed_tz");
  return { id, installedAt: new Date(Date.parse(installedAt)).toISOString(), timezone: isTimeZone(tz) ? tz : null };
}

// A time zone name the runtime knows, such as America/Los_Angeles.
export function isTimeZone(tz) {
  if (typeof tz !== "string" || !tz || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

// The person's own calendar date at a moment: YYYY-MM-DD in their time zone,
// or in UTC when it isn't known.
export function localDate(iso, tz) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz || "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
}

// The P0 events: the only ones the relay stores. A message is sent by the
// person (with their yes) or automatically; only the person's is usage.
const P0_EVENTS = new Set(["install_init", "message_sent"]);
const SENT_BY = new Set(["person", "automatic"]);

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

  // A P0 event from an install: install_init (once per install, however
  // often it connects) or message_sent, with who sent it (person or automatic).
  // Stored with both clocks. An event time more than a day ahead of the
  // relay's is a wrong clock, so the relay's time is used instead; a time zone
  // that isn't a real one is stored as none.
  async eventRecorded({ event, install, eventTimestamp, eventTimezone = null, sentBy = null, now = Date.now() }) {
    if (!this.db || !P0_EVENTS.has(event) || typeof install !== "string" || !INSTALL_ID.test(install)) return;
    const received = new Date(now).toISOString();
    const at = typeof eventTimestamp === "string" ? Date.parse(eventTimestamp) : NaN;
    const happened = Number.isNaN(at) || at > now + DAY_MS ? received : new Date(at).toISOString();
    await this.db
      .prepare(
        `INSERT INTO events (event, install_id, event_timestamp, event_timezone, received_timestamp, sent_by) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT DO NOTHING`,
      )
      .bind(event, install, happened, isTimeZone(eventTimezone) ? eventTimezone : null, received, event === "message_sent" && SENT_BY.has(sentBy) ? sentBy : null)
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

    return {
      asOf: today,
      note: "A seat is a name in a room; one person in three rooms is three seats.",
      activeSeats: { day: dau, week: wau, month: mau, stickiness: mau ? Math.round((dau / mau) * 100) / 100 : 0 },
      totals,
      daily,
      retention,
      funnel: await this.funnel(today, all),
    };
  }

  // D0 Install, D0 Usage and D1 Usage, one entry per install day of the last
  // 30, newest first. Days are each person's own calendar: an install's D0 is
  // the local date of its install_init, and a message the person sent
  // (sent_by person) counts on the local date it was sent. D1 is blank until
  // that day has come.
  async funnel(today, all) {
    const from = addDays(today, -29);
    const since = `${addDays(from, -1)}T00:00:00.000Z`; // a day early, for time zones ahead of UTC
    const installs = await all(
      `SELECT install_id, event_timestamp, event_timezone FROM events WHERE event = 'install_init' AND event_timestamp >= ?`,
      since,
    );
    const sends = await all(
      `SELECT install_id, event_timestamp, event_timezone FROM events WHERE event = 'message_sent' AND sent_by = 'person' AND event_timestamp >= ?`,
      since,
    );
    const d0 = new Map();
    for (const i of installs) {
      const day = localDate(i.event_timestamp, i.event_timezone);
      if (day >= from && day <= today) d0.set(i.install_id, { day, tz: i.event_timezone });
    }
    const used = new Map();
    for (const s of sends) {
      const install = d0.get(s.install_id);
      if (!install) continue;
      if (!used.has(s.install_id)) used.set(s.install_id, new Set());
      used.get(s.install_id).add(localDate(s.event_timestamp, s.event_timezone ?? install.tz));
    }
    const cohorts = new Map();
    for (const [id, { day }] of d0) {
      if (!cohorts.has(day)) cohorts.set(day, []);
      cohorts.get(day).push(id);
    }
    const rate = (a, b) => (a == null || b === 0 ? null : Math.round((a / b) * 100) / 100);
    return [...cohorts.keys()]
      .sort((a, b) => (a < b ? 1 : -1))
      .map((cohort) => {
        const ids = cohorts.get(cohort);
        const on = (day) => ids.filter((id) => used.get(id)?.has(day)).length;
        const d0Usage = on(cohort);
        const d1 = addDays(cohort, 1);
        const d1Usage = d1 > today ? null : on(d1);
        return { cohort, installs: ids.length, d0Usage, d1Usage, d0Rate: rate(d0Usage, ids.length), d1Rate: rate(d1Usage, ids.length) };
      });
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
