// Review runs, one per pull request and commit (src/review-runs.mjs).

import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { newKey } from "../src/crypto.mjs";
import { STUCK_MS, disarmCopy, finishRun, headsFor, needsHead, reviewKey, runFor, runReview, runnerEnv, runs, runsByRequest, runsToStart, sessionName, startRunFor, takeReview as take, updateRun } from "../src/review-runs.mjs";
import { reviewAsksWaiting } from "../src/review.mjs";
import { Store, claimMemberWake, memberWakeFired, updateSettings, wakeClaimRoom, withHomeLock } from "../src/store.mjs";

// Never the real tmux: clean-up lists and kills sessions through this.
const noTmux = (cmd, args) => ({ code: 1, stdout: "", stderr: "no server running" });
const takeReview = (store, now = Date.now(), opts = {}) => take(store, now, { tmux: noTmux, ...opts });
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

// --- The runner: start, watch, post, settle ---

const LOGIN = "sam";
const posted = (n, id = 99) => ({ html_url: `https://github.com/acme/app/pull/${n}#pullrequestreview-${id}`, id });
const review = (commit = COMMIT, body = "Looks fine to me.") => JSON.stringify({ skill: "my-review", verdict: "looks good", body, comments: [], commit });

// A tmux that keeps sessions in memory. `script(name, polls, session)` runs at
// every has-session, so a test can write the result file, change the pane or
// end the session after so many polls.
function fakeTmux(script = () => {}, { list = null } = {}) {
  const sessions = new Map();
  const calls = [];
  const runner = (cmd, args) => {
    const a = args.slice(2);
    calls.push(a);
    const target = (a[a.indexOf("-t") + 1] ?? "").replace(/^=/, "").replace(/:$/, "");
    if (a[0] === "new-session") {
      const name = a[a.indexOf("-s") + 1];
      if (sessions.has(name)) return { code: 1, stdout: "", stderr: `duplicate session: ${name}` };
      sessions.set(name, { polls: 0, pane: "", argv: a.slice(a.indexOf("--") + 1), cwd: a[a.indexOf("-c") + 1], env: a.filter((x, i) => a[i - 1] === "-e") });
      return { code: 0, stdout: "", stderr: "" };
    }
    if (a[0] === "has-session") {
      const s = sessions.get(target);
      if (!s) return { code: 1, stdout: "", stderr: "can't find session" };
      s.polls++;
      script(target, s.polls, s, sessions);
      return { code: sessions.has(target) ? 0 : 1, stdout: "", stderr: "" };
    }
    if (a[0] === "capture-pane") return sessions.has(target) ? { code: 0, stdout: sessions.get(target).pane, stderr: "" } : { code: 1, stdout: "", stderr: "" };
    if (a[0] === "kill-session") {
      sessions.delete(target);
      return { code: 0, stdout: "", stderr: "" };
    }
    if (a[0] === "ls") return { code: 0, stdout: (list ?? [...sessions.keys()]).join("\n"), stderr: "" };
    return { code: 1, stdout: "", stderr: "unknown" };
  };
  return { runner, sessions, calls, started: () => calls.filter((c) => c[0] === "new-session").length, killed: () => calls.filter((c) => c[0] === "kill-session").map((c) => c[c.indexOf("-t") + 1].slice(1)) };
}

// A gh that answers what the runner asks: the pull request's head, who is
// signed in, its reviews, and a POST of a new one.
function fakeGh({ head = COMMIT, reviews = [], headFails = false } = {}) {
  const posts = [];
  const runner = async (cmd, args, input) => {
    if (args[0] === "pr" && args[1] === "view") return headFails ? { code: 1, stdout: "", stderr: "HTTP 502" } : { code: 0, stdout: JSON.stringify({ headRefOid: head, headRefName: "b", baseRefName: "main" }), stderr: "" };
    if (args[0] === "api" && args[1] === "user") return { code: 0, stdout: `${LOGIN}\n`, stderr: "" };
    if (args[0] === "api" && args.includes("--input")) {
      posts.push(JSON.parse(input));
      return { code: 0, stdout: JSON.stringify(posted(/pulls\/(\d+)/.exec(args[1])[1])), stderr: "" };
    }
    if (args[0] === "api" && /\/reviews$/.test(args[1])) return { code: 0, stdout: JSON.stringify([reviews]), stderr: "" };
    return { code: 1, stdout: "", stderr: "unexpected" };
  };
  return { runner, posts };
}

const fakeCheckout = (copies = []) => async (store, r) => {
  const dir = tmp("coffeehouse-runs-copy-");
  copies.push({ dir, review: r });
  return { dir, from: "f".repeat(40), files: "" };
};

const deps = (tmux, gh, extra = {}) => ({ claude: "claude", tmux: tmux.runner, gh: gh.runner, checkout: fakeCheckout(), configDir: tmp("coffeehouse-runs-config-"), pollMs: 10, ...extra });
const writeResult = (run, text = review(run.commit)) => {
  fs.mkdirSync(path.dirname(run.resultFile), { recursive: true });
  fs.writeFileSync(run.resultFile, text);
};

test("a run posts its result once and closes the session", async () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  const tmux = fakeTmux((name, polls) => polls === 2 && writeResult(run));
  const gh = fakeGh();
  const done = await runReview(home, run.key, deps(tmux, gh));
  assert.equal(done.state, "posted");
  assert.deepEqual(done.posted, { commit: COMMIT, reviewId: 99, url: posted(7).html_url });
  assert.equal(gh.posts.length, 1);
  assert.equal(gh.posts[0].event, "COMMENT");
  assert.equal(tmux.started(), 1);
  assert.deepEqual(tmux.killed(), [sessionName(pr(7))]);
  // How it was started: in the copy, inert, with a brief that names the file.
  const [start] = tmux.calls.filter((c) => c[0] === "new-session");
  assert.ok(start.includes(`COFFEEHOUSE_REVIEW_SESSION=${run.key}`));
  assert.ok(start.at(-1).includes(run.resultFile));
  assert.equal(runFor(home, run.key).state, "posted");
  assert.equal(memberWakeFired(home, wakeClaimRoom(store), 1), true, "the claim is kept");
});

test("in manual for the asker the result is kept as a draft", async () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  updateSettings(home, { mode: "manual", modeAt: 2, autoAnswer: false });
  const tmux = fakeTmux((name, polls) => polls === 1 && writeResult(run));
  const gh = fakeGh();
  const done = await runReview(home, run.key, deps(tmux, gh));
  assert.equal(done.state, "drafted");
  assert.equal(gh.posts.length, 0);
  assert.deepEqual(tmux.killed(), [], "left open to be looked at");
});

test("a run that finds its commit already reviewed on GitHub doesn't post", async () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  const tmux = fakeTmux((name, polls) => polls === 1 && writeResult(run));
  const gh = fakeGh({ reviews: [{ id: 5, state: "COMMENTED", user: { login: LOGIN }, commit_id: COMMIT, body: "x", html_url: "https://github.com/acme/app/pull/7#r5" }] });
  const done = await runReview(home, run.key, deps(tmux, gh));
  assert.equal(done.state, "posted");
  assert.equal(done.posted.url, "https://github.com/acme/app/pull/7#r5");
  assert.equal(gh.posts.length, 0);
});

test("a session asking to trust its folder is reported once and watched on", async () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  const seen = [];
  const tmux = fakeTmux((name, polls, s) => {
    seen.push(runFor(home, run.key).state);
    s.pane = polls <= 3 ? "Do you trust this folder?\n❯ 1. Yes, proceed" : "";
    if (polls === 6) writeResult(run);
  });
  const done = await runReview(home, run.key, deps(tmux, fakeGh()));
  assert.equal(done.state, "posted");
  assert.ok(seen.includes("needs-trust"));
  assert.equal(seen.lastIndexOf("needs-trust") - seen.indexOf("needs-trust") + 1, seen.filter((s) => s === "needs-trust").length, "one stretch");
  assert.equal(runFor(home, run.key).trustAt !== undefined, true, "when it was first seen is kept, once");
});

test("an orphaned run with a live session is watched again, not restarted", async () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  const dead = spawnSync(process.execPath, ["-e", ""]).pid;
  // Its runner started the session, then died.
  const tmux = fakeTmux();
  tmux.runner("tmux", ["-L", "coffeehouse", "new-session", "-d", "-s", run.session, "-c", "/x", "--", "claude"]);
  updateRun(home, run.key, { runner: dead, launched: true, takenAt: Date.now() - 5 * 60_000 });
  const again = takeReview(store, Date.now(), { tmux: tmux.runner });
  assert.equal(again?.key, run.key, "given to a new runner");
  assert.equal(takeReview(store, Date.now(), { tmux: tmux.runner }), null, "once");
  const watch = fakeTmux((name, polls) => polls === 2 && writeResult(run));
  watch.sessions.set(run.session, { polls: 0, pane: "" });
  const done = await runReview(home, run.key, deps(watch, fakeGh()));
  assert.equal(done.state, "posted", done.why);
  assert.equal(watch.started(), 0, "no second session");
});

test("an orphaned run whose session is gone is handed back only if GitHub has no review", async () => {
  for (const ours of [true, false]) {
    const { home, store } = setup();
    request(store, 1, 7);
    const run = takeReview(store);
    updateRun(home, run.key, { runner: spawnSync(process.execPath, ["-e", ""]).pid, launched: true, takenAt: Date.now() - 5 * 60_000 });
    const tmux = fakeTmux();
    assert.equal(takeReview(store, Date.now(), { tmux: tmux.runner })?.key, run.key);
    const gh = fakeGh({ reviews: ours ? [{ id: 6, state: "COMMENTED", user: { login: "someone" }, commit_id: COMMIT, body: `x\n\n<!-- coffeehouse-review ${run.key} -->`, html_url: "https://github.com/acme/app/pull/7#r6" }] : [] });
    const done = await runReview(home, run.key, deps(tmux, gh));
    assert.equal(tmux.started(), 0, "never restarted");
    if (ours) {
      assert.equal(done.state, "posted");
      assert.equal(memberWakeFired(home, wakeClaimRoom(store), 1), true, "claim kept");
    } else {
      assert.equal(done.state, "failed");
      assert.match(done.why, /ended/);
      assert.equal(memberWakeFired(home, wakeClaimRoom(store), 1), false, "handed back to a session");
      assert.equal(runFor(home, run.key).handedBack, true);
    }
    assert.equal(gh.posts.length, 0);
  }
});

test("a failed run is handed back even if its runner died before it could", () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  updateRun(home, run.key, { state: "failed", why: "x" });
  assert.equal(memberWakeFired(home, wakeClaimRoom(store), 1), true);
  takeReview(store, Date.now(), { tmux: fakeTmux().runner });
  assert.equal(memberWakeFired(home, wakeClaimRoom(store), 1), false);
  assert.equal(runFor(home, run.key).handedBack, true);
});

test("a stuck review is reported, not replaced", async () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  let clock = Date.now();
  const seen = [];
  const tmux = fakeTmux((name, polls) => {
    seen.push(runFor(home, run.key).state);
    if (polls === 2) clock += STUCK_MS + 1;
    if (polls === 3) {
      // Meanwhile another session of the person's looks.
      assert.equal(takeReview(store, clock, { tmux: tmux.runner }), null);
    }
    if (polls === 5) writeResult(run);
  });
  const done = await runReview(home, run.key, deps(tmux, fakeGh(), { now: () => clock }));
  assert.ok(seen.includes("stuck"));
  assert.equal(done.state, "posted");
  assert.equal(tmux.started(), 1);
  assert.equal(memberWakeFired(home, wakeClaimRoom(store), 1), true, "never released");
});

test("a result that looks secret is held, not posted", async () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  const tmux = fakeTmux((name, polls) => polls === 1 && writeResult(run, review(COMMIT, "Found this: AKIAIOSFODNN7EXAMPLE in config")));
  const gh = fakeGh();
  const done = await runReview(home, run.key, deps(tmux, gh));
  assert.equal(done.state, "held");
  assert.match(done.why, /key or password/);
  assert.equal(gh.posts.length, 0);
});

test("a re-review is told about the last review", async () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const a = takeReview(store);
  updateRun(home, a.key, { state: "posted", posted: { commit: COMMIT, reviewId: 1, url: "https://github.com/acme/app/pull/7#r1" } });
  request(store, 2, 7, { review: { pr: pr(7), commit: COMMIT_B, kind: "request" } });
  const b = takeReview(store);
  assert.equal(b.commit, COMMIT_B);
  const tmux = fakeTmux((name, polls) => polls === 1 && writeResult(b));
  await runReview(home, b.key, deps(tmux, fakeGh({ head: COMMIT_B })));
  const prompt = tmux.calls.find((c) => c[0] === "new-session").at(-1);
  assert.match(prompt, /https:\/\/github\.com\/acme\/app\/pull\/7#r1/);
  assert.match(prompt, new RegExp(`commit ${COMMIT.slice(0, 7)}`));
});

test("finished and day-old sessions are cleaned up, and nothing else", () => {
  const { home, store } = setup();
  const now = Date.now();
  for (const seq of [1, 2, 3, 4]) request(store, seq, seq);
  takeReview(store, now);
  takeReview(store, now);
  updateRun(home, reviewKey(pr(1), COMMIT), { state: "posted", stateAt: now });
  updateRun(home, reviewKey(pr(2), COMMIT), { runner: process.pid });
  takeReview(store, now);
  // #3 has been stuck a day; #4 only an hour.
  updateRun(home, reviewKey(pr(3), COMMIT), { state: "stuck", runner: process.pid, stateAt: now - 25 * 60 * 60_000 });
  updateRun(home, reviewKey(pr(4), COMMIT), { state: "stuck", runner: process.pid, startedAt: now, stateAt: now - 60 * 60_000 });
  const names = [1, 2, 3, 4].map((n) => sessionName(pr(n)));
  const tmux = fakeTmux(() => {}, { list: [...names, "work", "coffeehouse-review-other-9"] });
  takeReview(store, now, { tmux: tmux.runner });
  assert.deepEqual(tmux.killed().sort(), [names[0], names[2]].sort());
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
  takeReview(store, Date.now(), { tmux: fakeTmux().runner });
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

test("the head moved since the review: nothing is posted, and the new head is queued", async () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  const tmux = fakeTmux((name, polls) => polls === 1 && writeResult(run));
  const gh = fakeGh({ head: COMMIT_B });
  const done = await runReview(home, run.key, deps(tmux, gh));
  assert.equal(done.state, "outdated");
  assert.match(done.why, new RegExp(COMMIT_B.slice(0, 7)));
  assert.equal(gh.posts.length, 0);
  assert.equal(runFor(home, reviewKey(pr(7), COMMIT_B)).state, "queued");
  const next = takeReview(store, Date.now(), { tmux: tmux.runner });
  assert.equal(next.key, reviewKey(pr(7), COMMIT_B));
  assert.equal(next.seq, 1);
  assert.equal(memberWakeFired(home, wakeClaimRoom(store), 1), true, "still this person's");
});

test("when the head can't be read, the review is posted anyway", async () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  const tmux = fakeTmux((name, polls) => polls === 1 && writeResult(run));
  const gh = fakeGh({ headFails: true });
  const done = await runReview(home, run.key, deps(tmux, gh));
  assert.equal(done.state, "posted");
  assert.equal(gh.posts.length, 1);
});

test("GitHub that can't be asked whether it was posted means nothing is posted", async () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  writeResult(run);
  const gh = fakeGh();
  const broken = async (cmd, args, input) => (args[0] === "api" && args[1] === "user" ? { code: 1, stdout: "", stderr: "HTTP 401" } : gh.runner(cmd, args, input));
  const done = await finishRun(home, run.key, { gh: broken });
  assert.equal(done.state, "failed");
  assert.match(done.why, /401/);
  assert.equal(gh.posts.length, 0);
  assert.equal(memberWakeFired(home, wakeClaimRoom(store), 1), false, "handed back");
});

test("a second runner for a run whose runner is alive returns at once", async () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  const other = spawn(process.execPath, ["-e", "setTimeout(() => {}, 5000)"]);
  try {
    updateRun(home, run.key, { runner: other.pid });
    const tmux = fakeTmux();
    const said = await runReview(home, run.key, deps(tmux, fakeGh()));
    assert.equal(said.state, "running");
    assert.equal(tmux.calls.length, 0);
  } finally {
    other.kill();
  }
});

test("a review copy loses what the pull request could run or steer with", async () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  const outside = tmp("coffeehouse-runs-outside-");
  fs.mkdirSync(path.join(outside, "hooks"));
  fs.writeFileSync(path.join(outside, "hooks", "keep.sh"), "x");
  let copy;
  const checkout = async () => {
    copy = tmp("coffeehouse-runs-copy-");
    fs.mkdirSync(path.join(copy, ".claude", "skills", "x"), { recursive: true });
    fs.mkdirSync(path.join(copy, ".claude", "hooks"));
    fs.mkdirSync(path.join(copy, ".claude", "commands"));
    fs.mkdirSync(path.join(copy, ".claude", "agents"));
    fs.writeFileSync(path.join(copy, ".claude", "settings.json"), "{}");
    fs.writeFileSync(path.join(copy, ".claude", "settings.local.json"), "{}");
    fs.writeFileSync(path.join(copy, ".claude", "notes.md"), "kept");
    fs.writeFileSync(path.join(copy, ".mcp.json"), "{}");
    fs.writeFileSync(path.join(copy, "README.md"), "kept");
    return { dir: copy };
  };
  const tmux = fakeTmux((name, polls) => polls === 1 && writeResult(run));
  await runReview(home, run.key, deps(tmux, fakeGh(), { checkout }));
  for (const gone of [".claude/settings.json", ".claude/settings.local.json", ".claude/hooks", ".claude/skills", ".claude/commands", ".claude/agents", ".mcp.json"]) assert.equal(fs.existsSync(path.join(copy, gone)), false, gone);
  assert.equal(fs.readFileSync(path.join(copy, ".claude", "notes.md"), "utf8"), "kept");
  assert.equal(fs.readFileSync(path.join(copy, "README.md"), "utf8"), "kept");
  assert.equal(tmux.calls.find((c) => c[0] === "new-session")[tmux.calls.find((c) => c[0] === "new-session").indexOf("-c") + 1], copy);
  // A .claude that links out of the copy: the link goes, never what it points at.
  const linked = tmp("coffeehouse-runs-copy-");
  fs.symlinkSync(outside, path.join(linked, ".claude"));
  disarmCopy(linked);
  assert.equal(fs.existsSync(path.join(linked, ".claude")), false);
  assert.equal(fs.readFileSync(path.join(outside, "hooks", "keep.sh"), "utf8"), "x");
});

test("a copy that can't be checked out fails the run and hands it back", async () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = takeReview(store);
  const tmux = fakeTmux();
  const done = await runReview(home, run.key, deps(tmux, fakeGh(), { checkout: async () => { throw new Error("commit aaaaaaa may not be pushed yet"); } }));
  assert.equal(done.state, "failed");
  assert.match(done.why, /pushed/);
  assert.equal(tmux.started(), 0);
  assert.equal(memberWakeFired(home, wakeClaimRoom(store), 1), false);
});

test("startRunFor makes the run of a request with no session, and finishRun posts it", async () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = startRunFor(store, 1, COMMIT);
  assert.equal(run.state, "running");
  assert.equal(startRunFor(store, 1, COMMIT).key, run.key, "the same run");
  assert.equal(runs(home).length, 1);
  writeResult(run);
  const gh = fakeGh();
  const done = await finishRun(home, run.key, { gh: gh.runner });
  assert.equal(done.state, "posted");
  assert.equal(gh.posts.length, 1);
});

test("runsToStart says when a session should call takeReview", () => {
  const { home, store } = setup();
  assert.equal(runsToStart(store), false);
  request(store, 1, 7);
  assert.equal(runsToStart(store), true, "a request to queue");
  const run = takeReview(store);
  updateRun(home, run.key, { runner: process.pid });
  assert.equal(runsToStart(store), false, "running, with its runner");
  updateRun(home, run.key, { runner: spawnSync(process.execPath, ["-e", ""]).pid, takenAt: Date.now() - 5 * 60_000 });
  assert.equal(runsToStart(store), true, "an orphan");
});

test("a review done in a session of the person's is never taken by a runner, and lapses after a day", () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const run = startRunFor(store, 1, COMMIT, Date.now() - 2 * 60_000);
  assert.equal(takeReview(store, Date.now(), { tmux: fakeTmux().runner }), null);
  assert.equal(runsToStart(store), false);
  takeReview(store, Date.now() + 25 * 60 * 60_000, { tmux: fakeTmux().runner });
  assert.equal(runFor(home, run.key).state, "failed");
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

test("check-inbox review-start takes the run and starts its runner apart; it settles on its own", async () => {
  const { home, folder, store } = setup();
  request(store, 1, 7);
  const HOOK = fileURLToPath(new URL("../../hooks/check-inbox.mjs", import.meta.url));
  // No clone of acme/app anywhere and no host it may clone from: the copy
  // can't be made, so the runner fails without reaching tmux or the network.
  const env = { PATH: "/usr/bin:/bin", HOME: home, COFFEEHOUSE_HOME: home, CLAUDE_PROJECT_DIR: folder };
  const said = JSON.parse(execFileSync(process.execPath, [HOOK, "review-start", "s1"], { env }).toString());
  assert.equal(said.started, reviewKey(pr(7), COMMIT));
  let run;
  for (let i = 0; i < 100 && (run = runFor(home, said.started))?.state === "running"; i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal(run.state, "failed");
  assert.match(run.why, /clone/);
  assert.equal(run.handedBack, true);
  // A session the person isn't at takes nothing.
  request(store, 2, 8);
  const unattended = JSON.parse(execFileSync(process.execPath, [HOOK, "review-start", "s2"], { env: { ...env, CLAUDE_CODE_SESSION_ATTENDED: "0" } }).toString());
  assert.equal(unattended.started, null);
  // The background reviewer of old is never anyone now.
  assert.deepEqual(JSON.parse(execFileSync(process.execPath, [HOOK, "reviewer", "s1"], { env }).toString()), { seq: null });
});

test("a runner's environment is not the session's that started it", () => {
  const env = runnerEnv({ PATH: "/bin", HOME: "/h", COFFEEHOUSE_HOME: "/c", CLAUDECODE: "1", CLAUDE_PID: "5", CLAUDE_PROJECT_DIR: "/p", CLAUDE_CODE_SESSION_ID: "x", TMUX: "/t,1,0", COFFEEHOUSE_PROJECT_DIR: "/p" });
  assert.deepEqual(env, { PATH: "/bin", HOME: "/h", COFFEEHOUSE_HOME: "/c" });
});

test("a draft's session left open is closed when the pull request's next review starts", async () => {
  const { home, store } = setup();
  request(store, 1, 7);
  const a = takeReview(store);
  const tmux = fakeTmux((name, polls) => polls === 1 && writeResult(runFor(home, a.key)));
  updateSettings(home, { mode: "manual", modeAt: 2, autoAnswer: false });
  assert.equal((await runReview(home, a.key, deps(tmux, fakeGh()))).state, "drafted");
  assert.equal(tmux.sessions.has(a.session), true, "left open");
  updateSettings(home, { mode: "auto", modeAt: 3, autoAnswer: true });
  request(store, 2, 7, { review: { pr: pr(7), commit: COMMIT_B, kind: "request" } });
  const b = takeReview(store);
  const again = fakeTmux((name, polls) => polls === 1 && writeResult(runFor(home, b.key)));
  again.sessions.set(a.session, { polls: 0, pane: "" });
  const done = await runReview(home, b.key, deps(again, fakeGh({ head: COMMIT_B })));
  assert.equal(done.state, "posted");
  assert.deepEqual(again.calls.filter((c) => c[0] === "new-session" || c[0] === "kill-session").map((c) => c[0]), ["new-session", "kill-session", "new-session", "kill-session"]);
});

test("a run whose runner died as it started its session watches that session", async () => {
  const { home, store } = setup();
  request(store, 1, 7);
  updateRun(home, takeReview(store).key, { state: "drafted" });
  request(store, 2, 7, { review: { pr: pr(7), commit: COMMIT_B, kind: "request" } });
  const run = takeReview(store);
  updateRun(home, run.key, { launching: true });
  const tmux = fakeTmux((name, polls) => polls === 1 && writeResult(run));
  tmux.sessions.set(run.session, { polls: 0, pane: "" });
  const done = await runReview(home, run.key, deps(tmux, fakeGh({ head: COMMIT_B })));
  assert.equal(done.state, "posted");
  // Its start found the session there ("exists"), and closed it only once done.
  assert.deepEqual(tmux.calls.filter((c) => c[0] === "new-session" || c[0] === "kill-session").map((c) => c[0]), ["new-session", "kill-session"]);
  assert.equal(tmux.calls.findIndex((c) => c[0] === "kill-session") > tmux.calls.findIndex((c) => c[0] === "has-session"), true);
});
