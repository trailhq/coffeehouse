// Review runs, one per pull request and commit (src/review-runs.mjs): the
// queue, the wake claims and the clean-up.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { cleanUpRuns, failRun, headsFor, needsHead, reviewKey, runFor, runs, runsByRequest, runsToStart, sessionName, updateRun } from "../src/review-runs.mjs";
import { reviewAsksWaiting } from "../src/review.mjs";
import { claimMemberWake, memberWakeFired, updateSettings, wakeClaimRoom, withHomeLock } from "../src/store.mjs";
import { COMMIT, COMMIT_B, fakeGh, fakeTmux, pr, request, setup, takeReview, takeReviews, tmp } from "./review-fakes.mjs";

const dead = () => spawnSync(process.execPath, ["-e", ""]).pid;

test("keys and session names", () => {
  assert.equal(reviewKey("https://GitHub.com/Acme/App/pull/7", COMMIT), `github.com/acme/app#7@${COMMIT}`);
  for (const page of ["/", "/files", "/commits/abc", "?w=1", "#discussion_r1", "/files#diff-1"]) assert.equal(reviewKey(pr(7) + page, COMMIT), reviewKey(pr(7), COMMIT), page);
  assert.notEqual(reviewKey(pr(7), COMMIT), reviewKey(pr(70), COMMIT));
  assert.equal(sessionName("https://github.com/Acme/my.app/pull/12"), "coffeehouse-review-acme-my-app-12");
  assert.match(sessionName("https://example.com/a b/c;d/pull/3"), /^[A-Za-z0-9_-]+$/);
});

test("one run per pull request and commit, across sessions, folders and requests", () => {
  const a = setup();
  const b = setup({ home: a.home });
  for (const { store } of [a, b]) for (const seq of [1, 2]) request(store, seq, 7);
  const first = takeReview(a.store);
  assert.equal(first.key, reviewKey(pr(7), COMMIT));
  assert.equal(first.state, "running");
  assert.equal(takeReview(b.store), null);
  assert.equal(takeReview(a.store), null);
  assert.equal(runs(a.home).length, 1);
  assert.equal(first.session, sessionName(pr(7)));
});

test("a newer commit of the same pull request is a run of its own, after the first", () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const a = takeReview(store);
  assert.equal(a.commit, COMMIT);
  request(store, 2, 7, { review: { pr: pr(7), commit: COMMIT_B, kind: "request" } });
  assert.equal(takeReview(store), null, "one at a time per pull request");
  assert.equal(runFor(home, reviewKey(pr(7), COMMIT_B)).state, "queued");
  updateRun(home, a.key, { state: "posted", postedUrl: "https://github.com/acme/app/pull/7#r1" });
  const b = takeReview(store);
  assert.equal(b.key, reviewKey(pr(7), COMMIT_B));
  assert.equal(b.state, "running");
});

test("a second request for a reviewed commit is answered from the key", () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const a = takeReview(store);
  updateRun(home, a.key, { state: "posted", postedUrl: "https://github.com/acme/app/pull/7#r1" });
  request(store, 3, 7);
  assert.equal(takeReview(store), null);
  assert.equal(runs(home).length, 1);
  assert.deepEqual(runFor(home, a.key).alsoAnswers, [{ room: "r1", rid: null, seq: 3 }]);
  takeReview(store);
  assert.deepEqual(runFor(home, a.key).alsoAnswers, [{ room: "r1", rid: null, seq: 3 }], "once");
  // The same number in a room inside the coffeehouse is another request.
  const rid = "c".repeat(22);
  store.writeJson("rooms.json", { supported: true, list: [{ id: rid, name: "pricing", visibility: "open", joined: true, members: ["Sam"] }] });
  request(store.inner(rid), 3, 7);
  takeReview(store.inner(rid));
  assert.deepEqual(runFor(home, a.key).alsoAnswers, [{ room: "r1", rid: null, seq: 3 }, { room: "r1", rid, seq: 3 }]);
});

test("inner room #N and main #N are different requests", () => {
  const { home, store } = setup();
  const rid = "b".repeat(22);
  store.writeJson("rooms.json", { supported: true, list: [{ id: rid, name: "pricing", visibility: "open", joined: true, members: ["Sam"] }] });
  const inner = store.inner(rid);
  request(store, 1, 7);
  request(inner, 1, 8);
  takeReview(store);
  takeReview(inner);
  const all = runs(home);
  assert.equal(all.length, 2);
  assert.deepEqual(all.map((r) => [r.seq, r.rid, r.pr]), [[1, null, pr(7)], [1, rid, pr(8)]]);
});

test("an inner room's request doesn't take the wake claim of main's request of the same number", () => {
  const { home, store } = setup({ mode: "manual" });
  const rid = "b".repeat(22);
  store.writeJson("rooms.json", { supported: true, list: [{ id: rid, name: "pricing", visibility: "open", joined: true, members: ["Sam"] }] });
  const inner = store.inner(rid);
  request(store, 4, 7);
  request(inner, 4, 8);
  assert.equal(wakeClaimRoom(store), "r1");
  assert.equal(wakeClaimRoom(inner), `r1/${rid}`);
  assert.equal(claimMemberWake(home, wakeClaimRoom(inner), 4), true);
  assert.deepEqual(reviewAsksWaiting(inner), []);
  assert.deepEqual(reviewAsksWaiting(store).map((m) => m.seq), [4], "main #4 still waits for its wake");
  assert.equal(memberWakeFired(home, wakeClaimRoom(store), 4), false);
  // Nor does a run taken for it.
  const auto = setup();
  auto.store.writeJson("rooms.json", { supported: true, list: [{ id: rid, name: "pricing", visibility: "open", joined: true, members: ["Sam"] }] });
  request(auto.store.inner(rid), 4, 8);
  takeReview(auto.store.inner(rid));
  assert.equal(memberWakeFired(auto.home, wakeClaimRoom(auto.store.inner(rid)), 4), true);
  assert.equal(memberWakeFired(auto.home, "r1", 4), false);
});

test("in manual for this asker nothing is taken", () => {
  const { home, store } = setup({ mode: "manual" });
  request(store, 1);
  assert.equal(takeReview(store), null);
  assert.deepEqual(runs(home), []);
});

test("a request asked in words is taken only once its head commit is known", () => {
  const { home, store } = setup();
  request(store, 1, 7, { review: undefined, askedReview: { kind: "request", pr: pr(7) } });
  assert.equal(takeReview(store), null);
  assert.deepEqual(runs(home), []);
  const run = takeReview(store, Date.now(), { heads: new Map([[1, COMMIT_B]]) });
  assert.equal(run.key, reviewKey(pr(7), COMMIT_B));
});

test("at most two run at once", () => {
  const { home, store } = setup();
  for (const seq of [1, 2, 3]) request(store, seq);
  assert.equal(takeReview(store).seq, 1);
  assert.equal(takeReview(store).seq, 2);
  assert.equal(takeReview(store), null);
  assert.deepEqual(runs(home).map((r) => [r.seq, r.state]), [[1, "running"], [2, "running"], [3, "queued"]]);
});

test("a lock whose holder is alive is not taken over, however old", () => {
  const home = tmp("coffeehouse-runs-lock-");
  const lock = path.join(home, "x.lock");
  fs.writeFileSync(lock, String(process.pid));
  const old = new Date(Date.now() - 60_000);
  fs.utimesSync(lock, old, old);
  assert.throws(() => withHomeLock(home, "x.lock", () => "in"), /timed out waiting/);
  assert.equal(fs.readFileSync(lock, "utf8"), String(process.pid), "left as it was");
  // A holder that died: taken at once, whatever its age.
  fs.writeFileSync(lock, String(spawnSync(process.execPath, ["-e", ""]).pid));
  assert.equal(withHomeLock(home, "x.lock", () => fs.readFileSync(lock, "utf8")), String(process.pid), "the holder's pid is written");
  assert.equal(fs.existsSync(lock), false, "and removed after");
  // No pid in it: the age rule, as before.
  fs.writeFileSync(lock, "");
  fs.utimesSync(lock, old, old);
  assert.equal(withHomeLock(home, "x.lock", () => "in"), "in");
  // A live pid on a lock older than the ceiling: its holder was killed and
  // the pid went to another process. Taken over.
  fs.writeFileSync(lock, String(process.pid));
  const ancient = new Date(Date.now() - 11 * 60_000);
  fs.utimesSync(lock, ancient, ancient);
  assert.equal(withHomeLock(home, "x.lock", () => "in"), "in");
});

test("a lock taken over meanwhile is not removed by the one it was taken from", () => {
  const home = tmp("coffeehouse-runs-lock-");
  const lock = path.join(home, "x.lock");
  withHomeLock(home, "x.lock", () => fs.writeFileSync(lock, "1"));
  assert.equal(fs.readFileSync(lock, "utf8"), "1");
});

test("a re-ask for a commit whose review is under way is answered by that run, not reviewed again", () => {
  for (const state of ["queued", "running", "stuck", "needs-trust", "drafted", "held", "posted"]) {
    const { home, store } = setup();
    request(store, 1, 7);
    const run = takeReview(store);
    updateRun(home, run.key, { state, runner: process.pid });
    request(store, 2, 7);
    takeReview(store);
    assert.equal(memberWakeFired(home, wakeClaimRoom(store), 2), true, `${state}: no wake left for #2`);
    assert.deepEqual(reviewAsksWaiting(store), [], state);
    assert.deepEqual(runFor(home, run.key).alsoAnswers, [{ room: "r1", rid: null, seq: 2 }], state);
    assert.equal(runs(home).length, 1, `${state}: one run`);
  }
  // A failed run's requests are the sessions'.
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  failRun(home, run.key, "x");
  request(store, 2, 7);
  takeReview(store);
  assert.equal(memberWakeFired(home, wakeClaimRoom(store), 2), false);
});

test("a failed run gives back every request it answered, once, and never a claim taken since", () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  request(store, 2, 7);
  takeReview(store);
  failRun(home, run.key, "x");
  assert.equal(runFor(home, run.key).handedBack, true);
  assert.equal(memberWakeFired(home, wakeClaimRoom(store), 1), false);
  assert.equal(memberWakeFired(home, wakeClaimRoom(store), 2), false);
  // A session takes #1 now; the other ways a run is given back don't undo it.
  claimMemberWake(home, wakeClaimRoom(store), 1);
  failRun(home, run.key, "again");
  takeReview(store);
  assert.equal(memberWakeFired(home, wakeClaimRoom(store), 1), true);
});

test("a run marked failed but not given back is given back by the next look, once", () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  updateRun(home, run.key, { state: "failed", why: "x" });
  assert.equal(runsToStart(store), true);
  takeReview(store);
  assert.equal(memberWakeFired(home, wakeClaimRoom(store), 1), false);
  assert.equal(runFor(home, run.key).handedBack, true);
  claimMemberWake(home, wakeClaimRoom(store), 1);
  takeReview(store);
  assert.equal(memberWakeFired(home, wakeClaimRoom(store), 1), true, "a fresh claim is kept");
});

test("every orphaned run is given to a runner, once", () => {
  const { home, store } = setup();
  for (const seq of [1, 2]) request(store, seq, seq);
  const a = takeReview(store);
  const b = takeReview(store);
  for (const r of [a, b]) updateRun(home, r.key, { runner: dead(), launched: true, takenAt: Date.now() - 5 * 60_000 });
  const { start, orphans } = takeReviews(store);
  assert.equal(start, null);
  assert.deepEqual(orphans.map((r) => r.key).sort(), [a.key, b.key].sort());
  assert.deepEqual(takeReviews(store).orphans, [], "not again while their new runners start");
  updateRun(home, a.key, { runner: process.pid });
  assert.deepEqual(takeReviews(store, Date.now() + 2 * 60_000).orphans.map((r) => r.key), [b.key]);
});

test("a run put off for another home's review waits its time", () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  updateRun(home, run.key, { state: "queued", runner: null, notBefore: Date.now() + 60_000 });
  assert.equal(runsToStart(store), false);
  assert.equal(takeReview(store), null);
  assert.equal(takeReview(store, Date.now() + 61_000)?.key, run.key);
});

test("finished and day-old sessions are cleaned up, and nothing else", () => {
  const { home, store } = setup();
  const now = Date.now();
  for (const seq of [1, 2, 3, 4, 5]) request(store, seq, seq);
  takeReview(store, now);
  takeReview(store, now);
  updateRun(home, reviewKey(pr(1), COMMIT), { state: "posted", stateAt: now });
  updateRun(home, reviewKey(pr(2), COMMIT), { runner: process.pid });
  takeReview(store, now);
  // #3 has been stuck a day; #4 only an hour; #5 is posted but its session
  // by that name is another home's.
  updateRun(home, reviewKey(pr(3), COMMIT), { state: "stuck", runner: process.pid, stateAt: now - 25 * 60 * 60_000 });
  updateRun(home, reviewKey(pr(4), COMMIT), { state: "stuck", runner: process.pid, startedAt: now, stateAt: now - 60 * 60_000 });
  updateRun(home, reviewKey(pr(5), COMMIT), { state: "posted", stateAt: now });
  const all = runs(home);
  const tmux = fakeTmux();
  for (const n of [1, 2, 3, 4]) tmux.add(sessionName(pr(n)), all.find((r) => r.key === reviewKey(pr(n), COMMIT)).sessionId);
  tmux.add(sessionName(pr(5)), "another-home's-id");
  tmux.add("work", "x");
  tmux.add("coffeehouse-review-other-9", "y");
  cleanUpRuns(home, { now, tmux: tmux.runner });
  assert.deepEqual(tmux.killed().sort(), [sessionName(pr(1)), sessionName(pr(3))].sort());
  for (const t of tmux.kills()) assert.match(t, /^\$\d+$/, "by tmux's id for it");
  assert.equal(tmux.sessions.has(sessionName(pr(5))), true);
});

test("run records older than 30 days are dropped, live ones kept", () => {
  const { home, store } = setup();
  request(store, 1, 7);
  request(store, 2, 8);
  const old = Date.now() - 31 * 24 * 60 * 60_000;
  const a = takeReview(store);
  const b = takeReview(store);
  updateRun(home, a.key, { state: "posted", stateAt: old });
  store.appendMessage({ seq: 10, ts: Date.now(), from: "Sam", kind: "answer", reply_to: 1, body: "Posted." });
  updateRun(home, b.key, { runner: process.pid, startedAt: old, takenAt: old });
  takeReview(store);
  assert.deepEqual(runs(home).map((r) => r.key), [b.key]);
});

test("a request asked in words gets its head commit first", async () => {
  const { home, store } = setup();
  request(store, 1, 7, { review: undefined, askedReview: { kind: "request", pr: pr(7) } });
  assert.deepEqual(needsHead(store).map((m) => m.seq), [1]);
  const heads = await headsFor(store, fakeGh({ head: COMMIT_B }).runner);
  assert.deepEqual([...heads], [[1, COMMIT_B]]);
  const run = takeReview(store, Date.now(), { heads });
  assert.equal(run.key, reviewKey(pr(7), COMMIT_B));
  assert.deepEqual(needsHead(store), [], "asked once");
  assert.ok(runFor(home, run.key));
});

test("runsToStart says when a session should call takeReview", () => {
  const { home, store } = setup();
  assert.equal(runsToStart(store), false);
  request(store, 1, 7);
  assert.equal(runsToStart(store), true, "a request to queue");
  const run = takeReview(store);
  updateRun(home, run.key, { runner: process.pid });
  assert.equal(runsToStart(store), false, "running, with its runner");
  updateRun(home, run.key, { runner: dead(), takenAt: Date.now() - 5 * 60_000 });
  assert.equal(runsToStart(store), true, "an orphan");
});

test("runsByRequest finds the run each request of this room is answered by", () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  assert.equal(runsByRequest(store).get(1)?.key, run.key);
  updateRun(home, run.key, { state: "posted", alsoAnswers: [{ room: "r1", rid: null, seq: 4 }, { room: "r1", rid: "x".repeat(22), seq: 5 }] });
  assert.deepEqual([...runsByRequest(store).keys()].sort(), [1, 4]);
  updateRun(home, run.key, { state: "failed" });
  assert.equal(runsByRequest(store).size, 0, "given back");
});

test("a request a session already woke for is left to it", () => {
  const { home, store } = setup();
  request(store, 1, 7);
  claimMemberWake(home, wakeClaimRoom(store), 1);
  assert.equal(runsToStart(store), false);
  assert.equal(takeReview(store), null);
  assert.deepEqual(runs(home), []);
});
