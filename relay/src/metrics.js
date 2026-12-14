// Usage counts: how many rooms are made and used, how many seats are active
// each day, messages per day, retention and badge views. Off unless a
// deployment binds a D1 database as METRICS (see wrangler.jsonc and
// migrations/); with no binding every call is a no-op.
//
// What's kept is what the relay already sees, and less: rooms and seats are
// stored as hashes, never the room id or the name, and messages are counted,
// never read (they're end-to-end encrypted anyway). A seat is a name in a
// room, so one person in three rooms is three seats.
//
// Installs count people rather than names: an install is one Coffeehouse
// folder on one machine, under an id the plugin made for this relay alone.
// Its P0 events (migrations/0002_events.sql) say which agents and versions it
// runs and which coffeehouses and rooms it started, joined and sent in, by
// the same hashes, so the counts can link one install's coffeehouses. Never a
// name, a room id or message text. The relay works each event out from what
// its connections already carry: nothing is sent to it for the counts alone,
// so an install no relay of its own connects to is counted by none.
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

// A room inside a coffeehouse: its id is only unique within the coffeehouse,
// so the hash takes both.
async function innerRoomHash(house, rid) {
  return (await sha256(`room\n${house}\n${rid}`)).slice(0, 22);
}

async function seatHash(room, skeleton) {
  return (await sha256(`seat\n${room}\n${skeleton}`)).slice(0, 22);
}

// The install a connection says it is: the id the plugin made for this relay
// ("1." and 22 base64url characters), when the install was made (an ISO 8601
// time) and its time zone (a name, or null when it isn't a real one), with
// the agent and plugin version on this connection when they're ones the
// counts know. Null when the id or the time is missing or malformed: that
// connection is counted by seat only.
const INSTALL_ID = /^1\.[A-Za-z0-9_-]{22}$/;
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

export function installFrom(params) {
  const id = params.get("install");
  const installedAt = params.get("installed_at");
  if (!id || !INSTALL_ID.test(id) || !installedAt || !ISO_TIME.test(installedAt) || Number.isNaN(Date.parse(installedAt))) return null;
  const tz = params.get("installed_tz");
  // The connection's own time zone (tz), for what the relay sees for itself:
  // a person who moved since installing is on their new calendar.
  const now = params.get("tz");
  const agent = params.get("agent");
  const version = params.get("version");
  return {
    id,
    installedAt: new Date(Date.parse(installedAt)).toISOString(),
    timezone: isTimeZone(tz) ? tz : null,
    ...(isTimeZone(now) && { currentTimezone: now }),
    ...(AGENTS.has(agent) && { agent }),
    ...(VERSION.test(version ?? "") && { version }),
  };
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

// 0.1.9 before 0.1.10: number parts as numbers, anything else as text.
function compareVersions(a, b) {
  const pa = a.split(/[.+-]/);
  const pb = b.split(/[.+-]/);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? "";
    const y = pb[i] ?? "";
    if (x === y) continue;
    const nx = /^\d+$/.test(x) ? Number(x) : NaN;
    const ny = /^\d+$/.test(y) ? Number(y) : NaN;
    if (!Number.isNaN(nx) && !Number.isNaN(ny)) return nx - ny;
    return x < y ? -1 : 1;
  }
  return 0;
}

// The person's own calendar date at a moment: YYYY-MM-DD in their time zone,
// or in UTC when it isn't known.
export function localDate(iso, tz) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz || "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
}

const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
const lagOf = (days) => (days <= 0 ? "lag_0" : days === 1 ? "lag_1" : days <= 3 ? "lag_2_3" : days <= 7 ? "lag_4_7" : "lag_8_plus");

// When the relay began counting: its first event, the one with the lowest
// rowid (events are only ever added).
async function countingStarted(all) {
  return (await all("SELECT received_timestamp FROM events ORDER BY rowid LIMIT 1"))[0]?.received_timestamp ?? null;
}

// Whether an install's first message on this relay is its first at all: it
// arrived new, and was installed (by its own calendar) on or after the day
// the relay began counting. One that arrived as a member came under a name
// already in the coffeehouse, so its person was there before it (see
// installSeen); one made earlier may have sent messages the relay never saw;
// and one the relay never saw installed may be from before install ids.
function mayBeNew(install, started) {
  if (install.arrived_as === "member" || !install.installed_at || !started) return false;
  return localDate(install.installed_at, install.installed_tz) >= localDate(started, install.installed_tz);
}

// An install's D0: the local date of its first message of its own, or null
// for one whose first message the relay can't know (see mayBeNew).
function newUserDay(install, started) {
  return install.first_usage_at && mayBeNew(install, started) ? localDate(install.first_usage_at, install.first_usage_tz) : null;
}

// The P0 events: the only ones the relay stores. A message is sent by the
// person (with their yes) or automatically; only the person's is usage.
const P0_EVENTS = new Set(["install_init", "plugin_installed", "plugin_updated", "house_created", "room_joined", "room_created", "message_sent"]);
const SENT_BY = new Set(["person", "automatic"]);
const ARRIVALS = new Set(["new", "member"]);
const AGENTS = new Set(["claude-code", "codex", "grok", "other"]);
const VISIBILITIES = new Set(["public", "private"]);
const VERSION = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,31}$/;
// Events that happen in a coffeehouse, and those in one of its rooms.
const IN_A_HOUSE = new Set(["house_created", "room_joined", "room_created", "message_sent"]);
const IN_A_ROOM = new Set(["room_joined", "room_created", "message_sent"]);
const given = (v) => typeof v === "string" && v.length > 0;
const visibility = (v) => (VISIBILITIES.has(v) ? v : null);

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

  // A P0 event from an install, with its own properties and no others:
  // arrived_as (new or member) on install_init, agent (and the version it was
  // first seen on) on plugin_installed, the two versions on plugin_updated (or
  // for a member's install updating from a plugin from before install ids,
  // the agent and the version it runs now), sent_by on
  // message_sent, and the coffeehouse and room on the events that happen in
  // one. Each is kept once (see the migration's indexes), and one missing
  // what makes it that event (plugin_installed without a known agent, say)
  // isn't kept. Stored with both clocks. An event time more than a day ahead
  // of the relay's is a wrong clock, so the relay's time is used instead; a
  // time zone that isn't a real one is stored as none.
  async eventRecorded({ event, install, eventTimestamp, eventTimezone = null, arrivedAs = null, sentBy = null, agent = null, fromVersion = null, toVersion = null, house = null, houseVisibility = null, room = null, roomVisibility = null, now = Date.now() }) {
    if (!this.db || !P0_EVENTS.has(event) || typeof install !== "string" || !INSTALL_ID.test(install)) return;
    const own = { arrived_as: null, sent_by: null, agent: null, from_version: null, to_version: null, house_id: null, house_visibility: null, room_id: null, room_visibility: null };
    if (event === "install_init" && ARRIVALS.has(arrivedAs)) own.arrived_as = arrivedAs;
    if (event === "message_sent") {
      if (SENT_BY.has(sentBy)) own.sent_by = sentBy;
      // The agent it was sent from: its connection's, as the relay saw it.
      if (AGENTS.has(agent)) own.agent = agent;
    }
    if (event === "plugin_installed") {
      if (!AGENTS.has(agent)) return;
      own.agent = agent;
      if (VERSION.test(toVersion ?? "")) own.to_version = toVersion;
    }
    if (event === "plugin_updated") {
      if (!VERSION.test(toVersion ?? "")) return;
      if (fromVersion == null) {
        // From a plugin from before install ids: the agent it was first seen on.
        if (!AGENTS.has(agent)) return;
        own.agent = agent;
      } else if (VERSION.test(fromVersion)) own.from_version = fromVersion;
      else return;
      own.to_version = toVersion;
    }
    if (IN_A_HOUSE.has(event)) {
      if (given(house)) {
        own.house_id = await roomHash(house);
        own.house_visibility = visibility(houseVisibility);
      } else if (event !== "message_sent") return;
    }
    if (IN_A_ROOM.has(event) && own.house_id) {
      if (event === "room_created" && !given(room)) return;
      own.room_id = given(room) ? await innerRoomHash(house, room) : "main";
      own.room_visibility = visibility(roomVisibility);
    }
    const received = new Date(now).toISOString();
    const at = typeof eventTimestamp === "string" ? Date.parse(eventTimestamp) : NaN;
    const happened = Number.isNaN(at) || at > now + DAY_MS ? received : new Date(at).toISOString();
    const columns = Object.keys(own);
    await this.db
      .prepare(
        `INSERT INTO events (event, install_id, event_timestamp, event_timezone, received_timestamp, ${columns.join(", ")})
         VALUES (?, ?, ?, ?, ?, ${columns.map(() => "?").join(", ")})
         ON CONFLICT DO NOTHING`,
      )
      .bind(event, install, happened, isTimeZone(eventTimezone) ? eventTimezone : null, received, ...columns.map((c) => own[c]))
      .run();
  }

  // What a connection's agent and plugin version say about its install: an
  // agent not yet seen on it is its plugin_installed, with the version it was
  // first seen on, and a version newer than any it was seen on is its
  // plugin_updated, from the newest before. An older version is another agent
  // not yet updated: none. Both at the relay's time, in the connection's time
  // zone. A connection from before the agent said what it is (agent null)
  // sets nothing for the versions to start from.
  // An install that arrived as a member (its install_init, stored before this
  // runs) is someone from before install ids updating, not a newcomer
  // installing: its first agent is a plugin_updated with no from_version,
  // never a plugin_installed. An agent it adds later is a plugin_installed.
  async installSeen({ install, agent = null, version = null, eventTimezone = null, now = Date.now() }) {
    if (!this.db || typeof install !== "string" || !INSTALL_ID.test(install)) return;
    const rows = (
      await this.db
        .prepare(
          `SELECT event, agent, to_version, arrived_as FROM events WHERE event = 'install_init' AND install_id = ?
           UNION ALL SELECT event, agent, to_version, arrived_as FROM events WHERE event = 'plugin_installed' AND install_id = ?
           UNION ALL SELECT event, agent, to_version, arrived_as FROM events WHERE event = 'plugin_updated' AND install_id = ?`,
        )
        .bind(install, install, install)
        .all()
    ).results;
    const member = rows.some((e) => e.event === "install_init" && e.arrived_as === "member");
    const seen = rows.filter((e) => e.event !== "install_init");
    const newest = seen
      .map((e) => e.to_version)
      .filter((v) => VERSION.test(v ?? ""))
      .sort(compareVersions)
      .at(-1);
    const running = VERSION.test(version ?? "") ? version : null;
    if (AGENTS.has(agent) && !seen.some((e) => e.agent === agent)) {
      if (!member || seen.length) await this.eventRecorded({ event: "plugin_installed", install, agent, toVersion: running, eventTimezone, now });
      else if (running) await this.eventRecorded({ event: "plugin_updated", install, agent, toVersion: running, eventTimezone, now });
    }
    if (running && newest && compareVersions(running, newest) > 0) {
      await this.eventRecorded({ event: "plugin_updated", install, fromVersion: newest, toVersion: running, eventTimezone, now });
    }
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
      cohorts: await this.cohorts(today, all),
    };
  }

  // The MIS: one row per day from `from` to `to` (YYYY-MM-DD), on each
  // person's own calendar. Users are installs that sent a message of their
  // own that day, and messages are theirs (sent_by person). By agent: each
  // message under the agent it was sent from, so an install that used two
  // agents that day is a user of each (one sent before its connection said
  // its agent counts under the agent its install started with). Then:
  //   d0 to d7, d7_plus  users by days since their first message (d0: new
  //                      users; d7_plus: 8 days or more), and unknown_age for
  //                      an install whose first message the relay can't know
  //                      (see newUserDay). The ages add up to the users.
  //   lag_0 to lag_8_plus  the day's new users by how many days after
  //                      installing they sent their first message (0, 1, 2
  //                      to 3, 4 to 7, 8 or more). They add up to d0.
  //   joined_not_sent    installs that had joined a coffeehouse by the end of
  //                      the day and hadn't sent a message of their own yet.
  // And the day as a D0 day, left-loaded, so each figure sits under the day
  // its people started:
  //   back_d1 to back_d7 of the day's new users, how many sent a message of
  //                      their own exactly n days later;
  //   back_d7_plus       how many sent one on any day 8 or more days later,
  //                      up to `to`.
  //   Each is null while that day is still after `to`.
  async mis(from, to) {
    if (!this.db) throw new Error("metrics are off: bind a D1 database as METRICS");
    const all = async (sql, ...args) => (await this.db.prepare(sql).bind(...args).all()).results;
    const since = `${addDays(from, -1)}T00:00:00.000Z`;
    const until = `${addDays(to, 2)}T00:00:00.000Z`;
    const started = await countingStarted(all);
    // Only the installs these days need: those whose person sent something in
    // them (first message, age, agent), and those that had joined a
    // coffeehouse without sending by then.
    const senders = `SELECT install_id FROM events WHERE event = 'message_sent' AND sent_by = 'person' AND event_timestamp >= ? AND event_timestamp < ?`;
    const installs = new Map();
    for (const i of await all(
      `SELECT install_id, installed_at, installed_tz, arrived_as, first_room_at, first_room_tz, first_usage_at, first_usage_tz FROM installs
       WHERE install_id IN (${senders}) OR (first_room_at IS NOT NULL AND first_room_at < ? AND (first_usage_at IS NULL OR first_usage_at >= ?))`,
      since,
      until,
      until,
      since,
    )) {
      installs.set(i.install_id, { ...i, first: newUserDay(i, started) });
    }
    // A message sent before its connection said its agent is under the agent
    // its install started with (a member's: from its plugin_updated from
    // before install ids), so those installs' first agents are read too.
    const startedWith = new Map();
    for (const a of await all(
      `SELECT install_id, agent FROM events WHERE (event = 'plugin_installed' OR (event = 'plugin_updated' AND from_version IS NULL)) AND install_id IN (${senders} AND agent IS NULL) ORDER BY event_timestamp, rowid`,
      since,
      until,
    )) {
      if (!startedWith.has(a.install_id)) startedWith.set(a.install_id, a.agent);
    }
    const kind = (agent) => (["claude-code", "codex", "grok"].includes(agent) ? agent.replace("-", "_") : "other");
    const sends = await all(
      `SELECT install_id, event_timestamp, event_timezone, agent FROM events WHERE event = 'message_sent' AND sent_by = 'person' AND event_timestamp >= ? AND event_timestamp < ?`,
      since,
      until,
    );
    const days = [];
    for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
    const row = new Map(
      days.map((day) => [
        day,
        {
          day,
          users: 0,
          users_claude_code: 0,
          users_codex: 0,
          users_grok: 0,
          users_other: 0,
          messages: 0,
          messages_claude_code: 0,
          messages_codex: 0,
          messages_grok: 0,
          messages_other: 0,
          lag_0: 0,
          lag_1: 0,
          lag_2_3: 0,
          lag_4_7: 0,
          lag_8_plus: 0,
          joined_not_sent: 0,
          d0: 0,
          d1: 0,
          d2: 0,
          d3: 0,
          d4: 0,
          d5: 0,
          d6: 0,
          d7: 0,
          d7_plus: 0,
          unknown_age: 0,
          ...Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((n) => [`back_d${n}`, addDays(day, n) <= to ? 0 : null])),
          back_d7_plus: addDays(day, 8) <= to ? 0 : null,
        },
      ]),
    );
    // Who used it each day, and from which agents: a user of each agent they
    // sent from that day, once in users.
    const active = new Map();
    const usedOn = new Map();
    for (const e of sends) {
      const day = localDate(e.event_timestamp, e.event_timezone ?? installs.get(e.install_id)?.first_usage_tz);
      if (!usedOn.has(e.install_id)) usedOn.set(e.install_id, new Set());
      usedOn.get(e.install_id).add(day);
      const r = row.get(day);
      if (!r) continue;
      const agent = kind(e.agent ?? startedWith.get(e.install_id));
      r.messages += 1;
      r[`messages_${agent}`] += 1;
      if (!active.has(day)) active.set(day, new Map());
      const used = active.get(day);
      if (!used.has(e.install_id)) used.set(e.install_id, new Set());
      used.get(e.install_id).add(agent);
    }
    for (const [day, used] of active) {
      const r = row.get(day);
      for (const [id, agents] of used) {
        r.users += 1;
        for (const agent of agents) r[`users_${agent}`] += 1;
        const first = installs.get(id)?.first;
        const age = first ? daysBetween(first, day) : -1;
        if (age >= 8) r.d7_plus += 1;
        else if (age >= 0) r[`d${age}`] += 1;
        else r.unknown_age += 1;
      }
    }
    for (const i of installs.values()) {
      const r = i.first && row.get(i.first);
      if (r) {
        r[lagOf(daysBetween(localDate(i.installed_at, i.installed_tz), i.first))] += 1;
        // Who came back, as of `to`.
        const used = usedOn.get(i.install_id) ?? new Set();
        for (let n = 1; n <= 7; n++) if (r[`back_d${n}`] !== null && used.has(addDays(i.first, n))) r[`back_d${n}`] += 1;
        const week = addDays(i.first, 8);
        if (r.back_d7_plus !== null && [...used].some((d) => d >= week && d <= to)) r.back_d7_plus += 1;
      }
      // Joined, and nothing sent yet: from the day it joined to the day
      // before its first message, or every day since for one that never sent.
      if (!i.first_room_at || !mayBeNew(i, started)) continue;
      const joined = localDate(i.first_room_at, i.first_room_tz);
      for (const day of days) if (joined <= day && (!i.first || i.first > day)) row.get(day).joined_not_sent += 1;
    }
    return days.map((day) => row.get(day));
  }

  // New users and who came back, one entry per day of the last 30 with any,
  // newest first: the installs whose first message of their own was that day
  // (see newUserDay), and how many of them sent one 1 and 7 days later. A day
  // that hasn't come yet is blank. Each day's numbers are final once it ends.
  async cohorts(today, all) {
    const from = addDays(today, -29);
    const since = `${addDays(from, -1)}T00:00:00.000Z`; // a day early, for time zones ahead of UTC
    const started = await countingStarted(all);
    const firsts = new Map();
    for (const i of await all(`SELECT install_id, installed_at, installed_tz, arrived_as, first_usage_at, first_usage_tz FROM installs WHERE first_usage_at >= ?`, since)) {
      const day = newUserDay(i, started);
      if (day && day >= from && day <= today) firsts.set(i.install_id, { day, tz: i.first_usage_tz });
    }
    const used = new Map();
    for (const s of await all(`SELECT install_id, event_timestamp, event_timezone FROM events WHERE event = 'message_sent' AND sent_by = 'person' AND event_timestamp >= ?`, since)) {
      const first = firsts.get(s.install_id);
      if (!first) continue;
      if (!used.has(s.install_id)) used.set(s.install_id, new Set());
      used.get(s.install_id).add(localDate(s.event_timestamp, s.event_timezone ?? first.tz));
    }
    const byDay = new Map();
    for (const [id, { day }] of firsts) {
      if (!byDay.has(day)) byDay.set(day, []);
      byDay.get(day).push(id);
    }
    const rate = (a, b) => (a == null || b === 0 ? null : Math.round((a / b) * 100) / 100);
    return [...byDay.keys()]
      .sort((a, b) => (a < b ? 1 : -1))
      .map((cohort) => {
        const ids = byDay.get(cohort);
        const back = (n) => (addDays(cohort, n) > today ? null : ids.filter((id) => used.get(id)?.has(addDays(cohort, n))).length);
        const d1Usage = back(1);
        const d7Usage = back(7);
        return { cohort, newUsers: ids.length, d1Usage, d7Usage, d1Rate: rate(d1Usage, ids.length), d7Rate: rate(d7Usage, ids.length) };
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
  // from: the MIS too, one row a day from that day to asOf (see mis()).
  const from = url.searchParams.get("from");
  const today = asOf ?? utcDay(Date.now());
  if (from) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) return new Response("from must be YYYY-MM-DD", { status: 400 });
    if (from > today) return new Response("from must be on or before asOf", { status: 400 });
    if (addDays(from, MAX_MIS_DAYS - 1) < today) return new Response(`the MIS covers at most ${MAX_MIS_DAYS} days`, { status: 400 });
  }
  const metrics = new Metrics(env.METRICS);
  const report = await metrics.report(today);
  if (from) report.mis = await metrics.mis(from, today);
  return Response.json(report, { headers: { "Cache-Control": "no-store" } });
}

const MAX_MIS_DAYS = 92;
