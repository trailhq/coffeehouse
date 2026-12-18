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
import path from "node:path";
import { answersAsker } from "./people.mjs";
import { REVIEW_OPEN_MS, reviewAsksOpen, reviewsRoot } from "./review.mjs";
import { claimMemberWake, settings, withHomeLock } from "./store.mjs";

const FILE = "review-runs.json";
const LOCK = "review-runs.lock";
const MAX = 200;
// Reviews of different pull requests that may run side by side.
export const MAX_RUNNING = 2;

export const RUN_STATES = ["queued", "running", "drafted", "held", "posted", "failed", "stuck", "needs-trust"];
// A run whose session is (as far as is known) still there: it counts against
// MAX_RUNNING and holds its pull request's turn.
const LIVE = new Set(["running", "stuck", "needs-trust"]);

// A pull request's link as `<host>/<owner>/<repo>#<n>`, lower-cased as GitHub
// takes names in any case; a link of another shape, lower-cased as it is.
function prRef(pr) {
  const link = String(pr ?? "").trim();
  const m = /^https?:\/\/([^/]+)\/([^/]+)\/([^/]+)\/pull\/(\d+)\/?(?:[?#].*)?$/i.exec(link);
  if (!m) return { key: link.toLowerCase(), name: link.toLowerCase() };
  const [, host, owner, repo, n] = m;
  const number = Number(n);
  return { key: `${host}/${owner}/${repo}#${number}`.toLowerCase(), name: `${owner}-${repo}-${number}`.toLowerCase() };
}

export const reviewKey = (pr, commit) => `${prRef(pr).key}@${commit}`;

// The tmux session a pull request's review runs in: one name per pull request,
// so starting it is the one step that finds a review of it already running.
// The repo is in it: #12 of two repos are two sessions.
export const sessionName = (pr) => `coffeehouse-review-${prRef(pr).name}`.replace(/[^A-Za-z0-9_-]/g, "-");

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

// Queues the review of every open request in this room that the person answers
// without them and whose commit is known (`heads`: the head commit found for a
// request asked in words, by its number), and takes the oldest queued run that
// may start now: fewer than MAX_RUNNING are running, and none for its pull
// request. Returns that run, now `running`, or null.
export function takeReview(store, now = Date.now(), { heads = new Map() } = {}) {
  const room = store.room();
  if (!room) return null;
  const mine = settings(store.home);
  const asks = reviewAsksOpen(store, now).filter(
    (m) => m.review?.kind === "request" && now - (m.ts ?? 0) < REVIEW_OPEN_MS && answersAsker(mine, store, m),
  );
  return change(store.home, (all) => {
    for (const m of asks) {
      const commit = m.review.commit ?? heads.get(m.seq);
      if (typeof commit !== "string" || !commit) continue;
      const key = reviewKey(m.review.pr, commit);
      const had = all.find((r) => r.key === key);
      if (had) {
        const same = had.seq === m.seq && had.room === room.room && (had.rid ?? null) === (store.rid ?? null);
        if (had.state === "posted" && !same && !(had.alsoAnswers ?? []).includes(m.seq)) had.alsoAnswers = [...(had.alsoAnswers ?? []), m.seq];
        continue;
      }
      // So no session of the person's is woken for it as well.
      claimMemberWake(store.home, room.room, m.seq, now);
      all.push({
        key,
        pr: m.review.pr,
        commit,
        room: room.room,
        rid: store.rid ?? null,
        seq: m.seq,
        dir: store.projectDir,
        asker: m.from,
        state: "queued",
        session: sessionName(m.review.pr),
        resultFile: path.join(reviewsRoot(store), `${createHash("sha256").update(key).digest("hex").slice(0, 16)}.result.json`),
        at: m.ts ?? now,
      });
    }
    const live = all.filter((r) => LIVE.has(r.state));
    if (live.length >= MAX_RUNNING) return null;
    const busy = new Set(live.map((r) => prRef(r.pr).key));
    const next = all.filter((r) => r.state === "queued" && !busy.has(prRef(r.pr).key)).sort((a, b) => a.at - b.at || a.seq - b.seq)[0];
    return next ? { ...Object.assign(next, { state: "running", startedAt: now }) } : null;
  });
}
