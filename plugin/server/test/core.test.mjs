import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { decrypt, encrypt, newKey } from "../src/crypto.mjs";
import { decodeInvite, encodeInvite } from "../src/invite.mjs";
import { Store } from "../src/store.mjs";

const tmpHome = () => fs.mkdtempSync(path.join(os.tmpdir(), "unpair-test-"));

test("an invite round-trips", () => {
  const parts = { relayUrl: "https://relay.example", room: "abc123abc123abc123", token: "tok", key: newKey() };
  assert.deepEqual(decodeInvite(encodeInvite(parts)), parts);
});

test("a pasted invite with surrounding whitespace still decodes", () => {
  const invite = encodeInvite({ relayUrl: "http://x", room: "r", token: "t", key: "k" });
  assert.equal(decodeInvite(`  ${invite}\n`).room, "r");
});

test("a truncated or foreign invite fails with a clear message", () => {
  const invite = encodeInvite({ relayUrl: "http://x", room: "r", token: "t", key: "k" });
  assert.throws(() => decodeInvite(invite.slice(0, 12)), /damaged|incomplete/);
  assert.throws(() => decodeInvite("https://example.com"), /doesn't look like a unpair invite/);
});

test("messages decrypt with the room key and not with another", async () => {
  const key = newKey();
  const payload = await encrypt(key, { kind: "ask", body: "which branch?" });
  assert.deepEqual(await decrypt(key, payload), { kind: "ask", body: "which branch?" });
  await assert.rejects(decrypt(newKey(), payload));
});

test("the same plaintext encrypts differently each time", async () => {
  const key = newKey();
  assert.notEqual(await encrypt(key, { body: "x" }), await encrypt(key, { body: "x" }));
});

test("unread holds only other people's messages after the read mark", () => {
  const store = new Store(tmpHome(), "/projects/demo");
  store.saveRoom({ name: "Prathamesh" });
  store.appendMessage({ seq: 1, from: "Shrish", kind: "tell", body: "a" });
  store.appendMessage({ seq: 2, from: "Prathamesh", kind: "tell", body: "b" });
  store.appendMessage({ seq: 3, from: "Shrish", kind: "ask", body: "c" });
  assert.deepEqual(store.unread().map((m) => m.seq), [1, 3]);
  store.markRead(1);
  assert.deepEqual(store.unread().map((m) => m.seq), [3]);
});

test("a message already stored is not appended twice", () => {
  const store = new Store(tmpHome(), "/projects/demo");
  assert.equal(store.appendMessage({ seq: 1, from: "a", body: "x" }), true);
  assert.equal(store.appendMessage({ seq: 1, from: "a", body: "x" }), false);
  assert.equal(store.messages().length, 1);
});

test("different projects get separate rooms", () => {
  const home = tmpHome();
  new Store(home, "/projects/one").saveRoom({ name: "a" });
  assert.equal(new Store(home, "/projects/two").room(), null);
});

test("leaving removes the project's room and messages", () => {
  const store = new Store(tmpHome(), "/projects/demo");
  store.saveRoom({ name: "a" });
  store.appendMessage({ seq: 1, from: "b", body: "x" });
  store.leave();
  assert.equal(store.room(), null);
  assert.deepEqual(store.messages(), []);
});
