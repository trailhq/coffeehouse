// The P0 events as they reach the relay: install_init from the connection
// (the install id, when it was made, and its time zone), message_sent from
// each send that says it is one, with sent_by: person (approved by them) or
// automatic (an away note, "Back.", an auto-answer). A reaction is no
// message_sent.

import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeD1, namespace, opts } from "./harness.js";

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
  const events = async () => {
    await new Promise((r) => setTimeout(r, 10));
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
  const got = await events();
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
