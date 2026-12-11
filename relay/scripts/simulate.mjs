// Runs the simulated week (test/simulation.js) and keeps what it made, for
// looking at and for dashboards:
//   node scripts/simulate.mjs <folder>
// writes simulation.sqlite (the events and the tables kept from them) and
// simulation.json (the same, with the week, who is who, and /metrics'
// report as of the Sunday after).
import fs from "node:fs";
import path from "node:path";
import { Metrics } from "../src/metrics.js";
import { WEEK, runSimulation } from "../test/simulation.js";

const out = process.argv[2];
if (!out) throw new Error("usage: node scripts/simulate.mjs <folder>");
fs.mkdirSync(out, { recursive: true });
const { db, people } = await runSimulation();
const file = path.resolve(out, "simulation.sqlite");
fs.rmSync(file, { force: true });
db.raw.exec(`VACUUM INTO '${file.replaceAll("'", "''")}'`);
const all = (table) => db.raw.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all().map((r) => ({ ...r }));
const asOf = "2026-12-20";
const report = await new Metrics(db).report(asOf);
const data = { asOf, people, week: WEEK, report, events: all("events"), installs: all("installs"), houses: all("houses"), rooms: all("rooms"), house_members: all("house_members") };
fs.writeFileSync(path.resolve(out, "simulation.json"), `${JSON.stringify(data, null, 2)}\n`);
console.log(`${data.events.length} events, ${data.installs.length} installs, ${data.houses.length} coffeehouses -> ${file}`);
