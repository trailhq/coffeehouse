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
import { addOkay, answersHere, asksToAnswer, isAbout, looksSecret, modeOf, noteSentForYou, okayFor, okays, passedOn, sentForYou, setAnswerHere, setMode, takeOkay } from "../src/mode.mjs";
import { Store, settings, updateSettings } from "../src/store.mjs";

const HOOK = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "hooks", "check-inbox.mjs");
const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
const DAY = 24 * 60 * 60 * 1000;

function room({ published = false } = {}) {
  const userHome = tmp("coffeehouse-mode-home-");
  const home = path.join(userHome, ".coffeehouse");
  const folder = tmp("coffeehouse-mode-proj-");
  const store = new Store(home, folder);
  const creds = { relayUrl: "http://127.0.0.1:9", room: "r1", token: "t", key: newKey() };
  store.saveRoom({ ...creds, name: "Alex", member: "m".repeat(43) });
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
  assert.deepEqual(asksToAnswer(store, settings(home)).map((m) => m.seq), [3]);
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
  assert.deepEqual(check(answer), { mode: "auto", answers: true, secret: false, open: true, passedOn: false, asker: "Priya", okay: null });
  assert.equal(check({ ...answer, to: ["Sam"] }).open, false, "an answer goes back to whoever asked");
  assert.equal(check({ kind: "tell", body: "AWS_SECRET=abcdefgh1234" }).secret, true);
  addOkay(r.store, { to: ["Priya"], about: "PR 7" });
  const { okay } = check({ kind: "ask", to: ["Priya"], body: "Please review PR 7" });
  assert.ok(okay);
  r.store.appendMessage(mine(2, { kind: "ask" }));
  hook(r, "sent", ["2", String(okay)]);
  assert.deepEqual(okays(r.store), [], "used once");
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
