import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { Metrics, addDays, metricsResponse } from "../src/metrics.js";

// The part of the D1 API metrics.js uses, over an in-memory SQLite with the
// real migration applied.
function fakeD1() {
  const db = new DatabaseSync(":memory:");
  db.exec(fs.readFileSync(new URL("../migrations/0001_metrics.sql", import.meta.url), "utf8"));
  const d1 = {
    raw: db,
    prepare(sql) {
      let args = [];
      const stmt = {
        bind(...a) {
          args = a;
          return stmt;
        },
        async run() {
          db.prepare(sql).run(...args);
          return { success: true };
        },
        async all() {
          return { results: db.prepare(sql).all(...args).map((r) => ({ ...r })) };
        },
      };
      return stmt;
    },
  };
  return d1;
}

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
  assert.deepEqual(day1, { day: "2026-12-01", activeSeats: 2, sendingSeats: 2, activeRooms: 1, messages: 3, roomsCreated: 1, badgeViews: 0 });
  assert.deepEqual(day2, { day: "2026-12-02", activeSeats: 1, sendingSeats: 0, activeRooms: 1, messages: 0, roomsCreated: 0, badgeViews: 2 });
  assert.equal(r.daily.length, 30);
  assert.deepEqual(r.totals, { rooms: 2, seats: 3, sendingSeats: 2, messages: 3 });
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

test("seats that sent something are counted apart from seats that only connected", async () => {
  const m = new Metrics(fakeD1());
  const today = "2026-12-31";
  await m.seatActive("r", "sent-today", { now: at(today) });
  await m.seatActive("r", "sent-today", { messages: 1, now: at(today) });
  await m.seatActive("r", "only-connected-today", { now: at(today) });
  // Sent three days ago and only connected today: a sender this week, not today.
  await m.seatActive("r", "sent-earlier", { messages: 1, now: at(addDays(today, -3)) });
  await m.seatActive("r", "sent-earlier", { now: at(today) });
  await m.seatActive("r", "sent-20-days-ago", { messages: 1, now: at(addDays(today, -20)) });
  await m.seatActive("r", "sent-40-days-ago", { messages: 1, now: at(addDays(today, -40)) });

  const r = await m.report(today);
  assert.deepEqual(r.activeSeats, { day: 3, week: 3, month: 4, stickiness: 0.75 });
  assert.deepEqual(r.sendingSeats, { day: 1, week: 2, month: 3, stickiness: 0.33 });
  const todayRow = r.daily.find((d) => d.day === today);
  assert.equal(todayRow.activeSeats, 3);
  assert.equal(todayRow.sendingSeats, 1);
  assert.equal(r.totals.sendingSeats, 4);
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
