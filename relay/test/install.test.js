// The P0 events as they reach the relay: install_init from the connection
// (the install id, when it was made, and its time zone), message_sent from
// each send that says it is one, with sent_by: person (approved by them) or
// automatic (an away note, "Back.", an auto-answer). A reaction is no
// message_sent.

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

test("an install, when it was made and its time zone are read from the connection", () => {
  assert.deepEqual(installFrom(params(`install=${ID}&installed_at=2026-12-11T18:00:00.000Z&installed_tz=${LA}`)), {
    id: ID,
    installedAt: "2026-12-11T18:00:00.000Z",
    timezone: LA,
  });
  assert.deepEqual(installFrom(params(`install=${ID}&installed_at=2026-12-11T18:00:00.000Z`)), { id: ID, installedAt: "2026-12-11T18:00:00.000Z", timezone: null }, "no time zone is still an install");
});

test("a connection without a well-formed install id or install time is counted by seat only", () => {
  for (const q of ["", `install=${ID}`, "installed_at=2026-12-11T18:00:00.000Z", `install=2.${"a".repeat(22)}&installed_at=2026-12-11T18:00:00.000Z`, `install=1.${"a".repeat(21)}!&installed_at=2026-12-11T18:00:00.000Z`, `install=${ID}&installed_at=yesterday`]) {
    assert.equal(installFrom(params(q)), null, q);
  }
});

test("a send says which event it is, when it happened and where, and who sent it", () => {
  const send = (extra) => parseClientFrame(JSON.stringify({ type: "send", id: "m1", payload: "p", ...extra }));
  const own = send({ event: "message_sent", event_timestamp: "2026-12-12T17:30:00.000Z", event_timezone: LA, sent_by: "person" });
  assert.deepEqual([own.event, own.eventTimestamp, own.eventTimezone, own.sentBy], ["message_sent", "2026-12-12T17:30:00.000Z", LA, "person"]);
  assert.equal(send({ sent_by: "automatic" }).sentBy, "automatic");
  assert.equal("sentBy" in send({ sent_by: "robot" }), false, "only person or automatic");
  assert.equal("event" in send({}), false);
  assert.equal("eventTimestamp" in send({ event_timestamp: 12 }), false, "only a string is taken");
  assert.equal("eventTimestamp" in send({ event_timestamp: "x".repeat(41) }), false, "or a short one");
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
    return METRICS.raw.prepare("SELECT event, install_id, event_timestamp, event_timezone, received_timestamp, sent_by FROM events ORDER BY rowid").all().map((r) => ({ ...r }));
  };
  return { join, say, events };
}

const INSTALL = { id: ID, installedAt: "2026-12-11T18:00:00.000Z", timezone: LA };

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
  assert.deepEqual(got.map((e) => [e.event, e.install_id, e.event_timestamp, e.event_timezone, e.sent_by]), [
    ["message_sent", ID, "2026-12-12T17:30:00.000Z", LA, "person"],
    ["message_sent", ID, "2026-12-12T17:35:00.000Z", LA, "automatic"],
    ["message_sent", ID, "2026-12-12T17:40:00.000Z", LA, "person"],
  ]);
  assert.match(got[0].received_timestamp, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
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
  const connect = async (name, member, { install = ID, tz = LA, count } = {}) => {
    const q = new URLSearchParams({ token: TOKEN, name, member, install, installed_at: "2026-12-11T18:00:00.000Z", installed_tz: LA, tz, rooms: "1", ...(count === 0 && { count: "0" }) });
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
  return { connect, say, events, seatHouse };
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
  assert.deepEqual(got, [
    { ...none, event: "install_init", install_id: ID },
    { ...none, event: "house_created", install_id: ID, house_id: h, house_visibility: "public" },
    { ...none, event: "room_joined", install_id: ID, house_id: h, house_visibility: "public", room_id: "main", room_visibility: "public" },
    { ...none, event: "install_init", install_id: ID_B },
    { ...none, event: "room_joined", install_id: ID_B, house_id: h, house_visibility: "public", room_id: "main", room_visibility: "public" },
  ]);
});

test("a room started inside the coffeehouse is room_created and its creator's room_joined; another member joining it is room_joined", opts, async () => {
  const { connect, say, events } = await house("public");
  const alex = await connect("Alex", CREATOR);
  const sam = await connect("Sam", "s".repeat(43), { install: ID_B });
  await say(alex, { type: "room_create", rid: "pricing0001", meta: "sealed", visibility: "public" });
  await say(sam, { type: "room_join", room: "pricing0001" });
  await say(sam, { type: "room_join", room: "pricing0001" });
  const inner = (await events()).filter((e) => e.room_id && e.room_id !== "main");
  assert.deepEqual(
    inner.map((e) => [e.event, e.install_id, e.room_visibility]),
    [
      ["room_created", ID, "public"],
      ["room_joined", ID, "public"],
      ["room_joined", ID_B, "public"],
    ],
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
    sent.map((e) => [e.sent_by, e.house_visibility, e.room_id, e.room_visibility]),
    [
      ["person", "private", "main", "private"],
      ["automatic", "private", joined.room_id, "public"],
    ],
  );
});

test("what the relay sees for itself takes the connection's time zone, not the one the install was made in", opts, async () => {
  const { connect, events } = await house("public");
  await connect("Alex", CREATOR, { tz: KOLKATA });
  assert.deepEqual(
    (await events()).map((e) => [e.event, e.event_timezone]),
    [
      ["install_init", LA],
      ["house_created", KOLKATA],
      ["room_joined", KOLKATA],
    ],
  );
});
