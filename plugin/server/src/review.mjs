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

// The first message to a reviewer carries the author's request in named
// sections, whatever agent sends it, so the reviewer always finds the same
// things in the same place: why the change is needed, what changed, and what
// the author wants looked at. The rest help, and may be left out.
export const REQUEST_SECTIONS = {
  required: ["Why", "What changed", "What to look at"],
  optional: ["How to try it", "Tested", "Out of scope"],
};
const SECTION_NAMES = [...REQUEST_SECTIONS.required, ...REQUEST_SECTIONS.optional];
const SECTION_LINE = new RegExp(`^\\s*\\*\\*(${SECTION_NAMES.join("|")}):\\*\\*[ \\t]*(.*)$`, "i");

// Every PR message opens with its human-first part, which the other person
// reads word for word, and keeps what the agents act on below this line.
export const EXTRAS = "**Agent extras:**";
// The marker line however an agent capitalises it, and with words after it:
// a marker that isn't recognised would let the agents' part pass as the
// person's, and a required section hide below it.
const EXTRAS_LINE = /^\s*\*\*agent extras:\*\*/i;
export function humanPart(body) {
  const lines = String(body ?? "").split("\n");
  const at = lines.findIndex((l) => EXTRAS_LINE.test(l));
  return at < 0 ? lines.join("\n") : lines.slice(0, at).join("\n");
}

// A request's sections by name, each running from its label to the next one
// (or the end), trimmed. An older request, written before the sections, has none.
export function requestSections(body) {
  const sections = {};
  let current = null;
  for (const line of String(body ?? "").split("\n")) {
    const label = SECTION_LINE.exec(line);
    if (label) {
      current = SECTION_NAMES.find((n) => n.toLowerCase() === label[1].toLowerCase());
      sections[current] = label[2];
    } else if (current) {
      sections[current] += `\n${line}`;
    }
  }
  for (const name of Object.keys(sections)) sections[name] = sections[name].trim();
  return sections;
}

// Why a review field can't go out on this message, or null when it can. A
// request or a fix is an ask put to named people, so only they are asked to
// review; the rest answer one. A request also carries the author's request in
// its required sections.
export function reviewSendError(review, { kind, to, reply_to, body }) {
  if (!plainReview(review)) return "review needs the pull request's https link (no ? or #), the full commit id, and a kind: " + REVIEW_KINDS.join(", ");
  if (REVIEW_ASKS.includes(review.kind)) {
    if (kind !== "ask" || !to?.length) return `a review ${review.kind} is an ask addressed to the reviewer by name (kind ask, with to)`;
    if (review.kind === "request") {
      const has = requestSections(body);
      const first = requestSections(humanPart(body));
      const late = REQUEST_SECTIONS.required.filter((n) => has[n] && !first[n]);
      if (late.length) return `${late.join(", ")} ${late.length === 1 ? "is" : "are"} for the reviewer, so ${late.length === 1 ? "it comes" : "they come"} before ${EXTRAS}`;
      const missing = REQUEST_SECTIONS.required.filter((n) => !has[n]);
      if (missing.length) {
        return (
          `a review request carries the author's request in sections, each on its own line starting with its label in bold, such as "**Why:** …". ` +
          `Required: ${REQUEST_SECTIONS.required.join(", ")}; missing: ${missing.join(", ")}. ` +
          `Ask your user for what you don't know from the pull request or this session (why it's needed, what they want looked at), in their own words, then show them the whole request again` +
          (missing.includes("What to look at") ? `. If they have nothing in particular for the reviewer to look at, "nothing specific" is a fine answer: **What to look at:** nothing specific` : "")
        );
      }
    }
    return null;
  }
  if (kind !== "answer" || !Number.isInteger(reply_to)) return `review ${review.kind} answer the message they follow (kind answer, with reply_to)`;
  return null;
}

// The reviewer's own verdict and reason, when a findings message carries them
// (see formatFindings), or null for an agent's report.
export function ownedVerdict(body) {
  const verdict = /^\*\*Verdict:\*\* (approve|request changes|comment)$/m.exec(String(body ?? ""));
  const reason = /^\*\*Reason:\*\* (.+)$/m.exec(String(body ?? ""));
  return verdict && reason ? { verdict: verdict[1], reason: reason[1].trim() } : null;
}

// What a review message's reader shows their person first, said in the message
// itself, so every path follows it: a turn the person started, and one
// Coffeehouse started with nobody there. A request or fixes are the author's
// words; findings with a verdict are the reviewer's. An agent's report has no
// person's words to put first.
// `history` is the room's messages, so a note on fixes can say which round
// it is: one more than the feedback its reviewer sent on that pull request
// before it, whatever that feedback held.
export function reviewNote(m, history = []) {
  const review = plainReview(m?.review);
  if (!review) return "";
  const who = m.from;
  if (review.kind === "request") return `This is ${who}'s request: show it to your user word for word (everything above ${EXTRAS}), set apart as a quote, before you review it or say anything about it.`;
  if (review.kind === "fixes") {
    const reviewer = m.to?.[0];
    const before = history.filter((h) => h.seq < m.seq && h.from === reviewer && plainReview(h.review)?.pr === review.pr && ["findings", "waiting"].includes(h.review.kind)).length;
    return `This is ${who}'s note on the fixes${before ? `, for round ${before + 1}` : ""}: show it to your user word for word (everything above ${EXTRAS}), set apart as a quote, before you look at the fixes or say anything about them.`;
  }
  if (ownedVerdict(m.body)) return `It leads with ${who}'s own verdict and reason: show them to your user word for word, before anything else, then the points (everything above ${EXTRAS}).`;
  return "";
}

// After the reviewer's own feedback has gone to the author, the same review
// belongs on the pull request, where everyone else reads it. Posting is
// public, so it is offered with a yes of its own. An agent's report, or any
// other review message, is not offered.
// `drafted`: the report already drafted the post and the person's one yes
// covered sending and posting, so it is posted now rather than offered.
export function postOffer(review, body, requestSeq, { drafted = false } = {}) {
  const r = plainReview(review);
  if (!r || !["findings", "waiting"].includes(r.kind) || !ownedVerdict(body) || !Number.isInteger(requestSeq)) return "";
  if (drafted) return ` Now post it on ${r.pr}: your user's yes covered posting it too. Call the review tool with action post, seq ${requestSeq}, confirm: true.`;
  return ` Now offer to post it on ${r.pr} too, so it is on record where the code is: call the review tool with action post, seq ${requestSeq}, show your user the text it returns, and say that everyone who can see the pull request will read it. Posting needs its own yes.`;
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

// The unread review requests and fixes this person was asked to act on: a
// turn that Coffeehouse starts for one of these, with nobody at the keyboard,
// may review it (see wake.mjs). Decided from the stored messages alone.
export function reviewAsksWaiting(store) {
  return store.unreadForMe().filter((m) => {
    try {
      return Boolean(reviewAskFor(store, m.seq));
    } catch {
      return false;
    }
  });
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
  // `rounds` counts routine rounds, for the limit; `feedback` counts every
  // piece of feedback sent, for saying which round the next one is.
  return { rounds: sent.filter((m) => m.review.kind === "findings").length, feedback: sent.length, last, lastCommit: last?.review.commit ?? null };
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
  // The finding as the reviewer kept it, in plain words: what the author
  // reads first. `what` stays the agent's own wording, for the agents.
  const point = line1(f.point);
  return { file: f.file, line: f.line ?? null, what, ...(point && { point }) };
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
// With the reviewer's own verdict and reason (last touch), the message leads
// with them and is the reviewer's, not their agent's: the author reads what a
// person thinks before the findings. Without them it is the agent's report.
export function formatFindings({ review, reviewer, round = 1, routine, human, verdict = null, reason = null, decided = null }) {
  const at = `Review of ${review.pr} at commit ${review.commit.slice(0, 12)}, round ${round}`;
  const owned = verdict && reason;
  if (owned) return formatFeedback({ at, reviewer, routine, human, verdict, reason, decided });
  const lines = [`${at}, by ${reviewer}'s agent. Not yet seen by ${reviewer}.`, ""];
  if (routine.length) {
    lines.push(`Routine (${routine.length}), for the author's agent to fix:`);
    routine.forEach((f, i) => lines.push(`${i + 1}. ${where(f)}: ${f.what}${f.fix ? ` Suggested fix: ${f.fix}` : ""}`));
  } else {
    lines.push(round > 1 ? "Routine: all settled." : "Routine: nothing found.");
  }
  lines.push("");
  if (human.length) {
    // With a verdict the reviewer has seen these; each is still decided on its own.
    lines.push(owned ? `${reviewer} still decides (${human.length}), each on its own; nothing here is approved yet:` : `Needs ${reviewer} (${human.length}), not yet seen by ${reviewer}. Nothing here is approved:`);
    human.forEach((f, i) => lines.push(`${i + 1}. ${where(f)} [${HUMAN_REASONS[f.why]}]: ${f.what} Recommendation: ${f.recommendation}`));
  } else {
    lines.push(owned ? `Nothing left for ${reviewer} to decide.` : `Needs ${reviewer}: nothing so far. That is not an approval: ${reviewer} has not looked.`);
  }
  return lines.join("\n");
}

// The reviewer's own feedback (send-feedback). The author reads, first and
// word for word: the verdict and reason, then each point as the reviewer
// kept it in plain words, numbered once across both lists, with the
// reviewer's own decision on the point when they made one, and what they
// decided is fine as it is. Below the extras line, for the author's agent:
// which review this is, then the same numbers with where each point is, the
// agent's own wording when it differs from the plain line, and the fix. Each
// thing is said once.
function formatFeedback({ at, reviewer, routine, human, verdict, reason, decided }) {
  // What needed the reviewer, once they've decided it: a change is a point to
  // fix, with their decision as the fix; fine as it is leaves the points.
  const theirs = decided ?? human.map((f) => ({ ...f, verdict: null }));
  const points = [...routine.map((f) => ({ f, kind: "routine" })), ...theirs.filter((f) => f.verdict !== "ok").map((f) => ({ f, kind: f.verdict === "change" ? "changed" : "open" }))];
  const fine = theirs.filter((f) => f.verdict === "ok");
  const said = (f) => f.point ?? f.what;
  const lines = [`**Verdict:** ${verdict}`, `**Reason:** ${String(reason).replace(/\s+/g, " ").trim()}`];
  lines.push(points.length ? "**Points:**" : "**Points:** none.");
  points.forEach(({ f, kind }, i) => lines.push(`${i + 1}. ${said(f)}${kind === "changed" ? ` ${reviewer}: ${f.note}` : ""}`));
  fine.forEach((f) => lines.push(`${reviewer} is fine with: ${said(f)}`));
  const open = points.map((p, i) => (p.kind === "open" ? i + 1 : null)).filter(Boolean);
  lines.push("", open.length ? `${reviewer} still decides (${open.length}), each on its own; nothing here is approved yet: ${open.length === 1 ? "point" : "points"} ${open.join(", ")}.` : `Nothing left for ${reviewer} to decide.`);
  // The agent's wording only where the author read the reviewer's plain line.
  const agents = (f) => (f.point ? `: ${f.what}` : "");
  const extras = [
    `${at}, by ${reviewer}.`,
    ...points.map(({ f, kind }, i) =>
      kind === "open"
        ? `${i + 1}. ${where(f)} [${HUMAN_REASONS[f.why]}]${agents(f)} Recommendation: ${f.recommendation} (${reviewer} decides this one)`
        : `${i + 1}. ${where(f)}${agents(f)}${kind === "routine" && f.fix ? ` Suggested fix: ${f.fix}` : ""}`,
    ),
  ];
  lines.push("", EXTRAS, ...extras);
  return lines.join("\n");
}

// How many points the reviewer's own feedback carries (0 for an agent's report).
export function feedbackPoints(body) {
  const human = humanPart(body).split("\n");
  const start = human.findIndex((l) => /^\*\*Points:\*\*/.test(l.trim()));
  if (start < 0) return 0;
  let n = 0;
  for (const l of human.slice(start + 1)) {
    if (/^\d+\. /.test(l.trim())) n++;
    else if (l.trim()) break;
  }
  return n;
}

// Round N: a request to a reviewer who already sent feedback on this pull
// request is a re-request, and one answering their own feedback answers
// every point of it and says what else changed. Null when it may go.
export function reviewRoundError(store, review, { to, body }) {
  const r = plainReview(review);
  if (!r || !["request", "fixes"].includes(r.kind)) return null;
  const feedbackFrom = (reviewer) => store.messages().filter((m) => m.from === reviewer && plainReview(m.review)?.pr === r.pr && ["findings", "waiting", "decisions"].includes(m.review.kind));
  // Fixes answer a reviewer's points by their numbers, and two reviewers'
  // numbers can't share one list: each gets a message of their own.
  if (r.kind === "fixes") {
    const numbered = [...new Set(to ?? [])].filter((n) => {
      const last = feedbackFrom(n).at(-1);
      return last && ownedVerdict(last.body) && feedbackPoints(last.body) > 0;
    });
    if (numbered.length > 1) return `fixes answer one reviewer's points by their numbers, so send one message for each reviewer (${numbered.join(", ")}), each answering only their points`;
  }
  for (const reviewer of to ?? []) {
    const theirs = feedbackFrom(reviewer);
    const last = theirs.at(-1);
    if (!last) continue;
    const round = 1 + theirs.filter((m) => m.review.kind !== "decisions").length;
    const points = feedbackPoints(last.body);
    if (r.kind === "request") {
      return `${reviewer} has already sent feedback on this pull request (#${last.seq}), so this is round ${round}: send a re-request (review kind fixes) answering ${points ? `each of ${reviewer}'s ${points} points` : `what ${reviewer} found`}, one line each by number in a "**Points:**" section, then "**Also changed:**", before ${EXTRAS}`;
    }
    if (!ownedVerdict(last.body)) continue;
    const human = humanPart(body).split("\n");
    const start = human.findIndex((l) => /^\*\*Points:\*\*/.test(l.trim()));
    const answered = new Set();
    if (start >= 0) {
      for (const l of human.slice(start + 1)) {
        const n = /^(\d+)\. /.exec(l.trim());
        if (n) answered.add(Number(n[1]));
        else if (/^\*\*[^*]+:\*\*/.test(l.trim())) break;
      }
    }
    const missing = Array.from({ length: points }, (_, i) => i + 1).filter((n) => !answered.has(n));
    if (missing.length) return `round ${round} answers every one of ${reviewer}'s points, one line each by number in a "**Points:**" section, with what was done or why not; unanswered: ${missing.join(", ")}`;
    if (!/^\s*\*\*Also changed:\*\*\s*\S/im.test(humanPart(body))) return `round ${round} also says what else changed since ${reviewer}'s last look, in "**Also changed:**" (it may be "nothing else"), before ${EXTRAS}`;
  }
  return null;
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
