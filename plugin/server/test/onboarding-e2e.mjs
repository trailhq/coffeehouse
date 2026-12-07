// Onboarding against a running relay (npm run dev in relay/), with the
// bundled server, as sessions run it:
// 1. Short codes: a start gives a code; it joins typed any way; any member
//    makes another; the first keeps working; an unknown one says so.
// 2. Private rooms: a one-time code works once; a public room made private
//    keeps its members.
// 3. The repo directory: a room started in a repo, with no file committed,
//    is offered to whoever starts in a clone, and joins by its number.
// 4. Rotation: members stay, the old code says to pull the repo, the badge
//    keeps working, and .coffeehouse.json gets the new invite.
//
// Usage: node test/onboarding-e2e.mjs [relayUrl]

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { decodeInvite, encodeInvite } from "../src/invite.mjs";
import { Store } from "../src/store.mjs";
import { CODE, inviteIn } from "./invite-of.mjs";

const relay = process.argv[2] ?? "http://localhost:8787";
const here = path.dirname(fileURLToPath(import.meta.url));
const serverJs = path.join(here, "../dist/server.mjs");
const tmp = (prefix) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
delete process.env.CLAUDE_PLUGIN_DATA;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Each person has their own Coffeehouse home, as on their own computer.
async function session(projectDir, home = tmp("home-")) {
  const client = new Client({ name: "claude-code", version: "2.1.332" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [serverJs],
      cwd: projectDir,
      env: { ...process.env, COFFEEHOUSE_HOME: home, COFFEEHOUSE_PROJECT_DIR: projectDir, COFFEEHOUSE_RELAY_URL: relay, UNPAIR_RELAY_URL: "", COFFEEHOUSE_CLIENT_FEATURES: "commands,wake" },
      stderr: "ignore",
    }),
  );
  const call = async (name, args = {}) => {
    const res = await client.callTool({ name, arguments: args });
    const out = res.content.map((c) => c.text).join("\n");
    if (res.isError) throw new Error(`${name} failed: ${out}`);
    return out;
  };
  return { client, call, home, dir: projectDir, close: () => client.close() };
}
async function until(what, check, ms = 15_000) {
  const end = Date.now() + ms;
  for (;;) {
    const got = await check();
    if (got) return got;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await wait(300);
  }
}
const git = (dir, ...args) => execFileSync("git", ["-C", dir, "-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

// 1. Short codes.
const a = await session(tmp("proj-a-"));
const started = await a.call("pair_start", { name: "Asha", visibility: "public" });
const code = inviteIn(started);
assert.match(code, CODE, started);
assert.doesNotMatch(started, /up1\./);
const b = await session(tmp("proj-b-"));
await b.call("pair_join", { invite: code.toLowerCase().replace(/-/g, ""), name: "Bilal" });
assert.match(await until("Bilal to see Asha", async () => ((await b.call("pair_status")).includes("Asha") ? b.call("pair_status") : null)), /Asha/);
const bCode = inviteIn(await b.call("pair_invite"));
assert.match(bCode, CODE);
const c = await session(tmp("proj-c-"));
assert.match(await c.call("pair_join", { invite: bCode, name: "Chen" }), /Joined as Chen/);
const d = await session(tmp("proj-d-"));
assert.match(await d.call("pair_join", { invite: code, name: "Dana" }), /Joined as Dana/, "the first code still works");
const x = await session(tmp("proj-x-"));
await assert.rejects(x.call("pair_join", { invite: "ZZZZ-ZZZZ-ZZZZ-ZZZZ", name: "Nobody" }), /no invite with that code/);
// A script or older caller that leaves visibility out gets a public room.
const y = await session(tmp("proj-y-"));
assert.match(inviteIn(await y.call("pair_start", { name: "Yuki" })), CODE, "no visibility: a public room");
await y.close();
console.log("codes ok");

// 2. Private rooms.
const p = await session(tmp("proj-p-"));
const privCode = inviteIn(await p.call("pair_start", { name: "Priya", visibility: "private" }));
const q = await session(tmp("proj-q-"));
assert.match(await q.call("pair_join", { invite: privCode, name: "Quinn" }), /Joined as Quinn/);
await assert.rejects(x.call("pair_join", { invite: privCode, name: "Second" }), /already used/);
assert.match(await a.call("pair_make_private"), /private/i);
await b.close();
const b2 = await session(b.dir, b.home);
await until("Bilal back in the room after it went private", async () => /Asha|Chen|Dana/.test(await b2.call("pair_status")));
console.log("private ok");

// 3. The repo directory.
const repo = tmp("repo-");
git(repo, "init", "-q", "-b", "main");
fs.writeFileSync(path.join(repo, "README.md"), "hi");
git(repo, "add", ".");
git(repo, "commit", "-q", "-m", "first");
const r = await session(repo);
const rStarted = await r.call("pair_start", { name: "Rhea", visibility: "public" });
const rCode = inviteIn(rStarted);
await until("the room listed under its repo", () => (new Store(r.home, repo).room()?.registered ?? []).length > 0);
const clone = path.join(tmp("clone-"), "repo");
execFileSync("git", ["clone", "-q", `file://${repo}`, clone], { stdio: "ignore" });
const e = await session(clone);
const offered = await e.call("pair_start", { name: "Emil", visibility: "public" });
assert.match(offered, /No room was started: this repo already has one/);
assert.match(offered, /0\. "[^"]+" \(public, listed on the relay by a member of that room\): join it with pair_join \{ repo_room: 0 \}/);
assert.match(await e.call("pair_join", { repo_room: 0, name: "Emil" }), /Joined as Emil/);
console.log("directory ok");

// 4. Rotation.
const before = new Store(r.home, repo).room();
fs.writeFileSync(path.join(repo, ".coffeehouse.json"), `${JSON.stringify({ invite: encodeInvite(before) }, null, 2)}\n`);
const badge = (await r.call("pair_badge", { link: "https://example.com" })).match(/https?:\/\/\S+\/badge\/[A-Za-z0-9_-]{22}/)[0];
const rotated = await r.call("pair_rotate");
assert.match(rotated, /invite was changed/);
const after = new Store(r.home, repo).room();
assert.notEqual(after.token, before.token);
assert.equal(decodeInvite(JSON.parse(fs.readFileSync(path.join(repo, ".coffeehouse.json"), "utf8")).invite).token, after.token, "the repo file has the new invite");
await assert.rejects(x.call("pair_join", { invite: rCode, name: "Late" }), /invite was changed: pull the repo/);
const badgeRes = await fetch(`${badge}.json`);
assert.equal(badgeRes.status, 200, "the badge from before still answers");
await e.close();
const e2 = await session(clone, e.home);
assert.equal(new Store(e.home, clone).room().token, before.token, "Emil still holds the old token");
await until("Emil back in with the old token", async () => /Rhea/.test(await e2.call("pair_status")));
console.log("rotation ok");

for (const s of [a, b2, c, d, x, p, q, r, e2]) await s.close();
console.log("ONBOARDING E2E PASS");
