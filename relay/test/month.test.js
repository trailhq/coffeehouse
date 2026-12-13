// The month simulation (test/month.js) checked against itself: the relay's
// MIS, from the events its own code recorded, matches what the generator
// says each person did, day by day. A short month here, to keep the suite
// quick; scripts/simulate-month.mjs runs the whole one the same way.

import assert from "node:assert/strict";
import { test } from "node:test";
import { Metrics } from "../src/metrics.js";
import { opts } from "./harness.js";
import { expectedMis, month } from "./month.js";
import { runTimeline } from "./simulation.js";

test("the relay's MIS matches what each simulated person did, day by day", opts, async () => {
  const config = { seed: 13, installDays: 4, perDay: [6, 8], until: "2026-12-14" };
  const m = month(config);
  assert.ok(m.truth.length >= 20, "people to count");
  assert.ok(m.truth.some((p) => p.joinDay === null), "someone never joins a room");
  assert.ok(m.truth.some((p) => Object.values(p.sendsBy).some((by) => Object.keys(by).length > 1)), "someone sends from two agents in a day");
  const { db } = await runTimeline(m.timeline, m.names, { optedOut: m.optedOut });
  const got = await new Metrics(db).mis("2026-12-01", "2026-12-14");
  assert.deepEqual(got, expectedMis(m.truth, "2026-12-01", "2026-12-14"));
  const visibilities = db.raw.prepare("SELECT DISTINCT house_visibility AS v FROM events WHERE house_visibility IS NOT NULL").all().map((r) => r.v);
  assert.deepEqual(visibilities, ["public"], "every coffeehouse is public");
});

test("the month keeps to at most 100 coffeehouses, and the same seed gives the same month", () => {
  const a = month();
  assert.ok(a.houses.length <= 100);
  assert.ok(a.houses.length >= 90, "most of the 100 get started");
  assert.equal(a.names[0], "Dec1User1");
  assert.deepEqual(month().timeline.slice(0, 50), a.timeline.slice(0, 50));
});
