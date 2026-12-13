// The simulated week (test/simulation.js): ten people across three install
// days, run through the relay's own Worker and Room code and what the
// plugin's own code puts on each connection, on a simulated clock. What it
// must read as is set down here, worked out by hand from the story, before
// the run. Jordan installs and never joins a room, so no relay hears of
// Jordan: an install is counted once it connects to a relay. A new user's D0
// is the day of their first message: Alex Mon; Sam Tue (installed Mon);
// Riley and Casey Wed; Olive Thu (installed Mon) and Morgan Thu (installed
// Wed); Taylor and Jamie Fri.

import assert from "node:assert/strict";
import { test } from "node:test";
import { Metrics } from "../src/metrics.js";
import { opts } from "./harness.js";
import { runSimulation } from "./simulation.js";

test("the simulated week reads as designed: new users on the day of their first message, and who came back the next day", opts, async () => {
  const { db } = await runSimulation();
  const { cohorts } = await new Metrics(db).report("2026-12-20");
  assert.deepEqual(cohorts, [
    { cohort: "2026-12-18", newUsers: 2, d1Usage: 1, d7Usage: null, d1Rate: 0.5, d7Rate: null },
    { cohort: "2026-12-17", newUsers: 2, d1Usage: 0, d7Usage: null, d1Rate: 0, d7Rate: null },
    { cohort: "2026-12-16", newUsers: 2, d1Usage: 0, d7Usage: null, d1Rate: 0, d7Rate: null },
    { cohort: "2026-12-15", newUsers: 1, d1Usage: 0, d7Usage: null, d1Rate: 0, d7Rate: null },
    { cohort: "2026-12-14", newUsers: 1, d1Usage: 1, d7Usage: null, d1Rate: 1, d7Rate: null },
  ]);
});

// Wednesday, worked out from the story: Alex (D2, two days after a first
// message on Monday) adds Codex and talks from it; Riley and Casey send their
// first messages, each the day they installed: Riley in Claude Code, Casey in
// Codex. Alex's messages are Codex messages, though Alex started in Claude
// Code. Olive joined Monday and hasn't sent anything yet.
test("the simulated week's MIS: each message under the agent it was sent from", opts, async () => {
  const { db } = await runSimulation();
  const mis = await new Metrics(db).mis("2026-12-14", "2026-12-20");
  const zero = { users: 0, users_claude_code: 0, users_codex: 0, users_grok: 0, users_other: 0, messages: 0, messages_claude_code: 0, messages_codex: 0, messages_grok: 0, messages_other: 0, lag_0: 0, lag_1: 0, lag_2_3: 0, lag_4_7: 0, lag_8_plus: 0, joined_not_sent: 0, d0: 0, d1: 0, d2: 0, d3: 0, d4: 0, d5: 0, d6: 0, d7: 0, d7_plus: 0, unknown_age: 0 };
  // As D0 days, as of Sunday Dec 20: Wednesday's Riley and Casey (Casey back on Friday, D2); Thursday's Olive and Morgan.
  const notYet = { back_d5: null, back_d6: null, back_d7: null, back_d7_plus: null };
  assert.deepEqual(mis.find((r) => r.day === "2026-12-16"), { ...zero, day: "2026-12-16", users: 3, users_claude_code: 1, users_codex: 2, messages: 4, messages_claude_code: 1, messages_codex: 3, d0: 2, lag_0: 2, d2: 1, joined_not_sent: 1, back_d1: 0, back_d2: 1, back_d3: 0, back_d4: 0, ...notYet });
  assert.deepEqual(mis.find((r) => r.day === "2026-12-17"), { ...zero, day: "2026-12-17", users: 2, users_claude_code: 2, messages: 2, messages_claude_code: 2, d0: 2, lag_1: 1, lag_2_3: 1, back_d1: 0, back_d2: 0, back_d3: 0, back_d4: null, ...notYet }, "Morgan a day after installing, Olive three");
  const alex = mis.find((r) => r.day === "2026-12-14");
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map((n) => alex[`back_d${n}`]).concat(alex.back_d7_plus), [1, 1, 0, 0, 0, 0, null, null], "Monday's Alex, back Tuesday and Wednesday");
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
