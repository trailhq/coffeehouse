// Auto and manual (/coffeehouse:mode): who is in which, what auto covers, and
// what never goes without the person. The judgement of a send in Claude Code
// is in plugin/hooks/one-yes.ts (plugin/tests/one-yes.test.ts).

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { newKey } from "../src/crypto.mjs";
import { needsYou } from "../src/inbox.mjs";
import { encodeInvite } from "../src/invite.mjs";
import { addOkay, answersHere, asksToAnswer, clearSentForYou, decides, decisionWaiting, isAbout, looksSecret, modeOf, noteSentForYou, okayFor, okays, passedOn, returnOkay, sentForYou, setAnswerHere, setMode, takeOkay } from "../src/mode.mjs";
import { Store, saveShare, settings, updateSettings } from "../src/store.mjs";

const HOOK = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "hooks", "check-inbox.mjs");
const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
const DAY = 24 * 60 * 60 * 1000;

function room({ published = false, repo = published, saved = {} } = {}) {
  const userHome = tmp("coffeehouse-mode-home-");
  const home = path.join(userHome, ".coffeehouse");
  const folder = tmp("coffeehouse-mode-proj-");
  const store = new Store(home, folder);
  const creds = { relayUrl: "http://127.0.0.1:9", room: "r1", token: "t", key: newKey() };
  if (repo) execFileSync("git", ["init", "-q", folder]);
  store.saveRoom({ ...creds, name: "Alex", member: "m".repeat(43), ...saved });
  if (published) fs.writeFileSync(path.join(folder, ".coffeehouse.json"), JSON.stringify({ invite: encodeInvite(creds) }));
  return { userHome, home, folder, store };
}
const ask = (seq, extra = {}) => ({ seq, ts: Date.now(), from: "Priya", kind: "ask", body: `question ${seq}`, to: ["Alex"], ...extra });
const mine = (seq, extra = {}) => ({ seq, ts: Date.now(), from: "Alex", kind: "answer", body: "x", to: ["Priya"], ...extra });
function hook(r, event, args = [], input = {}) {
  const out = execFileSync(process.execPath, [HOOK, event, ...args], { input: JSON.stringify({ cwd: r.folder, session_id: "s1", ...input }), cwd: r.folder, env: { PATH: process.env.PATH, HOME: r.userHome } }).toString();
  return out ? JSON.parse(out) : null;
}

test("nobody is in auto without choosing it, whatever the older switch said", () => {
  const { home, store } = room();
  assert.equal(modeOf(settings(home)), null);
  assert.equal(answersHere(settings(home), store), false);
  updateSettings(home, { autoAnswer: true });
  assert.equal(modeOf(settings(home)), null, "someone updating is asked, not switched");
  assert.equal(answersHere(settings(home), store), true, "what they had turned on keeps working");
  assert.deepEqual(asksToAnswer(store, settings(home)), [], "and covers no more than it did");
});

test("a mode writes the older switch too, and an older plugin turning that off takes auto off", () => {
  const { home } = room();
  setMode(home, "auto");
  assert.equal(settings(home).autoAnswer, true);
  updateSettings(home, { autoAnswer: false });
  assert.equal(modeOf(settings(home)), "manual");
  setMode(home, "manual");
  assert.deepEqual([modeOf(settings(home)), settings(home).autoAnswer], ["manual", false]);
  assert.throws(() => setMode(home, "always"));
});

test("where a repo publishes the coffeehouse, answers wait even in auto, until the person says otherwise", () => {
  const { home, store } = room({ published: true });
  setMode(home, "auto");
  assert.equal(answersHere(settings(home), store), false);
  setAnswerHere(home, "r1", true);
  assert.equal(answersHere(settings(home), store), true);
  setAnswerHere(home, "r1", false);
  assert.equal(answersHere(settings(home), store), false);
  const before = room({ published: true });
  updateSettings(before.home, { autoAnswer: true });
  setMode(before.home, "auto");
  assert.equal(answersHere(settings(before.home), before.store), true, "answered there before: choosing auto takes nothing away");
});

// What /start saves (tools/start-join.mjs, the start tool): the choice to list it for
// the repo's clones, and the listing once the relay took it.
test("a coffeehouse made with /start isn't published, in a folder with no repo or in one", () => {
  for (const repo of [false, true]) {
    const { home, store, folder } = room({ repo, saved: { creator: true, repoShare: true, ...(repo && { registered: ["abc:public"] }) } });
    setMode(home, "auto");
    assert.equal(answersHere(settings(home), store), true, "Alex's answers go");
    assert.equal(fs.existsSync(path.join(folder, ".coffeehouse.json")), false);
  }
  // Sharing it with the repo saves its invite there: from then on it is.
  const shared = room({ published: true, saved: { creator: true, repoShare: true } });
  setMode(shared.home, "auto");
  assert.equal(answersHere(settings(shared.home), shared.store), false);
  // A repo that publishes another coffeehouse doesn't publish this one.
  const other = room({ published: true });
  other.store.saveRoom({ ...other.store.room(), room: "r2" });
  setMode(other.home, "auto");
  assert.equal(answersHere(settings(other.home), other.store), true);
});

// A scheduled task's session is never woken, and can't answer by reading the
// inbox itself; the person's own session still gets the question.
test("with nobody at a session, it claims no wake and answers nothing, and the person's own session still can", () => {
  const r = room();
  setMode(r.home, "auto");
  r.store.appendMessage(ask(5));
  hook(r, "session", [], { session_id: "sched", source: "startup" });
  hook(r, "heard", ["scheduled-trigger", "-", "sched"]);
  const answer = JSON.stringify({ kind: "answer", reply_to: 5, body: "Staging." });
  assert.deepEqual(hook(r, "wake", ["5", "rules", "sched"]), { claimed: false, review: false });
  const refused = hook(r, "sendcheck", [answer, "sched"]);
  assert.deepEqual([refused.open, refused.answers, refused.nobody], [true, false, true]);
  assert.equal(hook(r, "sendcheck", [answer, "mine"]).answers, true);
  assert.deepEqual(hook(r, "wake", ["5", "rules", "mine"]), { claimed: true, review: false });
  // Once the person types in it, it is theirs like any other.
  hook(r, "heard", ["composer", "-", "sched"]);
  assert.equal(hook(r, "sendcheck", [answer, "sched"]).answers, true);
});

test("a yes given ahead is crossed off once, and comes back as it was when its send was refused", () => {
  const { store } = room();
  addOkay(store, { to: ["Priya"], about: "PR 7" }, Date.now() - DAY);
  addOkay(store, { to: ["Sam"], about: "PR 8" });
  const [first] = okays(store);
  assert.deepEqual(takeOkay(store, first.at), first);
  assert.equal(takeOkay(store, first.at), null, "another session finds it used");
  assert.deepEqual(okays(store).map((o) => o.about), ["PR 8"]);
  returnOkay(store, first);
  assert.deepEqual(okays(store).map((o) => [o.about, o.at]).sort(), [["PR 7", first.at], ["PR 8", okays(store).find((o) => o.about === "PR 8").at]]);
});

test("a yes given ahead never covers a decision that waits for the person", () => {
  const r = room();
  setMode(r.home, "auto");
  addOkay(r.store, { to: ["Riley"], about: "PR 5" });
  const check = (send) => hook(r, "sendcheck", [JSON.stringify(send)]);
  const ready = { kind: "tell", to: ["Riley"], body: "PR 5 is ready." };
  const granted = { kind: "tell", to: ["Riley"], body: "PR 5 is ready, and access is granted." };
  r.store.appendMessage(mine(1, { kind: "tell", to: ["Riley"] }));
  assert.ok(check(granted).okay, "nobody is waiting for a decision");
  r.store.appendMessage(ask(2, { from: "Riley", body: "Can I have access to the production database?" }));
  assert.ok(check(ready).okay, "a plain message still goes");
  assert.equal(check(granted).okay, null, "not words that decide something");
  assert.equal(check({ kind: "answer", reply_to: 2, body: "PR 5 is ready." }).okay, null, "nor any answer to a question");
  r.store.appendMessage(mine(3, { to: ["Riley"], reply_to: 2, passed: true }));
  assert.equal(check(ready).okay, null, "nor anything to them once it is with the person");
  assert.deepEqual(check(granted).waiting, { seq: 2, from: "Riley" });
  assert.equal(check({ ...ready, body: "Tests are green." }).waiting, null);
  assert.equal(decisionWaiting(r.store, ["Priya"]), null);
  assert.equal(decides("Yes, granted."), true);
});

test("the check on a send says when the room it names is the one the person is in", () => {
  const r = room();
  setMode(r.home, "auto");
  const here = (send) => hook(r, "sendcheck", [JSON.stringify({ kind: "tell", to: ["Riley"], body: "Done.", ...send })]).here;
  assert.equal(here({ room: "main" }), true);
  assert.equal(here({ room: "#main" }), true);
  assert.equal(here({ room: "pricing" }), undefined);
  assert.equal(here({ room: "main", house: "other" }), undefined);
  assert.equal(here({}), undefined);
});

test("the module's list of what looks like a credential is the server's", () => {
  const list = (file) => /const SECRETS = \[[\s\S]*?\n\]/.exec(fs.readFileSync(path.join(path.dirname(HOOK), file), "utf8"))[0];
  assert.equal(list("one-yes.ts"), list("../server/src/mode.mjs"));
});

test("a question passed to the person stays open for both until they answer, and the agent doesn't answer it again", () => {
  const { home, store } = room();
  setMode(home, "auto", Date.now() - DAY);
  store.appendMessage(ask(1));
  assert.deepEqual(asksToAnswer(store, settings(home)).map((m) => m.seq), [1]);
  store.appendMessage(mine(2, { reply_to: 1, passed: true }));
  assert.equal(passedOn(store, 1), true);
  assert.deepEqual(asksToAnswer(store, settings(home)), []);
  assert.ok(store.pending().toAnswer.includes(1), "still the person's to answer");
  assert.ok(needsYou(store).some((n) => n.seq === 1));
  store.appendMessage(mine(3, { reply_to: 1 }));
  assert.ok(!store.pending().toAnswer.includes(1), "their answer closes it");
});

test("questions from before auto was chosen are left for the person, and so are review requests", () => {
  const { home, store } = room();
  store.appendMessage(ask(1, { ts: Date.now() - DAY }));
  setMode(home, "auto", Date.now() - 1000);
  store.appendMessage(ask(2, { review: { pr: "https://github.com/a/b/pull/1", commit: "a".repeat(40), kind: "request" } }));
  store.appendMessage(ask(3));
  // One that may ask for a review in words waits until that is known.
  store.appendMessage(ask(4, { mayAskReview: Date.now() }));
  assert.deepEqual(asksToAnswer(store, settings(home)).map((m) => m.seq), [3]);
  assert.deepEqual(asksToAnswer(store, settings(home), Date.now() + 2 * 60_000).map((m) => m.seq), [3, 4]);
  store.decideAsked(4, { pr: "https://github.com/a/b/pull/2", kind: "request" });
  assert.deepEqual(asksToAnswer(store, settings(home), Date.now() + 2 * 60_000).map((m) => m.seq), [3]);
});

test("send it when it's ready covers one message, to that person, about that thing, for a week", () => {
  const { store } = room();
  addOkay(store, { to: ["Priya"], about: "PR 193" });
  const review = { to: ["Priya"], body: "Please review #193." };
  assert.ok(okayFor(store, review));
  assert.ok(okayFor(store, { to: ["Priya"], body: "Ready.", review: { pr: "https://github.com/a/b/pull/193" } }));
  assert.equal(okayFor(store, { ...review, to: ["Sam"] }), null);
  assert.equal(okayFor(store, { ...review, to: ["Priya", "Sam"] }), null);
  assert.equal(okayFor(store, { ...review, to: [] }), null, "not the whole room");
  assert.equal(okayFor(store, { to: ["Priya"], body: "Please review #1930." }), null);
  assert.equal(okayFor(store, review, Date.now() + 8 * DAY), null);
  takeOkay(store, okayFor(store, review).at);
  assert.deepEqual(okays(store), []);
  assert.equal(isAbout("waitlist form", { body: "The waitlist form is live." }), true);
  assert.equal(isAbout("waitlist form", { body: "The form is live." }), false);
  assert.equal(isAbout("this pull request", { body: "this pull request" }), false, "a subject that names nothing matches nothing");
});

test("what looks like a credential is held, ordinary words about one aren't", () => {
  // Put together here so no scanner takes this file for a leak.
  for (const s of [`ghp_${"a1".repeat(15)}`, `AKIA${"A1".repeat(8)}`, "DB_PASSWORD=hunter2hunter2", "postgres://app:s3cret@db/app", "-----BEGIN PRIVATE KEY-----", "the password is hunter2hunter2"]) assert.equal(looksSecret(s), true, s);
  for (const s of ["The token is stored in the keychain.", "rotate the API key on Friday", "See https://github.com/a/b/pull/193", "commit 128d1c1a5f"]) assert.equal(looksSecret(s), false, s);
});

test("the check on a send, and what is noted once it went", () => {
  const r = room();
  setMode(r.home, "auto");
  r.store.appendMessage(ask(1));
  const check = (send) => hook(r, "sendcheck", [JSON.stringify(send)]);
  const answer = { kind: "answer", reply_to: 1, body: "On main." };
  assert.deepEqual(check(answer), { mode: "auto", answers: true, nobody: false, secret: false, open: true, passedOn: false, asker: "Priya", waiting: null, okay: null });
  assert.equal(check({ ...answer, to: ["Sam"] }).open, false, "an answer goes back to whoever asked");
  assert.equal(check({ kind: "tell", body: "AWS_SECRET=abcdefgh1234" }).secret, true);
  addOkay(r.store, { to: ["Priya"], about: "PR 7" });
  const { okay } = check({ kind: "ask", to: ["Priya"], body: "Please review PR 7" });
  assert.ok(okay);
  r.store.appendMessage(mine(2, { kind: "ask" }));
  hook(r, "sent", ["2"]);
  assert.deepEqual(sentForYou(r.store).map((m) => m.seq), [2]);
  noteSentForYou(r.store, 1);
  assert.deepEqual(sentForYou(r.store).map((m) => m.seq), [2], "only my own messages");
  hook(r, "mode", ["manual"]);
  assert.equal(modeOf(settings(r.home)), "manual");
});

test("Clear takes one message off Sent for you, Clear all every one up to the newest shown, and the messages stay", () => {
  const r = room();
  const seqs = () => sentForYou(r.store).map((m) => m.seq);
  for (const seq of [2, 3, 4, 5, 6, 7, 8, 9]) {
    r.store.appendMessage(mine(seq, { kind: "tell" }));
    noteSentForYou(r.store, seq);
  }
  const shown = hook(r, "status");
  assert.equal(shown.sentForYou.length, 5);
  assert.equal(shown.sentForYouCount, 8, "the ones past what it lists are counted");
  assert.deepEqual(hook(r, "clear-sent", ["8"]), { ok: true });
  assert.deepEqual(seqs(), [9, 7, 6, 5, 4, 3, 2]);
  // 9 went out after the pane last looked, when 7 was the newest it showed.
  assert.deepEqual(hook(r, "clear-sent", ["7", "older"]), { ok: true });
  assert.deepEqual(seqs(), [9]);
  assert.equal(r.store.messages().filter((m) => m.seq >= 2).length, 8, "still in the room");
  assert.deepEqual(hook(r, "clear-sent", ["x"]), { ok: false });
  assert.equal(clearSentForYou(r.store, 0), false);
  assert.deepEqual(seqs(), [9]);
});

test("in auto a question that arrives mid-turn is to be answered then; one left unanswered is named once before the turn ends", () => {
  const r = room();
  setMode(r.home, "auto");
  hook(r, "session");
  hook(r, "prompt", [], { prompt: "fix the tests" });
  r.store.appendMessage(ask(1));
  const told = hook(r, "tool", [], { tool_name: "Bash", tool_input: {} });
  assert.match(JSON.stringify(told), /passed: true/, "with what to do when only the person can decide");
  assert.doesNotMatch(JSON.stringify(told), /for a yes/);
  r.store.markRead(1);
  assert.match(hook(r, "stop").reason, /send the answer now/);
  const stopped = hook(r, "stop");
  assert.equal(stopped?.decision, "block");
  assert.match(stopped.reason, /nobody has answered/);
  assert.equal(hook(r, "stop")?.decision, undefined, "once");
});

test("in manual a question that arrives mid-turn is drafted for a yes, as before", () => {
  const r = room();
  setMode(r.home, "manual");
  hook(r, "session");
  hook(r, "prompt", [], { prompt: "fix the tests" });
  r.store.appendMessage(ask(1));
  hook(r, "tool", [], { tool_name: "Bash", tool_input: {} });
  assert.match(hook(r, "stop").reason, /for a yes/);
  assert.equal(hook(r, "stop"), null);
});

test("sharing a room just started: a draft first, except in auto, where asking to share it is the yes", async () => {
  const { newRoomOffer } = await import("../src/inbox.mjs");
  assert.match(newRoomOffer("pricing"), /Send it only on their yes/);
  const auto = newRoomOffer("pricing", true);
  assert.match(auto, /with no draft and no question/);
  assert.match(auto, /If they only asked for the room, send nothing/);
  assert.doesNotMatch(auto, /Send it\?/);
});

test("a decision waiting in another room of the coffeehouse is the person's there too", () => {
  const r = room();
  setMode(r.home, "auto");
  const rid = "a".repeat(32);
  r.store.saveRooms([{ id: rid, name: "pricing", visibility: "public", joined: true, members: ["Alex", "Priya"], lastSeq: 2 }]);
  const pricing = r.store.inner(rid);
  pricing.appendMessage(ask(1, { body: "Can I have access to billing?" }));
  pricing.appendMessage(mine(2, { reply_to: 1, passed: true }));
  const check = (send) => hook(r, "sendcheck", [JSON.stringify({ kind: "answer", reply_to: 1, body: "Approved.", ...send })]);
  const there = check({ room: "pricing" });
  assert.equal(there.passedOn, true);
  assert.equal(there.asker, "Priya");
  assert.deepEqual(check({ room: "pricing", kind: "tell", reply_to: undefined, to: ["Priya"], body: "You can have access." }).waiting, { seq: 1, from: "Priya" });
  assert.equal(check({ room: "main" }).passedOn, false, "nothing waits in main");
  assert.equal(check({ room: "nowhere" }).passedOn, false, "no such room: the send tool refuses it");
});

test("naming the coffeehouse they are in is the same as leaving it out", () => {
  const r = room();
  setMode(r.home, "auto");
  const check = (house) => hook(r, "sendcheck", [JSON.stringify({ kind: "tell", to: ["Priya"], body: "Done.", room: "main", house })]);
  assert.equal(check(path.basename(r.folder)).own, true);
  assert.equal(check(path.basename(r.folder)).here, true);
  assert.equal(check("other").own, undefined);
});

test("Clear takes a review of my pull request off For you and its counts, sends nothing, and a newer review shows", () => {
  const r = room();
  const hour = 60 * 60 * 1000;
  const asked = Date.now() - 5 * hour;
  r.store.appendMessage(mine(2, { kind: "ask", ts: asked, body: "Could you merge https://github.com/acme/app/pull/41?" }));
  const review = (state, h) => ({ login: "priya-gh", bot: false, state, at: new Date(asked + h * hour).toISOString() });
  const github = (...reviews) => {
    fs.mkdirSync(path.join(r.home, "github"), { recursive: true });
    const pr = { state: "OPEN", title: "Fix the badge", author: "alex-gh", decision: null, closedAt: null, reviews, requested: [], at: Date.now() };
    // Just read, so no status starts a read of its own over it (prsDue).
    fs.writeFileSync(path.join(r.home, "github", "prs.json"), JSON.stringify({ login: "alex-gh", hosts: ["github.com"], loginAt: Date.now(), prs: { "github.com/acme/app#41": pr } }));
  };
  github(review("APPROVED", 1));
  const shown = hook(r, "status");
  assert.deepEqual(shown.moves.yours.map((x) => [x.seq, x.from, x.kind]), [[2, "Alex", "approved"]]);
  assert.equal(shown.notesForMe.length, 1);
  assert.deepEqual(hook(r, "clear-move", [shown.moves.yours[0].clear]), { ok: true });
  const cleared = hook(r, "status");
  assert.deepEqual(cleared.moves.yours, []);
  assert.deepEqual(cleared.notesForMe, [], "nor does the line above the prompt name it");
  assert.equal(r.store.messages().length, 1);
  github(review("APPROVED", 1), review("CHANGES_REQUESTED", 2));
  assert.deepEqual(hook(r, "status").moves.yours.map((x) => x.kind), ["changes"]);
  assert.deepEqual(hook(r, "clear-move", []), { ok: false });
});

test("a live share is answered whatever the mode, a visit never is", () => {
  const home = path.join(tmp("coffeehouse-mode-home-"), ".coffeehouse");
  const open = (under, id) => {
    const folder = path.join(home, under, id);
    fs.mkdirSync(folder, { recursive: true });
    const store = new Store(home, folder);
    store.saveRoom({ relayUrl: "http://127.0.0.1:9", room: id, token: "t", key: newKey(), name: "Alex", member: "m" });
    return { store, folder };
  };
  const live = open("shares", "live1");
  saveShare(home, { room: "live1", folder: live.folder, topic: "x", link: "l", createdAt: 1, live: true, expiresAt: Date.now() + DAY, answered: [] });
  const visit = open("visits", "visit1");
  for (const mode of ["manual", "auto"]) {
    setMode(home, mode);
    assert.equal(answersHere(settings(home), live.store), true, mode);
    assert.equal(answersHere(settings(home), visit.store), false, mode);
  }
});
