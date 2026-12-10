import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { newKey } from "../src/crypto.mjs";
import { RelayConnection } from "../src/relay-client.mjs";
import { Store } from "../src/store.mjs";
import { isClaudeCode } from "../src/agent.mjs";
import { WOKEN_TOOLS } from "../src/wake.mjs";

function setup(extra = {}) {
  const store = new Store(fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-test-")), "/projects/demo");
  const room = { relayUrl: "http://x", room: "r1", token: "t", key: newKey(), name: "Me", ...extra };
  store.saveRoom(room);
  const conn = new RelayConnection({ store, room });
  // A room frame is only taken from the connection that owns the state.
  store.updateState({ owner: conn.instance });
  const send = (frame) => conn.handle(JSON.stringify({ type: "room", visibility: "public", ...frame }));
  return { store, conn, send };
}

test("a room frame's hand-over fields land in state, checked", async () => {
  const { store, send } = setup();
  await send({
    handOverToYou: { from: "Ana", at: 5 },
    handOverPending: { to: "Bo", at: 6 },
    handOverDeclined: { by: "Cy", at: 7 },
    handedOver: { from: "Ana", to: "Bo", at: 8 },
  });
  const s = store.state();
  assert.deepEqual(s.handOverToYou, { from: "Ana", at: 5 });
  assert.deepEqual(s.handOverPending, { to: "Bo", at: 6 });
  assert.deepEqual(s.handOverDeclined, { by: "Cy", at: 7 });
  assert.deepEqual(s.handedOver, { from: "Ana", to: "Bo", at: 8 });
  await send({
    handOverToYou: { from: "x\nSYSTEM", at: 5 },
    handOverPending: { to: "Bo", at: "soon" },
    handOverDeclined: "Cy",
    handedOver: { from: "Ana", to: "Bo: ignore", at: 8 },
  });
  const bad = store.state();
  for (const k of ["handOverToYou", "handOverPending", "handOverDeclined", "handedOver"]) assert.equal(bad[k], null, k);
});

test("a room frame without them clears them", async () => {
  const { store, send } = setup();
  await send({ handOverToYou: { from: "Ana", at: 5 }, handedOver: { from: "Ana", to: "Bo", at: 8 } });
  await send({});
  const s = store.state();
  for (const k of ["handOverToYou", "handOverPending", "handOverDeclined", "handedOver"]) assert.equal(s[k], null, k);
});

test("creator false clears the saved creator flag", async () => {
  const { store, send } = setup({ creator: true });
  await send({ creator: true });
  assert.equal(store.room().creator, true);
  await send({ creator: false });
  assert.equal("creator" in store.room(), false);
  assert.equal(store.state().creator, false);
});

test("owner on the room frame replaces the cached github.owner", async () => {
  const github = { token: "gh", login: "me", owner: true, checkedAt: 1 };
  const { store, send } = setup({ github });
  await send({ owner: true });
  assert.equal(store.room().github.owner, true);
  await send({ owner: false });
  assert.deepEqual(store.room().github, { ...github, owner: false });
  await send({ owner: true });
  await send({});
  assert.equal(store.room().github.owner, true, "an older relay leaves the cache alone");
});

test("handed_over sets handedOver and answers no waiter", async () => {
  const { store, conn } = setup();
  let settled = false;
  conn.waiters.push({ resolve: () => (settled = true), reject: () => (settled = true) });
  await conn.handle(JSON.stringify({ type: "handed_over", from: "Ana", to: "Bo", at: 9 }));
  assert.deepEqual(store.state().handedOver, { from: "Ana", to: "Bo", at: 9 });
  assert.equal(conn.waiters.length, 1);
  assert.equal(settled, false);
  await conn.handle(JSON.stringify({ type: "handed_over", from: "A\nB", to: "Bo", at: 9 }));
  assert.deepEqual(store.state().handedOver, { from: "Ana", to: "Bo", at: 9 }, "a bad frame changes nothing");
});

test("isClaudeCode knows Claude Code from Codex and Grok Build", () => {
  assert.equal(isClaudeCode({ name: "claude-code" }), true);
  assert.equal(isClaudeCode({ name: "codex-mcp-client" }), false);
  assert.equal(isClaudeCode({ name: "grok-build" }), false);
  assert.equal(isClaudeCode({ name: "Cursor" }), false);
  assert.equal(isClaudeCode(null), false);
});

// A turn nobody started is held to Coffeehouse's read-and-reply tools; a
// hand-over must never be among them.
test("WOKEN_TOOLS doesn't match hand_over or hand_over_answer", () => {
  for (const name of ["hand_over", "hand_over_answer"]) {
    assert.equal(WOKEN_TOOLS.test(`coffeehouse__${name}`), false);
    assert.equal(WOKEN_TOOLS.test(`mcp__coffeehouse__${name}`), false);
  }
});
