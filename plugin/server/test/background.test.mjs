// Reviews done in the background (src/background.mjs). A stand-in for Claude
// Code (`fake`) is run where the real one would be: the real one is tried in
// test/background-demo.mjs.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { backgroundReviews, holdReviewer, nextReview, noteReviewerSent, reviewerArgs, reviewerHeld, reviewsToStart, runReview } from "../src/background.mjs";
import { newKey } from "../src/crypto.mjs";
import { heldReviews, holdReview, keepReady, markHeldSeen, readyToApprove, reviewAsksWaiting } from "../src/review.mjs";
import { Store, updateSettings } from "../src/store.mjs";
import { startServer } from "./session.mjs";

const HOOK = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "hooks", "check-inbox.mjs");
const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
const COMMIT = "a".repeat(40);
const pr = (n) => `https://github.com/acme/app/pull/${n}`;

function setup({ mode = "auto", home = tmp("coffeehouse-bg-home-") } = {}) {
  const folder = tmp("coffeehouse-bg-proj-");
  const store = new Store(home, folder);
  store.saveRoom({ relayUrl: "http://127.0.0.1:9", room: "r1", token: "t", key: newKey(), name: "Sam", member: "m".repeat(43) });
  updateSettings(home, { mode, modeAt: 1, autoAnswer: mode === "auto" });
  return { home, folder, store };
}
const request = (store, seq, n = seq, extra = {}) =>
  store.appendMessage({ seq, ts: Date.now() - 60_000 + seq, from: "Anay", kind: "ask", body: `Please review ${n}`, to: ["Sam"], review: { pr: pr(n), commit: COMMIT, kind: "request" }, ...extra });
const finding = (store, seq, reply_to, n = reply_to) =>
  store.appendMessage({ seq, ts: Date.now(), from: "Sam", kind: "answer", body: "Review of it", to: ["Anay"], reply_to, review: { pr: pr(n), commit: COMMIT, kind: "waiting" } });
const hook = ({ home, folder }, ...args) =>
  JSON.parse(execFileSync(process.execPath, [HOOK, ...args], { env: { PATH: process.env.PATH, HOME: home, COFFEEHOUSE_HOME: home, CLAUDE_PROJECT_DIR: folder } }).toString());
function fake(script) {
  const file = path.join(tmp("coffeehouse-bg-claude-"), "claude");
  fs.writeFileSync(file, `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  return file;
}

test("several requests are queued once across sessions and folders, and run one at a time, oldest first", async () => {
  const a = setup();
  const b = setup({ home: a.home });
  for (const { store } of [a, b]) for (const seq of [1, 2, 3]) request(store, seq);
  assert.equal(reviewsToStart(a.store), true);
  const first = nextReview(a.store);
  assert.equal(first.seq, 1);
  assert.equal(nextReview(a.store), null, "one at a time");
  assert.equal(nextReview(b.store), null, "nor from another folder");
  assert.deepEqual([...backgroundReviews(a.store).values()].map((r) => [r.seq, r.state]), [[1, "running"], [2, "queued"], [3, "queued"]]);
  assert.deepEqual(reviewAsksWaiting(b.store), [], "and none of them wakes a session");
  await runReview(a.home, first.session, { claude: fake("exit 0"), plugin: "/p" });
  // It sent nothing, so it went back; the next one starts.
  assert.equal(nextReview(b.store).seq, 2);
});

test("a review that ends with its answer sent is done; one that can't start, fails or sends nothing goes to a free session", async () => {
  for (const [script, why] of [["exit 0", /ended without sending/], ["echo Not logged in; exit 1", /Claude Code ended with 1: Not logged in/], [null, /couldn't be started/]]) {
    const { home, folder, store } = setup();
    request(store, 1);
    request(store, 2, 9, { review: undefined, kind: "tell", body: "lunch?" });
    const run = nextReview(store);
    assert.equal(hook({ home, folder }, "wake", "1", "rules", "s1").claimed, false, "the background has it");
    const going = runReview(home, run.session, { claude: script === null ? "/nowhere/claude" : fake(script), plugin: "/p" });
    // It reports, and ends before the message is sent.
    holdReview(store, { review: { pr: pr(1), commit: COMMIT }, seq: 1, author: "Anay", human: [], rounds: 0 });
    await going;
    const kept = backgroundReviews(store).get(1);
    assert.equal(kept.state, "failed");
    assert.match(kept.why, why);
    assert.equal(nextReview(store), null, "the background doesn't try it again");
    assert.deepEqual(heldReviews(store), [], "a report that was never sent isn't a review");
    // Even after a newer message woke a session.
    assert.equal(hook({ home, folder }, "wake", "2", "rules", "s1").claimed, true);
    const s = hook({ home, folder }, "status");
    assert.equal(s.reviewAsk.seq, 1);
    assert.equal(s.reviewAsk.at, kept.endedAt);
    assert.deepEqual(hook({ home, folder }, "wake", "1", "rules", "s1"), { claimed: true, review: true });
    assert.equal(hook({ home, folder }, "wake", "1", "rules", "s2").claimed, false, "once");
  }
  const { home, store } = setup();
  request(store, 1);
  const run = nextReview(store);
  finding(store, 2, 1);
  await runReview(home, run.session, { claude: fake("exit 0"), plugin: "/p" });
  assert.equal(backgroundReviews(store).get(1).state, "done");
});

test("a reviewer that was killed is noticed, and its request goes to a free session", () => {
  const { store } = setup();
  request(store, 1);
  const now = Date.now();
  nextReview(store, now);
  assert.equal(reviewsToStart(store, now + 1000), false);
  assert.equal(reviewsToStart(store, now + 61_000), true, "it never wrote its process down");
  assert.equal(nextReview(store, now + 61_000), null);
  assert.equal(backgroundReviews(store).get(1).state, "failed");
  assert.deepEqual(reviewAsksWaiting(store).map((m) => m.seq), [1]);
});

test("in manual, where the findings need a yes, a request goes to a session as before", () => {
  const { store } = setup({ mode: "manual" });
  request(store, 1);
  assert.equal(reviewsToStart(store), false);
  assert.equal(nextReview(store), null);
  assert.deepEqual(reviewAsksWaiting(store).map((m) => m.seq), [1]);
});

test("the person's sessions are told nothing of a request the background has, and the line says it is being reviewed", () => {
  const room = setup();
  request(room.store, 1, 226);
  request(room.store, 2, 227);
  nextReview(room.store);
  const s = hook(room, "status");
  assert.deepEqual({ reviewing: s.reviewing, unread: s.unread, unreadForMe: s.unreadForMe, wakeSeq: s.wakeSeq, reviewAsk: s.reviewAsk, needs: s.needsYouCount, start: s.reviewsToStart }, { reviewing: ["#226", "#227"], unread: 0, unreadForMe: 0, wakeSeq: 0, reviewAsk: null, needs: 0, start: undefined });
  for (const event of ["tool", "stop"]) {
    const said = execFileSync(process.execPath, [HOOK, event], { input: JSON.stringify({ session_id: "s1", cwd: room.folder }), env: { PATH: process.env.PATH, HOME: room.home, COFFEEHOUSE_HOME: room.home, CLAUDE_PROJECT_DIR: room.folder } }).toString();
    assert.equal(said, "", `${event}: a running turn isn't interrupted`);
  }
});

test("ready to approve: nothing left to fix or decide, until it is asked for again, approved or closed on the code host, or looked at where that is not known", () => {
  const room = setup();
  const { store } = room;
  request(store, 1, 226);
  finding(store, 2, 1, 226);
  const entry = { review: { pr: pr(226), commit: COMMIT }, seq: 1, author: "Anay", rounds: 0 };
  holdReview(store, { ...entry, human: [], routine: 1 });
  assert.deepEqual(readyToApprove(store), [], "its author still has something to fix");
  holdReview(store, { ...entry, human: [{ file: "a.js", what: "x", why: "behaviour", recommendation: "y" }] });
  assert.deepEqual(readyToApprove(store), [], "something waits on a decision");
  keepReady(store, heldReviews(store)[0]);
  assert.deepEqual(hook(room, "status").ready, ["#226"]);
  const gh = (p) => {
    fs.mkdirSync(path.join(room.home, "github"), { recursive: true });
    fs.writeFileSync(path.join(room.home, "github", "prs.json"), JSON.stringify({ hosts: ["github.com"], login: "sam", loginAt: Date.now(), triedAt: Date.now(), prs: { "github.com/acme/app#226": { at: Date.now(), ...p } } }));
    return hook(room, "status").ready;
  };
  assert.deepEqual(gh({ state: "OPEN", reviews: [{ login: "sam", state: "APPROVED", at: "2020-01-01T00:00:00Z" }] }), ["#226"], "an approval from before this review");
  markHeldSeen(store);
  assert.deepEqual(readyToApprove(store), [], "looked at, where nothing says whether it was approved");
  assert.deepEqual(gh({ state: "OPEN", reviews: [] }), ["#226"], "still open and not approved there");
  assert.deepEqual(gh({ state: "OPEN", reviews: [{ login: "sam", state: "APPROVED", at: new Date(Date.now() + 1000).toISOString() }] }), []);
  assert.deepEqual(gh({ state: "MERGED", reviews: [] }), []);
  request(store, 3, 226);
  assert.deepEqual(readyToApprove(store), [], "asked for again: there is something new to review");
});

test("a review kept but not yet sent (in manual, waiting for a yes) isn't ready to approve", () => {
  const room = setup();
  const { store } = room;
  request(store, 1, 226);
  holdReview(store, { review: { pr: pr(226), commit: COMMIT }, seq: 1, author: "Anay", rounds: 0, human: [] });
  assert.deepEqual(readyToApprove(store), [], "nothing has gone to Anay yet");
  assert.deepEqual(hook(room, "status").ready, []);
  finding(store, 2, 1, 226);
  assert.deepEqual(readyToApprove(store).map((e) => e.seq), [1], "sent: now it is");
});

test("a review its server says was sent is done, however late the relay brings it back and whatever the process said after", async () => {
  const { home, store } = setup();
  request(store, 1);
  const run = nextReview(store);
  noteReviewerSent(home, run.session, 99);
  noteReviewerSent(home, run.session, 1);
  await runReview(home, run.session, { claude: fake("exit 1"), plugin: "/p" });
  assert.equal(backgroundReviews(store).get(1).state, "done", "not handed to a session, which would review it again");
  assert.deepEqual(reviewAsksWaiting(store), []);
});

test("a note for another request, or from another session, doesn't count as this review sent", async () => {
  const { home, store } = setup();
  request(store, 1);
  const run = nextReview(store);
  noteReviewerSent(home, run.session, 2);
  noteReviewerSent(home, "another-session", 1);
  await runReview(home, run.session, { claude: fake("exit 0"), plugin: "/p" });
  assert.equal(backgroundReviews(store).get(1).state, "failed");
});

test("the reviewer may not read the person's own project folder, only the copies", () => {
  const args = reviewerArgs({ plugin: "/p", node: "/node", session: "s", seq: 7, copies: "/home/sam/.coffeehouse/projects/x/reviews", dir: "/home/sam/app" });
  assert.equal(args[args.indexOf("--disallowedTools") + 1], "Read(//home/sam/app/**)");
  assert.ok(args.includes("Read(//home/sam/.coffeehouse/projects/x/reviews/**)"));
  // A folder that holds the copies isn't denied: the deny would hide them too.
  const around = reviewerArgs({ plugin: "/p", node: "/node", session: "s", seq: 7, copies: "/home/sam/.coffeehouse/projects/x/reviews", dir: "/home/sam" });
  assert.ok(!around.includes("--disallowedTools"));
});

test("only the session Coffeehouse started is a reviewer, and its server refuses every tool until the module holds it", async () => {
  const { home, folder, store } = setup();
  request(store, 1);
  const run = nextReview(store);
  assert.match(run.session, /^[0-9a-f-]{36}$/);
  assert.equal(hook({ home, folder }, "reviewer", "another-session").seq, null);
  const s = await startServer({ home, cwd: folder, env: { COFFEEHOUSE_HOME: home, COFFEEHOUSE_PROJECT_DIR: folder, COFFEEHOUSE_REVIEWER: run.session } });
  try {
    const before = await s.call("history", {});
    assert.equal(before.isError, true);
    assert.match(before.text, /isn't running, so nothing can be done here/);
    assert.equal(reviewerHeld(home, run.session), false);
    assert.equal(hook({ home, folder }, "reviewer", run.session).seq, 1);
    assert.equal((await s.call("history", {})).isError, false);
  } finally {
    await s.client.close();
  }
  finding(store, 2, 1);
  await runReview(home, run.session, { claude: fake("exit 0"), plugin: "/p" });
  assert.equal(holdReviewer(home, run.session), null, "and not once it is over");
});

test("the reviewer finds its request however many messages came after it, and whichever room the person moved to", async () => {
  const { home, folder, store } = setup();
  const rid = "b".repeat(22);
  store.writeJson("rooms.json", { supported: true, list: [{ id: rid, name: "pricing", visibility: "open", joined: true, members: ["Sam"] }] });
  request(store, 1);
  for (let seq = 2; seq <= 60; seq++) store.appendMessage({ seq, ts: Date.now(), from: "Anay", kind: "tell", body: `note ${seq}`, to: [] });
  store.setCurrentRoom(rid);
  assert.equal(store.currentRoom(), rid, "the person moved to another room");
  const run = nextReview(store);
  holdReviewer(home, run.session);
  const args = reviewerArgs({ plugin: "/p", node: "node", session: run.session, seq: run.seq, rid: run.rid, copies: "/c" });
  const { env } = JSON.parse(args[args.indexOf("--mcp-config") + 1]).mcpServers.coffeehouse;
  assert.match(args[1], /history tool, seq 1\./);
  const s = await startServer({ home, cwd: folder, env: { ...env, COFFEEHOUSE_HOME: home, COFFEEHOUSE_PROJECT_DIR: folder } });
  try {
    const one = await s.call("history", { seq: 1 });
    assert.match(one.text, /Please review 1/);
    assert.doesNotMatch(one.text, /note 60/);
    assert.equal((await s.call("history", { seq: 99 })).isError, true);
  } finally {
    await s.client.close();
  }
  // The same for its process, whose hooks read the room too.
  const out = path.join(tmp("coffeehouse-bg-out-"), "room");
  await runReview(home, run.session, { claude: fake(`printf %s "$COFFEEHOUSE_REVIEW_ROOM" > ${out}`), plugin: "/p" });
  assert.equal(fs.readFileSync(out, "utf8"), "main");
});

test("the reviewer's command line loads nothing that writes or runs, and never bypasses permissions", () => {
  const args = reviewerArgs({ plugin: "/p", node: "/node", session: "s", seq: 7, copies: "/home/sam/.coffeehouse/projects/x/reviews" });
  const after = (flag) => args[args.indexOf(flag) + 1];
  assert.equal(after("--permission-mode"), "dontAsk");
  assert.equal(after("--tools"), "Read,Grep,Glob,Skill,ToolSearch");
  assert.ok(args.includes("--strict-mcp-config"));
  assert.deepEqual(Object.keys(JSON.parse(after("--mcp-config")).mcpServers), ["coffeehouse"]);
  assert.deepEqual(args.slice(args.indexOf("--allowedTools") + 1), ["mcp__coffeehouse__review", "mcp__coffeehouse__send", "mcp__coffeehouse__history", "Skill", "ToolSearch", "Read(//home/sam/.coffeehouse/projects/x/reviews/**)"]);
  assert.ok(!args.join(" ").match(/bypass|dangerously/i));
});
