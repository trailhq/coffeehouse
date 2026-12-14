import { execFileSync } from "node:child_process";
// Which room a session is in as it moves between folders (hookProjectDir),
// and the room name a repo publishes next to its invite.
import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { encodeInvite, repoInvite } from "../src/invite.mjs";
import { publishRoom } from "../src/rooms.mjs";
import { Store, hookProjectDir } from "../src/store.mjs";

const tmp = (prefix) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
const ROOM = { relayUrl: "https://relay.example", room: "a".repeat(24), token: "t", key: "k", name: "Prats", member: "m" };

// Two repos and a plain folder, each repo with a subfolder; repo A in a room.
function world() {
  const home = tmp("coffeehouse-home-");
  const root = tmp("coffeehouse-follow-");
  const a = path.join(root, "repo-a");
  const b = path.join(root, "repo-b");
  const plain = path.join(root, "plain");
  for (const dir of [path.join(a, ".git"), path.join(a, "src"), path.join(b, ".git"), path.join(b, "src"), plain]) fs.mkdirSync(dir, { recursive: true });
  new Store(home, a).saveRoom(ROOM);
  return { home, a, b, plain };
}
const env = (startedIn) => ({ CLAUDE_PROJECT_DIR: startedIn });

test("a session started in repo A that moves to repo B is in repo B, and back in A when it returns", () => {
  const { home, a, b } = world();
  assert.equal(hookProjectDir(env(a), a, null, home), a);
  assert.equal(hookProjectDir(env(a), path.join(b, "src"), a, home), b, "repo B's root, not the subfolder");
  assert.equal(hookProjectDir(env(a), path.join(b, "src"), b, home), b);
  assert.equal(hookProjectDir(env(a), path.join(a, "src"), b, home), a);
});

// Found on 2026-12-13: a desktop-app session started in "/" was in a room
// there, moved to a folder of its own, left and started a new room; the cwd
// change never counted ("/" holds every folder), so both rooms were "/".
test("a session that started in the filesystem's root and moves to a folder is in that folder, not the root's room", () => {
  const { home, b, plain } = world();
  new Store(home, "/").saveRoom({ ...ROOM, room: "b".repeat(24) });
  const fromRoot = { CLAUDE_PROJECT_DIR: "/" };
  assert.equal(hookProjectDir(fromRoot, "/", null, home), "/", "in the root itself, the root's room");
  assert.equal(hookProjectDir(fromRoot, plain, "/", home), plain, "a plain folder is its own, not the root's room");
  assert.equal(hookProjectDir(fromRoot, path.join(b, "src"), "/", home), b, "a repo is its root");
  assert.equal(hookProjectDir(fromRoot, plain, plain, home), plain, "and stays there");
  assert.equal(hookProjectDir({}, plain, "/", home), plain, "recorded as the root by an older version: the same");
});

test("a cd into a subfolder, or out of every repo, keeps the room", () => {
  const { home, a, plain } = world();
  assert.equal(hookProjectDir(env(a), path.join(a, "src"), a, home), a);
  assert.equal(hookProjectDir(env(a), plain, a, home), a);
});

test("a package with a room of its own inside the start folder is its own room", () => {
  const { home, a } = world();
  const pkg = path.join(a, "packages", "web");
  fs.mkdirSync(pkg, { recursive: true });
  new Store(home, pkg).saveRoom({ ...ROOM, room: "b".repeat(24) });
  assert.equal(hookProjectDir(env(a), path.join(pkg, "src"), a, home), pkg);
});

test("a folder outside any repo with a published room is that room's folder", () => {
  const { home, a, plain } = world();
  fs.writeFileSync(path.join(plain, ".coffeehouse.json"), JSON.stringify({ invite: encodeInvite(ROOM) }));
  fs.mkdirSync(path.join(plain, "notes"));
  assert.equal(hookProjectDir(env(a), path.join(plain, "notes"), a, home), plain);
});

test("an agent that names no start folder (Codex, Grok) follows its recorded folder the same way", () => {
  const { home, a, b } = world();
  assert.equal(hookProjectDir({ CLAUDE_PROJECT_DIR: "${CLAUDE_PROJECT_DIR}" }, path.join(a, "src"), a, home), a);
  assert.equal(hookProjectDir({}, path.join(b, "src"), a, home), b);
});

test("with no cwd (the room pane) the named folder is used", () => {
  const { home, a } = world();
  assert.equal(hookProjectDir(env(a), undefined, null, home), a);
});

test("a published room's name is read, cleaned, and optional", () => {
  const dir = tmp("coffeehouse-name-");
  const file = path.join(dir, ".coffeehouse.json");
  fs.writeFileSync(file, JSON.stringify({ name: "Checkout\nteam <b>", invite: encodeInvite(ROOM) }));
  assert.equal(repoInvite(dir).roomName, "Checkout team b");
  fs.writeFileSync(file, JSON.stringify({ name: "x".repeat(200), invite: encodeInvite(ROOM) }));
  assert.equal(repoInvite(dir).roomName.length, 60);
  fs.writeFileSync(file, JSON.stringify({ invite: encodeInvite(ROOM) }));
  assert.equal(repoInvite(dir).roomName, null, "older files without a name still read");
  fs.writeFileSync(file, JSON.stringify({ name: 42, invite: encodeInvite(ROOM) }));
  assert.equal(repoInvite(dir).roomName, null);
  assert.equal(repoInvite(dir).room, ROOM.room);
});

test("publishing writes the room's name, and keeps a name the file already has", () => {
  const home = tmp("coffeehouse-home-");
  const dir = path.join(tmp("coffeehouse-pub-"), "shop");
  fs.mkdirSync(path.join(dir, ".git"), { recursive: true });
  const store = new Store(home, dir);
  store.saveRoom(ROOM);
  assert.equal(publishRoom(store, os.tmpdir()).ok, true);
  const file = path.join(dir, ".coffeehouse.json");
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).name, "shop", "the repo's folder without a label");

  fs.rmSync(file);
  store.saveRoom({ ...ROOM, label: "Checkout redesign" });
  publishRoom(store, os.tmpdir());
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).name, "Checkout redesign", "the room's own label");

  fs.writeFileSync(file, JSON.stringify({ name: "Kept", relay: "https://relay.example" }));
  publishRoom(store, os.tmpdir());
  const written = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.deepEqual([written.name, written.relay, repoInvite(dir).room], ["Kept", "https://relay.example", ROOM.room]);
  // Sharing is the person's choice to list it under the repo too.
  assert.equal(store.room().repoShare, true);
});

test("publishing names the room for the repo's origin, as the pane does, not the folder", () => {
  const home = tmp("coffeehouse-home-");
  const dir = path.join(tmp("coffeehouse-pub-"), "project");
  fs.mkdirSync(dir, { recursive: true });
  execFileSync("git", ["init", "-q", dir]);
  execFileSync("git", ["-C", dir, "remote", "add", "origin", "git@github.com:acme/storefront.git"]);
  const store = new Store(home, dir);
  store.saveRoom(ROOM);
  assert.equal(publishRoom(store, os.tmpdir()).ok, true);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, ".coffeehouse.json"), "utf8")).name, "storefront");
});
