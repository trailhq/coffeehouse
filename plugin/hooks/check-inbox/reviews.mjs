// Reviews: started in the background, and what a turn is told of them.

import { spawn } from "node:child_process";
import path from "node:path";
import { readCache as readPrCache } from "../../server/src/pr-state.mjs";
import { backgroundReviews, claudeHere, holdReviewer, nextReview, reviewsToStart, runReview } from "../../server/src/background.mjs";
import { prName, readyToApprove, reviewAsksOpen, reviewAsksWaiting } from "../../server/src/review.mjs";
import { nobodyThere } from "../../server/src/attended.mjs";
import { homeDir } from "../../server/src/store.mjs";
import { args, emit, room, SCRIPT, store } from "./setup.mjs";

// Reviews in the background (server/src/background.mjs). The module asks, in a
// session the person has open, for what waits to be queued and the next one
// started; the review then runs apart from this session, which may close.
function onReviewStart() {
  const next = room && !nobodyThere(homeDir(), args[1]) ? nextReview(store) : null;
  if (next) spawn(process.execPath, [SCRIPT, "review-run", next.session, claudeHere()], { detached: true, stdio: "ignore", windowsHide: true }).unref();
  emit({ started: next?.seq ?? null });
}

async function onReviewRun() {
  await runReview(homeDir(), args[1], { claude: args[2], plugin: path.resolve(path.dirname(SCRIPT), "..") });
}

// Whether session args[1] is a reviewer started so, and for which request.
function onReviewer() {
  emit({ seq: holdReviewer(homeDir(), args[1])?.seq ?? null });
}

// The events this module answers, for check-inbox.mjs to look up.
export const events = { "review-start": onReviewStart, "review-run": onReviewRun, reviewer: onReviewer };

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

// The reviews the line above the prompt names: those going on in the
// background, and those ready for the person to approve.
export function reviewsNow() {
  const kept = backgroundReviews(store);
  const open = reviewAsksOpen(store).filter((m) => ["queued", "running"].includes(kept.get(m.seq)?.state));
  const oldest = open.sort((a, b) => (kept.get(b.seq).state === "running") - (kept.get(a.seq).state === "running") || a.seq - b.seq);
  // What GitHub said when it was last read (prsDue).
  const { prs = {}, login } = readPrCache(homeDir());
  const onHost = (e) => {
    const at = new URL(e.pr);
    const on = prs[`${at.host}${at.pathname.replace(/\/pull\/(\d+)\/?$/, "#$1")}`.toLowerCase()];
    if (!on?.state) return null;
    return on.state === "OPEN" && !(on.reviews ?? []).some((r) => r.login === login && r.state === "APPROVED" && Date.parse(r.at) > e.at);
  };
  return { reviewing: oldest.map((m) => prName(m.review.pr)), ready: readyToApprove(store, onHost).map((e) => prName(e.pr)), ...(reviewsToStart(store) && { reviewsToStart: true }) };
}

// When a request that may be older than the last wake came up for one: read as
// a request late, or given back by the background.
export function lateReview(m) {
  return m ? (backgroundReviews(store).get(m.seq)?.endedAt ?? m.askedReview?.at) : undefined;
}
