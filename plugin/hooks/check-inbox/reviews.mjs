// Reviews: started in sessions of their own, and what a turn is told of them.

import { spawn } from "node:child_process";
import { cleanUpRuns, givenBackAt, headsFor, runsToStart, takeReviews } from "../../server/src/review-runs.mjs";
import { claudeHere, runReview, runnerEnv } from "../../server/src/review-runner.mjs";
import { tmuxAvailable } from "../../server/src/tmux.mjs";
import { reviewAsksWaiting } from "../../server/src/review.mjs";
import { nobodyThere } from "../../server/src/attended.mjs";
import { homeDir } from "../../server/src/store.mjs";
import { args, emit, room, SCRIPT, store } from "./setup.mjs";

// Reviews in sessions of their own (server/src/review-runs.mjs). The module
// asks, in a session the person has open, for what waits to be queued and
// the next run taken; the run then goes on apart from this session, which
// may close: a process of its own (review-runner.mjs) starts the review's
// tmux session, watches it and posts what it writes. Every run whose runner
// died gets a new one. A request asked in words is reviewed at its pull
// request's head, looked up first (briefly: the module waits for this).
// Without tmux nothing is taken: the request wakes a session instead. The
// clean-up runs on every ask, whether anything is taken or not.
async function onReviewStart() {
  let taken = { start: null, orphans: [] };
  if (tmuxAvailable()) {
    if (room && !nobodyThere(homeDir(), args[1])) taken = takeReviews(store, Date.now(), { heads: await headsFor(store) });
    else cleanUpRuns(homeDir());
  }
  const runs = [taken.start, ...taken.orphans].filter(Boolean);
  const claude = runs.length ? claudeHere() : null;
  for (const run of runs) spawn(process.execPath, [SCRIPT, "review-run", run.key, claude], { detached: true, stdio: "ignore", windowsHide: true, env: runnerEnv() }).unref();
  emit({ started: taken.start?.key ?? null, watched: taken.orphans.map((r) => r.key) });
}

async function onReviewRun() {
  await runReview(homeDir(), args[1], { claude: args[2] });
}

// The events this module answers, for check-inbox.mjs to look up.
export const events = { "review-start": onReviewStart, "review-run": onReviewRun };

// What the agent is told mid-turn of a request to review a pull request among
// `fresh`: reading it doesn't drop it (see reviewAsksWaiting), and the review
// itself starts in a turn of its own once this one ends, unless the person
// takes it up now. The numbers are the store's, never a teammate's text.
export function reviewLater(fresh) {
  const waiting = new Set(reviewAsksWaiting(store).map((m) => m.seq));
  const seqs = fresh.filter((m) => waiting.has(m.seq)).map((m) => `#${m.seq}`);
  if (!seqs.length) return "";
  return (
    ` ${seqs.join(" and ")} ${seqs.length === 1 ? "asks" : "ask"} your user to review a pull request. Don't start that review in this turn unless your user asks you to: ` +
    `once this turn ends, Coffeehouse starts a turn of its own in this session to review it, even though it was read. Tell your user so in the same line. ` +
    `If they say to skip it, mark it ✓ done with the react tool: that closes it, and no review starts.`
  );
}

// Whether a review waits for a session of the person's to start it.
export function reviewsNow() {
  return runsToStart(store) ? { reviewsToStart: true } : {};
}

// When a request that may be older than the last wake came up for one: read as
// a request late, or given back by a review session that failed.
export function lateReview(m) {
  return m ? (givenBackAt(store, m.seq) ?? m.askedReview?.at) : undefined;
}
