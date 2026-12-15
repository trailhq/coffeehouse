// When a review someone asked for starts, Coffeehouse itself puts the
// reviewer's 👀 on the request, and the person who asked is told.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { newKey } from "../src/crypto.mjs";
import { headlineItems, reactionsToTell, statusLine } from "../src/inbox.mjs";
import { movesOf } from "../src/moves.mjs";
import { noteReviewStarted, prLabel, reviewAsksOpen, reviewStartsToTell, reviewsStarted } from "../src/review.mjs";
import { PENDING_MS, Store } from "../src/store.mjs";

const PR = "https://github.com/acme/app/pull/12";
const review = { pr: PR, commit: "a".repeat(40), kind: "request" };
const HOOK = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../hooks/check-inbox.mjs");

function storeOf(name) {
  const store = new Store(fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-started-")), "/projects/demo");
  store.saveRoom({ relayUrl: "http://x", room: "r1", token: "t", key: newKey(), name });
  store.updateState({ connected: true, members: ["Rushabh", "Saxena", "Priya"] });
  return store;
}
const put = (store, m) => store.appendMessage({ ts: Date.now(), id: `m${m.seq}`, body: "x", reply_to: null, to: null, ...m });
const request = { seq: 1, from: "Rushabh", kind: "ask", to: ["Saxena"], body: "Please review PR 12", review };
// The 👀 Coffeehouse sends, as the asker's side stores it.
const started = (seq, extra = {}) => ({ seq, from: "Saxena", kind: "react", reply_to: 1, to: ["Rushabh"], body: "seen", review, ...extra });

// A connection whose sends are stored back, as the relay's echo is; `deliver`
// false leaves them queued.
function connTo(store, { deliver = true, error = null } = {}) {
  const sends = [];
  return {
    sends,
    send: async (m) => {
      sends.push(m);
      if (error) throw new Error(error);
      if (!deliver) return null;
      const seq = 100 + sends.length;
      put(store, { seq, from: store.room().name, kind: m.kind, body: m.body, reply_to: m.reply_to, to: m.to, review: m.review });
      return seq;
    },
  };
}
const begin = (store, conn, message = store.messages()[0], sending = new Set(), log) => noteReviewStarted({ store, conn, message, review: { ...review, ...message.review }, sending, log });

test("a review that starts puts the reviewer's 👀 on the request once, as automatic, to whoever asked", async () => {
  const store = storeOf("Saxena");
  put(store, request);
  const conn = connTo(store);
  assert.equal(await begin(store, conn), "sent");
  assert.equal(await begin(store, conn), null, "a repeated checkout says nothing more");
  assert.equal(conn.sends.length, 1);
  const [{ kind, body, reply_to, to, room, event, sentBy }] = conn.sends;
  assert.deepEqual({ kind, body, reply_to, to, room, event, sentBy }, { kind: "react", body: "seen", reply_to: 1, to: ["Rushabh"], room: null, event: "reaction_sent", sentBy: "automatic" });
  assert.deepEqual(reviewAsksOpen(store).map((m) => m.seq), [1], "the request is still open");
  assert.deepEqual(store.pending().toAnswer, [1]);
});

test("a fixes round is a request of its own, and gets its own 👀", async () => {
  const store = storeOf("Saxena");
  put(store, request);
  const conn = connTo(store);
  await begin(store, conn);
  const fixes = { ...request, seq: 200, review: { ...review, kind: "fixes" } };
  put(store, fixes);
  assert.equal(await begin(store, conn, fixes), "sent");
  assert.deepEqual(conn.sends.map((s) => s.reply_to), [1, 200]);
});

test("a reaction of the reviewer's own, one they took back, or an answer is left as it is", async () => {
  for (const mine of [[{ body: "done" }], [{ body: "seen" }], [{ body: "seen" }, { body: "none" }], [{ kind: "answer", body: "after lunch" }]]) {
    const store = storeOf("Saxena");
    put(store, request);
    mine.forEach((m, i) => put(store, { seq: 2 + i, from: "Saxena", kind: "react", reply_to: 1, ...m }));
    const conn = connTo(store);
    assert.equal(await begin(store, conn), null);
    assert.deepEqual(conn.sends, []);
  }
  // Somebody else's reaction says nothing about this reviewer.
  const store = storeOf("Saxena");
  put(store, request);
  put(store, { seq: 2, from: "Priya", kind: "react", reply_to: 1, body: "seen" });
  assert.equal(await begin(store, connTo(store)), "sent");
});

test("a 👀 that is queued isn't queued twice, and one that fails never breaks the review", async () => {
  const store = storeOf("Saxena");
  put(store, request);
  const queued = connTo(store, { deliver: false });
  const sending = new Set();
  assert.equal(await begin(store, queued, request, sending), "queued");
  assert.equal(await begin(store, queued, request, sending), null);
  assert.equal(queued.sends.length, 1);
  const logged = [];
  const broken = connTo(store, { error: "no rooms here" });
  const retry = new Set();
  assert.equal(await begin(store, broken, request, retry, (l) => logged.push(l)), null);
  assert.match(logged[0], /no rooms here/);
  assert.equal(await begin(store, connTo(store), request, retry), "sent", "a later checkout may try again");
  assert.equal(await noteReviewStarted({ store, conn: null, message: request, review, sending: new Set() }), null);
});

test("a request in a room inside the coffeehouse gets its 👀 there", async () => {
  const main = storeOf("Saxena");
  main.saveRooms([{ id: "0123456789abcdef", name: "pricing", visibility: "public", joined: true, members: ["Saxena", "Rushabh"], lastSeq: 0, lastTs: 0, createdBy: "Rushabh" }]);
  const pricing = main.inner("0123456789abcdef");
  put(pricing, request);
  const conn = connTo(pricing);
  assert.equal(await begin(pricing, conn), "sent");
  assert.equal(conn.sends[0].room, "0123456789abcdef");
});

test("a request asked in plain words, with no review field, works the same", async () => {
  const plain = { ...request, kind: "tell", body: "Could you take another look at PR #12?", review: undefined };
  const reviewer = storeOf("Saxena");
  put(reviewer, plain);
  const conn = connTo(reviewer);
  assert.equal(await begin(reviewer, conn, plain), "sent");
  const asker = storeOf("Rushabh");
  put(asker, plain);
  put(asker, started(2));
  assert.deepEqual(reviewsStarted(asker), [{ seq: 2, ask: 1, who: "Saxena", pr: PR }]);
});

test("the asker is told once, by name and pull request, and the question stays open", () => {
  const store = storeOf("Rushabh");
  put(store, request);
  assert.equal(reviewStartsToTell(store), null);
  assert.equal(headlineItems(store).waitingOn[0].reviewing, undefined);
  put(store, started(2));
  assert.deepEqual(store.pending().awaiting, [1]);
  assert.deepEqual(store.unread(), [], "nothing new to read, so nothing wakes");
  assert.deepEqual(headlineItems(store).waitingOn[0].reviewing, { who: ["Saxena"], pr: "PR #12" });
  assert.match(statusLine(store), /Saxena's agent has started reviewing PR #12$/);
  assert.match(reviewStartsToTell(store), /^"Saxena"'s agent has started reviewing PR #12 \(your user's request #1\)\./);
  assert.equal(reviewStartsToTell(store), null, "once");
});

test("a 👀 the reviewer pressed themselves doesn't say their agent started, and doesn't undo that it did", () => {
  const store = storeOf("Rushabh");
  put(store, request);
  put(store, started(2, { review: undefined }));
  assert.deepEqual(reviewsStarted(store), []);
  const other = storeOf("Rushabh");
  put(other, request);
  put(other, started(2));
  put(other, started(3, { review: undefined }));
  assert.equal(reviewsStarted(other).length, 1);
});

test("it stops being said once answered, marked ✓, taken back, asked again, or a working day old", () => {
  const after = (...more) => {
    const store = storeOf("Rushabh");
    put(store, request);
    put(store, started(2));
    for (const m of more) put(store, m);
    return reviewsStarted(store).length;
  };
  assert.equal(after(), 1);
  assert.equal(after({ seq: 3, from: "Saxena", kind: "tell", body: "lunch" }), 1, "an unrelated note changes nothing");
  assert.equal(after({ seq: 3, from: "Saxena", kind: "answer", reply_to: 1, review: { ...review, kind: "findings" } }), 0);
  assert.equal(after(started(3, { body: "done", review: undefined })), 0);
  assert.equal(after(started(3, { body: "none", review: undefined })), 0);
  assert.equal(after({ ...request, seq: 3, review: { ...review, kind: "fixes" } }), 0);
  const old = storeOf("Rushabh");
  put(old, request);
  put(old, started(2, { ts: Date.now() - PENDING_MS - 1000 }));
  assert.deepEqual(reviewsStarted(old), []);
});

test("only someone the request was put to, on a request of mine, counts", () => {
  const store = storeOf("Rushabh");
  put(store, request);
  put(store, started(2, { from: "Priya" }));
  put(store, { ...request, seq: 3, from: "Priya", to: ["Saxena"] });
  put(store, started(4, { reply_to: 3 }));
  put(store, started(5, { review: { ...review, kind: "findings" } }));
  assert.deepEqual(reviewsStarted(store), []);
});

test("the pull request's number is read from its link on any host", () => {
  assert.equal(prLabel(PR), "PR #12");
  assert.equal(prLabel("https://gitlab.example.com/team/app/-/merge_requests/7"), "PR #7");
  assert.equal(prLabel("https://code.example.com/change/abc"), "your pull request");
});

test("the reviewer's agent isn't told they pressed it themselves", () => {
  const store = storeOf("Saxena");
  put(store, request);
  put(store, started(2));
  assert.equal(reactionsToTell(store), null);
  put(store, started(3, { body: "done", review: undefined }));
  assert.match(reactionsToTell(store), /#1 from Rushabh ✓ done/);
});

const hook = (store, args, input = "") =>
  execFileSync(process.execPath, [HOOK, ...args, "--features=commands,wake"], {
    input,
    env: { PATH: process.env.PATH, HOME: store.home, COFFEEHOUSE_HOME: store.home, COFFEEHOUSE_PROJECT_DIR: "/projects/demo" },
  }).toString();

test("the request still waits on the reviewer on their own line until they say otherwise", () => {
  const store = storeOf("Saxena");
  put(store, request);
  put(store, started(2));
  let s = JSON.parse(hook(store, ["status"]));
  assert.equal(s.waitingOnMe.length, 1);
  assert.equal(s.needsYou[0].mine, null);
  put(store, started(3, { review: undefined }));
  s = JSON.parse(hook(store, ["status"]));
  assert.deepEqual([s.waitingOnMe, s.needsYou[0].mine], [[], "seen"], "their own 👀 takes it off");
});

test("the asker's status has the start without anything to wake for, and the next prompt says it once", () => {
  const store = storeOf("Rushabh");
  put(store, request);
  put(store, started(2));
  const s = JSON.parse(hook(store, ["status"]));
  assert.deepEqual(s.reviewsStarted, [{ seq: 2, who: "Saxena", pr: "PR #12" }]);
  assert.deepEqual([s.unreadForMe, s.latestForMe, s.reviewAsks], [0, null, 0]);
  assert.deepEqual(s.moves.waiting[0].acted, [{ kind: "seen", by: "Saxena", ago: "" }]);
  const prompt = () => hook(store, ["prompt"], JSON.stringify({ cwd: "/projects/demo", session_id: "s1", prompt: "hello" }));
  assert.match(prompt(), /coffeehouse: \\"Saxena\\"'s agent has started reviewing PR #12/);
  assert.doesNotMatch(prompt(), /started reviewing/);
});

test("on a round of fixes, Waiting on shows the 👀 on the fixes, not the findings before them", () => {
  const store = storeOf("Rushabh");
  put(store, request);
  put(store, { seq: 2, from: "Saxena", kind: "answer", reply_to: 1, to: ["Rushabh"], review: { ...review, kind: "findings" } });
  put(store, { ...request, seq: 3, review: { ...review, kind: "fixes" } });
  put(store, started(4, { reply_to: 3, review: { ...review, kind: "fixes" } }));
  const [item] = movesOf({ messages: store.messages(), me: "Rushabh" }).waiting;
  assert.deepEqual([item.seq, item.asked], [2, 3]);
  assert.deepEqual(JSON.parse(hook(store, ["status"])).moves.waiting[0].acted, [{ kind: "seen", by: "Saxena", ago: "" }]);
});
