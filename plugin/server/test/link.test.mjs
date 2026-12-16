// One person, one entry: a teammate's name folded into the one they kept
// (link, the relay's aliases.js) is that person everywhere the plugin lists
// or addresses people. The people list, the status line's Active/Idle, read
// receipts and "for me" all count them once, and messages to the old name
// reach them. On this computer, every folder under the old name moves to the
// kept one, and only names this computer holds can be folded without a code.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { roomPresence, presenceLine } from "../src/inbox.mjs";
import { Store, canonicalName, membershipsHere, rememberLeft, renameMemberships } from "../src/store.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const HOOK = path.join(here, "..", "..", "hooks", "check-inbox.mjs");
const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
const RELAY = "https://relay.example";
const ROOM = "r1";

function folder(home, name, member, extra = {}) {
  const dir = tmp("coffeehouse-link-proj-");
  const store = new Store(home, dir);
  store.saveRoom({ relayUrl: RELAY, room: ROOM, token: "t", key: "k", name, member, ...extra });
  return store;
}

// ---- The name a name stands for ----

test("a name stands for where its aliases end; one nobody folded stands for itself", () => {
  assert.equal(canonicalName({ "Sam tmp": "Sam" }, "Sam tmp"), "Sam");
  assert.equal(canonicalName({ "Sam tmp": "Sam R", "Sam R": "Sam" }, "Sam tmp"), "Sam");
  assert.equal(canonicalName({}, "Ana"), "Ana");
  assert.equal(canonicalName(undefined, "Ana"), "Ana", "a relay from before sends no aliases");
  assert.equal(typeof canonicalName({ a: "b", b: "a" }, "a"), "string", "a bad loop still ends");
});

test("my names are mine and the ones folded into it; a teammate's are theirs", () => {
  const home = tmp("coffeehouse-link-home-");
  const store = folder(home, "Sam", "m".repeat(43));
  store.updateState({ aliases: { "Sam tmp": "Sam", "Sam R": "Sam", "Ana2": "Ana" } });
  assert.deepEqual([...store.myNames()].sort(), ["Sam", "Sam R", "Sam tmp"]);
  assert.equal(store.canonical("Ana2"), "Ana");
  assert.equal(store.canonical("Priya"), "Priya");
});

// ---- What is for me ----

test("a message to a name of mine that was folded is for me, and one from it is mine", () => {
  const home = tmp("coffeehouse-link-home-");
  const store = folder(home, "Sam", "m".repeat(43));
  store.updateState({ members: ["Sam", "Ana", "Priya"], presenceKnown: true, aliases: { "Sam tmp": "Sam" } });
  const ctx = store.forMeContext();
  assert.equal(store.forMe({ from: "Ana", to: ["Sam tmp"], kind: "ask", body: "?" }, ctx), true, "addressed to my old name");
  assert.equal(store.forMe({ from: "Ana", to: ["Priya"], kind: "ask", body: "?" }, ctx), false);
  assert.equal(store.forMe({ from: "Ana", to: [], kind: "tell", body: "hey @Sam tmp look" }, ctx), true, "an @mention of my old name");
  assert.equal(store.forMe({ from: "Sam tmp", to: ["Sam"], kind: "tell", body: "from my old folder" }, ctx), false, "my own, under my old name");
});

test("one person online under two names is one other person, so the room is still a pair", () => {
  const home = tmp("coffeehouse-link-home-");
  const store = folder(home, "Sam", "m".repeat(43));
  // Ana is online from two computers, one still on a plugin from before
  // that connects under her old name.
  store.updateState({ members: ["Sam", "Ana", "Ana laptop"], presenceKnown: true, aliases: { "Ana laptop": "Ana" } });
  assert.equal(store.forMeContext().othersOnline, 1);
  assert.equal(store.forMe({ from: "Ana", to: [], kind: "tell", body: "done" }), true, "a pair's room-wide note is for me");
});

// ---- Who is listed ----

test("Active and Idle list one person once, by the name they kept", () => {
  const state = { members: ["Sam", "Ana", "Ana laptop", "Priya"], active: ["Ana laptop"], aliases: { "Ana laptop": "Ana" } };
  assert.deepEqual(roomPresence(state, "Sam"), { others: ["Ana", "Priya"], active: ["Ana"], idle: ["Priya"] });
  assert.equal(presenceLine(state, "Sam"), "Active: Ana. Idle: Priya.");
  // A relay from before: no aliases, nothing changes.
  assert.deepEqual(roomPresence({ members: ["Sam", "Ana"], active: [] }, "Sam").others, ["Ana"]);
});

test("read receipts list one line per person, with the furthest either name read", () => {
  const home = tmp("coffeehouse-link-home-");
  const store = folder(home, "Sam", "m".repeat(43));
  store.updateState({ members: ["Sam"], reads: { Ana: 3, "Ana laptop": 7, "Sam tmp": 9 }, aliases: { "Ana laptop": "Ana", "Sam tmp": "Sam" } });
  store.appendMessage({ seq: 5, ts: Date.now(), from: "Sam", kind: "tell", body: "hi", to: [] });
  store.appendMessage({ seq: 8, ts: Date.now(), from: "Sam tmp", kind: "ask", body: "?", to: ["Ana laptop"] });
  const receipts = store.readReceipts();
  assert.deepEqual(receipts.map((r) => r.name), ["Ana"], "neither my old name nor hers is a line of its own");
  assert.equal(receipts[0].read, 7);
  assert.deepEqual(receipts[0].unreadMine, [8], "my message under my old name, to her old name, is mine and to her");
});

test("the room pane's Who's here has one seat per person, folded names and all", () => {
  const home = tmp("coffeehouse-link-home-");
  const store = folder(home, "Sam", "m".repeat(43));
  const now = Date.now();
  // Three names for Aarsh, as the room had them: an old one, a temporary
  // folder's, and a second computer's.
  store.appendMessage({ seq: 1, ts: now - 5000, from: "Aarsh", kind: "tell", body: "first", to: [] });
  store.appendMessage({ seq: 2, ts: now - 4000, from: "Aarsh tmp", kind: "tell", body: "second", to: [] });
  store.appendMessage({ seq: 3, ts: now - 3000, from: "Aarsh Desai", kind: "tell", body: "third", to: [] });
  store.appendMessage({ seq: 4, ts: now - 2000, from: "Priya", kind: "tell", body: "hello", to: [] });
  store.updateState({ lastSeq: 4, members: ["Sam", "Aarsh tmp", "Aarsh Desai"], active: ["Aarsh Desai"], presenceKnown: true, connected: true, aliases: { "Aarsh tmp": "Aarsh", "Aarsh Desai": "Aarsh" } });
  const status = JSON.parse(
    execFileSync(process.execPath, [HOOK, "status"], { env: { ...process.env, COFFEEHOUSE_HOME: home, COFFEEHOUSE_PROJECT_DIR: store.projectDir, CLAUDE_PID: "", CLAUDE_PLUGIN_DATA: "" } }).toString(),
  );
  const seats = status.members.map((m) => [m.name, m.state]);
  assert.deepEqual(seats, [["Sam", "active"], ["Aarsh", "active"], ["Priya", "offline"]], "one Aarsh, active because one of his names is");
  assert.equal(status.memberCount, 3);
  assert.deepEqual(status.offline.map((p) => p.name), ["Priya"], "Aarsh is online, under another name");
  assert.ok(status.people.filter((p) => p.name === "Aarsh").length === 1 && !status.people.some((p) => /^Aarsh /.test(p.name)), "who's on what lists him once");
  assert.ok(status.fresh.every((m) => !/^Aarsh /.test(m.from)), "his messages show the name he kept");
  const run = (...args) => JSON.parse(execFileSync(process.execPath, [HOOK, ...args], { env: { ...process.env, COFFEEHOUSE_HOME: home, COFFEEHOUSE_PROJECT_DIR: store.projectDir, CLAUDE_PID: "", CLAUDE_PLUGIN_DATA: "" } }).toString());
  assert.deepEqual(run("history").messages.map((m) => m.from), ["Priya", "Aarsh", "Aarsh", "Aarsh"], "the pane's history too");
  const person = run("person", "Aarsh");
  assert.deepEqual(person.messages.map((m) => m.body), ["third", "second", "first"], "his screen has what he said under every name");
  assert.equal(person.online, true);
  assert.equal(person.active, true);
});

// ---- This computer's own names ----

test("this computer's names in a coffeehouse come from its folders and what it left, one each", () => {
  const userHome = tmp("coffeehouse-link-user-");
  const home = path.join(userHome, ".coffeehouse");
  folder(home, "Sam", "a".repeat(43));
  folder(home, "Sam", "a".repeat(43));
  folder(home, "Sam tmp", "b".repeat(43));
  // Another coffeehouse, and another relay with the same room id, aren't this one.
  const elsewhere = new Store(home, tmp("coffeehouse-link-proj-"));
  elsewhere.saveRoom({ relayUrl: RELAY, room: "r2", token: "t", key: "k", name: "Sam two", member: "c".repeat(43) });
  const otherRelay = new Store(home, tmp("coffeehouse-link-proj-"));
  otherRelay.saveRoom({ relayUrl: "https://evil.example", room: ROOM, token: "t", key: "k", name: "Sam evil", member: "d".repeat(43) });
  rememberLeft(home, { relayUrl: RELAY, room: ROOM, name: "Sam old", member: "e".repeat(43) });
  // An agent keeps a home of its own: its name isn't this person's to fold.
  folder(path.join(userHome, ".coffeehouse-agents", "review"), "Sam's review agent", "f".repeat(43));

  const held = membershipsHere(home, RELAY, ROOM);
  assert.deepEqual(
    held.map((m) => [m.name, m.from]).sort(),
    [
      ["Sam old", "left"],
      ["Sam tmp", "folder"],
      ["Sam", "folder"],
    ],
  );
  assert.equal(held.find((m) => m.name === "Sam tmp").member, "b".repeat(43));
});

test("after a fold, every folder here under the old name and its secret says the kept name", () => {
  const home = tmp("coffeehouse-link-home-");
  const a = folder(home, "Sam tmp", "b".repeat(43));
  const b = folder(home, "Sam tmp", "b".repeat(43));
  // The same name with another secret is someone else's room file: left alone.
  const other = folder(home, "Sam tmp", "z".repeat(43));
  const kept = folder(home, "Sam", "a".repeat(43));
  assert.equal(renameMemberships(home, RELAY, ROOM, "Sam tmp", "Sam", "b".repeat(43)), 2);
  assert.equal(a.room().name, "Sam");
  assert.equal(b.room().name, "Sam");
  assert.equal(a.room().member, "b".repeat(43), "the secret stays: the relay linked it to the kept name");
  assert.equal(other.room().name, "Sam tmp");
  assert.equal(kept.room().name, "Sam");
  assert.equal(fs.statSync(path.join(a.dir, "room.json")).mode & 0o777, 0o600, "private, like every room file");
});
