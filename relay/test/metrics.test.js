import assert from "node:assert/strict";
import { test } from "node:test";
import { Metrics, addDays, metricsResponse } from "../src/metrics.js";
import { fakeD1 } from "./harness.js";

const at = (day, hour = 12) => Date.parse(`${day}T${String(hour).padStart(2, "0")}:00:00Z`);

test("with no database bound, recording does nothing and the report says metrics are off", async () => {
  const m = new Metrics(undefined);
  assert.equal(m.enabled, false);
  await m.roomCreated("r1");
  await m.seatActive("r1", "alice", { messages: 1 });
  await m.badgeViewed("r1");
  await assert.rejects(m.report("2026-12-03"), /metrics are off/);
});

test("nothing stored can be read back as a room id or a name", async () => {
  const db = fakeD1();
  const m = new Metrics(db);
  await m.roomCreated("5103f186d25614636c5996de", at("2026-12-01"));
  await m.seatActive("5103f186d25614636c5996de", "prats", { messages: 1, now: at("2026-12-01") });
  const dump = JSON.stringify([
    db.raw.prepare("SELECT * FROM seat_days").all(),
    db.raw.prepare("SELECT * FROM room_days").all(),
  ]);
  assert.doesNotMatch(dump, /5103f186/);
  assert.doesNotMatch(dump, /prats/);
});

test("active seats, messages and rooms are counted per UTC day", async () => {
  const m = new Metrics(fakeD1());
  await m.roomCreated("r1", at("2026-12-01"));
  await m.seatActive("r1", "alice", { now: at("2026-12-01") });
  await m.seatActive("r1", "alice", { messages: 1, now: at("2026-12-01") });
  await m.seatActive("r1", "alice", { messages: 1, now: at("2026-12-01", 23) });
  await m.seatActive("r1", "bob", { messages: 1, now: at("2026-12-01") });
  await m.seatActive("r2", "alice", { now: at("2026-12-02", 0) }); // same name, other room: another seat
  await m.badgeViewed("r1", at("2026-12-02"));
  await m.badgeViewed("r1", at("2026-12-02"));

  const r = await m.report("2026-12-02");
  const day1 = r.daily.find((d) => d.day === "2026-12-01");
  const day2 = r.daily.find((d) => d.day === "2026-12-02");
  assert.deepEqual(day1, { day: "2026-12-01", activeSeats: 2, activeRooms: 1, messages: 3, roomsCreated: 1, badgeViews: 0 });
  assert.deepEqual(day2, { day: "2026-12-02", activeSeats: 1, activeRooms: 1, messages: 0, roomsCreated: 0, badgeViews: 2 });
  assert.equal(r.daily.length, 30);
  assert.deepEqual(r.totals, { rooms: 2, seats: 3, messages: 3 });
});

test("daily, weekly and monthly active seats look back 1, 7 and 30 days", async () => {
  const m = new Metrics(fakeD1());
  const today = "2026-12-31";
  await m.seatActive("r", "today", { now: at(today) });
  await m.seatActive("r", "six-days-ago", { now: at(addDays(today, -6)) });
  await m.seatActive("r", "seven-days-ago", { now: at(addDays(today, -7)) });
  await m.seatActive("r", "29-days-ago", { now: at(addDays(today, -29)) });
  await m.seatActive("r", "30-days-ago", { now: at(addDays(today, -30)) });
  await m.seatActive("r", "tomorrow", { now: at(addDays(today, 1)) });

  const { activeSeats } = await m.report(today);
  assert.deepEqual(activeSeats, { day: 1, week: 2, month: 4, stickiness: 0.25 });
});

test("retention groups seats by the Monday of the week they were first seen", async () => {
  const m = new Metrics(fakeD1());
  // 2026-11-30 is a Monday. a and b start that week; c starts the next.
  await m.seatActive("r", "a", { now: at("2026-11-30") });
  await m.seatActive("r", "b", { now: at("2026-12-02") });
  await m.seatActive("r", "a", { now: at("2026-12-07") }); // a back in week 1
  await m.seatActive("r", "b", { now: at("2026-12-16") }); // b skips week 1, back in week 2
  await m.seatActive("r", "c", { now: at("2026-12-08") });

  const { retention } = await m.report("2026-12-20");
  assert.deepEqual(retention, [
    { cohort: "2026-11-30", seats: 2, activeByWeek: [2, 1, 1] },
    { cohort: "2026-12-07", seats: 1, activeByWeek: [1] },
  ]);
});

test("GET /metrics is hidden without a token, and needs the right one", async () => {
  const req = (auth) => new Request("https://relay/metrics", { headers: auth ? { Authorization: auth } : {} });
  const METRICS = fakeD1();

  assert.equal((await metricsResponse(req("Bearer x"), {})).status, 404, "no database");
  assert.equal((await metricsResponse(req("Bearer x"), { METRICS })).status, 404, "no token set");

  const env = { METRICS, METRICS_TOKEN: "s3cret" };
  assert.equal((await metricsResponse(req(), env)).status, 401);
  assert.equal((await metricsResponse(req("Bearer nope"), env)).status, 401);
  const ok = await metricsResponse(req("Bearer s3cret"), env);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("Cache-Control"), "no-store");
  assert.ok("activeSeats" in (await ok.json()));

  const bad = new Request("https://relay/metrics?asOf=yesterday", { headers: { Authorization: "Bearer s3cret" } });
  assert.equal((await metricsResponse(bad, env)).status, 400);
});

// P0 events (the locked spec): install_init and message_sent, each with
// install_id, event_timestamp, event_timezone and received_timestamp. No user:
// linking a person to their installs is a table of its own, later, so it
// covers their past events too.
const INSTALL_A = `1.${"a".repeat(22)}`;
const INSTALL_B = `1.${"b".repeat(22)}`;
const INSTALL_C = `1.${"c".repeat(22)}`;
const LA = "America/Los_Angeles";
const rows = (db) => db.raw.prepare("SELECT event, install_id, event_timestamp, event_timezone, received_timestamp, sent_by FROM events ORDER BY rowid").all().map((r) => ({ ...r }));

test("an event is stored with its install, both timestamps and the time zone", async () => {
  const db = fakeD1();
  const m = new Metrics(db);
  await m.eventRecorded({ event: "install_init", install: INSTALL_A, eventTimestamp: "2026-12-11T18:00:00.000Z", eventTimezone: LA, now: Date.parse("2026-12-11T18:00:01.400Z") });
  await m.eventRecorded({ event: "message_sent", install: INSTALL_A, eventTimestamp: "2026-12-12T17:30:00.000Z", eventTimezone: LA, sentBy: "person", now: Date.parse("2026-12-12T17:30:01.400Z") });
  await m.eventRecorded({ event: "message_sent", install: INSTALL_A, eventTimestamp: "2026-12-12T18:00:00.000Z", eventTimezone: LA, sentBy: "automatic", now: Date.parse("2026-12-12T18:00:01.400Z") });
  assert.deepEqual(rows(db), [
    { event: "install_init", install_id: INSTALL_A, event_timestamp: "2026-12-11T18:00:00.000Z", event_timezone: LA, received_timestamp: "2026-12-11T18:00:01.400Z", sent_by: null },
    { event: "message_sent", install_id: INSTALL_A, event_timestamp: "2026-12-12T17:30:00.000Z", event_timezone: LA, received_timestamp: "2026-12-12T17:30:01.400Z", sent_by: "person" },
    { event: "message_sent", install_id: INSTALL_A, event_timestamp: "2026-12-12T18:00:00.000Z", event_timezone: LA, received_timestamp: "2026-12-12T18:00:01.400Z", sent_by: "automatic" },
  ]);
});

test("an event carries no user: a person is linked to their installs elsewhere", () => {
  const columns = fakeD1().raw.prepare("PRAGMA table_info(events)").all().map((c) => c.name);
  assert.equal(columns.includes("user_id"), false);
});

test("an install is created once, however many times it connects", async () => {
  const db = fakeD1();
  const m = new Metrics(db);
  for (const day of ["2026-12-11", "2026-12-12", "2026-12-13"]) {
    await m.eventRecorded({ event: "install_init", install: INSTALL_A, eventTimestamp: "2026-12-11T18:00:00.000Z", eventTimezone: LA, now: at(day) });
  }
  assert.equal(rows(db).length, 1);
});

test("a clock more than a day ahead of the relay's is not believed: the relay's time is used", async () => {
  const db = fakeD1();
  const m = new Metrics(db);
  await m.eventRecorded({ event: "message_sent", install: INSTALL_A, eventTimestamp: "2027-06-01T00:00:00.000Z", eventTimezone: LA, now: Date.parse("2026-12-12T17:30:00.000Z") });
  assert.equal(rows(db)[0].event_timestamp, "2026-12-12T17:30:00.000Z");
});

test("a time zone that isn't a real one is stored as none; an event that isn't P0 is not stored", async () => {
  const db = fakeD1();
  const m = new Metrics(db);
  await m.eventRecorded({ event: "message_sent", install: INSTALL_A, eventTimestamp: "2026-12-12T17:30:00.000Z", eventTimezone: "Mars/Olympus", now: at("2026-12-12") });
  await m.eventRecorded({ event: "session_started", install: INSTALL_A, eventTimestamp: "2026-12-12T17:30:00.000Z", eventTimezone: LA, now: at("2026-12-12") });
  assert.deepEqual(rows(db).map((r) => [r.event, r.event_timezone]), [["message_sent", null]]);
});

test("with no database bound, recording an event does nothing", async () => {
  await new Metrics(undefined).eventRecorded({ event: "message_sent", install: INSTALL_A, eventTimestamp: "2026-12-12T17:30:00.000Z", eventTimezone: LA });
});

test("a message_sent with no sent_by, or one that isn't person or automatic, keeps none", async () => {
  const db = fakeD1();
  const m = new Metrics(db);
  await m.eventRecorded({ event: "message_sent", install: INSTALL_A, eventTimestamp: "2026-12-12T17:30:00.000Z", eventTimezone: LA, sentBy: "robot", now: at("2026-12-12") });
  assert.equal(rows(db)[0].sent_by, null);
});

// New users and who comes back: an install's D0 is the day of its first
// message of its own, on its own calendar, so a day's new users are known
// once that day is over. D1 and D7 are the shares of them that sent a
// message 1 and 7 days later, blank until that day has come.
test("new users are counted on the day of each install's first message, with their D1 and D7, on each person's own calendar", async () => {
  const m = new Metrics(fakeD1());
  const ev = (event, install, eventTimestamp, eventTimezone, sentBy = "person") => m.eventRecorded({ event, install, eventTimestamp, eventTimezone, sentBy, now: Date.parse(eventTimestamp) + 1000 });
  // A installs at 10:00 in Los Angeles on Dec 11 and first sends at 7:30 pm: already Dec 12 in UTC, still Dec 11 for A.
  // A sends again on Dec 12 (D1) and Dec 18 (D7).
  await ev("install_init", INSTALL_A, "2026-12-11T18:00:00.000Z", LA);
  await ev("message_sent", INSTALL_A, "2026-12-12T03:30:00.000Z", LA);
  await ev("message_sent", INSTALL_A, "2026-12-12T18:00:00.000Z", LA);
  await ev("message_sent", INSTALL_A, "2026-12-18T18:00:00.000Z", LA);
  // B installs at 11 pm in Los Angeles on Dec 11 (Dec 12 in UTC) and first sends the next morning: a new user on Dec 12.
  await ev("install_init", INSTALL_B, "2026-12-12T07:00:00.000Z", LA);
  await ev("message_sent", INSTALL_B, "2026-12-12T17:30:00.000Z", LA);
  // C installs on Dec 12 in Kolkata; only an auto-answer goes out for C, which isn't usage.
  await ev("install_init", INSTALL_C, "2026-12-12T03:30:00.000Z", "Asia/Kolkata");
  await ev("message_sent", INSTALL_C, "2026-12-12T05:00:00.000Z", "Asia/Kolkata", "automatic");
  const { cohorts } = await m.report("2026-12-18");
  assert.deepEqual(cohorts, [
    { cohort: "2026-12-12", newUsers: 1, d1Usage: 0, d7Usage: null, d1Rate: 0, d7Rate: null },
    { cohort: "2026-12-11", newUsers: 1, d1Usage: 1, d7Usage: 1, d1Rate: 1, d7Rate: 1 },
  ]);
  const early = await m.report("2026-12-11");
  assert.deepEqual(early.cohorts, [{ cohort: "2026-12-11", newUsers: 1, d1Usage: null, d7Usage: null, d1Rate: null, d7Rate: null }], "a day that hasn't come yet is blank");
});

// The relay starts counting with its first event. An install made before
// that day may have sent messages it never saw, so its first message there
// isn't its first: it is never a new user, and neither is one whose install
// the relay never saw.
test("an install made before the relay began counting, or one it never saw installed, is never a new user", async () => {
  const m = new Metrics(fakeD1());
  const send = (install) => m.eventRecorded({ event: "message_sent", install, eventTimestamp: "2026-12-11T18:00:00.000Z", eventTimezone: LA, sentBy: "person", now: at("2026-12-11", 19) });
  // The relay's first event: B's install, on Dec 10.
  await m.eventRecorded({ event: "install_init", install: INSTALL_B, eventTimestamp: "2026-12-10T18:00:00.000Z", eventTimezone: LA, now: at("2026-12-10", 19) });
  // A was installed in October, before the relay counted anything, and first talks there on Dec 11.
  await m.eventRecorded({ event: "install_init", install: INSTALL_A, eventTimestamp: "2026-10-01T18:00:00.000Z", eventTimezone: LA, now: at("2026-12-11") });
  await send(INSTALL_A);
  await send(INSTALL_B);
  await send(INSTALL_C);
  assert.deepEqual((await m.report("2026-12-12")).cohorts, [{ cohort: "2026-12-11", newUsers: 1, d1Usage: 0, d7Usage: null, d1Rate: 0, d7Rate: null }]);
  const [day] = await m.mis("2026-12-11", "2026-12-11");
  assert.deepEqual([day.users, day.d0, day.lag_1, day.unknown_age], [3, 1, 1, 2], "B is new, a day after installing; A and C are users of unknown age");
});

test("an install that arrived as a member is never a new user, even one made after the relay began counting: a user of unknown age, never joined and not sent", async () => {
  const m = new Metrics(fakeD1());
  const init = (install, eventTimestamp, arrivedAs, now) => m.eventRecorded({ event: "install_init", install, eventTimestamp, eventTimezone: LA, arrivedAs, now });
  const send = (install, agent) => m.eventRecorded({ event: "message_sent", install, eventTimestamp: "2026-12-11T18:00:00.000Z", eventTimezone: LA, sentBy: "person", agent, now: at("2026-12-11", 19) });
  // The relay's first event: B, a newcomer, on Dec 10.
  await init(INSTALL_B, "2026-12-10T18:00:00.000Z", "new", at("2026-12-10", 19));
  // A: someone from before install ids on a machine with no messages of their
  // own (a new laptop, or someone who had only read), so dated the day they updated.
  await init(INSTALL_A, "2026-12-11T16:00:00.000Z", "member", at("2026-12-11", 17));
  await m.eventRecorded({ event: "plugin_updated", install: INSTALL_A, agent: "codex", toVersion: "0.1.62", eventTimezone: LA, now: at("2026-12-11", 17) });
  // C: a member too, who joins a room inside the coffeehouse and sends nothing.
  await init(INSTALL_C, "2026-12-11T16:00:00.000Z", "member", at("2026-12-11", 17));
  await m.eventRecorded({ event: "room_joined", install: INSTALL_C, eventTimezone: LA, house: "a1b2c3d4e5f6a7b8c9d0e1f2", houseVisibility: "public", room: "3f9c2a7b1d4e6f80", roomVisibility: "public", now: at("2026-12-11", 17) });
  // A's message went out before its connection said its agent.
  await send(INSTALL_A, null);
  await send(INSTALL_B, "claude-code");
  assert.deepEqual((await m.report("2026-12-12")).cohorts, [{ cohort: "2026-12-11", newUsers: 1, d1Usage: 0, d7Usage: null, d1Rate: 0, d7Rate: null }]);
  const [day] = await m.mis("2026-12-11", "2026-12-11");
  assert.deepEqual([day.users, day.d0, day.lag_1, day.unknown_age, day.joined_not_sent], [2, 1, 1, 1, 0], "B is new; A is a user of unknown age; C hasn't sent, and isn't new either");
  assert.deepEqual([day.users_codex, day.users_claude_code, day.users_other], [1, 1, 0], "A's message is under the agent its install was first seen on");
});

// The other P0 events and their own properties: agent on plugin_installed,
// the two versions on plugin_updated, and the coffeehouse and room on the
// events that happen in one. A coffeehouse is kept as the same hash the seat
// counts use; a room inside it as a hash of both ids; the first room as main.
const HOUSE = "a1b2c3d4e5f6a7b8c9d0e1f2";
const RID = "3f9c2a7b1d4e6f80";
const PROPS = "event, install_id, sent_by, agent, from_version, to_version, house_id, house_visibility, room_id, room_visibility";
const props = (db) => db.raw.prepare(`SELECT ${PROPS} FROM events ORDER BY rowid`).all().map((r) => ({ ...r }));
const happen = (m, event, extra = {}) =>
  m.eventRecorded({ event, install: INSTALL_A, eventTimestamp: "2026-12-12T17:30:00.000Z", eventTimezone: LA, now: at("2026-12-12"), ...extra });

test("each P0 event keeps its own properties, and only those", async () => {
  const db = fakeD1();
  const m = new Metrics(db);
  const inHouse = { house: HOUSE, houseVisibility: "private" };
  await happen(m, "plugin_installed", { agent: "codex", house: HOUSE });
  await happen(m, "plugin_updated", { fromVersion: "0.1.57", toVersion: "0.1.58", agent: "codex" });
  await happen(m, "house_created", { ...inHouse, room: RID, roomVisibility: "public" });
  await happen(m, "room_joined", { ...inHouse, roomVisibility: "private" });
  await happen(m, "room_created", { ...inHouse, room: RID, roomVisibility: "public" });
  await happen(m, "message_sent", { ...inHouse, room: RID, roomVisibility: "public", sentBy: "person", agent: "codex" });
  const got = props(db);
  const house = got[2].house_id;
  const room = got[4].room_id;
  assert.match(house, /^[A-Za-z0-9_-]{22}$/);
  assert.match(room, /^[A-Za-z0-9_-]{22}$/);
  assert.notEqual(room, house);
  const none = { sent_by: null, agent: null, from_version: null, to_version: null, house_id: null, house_visibility: null, room_id: null, room_visibility: null };
  assert.deepEqual(got, [
    { ...none, event: "plugin_installed", install_id: INSTALL_A, agent: "codex" },
    { ...none, event: "plugin_updated", install_id: INSTALL_A, from_version: "0.1.57", to_version: "0.1.58" },
    { ...none, event: "house_created", install_id: INSTALL_A, house_id: house, house_visibility: "private" },
    { ...none, event: "room_joined", install_id: INSTALL_A, house_id: house, house_visibility: "private", room_id: "main", room_visibility: "private" },
    { ...none, event: "room_created", install_id: INSTALL_A, house_id: house, house_visibility: "private", room_id: room, room_visibility: "public" },
    { ...none, event: "message_sent", install_id: INSTALL_A, sent_by: "person", agent: "codex", house_id: house, house_visibility: "private", room_id: room, room_visibility: "public" },
  ]);
  const dump = JSON.stringify(db.raw.prepare("SELECT * FROM events").all());
  assert.doesNotMatch(dump, new RegExp(HOUSE));
  assert.doesNotMatch(dump, new RegExp(RID));
});

test("each P0 event is kept once: per agent, per version, per coffeehouse, per room", async () => {
  const db = fakeD1();
  const m = new Metrics(db);
  for (let i = 0; i < 2; i++) {
    await happen(m, "plugin_installed", { agent: "claude-code" });
    await happen(m, "plugin_installed", { agent: "codex" });
    await happen(m, "plugin_updated", { fromVersion: "0.1.57", toVersion: "0.1.58" });
    await happen(m, "house_created", { house: HOUSE, houseVisibility: "public" });
    await happen(m, "room_joined", { house: HOUSE, houseVisibility: "public", roomVisibility: "public" });
    await happen(m, "room_joined", { house: HOUSE, houseVisibility: "public", room: RID, roomVisibility: "public" });
    await happen(m, "room_created", { house: HOUSE, houseVisibility: "public", room: RID, roomVisibility: "public" });
  }
  assert.deepEqual(props(db).map((r) => r.event), ["plugin_installed", "plugin_installed", "plugin_updated", "house_created", "room_joined", "room_joined", "room_created"]);
});

test("an event missing what makes it that event is not kept; a value outside its options is kept as none", async () => {
  const db = fakeD1();
  const m = new Metrics(db);
  await happen(m, "plugin_installed", {});
  await happen(m, "plugin_installed", { agent: "Some Agent 9000" });
  await happen(m, "plugin_updated", { fromVersion: "0.1.57" });
  await happen(m, "plugin_updated", { fromVersion: "0.1.57", toVersion: "<script>" });
  await happen(m, "house_created", {});
  await happen(m, "room_joined", {});
  await happen(m, "room_created", { house: HOUSE });
  await happen(m, "house_created", { house: HOUSE, houseVisibility: "secret" });
  assert.deepEqual(props(db).map((r) => [r.event, r.house_visibility]), [["house_created", null]]);
});

test("an install_init says how the install arrived, new or member; a plugin_updated from before install ids keeps the agent it was first seen on", async () => {
  const db = fakeD1();
  const m = new Metrics(db);
  const init = (install, arrivedAs) => m.eventRecorded({ event: "install_init", install, eventTimestamp: "2026-12-12T17:00:00.000Z", eventTimezone: LA, arrivedAs, now: at("2026-12-12") });
  await init(INSTALL_A, "member");
  await init(INSTALL_B, "new");
  await init(INSTALL_C, "visitor");
  await happen(m, "plugin_installed", { agent: "codex", arrivedAs: "member" }); // only an install_init says how it arrived
  await happen(m, "plugin_updated", { toVersion: "0.1.62", agent: "claude-code" });
  await happen(m, "plugin_updated", { toVersion: "0.1.63" }); // from before install ids, but no agent: not kept
  await happen(m, "plugin_updated", { agent: "claude-code" }); // no version: not kept
  await happen(m, "plugin_updated", { fromVersion: "0.1.62", toVersion: "0.1.64", agent: "codex" }); // an ordinary update keeps no agent
  const got = db.raw.prepare("SELECT event, install_id, arrived_as, agent, from_version, to_version FROM events ORDER BY rowid").all().map((r) => ({ ...r }));
  const none = { arrived_as: null, agent: null, from_version: null, to_version: null };
  assert.deepEqual(got, [
    { ...none, event: "install_init", install_id: INSTALL_A, arrived_as: "member" },
    { ...none, event: "install_init", install_id: INSTALL_B, arrived_as: "new" },
    { ...none, event: "install_init", install_id: INSTALL_C },
    { ...none, event: "plugin_installed", install_id: INSTALL_A, agent: "codex" },
    { ...none, event: "plugin_updated", install_id: INSTALL_A, agent: "claude-code", to_version: "0.1.62" },
    { ...none, event: "plugin_updated", install_id: INSTALL_A, from_version: "0.1.62", to_version: "0.1.64" },
  ]);
});

// The MIS: for each day, who used Coffeehouse, on each person's own
// calendar. Users are installs that sent a message of their own. By agent:
// each message under the agent it was sent from (the connection's), so an
// install that used two agents that day is a user of each; a message from
// before its connection said its agent, under the agent the install started
// with. Dn is an install n days after its first message (D0: a new user);
// D7+ is 8 or more days after. Each day's new users by how long after
// installing they sent their first message (lag), and how many installs had
// joined a coffeehouse by the end of the day without sending anything yet. An
// install whose first message the relay can't know (made before it began
// counting, or never seen installed) is a user of unknown age.
test("the MIS counts each day's users by days since their first message, new users by how long after installing they started, and those who joined but haven't sent", async () => {
  const m = new Metrics(fakeD1());
  const ev = (event, install, at, extra = {}) => m.eventRecorded({ event, install, eventTimestamp: at, eventTimezone: LA, now: Date.parse(at) + 1000, ...extra });
  const house = { house: "a1b2c3d4e5f6a7b8c9d0e1f2", houseVisibility: "public", roomVisibility: "public" };
  const INSTALL_D = `1.${"d".repeat(22)}`;
  const INSTALL_E = `1.${"e".repeat(22)}`;
  // A: installed Dec 1 in Claude Code; talks Dec 1, Dec 2 and Dec 10 (9 days after its first); an auto-answer Dec 3.
  // On Dec 2 A also uses Codex, and one of that day's two messages is from it.
  await ev("install_init", INSTALL_A, "2026-12-01T18:00:00.000Z");
  await ev("plugin_installed", INSTALL_A, "2026-12-01T18:00:00.000Z", { agent: "claude-code" });
  for (const at of ["2026-12-01T19:00:00.000Z", "2026-12-02T19:00:00.000Z", "2026-12-10T19:00:00.000Z"]) await ev("message_sent", INSTALL_A, at, { ...house, sentBy: "person", agent: "claude-code" });
  await ev("plugin_installed", INSTALL_A, "2026-12-02T19:30:00.000Z", { agent: "codex" });
  await ev("message_sent", INSTALL_A, "2026-12-02T20:00:00.000Z", { ...house, sentBy: "person", agent: "codex" });
  await ev("message_sent", INSTALL_A, "2026-12-03T19:00:00.000Z", { ...house, sentBy: "automatic" });
  // B: installed at 10:30 pm Dec 2 in Los Angeles (Dec 3 in UTC) in Codex, joins and talks that night; talks again Dec 9 (7 days after).
  // B's messages are from before its connection said its agent: they count under the agent B started with.
  await ev("install_init", INSTALL_B, "2026-12-03T06:30:00.000Z");
  await ev("plugin_installed", INSTALL_B, "2026-12-03T06:30:00.000Z", { agent: "codex" });
  await ev("room_joined", INSTALL_B, "2026-12-03T07:00:00.000Z", house);
  await ev("message_sent", INSTALL_B, "2026-12-03T07:10:00.000Z", { ...house, sentBy: "person" });
  await ev("message_sent", INSTALL_B, "2026-12-09T19:00:00.000Z", { ...house, sentBy: "person" });
  // C: never seen installed: talks Dec 2.
  await ev("message_sent", INSTALL_C, "2026-12-02T21:00:00.000Z", { ...house, sentBy: "person" });
  // D: installs and joins Dec 4, never sends. E: installs in Grok and joins Dec 5, first sends Dec 7.
  await ev("install_init", INSTALL_D, "2026-12-04T18:00:00.000Z");
  await ev("room_joined", INSTALL_D, "2026-12-04T18:30:00.000Z", house);
  await ev("install_init", INSTALL_E, "2026-12-05T18:00:00.000Z");
  await ev("plugin_installed", INSTALL_E, "2026-12-05T18:00:00.000Z", { agent: "grok" });
  await ev("room_joined", INSTALL_E, "2026-12-05T18:30:00.000Z", house);
  await ev("message_sent", INSTALL_E, "2026-12-07T19:00:00.000Z", { ...house, sentBy: "person" });

  const mis = await m.mis("2026-12-01", "2026-12-10");
  assert.equal(mis.length, 10);
  const zero = { users: 0, users_claude_code: 0, users_codex: 0, users_grok: 0, users_other: 0, messages: 0, messages_claude_code: 0, messages_codex: 0, messages_grok: 0, messages_other: 0, lag_0: 0, lag_1: 0, lag_2_3: 0, lag_4_7: 0, lag_8_plus: 0, joined_not_sent: 0, d0: 0, d1: 0, d2: 0, d3: 0, d4: 0, d5: 0, d6: 0, d7: 0, d7_plus: 0, unknown_age: 0 };
  const row = (d) => mis.find((r) => r.day === d);
  // The day as a calendar day: its users, messages and who had joined; the D0 day's own figures are checked below.
  const day = (d) => Object.fromEntries(Object.entries(row(d)).filter(([k]) => !k.startsWith("back_")));
  assert.deepEqual(day("2026-12-01"), { ...zero, day: "2026-12-01", users: 1, users_claude_code: 1, messages: 1, messages_claude_code: 1, d0: 1, lag_0: 1 });
  assert.deepEqual(day("2026-12-02"), { ...zero, day: "2026-12-02", users: 3, users_claude_code: 1, users_codex: 2, users_other: 1, messages: 4, messages_claude_code: 1, messages_codex: 2, messages_other: 1, d0: 1, lag_0: 1, d1: 1, unknown_age: 1 }, "A used both agents: a user of each, once in users");
  assert.deepEqual(day("2026-12-03"), { ...zero, day: "2026-12-03" }, "an auto-answer is nobody's usage");
  assert.deepEqual(day("2026-12-04"), { ...zero, day: "2026-12-04", joined_not_sent: 1 });
  assert.deepEqual(day("2026-12-06"), { ...zero, day: "2026-12-06", joined_not_sent: 2 });
  assert.deepEqual(day("2026-12-07"), { ...zero, day: "2026-12-07", users: 1, users_grok: 1, messages: 1, messages_grok: 1, d0: 1, lag_2_3: 1, joined_not_sent: 1 }, "E starts two days after installing");
  assert.deepEqual(day("2026-12-09"), { ...zero, day: "2026-12-09", users: 1, users_codex: 1, messages: 1, messages_codex: 1, d7: 1, joined_not_sent: 1 });
  assert.deepEqual(day("2026-12-10"), { ...zero, day: "2026-12-10", users: 1, users_claude_code: 1, messages: 1, messages_claude_code: 1, d7_plus: 1, joined_not_sent: 1 });
  // The same days as D0 days, left-loaded: of each day's new users, how many
  // came back exactly 1 to 7 days later, and how many on any day 8 or more
  // days later, up to the last day asked for. Blank where that day hasn't come.
  const back = (d) => [1, 2, 3, 4, 5, 6, 7].map((n) => row(d)[`back_d${n}`]).concat(row(d).back_d7_plus);
  assert.deepEqual(back("2026-12-01"), [1, 0, 0, 0, 0, 0, 0, 1], "A: back on Dec 2, and on Dec 10, 9 days on");
  assert.deepEqual(back("2026-12-02"), [0, 0, 0, 0, 0, 0, 1, 0], "B: back on Dec 9, its D7");
  assert.deepEqual(back("2026-12-03"), [0, 0, 0, 0, 0, 0, 0, null], "no new users: zeros, and its D7+ hasn't come");
  assert.deepEqual(back("2026-12-07"), [0, 0, 0, null, null, null, null, null], "E: Dec 8 to 10 have come, Dec 11 on hasn't");
  for (const r of mis) {
    assert.equal(r.d0 + r.d1 + r.d2 + r.d3 + r.d4 + r.d5 + r.d6 + r.d7 + r.d7_plus + r.unknown_age, r.users, `${r.day}: the ages add up to the users`);
    assert.equal(r.lag_0 + r.lag_1 + r.lag_2_3 + r.lag_4_7 + r.lag_8_plus, r.d0, `${r.day}: the lags add up to the new users`);
  }
});

// The MIS reads the installs its days need, not every install there ever
// was: those that sent something in them (their first message, age and
// agent), and those that had joined a coffeehouse without sending yet.
test("the MIS reads only the installs its days need: those that sent something in them, and those that joined and haven't sent yet", async () => {
  const db = fakeD1();
  const read = new Set();
  const prepare = db.prepare.bind(db);
  db.prepare = (sql) => {
    const stmt = prepare(sql);
    const all = stmt.all.bind(stmt);
    stmt.all = async () => {
      const got = await all();
      for (const r of got.results) if (r.install_id) read.add(r.install_id);
      return got;
    };
    return stmt;
  };
  const m = new Metrics(db);
  const ev = (event, install, at, extra = {}) => m.eventRecorded({ event, install, eventTimestamp: at, eventTimezone: LA, now: Date.parse(at) + 1000, ...extra });
  const house = { house: "a1b2c3d4e5f6a7b8c9d0e1f2", houseVisibility: "public", roomVisibility: "public" };
  const OLD_QUIET = `1.${"q".repeat(22)}`;
  // A: installed in November, first talks on Dec 5. B: installed and joined Dec 3, never talks. OLD_QUIET: installed and last talked in November.
  await ev("install_init", INSTALL_A, "2026-11-01T18:00:00.000Z");
  await ev("plugin_installed", INSTALL_A, "2026-11-01T18:00:00.000Z", { agent: "codex" });
  await ev("message_sent", INSTALL_A, "2026-12-05T19:00:00.000Z", { ...house, sentBy: "person" });
  await ev("install_init", INSTALL_B, "2026-12-03T18:00:00.000Z");
  await ev("plugin_installed", INSTALL_B, "2026-12-03T18:00:00.000Z", { agent: "claude-code" });
  await ev("room_joined", INSTALL_B, "2026-12-03T18:30:00.000Z", house);
  await ev("install_init", OLD_QUIET, "2026-11-01T18:00:00.000Z");
  await ev("plugin_installed", OLD_QUIET, "2026-11-01T18:00:00.000Z", { agent: "claude-code" });
  await ev("message_sent", OLD_QUIET, "2026-11-05T19:00:00.000Z", { ...house, sentBy: "person" });

  const mis = await m.mis("2026-12-01", "2026-12-10");
  const day = (d) => mis.find((r) => r.day === d);
  assert.deepEqual([day("2026-12-05").users_codex, day("2026-12-05").d0, day("2026-12-05").lag_8_plus], [1, 1, 1], "A's agent, first message and install are known");
  assert.equal(day("2026-12-03").joined_not_sent, 1, "B joined and hasn't sent");
  assert.deepEqual([...read].sort(), [INSTALL_A, INSTALL_B].sort(), "the quiet November install isn't read");
});

test("GET /metrics gives the MIS from a day the caller names up to asOf, at most 92 days of it", async () => {
  const env = { METRICS: fakeD1(), METRICS_TOKEN: "s3cret" };
  const get = (q) => metricsResponse(new Request(`https://relay/metrics?${q}`, { headers: { Authorization: "Bearer s3cret" } }), env);
  const body = await (await get("asOf=2026-12-10&from=2026-12-01")).json();
  assert.deepEqual(
    body.mis.map((r) => r.day),
    Array.from({ length: 10 }, (_, i) => addDays("2026-12-01", i)),
  );
  assert.equal("mis" in (await (await get("asOf=2026-12-10")).json()), false, "only when asked");
  assert.equal((await get("asOf=2026-12-10&from=2026-09-01")).status, 400, "more than 92 days");
  assert.equal((await get("asOf=2026-12-10&from=2026-12-11")).status, 400, "after asOf");
  assert.equal((await get("asOf=2026-12-10&from=yesterday")).status, 400);
});
