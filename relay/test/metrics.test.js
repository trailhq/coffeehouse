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

test("a time zone that isn't a real one is stored as none; anything but the two P0 events is not stored", async () => {
  const db = fakeD1();
  const m = new Metrics(db);
  await m.eventRecorded({ event: "message_sent", install: INSTALL_A, eventTimestamp: "2026-12-12T17:30:00.000Z", eventTimezone: "Mars/Olympus", now: at("2026-12-12") });
  await m.eventRecorded({ event: "room_joined", install: INSTALL_A, eventTimestamp: "2026-12-12T17:30:00.000Z", eventTimezone: LA, now: at("2026-12-12") });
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

test("D0 Install, D0 Usage and D1 Usage are read on each person's own calendar", async () => {
  const m = new Metrics(fakeD1());
  const ev = (event, install, eventTimestamp, eventTimezone, sentBy = "person") => m.eventRecorded({ event, install, eventTimestamp, eventTimezone, sentBy, now: Date.parse(eventTimestamp) + 1000 });
  // A installs at 10:00 in Los Angeles on Dec 11, sends at 7:30 pm: already Dec 12 in UTC, still D0 for A.
  await ev("install_init", INSTALL_A, "2026-12-11T18:00:00.000Z", LA);
  await ev("message_sent", INSTALL_A, "2026-12-12T03:30:00.000Z", LA);
  // B installs at 11 pm in Los Angeles on Dec 11 (Dec 12 in UTC), first sends next morning: D1, not D0.
  await ev("install_init", INSTALL_B, "2026-12-12T07:00:00.000Z", LA);
  await ev("message_sent", INSTALL_B, "2026-12-12T17:30:00.000Z", LA);
  // C installs on Dec 12 in Kolkata; only an auto-answer goes out for C, which isn't usage.
  await ev("install_init", INSTALL_C, "2026-12-12T03:30:00.000Z", "Asia/Kolkata");
  await ev("message_sent", INSTALL_C, "2026-12-12T05:00:00.000Z", "Asia/Kolkata", "automatic");
  const { funnel } = await m.report("2026-12-13");
  assert.deepEqual(funnel, [
    { cohort: "2026-12-12", installs: 1, d0Usage: 0, d1Usage: 0, d0Rate: 0, d1Rate: 0 },
    { cohort: "2026-12-11", installs: 2, d0Usage: 1, d1Usage: 1, d0Rate: 0.5, d1Rate: 0.5 },
  ]);
  const later = await m.report("2026-12-12");
  assert.equal(later.funnel.find((c) => c.cohort === "2026-12-12").d1Usage, null, "D1 that hasn't come yet is blank");
});

test("messages from an install never seen installed, or installed long ago, are in no recent cohort", async () => {
  const m = new Metrics(fakeD1());
  await m.eventRecorded({ event: "install_init", install: INSTALL_A, eventTimestamp: "2026-10-01T18:00:00.000Z", eventTimezone: LA, now: at("2026-12-11") });
  await m.eventRecorded({ event: "message_sent", install: INSTALL_A, eventTimestamp: "2026-12-11T18:00:00.000Z", eventTimezone: LA, sentBy: "person", now: at("2026-12-11") });
  await m.eventRecorded({ event: "message_sent", install: INSTALL_B, eventTimestamp: "2026-12-11T18:00:00.000Z", eventTimezone: LA, sentBy: "person", now: at("2026-12-11") });
  assert.deepEqual((await m.report("2026-12-12")).funnel, []);
});
