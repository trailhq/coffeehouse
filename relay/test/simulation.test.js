// The simulated week (test/simulation.js): ten people across three install
// days, run through the relay's own Worker and Room code and the plugin's own
// install notes, on a simulated clock. What it must read as is set down here,
// worked out by hand from the story, before the run.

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
    { cohort: "2026-12-14", installs: 4, d0Joined: 3, d0Usage: 1, d1Usage: 2, d0JoinRate: 0.75, d0Rate: 0.25, d1Rate: 0.5 },
  ]);
});

test("the simulated week's tables: two coffeehouses, nine installs, nobody who opted out", opts, async () => {
  const { db, people } = await runSimulation();
  const all = (sql) => db.raw.prepare(sql).all().map((r) => ({ ...r }));
  const id = Object.fromEntries(people.map((p) => [p.name, p.installId]));
  const houses = all("SELECT created_by, visibility, installs_joined FROM houses ORDER BY created_at");
  assert.deepEqual(houses, [
    { created_by: id.Alex, visibility: "public", installs_joined: 6 },
    { created_by: id.Riley, visibility: "private", installs_joined: 2 },
  ]);
  const installs = Object.fromEntries(all("SELECT install_id, first_agent, latest_version, first_room_at, messages FROM installs").map((r) => [r.install_id, r]));
  assert.equal(Object.keys(installs).length, 9, "Quinn opted out: no install");
  assert.equal(id.Quinn, null);
  assert.equal(installs[id.Jordan].first_room_at, null, "Jordan installed and never joined a room, and still counts");
  assert.equal(installs[id.Alex].first_agent, "claude-code", "the agent Alex started with, though Codex came later");
  assert.equal(installs[id.Taylor].latest_version, "0.1.59");
  assert.equal(installs[id.Riley].messages, 1, "Riley's auto-answer isn't Riley's usage");
  assert.deepEqual(all("SELECT agent FROM events WHERE event = 'plugin_installed' AND install_id = '" + id.Alex + "' ORDER BY event_timestamp").map((r) => r.agent), ["claude-code", "codex"]);
  assert.equal(all("SELECT COUNT(*) AS n FROM rooms WHERE room_id != 'main'")[0].n, 1, "Alex's room inside H1");
});
