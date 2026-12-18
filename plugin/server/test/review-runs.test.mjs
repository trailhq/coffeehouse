// Review runs, one per pull request and commit (src/review-runs.mjs).

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { newKey } from "../src/crypto.mjs";
import { reviewKey, runFor, runs, sessionName, takeReview, updateRun } from "../src/review-runs.mjs";
import { reviewAsksWaiting } from "../src/review.mjs";
import { Store, claimMemberWake, memberWakeFired, updateSettings, wakeClaimRoom, withHomeLock } from "../src/store.mjs";

const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
const COMMIT = "a".repeat(40);
const COMMIT_B = "b".repeat(40);
const pr = (n) => `https://github.com/acme/app/pull/${n}`;

function setup({ mode = "auto", home = tmp("coffeehouse-runs-home-") } = {}) {
  const folder = tmp("coffeehouse-runs-proj-");
  const store = new Store(home, folder);
  store.saveRoom({ relayUrl: "http://127.0.0.1:9", room: "r1", token: "t", key: newKey(), name: "Sam", member: "m".repeat(43) });
  updateSettings(home, { mode, modeAt: 1, autoAnswer: mode === "auto" });
  return { home, folder, store };
}
const request = (store, seq, n = seq, extra = {}) =>
  store.appendMessage({ seq, ts: Date.now() - 60_000 + seq, from: "Anay", kind: "ask", body: `Please review ${n}`, to: ["Sam"], review: { pr: pr(n), commit: COMMIT, kind: "request" }, ...extra });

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
