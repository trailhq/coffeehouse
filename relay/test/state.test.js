// The tables kept from events (migrations/0003_state.sql): one row per
// install, coffeehouse, room and install in a coffeehouse, each kept current
// by triggers on events as every event is stored, and rebuilt from events by
// scripts/rebuild-state.sql. Timestamps with their time zones only: dates are
// worked out when a report is read.

import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { Metrics } from "../src/metrics.js";
import { fakeD1, opts } from "./harness.js";

const A = `1.${"a".repeat(22)}`;
const B = `1.${"b".repeat(22)}`;
const C = `1.${"c".repeat(22)}`;
const D = `1.${"d".repeat(22)}`;
const LA = "America/Los_Angeles";
const HOUSE = "a1b2c3d4e5f6a7b8c9d0e1f2";
const RID = "3f9c2a7b1d4e6f80";

async function story() {
  const db = fakeD1();
  const m = new Metrics(db);
  const ev = (event, install, at, extra = {}) => m.eventRecorded({ event, install, eventTimestamp: at, eventTimezone: LA, now: Date.parse(at) + 1000, ...extra });
  const here = { house: HOUSE, houseVisibility: "public", roomVisibility: "public" };
  // A starts a coffeehouse on Dec 11 and talks in it; one away note goes out by itself.
  await ev("plugin_installed", A, "2026-12-11T18:01:00.000Z", { agent: "claude-code", toVersion: "0.1.57" });
  await ev("install_init", A, "2026-12-11T18:00:00.000Z", { arrivedAs: "new" });
  await ev("house_created", A, "2026-12-11T18:20:00.000Z", here);
  await ev("room_joined", A, "2026-12-11T18:20:00.000Z", here);
  await ev("message_sent", A, "2026-12-11T19:00:00.000Z", { ...here, sentBy: "person" });
  await ev("message_sent", A, "2026-12-11T19:30:00.000Z", { ...here, sentBy: "automatic" });
  // B installs in Codex the same evening and joins the next day.
  await ev("install_init", B, "2026-12-11T20:00:00.000Z", { arrivedAs: "new" });
  await ev("plugin_installed", B, "2026-12-11T20:01:00.000Z", { agent: "codex", toVersion: "0.1.57" });
  await ev("room_joined", B, "2026-12-12T17:00:00.000Z", here);
  await ev("message_sent", B, "2026-12-12T17:30:00.000Z", { ...here, sentBy: "person" });
  // A starts a room inside it, talks there, and later updates.
  await ev("room_created", A, "2026-12-12T18:00:00.000Z", { ...here, room: RID });
  await ev("room_joined", A, "2026-12-12T18:00:00.000Z", { ...here, room: RID });
  await ev("message_sent", A, "2026-12-12T18:10:00.000Z", { ...here, room: RID, sentBy: "person" });
  await ev("plugin_updated", A, "2026-12-13T09:00:00.000Z", { fromVersion: "0.1.57", toVersion: "0.1.58" });
  // A adds Codex, still on the older release: A's latest version stays the newer one.
  await ev("plugin_installed", A, "2026-12-13T10:00:00.000Z", { agent: "codex", toVersion: "0.1.57" });
  // C installs and does nothing else.
  await ev("install_init", C, "2026-12-11T21:00:00.000Z");
  // D, someone from before install ids, updates: its install arrived as a
  // member, and its first agent is a plugin_updated from before install ids.
  await ev("install_init", D, "2026-12-12T09:00:00.000Z", { arrivedAs: "member" });
  await ev("plugin_updated", D, "2026-12-12T09:01:00.000Z", { agent: "claude-code", toVersion: "0.1.58" });
  return db;
}

const table = (db, name, order) => db.raw.prepare(`SELECT * FROM ${name} ORDER BY ${order}`).all().map((r) => ({ ...r }));
const tables = (db) => ({
  installs: table(db, "installs", "install_id"),
  houses: table(db, "houses", "house_id"),
  rooms: table(db, "rooms", "house_id, room_id"),
  house_members: table(db, "house_members", "house_id, install_id"),
});

test("each event keeps the install, coffeehouse, room and membership tables current", opts, async () => {
  const db = await story();
  const { installs, houses, rooms, house_members } = tables(db);
  const h = houses[0].house_id;
  const r = rooms.find((x) => x.room_id !== "main").room_id;
  assert.deepEqual(installs, [
    { install_id: A, installed_at: "2026-12-11T18:00:00.000Z", installed_tz: LA, arrived_as: "new", first_agent: "claude-code", first_agent_at: "2026-12-11T18:01:00.000Z", latest_version: "0.1.58", latest_version_at: "2026-12-13T09:00:00.000Z", first_room_at: "2026-12-11T18:20:00.000Z", first_room_tz: LA, first_usage_at: "2026-12-11T19:00:00.000Z", first_usage_tz: LA, latest_usage_at: "2026-12-12T18:10:00.000Z", latest_usage_tz: LA, messages: 2 },
    { install_id: B, installed_at: "2026-12-11T20:00:00.000Z", installed_tz: LA, arrived_as: "new", first_agent: "codex", first_agent_at: "2026-12-11T20:01:00.000Z", latest_version: "0.1.57", latest_version_at: "2026-12-11T20:01:00.000Z", first_room_at: "2026-12-12T17:00:00.000Z", first_room_tz: LA, first_usage_at: "2026-12-12T17:30:00.000Z", first_usage_tz: LA, latest_usage_at: "2026-12-12T17:30:00.000Z", latest_usage_tz: LA, messages: 1 },
    { install_id: C, installed_at: "2026-12-11T21:00:00.000Z", installed_tz: LA, arrived_as: null, first_agent: null, first_agent_at: null, latest_version: null, latest_version_at: null, first_room_at: null, first_room_tz: null, first_usage_at: null, first_usage_tz: null, latest_usage_at: null, latest_usage_tz: null, messages: 0 },
    { install_id: D, installed_at: "2026-12-12T09:00:00.000Z", installed_tz: LA, arrived_as: "member", first_agent: "claude-code", first_agent_at: "2026-12-12T09:01:00.000Z", latest_version: "0.1.58", latest_version_at: "2026-12-12T09:01:00.000Z", first_room_at: null, first_room_tz: null, first_usage_at: null, first_usage_tz: null, latest_usage_at: null, latest_usage_tz: null, messages: 0 },
  ]);
  assert.deepEqual(houses, [{ house_id: h, created_at: "2026-12-11T18:20:00.000Z", created_by: A, visibility: "public", installs_joined: 2, first_message_at: "2026-12-11T19:00:00.000Z", latest_message_at: "2026-12-12T18:10:00.000Z", messages: 3 }]);
  const byCreated = [...rooms].sort((x, y) => (x.created_at < y.created_at ? -1 : 1));
  assert.deepEqual(
    byCreated.map((x) => [x.room_id, x.created_at, x.created_by, x.visibility, x.latest_message_at, x.messages]),
    [
      ["main", "2026-12-11T18:20:00.000Z", A, "public", "2026-12-12T17:30:00.000Z", 2],
      [r, "2026-12-12T18:00:00.000Z", A, "public", "2026-12-12T18:10:00.000Z", 1],
    ],
  );
  assert.ok(r);
  assert.deepEqual(house_members, [
    { install_id: A, house_id: h, joined_at: "2026-12-11T18:20:00.000Z", creator: 1, first_message_at: "2026-12-11T19:00:00.000Z", latest_message_at: "2026-12-12T18:10:00.000Z", messages: 2 },
    { install_id: B, house_id: h, joined_at: "2026-12-12T17:00:00.000Z", creator: 0, first_message_at: "2026-12-12T17:30:00.000Z", latest_message_at: "2026-12-12T17:30:00.000Z", messages: 1 },
  ]);
});

test("the tables rebuilt from events come out the same", opts, async () => {
  const db = await story();
  const before = tables(db);
  db.raw.exec(fs.readFileSync(new URL("../scripts/rebuild-state.sql", import.meta.url), "utf8"));
  assert.deepEqual(tables(db), before);
  assert.equal(db.raw.prepare("SELECT COUNT(*) AS n FROM events").get().n, 18, "every event is still there");
});

test("our own coffeehouses are a list kept by hand, for reports to leave out", opts, async () => {
  const db = fakeD1();
  db.raw.prepare("INSERT INTO internal_houses (house_id, note) VALUES (?, ?)").run("h".repeat(22), "the team's own");
  assert.deepEqual(table(db, "internal_houses", "house_id"), [{ house_id: "h".repeat(22), note: "the team's own" }]);
});
