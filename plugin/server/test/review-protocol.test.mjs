// The review request as a fixed protocol: the first message to a reviewer
// carries the author's request in named sections, so any agent that sends one
// gives the reviewer the same things to read, and the reviewer reads them
// before anything else.

import assert from "node:assert/strict";
import { test } from "node:test";
import { REQUEST_SECTIONS, feedbackPoints, formatFindings, ownedVerdict, postOffer, requestSections, reviewNote, reviewRoundError, reviewSendError, splitFindings } from "../src/review.mjs";
import { reviewRecord } from "../src/review-post.mjs";
import { startServer } from "./session.mjs";
import { reviewRoom } from "./review-room.mjs";

const REVIEW = { pr: "https://github.com/acme/app/pull/12", commit: "a".repeat(40), kind: "request", branch: "fix/greeting", base: "main" };

export const REQUEST_BODY = [
  "Greet people by name",
  "",
  "**Why:** the greeting was the same for everyone, so people couldn't tell it was meant for them.",
  "**What changed:** greet() takes a name and says it.",
  "**What to look at:** is an empty name handled? I wasn't sure what to show then.",
  "**How to try it:** node -e \"import('./app.js').then(m => console.log(m.greet('Sam')))\"",
  "**Tested:** by hand with two names; not with an empty one.",
  "**Out of scope:** translations.",
].join("\n");

test("the request's sections are named, three of them required", () => {
  assert.deepEqual(REQUEST_SECTIONS.required, ["Why", "What changed", "What to look at"]);
  assert.deepEqual(REQUEST_SECTIONS.optional, ["How to try it", "Tested", "Out of scope"]);
});

test("a request's sections are read from its labelled lines, a section running on until the next label", () => {
  const body = REQUEST_BODY.replace("**Tested:** by hand with two names; not with an empty one.", "**Tested:** by hand with two names.\nNot with an empty one.");
  const s = requestSections(body);
  assert.equal(s["Why"], "the greeting was the same for everyone, so people couldn't tell it was meant for them.");
  assert.equal(s["What to look at"], "is an empty name handled? I wasn't sure what to show then.");
  assert.equal(s["Tested"], "by hand with two names.\nNot with an empty one.");
  assert.equal(s["Out of scope"], "translations.");
  assert.deepEqual(requestSections("Please review PR 12"), {}, "an older request has no sections");
  assert.equal(requestSections("**why:** lower case counts too")["Why"], "lower case counts too");
});

test("a review request without the required sections is refused, naming what is missing and who knows it", () => {
  const ask = { kind: "ask", to: ["Sam"] };
  assert.equal(reviewSendError(REVIEW, { ...ask, body: REQUEST_BODY }), null);
  const why = reviewSendError(REVIEW, { ...ask, body: "Please review PR 12" });
  assert.match(why, /Why, What changed, What to look at/);
  assert.match(why, /ask your user/i);
  const empty = REQUEST_BODY.replace("**Why:** the greeting was the same for everyone, so people couldn't tell it was meant for them.", "**Why:**");
  assert.match(reviewSendError(REVIEW, { ...ask, body: empty }), /missing: Why\b/);
  const noOptional = REQUEST_BODY.split("\n").slice(0, 5).join("\n");
  assert.equal(reviewSendError(REVIEW, { ...ask, body: noOptional }), null, "the optional sections may be left out");
});

test("only the first request carries the protocol: findings and fixes are not held to it", () => {
  assert.equal(reviewSendError({ ...REVIEW, kind: "findings" }, { kind: "answer", reply_to: 4, body: "Found two things." }), null);
  assert.equal(reviewSendError({ ...REVIEW, kind: "fixes" }, { kind: "ask", to: ["Sam"], body: "Fixed 1 and 2." }), null);
});

test("checking out a request shows the author's request first, to be shown to the person before anything found", async () => {
  const room = reviewRoom();
  room.store.appendMessage({ seq: 2, ts: Date.now(), from: "Alex", kind: "ask", body: REQUEST_BODY, to: ["Sam"], review: room.review });
  const s = await startServer({ home: room.home, cwd: room.folder, client: { name: "claude-code", version: "2.1.0" } });
  try {
    const out = await s.call("review", { action: "checkout", seq: 2 });
    assert.equal(out.isError, false);
    const first = out.text.indexOf("The author's request");
    assert.ok(first >= 0 && first < out.text.indexOf("Checked out"), "the request comes before the checkout details");
    assert.match(out.text, /show it to your user first, word for word/i);
    assert.match(out.text, /\*\*What to look at:\*\* is an empty name handled\?/);
    // An older request, with no sections, is still shown first, as it is.
    const older = await s.call("review", { action: "checkout", seq: 1 });
    assert.ok(older.text.indexOf("Please review PR 12") < older.text.indexOf("Checked out"));
  } finally {
    await s.client.close();
  }
});

// Last touch: what goes back to the author leads with the reviewer's own
// verdict and reason, so the author reads what a person thinks first.

const FOUND = splitFindings({
  routine: [{ file: "app.js", line: 1, what: "an empty name prints a trailing space", fix: "fall back to 'there'" }],
  human: [{ file: "app.js", what: "the greeting changes for everyone", why: "behaviour", recommendation: "fine as it is" }],
});

test("findings sent with the reviewer's verdict and reason lead with them, as the reviewer's own", () => {
  const body = formatFindings({ review: REVIEW, reviewer: "Sam", round: 1, ...FOUND, verdict: "request changes", reason: "the empty name needs handling before this ships" });
  const lines = body.split("\n");
  assert.match(lines[0], /^Review of https:\/\/github\.com\/acme\/app\/pull\/12 at commit a{12}, round 1, by Sam\.$/);
  assert.equal(lines[1], "**Verdict:** request changes");
  assert.equal(lines[2], "**Reason:** the empty name needs handling before this ships");
  assert.ok(body.indexOf("**Verdict:**") < body.indexOf("**Points:**"), "the verdict comes before the findings");
  assert.doesNotMatch(lines[0], /agent|Not yet seen/);
  // Without them, the agent's report reads as it always has.
  assert.match(formatFindings({ review: REVIEW, reviewer: "Sam", round: 1, ...FOUND }), /^Review of .* by Sam's agent\. Not yet seen by Sam\./);
});

test("the report takes the reviewer's verdict only with their reason, in their words", async () => {
  const room = reviewRoom();
  const s = await startServer({ home: room.home, cwd: room.folder, client: { name: "claude-code", version: "2.1.0" } });
  const routine = [{ file: "app.js", line: 1, what: "an empty name prints a trailing space" }];
  try {
    const noReason = await s.call("review", { action: "report", seq: 1, routine, verdict: "request changes" });
    assert.equal(noReason.isError, true);
    assert.match(noReason.text, /reason/);
    const noVerdict = await s.call("review", { action: "report", seq: 1, routine, reason: "needs work" });
    assert.equal(noVerdict.isError, true);
    const owned = await s.call("review", { action: "report", seq: 1, routine, verdict: "request changes", reason: "the empty name needs handling" });
    assert.equal(owned.isError, false);
    assert.match(owned.text, /\*\*Verdict:\*\* request changes\n\*\*Reason:\*\* the empty name needs handling/);
  } finally {
    await s.client.close();
  }
});

test("findings that carry the reviewer's verdict never say the reviewer hasn't looked", () => {
  const owned = { review: REVIEW, reviewer: "Sam", round: 1, verdict: "request changes", reason: "the empty name needs handling" };
  const none = formatFindings({ ...owned, ...splitFindings({ routine: [{ file: "app.js", what: "an empty name prints a trailing space" }] }) });
  assert.doesNotMatch(none, /has not looked|not yet seen/i);
  assert.match(none, /Nothing left for Sam to decide\./);
  const some = formatFindings({ ...owned, ...FOUND });
  assert.doesNotMatch(some, /has not looked|not yet seen/i);
  assert.match(some, /Sam still decides \(1\), each on its own; nothing here is approved yet:/);
});

// Every path follows the pieces, a turn Coffeehouse started included: the
// message itself tells the reading agent what its person sees first, so no
// prompt has to carry it.

test("a findings message's own verdict and reason are read from it; an agent's report has none", () => {
  const owned = formatFindings({ review: REVIEW, reviewer: "Sam", round: 1, ...FOUND, verdict: "approve", reason: "covers every case" });
  assert.deepEqual(ownedVerdict(owned), { verdict: "approve", reason: "covers every case" });
  assert.equal(ownedVerdict(formatFindings({ review: REVIEW, reviewer: "Sam", round: 1, ...FOUND })), null);
});

test("a review message tells its reader what to show their person first", () => {
  const request = { from: "Alex", review: REVIEW, body: REQUEST_BODY };
  assert.match(reviewNote(request), /Alex's request: show it to your user word for word.*before/);
  assert.match(reviewNote({ ...request, review: { ...REVIEW, kind: "fixes" } }), /Alex's note on the fixes: show it to your user word for word.*before/);
  const owned = formatFindings({ review: REVIEW, reviewer: "Sam", round: 1, ...FOUND, verdict: "approve", reason: "covers every case" });
  assert.match(reviewNote({ from: "Sam", review: { ...REVIEW, kind: "findings" }, body: owned }), /Sam's own verdict and reason: show them to your user word for word, before anything else/);
  assert.equal(reviewNote({ from: "Sam", review: { ...REVIEW, kind: "findings" }, body: "Review of ... by Sam's agent." }), "", "an agent's report has no person's words to put first");
  assert.equal(reviewNote({ from: "Sam", body: "hello" }), "");
});

test("the inbox carries that note under the review message's label", async () => {
  const room = reviewRoom();
  const s = await startServer({ home: room.home, cwd: room.folder, client: { name: "claude-code", version: "2.1.0" } });
  try {
    const out = await s.call("inbox");
    assert.match(out.text, /\[review request: [^\]]+\]\n.*request: show it to your user word for word/);
  } finally {
    await s.client.close();
  }
});

test("checking out fixes names them as the author's note on the fixes, and says which round it is", async () => {
  const room = reviewRoom();
  const s = await startServer({ home: room.home, cwd: room.folder, client: { name: "claude-code", version: "2.1.0" } });
  try {
    await s.call("review", { action: "report", seq: 1, routine: [{ file: "app.js", what: "an empty name prints a trailing space" }], verdict: "request changes", reason: "the empty name" });
    // The reviewer's findings went out as #2; the author's fixes come back as #3.
    room.store.appendMessage({ seq: 2, ts: Date.now(), from: "Sam", kind: "answer", reply_to: 1, body: "findings", review: { ...room.review, kind: "findings" } });
    room.store.appendMessage({ seq: 3, ts: Date.now(), from: "Rushabh", kind: "ask", to: ["Sam"], body: "1. Fixed: empty names say hi there.", review: { ...room.review, kind: "fixes" } });
    const out = await s.call("review", { action: "checkout", seq: 3 });
    assert.match(out.text, /The author's note on the fixes \(#3, from Rushabh\)/);
    assert.match(out.text, /round 2 \(message #3\)/);
  } finally {
    await s.client.close();
  }
});

test("a report without the reviewer's verdict is the agent's: it says not to send it as it is", async () => {
  const room = reviewRoom();
  const s = await startServer({ home: room.home, cwd: room.folder, client: { name: "claude-code", version: "2.1.0" } });
  try {
    const out = await s.call("review", { action: "report", seq: 1, routine: [{ file: "app.js", what: "an empty name prints a trailing space" }] });
    assert.equal(out.isError, false);
    assert.match(out.text, /not yet your user's/);
    assert.match(out.text, /ask for their verdict and reason/);
    assert.doesNotMatch(out.text, /^Send this to/);
  } finally {
    await s.client.close();
  }
});

// Sending feedback puts it in two places: the room, for the author's agent to
// act on, and the pull request, the record everyone else reads.

test("what goes on the pull request leads with the reviewer's own verdict and reason", () => {
  const room = reviewRoom();
  const body = formatFindings({ review: room.review, reviewer: "Sam", round: 1, ...FOUND, verdict: "request changes", reason: "the empty name needs handling" });
  room.store.appendMessage({ seq: 2, ts: Date.now(), from: "Sam", kind: "answer", reply_to: 1, body, to: ["Rushabh"], review: { ...room.review, kind: "findings" } });
  const record = reviewRecord(room.store, room.review.pr, "Sam");
  assert.equal(record.decided, true);
  assert.match(record.body, /^\*\*Verdict:\*\* request changes\n\*\*Reason:\*\* the empty name needs handling\n/);
  assert.doesNotMatch(record.body, /has not decided anything|before Sam had seen it/);
  assert.match(record.body, /Reviewed through Coffeehouse\.$/);
});

test("once the reviewer's own feedback is sent, the agent is told to offer it for the pull request too", () => {
  const owned = formatFindings({ review: REVIEW, reviewer: "Sam", round: 1, ...FOUND, verdict: "approve", reason: "covers every case" });
  const offer = postOffer({ ...REVIEW, kind: "findings" }, owned, 3);
  assert.match(offer, /offer to post it on https:\/\/github\.com\/acme\/app\/pull\/12/);
  assert.match(offer, /action post, seq 3/);
  assert.match(offer, /its own yes/);
  assert.equal(postOffer({ ...REVIEW, kind: "findings" }, "Review of ... by Sam's agent.", 3), "", "an agent's report isn't offered");
  assert.equal(postOffer({ ...REVIEW, kind: "request" }, REQUEST_BODY, null), "");
});

// Human first: every PR message opens with the part the other person reads
// word for word, and keeps what the agents act on below "**Agent extras:**".

test("a request's required sections come before the agent extras", () => {
  const ask = { kind: "ask", to: ["Sam"] };
  const ordered = "**Why:** names.\n**What changed:** greet takes one.\n**What to look at:** the empty name.\n\n**Agent extras:**\n**How to try it:** node --test";
  assert.equal(reviewSendError(REVIEW, { ...ask, body: ordered }), null);
  const buried = "**Why:** names.\n**What changed:** greet takes one.\n\n**Agent extras:**\n**What to look at:** the empty name.";
  assert.match(reviewSendError(REVIEW, { ...ask, body: buried }), /What to look at.*before \*\*Agent extras:\*\*/);
});

test("the reviewer's feedback puts the verdict, reason and points first, and the details for the agents after", () => {
  const body = formatFindings({ review: REVIEW, reviewer: "Sam", round: 1, ...FOUND, verdict: "request changes", reason: "the empty name" });
  const [human, extras] = body.split("**Agent extras:**");
  assert.ok(extras, "it has an agent extras part");
  assert.match(human, /\*\*Verdict:\*\* request changes\n\*\*Reason:\*\* the empty name\n\*\*Points:\*\*\n1\. an empty name prints a trailing space\n2\. the greeting changes for everyone/);
  assert.doesNotMatch(human, /app\.js|Suggested fix|Recommendation/, "file names and fixes are for the agents");
  assert.match(extras, /1\. app\.js:1: an empty name prints a trailing space Suggested fix: fall back to 'there'/);
  assert.match(extras, /2\. app\.js \[behaviour change\]: the greeting changes for everyone Recommendation: fine as it is/);
  assert.equal(feedbackPoints(body), 2);
  assert.equal(feedbackPoints("Review of ... by Sam's agent."), 0);
});

test("a review message's note says to show the part above the agent extras", () => {
  assert.match(reviewNote({ from: "Alex", review: REVIEW, body: REQUEST_BODY }), /everything above \*\*Agent extras:\*\*/);
});

// One command for every round: a request after the reviewer's feedback is
// round N, and round N answers every one of their points.

function feedbackRoom() {
  const room = reviewRoom({ me: "Rushabh" });
  const body = formatFindings({ review: room.review, reviewer: "Sam", round: 1, ...FOUND, verdict: "request changes", reason: "the empty name" });
  room.store.appendMessage({ seq: 2, ts: Date.now(), from: "Sam", kind: "answer", reply_to: 1, to: ["Rushabh"], body, review: { ...room.review, kind: "findings" } });
  return room;
}
const ROUND_N = "**Points:**\n1. Fixed: empty names say hi there.\n2. Not changed: everyone should be greeted by name now.\n**Also changed:** nothing else.";

test("asking a reviewer who already sent feedback on this pull request for a first review is refused: it is round N", () => {
  const { store, review } = feedbackRoom();
  const why = reviewRoundError(store, review, { to: ["Sam"], body: REQUEST_BODY });
  assert.match(why, /round 2/);
  assert.match(why, /answer(?:ing)? each of Sam's 2 points/);
  assert.equal(reviewRoundError(store, review, { to: ["Maya"], body: REQUEST_BODY }), null, "a new reviewer gets a first review");
});

test("round N answers every one of the reviewer's points, and says what else changed", () => {
  const { store, review } = feedbackRoom();
  const fixes = { ...review, kind: "fixes" };
  assert.equal(reviewRoundError(store, fixes, { to: ["Sam"], body: ROUND_N }), null);
  assert.match(reviewRoundError(store, fixes, { to: ["Sam"], body: ROUND_N.replace("2. Not changed: everyone should be greeted by name now.\n", "") }), /unanswered: 2/);
  assert.match(reviewRoundError(store, fixes, { to: ["Sam"], body: ROUND_N.replace("**Also changed:** nothing else.", "") }), /Also changed/);
});

// Last touch with the reviewer's own decisions on what needed them: a
// change becomes a point to fix, with their decision as the fix; "fine as it
// is" leaves the points. Nothing they've decided is shown as still theirs.

test("decisions given with the verdict turn each needs-a-person item into a point to fix, or drop it as fine", async () => {
  const room = reviewRoom();
  const s = await startServer({ home: room.home, cwd: room.folder, client: { name: "claude-code", version: "2.1.0" } });
  const human = [
    { file: "app.js", what: "no name crashes", why: "behaviour", recommendation: "fail clearly" },
    { file: "app.js", what: "an empty name prints a trailing space", why: "behaviour", recommendation: "keep it" },
  ];
  try {
    const partial = await s.call("review", { action: "report", seq: 1, human, verdict: "request changes", reason: "fail clearly", decisions: [{ item: 1, verdict: "change", note: "fail with a clear message" }] });
    assert.equal(partial.isError, true);
    assert.match(partial.text, /no decision yet for item 2/);
    const out = await s.call("review", { action: "report", seq: 1, human, verdict: "request changes", reason: "fail clearly", decisions: [{ item: 1, verdict: "change", note: "fail with a clear message" }, { item: 2, verdict: "ok" }] });
    assert.equal(out.isError, false);
    const body = out.text.slice(out.text.indexOf("Review of"));
    const [top, extras] = body.split("**Agent extras:**");
    assert.match(top, /\*\*Points:\*\*\n1\. no name crashes\n/);
    assert.doesNotMatch(top, /trailing space/, "a point decided fine as it is isn't one to fix");
    assert.match(top, /Nothing left for Sam to decide\./);
    assert.match(extras, /1\. app\.js: no name crashes Sam decided: change it: fail with a clear message/);
    assert.match(extras, /Fine as it is, Sam decided: app\.js: an empty name prints a trailing space/);
    assert.doesNotMatch(body, /decides this one|still decides/);
  } finally {
    await s.client.close();
  }
});

test("what's left for the reviewer is said in the human-first part, and an empty agents' part is left out", () => {
  const none = formatFindings({ review: REVIEW, reviewer: "Sam", round: 2, ...splitFindings({}), verdict: "approve", reason: "both fixes are in" });
  assert.match(none, /\*\*Points:\*\* none\.\n\nNothing left for Sam to decide\.$/);
  assert.doesNotMatch(none, /Agent extras/);
  const some = formatFindings({ review: REVIEW, reviewer: "Sam", round: 1, ...FOUND, verdict: "request changes", reason: "the empty name" });
  const [top, extras] = some.split("**Agent extras:**");
  assert.match(top, /Sam still decides \(1\), each on its own; nothing here is approved yet: point 2\./);
  assert.doesNotMatch(extras, /still decides|Nothing left/);
});
