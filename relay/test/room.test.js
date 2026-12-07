// The room's Durable Object, run in Node against a stand-in for Cloudflare's
// runtime: SQLite from node:sqlite, sockets that record what they were sent,
// and a clock the test moves. Covers what only the object does: the sweep
// that drops silent connections, and telling the room who is active.

import assert from "node:assert/strict";
import { register } from "node:module";
import { test } from "node:test";
import { badgeKey } from "../src/badge.js";
import { ACTIVE_MS, SILENT_CLOSE, SILENT_MS, SWEEP_MS } from "../src/presence.js";
import { sha256 } from "../src/protocol.js";

// index.js imports the runtime's base class; outside it, a plain one will do.
register(
  "data:text/javascript," +
    encodeURIComponent(`
      const stub = "data:text/javascript," + encodeURIComponent("export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }");
      export async function resolve(specifier, context, next) {
        return specifier === "cloudflare:workers" ? { url: stub, shortCircuit: true } : next(specifier, context);
      }
    `),
);
globalThis.WebSocketRequestResponsePair = class {};

let sqlite = null;
try {
  sqlite = await import("node:sqlite");
} catch {
  // Node before 22.5: these tests are skipped.
}
const { Room } = await import("../src/index.js");

const START = 1_800_000_000_000;

function socket(name, { pinged = true, ...extra } = {}, now = START) {
  return {
    attachment: { name, login: null, githubId: null, room: "r".repeat(24), counted: false, connectedAt: now, activeAt: 0, ...extra },
    lastPing: pinged ? now : null,
    sent: [],
    closed: null,
    serializeAttachment(value) {
      this.attachment = structuredClone(value);
    },
    deserializeAttachment() {
      return this.attachment;
    },
    send(wire) {
      if (this.closed) throw new Error("closed");
      this.sent.push(JSON.parse(wire));
    },
    close(code, reason) {
      this.closed = { code, reason };
    },
    presence() {
      return this.sent.filter((f) => f.type === "presence").at(-1);
    },
  };
}

// A room holding `sockets`. A closed socket stays in getWebSockets(), as one
// whose peer is dead does on Cloudflare.
function roomWith(sockets) {
  const db = new sqlite.DatabaseSync(":memory:");
  const sql = {
    exec(query, ...params) {
      const rows = db.prepare(query).all(...params);
      return { toArray: () => rows, one: () => rows[0] };
    },
  };
  const ctx = {
    alarmAt: null,
    storage: {
      sql,
      getAlarm: async () => ctx.alarmAt,
      setAlarm: async (at) => void (ctx.alarmAt = at),
      deleteAlarm: async () => void (ctx.alarmAt = null),
    },
    setWebSocketAutoResponse() {},
    blockConcurrencyWhile: (fn) => fn(),
    getWebSockets: () => sockets,
    getWebSocketAutoResponseTimestamp: (ws) => (ws.lastPing == null ? null : new Date(ws.lastPing)),
    acceptWebSocket: (ws) => sockets.push(ws),
  };
  return { room: new Room(ctx, {}), ctx };
}

// Connecting through the room's own fetch, as the Worker hands it a request.
// Node has no WebSocketPair and won't build a 101 response, so both are
// stood in for here; the socket the room keeps is one of ours.
globalThis.WebSocketPair = class {
  constructor() {
    this[0] = socket(null);
    this[1] = socket(null);
  }
};
const NodeResponse = globalThis.Response;
globalThis.Response = class extends NodeResponse {
  constructor(body, init = {}) {
    super(body, init.status === 101 ? { ...init, status: 200 } : init);
    if (init.status === 101) {
      Object.defineProperty(this, "status", { value: 101 });
      this.webSocket = init.webSocket;
    }
  }
};
const TOKEN = "room-token";
const secret = (c) => c.repeat(43); // a member secret, as the plugin makes one
const agentHash = (c) => `${c.repeat(42)}A`; // a per-room hash of an agent account

// A room made by the holder of `creator`'s member secret, as POST /rooms makes it.
async function roomMadeBy(creator) {
  const sockets = [];
  const made = roomWith(sockets);
  await made.room.init(await sha256(TOKEN), creator ? await sha256(creator) : null);
  return { ...made, sockets };
}

async function connect(room, { name, member, agents }) {
  const url = new URL(`https://relay.test/rooms/${"r".repeat(24)}/ws`);
  url.searchParams.set("token", TOKEN);
  url.searchParams.set("name", name);
  url.searchParams.set("member", member);
  url.searchParams.set("count", "0");
  if (agents) url.searchParams.set("agents", agents.join(","));
  const res = await room.fetch(new Request(url));
  const ws = res.status === 101 ? room.ctx.getWebSockets().at(-1) : null;
  return { status: res.status, text: res.status === 101 ? "" : await res.text(), ws };
}
const lastOf = (ws, type) => ws.sent.filter((f) => f.type === type).at(-1);
const removing = async (room, ws, name) => {
  await room.webSocketMessage(ws, JSON.stringify({ type: "remove", name }));
  return ws.sent.filter((f) => f.type === "notice" || f.type === "error").at(-1);
};

const clock = (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: START });
  return {
    // Time passes; the sockets named keep pinging through it.
    pass(ms, ...pinging) {
      t.mock.timers.tick(ms);
      for (const ws of pinging) ws.lastPing = Date.now();
    },
  };
};
const opts = { skip: sqlite ? false : "needs node:sqlite (Node 22.5 or later)" };

test("a socket that stops pinging is dropped and leaves presence", opts, async (t) => {
  const time = clock(t);
  const prats = socket("Prats");
  const asleep = socket("Asleep");
  const { room, ctx } = roomWith([prats, asleep]);
  await room.scheduleSweep();
  assert.equal(ctx.alarmAt, START + SWEEP_MS);
  room.broadcastPresence();
  assert.deepEqual(prats.presence().members, ["Prats", "Asleep"]);

  // Two missed pings are not enough.
  time.pass(SILENT_MS - 1, prats);
  await room.alarm();
  assert.equal(asleep.closed, null);

  // A laptop asleep: the socket never closes, it just stops pinging.
  time.pass(1, prats);
  await room.alarm();
  assert.equal(asleep.closed?.code, SILENT_CLOSE);
  assert.equal(prats.closed, null);
  assert.deepEqual(prats.presence().members, ["Prats"]);
  assert.equal(ctx.alarmAt, Date.now() + SWEEP_MS, "the room still has a connection, so it keeps checking");

  // The dropped socket lingers until its peer answers, and must not return.
  room.broadcastPresence();
  assert.deepEqual(prats.presence().members, ["Prats"]);
  const told = asleep.sent.length;
  await room.webSocketMessage(prats, JSON.stringify({ type: "active" }));
  assert.equal(asleep.sent.length, told, "nothing more is sent to it");

  // The last one goes quiet too: the room is empty and stops its alarm.
  time.pass(SILENT_MS);
  ctx.alarmAt = null; // it fired
  await room.alarm();
  assert.equal(prats.closed?.code, SILENT_CLOSE);
  assert.equal(ctx.alarmAt, null);
});

test("a client that never pings gets a minute from connecting, then is dropped like any other", opts, async (t) => {
  const time = clock(t);
  const pinging = socket("Prats");
  const old = socket("Old", { pinged: false });
  const { room } = roomWith([pinging, old]);
  time.pass(SILENT_MS - 1, pinging);
  await room.alarm();
  assert.equal(old.closed, null);
  time.pass(1, pinging);
  await room.alarm();
  assert.equal(old.closed?.code, SILENT_CLOSE);
  assert.deepEqual(pinging.presence().members, ["Prats"]);
});

test("the alarm stops when the last connection closes", opts, async (t) => {
  clock(t);
  const only = socket("Prats");
  const { room, ctx } = roomWith([only]);
  await room.scheduleSweep();
  await room.webSocketClose(only);
  assert.equal(ctx.alarmAt, null);
});

test("presence says who is active; a turn makes someone active and ten quiet minutes make them idle", opts, async (t) => {
  const time = clock(t);
  const prats = socket("Prats");
  const anay = socket("Anay");
  const { room } = roomWith([prats, anay]);
  room.broadcastPresence();
  assert.deepEqual(anay.presence(), { type: "presence", members: ["Prats", "Anay"], signedIn: {}, requireSignIn: false, active: [] });

  await room.webSocketMessage(prats, JSON.stringify({ type: "active" }));
  assert.deepEqual(anay.presence().active, ["Prats"]);
  assert.deepEqual(prats.presence().active, ["Prats"]);

  // Still active a minute later: nothing changed, so nobody is told again.
  const told = anay.sent.length;
  time.pass(60_000, prats, anay);
  await room.webSocketMessage(prats, JSON.stringify({ type: "active" }));
  await room.alarm();
  assert.equal(anay.sent.length, told);

  // Ten minutes after the last turn, the sweep tells the room they went idle.
  time.pass(ACTIVE_MS - 1, prats, anay);
  await room.alarm();
  assert.equal(anay.sent.length, told);
  time.pass(1, prats, anay);
  await room.alarm();
  assert.deepEqual(anay.presence().active, []);
  assert.deepEqual(anay.presence().members, ["Prats", "Anay"], "idle, but still here");
});

test("one active session is enough, and a turn reported late counts from when it happened", opts, async (t) => {
  const time = clock(t);
  const overnight = socket("Prats");
  const working = socket("Prats");
  const anay = socket("Anay");
  const { room } = roomWith([overnight, working, anay]);
  await room.webSocketMessage(working, JSON.stringify({ type: "active" }));
  assert.deepEqual(anay.presence().active, ["Prats"]);
  assert.deepEqual(anay.presence().members, ["Prats", "Anay"]);

  // Anay reconnected: their last turn was nine minutes ago, so one more
  // minute makes them idle, not ten.
  await room.webSocketMessage(anay, JSON.stringify({ type: "active", ago: ACTIVE_MS - 60_000 }));
  assert.deepEqual(working.presence().active, ["Prats", "Anay"]);
  time.pass(60_000, overnight, working, anay);
  await room.alarm();
  assert.deepEqual(working.presence().active, ["Prats"]);

  // A turn from long ago doesn't make anyone active.
  await room.webSocketMessage(anay, JSON.stringify({ type: "active", ago: 3_600_000 }));
  assert.deepEqual(working.presence().active, ["Prats"]);
});

test("the badge counts active people, not open sessions", opts, async (t) => {
  clock(t);
  const prats = socket("Prats");
  const { room } = roomWith([prats, socket("Prats"), socket("Anay"), socket("Shrish")]);
  await room.init("token-hash");
  const url = new URL(`https://relay.example/rooms/${"r".repeat(24)}/badge/${await badgeKey("token-hash")}.json`);
  assert.equal((await (await room.badge(url)).json()).message, "0 active");
  await room.webSocketMessage(prats, JSON.stringify({ type: "active" }));
  assert.equal((await (await room.badge(url)).json()).message, "1 active");
});

// Removing someone from a room nobody signed in to. The room knows its
// creator by the member secret that made it, and each member by their secret
// and the per-room hashes of the agent accounts they connect with.
test("the room's creator removes a member, who then can't connect from that machine or that agent account", opts, async (t) => {
  clock(t);
  const { room } = await roomMadeBy(secret("a"));
  const alice = await connect(room, { name: "Alice", member: secret("a"), agents: [agentHash("a")] });
  const bob = await connect(room, { name: "Bob", member: secret("b"), agents: [agentHash("b")] });
  // The same machine, another folder, another name: one secret per machine.
  const robbie = await connect(room, { name: "Robbie", member: secret("b") });
  const carol = await connect(room, { name: "Carol", member: secret("c") });
  for (const c of [alice, bob, robbie, carol]) assert.equal(c.status, 101, c.text);

  assert.match((await removing(room, bob.ws, "Carol")).error, /only the room's owner/);
  assert.match((await removing(room, alice.ws, "Alice")).error, /can't remove yourself/);
  assert.match((await removing(room, alice.ws, "Nobody")).error, /nobody named "Nobody"/);

  const done = await removing(room, alice.ws, "Bob");
  assert.equal(done.type, "notice", JSON.stringify(done));
  assert.match(done.text, /Removed Bob/);
  for (const ws of [bob.ws, robbie.ws]) assert.deepEqual(ws.closed, { code: 4003, reason: "removed from this room by Alice" });
  assert.equal(carol.ws.closed, null, "nobody else is touched");
  assert.deepEqual(lastOf(alice.ws, "presence").members, ["Alice", "Carol"]);

  const back = async (name, member, agents) => connect(room, { name, member, agents });
  const refused = await back("Bobby", secret("b"));
  assert.equal(refused.status, 403);
  assert.match(refused.text, /removed from this room/);
  assert.equal((await back("Robert", secret("d"), [agentHash("b")])).status, 403, "a new machine on the same agent account");
  assert.equal((await back("Bob", secret("e"), [agentHash("e")])).status, 101, "a new machine and account isn't recognised, and the name is free again");
});

test("a ban covers every machine seen with the removed member's agent account", opts, async (t) => {
  clock(t);
  const { room } = await roomMadeBy(secret("a"));
  const alice = await connect(room, { name: "Alice", member: secret("a") });
  const desktop = await connect(room, { name: "Bob", member: secret("b"), agents: [agentHash("b")] });
  const laptop = await connect(room, { name: "Bob on the laptop", member: secret("l"), agents: [agentHash("b")] });
  assert.match((await removing(room, alice.ws, "Bob")).text, /Removed Bob/);
  assert.equal(laptop.ws.closed?.code, 4003, "the laptop shares the agent account, so it goes too");
  assert.equal((await connect(room, { name: "Laptop", member: secret("l") })).status, 403, "and it can't come back without sending the hash");
  assert.equal(desktop.ws.closed?.code, 4003);
});

test("in a room made before creators were recorded, nobody can remove without signing in", opts, async (t) => {
  clock(t);
  const { room } = await roomMadeBy(null);
  const alice = await connect(room, { name: "Alice", member: secret("a") });
  await connect(room, { name: "Bob", member: secret("b") });
  assert.match((await removing(room, alice.ws, "Bob")).error, /only the room's owner/);
});

test("agent hashes that aren't well formed are left out, and a client that sends none still connects", opts, async (t) => {
  clock(t);
  const { room } = await roomMadeBy(secret("a"));
  const junk = ["not-a-hash", "", agentHash("z").slice(1), `${agentHash("y")}!`];
  const odd = await connect(room, { name: "Odd", member: secret("o"), agents: junk });
  assert.equal(odd.status, 101, odd.text);
  assert.deepEqual(odd.ws.attachment.agents, []);
  const plain = await connect(room, { name: "Plain", member: secret("p") });
  assert.equal(plain.status, 101, plain.text);
});

test("in a room that requires sign-in, a signed-in owner removes a signed-in member and their GitHub account, as before", opts, async (t) => {
  clock(t);
  const { room } = await roomMadeBy(null);
  const alice = await connect(room, { name: "Alice", member: secret("a") });
  const bob = await connect(room, { name: "Bob", member: secret("b"), agents: [agentHash("b")] });
  // As sign-in leaves them: each name bound to a GitHub account, Alice the owner.
  room.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('owners', '[1]'), ('require_sign_in', '1')`);
  room.sql.exec(`UPDATE members SET github_id = 1, login = 'alice' WHERE name = ?`, "alice");
  room.sql.exec(`UPDATE members SET github_id = 2, login = 'bob' WHERE name = ?`, "bob");
  Object.assign(alice.ws.attachment, { githubId: 1, login: "alice" });
  Object.assign(bob.ws.attachment, { githubId: 2, login: "bob" });

  const done = await removing(room, alice.ws, "Bob");
  assert.equal(done?.type, "notice", JSON.stringify(done));
  assert.match(done.text, /Removed Bob \(GitHub bob\)/);
  assert.deepEqual(bob.ws.closed, { code: 4003, reason: "removed from this room by alice" });
  assert.equal(room.sql.exec(`SELECT by_login FROM removed WHERE github_id = 2`).toArray()[0]?.by_login, "alice");
});

// Two members on one agent account (one person testing with two sessions, or
// a shared account): removing one must not reach the owner through it.
test("a ban leaves out the agent accounts the remover or the creator also uses", opts, async (t) => {
  clock(t);
  const { room } = await roomMadeBy(secret("a"));
  const alice = await connect(room, { name: "Alice", member: secret("a"), agents: [agentHash("s")] });
  const bob = await connect(room, { name: "Bob", member: secret("b"), agents: [agentHash("s"), agentHash("b")] });
  const done = await removing(room, alice.ws, "Bob");
  assert.equal(done?.type, "notice", JSON.stringify(done));
  assert.equal(alice.ws.closed, null, "the owner stays connected");
  assert.equal(bob.ws.closed?.code, 4003);
  assert.equal((await connect(room, { name: "Alice again", member: secret("a"), agents: [agentHash("s")] })).status, 101, "and can connect again");
  assert.equal((await connect(room, { name: "Bobby", member: secret("b") })).status, 403, "Bob's machine is still out");
  assert.equal((await connect(room, { name: "Robert", member: secret("r"), agents: [agentHash("b")] })).status, 403, "and so is his own account");
  assert.equal((await connect(room, { name: "Sam", member: secret("x"), agents: [agentHash("s")] })).status, 101, "the shared account isn't banned");
});

// Review of #77: sign-in is a way in too, so a ban holds there.
test("a banned member can't sign in either", opts, async (t) => {
  clock(t);
  const { room } = await roomMadeBy(secret("a"));
  const alice = await connect(room, { name: "Alice", member: secret("a") });
  await connect(room, { name: "Bob", member: secret("b") });
  assert.match((await removing(room, alice.ws, "Bob")).text, /Removed Bob/);
  const res = await room.fetch(
    new Request(`https://relay.test/rooms/${"r".repeat(24)}/sign-in`, {
      method: "POST",
      body: JSON.stringify({ token: TOKEN, name: "Bobby", member: secret("b"), githubToken: "gho_any" }),
    }),
  );
  assert.equal(res.status, 403);
  assert.match(await res.text(), /removed from this room by Alice/);
});

test("each connection is told whether it owns the room", opts, async (t) => {
  clock(t);
  const { room } = await roomMadeBy(secret("a"));
  const alice = await connect(room, { name: "Alice", member: secret("a") });
  const bob = await connect(room, { name: "Bob", member: secret("b") });
  assert.deepEqual(lastOf(alice.ws, "seat"), { type: "seat", owner: true });
  assert.deepEqual(lastOf(bob.ws, "seat"), { type: "seat", owner: false });
});

// Owners other than the remover (a GitHub owner on another device, a relay
// admin) are never banned through an account they share with the member;
// anyone else who shares it goes too, and the remover is told who.
test("a ban leaves out every owner, and names everyone else it removes", opts, async (t) => {
  clock(t);
  const { room } = await roomMadeBy(secret("a"));
  room.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('owners', '[7]')`);
  const alice = await connect(room, { name: "Alice", member: secret("a") });
  const gina = await connect(room, { name: "Gina", member: secret("g"), agents: [agentHash("s")] });
  Object.assign(gina.ws.attachment, { githubId: 7, login: "gina" });
  room.sql.exec(`INSERT INTO devices (secret_hash, github_id, checked_at) VALUES (?, 7, 0)`, await sha256(secret("g")));
  // Bob uses the account he shares with Gina, and another he shares with Carol.
  const bob = await connect(room, { name: "Bob", member: secret("b"), agents: [agentHash("s"), agentHash("t")] });
  const carol = await connect(room, { name: "Carol", member: secret("c"), agents: [agentHash("t")] });
  const done = await removing(room, alice.ws, "Bob");
  assert.equal(done?.type, "notice", JSON.stringify(done));
  assert.equal(gina.ws.closed, null, "a GitHub owner sharing the account stays");
  assert.equal(bob.ws.closed?.code, 4003);
  assert.equal(carol.ws.closed?.code, 4003, "an ordinary member sharing it goes");
  assert.match(done.text, /Also removed[^.]*Carol/, "and the remover is told");
  assert.doesNotMatch(done.text, /Gina/);
  assert.equal((await connect(room, { name: "Gina again", member: secret("g"), agents: [agentHash("s")] })).status, 101);
});

test("a later ban doesn't take over an earlier ban's hold on a secret", opts, async (t) => {
  clock(t);
  const { room } = await roomMadeBy(secret("a"));
  const alice = await connect(room, { name: "Alice", member: secret("a") });
  await connect(room, { name: "Bob", member: secret("b") });
  room.sql.exec(`INSERT INTO bans (id, name, by_name, ts) VALUES (99, 'Bob', 'Alice', 0)`);
  room.sql.exec(`INSERT INTO banned_secrets (secret_hash, ban_id) VALUES (?, 99)`, await sha256(secret("b")));
  await removing(room, alice.ws, "Bob");
  assert.equal(room.sql.exec(`SELECT ban_id FROM banned_secrets WHERE secret_hash = ?`, await sha256(secret("b"))).toArray()[0].ban_id, 99);
});
