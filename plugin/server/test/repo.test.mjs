// A repo's identity for the relay's directory (its first commit), and who
// lists a room under it.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { openFromRepo, sealForRepo } from "../src/codes.mjs";
import { listRepoRooms, registerRepoRoom } from "../src/relay-client.mjs";
import { repoKeyOf, rootCommits, shouldRegister } from "../src/repo.mjs";

const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const git = (dir, ...args) => execFileSync("git", ["-C", dir, "-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
function repoWithCommit(name = "a") {
  const dir = tmp("repo-");
  git(dir, "init", "-q", "-b", "main");
  fs.writeFileSync(path.join(dir, name), name);
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", name);
  return dir;
}
const INVITE = { relayUrl: "https://relay.example.com", room: "a".repeat(24), token: "t".repeat(43), key: "k".repeat(43) };

test("rootCommits finds the first commit", () => {
  const dir = repoWithCommit();
  const first = git(dir, "rev-parse", "HEAD");
  fs.writeFileSync(path.join(dir, "b"), "b");
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "b");
  assert.deepEqual(rootCommits(dir), [first]);
  fs.mkdirSync(path.join(dir, "sub"));
  assert.deepEqual(rootCommits(path.join(dir, "sub")), [first], "from a folder inside the repo too");
});

test("no commits gives []", () => {
  const dir = tmp("repo-");
  git(dir, "init", "-q");
  assert.deepEqual(rootCommits(dir), []);
  assert.deepEqual(rootCommits(tmp("not-a-repo-")), []);
});

test("a shallow clone gives []", () => {
  const origin = repoWithCommit();
  fs.writeFileSync(path.join(origin, "b"), "b");
  git(origin, "add", ".");
  git(origin, "commit", "-q", "-m", "b");
  const clone = path.join(tmp("clone-"), "c");
  execFileSync("git", ["clone", "-q", "--depth", "1", `file://${origin}`, clone], { stdio: "ignore" });
  assert.deepEqual(rootCommits(clone), []);
});

test("merged unrelated histories give two, sorted", () => {
  const dir = repoWithCommit("a");
  const other = repoWithCommit("z");
  git(dir, "fetch", "-q", other, "main:other");
  git(dir, "merge", "-q", "--allow-unrelated-histories", "-m", "merge", "other");
  const roots = rootCommits(dir);
  assert.equal(roots.length, 2);
  assert.deepEqual(roots, [...roots].sort());
});

test("repoKey is stable", () => {
  assert.equal(repoKeyOf("abc"), repoKeyOf("abc"));
  assert.notEqual(repoKeyOf("abc"), repoKeyOf("abd"));
  assert.match(repoKeyOf("abc"), /^[A-Za-z0-9_-]{43}$/);
});

test("sealForRepo round-trips and fails with another commit", async () => {
  const sealed = await sealForRepo("c0ffee", INVITE);
  assert.deepEqual(await openFromRepo("c0ffee", sealed), INVITE);
  await assert.rejects(openFromRepo("beef", sealed));
});

test("shouldRegister: creator yes; member with the repo file yes; a non-creator without the repo file doesn't register", () => {
  assert.equal(shouldRegister({ creator: true, repoFilePublishesThisRoom: false }), true);
  assert.equal(shouldRegister({ creator: false, repoFilePublishesThisRoom: true }), true);
  assert.equal(shouldRegister({ creator: false, repoFilePublishesThisRoom: false }), false);
});

test("registerRepoRoom and listRepoRooms talk to the relay's /repos", async () => {
  const room = { ...INVITE, member: "m".repeat(43) };
  let sent;
  const ok = await registerRepoRoom(room, "R".repeat(43), { label: "acme/payments", sealed: "s".repeat(40) }, async (url, init) => {
    sent = { url: String(url), body: JSON.parse(init.body) };
    return new Response("{}");
  });
  assert.equal(ok, "ok");
  assert.equal(sent.url, `https://relay.example.com/repos/${"R".repeat(43)}/rooms`);
  assert.deepEqual(sent.body, { room: INVITE.room, token: INVITE.token, member: "m".repeat(43), label: "acme/payments", sealed: "s".repeat(40) });
  assert.equal(await registerRepoRoom(room, "R".repeat(43), { label: "x" }, async () => new Response("this relay has no repo directory", { status: 404 })), "off");
  assert.equal(await registerRepoRoom(room, "R".repeat(43), { label: "x" }, async () => new Response("Coffeehouse relay.", { status: 404 })), "unsupported");
  const rooms = [{ room: INVITE.room, visibility: "public", label: "acme/payments", ask: [], sealed: "s".repeat(40) }];
  assert.deepEqual(await listRepoRooms(INVITE.relayUrl, "R".repeat(43), async () => new Response(JSON.stringify({ rooms }))), rooms);
  assert.equal(await listRepoRooms(INVITE.relayUrl, "R".repeat(43), async () => new Response("this relay has no repo directory", { status: 404 })), "off");
});
