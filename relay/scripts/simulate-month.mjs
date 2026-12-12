// Runs the month simulation (test/month.js) through the relay's and the
// plugin's own code, checks the relay's MIS against what each person did,
// and keeps what it made:
//   node scripts/simulate-month.mjs <folder>
// writes month.sqlite (the events and the tables kept from them) and
// month.json (the MIS from Dec 1 to Jan 31, and counts of who and what).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { Metrics } from "../src/metrics.js";
import { expectedMis, month } from "../test/month.js";
import { runTimeline } from "../test/simulation.js";

const out = process.argv[2];
if (!out) throw new Error("usage: node scripts/simulate-month.mjs <folder>");
fs.mkdirSync(out, { recursive: true });
const from = "2026-12-01";
const to = "2027-01-31";
const started = Date.now();
const m = month();
const { db } = await runTimeline(m.timeline, m.names, { optedOut: m.optedOut });
const mis = await new Metrics(db).mis(from, to);
assert.deepEqual(mis, expectedMis(m.truth, from, to), "the relay's MIS matches what each person did");
const one = (sql) => db.raw.prepare(sql).get();
const counts = {
  people: m.names.length,
  optedOut: m.optedOut.size,
  installs: one("SELECT COUNT(*) AS n FROM installs").n,
  coffeehouses: one("SELECT COUNT(*) AS n FROM houses").n,
  roomsInside: one("SELECT COUNT(*) AS n FROM rooms WHERE room_id != 'main'").n,
  events: one("SELECT COUNT(*) AS n FROM events").n,
  messagesByPeople: one("SELECT COUNT(*) AS n FROM events WHERE event = 'message_sent' AND sent_by = 'person'").n,
  messagesByThemselves: one("SELECT COUNT(*) AS n FROM events WHERE event = 'message_sent' AND sent_by = 'automatic'").n,
  neverJoined: m.truth.filter((p) => p.joinDay === null).length,
};
const file = path.resolve(out, "month.sqlite");
fs.rmSync(file, { force: true });
db.raw.exec(`VACUUM INTO '${file.replaceAll("'", "''")}'`);
fs.writeFileSync(path.resolve(out, "month.json"), `${JSON.stringify({ from, to, counts, mis }, null, 2)}\n`);
console.log(JSON.stringify(counts));
console.log(`MIS matches, ${Math.round((Date.now() - started) / 1000)}s -> ${file}`);
