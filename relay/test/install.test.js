// The P0 events as the relay works them out from what it already sees:
// install_init from the connection (the install id, when it was made, and its
// time zone), plugin_installed and plugin_updated from the agent and plugin
// version the connection says, and message_sent from each send that says it
// is one, with sent_by: person (approved by them) or automatic (an away note,
// "Back.", an auto-answer). A reaction is no message_sent. Every time but the
// install's own is the relay's clock.

import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeD1, installSocketRuntime, namespace, opts, trackMetrics } from "./harness.js";

const { Room } = await import("../src/index.js");
const { Directory } = await import("../src/directory.js");
const { installFrom } = await import("../src/metrics.js");
const { parseClientFrame, sha256 } = await import("../src/protocol.js");

const HOUSE = "b".repeat(24);
const TOKEN = "t".repeat(43);
const ID = `1.${"a".repeat(22)}`;
const LA = "America/Los_Angeles";
const params = (q) => new URL(`https://relay.test/rooms/${HOUSE}/ws?${q}`).searchParams;
// The relay writes each event without waiting for the last, so rows land in
// whatever order their writes finish: compare them as a set.
const anyOrder = (rows) => rows.map((r) => JSON.stringify(Array.isArray(r) ? r : Object.fromEntries(Object.entries(r).sort()))).sort();

test("an install, the day it was made and its time zone are read from the connection", () => {
  assert.deepEqual(installFrom(params(`install=${ID}&installed_on=2026-12-11&installed_tz=${LA}`)), {
    id: ID,
    installedOn: "2026-12-11",
    timezone: LA,
  });
  assert.deepEqual(installFrom(params(`install=${ID}&installed_on=2026-12-11`)), { id: ID, installedOn: "2026-12-11", timezone: null }, "no time zone is still an install");
});

test("the agent and plugin version on a connection are read with its install, when they are ones the counts know", () => {
  const base = `install=${ID}&installed_on=2026-12-11&installed_tz=${LA}`;
  const got = installFrom(params(`${base}&agent=codex&version=0.1.58`));
  assert.deepEqual([got.agent, got.version], ["codex", "0.1.58"]);
  const odd = installFrom(params(`${base}&agent=robot&version=${"9".repeat(40)}`));
  assert.equal("agent" in odd, false, "only claude-code, codex, grok or other");
  assert.equal("version" in odd, false, "only a version that looks like one");
  assert.equal(installFrom(params("agent=codex&version=0.1.58")), null, "never without an install");
});

test("a connection without a well-formed install id or install day is counted by seat only", () => {
  for (const q of ["", `install=${ID}`, "installed_on=2026-12-11", `install=2.${"a".repeat(22)}&installed_on=2026-12-11`, `install=1.${"a".repeat(21)}!&installed_on=2026-12-11`, `install=${ID}&installed_on=yesterday`]) {
    assert.equal(installFrom(params(q)), null, q);
  }
});

// Only the day an install was made, never the time: one exact time, sent to
// every relay, would let two relays match an install's different ids.
test("a relay never reads the exact time an install was made, only its day", () => {
  for (const q of [`install=${ID}&installed_at=2026-12-11T18:00:00.000Z&installed_tz=${LA}`, `install=${ID}&installed_on=2026-12-11T18:00:00.000Z`, `install=${ID}&installed_on=2026-02-30`, `install=${ID}&installed_on=2026-13-01`]) {
    assert.equal(installFrom(params(q)), null, q);
  }
});

test("a send says which event it is and who sent it; when and where it happened are never taken from it", () => {
  const send = (extra) => parseClientFrame(JSON.stringify({ type: "send", id: "m1", payload: "p", ...extra }));
  const own = send({ event: "message_sent", event_timestamp: "2026-12-12T17:30:00.000Z", event_timezone: LA, sent_by: "person" });
  assert.deepEqual([own.event, own.sentBy], ["message_sent", "person"]);
  assert.equal("eventTimestamp" in own || "eventTimezone" in own, false, "the sender's clock and time zone are ignored");
  assert.equal(send({ sent_by: "automatic" }).sentBy, "automatic");
  assert.equal("sentBy" in send({ sent_by: "robot" }), false, "only person or automatic");
  assert.equal("event" in send({}), false);
});

async function setup() {
  const METRICS = fakeD1();
  const env = { METRICS };
  env.DIRECTORY = namespace(Directory, env);
  env.ROOMS = namespace(Room, env);
  const room = env.ROOMS.getByName(HOUSE);
  await room.init(await sha256(TOKEN), await sha256("c".repeat(43)), "public");
  const sockets = [];
  room.ctx.getWebSockets = () => sockets;
  const join = (name, attachment) => {
    const ws = {
      attachment: { name, login: null, githubId: null, room: HOUSE, connectedAt: Date.now(), activeAt: 0, secretHash: "h", tokenHash: "t", rooms: true, ...attachment },
      sent: [],
      serializeAttachment(v) {
        this.attachment = structuredClone(v);
      },
      deserializeAttachment() {
        return this.attachment;
      },
      send(wire) {
        this.sent.push(JSON.parse(wire));
      },
      close() {},
    };
    sockets.push(ws);
    return ws;
  };
  const say = (ws, frame) => room.webSocketMessage(ws, JSON.stringify(frame));
  // Metrics writes are fired and forgotten; let them land.
  const settle = await trackMetrics();
  const events = async () => {
    await settle();
    return METRICS.raw.prepare("SELECT event, install_id, event_timestamp, event_timezone, received_timestamp, sent_by, agent FROM events ORDER BY rowid").all().map((r) => ({ ...r }));
  };
  return { join, say, events };
}

const INSTALL = { id: ID, installedOn: "2026-12-11", timezone: LA };

const message = (id, eventTimestamp, sentBy, extra = {}) => ({ type: "send", id, payload: "sealed", event: "message_sent", event_timestamp: eventTimestamp, event_timezone: LA, sent_by: sentBy, ...extra });

test("every message that goes out is a message_sent, with who sent it; a reaction is none", opts, async () => {
  const { join, say, events } = await setup();
  const asha = join("Asha", { counted: true, install: INSTALL });
  await say(asha, message("m1", "2026-12-12T17:30:00.000Z", "person"));
  await say(asha, message("m1", "2026-12-12T17:30:00.000Z", "person")); // resent after a reconnect
  await say(asha, message("m2", "2026-12-12T17:35:00.000Z", "automatic"));
  await say(asha, { type: "room_create", rid: "pricing0001", meta: "m" });
  await say(asha, message("m3", "2026-12-12T17:40:00.000Z", "person", { room: "pricing0001" }));
  await say(asha, { type: "send", id: "m4", payload: "a reaction", room: "pricing0001", event: "reaction_sent", event_timestamp: "2026-12-12T17:41:00.000Z", sent_by: "person" });
  const got = (await events()).filter((e) => e.event === "message_sent");
  assert.deepEqual(
    anyOrder(got.map((e) => [e.event, e.install_id, e.event_timezone, e.sent_by])),
    anyOrder([
      ["message_sent", ID, LA, "person"],
      ["message_sent", ID, LA, "automatic"],
      ["message_sent", ID, LA, "person"],
    ]),
  );
  assert.match(got[0].received_timestamp, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
});

test("a message is dated by the relay's clock, in the connection's time zone, never by what the send says", opts, async () => {
  const { join, say, events } = await setup();
  const asha = join("Asha", { counted: true, install: { ...INSTALL, currentTimezone: "Asia/Kolkata" } });
  const before = Date.now();
  await say(asha, message("m1", "2020-01-01T00:00:00.000Z", "person"));
  const [sent] = await events();
  assert.equal(sent.event_timestamp, sent.received_timestamp, "the time the room shows for it");
  assert.ok(Date.parse(sent.event_timestamp) >= before);
  assert.equal(sent.event_timezone, "Asia/Kolkata", "where the person is now, from the connection");
});

// Each agent's session connects as itself, so a message is from the agent of
// the connection it came on: one install, two agents, each message its own.
test("a message keeps the agent of the connection it was sent on; one from before the agent said what it is keeps none", opts, async () => {
  const { join, say, events } = await setup();
  const claude = join("Asha", { counted: true, install: { ...INSTALL, agent: "claude-code" } });
  const codex = join("Asha Codex", { counted: true, install: { ...INSTALL, agent: "codex" } });
  const early = join("Asha early", { counted: true, install: INSTALL });
  // Each lands before the next is sent: the relay writes them without waiting.
  for (const [ws, id, extra] of [[claude, "m1"], [codex, "m2"], [early, "m3"], [codex, "m4", { agent: "grok" }]]) {
    await say(ws, message(id, "2026-12-12T17:30:00.000Z", "person", extra));
    await events();
  }
  const sent = (await events()).filter((e) => e.event === "message_sent");
  assert.deepEqual(sent.map((e) => e.agent), ["claude-code", "codex", null, "codex"], "never what the send says");
});

test("a send that doesn't say which event it is records none", opts, async () => {
  const { join, say, events } = await setup();
  await say(join("Asha", { counted: true, install: INSTALL }), { type: "send", id: "m1", payload: "hi" });
  assert.deepEqual(await events(), []);
});

test("someone who opted out, or a client that sends no install id, has no events", opts, async () => {
  const { join, say, events } = await setup();
  await say(join("Ben", { counted: false, install: INSTALL }), message("m1", "2026-12-12T17:30:00.000Z", "person"));
  await say(join("Cleo", { counted: true }), message("m2", "2026-12-12T17:30:00.000Z", "person"));
  assert.deepEqual(await events(), []);
});

// What the relay sees for itself: a coffeehouse started (its creator's first
// connection), an install joining a room (a new name in a coffeehouse, or a
// room inside it joined or started), a room started inside it, and where each
// message went. These take the connection's own time zone, which may differ
// from the one the install was made in.
installSocketRuntime();
const CREATOR = "c".repeat(43);
const KOLKATA = "Asia/Kolkata";
const ID_B = `1.${"b".repeat(22)}`;
const PROPS = "event, install_id, event_timezone, house_id, house_visibility, room_id, room_visibility, sent_by";

async function house(visibility = "public") {
  const METRICS = fakeD1();
  const env = { METRICS };
  env.DIRECTORY = namespace(Directory, env);
  env.ROOMS = namespace(Room, env);
  const room = env.ROOMS.getByName(HOUSE);
  await room.init(await sha256(TOKEN), await sha256(CREATOR), visibility);
  const accepted = [];
  const accept = room.ctx.acceptWebSocket;
  room.ctx.acceptWebSocket = (ws) => {
    accepted.push(ws);
    accept(ws);
  };
  const connect = async (name, member, { install = ID, tz = LA, count, agent, version } = {}) => {
    // install: null is a plugin from before install ids.
    const q = new URLSearchParams({ token: TOKEN, name, member, ...(install && { install, installed_on: "2026-12-11", installed_tz: LA }), tz, rooms: "1", ...(count === 0 && { count: "0" }), ...(agent && { agent }), ...(version && { version }) });
    const res = await room.fetch(new Request(`https://relay.test/rooms/${HOUSE}/ws?${q}`));
    assert.equal(res.upgraded, true, await res.text());
    return accepted.at(-1);
  };
  const say = (ws, frame) => room.webSocketMessage(ws, JSON.stringify(frame));
  const settle = await trackMetrics();
  const events = async () => {
    await settle();
    return METRICS.raw.prepare(`SELECT ${PROPS} FROM events ORDER BY rowid`).all().map((r) => ({ ...r }));
  };
  const seatHouse = () => METRICS.raw.prepare("SELECT DISTINCT room FROM seat_days").all()[0]?.room;
  const plugin = async () => {
    await settle();
    return METRICS.raw
      .prepare("SELECT event, install_id, agent, from_version, to_version, event_timezone, event_timestamp, received_timestamp FROM events WHERE event IN ('plugin_installed', 'plugin_updated') ORDER BY rowid")
      .all()
      .map((r) => ({ ...r }));
  };
  const arrivals = async () => {
    await settle();
    return METRICS.raw
      .prepare("SELECT install_id, arrived_as FROM events WHERE event = 'install_init' ORDER BY rowid")
      .all()
      .map((r) => [r.install_id, r.arrived_as]);
  };
  return { connect, say, events, seatHouse, plugin, arrivals, settle };
}

const none = { event_timezone: LA, house_id: null, house_visibility: null, room_id: null, room_visibility: null, sent_by: null };

test("a coffeehouse's creator connecting first is house_created and room_joined main; a member's first connection is room_joined main", opts, async () => {
  const { connect, events, seatHouse } = await house("public");
  await connect("Alex", CREATOR);
  await connect("Alex", CREATOR);
  await connect("Sam", "s".repeat(43), { install: ID_B });
  await connect("Otto", "o".repeat(43), { install: `1.${"o".repeat(22)}`, count: 0 });
  const got = await events();
  const h = seatHouse();
  assert.match(h, /^[A-Za-z0-9_-]{22}$/);
  assert.deepEqual(anyOrder(got), anyOrder([
    { ...none, event: "install_init", install_id: ID },
    { ...none, event: "house_created", install_id: ID, house_id: h, house_visibility: "public" },
    { ...none, event: "room_joined", install_id: ID, house_id: h, house_visibility: "public", room_id: "main", room_visibility: "public" },
    { ...none, event: "install_init", install_id: ID_B },
    { ...none, event: "room_joined", install_id: ID_B, house_id: h, house_visibility: "public", room_id: "main", room_visibility: "public" },
  ]));
});

test("a room started inside the coffeehouse is room_created and its creator's room_joined; another member joining it is room_joined", opts, async () => {
  const { connect, say, events, settle } = await house("public");
  const alex = await connect("Alex", CREATOR);
  const sam = await connect("Sam", "s".repeat(43), { install: ID_B });
  await say(alex, { type: "room_create", rid: "pricing0001", meta: "sealed", visibility: "public" });
  await settle(); // the relay writes without waiting: Alex's events land before Sam joins
  await say(sam, { type: "room_join", room: "pricing0001" });
  await say(sam, { type: "room_join", room: "pricing0001" });
  const inner = (await events()).filter((e) => e.room_id && e.room_id !== "main");
  assert.deepEqual(
    anyOrder(inner.map((e) => [e.event, e.install_id, e.room_visibility])),
    anyOrder([
      ["room_created", ID, "public"],
      ["room_joined", ID, "public"],
      ["room_joined", ID_B, "public"],
    ]),
  );
  assert.equal(new Set(inner.map((e) => e.room_id)).size, 1, "one room, one id");
});

test("a message says which coffeehouse and room it went to", opts, async () => {
  const { connect, say, events } = await house("private");
  const alex = await connect("Alex", CREATOR);
  await say(alex, message("m1", "2026-12-12T17:30:00.000Z", "person"));
  await say(alex, { type: "room_create", rid: "pricing0001", meta: "sealed", visibility: "public" });
  await say(alex, message("m2", "2026-12-12T17:35:00.000Z", "automatic", { room: "pricing0001" }));
  const sent = (await events()).filter((e) => e.event === "message_sent");
  const joined = (await events()).find((e) => e.event === "room_created");
  assert.deepEqual(
    anyOrder(sent.map((e) => [e.sent_by, e.house_visibility, e.room_id, e.room_visibility])),
    anyOrder([
      ["person", "private", "main", "private"],
      ["automatic", "private", joined.room_id, "public"],
    ]),
  );
});

test("what the relay sees for itself takes the connection's time zone, not the one the install was made in", opts, async () => {
  const { connect, events } = await house("public");
  await connect("Alex", CREATOR, { tz: KOLKATA });
  // Written without waiting, so in whatever order they land.
  assert.deepEqual(Object.fromEntries((await events()).map((e) => [e.event, e.event_timezone])), {
    install_init: LA,
    house_created: KOLKATA,
    room_joined: KOLKATA,
  });
});

// Which agents an install runs and which versions it moved to, worked out by
// the relay from each connection's agent and version: an agent new to the
// install is its plugin_installed, and a version newer than any it was seen
// on is its plugin_updated. At the relay's time, in the connection's zone.
test("the agent and version a connection says become the install's plugin_installed and plugin_updated, worked out by the relay", opts, async () => {
  const { connect, plugin, settle } = await house("public");
  const as = async (name, member, o) => {
    await connect(name, member, o);
    await settle();
  };
  const SAM = "s".repeat(43);
  await as("Alex", CREATOR, { agent: "claude-code", version: "0.1.57" });
  await as("Alex", CREATOR, { agent: "claude-code", version: "0.1.57" });
  await as("Alex", CREATOR, { agent: "codex", version: "0.1.57" });
  await as("Alex", CREATOR, { agent: "claude-code", version: "0.1.58" });
  await as("Alex", CREATOR, { agent: "codex", version: "0.1.57" }); // Codex not yet updated
  await as("Alex", CREATOR, { agent: "claude-code", version: "0.1.58" });
  await as("Alex", CREATOR, { agent: "claude-code", version: "0.1.100" });
  await as("Sam", SAM, { install: ID_B, tz: KOLKATA, version: "0.1.57" }); // before the agent said what it is
  await as("Sam", SAM, { install: ID_B, tz: KOLKATA, agent: "grok", version: "0.1.58" });
  await as("Otto", "o".repeat(43), { install: `1.${"o".repeat(22)}`, count: 0, agent: "codex", version: "0.1.58" });
  const got = await plugin();
  assert.deepEqual(
    got.map((e) => [e.event, e.install_id, e.agent, e.from_version, e.to_version, e.event_timezone]),
    [
      ["plugin_installed", ID, "claude-code", null, "0.1.57", LA],
      ["plugin_installed", ID, "codex", null, "0.1.57", LA],
      ["plugin_updated", ID, null, "0.1.57", "0.1.58", LA],
      ["plugin_updated", ID, null, "0.1.58", "0.1.100", LA],
      ["plugin_installed", ID_B, "grok", null, "0.1.58", KOLKATA],
    ],
  );
  for (const e of got) assert.equal(e.event_timestamp, e.received_timestamp, "by the relay's clock");
});

// How an install arrived, decided once, at its first connection: under a name
// new to the coffeehouse (new), or under one already in it (member): someone
// from before install ids, one of theirs on another device, or someone whose
// joining went uncounted (opted out, or on a plugin from before install ids).
// A member's install never starts with a plugin_installed: its first agent is
// a plugin_updated from before install ids, with no from_version. So a
// teammate updating isn't counted as a newcomer installing.
test("an install whose first connection comes under a name already in the coffeehouse arrived as a member: its first agent is a plugin_updated from before install ids, never a plugin_installed", opts, async () => {
  const { connect, plugin, arrivals, settle } = await house("public");
  const as = async (name, member, o) => {
    await connect(name, member, o);
    await settle();
  };
  const SAM = "s".repeat(43);
  const OTTO = "o".repeat(43);
  const ID_O = `1.${"o".repeat(22)}`;
  await as("Alex", CREATOR, { install: null }); // a plugin from before install ids
  await as("Alex", CREATOR, { agent: "claude-code", version: "0.1.62" }); // updated
  await as("Alex", CREATOR, { agent: "claude-code", version: "0.1.62" });
  await as("Alex", CREATOR, { agent: "codex", version: "0.1.62" }); // Codex added later: an agent new to the install
  await as("Alex", CREATOR, { agent: "claude-code", version: "0.1.63" });
  await as("Sam", SAM, { install: ID_B, agent: "grok", version: "0.1.62" }); // a newcomer
  await as("Otto", OTTO, { install: ID_O, count: 0, agent: "codex", version: "0.1.62" }); // opted out: joins uncounted
  await as("Otto", OTTO, { install: ID_O, agent: "codex", version: "0.1.62" }); // opts in
  assert.deepEqual(await arrivals(), [
    [ID, "member"],
    [ID_B, "new"],
    [ID_O, "member"],
  ]);
  assert.deepEqual(
    (await plugin()).map((e) => [e.event, e.install_id, e.agent, e.from_version, e.to_version]),
    [
      ["plugin_updated", ID, "claude-code", null, "0.1.62"],
      ["plugin_installed", ID, "codex", null, "0.1.62"],
      ["plugin_updated", ID, null, "0.1.62", "0.1.63"],
      ["plugin_installed", ID_B, "grok", null, "0.1.62"],
      ["plugin_updated", ID_O, "codex", null, "0.1.62"],
    ],
  );
});

test("how an install arrived is decided at its first connection, even one that doesn't say its agent yet, and a later name doesn't change it", opts, async () => {
  const { connect, plugin, arrivals, settle } = await house("public");
  const as = async (name, member, o) => {
    await connect(name, member, o);
    await settle();
  };
  const SAM = "s".repeat(43);
  await as("Alex", CREATOR, { install: null });
  await as("Alex", CREATOR, { version: "0.1.62" }); // updated; the agent hasn't said what it is yet
  await as("Alex", CREATOR, { agent: "claude-code", version: "0.1.62" });
  await as("Ari", "r".repeat(43), { agent: "claude-code", version: "0.1.62" }); // the same install, under a name new here
  await as("Sam", SAM, { install: ID_B, version: "0.1.62" }); // a newcomer whose agent hasn't said what it is: the name is claimed
  await as("Sam", SAM, { install: ID_B, agent: "grok", version: "0.1.62" }); // the name is now in the coffeehouse; the install still arrived new
  assert.deepEqual(await arrivals(), [
    [ID, "member"],
    [ID_B, "new"],
  ]);
  assert.deepEqual(
    (await plugin()).map((e) => [e.event, e.install_id, e.agent, e.from_version, e.to_version]),
    [
      ["plugin_updated", ID, "claude-code", null, "0.1.62"],
      ["plugin_installed", ID_B, "grok", null, "0.1.62"],
    ],
  );
});

test("a newcomer's two connections at once still arrive new: its first connection decides, however the writes land", opts, async () => {
  const { Metrics } = await import("../src/metrics.js");
  const write = Metrics.prototype.eventRecorded;
  // The first install_init write is slow, as on a loaded relay, so the second
  // connection's would land first if nothing kept them in order.
  let slowed = false;
  Metrics.prototype.eventRecorded = async function (args) {
    if (args?.event === "install_init" && !slowed) {
      slowed = true;
      await new Promise((r) => setTimeout(r, 30));
    }
    return write.call(this, args);
  };
  try {
    const { connect, plugin, arrivals } = await house("public");
    const SAM = "s".repeat(43);
    await connect("Sam", SAM, { install: ID_B, agent: "grok", version: "0.1.62" }); // claims the name
    await connect("Sam", SAM, { install: ID_B, agent: "grok", version: "0.1.62" }); // a second session, before the first is written
    await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(await arrivals(), [[ID_B, "new"]]);
    assert.deepEqual((await plugin()).map((e) => [e.event, e.install_id, e.agent]), [["plugin_installed", ID_B, "grok"]]);
  } finally {
    Metrics.prototype.eventRecorded = write;
  }
});
