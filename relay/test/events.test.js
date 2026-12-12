// POST /events: an install's own P0 events, told before it is in any room,
// so an install that never joins one still counts (installs are installs):
// install_init, which agents it has run in (plugin_installed) and which
// versions it updated to (plugin_updated). Everything about rooms and
// messages the relay sees for itself, so it never comes this way.

import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeD1, opts } from "./harness.js";

const worker = (await import("../src/index.js")).default;
const ID = `1.${"a".repeat(22)}`;
const LA = "America/Los_Angeles";
const INSTALL = { install: ID, installed_at: "2026-12-11T18:00:00.000Z", installed_tz: LA, tz: LA };

const tell = (env, body) =>
  worker.fetch(
    new Request("https://relay.test/events", { method: "POST", headers: { "Content-Type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) }),
    env,
    { waitUntil() {} },
  );
const kept = (env) =>
  env.METRICS.raw
    .prepare("SELECT event, install_id, event_timestamp, event_timezone, agent, from_version, to_version FROM events ORDER BY rowid")
    .all()
    .map((r) => ({ ...r }));

test("an install says it exists, which agents it has run in and which versions it updated to, before it is in any room", opts, async () => {
  const env = { METRICS: fakeD1() };
  const body = {
    ...INSTALL,
    events: [
      { event: "plugin_installed", agent: "claude-code", event_timestamp: "2026-12-11T18:01:12.000Z", event_timezone: LA },
      { event: "plugin_updated", from_version: "0.1.57", to_version: "0.1.58", event_timestamp: "2026-12-11T18:30:00.000Z", event_timezone: LA },
    ],
  };
  assert.equal((await tell(env, body)).status, 204);
  assert.equal((await tell(env, body)).status, 204, "told again: still kept once");
  assert.deepEqual(kept(env), [
    { event: "install_init", install_id: ID, event_timestamp: "2026-12-11T18:00:00.000Z", event_timezone: LA, agent: null, from_version: null, to_version: null },
    { event: "plugin_installed", install_id: ID, event_timestamp: "2026-12-11T18:01:12.000Z", event_timezone: LA, agent: "claude-code", from_version: null, to_version: null },
    { event: "plugin_updated", install_id: ID, event_timestamp: "2026-12-11T18:30:00.000Z", event_timezone: LA, agent: null, from_version: "0.1.57", to_version: "0.1.58" },
  ]);
});

test("rooms and messages never come this way: the relay sees those for itself", opts, async () => {
  const env = { METRICS: fakeD1() };
  const events = ["house_created", "room_joined", "room_created", "message_sent", "install_init"].map((event) => ({ event, event_timestamp: "2026-12-12T17:30:00.000Z" }));
  assert.equal((await tell(env, { ...INSTALL, events })).status, 204);
  assert.deepEqual(kept(env).map((e) => [e.event, e.event_timestamp]), [["install_init", "2026-12-11T18:00:00.000Z"]]);
});

test("a body that isn't JSON, or has no well-formed install, is refused and nothing is kept", opts, async () => {
  const env = { METRICS: fakeD1() };
  assert.equal((await tell(env, "not json")).status, 400);
  assert.equal((await tell(env, { ...INSTALL, install: "2.nope" })).status, 400);
  assert.equal((await tell(env, { ...INSTALL, installed_at: "yesterday" })).status, 400);
  assert.deepEqual(kept(env), []);
});

test("with no usage database bound, it answers and keeps nothing", opts, async () => {
  assert.equal((await tell({}, INSTALL)).status, 204);
});

test("it counts against the address's connection allowance", opts, async () => {
  const env = { METRICS: fakeD1(), LIMIT_CONNECTS: { limit: async () => ({ success: false }) } };
  assert.equal((await tell(env, INSTALL)).status, 429);
  assert.deepEqual(kept(env), []);
});
