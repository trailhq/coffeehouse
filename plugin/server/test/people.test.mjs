// People the person always allows (src/people.mjs): who is on the list and
// how they are told apart, what a send to them and a question from them get,
// and that everyone else is as the mode says.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { newKey } from "../src/crypto.mjs";
import { encodeInvite } from "../src/invite.mjs";
import { isPublished, modeOf, setMode } from "../src/mode.mjs";
import { NAMED_AT_ONCE, mayName, whereOf, addPerson, answerFor, answersAsker, answersSomeone, coversName, coversPerson, describePeople, namedAsksToAnswer, namedOnly, removePerson } from "../src/people.mjs";
import { Store, settings, updateSettings } from "../src/store.mjs";
import { WAKE_MARK, nextWake, peopleOnly, wakePrompt, wakeRules } from "../src/wake.mjs";
import { startServer } from "./session.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const pluginRoot = path.resolve(here, "..", "..");
const HOOK = path.join(pluginRoot, "hooks", "check-inbox.mjs");
const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));

// The coffeehouse every room() here is: its relay and room id.
const HERE = "http://127.0.0.1:9#r1";
function room({ published = false } = {}) {
  const userHome = tmp("coffeehouse-people-home-");
  const home = path.join(userHome, ".coffeehouse");
  const folder = tmp("coffeehouse-people-proj-");
  const store = new Store(home, folder);
  const creds = { relayUrl: "http://127.0.0.1:9", room: "r1", token: "t", key: newKey() };
  // A repo publishes a coffeehouse by keeping its invite in the repo.
  if (published) execFileSync("git", ["init", "-q", folder]);
  store.saveRoom({ ...creds, name: "Alex", member: "m".repeat(43) });
  if (published) fs.writeFileSync(path.join(folder, ".coffeehouse.json"), JSON.stringify({ invite: encodeInvite(creds) }));
  return { userHome, home, folder, store };
}
const ask = (seq, extra = {}) => ({ seq, ts: Date.now(), from: "Priya", kind: "ask", body: `question ${seq}`, to: ["Alex"], client: { name: "codex-mcp-client", version: "1" }, ...extra });
function hook(r, event, args = [], input = {}, features = "wake,server-wake") {
  const out = execFileSync(process.execPath, [HOOK, event, ...args, `--features=${features}`], {
    input: JSON.stringify({ cwd: r.folder, session_id: "s1", ...input }),
    cwd: r.folder,
    env: { PATH: process.env.PATH, HOME: r.userHome, COFFEEHOUSE_HOME: r.home },
    stdio: ["pipe", "pipe", "ignore"],
  }).toString();
  return out ? JSON.parse(out) : null;
}
const decision = (out) => out?.hookSpecificOutput?.permissionDecision ?? "none";
const reason = (out) => out?.hookSpecificOutput?.permissionDecisionReason ?? "";
// A turn the server woke for message `seq`, as nextWake leaves it.
function woken(r, { seq = 1, mode = "answer" } = {}) {
  hook(r, "session");
  r.store.updateHookState({ pendingWake: { session: "s1", seq, mode } });
  hook(r, "prompt", [], { prompt: `messages ${WAKE_MARK}` });
  return (tool_name, tool_input = {}) => hook(r, "pretool", [], { tool_name, tool_input });
}
const entries = (home) => answerFor(settings(home)).map(({ at, ...p }) => p);

// --- The list ---

test("a person is added as the relay knows them: by their login when it vouched for one, else by name", () => {
  const { home, store } = room();
  store.appendMessage(ask(1, { from: "Rushabh", login: "rushabh-gh" }));
  store.appendMessage(ask(2, { from: "Priya" }));

  assert.deepEqual(addPerson(home, store, "Rushabh", 5), { name: "Rushabh", login: "rushabh-gh", at: 5 });
  assert.deepEqual(addPerson(home, store, "Priya", 6), { name: "Priya", house: HERE, at: 6 });
  assert.deepEqual(entries(home), [{ name: "Rushabh", login: "rushabh-gh" }, { name: "Priya", house: HERE }]);
  assert.match(describePeople(settings(home), HERE), /^Always allowed, whatever the mode: Rushabh \(signed in as rushabh-gh\); Priya \(by name only, in this coffeehouse alone/);
  assert.match(describePeople(settings(home), "http://127.0.0.1:9#other"), /Rushabh \(signed in as rushabh-gh\)\. /, "in another coffeehouse Priya isn't on it");
  assert.deepEqual(whereOf(store), { published: false, house: HERE });

  assert.throws(() => addPerson(home, store, "Nobody"), /nobody called "Nobody" has been in this coffeehouse/);
  assert.throws(() => addPerson(home, store, "Alex"), /isn't a teammate's name/, "not the person themself");
  assert.equal(answerFor(settings(home)).length, 2, "a wrong name changes nothing");
});

test("adding someone again binds them to the login the relay now vouches for, and they come off by name or by login", () => {
  const { home, store } = room();
  store.appendMessage(ask(1, { from: "Rushabh" }));
  addPerson(home, store, "Rushabh");
  store.appendMessage(ask(2, { from: "Rushabh", login: "rushabh-gh" }));
  addPerson(home, store, "Rushabh");
  assert.deepEqual(entries(home), [{ name: "Rushabh", login: "rushabh-gh" }]);

  assert.equal(removePerson(home, "someone else"), false);
  assert.equal(removePerson(home, "RUSHABH-GH"), true);
  assert.deepEqual(answerFor(settings(home)), []);
  assert.equal(describePeople(settings(home)), "");
});

test("a member who hasn't written yet is added with the login the relay says they are signed in with", () => {
  const { home, store } = room();
  store.updateState({ members: ["Alex", "Maya"], signedIn: { Maya: "maya-gh" } });
  assert.deepEqual(addPerson(home, store, "Maya", 1), { name: "Maya", login: "maya-gh", at: 1 });
  assert.equal(coversName(settings(home), store, "Maya"), true);
});

test("what isn't an entry is left out of the list, and settings without one are as before", () => {
  assert.deepEqual(answerFor({ answerFor: [{ name: "Priya" }, { name: "" }, null, "Sam", { name: "Sam", login: "not a login!" }, { name: "Maya", login: "maya-gh" }] }), [{ name: "Priya" }, { name: "Maya", login: "maya-gh" }]);
  assert.deepEqual(answerFor({ answerFor: "everyone" }), []);
  assert.deepEqual(answerFor(undefined), []);
  // The key is added beside the mode: nothing an older script reads changes.
  const { home, store } = room();
  store.appendMessage(ask(1));
  setMode(home, "manual");
  addPerson(home, store, "Priya");
  assert.equal(modeOf(settings(home)), "manual");
  assert.equal(settings(home).autoAnswer, false);
});

test("an entry with a login matches that login alone; one without matches the name, and not where a stranger can join", () => {
  const s = { answerFor: [{ name: "Rushabh", login: "rushabh-gh" }, { name: "Priya", house: HERE }] };
  const here = { house: HERE };
  assert.equal(coversPerson(s, { from: "Rushabh", login: "rushabh-gh" }), true);
  assert.equal(coversPerson(s, { from: "Renamed", login: "rushabh-gh" }), true, "the same person under another name");
  assert.equal(coversPerson(s, { from: "Rushabh" }), false, "the name alone, with no login: someone else may have taken it");
  assert.equal(coversPerson(s, { from: "Rushabh", login: "mallory" }), false);
  assert.equal(coversPerson(s, { from: "Priya" }, here), true);
  assert.equal(coversPerson(s, { from: "Priya" }, { house: "http://127.0.0.1:9#other" }), false, "another coffeehouse's Priya is somebody else");
  assert.equal(coversPerson(s, { from: "Priya" }, { house: "https://elsewhere.example#r1" }), false, "and so is the same room id on another relay");
  assert.equal(coversPerson(s, { from: "Priya" }), false, "a coffeehouse that can't be told apart counts for none");
  assert.equal(coversPerson({ answerFor: [{ name: "Priya" }] }, { from: "Priya" }, here), false, "an entry that names no coffeehouse counts in none");
  assert.equal(coversPerson(s, { from: "Priya" }, { ...here, published: true }), false, "a name proves nothing in a published coffeehouse");
  assert.equal(coversPerson(s, { from: "Rushabh", login: "rushabh-gh" }, { house: "http://127.0.0.1:9#other" }), true, "a sign-in is the same person everywhere");
  assert.equal(coversPerson(s, { from: "Rushabh", login: "rushabh-gh" }, { published: true }), true);
  assert.equal(coversPerson(s, { from: "Sam" }), false);
  assert.equal(coversPerson(s, null), false);
});

test("nobody, named people or everyone: the mode means what it did", () => {
  const { home, store } = room();
  store.appendMessage(ask(1));
  store.appendMessage(ask(2, { from: "Sam" }));
  const [priya, sam] = store.messages();
  assert.equal(answersSomeone(settings(home), store), false, "nobody");
  assert.equal(namedOnly(settings(home), store), null);

  addPerson(home, store, "Priya");
  assert.equal(answersSomeone(settings(home), store), true, "named people");
  assert.deepEqual(namedOnly(settings(home), store), ["Priya"]);
  assert.equal(answersAsker(settings(home), store, priya), true);
  assert.equal(answersAsker(settings(home), store, sam), false);

  setMode(home, "manual");
  assert.equal(answersAsker(settings(home), store, priya), true, "named people are answered whatever the mode");
  setMode(home, "auto");
  assert.equal(answersAsker(settings(home), store, sam), true, "everyone");
  assert.equal(namedOnly(settings(home), store), null, "nothing to add when everyone is answered");

  const old = room();
  updateSettings(old.home, { autoAnswer: true });
  assert.equal(answersSomeone(settings(old.home), old.store), true, "the older switch still answers everyone");
});

test("a coffeehouse made with /start isn't published, so a name counts there; where a repo publishes it, a name alone answers nobody", () => {
  const plain = room();
  assert.equal(isPublished(plain.store), false);
  plain.store.appendMessage(ask(1));
  addPerson(plain.home, plain.store, "Priya");
  assert.equal(answersAsker(settings(plain.home), plain.store, plain.store.messages()[0]), true);

  const { home, store } = room({ published: true });
  assert.equal(isPublished(store), true);
  store.appendMessage(ask(1));
  addPerson(home, store, "Priya");
  assert.equal(answersSomeone(settings(home), store), false);
  assert.equal(namedOnly(settings(home), store), null);
  assert.equal(answersAsker(settings(home), store, store.messages()[0]), false);
  assert.equal(coversName(settings(home), store, "Priya"), false);
});

test("the mode tool adds and removes people, and status lists them", async () => {
  const r = room();
  r.store.appendMessage(ask(1));
  const { client, call } = await startServer({ home: r.userHome, cwd: r.folder });
  try {
    const wrong = await call("mode", { answer_for: ["Priya", "Nobody"] });
    assert.equal(wrong.isError, true);
    assert.match(wrong.text, /Nobody isn't a teammate in this coffeehouse/);
    assert.deepEqual(answerFor(settings(r.home)), [], "one wrong name changes nothing");

    const added = await call("mode", { answer_for: ["Priya"] });
    assert.match(added.text, /Priya is always allowed from now on, by name only/);
    assert.match(added.text, /Messages: not chosen yet\..* Always allowed, whatever the mode: Priya \(by name only/);
    assert.deepEqual(entries(r.home), [{ name: "Priya", house: HERE }]);
    assert.equal(modeOf(settings(r.home)), null, "naming a person chooses no mode");
    assert.match((await call("mode")).text, /Always allowed, whatever the mode: Priya/);
    assert.match((await call("status")).text, /Always allowed, whatever the mode: Priya/);

    const gone = await call("mode", { stop_answering_for: ["Priya", "Sam"] });
    assert.match(gone.text, /Priya is no longer always allowed\. Sam wasn't on the list\./);
    assert.doesNotMatch((await call("mode")).text, /Always allowed/);
  } finally {
    await client.close();
  }
});

// --- A send to them, and an answer to them ---

test("a send's check says when everyone it goes to is always allowed, and whom the first dialog may offer", () => {
  const r = room();
  r.store.appendMessage(ask(1));
  r.store.appendMessage(ask(2, { from: "Sam" }));
  r.store.appendMessage(ask(3, { from: "Maya" }));
  r.store.appendMessage(ask(4, { from: "Anay" }));
  const check = (send) => hook(r, "sendcheck", [JSON.stringify(send)]);
  const tell = (to) => check({ kind: "tell", to, body: "The relay is back." });

  // Nobody named yet: the people it goes to are offered, the room is not.
  assert.deepEqual(tell(["Priya"]).offer, ["Priya"]);
  assert.deepEqual(tell(["Priya", "Sam", "Maya"]).offer, ["Priya", "Sam", "Maya"]);
  assert.equal(tell(["Priya", "Sam", "Maya", "Anay"]).offer, undefined, `more than ${NAMED_AT_ONCE} don't fit one choice`);
  assert.equal(tell([]).offer, undefined, "a message to the room names nobody");
  assert.equal(tell(["Stranger"]).offer, undefined, "nobody here by that name");
  assert.equal(tell(["Alex"]).offer, undefined, "not the person themself");
  assert.equal(tell(["Priya"]).named, undefined);
  // An answer goes to whoever asked.
  assert.deepEqual(check({ kind: "answer", reply_to: 2, body: "yes" }).offer, ["Sam"]);

  assert.deepEqual(hook(r, "answer-for", [JSON.stringify(["Priya"])]), { ok: true });
  assert.deepEqual(entries(r.home), [{ name: "Priya", house: HERE }]);
  assert.equal(modeOf(settings(r.home)), null, "the mode stays unchosen");
  assert.equal(tell(["Priya"]).named, true);
  assert.equal(tell(["Priya"]).offer, undefined, "nothing left to offer");
  assert.equal(tell(["Priya", "Sam"]).named, undefined, "one person who isn't: asked about as before");
  assert.deepEqual(tell(["Priya", "Sam"]).offer, ["Priya", "Sam"]);
  assert.equal(tell([]).named, undefined, "the room is never covered by a person");
  // Sent to another room or coffeehouse: not looked into, so never covered.
  assert.equal(check({ kind: "tell", to: ["Priya"], body: "x", house: "other" }).named, undefined);

  const answer = (reply_to) => check({ kind: "answer", reply_to, body: "yes" });
  assert.equal(answer(1).answers, true);
  assert.equal(answer(1).named, true);
  assert.equal(answer(2).answers, false);
  assert.equal(answer(2).open, true, "still a question waiting on the person");
  // The other checks are still made for a person on the list.
  assert.equal(check({ kind: "tell", to: ["Priya"], body: `the key is AKIA${"ABCDEFGHIJKLMNOP"}` }).secret, true);
});

test("the dialog's pick keeps only names that are teammates here, and at most three", () => {
  const r = room();
  r.store.appendMessage(ask(1));
  assert.deepEqual(hook(r, "answer-for", [JSON.stringify(["Nobody"])]), { ok: false });
  assert.deepEqual(hook(r, "answer-for", [JSON.stringify([])]), { ok: false });
  assert.deepEqual(hook(r, "answer-for", ["not json"]), { ok: false });
  assert.deepEqual(hook(r, "answer-for", [JSON.stringify(["Priya", "Priya", "Priya", "Priya"])]), { ok: false });
  assert.deepEqual(answerFor(settings(r.home)), []);
});

test("a woken turn sends an answer only to a question from someone who is answered without the person", () => {
  const r = room();
  r.store.appendMessage(ask(1));
  r.store.appendMessage(ask(2, { from: "Sam" }));
  addPerson(r.home, r.store, "Priya");
  const tool = woken(r, { seq: 2 });
  const send = (reply_to) => tool("mcp__coffeehouse__send", { kind: "answer", reply_to, body: "yes" });

  assert.equal(decision(send(1)), "none", "Priya was named: nothing holds it");
  assert.equal(decision(send(2)), "deny");
  assert.match(reason(send(2)), /hasn't chosen to have whoever asked this answered without them\. Draft the reply/);
  assert.equal(hook(r, "answerable", ["1", "[]"]).ok, true, "the same rule for Claude Code's module");
  assert.deepEqual(hook(r, "answerable", ["2", "[]"]), { ok: false, why: "person" });
  assert.deepEqual(hook(r, "status", [], {}, "wake").answerFor, ["Priya"]);
  // Naming a person is the person's to do, never a woken turn's.
  assert.equal(decision(tool("mcp__coffeehouse__mode", { answer_for: ["Sam"] })), "deny");
  assert.equal(decision(tool("Bash", { command: "ls" })), "deny", "and the turn is held to Coffeehouse's own tools as ever");

  removePerson(r.home, "Priya", HERE);
  assert.equal(decision(send(1)), "deny", "taken off the list: held from the next call on");
});

test("with nobody named and no mode, a woken turn still sends nothing", () => {
  const r = room();
  r.store.appendMessage(ask(1));
  const tool = woken(r);
  assert.equal(decision(tool("mcp__coffeehouse__send", { kind: "answer", reply_to: 1, body: "yes" })), "deny");
  assert.equal(hook(r, "status", [], {}, "wake").answerFor, undefined);
});

test("a question read mid-turn is the agent's to answer only when asked since its sender was named", () => {
  const { home, store } = room();
  const now = Date.now();
  store.appendMessage(ask(1, { ts: now - 3000 }));
  store.appendMessage(ask(2, { from: "Sam", ts: now - 1000 }));
  addPerson(home, store, "Priya", now - 2000);
  assert.deepEqual(namedAsksToAnswer(store, settings(home), now), [], "asked before they were named: the person's to answer");
  store.appendMessage(ask(3, { ts: now - 500 }));
  assert.deepEqual(namedAsksToAnswer(store, settings(home), now).map((m) => m.seq), [3], "and never Sam's");
  setMode(home, "auto");
  assert.deepEqual(namedAsksToAnswer(store, settings(home), now), [], "in auto the mode's own list has them");
});

// --- The wake ---

test("a wake's rules say who is answered when it isn't everyone", () => {
  const { store } = room();
  const seen = {};
  store.updateHookState({ sessions: { s1: Date.now() }, turns: { s1: { state: "idle", at: Date.now() } } });
  nextWake({ store, seen });
  store.appendMessage(ask(1));
  const wake = nextWake({ store, seen, autoAnswer: true, people: ["Priya"] });
  assert.equal(wake.mode, "answer");
  assert.ok(wake.prompt.includes(peopleOnly(["Priya"])));

  assert.ok(!wakePrompt({ from: "x", count: 1, autoAnswer: true }).includes("only these people"), "nothing is added when everyone is answered");
  assert.ok(!wakePrompt({ from: "x", count: 1, autoAnswer: false, people: ["Priya"] }).includes("only these people"), "nor to a turn that only drafts");
  assert.ok(wakeRules({ autoAnswer: true, people: ["Priya"] }).includes(peopleOnly(["Priya"])));
  assert.match(peopleOnly(['Pri"ya']), /"Pri\\"ya"/, "a name is quoted, as any text from the room is");
});

test("both agents' wakes say the same of named people", () => {
  const statusline = fs.readFileSync(path.join(pluginRoot, "hooks", "statusline.ts"), "utf8");
  for (const sentence of peopleOnly(["X"]).trim().split('"X"')) {
    assert.ok(statusline.includes(sentence.trim()), `Claude Code's wake says: ${sentence}`);
  }
});

test("the hooks and the server agree on how many people one choice names", () => {
  const oneYes = fs.readFileSync(path.join(pluginRoot, "hooks", "one-yes.ts"), "utf8");
  assert.match(oneYes, new RegExp(`export const NAMED_AT_ONCE = ${NAMED_AT_ONCE}\\b`));
});

test("naming someone isn't offered where it would do nothing, and a name-only pick stays in its coffeehouse", () => {
  const open = room();
  open.store.appendMessage(ask(1));
  assert.equal(mayName(open.store, "Priya"), true, "no repo publishes it: a name counts");
  const pub = room({ published: true });
  pub.store.appendMessage(ask(1));
  pub.store.appendMessage(ask(2, { from: "Maya", login: "maya-gh" }));
  assert.equal(mayName(pub.store, "Priya"), false, "not signed in, where a stranger can join: picking them would do nothing");
  assert.equal(mayName(pub.store, "Maya"), true, "signed in: the relay vouches for them");
  assert.equal(hook(pub, "sendcheck", [JSON.stringify({ to: ["Priya"], body: "hi" }), "s1"]).offer, undefined, "so the box doesn't offer Priya there");
  assert.deepEqual(hook(pub, "sendcheck", [JSON.stringify({ to: ["Maya"], body: "hi" }), "s1"]).offer, ["Maya"]);
  // Picked by name in one coffeehouse, the same settings in another.
  addPerson(open.home, open.store, "Priya");
  const s = settings(open.home);
  assert.equal(coversPerson(s, { from: "Priya" }, whereOf(open.store)), true);
  assert.equal(coversPerson(s, { from: "Priya" }, { published: false, house: "http://127.0.0.1:9#r2" }), false, "a different Priya there is not answered");
  assert.equal(removePerson(open.home, "Priya", "http://127.0.0.1:9#r2"), false, "and isn't taken off from there");
  assert.equal(removePerson(open.home, "Priya", HERE), true);
});
