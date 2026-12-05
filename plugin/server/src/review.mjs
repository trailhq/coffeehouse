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
  const r = plainReview(review);
  if (!r) return "";
  const on = r.branch ? `, branch ${r.branch}${r.base ? ` into ${r.base}` : ""}` : "";
  return `[review ${r.kind}: ${r.pr} at commit ${r.commit}${on}]`;
}

// --- The reviewer's side ---


// The review message `seq` if it is one this person was asked to act on: a
// request or a fix, from someone else, addressed to them by name. Anything
// else throws with why, so a tool never works from a message that merely
// mentions a review.
export function reviewAskFor(store, seq) {
  const room = store.room();
  if (!room) throw new Error("this project isn't in a coffeehouse");
  const m = store.messages().find((x) => x.seq === seq);
  const review = plainReview(m?.review);
  if (!m || !review) throw new Error(`#${seq} isn't a review message`);
  if (!REVIEW_ASKS.includes(review.kind)) throw new Error(`#${seq} is a review ${review.kind}, not a request to review`);
  if (m.from === room.name) throw new Error(`#${seq} is your own request: its review is done in the reviewer's session`);
  if (!m.to?.includes(room.name)) throw new Error(`#${seq} asks ${m.to?.length ? m.to.join(", ") : "nobody by name"} to review, not ${room.name}`);
  return { message: m, review };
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
