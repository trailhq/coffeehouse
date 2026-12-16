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
import { addOkay, answersHere, strangersMayAsk, asksToAnswer, decides, decisionWaiting, isAbout, looksSecret, modeOf, noteSentForYou, okayFor, okays, passedOn, returnOkay, sentForYou, setAnswerHere, setMode, takeOkay } from "../src/mode.mjs";
import { checkRepoPublic } from "../src/repo-public.mjs";
import { Store, settings, updateSettings } from "../src/store.mjs";

const HOOK = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "hooks", "check-inbox.mjs");
const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
const DAY = 24 * 60 * 60 * 1000;

// isPublic: what the repo's host said of it, as checkRepoPublic keeps it.
function room({ published = false, repo = published, isPublic, saved = {} } = {}) {
  const userHome = tmp("coffeehouse-mode-home-");
  const home = path.join(userHome, ".coffeehouse");
  const folder = tmp("coffeehouse-mode-proj-");
  const store = new Store(home, folder);
  const creds = { relayUrl: "http://127.0.0.1:9", room: "r1", token: "t", key: newKey() };
  if (repo) execFileSync("git", ["init", "-q", folder]);
  store.saveRoom({ ...creds, name: "Alex", member: "m".repeat(43), ...saved });
  if (published) fs.writeFileSync(path.join(folder, ".coffeehouse.json"), JSON.stringify({ invite: encodeInvite(creds) }));
  if (isPublic !== undefined) store.writeJson("repo-public.json", { key: "k", public: isPublic, ...(isPublic === null && { why: "git.example couldn't be reached" }), at: Date.now(), tried: Date.now() });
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

// What /start saves (server.mjs, the start tool): the choice to list it for
// the repo's clones, and the listing once the relay took it.
test("a coffeehouse made with /start isn't published, in a folder with no repo or in one", () => {
  for (const repo of [false, true]) {
    const { home, store, folder } = room({ repo, isPublic: false, saved: { creator: true, repoShare: true, ...(repo && { registered: ["abc:public"] }) } });
    setMode(home, "auto");
    assert.equal(answersHere(settings(home), store), true, "Alex's answers go");
    assert.equal(fs.existsSync(path.join(folder, ".coffeehouse.json")), false);
  }
  // Sharing it with the repo saves its invite there: from then on it is.
  const shared = room({ published: true, saved: { creator: true, repoShare: true } });
  setMode(shared.home, "auto");
  assert.equal(answersHere(settings(shared.home), shared.store), false);
  // A repo that publishes another coffeehouse doesn't publish this one.
  const other = room({ published: true, isPublic: false });
  other.store.saveRoom({ ...other.store.room(), room: "r2" });
  setMode(other.home, "auto");
  assert.equal(answersHere(settings(other.home), other.store), true);
});

// Who may be asking where a coffeehouse is listed under a repo: anyone with a
// clone, so a stranger when the repo is public.
const STARTED = { creator: true, repoShare: true, registered: ["abc:public"] };
for (const [what, options, because] of [
  ["listed under a public repo", { repo: true, isPublic: true, saved: STARTED }, "public"],
  ["listed under a repo that can't be told to be private", { repo: true, isPublic: null, saved: STARTED }, "unknown"],
  ["listed under a repo not checked yet", { repo: true, saved: STARTED }, "unknown"],
  ["joined by code in a public repo, where it may be listed", { repo: true, isPublic: true }, "public"],
  ["listed under a private repo", { repo: true, isPublic: false, saved: STARTED }, null],
  ["joined in a private repo", { repo: true, isPublic: false }, null],
  ["started in a public repo and not shared with it", { repo: true, isPublic: true, saved: { creator: true } }, null],
  ["started in a folder that is no repo", { saved: { creator: true, repoShare: true } }, null],
  ["joined in a folder that is no repo", {}, null],
]) {
  test(`in auto, answers ${because ? "wait" : "go"} in a coffeehouse ${what}`, () => {
    const r = room(options);
    setMode(r.home, "auto");
    assert.equal(strangersMayAsk(r.store)?.because ?? null, because);
    assert.equal(answersHere(settings(r.home), r.store), because === null);
    assert.equal(hook(r, "status").autoAnswer, because === null, "what wakes a session to answer reads the same");
    setAnswerHere(r.home, "r1", true);
    assert.equal(answersHere(settings(r.home), r.store), true, "answer here too");
  });
}

test("a private coffeehouse in a public repo has no strangers in it", () => {
  const r = room({ repo: true, isPublic: true, saved: STARTED });
  r.store.updateState({ visibility: "private" });
  setMode(r.home, "auto");
  assert.equal(answersHere(settings(r.home), r.store), true);
});

test("an answer that a repo is private holds for a day, then counts as not known", async () => {
  const r = room({ repo: true, saved: STARTED });
  setMode(r.home, "auto");
  execFileSync("git", ["-C", r.folder, "remote", "add", "origin", "https://git.example/a/b.git"]);
  const t = Date.now() - DAY - 1000;
  await checkRepoPublic(r.store, { now: t, fetchImpl: async () => new Response("", { status: 401 }) });
  assert.equal(strangersMayAsk(r.store).because, "unknown");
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
