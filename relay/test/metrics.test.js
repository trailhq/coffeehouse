import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { MAX_PR_MINUTES, Metrics, addDays, metricsResponse, parsePrReport, prResponse } from "../src/metrics.js";

// The part of the D1 API metrics.js uses, over an in-memory SQLite with the
// real migrations applied, in order.
function fakeD1() {
  const db = new DatabaseSync(":memory:");
  const dir = new URL("../migrations/", import.meta.url);
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) db.exec(fs.readFileSync(new URL(file, dir), "utf8"));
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
  await m.prOpened({ minutes: 5, inRoom: true });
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

test("time to first PR is counted per day, room flag and minute, with nothing that names a session", async () => {
  const db = fakeD1();
  const m = new Metrics(db);
  await m.prOpened({ minutes: 12, inRoom: true }, at("2026-12-01"));
  await m.prOpened({ minutes: 12, inRoom: true }, at("2026-12-01", 23));
  await m.prOpened({ minutes: 12, inRoom: false }, at("2026-12-01"));
  await m.prOpened({ minutes: 40, inRoom: false }, at("2026-12-02"));
  assert.deepEqual(
    db.raw.prepare("SELECT * FROM pr_days ORDER BY day, in_room, minutes").all().map((r) => ({ ...r })),
    [
      { day: "2026-12-01", in_room: 0, minutes: 12, prs: 1 },
      { day: "2026-12-01", in_room: 1, minutes: 12, prs: 2 },
      { day: "2026-12-02", in_room: 0, minutes: 40, prs: 1 },
    ],
  );
  assert.deepEqual(Object.keys(db.raw.prepare("SELECT * FROM pr_days").get()).sort(), ["day", "in_room", "minutes", "prs"]);
});

test("the report gives each side's PR count and median minutes over 30 days", async () => {
  const m = new Metrics(fakeD1());
  const today = "2026-12-31";
  for (const minutes of [5, 10, 10, 90]) await m.prOpened({ minutes, inRoom: true }, at(today));
  for (const minutes of [20, 30, 60]) await m.prOpened({ minutes, inRoom: false }, at(addDays(today, -3)));
  await m.prOpened({ minutes: 1, inRoom: false }, at(addDays(today, -30))); // before the window
  const { timeToPr } = await m.report(today);
  const { note, ...figures } = timeToPr;
  assert.match(note, /without signing in, so anyone can add to it/, "the figure says it can be skewed");
  assert.deepEqual(figures, { inRoom: { prs: 4, medianMinutes: 10 }, notInRoom: { prs: 3, medianMinutes: 30 } });

  const empty = await new Metrics(fakeD1()).report(today);
  assert.deepEqual({ ...empty.timeToPr, note: undefined }, { note: undefined, inRoom: { prs: 0, medianMinutes: null }, notInRoom: { prs: 0, medianMinutes: null } });
});

test("a PR report is whole minutes up to a week and a boolean, and nothing else", () => {
  assert.deepEqual(parsePrReport({ minutes: 0, inRoom: false }), { minutes: 0, inRoom: false });
  assert.deepEqual(parsePrReport({ minutes: MAX_PR_MINUTES, inRoom: true }), { minutes: MAX_PR_MINUTES, inRoom: true });
  for (const bad of [
    null,
    [],
    "x",
    {},
    { minutes: 5 },
    { minutes: -1, inRoom: true },
    { minutes: 1.5, inRoom: true },
    { minutes: MAX_PR_MINUTES + 1, inRoom: true },
    { minutes: "5", inRoom: true },
    { minutes: 5, inRoom: "yes" },
    { minutes: 5, inRoom: true, repo: "trailhq/coffeehouse" },
  ]) {
    assert.equal(parsePrReport(bad), null, JSON.stringify(bad));
  }
});

test("POST /metrics/pr records a valid report, refuses others, and is hidden with metrics off", async () => {
  const post = (body) => new Request("https://relay/metrics/pr", { method: "POST", body });
  assert.equal((await prResponse(post('{"minutes":3,"inRoom":true}'), {})).status, 404);

  const METRICS = fakeD1();
  const env = { METRICS };
  assert.equal((await prResponse(post('{"minutes":3,"inRoom":true}'), env)).status, 204);
  assert.equal((await prResponse(post("not json"), env)).status, 400);
  assert.equal((await prResponse(post('{"minutes":3,"inRoom":true,"title":"x"}'), env)).status, 400);
  assert.equal((await prResponse(post(JSON.stringify({ minutes: 3, inRoom: true, pad: "x".repeat(300) })), env)).status, 413);
  // A long body is refused by its declared length, before it is read.
  let read = false;
  const declared = { headers: new Headers({ "Content-Length": "5000000" }), text: async () => ((read = true), "") };
  assert.equal((await prResponse(declared, env)).status, 413);
  assert.equal(read, false);
  assert.deepEqual(
    METRICS.raw.prepare("SELECT in_room, minutes, prs FROM pr_days").all().map((r) => ({ ...r })),
    [{ in_room: 1, minutes: 3, prs: 1 }],
  );
});

test("the Worker rate-limits PR reports per address before reading them", async () => {
  await import("./harness.js");
  const worker = (await import("../src/index.js")).default;
  const METRICS = fakeD1();
  const keys = [];
  const LIMIT_PRS = { limit: async ({ key }) => (keys.push(key), { success: keys.length <= 2 }) };
  const send = () =>
    worker.fetch(
      new Request("https://relay.test/metrics/pr", { method: "POST", headers: { "CF-Connecting-IP": "203.0.113.9" }, body: '{"minutes":7,"inRoom":false}' }),
      { METRICS, LIMIT_PRS },
      { waitUntil() {} },
    );
  assert.deepEqual([(await send()).status, (await send()).status, (await send()).status], [204, 204, 429]);
  assert.deepEqual(keys, ["203.0.113.9", "203.0.113.9", "203.0.113.9"]);
  assert.equal(METRICS.raw.prepare("SELECT prs FROM pr_days").get().prs, 2);
  const off = await worker.fetch(new Request("https://relay.test/metrics/pr", { method: "POST", body: "{}" }), {}, { waitUntil() {} });
  assert.equal(off.status, 404);
});
