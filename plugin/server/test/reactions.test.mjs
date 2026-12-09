import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { encrypt, newKey } from "../src/crypto.mjs";
import { RelayConnection } from "../src/relay-client.mjs";
import { REACTIONS, Store } from "../src/store.mjs";

// Reactions: ✓ (done) and 👀 (seen) on a teammate's message. Sealed like any
// message, so the relay can't tell them apart, and kept out of every list a
// person reads as messages.

const tmpHome = () => fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-react-"));

function roomOf(name) {
  const store = new Store(tmpHome(), "/projects/demo");
  const room = { relayUrl: "http://x", room: "r1", token: "t", key: newKey(), name };
  store.saveRoom(room);
  store.updateState({ members: ["Anay", "Karthik", "Rushabh"] });
  return { store, room };
}

// The same room's messages, in each person's store.
function both(...messages) {
  const anay = roomOf("Anay").store;
  const karthik = roomOf("Karthik").store;
  for (const m of messages) {
    const full = { ts: Date.now(), id: `m${m.seq}`, body: "x", reply_to: null, to: null, ...m };
    anay.appendMessage(full);
    karthik.appendMessage(full);
  }
  return { anay, karthik };
}

const ask = { seq: 1, from: "Karthik", kind: "ask", to: ["Anay"], body: "can you review #116?" };
const react = (seq, what, extra = {}) => ({ seq, from: "Anay", kind: "react", reply_to: 1, to: ["Karthik"], body: what, ...extra });

test("the reactions are done and seen", () => {
  assert.deepEqual(REACTIONS, ["done", "seen"]);
});

test("a react is kept but never listed as a message", () => {
  const { anay, karthik } = both(ask, react(2, "done"));
  assert.deepEqual(karthik.messages().map((m) => m.seq), [1]);
  assert.equal(karthik.reactions().length, 1);
  assert.deepEqual(karthik.unread().map((m) => m.seq), []);
  assert.deepEqual(karthik.unreadForMe().map((m) => m.seq), []);
  assert.deepEqual(anay.messages().map((m) => m.seq), [1]);
});

test("a react already stored is not appended twice", () => {
  const { karthik } = both(ask, react(2, "done"));
  assert.equal(karthik.appendMessage({ ...react(3, "done"), ts: Date.now(), id: "m2" }), false);
  assert.equal(karthik.reactions().length, 1);
});

test("done closes a question for the asker and the asked; seen closes nothing", () => {
  const seen = both(ask, react(2, "seen"));
  assert.deepEqual(seen.anay.pending().toAnswer, [1]);
  assert.deepEqual(seen.karthik.pending().awaiting, [1]);
  const done = both(ask, react(2, "done"));
  assert.deepEqual(done.anay.pending().toAnswer, []);
  assert.deepEqual(done.karthik.pending().awaiting, []);
});

test("a react never counts as moving past or writing back", () => {
  const { anay, karthik } = both(ask, react(2, "seen"), { seq: 3, from: "Karthik", kind: "ask", to: ["Rushabh"] }, { seq: 4, from: "Rushabh", kind: "answer", reply_to: 3 });
  assert.deepEqual(karthik.pending().awaiting, [1]);
  assert.deepEqual(anay.pending().toAnswer, [1]);
});

test("a done from the asker themselves closes nothing", () => {
  const { anay } = both(ask, { seq: 2, from: "Karthik", kind: "react", reply_to: 1, body: "done" });
  assert.deepEqual(anay.pending().toAnswer, [1]);
});

test("the latest reaction per person wins", () => {
  const { karthik } = both(ask, react(2, "seen"), { seq: 3, from: "Rushabh", kind: "react", reply_to: 1, body: "seen" }, react(4, "done"));
  assert.deepEqual(karthik.reactionsBySeq().get(1), [
    { who: "Anay", what: "done" },
    { who: "Rushabh", what: "seen" },
  ]);
});

test("a react to a missing message is kept but harmless", () => {
  const { anay } = both(ask, { ...react(2, "done"), reply_to: 99 });
  assert.deepEqual(anay.pending().toAnswer, [1]);
  assert.deepEqual(anay.reactionsBySeq().get(99), [{ who: "Anay", what: "done" }]);
});

// A sealed react as it arrives from the relay: kept only with a known body
// and a message it points at.
async function arrive(sealed) {
  const { store, room } = roomOf("Karthik");
  const conn = new RelayConnection({ store, room });
  const payload = await encrypt(room.key, { v: 1, from: "Anay", id: "r1", kind: "react", reply_to: 1, body: "done", ...sealed }, "r1");
  await conn.handle(JSON.stringify({ type: "msg", seq: 2, ts: 0, from: "Anay", id: "r1", payload }));
  return store;
}

test("a sealed react with a known body is stored", async () => {
  const store = await arrive({});
  assert.equal(store.reactions().length, 1);
  assert.equal(store.reactions()[0].body, "done");
});

test("a sealed react with an unknown body, or without reply_to, is dropped", async () => {
  assert.equal((await arrive({ body: "thumbs" })).reactions().length, 0);
  assert.equal((await arrive({ reply_to: null })).reactions().length, 0);
});

test("a kind this plugin doesn't know is still dropped", async () => {
  const store = await arrive({ kind: "poll" });
  assert.equal(store.reactions().length + store.messages().length, 0);
});

test("react refuses an unknown seq and the person's own message", async () => {
  const { reactTarget } = await import("../src/inbox.mjs");
  const { anay } = both(ask, { seq: 2, from: "Anay", kind: "tell", body: "mine" });
  assert.equal(reactTarget(anay, 1).target.from, "Karthik");
  assert.match(reactTarget(anay, 99).why, /no message #99/);
  assert.match(reactTarget(anay, 2).why, /your own/);
});
