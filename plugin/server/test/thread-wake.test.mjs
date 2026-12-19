// A reply wakes the session that sent what it answers.
//
// Found on 2026-12-17: every Claude Code session in one project folder (and in
// its worktrees) is the same member and shares one inbox, so a reply to a
// message sent from one session woke whichever idle session claimed it first.
// A teammate's review findings on one pull request, answering asks sent from
// that pull request's session, woke another session working on a different
// one, and buried its work in a thread it knew nothing about.
//
// So each of the person's sends records, on this machine only, which session
// sent it, and a message whose replies lead back to one of them belongs to
// that session: it wakes there, waits there while that session is busy, and
// is left unread by the folder's other sessions. When that session is gone,
// or the message answers nothing the person sent, today's rule stands.

import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { decrypt, newKey } from "../src/crypto.mjs";
import { RelayConnection } from "../src/relay-client.mjs";
import { Store, bindSession, boundSessionId } from "../src/store.mjs";
import { liveThreadSessions, sessionLive, threadSession } from "../src/thread.mjs";
import { STALE_SESSION_MS, nextWake } from "../src/wake.mjs";
import { startServer } from "./session.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const HOOK = path.resolve(here, "..", "..", "hooks", "check-inbox.mjs");
const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));

function room() {
  const userHome = tmp("coffeehouse-thread-home-");
  const home = path.join(userHome, ".coffeehouse");
  const folder = tmp("coffeehouse-thread-proj-");
  const store = new Store(home, folder);
  store.saveRoom({ relayUrl: "http://127.0.0.1:9", room: "r1", token: "t", key: newKey(), name: "Alex", member: "m".repeat(43) });
  return { userHome, home, folder, store };
}

// A process id that has exited: no session runs there.
function deadPid() {
  return spawnSync(process.execPath, ["-e", ""]).pid;
}

// Claude Code's hooks, as it runs them: for process CLAUDE_PID, naming the session.
function hook(r, event, { args = [], input = {}, pid = process.pid, features = "commands,wake" } = {}) {
  const out = execFileSync(process.execPath, [HOOK, event, ...args, `--features=${features}`], {
    input: JSON.stringify({ cwd: r.folder, ...input }),
    cwd: r.folder,
    env: { PATH: process.env.PATH, HOME: r.userHome, COFFEEHOUSE_HOME: r.home, CLAUDE_PROJECT_DIR: r.folder, CLAUDE_PID: String(pid) },
    stdio: ["pipe", "pipe", "ignore"],
  }).toString();
  return out ? JSON.parse(out) : null;
}
// Claude Code's module claiming message `seq` for its session.
const claim = (r, seq, sid) => hook(r, "wake", { args: [String(seq), "the rules", sid] });

// Mine, sent from session `sid` (recorded as the send records it).
function mine(r, seq, sid, extra = {}) {
  const id = `mine-${seq}`;
  if (sid) r.store.noteSentFrom(id, sid);
  r.store.appendMessage({ seq, id, ts: Date.now(), from: "Alex", kind: "ask", body: `my question ${seq}`, to: ["Priya"], ...extra });
}
const theirs = (r, seq, extra = {}) =>
  r.store.appendMessage({ seq, id: `theirs-${seq}`, ts: Date.now(), from: "Priya", kind: "answer", body: `reply ${seq}`, to: ["Alex"], ...extra });

// Who a server's wake is for, and for which message.
const pick = (w) => (w ? { session: w.session, seq: w.seq } : null);

// Two of the person's Claude Code sessions in the folder, both open: A in
// this process, B in the test runner's.
function twoSessions(r) {
  bindSession(r.home, process.pid, r.folder, null, null, { sessionId: "A" });
  bindSession(r.home, process.ppid, r.folder, null, null, { sessionId: "B" });
}

test("Claude Code's hooks record which session runs in the process, for its server", () => {
  const r = room();
  hook(r, "prompt", { input: { prompt: "fix the tests", session_id: "sess-1" } });
  assert.equal(boundSessionId(r.home, process.pid), "sess-1");
  // A new session in the same process (/clear) takes its place.
  hook(r, "prompt", { input: { prompt: "next", session_id: "sess-2" } });
  assert.equal(boundSessionId(r.home, process.pid), "sess-2");
  // A hook that names no session leaves the one recorded.
  hook(r, "prompt", { input: { prompt: "again" } });
  assert.equal(boundSessionId(r.home, process.pid), "sess-2");
});

test("a send records the session it came from on this machine, and the relay never sees it", async () => {
  const r = room();
  const conn = new RelayConnection({ store: r.store, room: r.store.room() });
  const frames = [];
  conn.ws = { readyState: 1, send: (s) => frames.push(JSON.parse(s)) };
  // The relay never confirms here: the send is refused, as any unconfirmed one is.
  await conn.send({ kind: "ask", body: "can you look at PR 239?", to: ["Priya"], session: "A" }, 20).catch(() => null);
  assert.equal(frames.length, 1);
  const [frame] = frames;
  assert.equal(r.store.sentFrom(frame.id), "A");
  assert.doesNotMatch(JSON.stringify(frame), /"A"|session/);
  const sealed = await decrypt(r.store.room().key, frame.payload, "r1");
  assert.equal("session" in sealed, false);
  // A send that names no session records nothing.
  await conn.send({ kind: "tell", body: "fyi" }, 20).catch(() => null);
  assert.equal(r.store.sentFrom(frames[1].id), null);
});

test("only the newest sends' sessions are kept", () => {
  const r = room();
  for (let i = 0; i < 520; i++) r.store.noteSentFrom(`m${i}`, "A", 1000 + i);
  assert.equal(r.store.sentFrom("m0"), null);
  assert.equal(r.store.sentFrom("m519"), "A");
});

test("a reply belongs to the session that sent what it answers, through a teammate's reply to a reply", () => {
  const r = room();
  mine(r, 1, "A");
  theirs(r, 2, { reply_to: 1 });
  r.store.appendMessage({ seq: 3, id: "sam-3", ts: Date.now(), from: "Sam", kind: "answer", body: "and me", reply_to: 2 });
  assert.equal(threadSession(r.store, 2), "A");
  assert.equal(threadSession(r.store, 3), "A");
  // Not a reply: nobody's thread.
  theirs(r, 4, { kind: "ask" });
  assert.equal(threadSession(r.store, 4), null);
  // A reply to a message of mine sent before sends were recorded reaches
  // back through it to one that was.
  mine(r, 5, null, { reply_to: 2 });
  theirs(r, 6, { reply_to: 5 });
  assert.equal(threadSession(r.store, 6), "A");
  // A reply to someone else's message that leads to nothing of mine.
  theirs(r, 7, { kind: "ask", from: "Sam" });
  theirs(r, 8, { reply_to: 7 });
  assert.equal(threadSession(r.store, 8), null);
});

// Since PR #255 a review is posted on GitHub, and the reviewer's Coffeehouse
// tells the room with one line that answers the request (review-announce.mjs).
// A teammate on an older plugin still sends findings, waiting notes and
// decisions, each an answer to what it follows.
test("a review thread belongs to the session that asked for the review: the line that it was posted, and an older plugin's findings", () => {
  const r = room();
  const review = (kind) => ({ pr: "https://github.com/acme/app/pull/239", commit: "a".repeat(40), kind });
  mine(r, 10, "B", { review: review("request") });
  theirs(r, 11, { reply_to: 10, review: review("posted"), from: "Rushabh", body: "Review of PR 239 posted on GitHub" });
  theirs(r, 12, { kind: "ask", reply_to: 11, from: "Rushabh", body: "Did the second comment make sense?" });
  mine(r, 20, "B", { review: review("request") });
  theirs(r, 21, { reply_to: 20, review: review("findings"), from: "Sam" });
  mine(r, 22, "B", { reply_to: 21, review: review("fixes") });
  theirs(r, 23, { reply_to: 22, review: review("decisions"), from: "Sam" });
  assert.deepEqual([11, 12, 21, 23].map((seq) => threadSession(r.store, seq)), ["B", "B", "B", "B"]);
});

test("a Claude Code session is there while its process runs it and it was used within a day", () => {
  const r = room();
  const now = Date.now();
  assert.equal(sessionLive(r.home, "A", { now }), false, "never recorded");
  bindSession(r.home, process.pid, r.folder, null, null, { sessionId: "A", now: now });
  assert.equal(sessionLive(r.home, "A", { now }), true);
  assert.equal(sessionLive(r.home, "A", { now: now + STALE_SESSION_MS + 1 }), false, "not used for a day");
  bindSession(r.home, deadPid(), r.folder, null, null, { sessionId: "C", now: now });
  assert.equal(sessionLive(r.home, "C", { now }), false, "its process is gone");
  // The process moved on to another session (/clear): the first is gone.
  bindSession(r.home, process.pid, r.folder, null, null, { sessionId: "D", now: now });
  assert.equal(sessionLive(r.home, "A", { now }), false);
  // An agent the server wakes (Codex) names its sessions in the hook state.
  assert.equal(sessionLive(r.home, "codex-1", { hook: { sessions: { "codex-1": now } }, now }), true);
  assert.equal(sessionLive(r.home, "codex-1", { hook: { sessions: { "codex-1": now - STALE_SESSION_MS - 1 } }, now }), false);
});

test("a session nobody is at (a scheduled task) isn't held a reply for", () => {
  const r = room();
  bindSession(r.home, process.pid, r.folder, null, null, { sessionId: "sched", now: Date.now() });
  fs.writeFileSync(path.join(r.home, "typed-sessions.json"), JSON.stringify({ sched: { at: Date.now(), typed: false } }));
  assert.equal(sessionLive(r.home, "sched"), false);
});

test("in Claude Code, a reply is claimed only by the session that sent what it answers, while that session is there", () => {
  const r = room();
  twoSessions(r);
  mine(r, 1, "A");
  theirs(r, 2, { reply_to: 1 });
  assert.deepEqual(claim(r, 2, "B"), { claimed: false, review: false });
  assert.equal(r.store.hookState().wakeSeq, undefined, "nothing written: the session it's for can still claim it");
  assert.deepEqual(claim(r, 2, "A"), { claimed: true, review: false });
  // A message that answers nothing of mine: today's rule, the first claim.
  theirs(r, 3, { kind: "ask" });
  assert.deepEqual(claim(r, 3, "B"), { claimed: true, review: false });
});

test("in Claude Code, a reply to a session that's gone wakes whichever session claims it first", () => {
  const r = room();
  bindSession(r.home, deadPid(), r.folder, null, null, { sessionId: "A" });
  bindSession(r.home, process.ppid, r.folder, null, null, { sessionId: "B" });
  mine(r, 1, "A");
  theirs(r, 2, { reply_to: 1 });
  assert.deepEqual(claim(r, 2, "B"), { claimed: true, review: false });
});

// Found in review on 2026-12-19 (PR #241): a reply to what session A sent (#2)
// and a newer question for anyone (#3) arrived together. B claimed #3, which
// moved the folder's wake mark past #2, so A's claim on its own reply was
// refused, B's inbox left it for A, and nothing woke for it.
test("in Claude Code, a reply that arrives with a newer message is still claimed by its session, once, after another session claims the newer one", () => {
  const r = room();
  twoSessions(r);
  mine(r, 1, "A");
  theirs(r, 2, { reply_to: 1 });
  theirs(r, 3, { kind: "ask" });
  assert.deepEqual(claim(r, 3, "B"), { claimed: true, review: false });
  assert.deepEqual(claim(r, 2, "B"), { claimed: false, review: false }, "A's still");
  assert.deepEqual(claim(r, 2, "A"), { claimed: true, review: false });
  assert.deepEqual(claim(r, 2, "A"), { claimed: false, review: false }, "once");
  assert.equal(r.store.hookState().wakeSeq, 3, "the mark stays at the newest");
});

test("in Claude Code, once the session a reply is for is gone, another session claims it, though it claimed a newer message already", () => {
  const r = room();
  twoSessions(r);
  mine(r, 1, "A");
  theirs(r, 2, { reply_to: 1 });
  theirs(r, 3, { kind: "ask" });
  assert.deepEqual(claim(r, 3, "B"), { claimed: true, review: false });
  // A's process moves on to another session (/clear): A is gone.
  bindSession(r.home, process.pid, r.folder, null, null, { sessionId: "D" });
  assert.deepEqual(claim(r, 2, "B"), { claimed: true, review: false });
  // A message nobody's thread leads to stays below the mark, as today.
  theirs(r, 4, { kind: "ask" });
  theirs(r, 5, { kind: "ask" });
  assert.deepEqual(claim(r, 5, "B"), { claimed: true, review: false });
  assert.deepEqual(claim(r, 4, "D"), { claimed: false, review: false });
});

test("the status names the replies in the person's threads that no session has woken for, and the newest message that is no session's in particular", () => {
  const r = room();
  twoSessions(r);
  mine(r, 1, "A");
  theirs(r, 2, { reply_to: 1 });
  theirs(r, 3, { kind: "ask" });
  let s = hook(r, "status");
  assert.deepEqual(s.threadUnwoken, [2]);
  assert.equal(s.wakeSeq, 3);
  assert.equal(s.wakeFreeSeq, 3);
  // Once a session woke for it, it's no longer waiting for one.
  claim(r, 2, "A");
  assert.equal(hook(r, "status").threadUnwoken, undefined);
  // The newest is A's: the newest that is anyone's is older.
  theirs(r, 4, { kind: "ask" });
  theirs(r, 5, { reply_to: 1 });
  s = hook(r, "status");
  assert.equal(s.wakeSeq, 5);
  assert.equal(s.wakeFreeSeq, 4);
  assert.deepEqual(s.threadUnwoken, [5]);
  // With A gone, the reply is still waiting for a wake, and it is anyone's.
  bindSession(r.home, process.pid, r.folder, null, null, { sessionId: "D" });
  s = hook(r, "status");
  assert.deepEqual(s.threadUnwoken, [5]);
  assert.equal(s.threadSessions, undefined);
  assert.equal(s.wakeFreeSeq, 5);
});

// Found in review on 2026-12-19 (PR #241): the record of which session sent
// what was kept per folder, while wake claims are per person, so a session in
// a second clone in the same room took a reply, and its own session was
// refused. The record is the person's now, as their claims are.
test("a reply is its session's in another folder in the same room too", () => {
  const r = room();
  const folder2 = tmp("coffeehouse-thread-proj2-");
  const store2 = new Store(r.home, folder2);
  store2.saveRoom(r.store.room());
  const r2 = { ...r, folder: folder2, store: store2 };
  bindSession(r.home, process.pid, r.folder, null, null, { sessionId: "A" });
  bindSession(r.home, process.ppid, folder2, null, null, { sessionId: "B" });
  mine(r, 1, "A");
  store2.appendMessage(r.store.messages().find((m) => m.seq === 1));
  theirs(r, 2, { reply_to: 1 });
  theirs(r2, 2, { reply_to: 1 });
  assert.equal(threadSession(store2, 2), "A");
  assert.deepEqual(hook(r2, "status", { pid: process.ppid }).threadSessions, { 2: "A" });
  assert.deepEqual(claim(r2, 2, "B"), { claimed: false, review: false });
  assert.deepEqual(claim(r, 2, "A"), { claimed: true, review: false });
  assert.ok(fs.existsSync(path.join(r.home, "sent-from.json")), "kept in the Coffeehouse home");
});

test("the status tells each session's module which replies are another session's", () => {
  const r = room();
  twoSessions(r);
  mine(r, 1, "A");
  theirs(r, 2, { reply_to: 1 });
  theirs(r, 3, { kind: "ask" });
  assert.deepEqual(hook(r, "status").threadSessions, { 2: "A" });
  assert.deepEqual(liveThreadSessions(r.store, r.home, [2, 3]), { 2: "A" });
});

test("a session's hooks don't put another session's reply to its agent; the session it's for is told", () => {
  const r = room();
  twoSessions(r);
  hook(r, "session", { input: { session_id: "A" } });
  hook(r, "session", { input: { session_id: "B" }, pid: process.ppid });
  mine(r, 1, "A");
  theirs(r, 2, { reply_to: 1 });
  const toolB = hook(r, "tool", { input: { session_id: "B", tool_name: "Bash" }, pid: process.ppid })?.hookSpecificOutput?.additionalContext ?? "";
  assert.doesNotMatch(toolB, /#2 from/);
  const stopB = hook(r, "stop", { input: { session_id: "B" }, pid: process.ppid });
  assert.equal(stopB?.decision, undefined, "the stop hook doesn't keep B going for it");
  const toolA = hook(r, "tool", { input: { session_id: "A", tool_name: "Bash" } })?.hookSpecificOutput?.additionalContext ?? "";
  assert.match(toolA, /#2 from "Priya"/);
});

test("the inbox leaves another session's replies unread for it, and shows them in that session", async () => {
  const r = room();
  // The server's session is its parent's: this process. B first.
  bindSession(r.home, process.pid, r.folder, null, null, { sessionId: "B" });
  bindSession(r.home, process.ppid, r.folder, null, null, { sessionId: "A" });
  mine(r, 1, "A");
  theirs(r, 2, { reply_to: 1 });
  r.store.appendMessage({ seq: 3, id: "sam-3", ts: Date.now(), from: "Sam", kind: "tell", body: "lunch at one", to: ["Alex"] });
  const env = { COFFEEHOUSE_HOME: r.home, COFFEEHOUSE_CLIENT_FEATURES: "commands,wake" };
  let server = await startServer({ home: r.userHome, cwd: r.folder, env, client: { name: "claude-code", version: "2.1.400" } });
  try {
    const { text } = await server.call("inbox");
    assert.match(text, /#3 TELL/);
    assert.doesNotMatch(text, /#2 ANSWER/);
    assert.match(text, /1 reply to what another of your user's sessions sent is left for that session/);
  } finally {
    await server.client.close();
  }
  assert.deepEqual(r.store.unread().map((m) => m.seq), [2], "the reply stays unread; Sam's note is read");
  // In A's session, the inbox shows it, and everything is read.
  bindSession(r.home, process.pid, r.folder, null, null, { sessionId: "A" });
  server = await startServer({ home: r.userHome, cwd: r.folder, env, client: { name: "claude-code", version: "2.1.400" } });
  try {
    const { text } = await server.call("inbox");
    assert.match(text, /#2 ANSWER/);
    assert.doesNotMatch(text, /#3 TELL/, "read already");
  } finally {
    await server.client.close();
  }
  assert.deepEqual(r.store.unread(), []);
  assert.equal(r.store.state().readSeq, 3);
});

// Found in review on 2026-12-19 (PR #241): marking what a session read took
// readSeq and readAhead from one read of state.json and wrote them back later,
// with no lock. Two sessions each reading their own part of one inbox at once
// could undo each other's marks, and read messages would show as new again.
test("two sessions marking what they read at once both keep their marks", async () => {
  const r = room();
  const N = 60;
  for (let seq = 1; seq <= N; seq++) theirs(r, seq, { kind: "tell" });
  const storeUrl = new URL("../src/store.mjs", import.meta.url).href;
  const marker = (parity) =>
    new Promise((resolve, reject) => {
      const code = `
        const { Store } = await import(${JSON.stringify(storeUrl)});
        const store = new Store(${JSON.stringify(r.home)}, ${JSON.stringify(r.folder)});
        for (let seq = ${parity}; seq <= ${N}; seq += 2) store.markShownRead([seq]);
      `;
      const child = spawn(process.execPath, ["--input-type=module", "-e", code], { stdio: ["ignore", "ignore", "pipe"] });
      let err = "";
      child.stderr.on("data", (d) => (err += d));
      child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(err))));
    });
  await Promise.all([marker(1), marker(2)]);
  assert.equal(r.store.state().readSeq, N);
  assert.deepEqual(r.store.unread(), []);
});

test("the person asking to see their inbox shows them everything, another session's replies too", async () => {
  const r = room();
  bindSession(r.home, process.pid, r.folder, null, null, { sessionId: "B" });
  bindSession(r.home, process.ppid, r.folder, null, null, { sessionId: "A" });
  mine(r, 1, "A");
  theirs(r, 2, { reply_to: 1 });
  const env = { COFFEEHOUSE_HOME: r.home, COFFEEHOUSE_CLIENT_FEATURES: "commands,wake" };
  const server = await startServer({ home: r.userHome, cwd: r.folder, env, client: { name: "claude-code", version: "2.1.400" } });
  try {
    assert.match((await server.call("inbox", { grouped: true })).text, /#2/);
  } finally {
    await server.client.close();
  }
  assert.deepEqual(r.store.unread(), []);
});

// Since PR #227 the server may run under a supervisor, which names Claude
// Code's process in COFFEEHOUSE_HOST_PID: the session is that process's, not
// the server's parent's.
test("the send tool records the session of the Claude Code process it serves, under the supervisor too", async () => {
  const r = room();
  bindSession(r.home, process.pid, r.folder, null, null, { sessionId: "B" });
  bindSession(r.home, process.ppid, r.folder, null, null, { sessionId: "A" });
  const env = { COFFEEHOUSE_HOME: r.home, COFFEEHOUSE_CLIENT_FEATURES: "commands,wake", COFFEEHOUSE_HOST_PID: String(process.ppid) };
  const server = await startServer({ home: r.userHome, cwd: r.folder, env, client: { name: "claude-code", version: "2.1.400" } });
  try {
    // The relay isn't there, so it isn't sent; its session was kept as it went.
    await server.call("send", { kind: "ask", body: "can you look at PR 239?", to: ["Priya"] });
  } finally {
    await server.client.close();
  }
  const kept = JSON.parse(fs.readFileSync(path.join(r.home, "sent-from.json"), "utf8"));
  assert.deepEqual(Object.values(kept).map((v) => v.session), ["A"]);
});

test("in an agent the server wakes (Codex), a reply wakes the session that sent what it answers, and waits while it's busy", () => {
  const r = room();
  const now = Date.now();
  // B was used last, so today's rule would wake B.
  r.store.updateHookState({ sessions: { A: now - 60_000, B: now }, turns: { A: { state: "running", at: now }, B: { state: "idle", at: now } } });
  const seen = {};
  assert.equal(nextWake({ store: r.store, seen, now }), null, "baseline");
  mine(r, 1, "A");
  theirs(r, 2, { reply_to: 1 });
  assert.equal(nextWake({ store: r.store, seen, now }), null, "A is busy: B isn't handed it");
  assert.equal(r.store.hookState().pendingWake ?? null, null);
  r.store.updateHookState((h) => ({ turns: { ...h.turns, A: { state: "idle", at: now } } }));
  assert.equal(nextWake({ store: r.store, seen, now })?.session, "A");
  // A message that answers nothing of mine goes to the one used last.
  theirs(r, 3, { kind: "ask" });
  assert.equal(nextWake({ store: r.store, seen, now })?.session, "B");
  // Once A is gone, its replies go by today's rule.
  r.store.updateHookState((h) => ({ sessions: { B: h.sessions.B }, pendingWake: null }));
  theirs(r, 4, { reply_to: 1 });
  assert.equal(nextWake({ store: r.store, seen, now })?.session, "B");
});

// The same as in Claude Code (found in review on 2026-12-19, PR #241): B woke
// for the newer message and read it, and the next check found nothing newer
// than its mark, so A never woke for its reply.
test("in an agent the server wakes, a reply that arrives with a newer message still wakes its session once the other woke for the newer one", () => {
  const r = room();
  const now = Date.now();
  r.store.updateHookState({ sessions: { A: now - 60_000, B: now }, turns: { A: { state: "running", at: now }, B: { state: "idle", at: now } } });
  const seen = {};
  nextWake({ store: r.store, seen, now });
  mine(r, 1, "A");
  theirs(r, 2, { reply_to: 1 });
  theirs(r, 3, { kind: "ask" });
  // A is busy: B wakes for the newer one, which is anyone's, and reads it.
  assert.deepEqual(pick(nextWake({ store: r.store, seen, now })), { session: "B", seq: 3 });
  r.store.markShownRead([3]);
  r.store.updateHookState((h) => ({ pendingWake: null, turns: { ...h.turns, A: { state: "idle", at: now }, B: { state: "running", at: now } } }));
  assert.deepEqual(pick(nextWake({ store: r.store, seen, now })), { session: "A", seq: 2 });
  r.store.updateHookState({ pendingWake: null });
  assert.equal(nextWake({ store: r.store, seen, now }), null, "once");
});

test("in an agent the server wakes, once the session a reply is for is gone, another wakes for it, though it woke for a newer message already", () => {
  const r = room();
  const now = Date.now();
  r.store.updateHookState({ sessions: { A: now - 60_000, B: now }, turns: { A: { state: "running", at: now }, B: { state: "idle", at: now } } });
  const seen = {};
  nextWake({ store: r.store, seen, now });
  mine(r, 1, "A");
  theirs(r, 2, { reply_to: 1 });
  theirs(r, 3, { kind: "ask" });
  assert.deepEqual(pick(nextWake({ store: r.store, seen, now })), { session: "B", seq: 3 });
  r.store.markShownRead([3]);
  // A closes: its replies are anyone's.
  r.store.updateHookState((h) => ({ pendingWake: null, sessions: { B: h.sessions.B } }));
  assert.deepEqual(pick(nextWake({ store: r.store, seen, now })), { session: "B", seq: 2 });
});

test("a server that wakes its own agent's sessions leaves a reply that is a Claude Code session's", () => {
  const r = room();
  const now = Date.now();
  bindSession(r.home, process.pid, r.folder, null, null, { sessionId: "claude-A" });
  r.store.updateHookState({ sessions: { codex: now }, turns: { codex: { state: "idle", at: now } }, agents: { codex: "codex" } });
  const seen = {};
  nextWake({ store: r.store, seen, agent: "codex", now });
  mine(r, 1, "claude-A");
  theirs(r, 2, { reply_to: 1 });
  assert.equal(nextWake({ store: r.store, seen, agent: "codex", now }), null, "Claude Code's session wakes itself");
  theirs(r, 3, { kind: "ask" });
  assert.equal(nextWake({ store: r.store, seen, agent: "codex", now })?.session, "codex");
});
