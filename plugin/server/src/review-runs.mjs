// Reviews done in a session of their own, one per pull request and commit.
// Claude Code only.
//
// A run is the review of one commit of one pull request, kept in the home
// folder under the key `<host>/<owner>/<repo>#<n>@<commit>`, so it is the same
// whichever of the person's sessions, folders or rooms saw the request, and
// however many requests asked for it. The key is written, under the home
// lock, before any session starts: it is the one thing that decides whether a
// review starts, and a commit that was already reviewed is answered from it
// rather than reviewed again.
//
// Only where the person has chosen that whoever asked is answered without them
// (principle 3): the review goes out with nobody there to say yes.
//
// Only Node built-ins, as the hooks import it.

import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { answersAsker } from "./people.mjs";
import { REVIEW_OPEN_MS, prRef, reviewAsksOpen, reviewAsksWaiting, reviewsRoot } from "./review.mjs";
import { checkoutReview } from "./review-copy.mjs";
import { headOfPr, postResult, postedAlready, readResult } from "./review-post.mjs";
import { reviewArgv, reviewPrompt, userOnlyReviewSkill } from "./review-prompt.mjs";
import { REVIEW_SESSION_ENV } from "./review-session.mjs";
import { Store, claimMemberWake, isAlive, releaseMemberWake, settings, wakeClaimRoom, withHomeLock } from "./store.mjs";
import { TRUST_QUESTION, killSession, listSessions, paneText, sessionAlive, startSession } from "./tmux.mjs";

const FILE = "review-runs.json";
const LOCK = "review-runs.lock";
const MAX = 200;
// Reviews of different pull requests that may run side by side.
export const MAX_RUNNING = 2;

// `outdated`: the pull request moved on before the review was posted, so it
// wasn't, and the new head was queued instead.
export const RUN_STATES = ["queued", "running", "drafted", "held", "posted", "failed", "outdated", "stuck", "needs-trust"];
// A run whose session is (as far as is known) still there: it counts against
// MAX_RUNNING and holds its pull request's turn.
const LIVE = new Set(["running", "stuck", "needs-trust"]);
// Done with: its session, if still there, is closed at the next clean-up.
const FINISHED = new Set(["posted", "held", "failed", "outdated"]);
// Waiting for the person to look: its session is left open a day.
const LOOK = new Set(["stuck", "needs-trust", "drafted"]);

// A review with no result after this long is reported to the person, and
// left running: "running" means its session is there, never a clock.
export const STUCK_MS = 45 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const KEEP_MS = 30 * DAY_MS;
// How long a run given to a runner has to write the runner's pid down before
// it counts as orphaned.
const START_MS = 60 * 1000;
const PREFIX = "coffeehouse-review-";

export const reviewKey = (pr, commit) => `${prRef(pr)}@${commit}`;

// The tmux session a pull request's review runs in: one name per pull request,
// so starting it is the one step that finds a review of it already running.
// The repo is in it: #12 of two repos are two sessions.
export const sessionName = (pr) => `${PREFIX}${prRef(pr).replace(/^[^/]*\//, "")}`.replace(/[^A-Za-z0-9_-]/g, "-");

function readAll(home) {
  try {
    const all = JSON.parse(fs.readFileSync(path.join(home, FILE), "utf8"));
    return Array.isArray(all) ? all : [];
  } catch {
    return [];
  }
}

// Changes the list under its lock: `fn` gets it and returns what to answer.
function change(home, fn) {
  return withHomeLock(home, LOCK, () => {
    const all = readAll(home);
    const said = fn(all);
    const file = path.join(home, FILE);
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(all.slice(-MAX), null, 2), { mode: 0o600 });
    fs.renameSync(tmp, file);
    return said;
  });
}

export const runs = (home) => readAll(home);
export const runFor = (home, key) => readAll(home).find((r) => r.key === key) ?? null;

// Changes the run for `key` and returns it as it now is, or null if there is none.
export function updateRun(home, key, patch) {
  return change(home, (all) => {
    const run = all.find((r) => r.key === key);
    return run ? { ...Object.assign(run, patch) } : null;
  });
}

// The request a run answers, told apart by coffeehouse, room and number:
// inner #N isn't main #N, nor another coffeehouse's #N.
const isRequest = (r, room, rid, seq) => r.seq === seq && (r.rid ?? null) === (rid ?? null) && r.room === room;
const answersRequest = (r, room, rid, seq) => isRequest(r, room, rid, seq) || (r.alsoAnswers ?? []).some((a) => isRequest(a, room, rid, seq));

const resultFileFor = (store, key) => path.join(reviewsRoot(store), `${createHash("sha256").update(key).digest("hex").slice(0, 16)}.result.json`);

function newRun(store, { seq, from, ts }, pr, commit, now, state) {
  const key = reviewKey(pr, commit);
  return {
    key,
    pr,
    commit,
    room: store.room().room,
    rid: store.rid ?? null,
    seq,
    dir: store.projectDir,
    // The wake claim it holds, so it is given back by the same key.
    claim: wakeClaimRoom(store),
    asker: from,
    state,
    session: sessionName(pr),
    resultFile: resultFileFor(store, key),
    at: ts ?? now,
    stateAt: now,
  };
}

// The open requests this person answers without them that no session of
// theirs has woken for: the ones a run is for. One a session took (an
// earlier way of reviewing, or one handed back) stays that session's.
function asksHere(store, now) {
  const mine = settings(store.home);
  return reviewAsksWaiting(store, now).filter((m) => m.review?.kind === "request" && now - (m.ts ?? 0) < REVIEW_OPEN_MS && answersAsker(mine, store, m));
}

// Gives a failed run's request back to the person's sessions: one of them
// then wakes for it, as before reviews ran on their own. The claim goes
// first, so a run marked as handed back always was.
function handBack(home, run) {
  releaseMemberWake(home, run.claim ?? wakeClaimRoom(storeFor(home, run)), run.seq);
}

function storeFor(home, run) {
  const store = new Store(home, run.dir);
  return run.rid ? store.inner(run.rid) : store;
}

// The review sessions (of `names`, the ones tmux lists) that are done with:
// their run posted, held, failed or outdated, or waiting a day for the
// person to look. Only names with Coffeehouse's prefix, and only those this
// home has a run for (another home on the same computer shares the tmux
// server). Also drops records a month old, and lapses a review left
// unfinished a day in one of the person's sessions.
function cleanUp(all, now, names) {
  const kill = [];
  for (const name of names.filter((n) => n.startsWith(PREFIX))) {
    // The pull request's latest run is the one its session is for.
    const run = all.filter((r) => r.session === name && r.state !== "queued").sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0)).at(-1);
    if (!run) continue;
    const since = run.stateAt ?? run.startedAt ?? 0;
    if (FINISHED.has(run.state) || (LOOK.has(run.state) && now - since > DAY_MS)) kill.push(name);
  }
  // That session has the request, so nothing is handed back.
  for (const r of all) if (r.inSession && LIVE.has(r.state) && now - (r.stateAt ?? 0) > DAY_MS) Object.assign(r, { state: "failed", why: "the review wasn't finished within a day", stateAt: now, handedBack: true });
  for (let i = all.length - 1; i >= 0; i--) {
    const r = all[i];
    if (!LIVE.has(r.state) && r.state !== "queued" && now - (r.stateAt ?? r.at ?? 0) > KEEP_MS) all.splice(i, 1);
  }
  return kill;
}

// A live run whose runner has died (the computer slept, the process was
// killed): it is given to a new runner, which watches its session if it is
// still there and settles it if not. Never restarted while its session lives.
// A review done in one of the person's own sessions (startRunFor) has no
// runner: that session posts it.
const orphaned = (r, now) => LIVE.has(r.state) && !r.inSession && !(r.runner && isAlive(r.runner)) && now - (r.takenAt ?? r.startedAt ?? 0) > START_MS;

// Queues the review of every open request in this room that the person answers
// without them and whose commit is known (`heads`: the head commit found for a
// request asked in words, by its number), and returns the run a runner should
// take now, or null: an orphaned run first (see orphaned), else the oldest
// queued run that may start: fewer than MAX_RUNNING are running, and none for
// its pull request. A run in `stuck` or `needs-trust` still counts as running
// until clean-up closes its session a day on. Also gives back the request of
// a failed run that wasn't yet, and cleans up (see cleanUp) through `tmux`.
export function takeReview(store, now = Date.now(), { heads = new Map(), tmux } = {}) {
  const room = store.room();
  if (!room) return null;
  const asks = asksHere(store, now);
  const names = listSessions(tmux);
  const back = [];
  let kill = [];
  const taken = change(store.home, (all) => {
    kill = cleanUp(all, now, names);
    for (const r of all) if (r.state === "failed" && !r.handedBack && !r.inSession) back.push(r);
    for (const m of asks) {
      const commit = m.review.commit ?? heads.get(m.seq);
      if (typeof commit !== "string" || !commit) continue;
      const key = reviewKey(m.review.pr, commit);
      const had = all.find((r) => r.key === key);
      if (had) {
        if (had.state === "posted" && !answersRequest(had, room.room, store.rid, m.seq)) {
          // Answered from the key, so no session is woken to review it again.
          claimMemberWake(store.home, wakeClaimRoom(store), m.seq, now);
          had.alsoAnswers = [...(had.alsoAnswers ?? []), { room: room.room, rid: store.rid ?? null, seq: m.seq }];
        }
        continue;
      }
      // So no session of the person's is woken for it as well.
      claimMemberWake(store.home, wakeClaimRoom(store), m.seq, now);
      all.push(newRun(store, m, m.review.pr, commit, now, "queued"));
    }
    const orphan = all.find((r) => orphaned(r, now));
    if (orphan) return { ...Object.assign(orphan, { takenAt: now }) };
    const live = all.filter((r) => LIVE.has(r.state));
    if (live.length >= MAX_RUNNING) return null;
    const busy = new Set(live.map((r) => prRef(r.pr)));
    const next = all.filter((r) => r.state === "queued" && !busy.has(prRef(r.pr))).sort((a, b) => a.at - b.at || a.seq - b.seq)[0];
    return next ? { ...Object.assign(next, { state: "running", startedAt: now, takenAt: now, stateAt: now }) } : null;
  });
  for (const name of kill) killSession(name, tmux);
  for (const r of back) {
    handBack(store.home, r);
    updateRun(store.home, r.key, { handedBack: true });
  }
  return taken;
}

// The open requests asked in words (no commit named) that have no run yet:
// their pull request's head is looked up before takeReview queues them.
export function needsHead(store, now = Date.now()) {
  const room = store.room();
  if (!room) return [];
  const all = readAll(store.home);
  return asksHere(store, now).filter((m) => !m.review.commit && !all.some((r) => answersRequest(r, room.room, store.rid, m.seq)));
}

// The head commit of each of those, by request number, found with the
// person's gh; what it couldn't find within `withinMs` is left for later.
export async function headsFor(store, gh, { now = Date.now(), withinMs = 3000 } = {}) {
  const heads = new Map();
  const asks = needsHead(store, now);
  if (!asks.length) return heads;
  const looks = asks.map(async (m) => {
    const h = await headOfPr(m.review.pr, gh);
    if (typeof h.commit === "string" && h.commit) heads.set(m.seq, h.commit.toLowerCase());
  });
  let timer;
  await Promise.race([Promise.allSettled(looks), new Promise((r) => (timer = setTimeout(r, withinMs)))]);
  clearTimeout(timer);
  return new Map(heads);
}

// Whether a session should call takeReview: a request to queue, a run queued,
// one orphaned, or a failed one not yet handed back. Reads only.
export function runsToStart(store, now = Date.now()) {
  const room = store.room();
  if (!room) return false;
  const all = readAll(store.home);
  if (all.some((r) => r.state === "queued" || orphaned(r, now) || (r.state === "failed" && !r.handedBack && !r.inSession))) return true;
  return asksHere(store, now).some((m) => !all.some((r) => answersRequest(r, room.room, store.rid, m.seq)));
}

// The run for request `seq` of this room at `commit`, made or taken up as
// `running`, for a review done in one of the person's own sessions where
// there is no tmux: that session writes the result file, and finishRun posts
// it. Null when there is no such request.
export function startRunFor(store, seq, commit, now = Date.now()) {
  const room = store.room();
  const m = room && reviewAsksOpen(store, now).find((x) => x.seq === seq);
  if (!m?.review?.pr) return null;
  const run = change(store.home, (all) => {
    const key = reviewKey(m.review.pr, commit);
    let r = all.find((x) => x.key === key);
    if (!r) all.push((r = newRun(store, m, m.review.pr, commit, now, "running")));
    else if (r.state !== "posted") Object.assign(r, { state: "running", stateAt: now });
    Object.assign(r, { inSession: true, startedAt: r.startedAt ?? now });
    return { ...r };
  });
  fs.mkdirSync(path.dirname(run.resultFile), { recursive: true, mode: 0o700 });
  return run;
}

// What a pull request's newest posted review was, at another commit than
// this run's, for the re-review's brief.
function previousFor(home, run) {
  const last = readAll(home)
    .filter((r) => r.state === "posted" && r.posted?.url && prRef(r.pr) === prRef(run.pr) && r.commit !== run.commit)
    .sort((a, b) => (a.stateAt ?? 0) - (b.stateAt ?? 0))
    .at(-1);
  return last ? { url: last.posted.url, commit: last.commit } : null;
}

// What a pull request's own files could use to run code on the reviewer's
// computer, or steer the session, once Claude Code starts in its copy: its
// settings (hooks, permissions), hooks, skills, commands, agents and MCP
// servers. The pull request's own versions stay readable in the diff.
const STEERING = [".claude/settings.json", ".claude/settings.local.json", ".claude/hooks", ".claude/skills", ".claude/commands", ".claude/agents", ".mcp.json"];

// Removes those from a copy. A `.claude` that is a link goes as a link:
// nothing it points at, which may be outside the copy, is touched.
export function disarmCopy(dir) {
  const claude = path.join(dir, ".claude");
  let st = null;
  try {
    st = fs.lstatSync(claude);
  } catch {}
  if (st && !st.isDirectory()) fs.rmSync(claude, { force: true });
  for (const p of STEERING) fs.rmSync(path.join(dir, p), { recursive: true, force: true });
}

const oneLine = (why) => String(why ?? "").replace(/\s+/g, " ").trim().slice(0, 300);

// Settles a run as failed and gives its request back to the person's
// sessions. Not a run done in one of their sessions (startRunFor): that
// session has the request already, and is told why.
function fail(home, key, why, now = Date.now()) {
  const run = updateRun(home, key, { state: "failed", why: oneLine(why), stateAt: now });
  if (!run || run.inSession) return run;
  handBack(home, run);
  return updateRun(home, key, { handedBack: true });
}

const settle = (home, key, patch, now = Date.now()) => updateRun(home, key, { ...patch, stateAt: now });

// Posts a run's finished review (its result file), once, as a comment, where
// the person answers its asker without them; else keeps it as a draft for
// them. In order: the result is read; the pull request's head is checked, and
// a review of a commit it has moved past isn't posted (the new head is queued
// instead); GitHub is asked whether this review is already there (from a
// retry, or another computer of the person's); then it is posted, unless it
// may hold a key. `gh` runs the GitHub CLI (for tests).
export async function finishRun(home, key, { gh, now = Date.now } = {}) {
  const run = runFor(home, key);
  if (!run || run.state === "posted") return run;
  const read = readResult(run.resultFile);
  if (!read.ok) return fail(home, key, read.why, now());
  const { result } = read;
  if (result.commit !== run.commit.toLowerCase()) return fail(home, key, `the review is of commit ${result.commit.slice(0, 7)}, not ${run.commit.slice(0, 7)}`, now());
  const store = storeFor(home, run);
  const asked = store.messages().find((m) => m.seq === run.seq) ?? { from: run.asker };
  if (!answersAsker(settings(home), store, asked)) return settle(home, key, { state: "drafted", draft: run.resultFile }, now());
  const head = await headOfPr(run.pr, gh);
  if (typeof head.commit === "string" && head.commit && head.commit.toLowerCase() !== run.commit.toLowerCase()) {
    const moved = head.commit.toLowerCase();
    change(home, (all) => {
      if (!all.some((r) => r.key === reviewKey(run.pr, moved))) all.push({ ...newRun(store, { seq: run.seq, from: run.asker, ts: run.at }, run.pr, moved, now(), "queued"), claim: run.claim });
    });
    return settle(home, key, { state: "outdated", why: `the pull request moved on to commit ${moved.slice(0, 7)} before the review was posted` }, now());
  }
  const there = await postedAlready({ pr: run.pr, commit: run.commit, key }, gh);
  if (there?.why) return fail(home, key, there.why, now());
  if (there?.url) return settle(home, key, { state: "posted", posted: { commit: run.commit, reviewId: there.reviewId ?? null, url: there.url } }, now());
  const sent = await postResult({ pr: run.pr, commit: run.commit, key, result }, gh);
  if (sent.posted) return settle(home, key, { state: "posted", posted: { commit: run.commit, reviewId: sent.reviewId ?? null, url: sent.url } }, now());
  if (sent.held) return settle(home, key, { state: "held", why: oneLine(sent.why) }, now());
  return fail(home, key, sent.why, now());
}

// A session that ended with no result: if GitHub has this review anyway (it
// was posted, and the record of it lost), that is the result; else the
// request goes back to the person's sessions.
async function endedEmpty(home, key, { gh, now }) {
  const run = runFor(home, key);
  const there = await postedAlready({ pr: run.pr, commit: run.commit, key }, gh);
  if (there?.url) return settle(home, key, { state: "posted", posted: { commit: run.commit, reviewId: there.reviewId ?? null, url: there.url } }, now());
  return fail(home, key, "the review session ended without writing a review", now());
}

// The environment for a runner, without what ties it to the session that
// started it: the review session's tmux server, when the runner starts it,
// passes it on, and the review must not look like that session's child.
const ITS_OWN = /^(?:CLAUDECODE|CLAUDE_PID|CLAUDE_PROJECT_DIR|CLAUDE_ENV_FILE|CLAUDE_EFFORT|CLAUDE_PLUGIN_\w+|CLAUDE_AGENT_SDK_\w+|CLAUDE_CODE_(?:ENTRYPOINT|EXECPATH|SIMPLE|SDK_\w+|SESSION_\w+|CHILD_\w+|STARTER_\w+|HOST_\w+|MESSAGING_\w+|DESKTOP_\w+)|(?:COFFEEHOUSE|UNPAIR)_PROJECT_DIR|TMUX|TMUX_PANE)$/;
export const runnerEnv = (env = process.env) => Object.fromEntries(Object.entries(env).filter(([k]) => !ITS_OWN.test(k)));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const defaultConfigDir = () => process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude");

// Runs the review `key` to its end, in a process of its own (check-inbox
// review-run): checks the commit out, starts its tmux session, watches it,
// and posts or settles what it leaves. One runner per run: a run whose
// runner is alive is left to it. A run whose session was started already
// (by a runner that died) is watched, never started again.
export async function runReview(home, key, { claude, tmux, gh, now = Date.now, pollMs = 3000, checkout = checkoutReview, roots, configDir = defaultConfigDir() } = {}) {
  const run = change(home, (all) => {
    const r = all.find((x) => x.key === key);
    if (!r || !LIVE.has(r.state) || (r.runner && r.runner !== process.pid && isAlive(r.runner))) return { mine: false, run: r ? { ...r } : null };
    return { mine: true, run: { ...Object.assign(r, { runner: process.pid }) } };
  });
  if (!run.mine) return run.run;
  const deps = { gh, now };
  if (!run.run.launched) {
    const started = await launch(home, run.run, { claude, tmux, checkout, roots, configDir });
    if (started !== true) return fail(home, key, started, now());
  }
  return watch(home, key, { tmux, gh, now, pollMs, deps });
}

// Checks the copy out, makes it safe to start in, and starts the session.
// True, or why it couldn't.
async function launch(home, run, { claude, tmux, checkout, roots, configDir }) {
  try {
    const store = storeFor(home, run);
    const { dir } = await checkout(store, { pr: run.pr, commit: run.commit }, roots ? { roots } : {});
    disarmCopy(dir);
    fs.mkdirSync(path.dirname(run.resultFile), { recursive: true, mode: 0o700 });
    fs.rmSync(run.resultFile, { force: true });
    const override = typeof settings(home).reviewSkill === "string" && settings(home).reviewSkill.trim() ? settings(home).reviewSkill : null;
    const typed = override ? null : userOnlyReviewSkill({ configDir, projectDir: run.dir });
    const request = store.messages().find((m) => m.seq === run.seq)?.body ?? "";
    const prompt = reviewPrompt({ pr: run.pr, commit: run.commit, request, resultFile: run.resultFile, previous: previousFor(home, run), override, typed });
    const session = { name: run.session, cwd: dir, argv: reviewArgv({ claude, prompt }), env: { [REVIEW_SESSION_ENV]: run.key } };
    // Started before by a runner that died before it could say so: that
    // session is this run's, and is watched.
    const tried = updateRun(home, run.key, { launching: true })?.launching && run.launching;
    let said = startSession(session, tmux);
    // On a first start, a session by this name left open by an earlier review
    // of the pull request (a draft waiting for the person) is closed first:
    // no review of this home's is running for it (one at a time).
    if (said === "exists" && !tried && readAll(home).some((r) => r.key !== run.key && r.session === run.session && !LIVE.has(r.state) && r.state !== "queued")) {
      killSession(run.session, tmux);
      said = startSession(session, tmux);
    }
    if (said !== "started" && said !== "exists") return `its tmux session couldn't be started: ${said.error}`;
    updateRun(home, run.key, { launched: true, copy: dir });
    return true;
  } catch (err) {
    return err?.message ?? String(err);
  }
}

// Watches the session until it writes its result or ends.
async function watch(home, key, { tmux, now, pollMs, deps }) {
  for (;;) {
    const run = runFor(home, key);
    // Settled meanwhile, as by a review posted from a session of the person's.
    if (!run || !LIVE.has(run.state)) return run;
    const ready = () => readResult(run.resultFile).ok;
    const alive = sessionAlive(run.session, tmux);
    if (ready()) {
      const done = await finishRun(home, key, deps);
      if (done?.state !== "drafted") killSession(run.session, tmux);
      return done;
    }
    if (!alive) return endedEmpty(home, key, deps);
    const t = now();
    const asking = TRUST_QUESTION.test(paneText(run.session, tmux));
    if (asking && run.state !== "needs-trust") updateRun(home, key, { state: "needs-trust", stateAt: t, trustAt: run.trustAt ?? t });
    else if (!asking && run.state === "needs-trust") updateRun(home, key, { state: t - run.startedAt > STUCK_MS ? "stuck" : "running", stateAt: t });
    else if (run.state === "running" && t - (run.startedAt ?? t) > STUCK_MS) updateRun(home, key, { state: "stuck", stateAt: t });
    await sleep(pollMs);
  }
}

// This room's runs, by the number of the request each answers (its own, and
// those answered from it). A request given back after a failed run is the
// sessions' again, so it isn't here.
export function runsByRequest(store) {
  const room = store.room();
  const found = new Map();
  if (!room) return found;
  for (const r of readAll(store.home)) {
    if (r.state === "failed") continue;
    for (const q of [r, ...(r.alsoAnswers ?? [])]) if (isRequest(q, room.room, store.rid, q.seq)) found.set(q.seq, r);
  }
  return found;
}
