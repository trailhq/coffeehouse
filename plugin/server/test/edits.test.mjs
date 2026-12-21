import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { newKey } from "../src/crypto.mjs";
import { editTarget } from "../src/inbox.mjs";
import { EDIT, Store } from "../src/store.mjs";

// Edits: a sender rewrites their own earlier message. Sealed as a kind of
// its own, kept in edits.jsonl, and folded into messages() as `edited`.

const tmpHome = () => fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-edit-"));

function roomOf(name) {
  const store = new Store(tmpHome(), "/projects/demo");
  store.saveRoom({ relayUrl: "http://x", room: "r1", token: "t", key: newKey(), name });
  store.updateState({ members: ["Anay", "Karthik"] });
  return store;
}

function both(...messages) {
  const anay = roomOf("Anay");
  const karthik = roomOf("Karthik");
  for (const m of messages) {
    const full = { ts: Date.now(), id: `m${m.seq}`, body: "x", reply_to: null, to: null, ...m };
    anay.appendMessage(full);
    karthik.appendMessage(full);
  }
  return { anay, karthik };
}

const tell = { seq: 1, from: "Karthik", kind: "tell", body: "deploy at 5" };
const edit = (seq, body, extra = {}) => ({ seq, from: "Karthik", kind: EDIT, reply_to: 1, body, ...extra });

test("an edit replaces the body, marked edited, and is never listed as a message", () => {
  const { anay } = both(tell, edit(2, "deploy at 6"));
  const [m] = anay.messages();
  assert.equal(anay.messages().length, 1);
  assert.equal(m.body, "deploy at 6");
  assert.equal(m.edited, true);
  assert.equal(anay.unread().length, 1);
});

test("an edit is saved apart from messages, so an older plugin keeps the original", () => {
  const { anay } = both(tell, edit(2, "deploy at 6"));
  const lines = (n) => fs.readFileSync(anay.file(n), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  assert.deepEqual(lines("messages.jsonl").map((m) => m.kind), ["tell"]);
  assert.equal(lines("messages.jsonl")[0].body, "deploy at 5");
  assert.deepEqual(lines("edits.jsonl").map((m) => m.seq), [2]);
  assert.equal(anay.appendMessage({ ...edit(3, "deploy at 6"), id: "m2", ts: Date.now() }), false, "stored once by id");
});

test("the latest edit wins", () => {
  const { karthik } = both(tell, edit(2, "deploy at 6"), edit(3, "deploy at 7"));
  assert.equal(karthik.messages()[0].body, "deploy at 7");
});

test("only the sender can edit: someone else's edit is ignored", () => {
  const { anay } = both(tell, edit(2, "deploy never", { from: "Anay" }));
  assert.equal(anay.messages()[0].body, "deploy at 5");
  assert.equal(anay.messages()[0].edited, undefined);
});

test("an edit of a later or missing message, or with an empty body, is ignored", () => {
  const { anay } = both(tell, edit(2, "  "), edit(3, "x", { reply_to: 9 }), edit(4, "x", { reply_to: 4 }));
  assert.equal(anay.messages()[0].body, "deploy at 5");
});

test("editTarget allows only your own messages", () => {
  const { anay, karthik } = both(tell);
  assert.ok(editTarget(karthik, 1).target);
  assert.match(editTarget(anay, 1).why, /isn't your message/);
  assert.match(editTarget(karthik, 7).why, /no message #7/);
});
