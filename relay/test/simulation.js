// A simulated week of the P0 events, Phase 1: ten people, all in Los Angeles,
// across three install days (Mon Dec 14, Wed Dec 16, Fri Dec 18 2026). It
// runs the relay's own Worker and Room code, and the plugin's own install and
// what it says on each connection, on a simulated clock, into a SQLite
// database with the real migrations and triggers. Every event is the relay's
// own work from those connections. Phase 2 spreads people across time zones.
//
// The story, in Los Angeles time:
//   Mon  Alex starts coffeehouse H1 and talks D0, D1 and D2; adds Codex and
//        starts a room inside H1 on D2.
//        Sam joins H1 on D0 and first talks on D1.
//        Olive joins H1 on D0 and first talks on D3.
//        Jordan installs and never joins a room, so no relay hears of Jordan.
//   Wed  Riley starts private coffeehouse H2 and talks D0; on D1 only an
//        auto-answer goes out, which isn't Riley's usage.
//        Casey joins H2 at 11:45 pm (still D0), talks then and on D2.
//        Morgan joins H1 only on D1, and talks then.
//   Fri  Taylor joins H1 and talks D0; updates and talks D1.
//        Jamie installs at 10:30 pm (Saturday in UTC), joins and talks: D0.
//        Quinn opted out: connects and talks, and leaves no trace.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { installIdFor, installParams, readInstall } from "../../plugin/server/src/install.mjs";
import { fakeD1, installSocketRuntime, namespace, trackMetrics } from "./harness.js";

const RELAY = "https://relay.sim";
const LA = "America/Los_Angeles";

export const PEOPLE = ["Alex", "Sam", "Olive", "Jordan", "Riley", "Casey", "Morgan", "Taylor", "Jamie", "Quinn"];
const OPTED_OUT = new Set(["Quinn"]);

// Los Angeles local time ("2026-12-14 10:00", PST) as an instant.
const la = (local) => Date.parse(`${local.replace(" ", "T")}:00-08:00`);

// The week, in order: [Los Angeles time, who, what, and its details].
export const WEEK = [
  ["2026-12-14 10:00", "Alex", "install", { agent: "claude-code" }],
  ["2026-12-14 10:10", "Alex", "start", { house: "H1", visibility: "public" }],
  ["2026-12-14 10:30", "Alex", "say", { house: "H1" }],
  ["2026-12-14 11:00", "Sam", "install", { agent: "claude-code" }],
  ["2026-12-14 11:05", "Sam", "join", { house: "H1" }],
  ["2026-12-14 12:00", "Olive", "install", { agent: "claude-code" }],
  ["2026-12-14 12:30", "Olive", "join", { house: "H1" }],
  ["2026-12-14 13:00", "Jordan", "install", { agent: "codex" }],
  ["2026-12-15 10:00", "Alex", "say", { house: "H1" }],
  ["2026-12-15 12:00", "Sam", "say", { house: "H1" }],
  ["2026-12-16 09:00", "Morgan", "install", { agent: "claude-code" }],
  ["2026-12-16 09:15", "Alex", "install", { agent: "codex" }],
  ["2026-12-16 09:20", "Alex", "say", { house: "H1" }],
  ["2026-12-16 09:30", "Alex", "room", { house: "H1", room: "planning01" }],
  ["2026-12-16 09:35", "Alex", "say", { house: "H1", room: "planning01" }],
  ["2026-12-16 10:00", "Riley", "install", { agent: "claude-code" }],
  ["2026-12-16 10:05", "Riley", "start", { house: "H2", visibility: "private" }],
  ["2026-12-16 10:20", "Riley", "say", { house: "H2" }],
  ["2026-12-16 11:00", "Casey", "install", { agent: "codex" }],
  ["2026-12-16 23:45", "Casey", "join", { house: "H2" }],
  ["2026-12-16 23:46", "Casey", "say", { house: "H2" }],
  ["2026-12-17 09:00", "Morgan", "join", { house: "H1" }],
  ["2026-12-17 09:30", "Morgan", "say", { house: "H1" }],
  ["2026-12-17 10:00", "Olive", "say", { house: "H1" }],
  ["2026-12-17 18:00", "Riley", "say", { house: "H2", sentBy: "automatic" }],
  ["2026-12-18 09:00", "Taylor", "install", { agent: "claude-code" }],
  ["2026-12-18 09:05", "Taylor", "join", { house: "H1" }],
  ["2026-12-18 09:10", "Taylor", "say", { house: "H1" }],
  ["2026-12-18 10:30", "Casey", "say", { house: "H2" }],
  ["2026-12-18 12:00", "Quinn", "join", { house: "H1" }],
  ["2026-12-18 12:05", "Quinn", "say", { house: "H1" }],
  ["2026-12-18 22:30", "Jamie", "install", { agent: "claude-code" }],
  ["2026-12-18 22:35", "Jamie", "join", { house: "H1" }],
  ["2026-12-18 22:40", "Jamie", "say", { house: "H1" }],
  ["2026-12-19 09:00", "Taylor", "install", { agent: "claude-code", version: "0.1.59" }],
  ["2026-12-19 09:10", "Taylor", "say", { house: "H1" }],
];

// Runs the week. Gives back the database (with .raw, the SQLite itself), and
// each person's install id on the relay (null for someone who opted out).
export function runSimulation() {
  return runTimeline(WEEK, PEOPLE, { optedOut: OPTED_OUT });
}

// Runs any timeline of [Los Angeles time, who, what, details], in order, for
// the people named: install (an agent's first run, or a new version of the
// plugin), start (a coffeehouse), join (one), say (from one of the person's
// agents, when it names one), room (start a room inside one) and roomjoin
// (join a room inside one).
export async function runTimeline(timeline, names, { optedOut = new Set() } = {}) {
  installSocketRuntime();
  const { default: worker, Room } = await import("../src/index.js");
  const { Directory } = await import("../src/directory.js");
  const { sha256 } = await import("../src/protocol.js");
  const db = fakeD1();
  const env = { METRICS: db };
  env.ROOMS = namespace(Room, env);
  env.DIRECTORY = namespace(Directory, env);
  const ctx = { waitUntil() {} };
  // Metrics writes are fired and forgotten: each step lets them land first.
  const settle = await trackMetrics();

  // The simulated clock: every Date in the relay's code reads it.
  const RealDate = globalThis.Date;
  let current = 0;
  globalThis.Date = class extends RealDate {
    constructor(...args) {
      super(...(args.length ? args : [current]));
    }
    static now() {
      return current;
    }
  };

  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-sim-"));
  const people = new Map(
    names.map((name) => [
      name,
      {
        name,
        home: path.join(scratch, name.toLowerCase()),
        member: `${name}${"m".repeat(43)}`.slice(0, 43),
        optedOut: optedOut.has(name),
        sockets: new Map(),
        sent: 0,
        made: null,
        installId: null,
        agent: null,
        version: null,
      },
    ]),
  );
  const houses = new Map();

  // The plugin's first run (server.mjs): its install, made on the machine and
  // told to no relay. An agent or version new to the person is a session of
  // it starting, which connects to each coffeehouse they're in, saying which
  // agent and version it is.
  const install = async (p, { agent, version = "0.1.58" }) => {
    p.agent = agent;
    p.version = version;
    if (!p.optedOut) {
      fs.mkdirSync(p.home, { recursive: true });
      p.made = readInstall(p.home, { now: current, timezone: LA });
      p.installId = installIdFor(p.made.secret, RELAY);
    }
    for (const key of p.sockets.keys()) await connect(p, key);
  };

  // What the plugin puts on a connection (relay-client.mjs): the install and
  // its agent and version, or count=0 for someone who opted out.
  const connect = async (p, key) => {
    const h = houses.get(key);
    const q = new URLSearchParams({ token: h.token, name: p.name, member: p.member, rooms: "1" });
    if (p.optedOut) q.set("count", "0");
    else {
      const own = installParams({ id: p.installId, installedAt: p.made.createdAt, timezone: p.made.timezone }, { agent: p.agent, version: p.version, timezone: LA });
      for (const [k, v] of Object.entries(own)) q.set(k, v);
    }
    const res = await h.stub.fetch(new Request(`${RELAY}/rooms/${h.room}/ws?${q}`));
    if (!res.upgraded) throw new Error(`${p.name} couldn't connect to ${key}: ${res.status} ${await res.text()}`);
    p.sockets.set(key, h.accepted.at(-1));
  };

  const start = async (p, { house: key, visibility }) => {
    const res = await worker.fetch(
      new Request(`${RELAY}/rooms`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ creator: await sha256(p.member), visibility }) }),
      env,
      ctx,
    );
    const { room, token } = await res.json();
    const stub = env.ROOMS.getByName(room);
    const accepted = [];
    const accept = stub.ctx.acceptWebSocket;
    stub.ctx.acceptWebSocket = (ws) => {
      accepted.push(ws);
      accept(ws);
    };
    houses.set(key, { room, token, stub, accepted, visibility });
    await connect(p, key);
  };

  const join = async (p, { house: key }) => {
    const h = houses.get(key);
    // A private coffeehouse lets in whoever redeemed an invite to it.
    if (h.visibility === "private") h.stub.sql.exec(`INSERT OR IGNORE INTO admitted (secret_hash, via, at) VALUES (?, 'invite', ?)`, await sha256(p.member), current);
    await connect(p, key);
  };

  const frame = (p, key, f) => houses.get(key).stub.webSocketMessage(p.sockets.get(key), JSON.stringify(f));

  // A message from another of the person's agents: that agent's session,
  // which connects as itself.
  const say = async (p, { house: key, room, sentBy = "person", agent }) => {
    if (agent && agent !== p.agent) {
      p.agent = agent;
      await connect(p, key);
    }
    p.sent += 1;
    return frame(p, key, {
      type: "send",
      id: `${p.name}-${p.sent}`,
      payload: "sealed",
      event: "message_sent",
      sent_by: sentBy,
      ...(room && { room }),
    });
  };

  const room = (p, { house: key, room: rid }) => frame(p, key, { type: "room_create", rid, meta: "sealed", visibility: "public" });

  const roomjoin = (p, { house: key, room: rid }) => frame(p, key, { type: "room_join", room: rid });

  const act = { install, start, join, say, room, roomjoin };
  try {
    for (const [local, name, what, details] of timeline) {
      await settle();
      current = la(local);
      await act[what](people.get(name), details);
    }
    await settle();
  } finally {
    globalThis.Date = RealDate;
    fs.rmSync(scratch, { recursive: true, force: true });
  }
  return { db, people: [...people.values()].map((p) => ({ name: p.name, installId: p.installId })) };
}
