// A shared session's pieces that don't need a relay: what the relay is asked,
// how its answers are read, and where the shares are kept.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { closeHouse, shareSupported, uploadSnapshot } from "../src/relay-client.mjs";
import { dropShare, saveShare, shares } from "../src/store.mjs";

const room = { relayUrl: "https://relay.example", room: "a".repeat(24), member: "secret-1", token: "t", key: "k", name: "Anay" };
const answer = (status, body = "") => async () => new Response(body || null, { status });
const OLD = "Coffeehouse relay. POST /rooms, then GET /rooms/:room/ws";

test("the snapshot goes to the coffeehouse's own relay, with the member secret and never the key", async () => {
  const calls = [];
  const fake = async (url, init) => {
    calls.push({ url: String(url), body: JSON.parse(init.body) });
    return new Response(null, { status: 204 });
  };
  assert.equal(await uploadSnapshot(room, "sealed", fake), "ok");
  assert.equal(calls[0].url, `https://relay.example/rooms/${room.room}/snapshot`);
  assert.deepEqual(calls[0].body, { member: "secret-1", data: "sealed" });
});

test("the relay's answers to a snapshot are told apart", async () => {
  assert.equal(await uploadSnapshot(room, "s", answer(404, OLD)), "unsupported");
  assert.equal(await uploadSnapshot(room, "s", answer(413, "the snapshot is too big")), "too big");
  assert.equal(await uploadSnapshot(room, "s", answer(410, "this coffeehouse was closed")), "closed");
  await assert.rejects(uploadSnapshot(room, "s", answer(403, "only the creator")), /only the creator/);
});

test("closing asks the coffeehouse's relay, and an older relay says it can't", async () => {
  const calls = [];
  const fake = async (url, init) => {
    calls.push({ url: String(url), body: JSON.parse(init.body) });
    return new Response(null, { status: 204 });
  };
  assert.equal(await closeHouse(room, fake), "ok");
  assert.deepEqual(calls[0], { url: `https://relay.example/rooms/${room.room}/close`, body: { member: "secret-1" } });
  assert.equal(await closeHouse(room, answer(404, OLD)), "unsupported");
  assert.equal(await closeHouse(room, answer(410, "closed")), "ok", "already closed is closed");
});

test("whether a relay keeps shared sessions is asked before anything is made", async () => {
  assert.equal(await shareSupported("https://relay.example", answer(404, "no snapshot")), true);
  assert.equal(await shareSupported("https://relay.example", answer(404, OLD)), false);
  await assert.rejects(shareSupported("https://relay.example", async () => { throw new Error("down"); }), /couldn't reach/);
  // Asked with a room id the relay turns away before making a room for it.
  let asked;
  await shareSupported("https://relay.example", async (url) => ((asked = String(url)), new Response("bad room id", { status: 400 })));
  assert.match(asked, /\/rooms\/[^/]*[^a-z0-9/][^/]*\/snapshot$/);
});

test("shares are kept in the Coffeehouse folder, one per coffeehouse", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ch-shares-"));
  assert.deepEqual(shares(home), []);
  const one = { room: "r1", relayUrl: "https://relay.example", folder: "/f/1", session: "s1", name: "Anay", topic: "the crash", link: "https://x/s#k~i", createdAt: 1 };
  saveShare(home, one);
  saveShare(home, { ...one, room: "r2", topic: "other" });
  saveShare(home, { ...one, topic: "renamed" });
  assert.deepEqual(shares(home).map((s) => [s.room, s.topic]), [["r1", "renamed"], ["r2", "other"]]);
  dropShare(home, "r1");
  assert.deepEqual(shares(home).map((s) => s.room), ["r2"]);
});

// A visitor's message in a share wakes the session that shared it, once.
async function shareWith(messages, session = "s-anay") {
  const { Store } = await import("../src/store.mjs");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ch-sharewake-"));
  const folder = path.join(home, "shares", "share-the-crash-abc123");
  fs.mkdirSync(folder, { recursive: true });
  const s = new Store(home, folder);
  s.saveRoom({ relayUrl: "https://relay.example", room: "abc123".padEnd(24, "0"), token: "t", key: "k", name: "Anay", member: "m", creator: true });
  for (const m of messages) s.appendMessage({ ts: Date.now(), kind: "tell", to: [], ...m });
  saveShare(home, { room: "abc123".padEnd(24, "0"), relayUrl: "https://relay.example", folder, session, name: "Anay", topic: "the crash", link: "l", createdAt: 1 });
  return { home, store: s };
}

test("a visitor's message wakes the session that shared, once", async () => {
  const { shareWakeFor } = await import("../src/share-wake.mjs");
  const { home } = await shareWith([{ seq: 1, from: "Anay", body: "Anay invited you…" }, { seq: 2, from: "Maint", body: "Which option?" }]);
  assert.deepEqual(shareWakeFor(home, "s-anay"), { house: "share-the-crash-abc123", seq: 2, from: "Maint", topic: "the crash", name: "Anay" });
  assert.equal(shareWakeFor(home, "s-anay"), null, "claimed: it wakes once");
});

test("another session, its own messages, or one already answered wake nothing", async () => {
  const { shareWakeFor } = await import("../src/share-wake.mjs");
  assert.equal(shareWakeFor((await shareWith([{ seq: 2, from: "Maint", body: "q" }])).home, "s-other"), null);
  assert.equal(shareWakeFor((await shareWith([{ seq: 1, from: "Anay", body: "hello" }])).home, "s-anay"), null);
  assert.equal(shareWakeFor((await shareWith([{ seq: 2, from: "Maint", body: "q" }, { seq: 3, from: "Anay", body: "a" }])).home, "s-anay"), null);
  assert.equal(shareWakeFor((await shareWith([{ seq: 2, from: "Maint", body: "q" }], null)).home, "s-anay"), null);
});

test("a newer message after a wake wakes again", async () => {
  const { shareWakeFor } = await import("../src/share-wake.mjs");
  const { home, store } = await shareWith([{ seq: 2, from: "Maint", body: "q" }]);
  assert.equal(shareWakeFor(home, "s-anay").seq, 2);
  store.appendMessage({ seq: 3, from: "Anay", kind: "answer", body: "a", ts: Date.now() });
  store.appendMessage({ seq: 4, from: "Maint", kind: "tell", body: "and?", ts: Date.now() });
  assert.equal(shareWakeFor(home, "s-anay").seq, 4);
});

test("a share call's session note is found by its topic and summary, for ten minutes", async () => {
  const { noteShareCall, shareCall } = await import("../src/store.mjs");
  const { shareCallKey } = await import("../src/share.mjs");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ch-sharecall-"));
  const key = shareCallKey({ topic: " the crash ", summary: "three fixes" });
  assert.equal(key, shareCallKey({ topic: "the crash", summary: "three fixes " }), "as the tool reads them, trimmed");
  assert.notEqual(key, shareCallKey({ topic: "the crash", summary: "other" }));
  noteShareCall(home, key, { transcript: "/t.jsonl", session: "s1" }, 1_000);
  assert.deepEqual(shareCall(home, key, 1_000 + 60_000), { transcript: "/t.jsonl", session: "s1" });
  assert.equal(shareCall(home, key, 1_000 + 11 * 60_000), null);
  assert.equal(shareCall(home, shareCallKey({ topic: "x", summary: "y" }), 1_000), null);
});

// A turn a visitor in a share started: the prompt hook adds nothing of the
// person's own (their team room, other coffeehouses, notices meant for them).
test("the prompt hook says nothing in a turn a visitor's message started", async () => {
  const { execFileSync } = await import("node:child_process");
  const { Store } = await import("../src/store.mjs");
  const { SHARE_WAKE_MARK } = await import("../src/share-wake.mjs");
  const HOOK = new URL("../../hooks/check-inbox.mjs", import.meta.url).pathname;
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ch-sharehook-"));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ch-sharedir-"));
  const team = new Store(home, dir);
  team.saveRoom({ relayUrl: "https://relay.example", room: "r1", token: "t", key: "k", name: "Me" });
  team.appendMessage({ seq: 1, from: "Prats", kind: "ask", body: "secret roadmap question", to: ["Me"], ts: Date.now() });
  const run = (prompt) =>
    execFileSync(process.execPath, [HOOK, "prompt"], {
      input: JSON.stringify({ cwd: dir, session_id: "s1", prompt }),
      env: { ...process.env, COFFEEHOUSE_HOME: home, COFFEEHOUSE_PROJECT_DIR: dir, CLAUDE_PID: "", CLAUDE_PLUGIN_DATA: "" },
    }).toString();
  assert.match(run("hello"), /Prats/, "a prompt the person typed hears about the room");
  const woke = run(`A message from "Maint" arrived while this session was idle, in "share-x", ${SHARE_WAKE_MARK} about the crash.`);
  assert.equal(woke.trim(), "");
});

test("tool and stop hooks add nothing of the person's while a visitor's turn runs, and do again once the person types", async () => {
  const { execFileSync } = await import("node:child_process");
  const { Store } = await import("../src/store.mjs");
  const HOOK = new URL("../../hooks/check-inbox.mjs", import.meta.url).pathname;
  const { home } = await shareWith([{ seq: 2, from: "Maint", body: "q" }]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ch-sharedir-"));
  const team = new Store(home, dir);
  team.saveRoom({ relayUrl: "https://relay.example", room: "r1", token: "t", key: "k", name: "Me" });
  const ask = (seq) => team.appendMessage({ seq, from: "Prats", kind: "ask", body: `roadmap question ${seq}`, to: ["Me"], ts: Date.now() });
  const run = (event, extra = {}) =>
    execFileSync(process.execPath, [HOOK, event, ...(extra.args ?? [])], {
      input: JSON.stringify({ cwd: dir, session_id: "s-anay", ...extra.input }),
      env: { ...process.env, COFFEEHOUSE_HOME: home, COFFEEHOUSE_PROJECT_DIR: dir, CLAUDE_PROJECT_DIR: dir, CLAUDE_PID: "", CLAUDE_PLUGIN_DATA: "" },
    }).toString();
  run("session");
  run("prompt", { input: { prompt: "fix the tests" } });
  ask(1);
  assert.match(run("tool", { input: { tool_name: "Bash", tool_input: {} } }), /Prats/, "the person's own turn hears of the question");
  assert.equal(JSON.parse(run("share-wake", { args: ["s-anay"] })).wake.seq, 2);
  ask(3);
  assert.equal(run("tool", { input: { tool_name: "Bash", tool_input: {} } }).trim(), "");
  assert.equal(run("stop").trim(), "");
  run("prompt", { input: { prompt: "what did they ask?" } });
  ask(4);
  assert.match(run("tool", { input: { tool_name: "Bash", tool_input: {} } }), /Prats/);
});

test("a visitor's turn ends at its stop: the next turn, whoever starts it, has the hooks back", async () => {
  const { execFileSync } = await import("node:child_process");
  const { Store } = await import("../src/store.mjs");
  const { inShareTurn } = await import("../src/share-wake.mjs");
  const HOOK = new URL("../../hooks/check-inbox.mjs", import.meta.url).pathname;
  const { home } = await shareWith([{ seq: 2, from: "Maint", body: "q" }]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ch-sharedir-"));
  new Store(home, dir).saveRoom({ relayUrl: "https://relay.example", room: "r1", token: "t", key: "k", name: "Me" });
  const run = (event, extra = {}) =>
    execFileSync(process.execPath, [HOOK, event, ...(extra.args ?? [])], {
      input: JSON.stringify({ cwd: dir, session_id: "s-anay", ...extra.input }),
      env: { ...process.env, COFFEEHOUSE_HOME: home, COFFEEHOUSE_PROJECT_DIR: dir, CLAUDE_PROJECT_DIR: dir, CLAUDE_PID: "", CLAUDE_PLUGIN_DATA: "" },
    }).toString();
  run("session");
  run("share-wake", { args: ["s-anay"] });
  assert.equal(inShareTurn(home, "s-anay"), true);
  assert.equal(run("stop").trim(), "", "its own stop still adds nothing");
  assert.equal(inShareTurn(home, "s-anay"), false, "and ends the visitor's turn");
});

test("a message that came in while the session answered another still wakes it; a visitor's away or back doesn't", async () => {
  const { shareWakeFor } = await import("../src/share-wake.mjs");
  const { home, store } = await shareWith([{ seq: 2, from: "A", body: "q1" }]);
  assert.equal(shareWakeFor(home, "s-anay").seq, 2);
  store.appendMessage({ seq: 3, from: "B", kind: "ask", body: "q2", ts: Date.now() });
  store.appendMessage({ seq: 4, from: "Anay", kind: "answer", body: "a1", ts: Date.now() });
  assert.equal(shareWakeFor(home, "s-anay")?.seq, 3);
  store.appendMessage({ seq: 5, from: "B", kind: "tell", body: "away", status: "away", ts: Date.now() });
  assert.equal(shareWakeFor(home, "s-anay"), null);
});
