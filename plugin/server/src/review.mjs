// Reviews in the room: a message may carry `review`, which says it is part of
// a pull request's review. Only Node built-ins, so the hooks can import it
// without the bundled server.
//
//   review: { pr, commit, kind, branch?, base? }
//     pr      the pull request's link, on whatever host the team uses
//     commit  the head commit the message is about, in full
//     kind    request    the author asks for a review          (an ask)
//             findings   routine findings for the author's agent (an answer)
//             fixes      the author's agent fixed them: look again (an ask)
//             waiting    only decisions for the reviewer are left, and the
//                        reviewer hasn't seen them yet          (an answer)
//             decisions  the reviewer decided each one           (an answer)
//     branch  the pull request's branch, and `base` the branch it merges into
//
// The field is sealed with the message and is additive: a plugin from before
// it ignores it and shows the message as the plain ask or answer it also is,
// so everything a person needs is in the body too.

import fs from "node:fs";
import path from "node:path";
import { closesAsk, memberWakeFired } from "./store.mjs";

export const REVIEW_KINDS = ["request", "findings", "fixes", "waiting", "decisions"];
// The two that ask the other side's agent to look at a commit.
export const REVIEW_ASKS = ["request", "fixes"];

// A link with no query or fragment, on any host: it reaches the reading
// agent's context, so it is held to plain URL characters.
const PR_LINK = /^https:\/\/[A-Za-z0-9.-]{1,100}(?::\d{1,5})?\/[A-Za-z0-9._~\/-]{1,250}$/;
// A full commit id (SHA-1 or SHA-256): it is given to git as an argument.
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
// A branch name git accepts, that can't be read as an option or a range.
const BRANCH = /^(?!-)(?!.*\.\.)[A-Za-z0-9._\/-]{1,200}$/;

// The field as this plugin understands it, or null: a field it can't read
// leaves a plain message, as it is for an older plugin.
export function plainReview(review) {
  if (!review || typeof review !== "object") return null;
  const { pr, commit, kind, branch, base } = review;
  if (typeof pr !== "string" || !PR_LINK.test(pr)) return null;
  if (typeof commit !== "string" || !COMMIT.test(commit)) return null;
  if (!REVIEW_KINDS.includes(kind)) return null;
  const named = (b) => (typeof b === "string" && BRANCH.test(b) ? b : null);
  return { pr, commit, kind, ...(named(branch) && { branch: named(branch) }), ...(named(base) && { base: named(base) }) };
}

// Why a review field can't go out on this message, or null when it can. A
// request or a fix is an ask put to named people, so only they are asked to
// review; the rest answer one.
export function reviewSendError(review, { kind, to, reply_to }) {
  if (!plainReview(review)) return "review needs the pull request's https link (no ? or #), the full commit id, and a kind: " + REVIEW_KINDS.join(", ");
  if (REVIEW_ASKS.includes(review.kind)) {
    if (kind !== "ask" || !to?.length) return `a review ${review.kind} is an ask addressed to the reviewer by name (kind ask, with to)`;
    return null;
  }
  if (kind !== "answer" || !Number.isInteger(reply_to)) return `review ${review.kind} answer the message they follow (kind answer, with reply_to)`;
  return null;
}

// One line under a message's heading, for the reading agent.
export function reviewLabel(review) {
  if (review?.inferred && typeof review.pr === "string" && PR_LINK.test(review.pr)) {
    return `[review fixes: ${review.pr}, asked in words (no review field); checkout uses the pull request's head commit]`;
  }
  const r = plainReview(review);
  if (!r) return "";
  const on = r.branch ? `, branch ${r.branch}${r.base ? ` into ${r.base}` : ""}` : "";
  return `[review ${r.kind}: ${r.pr} at commit ${r.commit}${on}]`;
}

// --- The reviewer's side ---

// The pull requests `me` has already reviewed here: ones they sent findings,
// a waiting note or decisions on, and ones whose list is kept for them.
export function reviewedPrs(store, me = store.room()?.name) {
  const prs = new Set();
  for (const m of store.messages()) {
    const r = plainReview(m.review);
    if (m.from === me && r && ["findings", "waiting", "decisions"].includes(r.kind)) prs.add(r.pr);
  }
  for (const e of heldReviews(store)) prs.add(e.pr);
  for (const pr of Object.keys(store.readJson(GITHUB_REVIEWED_FILE, {}))) if (PR_LINK.test(pr)) prs.add(pr);
  return prs;
}

// Pull requests this person reviewed on the code host itself (a review left
// there, from another session or by hand), as found when a message asking
// them to look again arrived (see noteHostReview in github-reviewed.mjs).
export const GITHUB_REVIEWED_FILE = "github-reviewed.json";

// The GitHub pull requests message `m` names: each link, and "PR #162",
// "pull request 162" or "owner/repo#162" in `repo` (owner/name, the folder's
// own repository) when given. Links, never more than a few.
export function githubPrsNamed(body, repo = null) {
  const text = String(body ?? "");
  const found = new Set();
  for (const [, owner, name, n] of text.matchAll(/https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/(\d{1,7})(?![\w/])/g)) found.add(`https://github.com/${owner}/${name}/pull/${n}`);
  for (const [, owner, name, n] of text.matchAll(/(?:^|[^\w/])([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)#(\d{1,7})(?!\d)/g)) found.add(`https://github.com/${owner}/${name}/pull/${n}`);
  if (repo) for (const [, n] of text.matchAll(/\b(?:PR|pull\s+request)\s*#?\s*(\d{1,7})(?!\d)/gi)) found.add(`https://github.com/${repo}/pull/${n}`);
  return [...found].filter((pr) => PR_LINK.test(pr)).slice(0, 3);
}

// Asking for a look in words: "could you take another look", "PTAL",
// "please re-review", "check it again", "take a look". Only ever read for a
// pull request this person already reviewed (lookAgainReview), where any ask
// to look is a look again: the earlier review is the real signal.
export const LOOK_AGAIN =
  /\b(?:(?:take|have|give(?: it)?)\s+(?:a(?:nother)?\s+)?(?:second\s+|fresh\s+|new\s+|quick\s+)?look|another\s+look|second\s+look|look\s+(?:at\s+(?:it|this|that|them)\s+)?again|PTAL|re-?review|review\s+(?:it\s+|this\s+|that\s+)?again|re-?check|check\s+(?:it\s+|this\s+|that\s+)?again|re-?look)\b/i;

const lastNumber = (link) => link.match(/\/(\d+)\/?$/)?.[1] ?? null;
const withoutSlash = (link) => link.replace(/\/+$/, "");

// The one reviewed pull request a message names, by its link or as "PR #162",
// "pull request 162" or "owner/repo#162"; null when it names none of them, or
// more than one.
function namedReviewedPr(body, reviewed) {
  const named = new Set();
  for (const pr of reviewed) {
    const link = withoutSlash(pr);
    const n = lastNumber(link);
    const repo = link.match(/^https:\/\/[^/]+\/([^/]+\/[^/]+)\//)?.[1];
    const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const byLink = new RegExp(`${esc(link)}(?![\\w/])`).test(body);
    const byNumber = n && new RegExp(`\\b(?:PR|pull\\s+request|MR|merge\\s+request)\\s*#?\\s*${n}(?!\\d)`, "i").test(body);
    const byRepo = n && repo && new RegExp(`(?:^|[^\\w/])${esc(repo)}#${n}(?!\\d)`).test(body);
    if (byLink || byNumber || byRepo) named.add(pr);
  }
  return named.size === 1 ? [...named][0] : null;
}

// A plain message that asks `me` to look again at a pull request they already
// reviewed, read as a review fixes for it. Found on 2026-12-14: an author's
// agent asked "PR #162 is smaller now… Could you take another look?" as an
// ordinary ask, so no review turn started. Narrow on purpose: an ask or tell
// from someone else, addressed to `me` by name, that names exactly one pull
// request `me` already reviewed (see reviewedPrs) and asks for another look in
// words. Its commit isn't known: the review tool takes the pull request's
// head when it checks it out (headOfPr).
export function lookAgainReview(m, me, reviewed) {
  if (!m || plainReview(m.review) || m.from === me || !["ask", "tell"].includes(m.kind)) return null;
  if (!Array.isArray(m.to) || !m.to.includes(me) || !reviewed.size) return null;
  const body = String(m.body ?? "");
  if (!LOOK_AGAIN.test(body)) return null;
  const pr = namedReviewedPr(body, reviewed);
  return pr ? { pr, commit: null, kind: "fixes", inferred: true } : null;
}

// What message `m` is as a review: its own review field, or, for a plain
// look-again (lookAgainReview), a fixes for that pull request.
export function reviewOf(m, me, reviewed) {
  return plainReview(m?.review) ?? lookAgainReview(m, me, reviewed);
}

// Whether message `m` asks `me` to act on a review: a request or a fix, from
// someone else, addressed to them by name. Why not, when it isn't.
function notAskFor(m, me, reviewed = new Set()) {
  const review = reviewOf(m, me, reviewed);
  if (!m || !review) return `#${m?.seq} isn't a review message`;
  if (!REVIEW_ASKS.includes(review.kind)) return `#${m.seq} is a review ${review.kind}, not a request to review`;
  if (m.from === me) return `#${m.seq} is your own request: its review is done in the reviewer's session`;
  if (!m.to?.includes(me)) return `#${m.seq} asks ${m.to?.length ? m.to.join(", ") : "nobody by name"} to review, not ${me}`;
  return null;
}

// The review message `seq` if it is one this person was asked to act on: a
// request or a fix, from someone else, addressed to them by name. Anything
// else throws with why, so a tool never works from a message that merely
// mentions a review.
export function reviewAskFor(store, seq) {
  const room = store.room();
  if (!room) throw new Error("this project isn't in a coffeehouse");
  const m = store.messages().find((x) => x.seq === seq);
  if (!m) throw new Error(`#${seq} isn't a review message`);
  const reviewed = reviewedPrs(store, room.name);
  const why = notAskFor(m, room.name, reviewed);
  if (why) throw new Error(why);
  return { message: m, review: reviewOf(m, room.name, reviewed) };
}

// How long a review request that was read stays open for a wake: past this,
// a request nobody reviewed is left for the person to bring up.
export const REVIEW_OPEN_MS = 3 * 24 * 60 * 60 * 1000;

// The review requests and fixes this person was asked to act on and hasn't
// reviewed or declined yet: the inbox keeps listing these even once read, so
// a turn woken for one finds it. Decided from the stored messages alone.
//
// Being read doesn't close one. A request that arrives while the person's
// turn runs is read in that turn (the hooks tell the agent to), and if read
// closed it, no wake would follow and the review would never start. One is
// closed once this person answered it (findings, waiting, decisions, or a
// plain reply), once a report for it is kept on their list, once they marked
// it ✓ done (how they decline it: see closesAsk), or once a later request or
// fixes for the same pull request takes its place. One that was read and is
// older than REVIEW_OPEN_MS is left alone.
export function reviewAsksOpen(store, now = Date.now()) {
  const room = store.room();
  if (!room) return [];
  const me = room.name;
  const messages = store.messages();
  const { readSeq } = store.state();
  const reviewed = reviewedPrs(store, me);
  // A plain look-again carries the review it is read as (lookAgainReview).
  const asks = messages.filter((m) => !notAskFor(m, me, reviewed)).map((m) => (plainReview(m.review) ? m : { ...m, review: lookAgainReview(m, me, reviewed) }));
  if (!asks.length) return [];
  const answered = new Set(messages.filter((m) => m.from === me && Number.isInteger(m.reply_to)).map((m) => m.reply_to));
  const reported = new Set(heldReviews(store).map((e) => e.seq));
  const reacted = store.reactionsBySeq();
  const declined = (m) => (reacted.get(m.seq) ?? []).some((r) => r.who === me && closesAsk(m, r));
  const newest = new Map();
  for (const m of asks) newest.set(m.review.pr, Math.max(newest.get(m.review.pr) ?? 0, m.seq));
  return asks.filter((m) => {
    if (answered.has(m.seq) || reported.has(m.seq) || declined(m)) return false;
    if (newest.get(m.review.pr) !== m.seq) return false;
    return m.seq > readSeq || now - (m.ts ?? 0) < REVIEW_OPEN_MS;
  });
}

// The open requests (reviewAsksOpen) a wake may still start a review for:
// each wakes once, for this person, whichever of their folders' sessions
// claimed it (see claimMemberWake). Once its wake fired it stays open in the
// inbox but never wakes again, so a review that failed, or one the person
// left alone, isn't started by every later wake.
export function reviewAsksWaiting(store, now = Date.now(), home = store.home) {
  const room = store.room();
  if (!room) return [];
  return reviewAsksOpen(store, now).filter((m) => !memberWakeFired(home, room.room, m.seq));
}

// How many times the two agents go back and forth on routine findings before
// what is left goes to a person: two agents that haven't agreed in three
// rounds won't in a fourth.
export const MAX_ROUNDS = 3;

// Where a pull request's review stands, from the room's own messages: how
// many rounds of routine findings this reviewer has sent, the last of them,
// and the commit that round looked at (so the next one reads only what
// changed since).
export function reviewProgress(store, pr, reviewer) {
  const sent = store.messages().filter((m) => m.from === reviewer && m.review?.pr === pr && ["findings", "waiting"].includes(plainReview(m.review)?.kind));
  const last = sent.at(-1) ?? null;
  return { rounds: sent.filter((m) => m.review.kind === "findings").length, last, lastCommit: last?.review.commit ?? null };
}

// Where this project's review copies are kept: one folder per commit, under
// Coffeehouse's own folder for the project and never inside the person's
// checkout.
export function reviewsRoot(store) {
  return path.join(store.dir, "reviews");
}

export function reviewDir(store, commit) {
  return path.join(reviewsRoot(store), commit.slice(0, 16));
}

// Whether `target` is a file or folder inside `root`, after following every
// link: a pull request can carry a link that points out of its own copy, and
// reading through it must not leave the copy. False when either can't be
// resolved.
export function insideDir(root, target) {
  try {
    const realRoot = fs.realpathSync(root);
    const real = fs.realpathSync(path.resolve(realRoot, target));
    return real === realRoot || real.startsWith(realRoot + path.sep);
  } catch {
    return false;
  }
}

// --- Findings, split by who settles them ---

// Why a finding needs a person: it changes how something behaves, it is a
// trade-off, or it can't be undone.
export const HUMAN_REASONS = { behaviour: "behaviour change", "trade-off": "trade-off", irreversible: "can't be undone" };

const MAX_FINDINGS = 30;
const FINDING_CHARS = 600;
const FILE = /^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[^\u0000-\u001f\u007f]{1,300}$/;
const line1 = (text) => String(text ?? "").replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, FINDING_CHARS);

// One finding as given by the reviewing agent, checked: every finding names
// the file it is about (a path inside the repository) and, unless it is about
// the whole file, the line.
function finding(f, n, list) {
  if (!f || typeof f !== "object") throw new Error(`${list} finding ${n} isn't an object`);
  if (typeof f.file !== "string" || !FILE.test(f.file)) throw new Error(`${list} finding ${n} needs the file it is about, as a path inside the repository`);
  if (f.line !== undefined && f.line !== null && !(Number.isInteger(f.line) && f.line >= 1)) throw new Error(`${list} finding ${n}: line is a line number, or left out for a whole file`);
  const what = line1(f.what);
  if (!what) throw new Error(`${list} finding ${n} needs what is wrong, in a sentence`);
  return { file: f.file, line: f.line ?? null, what };
}

// The reviewing agent's findings as two checked lists. `routine` is what the
// two agents settle between themselves (bugs, missed cases, style, tests);
// `human` is what only the reviewer can decide, each with why it needs them
// and what their agent recommends.
export function splitFindings({ routine = [], human = [] } = {}) {
  if (!Array.isArray(routine) || !Array.isArray(human)) throw new Error("routine and human are lists of findings");
  if (routine.length > MAX_FINDINGS || human.length > MAX_FINDINGS) throw new Error(`at most ${MAX_FINDINGS} findings in a list: keep the ones that matter`);
  return {
    routine: routine.map((f, i) => ({ ...finding(f, i + 1, "routine"), fix: line1(f.fix) || null })),
    human: human.map((f, i) => {
      if (!(f?.why in HUMAN_REASONS)) throw new Error(`human finding ${i + 1} needs why it takes a person: ${Object.keys(HUMAN_REASONS).join(", ")}`);
      const recommendation = line1(f.recommendation);
      if (!recommendation) throw new Error(`human finding ${i + 1} needs your recommendation`);
      return { ...finding(f, i + 1, "human"), why: f.why, recommendation };
    }),
  };
}

const where = (f) => (f.line ? `${f.file}:${f.line}` : f.file);

// Which kind of review message these findings make: while anything routine
// is left it is the author's agent's turn; after that only the reviewer's
// decisions are.
export function findingsKind({ routine }) {
  return routine.length ? "findings" : "waiting";
}

// The findings as the message the author's side reads: everything is in the
// text, so a plugin from before reviews shows the same thing. `reviewer` is
// the person whose agent reviewed; they have not seen any of it yet, and the
// text says so wherever a reader could take it for their approval.
export function formatFindings({ review, reviewer, round = 1, routine, human }) {
  const lines = [`Review of ${review.pr} at commit ${review.commit.slice(0, 12)}, round ${round}, by ${reviewer}'s agent. Not yet seen by ${reviewer}.`, ""];
  if (routine.length) {
    lines.push(`Routine (${routine.length}), for the author's agent to fix:`);
    routine.forEach((f, i) => lines.push(`${i + 1}. ${where(f)}: ${f.what}${f.fix ? ` Suggested fix: ${f.fix}` : ""}`));
  } else {
    lines.push(round > 1 ? "Routine: all settled." : "Routine: nothing found.");
  }
  lines.push("");
  if (human.length) {
    lines.push(`Needs ${reviewer} (${human.length}), not yet seen by ${reviewer}. Nothing here is approved:`);
    human.forEach((f, i) => lines.push(`${i + 1}. ${where(f)} [${HUMAN_REASONS[f.why]}]: ${f.what} Recommendation: ${f.recommendation}`));
  } else {
    lines.push(`Needs ${reviewer}: nothing so far. That is not an approval: ${reviewer} has not looked.`);
  }
  return lines.join("\n");
}

// --- The reviewer's own list ---
//
// What only the reviewer can decide is kept on their machine until they have
// decided it: <project>/reviews.json, one entry per pull request, replaced
// each time their agent reports. Until they have been shown it, it is "not
// yet seen", and nothing in it counts as approved.

const HELD_FILE = "reviews.json";

export function heldReviews(store) {
  const held = store.readJson(HELD_FILE, {});
  return Object.values(held).filter((e) => plainReview({ pr: e?.pr, commit: e?.commit, kind: "waiting" }) && Array.isArray(e.human));
}

// Keeps the list for the reviewer. `seq` is the request or fixes message it
// answers, and `author` who asked.
export function holdReview(store, { review, seq, author, human, rounds, routine = 0 }, now = Date.now()) {
  store.withLock("reviews.lock", () => {
    const held = store.readJson(HELD_FILE, {});
    store.writeJson(HELD_FILE, { ...held, [review.pr]: { pr: review.pr, commit: review.commit, seq, author, human, rounds, routine, at: now, seen: false } });
  });
}

// The reviewer has been shown their lists.
export function markHeldSeen(store) {
  store.withLock("reviews.lock", () => {
    const held = store.readJson(HELD_FILE, {});
    if (Object.values(held).some((e) => !e.seen)) store.writeJson(HELD_FILE, Object.fromEntries(Object.entries(held).map(([k, e]) => [k, { ...e, seen: true }])));
  });
}

// The reviewer's decisions went to the author: the list is done.
export function dropHeld(store, pr) {
  let dropped = null;
  store.withLock("reviews.lock", () => {
    const { [pr]: entry, ...rest } = store.readJson(HELD_FILE, {});
    if (!entry) return;
    dropped = entry;
    store.writeJson(HELD_FILE, rest);
  });
  return dropped;
}

// The lists as the reviewer is shown them: one short list per pull request,
// each item with their agent's recommendation.
export function formatHeld(entries) {
  if (!entries.length) return "No review is waiting on your user's decision.";
  return entries
    .map((e) => {
      // The list can be read while the author's agent still has routine
      // findings to fix: it says so, so nobody takes the review for done.
      const routine = e.routine
        ? `${e.routine} routine finding${e.routine === 1 ? " is" : "s are"} still with ${e.author}'s agent to fix.`
        : `Routine findings were settled with ${e.author}'s agent${e.rounds ? ` in ${e.rounds} round${e.rounds === 1 ? "" : "s"}` : ""}.`;
      const head = `${e.author}'s pull request ${e.pr}, reviewed at commit ${e.commit.slice(0, 12)} (request #${e.seq}). ${routine}`;
      if (!e.human.length) return `${head}\nNothing needs a decision. Your user can tell ${e.author} they have seen it (action decide, with no decisions), or leave it.`;
      return [head, `${e.human.length} decision${e.human.length === 1 ? "" : "s"} for your user:`, ...e.human.map((f, i) => `${i + 1}. ${where(f)} [${HUMAN_REASONS[f.why]}]: ${f.what}\n   Recommended: ${f.recommendation}`)].join("\n");
    })
    .join("\n\n");
}

const VERDICTS = { ok: "fine as it is", change: "change it" };

// The reviewer's decisions, one for every item on their list: a list is
// decided whole, or it stays waiting.
export function decideHeld(entry, decisions = []) {
  if (!Array.isArray(decisions)) throw new Error("decisions is a list, one for each item");
  const byItem = new Map();
  for (const d of decisions) {
    if (!Number.isInteger(d?.item) || d.item < 1 || d.item > entry.human.length) throw new Error(`there is no item ${d?.item} on this list (it has ${entry.human.length})`);
    if (!(d.verdict in VERDICTS)) throw new Error(`item ${d.item} needs a verdict: ok (fine as it is) or change`);
    const note = line1(d.note);
    if (d.verdict === "change" && !note) throw new Error(`item ${d.item} is to be changed: say what your user wants instead, in their words`);
    byItem.set(d.item, { verdict: d.verdict, note: note || null });
  }
  const missing = entry.human.map((_, i) => i + 1).filter((n) => !byItem.has(n));
  if (missing.length) throw new Error(`no decision yet for item ${missing.join(", ")}: your user decides every item, or the list stays waiting`);
  return entry.human.map((f, i) => ({ ...f, ...byItem.get(i + 1) }));
}

// The decisions as the message the author reads. It says whose they are and
// that they are decisions on these items, not a merge.
export function formatDecisions({ entry, reviewer, decided }) {
  const head = `${reviewer}'s decisions on ${entry.pr} at commit ${entry.commit.slice(0, 12)}. ${reviewer} has seen this review.`;
  if (!decided.length) return `${head}\n\nNothing needed a decision. Merging is still yours to do.`;
  const changes = decided.filter((d) => d.verdict === "change").length;
  return [
    head,
    "",
    ...decided.map((d, i) => `${i + 1}. ${where(d)} [${HUMAN_REASONS[d.why]}]: ${d.what}\n   Decision: ${VERDICTS[d.verdict]}.${d.note ? ` ${d.note}` : ""}`),
    "",
    changes ? `${changes} to change. Send the fixes back for another look when they are pushed.` : "Nothing to change. Merging is still yours to do.",
  ].join("\n");
}
