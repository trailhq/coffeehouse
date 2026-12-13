// The simulated week (test/simulation.js): ten people across three install
// days, run through the relay's own Worker and Room code and what the
// plugin's own code puts on each connection, on a simulated clock. What it
// must read as is set down here, worked out by hand from the story, before
// the run. Jordan installs and never joins a room, so no relay hears of
// Jordan: an install is counted once it connects to a relay.

import assert from "node:assert/strict";
import { test } from "node:test";
import { Metrics } from "../src/metrics.js";
import { opts } from "./harness.js";
import { runSimulation } from "./simulation.js";

test("the simulated week reads as designed: Install -> Join Room -> Message per cohort", opts, async () => {
  const { db } = await runSimulation();
  const { funnel } = await new Metrics(db).report("2026-12-20");
  assert.deepEqual(funnel, [
    { cohort: "2026-12-18", installs: 2, d0Joined: 2, d0Usage: 2, d1Usage: 1, d0JoinRate: 1, d0Rate: 1, d1Rate: 0.5 },
    { cohort: "2026-12-16", installs: 3, d0Joined: 2, d0Usage: 2, d1Usage: 1, d0JoinRate: 0.67, d0Rate: 0.67, d1Rate: 0.33 },
    { cohort: "2026-12-14", installs: 3, d0Joined: 3, d0Usage: 1, d1Usage: 2, d0JoinRate: 1, d0Rate: 0.33, d1Rate: 0.67 },
  ]);
});

// Wednesday, worked out from the story: Morgan, Riley and Casey install
// (Riley and Casey join that day); Alex (D2) adds Codex and talks from it,
// Riley (D0) talks in Claude Code, Casey (D0) in Codex. Alex's messages are
// Codex messages, though Alex started in Claude Code.
test("the simulated week's MIS: each message under the agent it was sent from", opts, async () => {
  const { db } = await runSimulation();
  const mis = await new Metrics(db).mis("2026-12-14", "2026-12-20");
  const zero = { users: 0, users_claude_code: 0, users_codex: 0, users_grok: 0, users_other: 0, messages: 0, messages_claude_code: 0, messages_codex: 0, messages_grok: 0, messages_other: 0, installs: 0, d0_joined: 0, d0: 0, d1: 0, d2: 0, d3: 0, d4: 0, d5: 0, d6: 0, d7: 0, d7_plus: 0, unknown_age: 0 };
  assert.deepEqual(mis.find((r) => r.day === "2026-12-16"), { ...zero, day: "2026-12-16", users: 3, users_claude_code: 1, users_codex: 2, messages: 4, messages_claude_code: 1, messages_codex: 3, installs: 3, d0_joined: 2, d0: 2, d2: 1 });
});

test("the simulated week's tables: two coffeehouses, eight installs, nobody who opted out or never connected", opts, async () => {
  const { db, people } = await runSimulation();
  const all = (sql) => db.raw.prepare(sql).all().map((r) => ({ ...r }));
  const id = Object.fromEntries(people.map((p) => [p.name, p.installId]));
  const houses = all("SELECT created_by, visibility, installs_joined FROM houses ORDER BY created_at");
  assert.deepEqual(houses, [
    { created_by: id.Alex, visibility: "public", installs_joined: 6 },
    { created_by: id.Riley, visibility: "private", installs_joined: 2 },
  ]);
  const installs = Object.fromEntries(all("SELECT install_id, first_agent, latest_version, first_room_at, messages FROM installs").map((r) => [r.install_id, r]));
  assert.equal(Object.keys(installs).length, 8, "Quinn opted out and Jordan never connected: no install for either");
  assert.equal(id.Quinn, null);
  assert.ok(id.Jordan, "Jordan's install is made on Jordan's machine");
  assert.equal(installs[id.Jordan], undefined, "and no relay hears of it until Jordan joins a room");
  assert.equal(installs[id.Alex].first_agent, "claude-code", "the agent Alex started with, though Codex came later");
  assert.equal(installs[id.Taylor].latest_version, "0.1.59");
  assert.equal(installs[id.Riley].messages, 1, "Riley's auto-answer isn't Riley's usage");
  assert.deepEqual(all("SELECT agent FROM events WHERE event = 'plugin_installed' AND install_id = '" + id.Alex + "' ORDER BY event_timestamp").map((r) => r.agent), ["claude-code", "codex"]);
  assert.equal(all("SELECT COUNT(*) AS n FROM rooms WHERE room_id != 'main'")[0].n, 1, "Alex's room inside H1");
});
