// The same person in two folders of one repo (a clone and a worktree) joins
// the room from both under one name, and the room still refuses that name
// to anyone else.
//
// Usage: node test/worktree-e2e.mjs [relayUrl]
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { inviteIn } from "./invite-of.mjs";
import { Store } from "../src/store.mjs";

const relay = process.argv[2] || "http://localhost:8787";
const serverJs = path.join(path.dirname(fileURLToPath(import.meta.url)), "../dist/server.mjs");
delete process.env.CLAUDE_PLUGIN_DATA;

async function session(home, label, dir = fs.mkdtempSync(path.join(os.tmpdir(), `${label}-`))) {
  const client = new Client({ name: "worktree", version: "0" });
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [serverJs],
    env: { ...process.env, COFFEEHOUSE_HOME: home, COFFEEHOUSE_PROJECT_DIR: dir, COFFEEHOUSE_RELAY_URL: relay, CLAUDE_PID: "" },
    stderr: "ignore",
  }));
  const call = async (tool, args = {}) => {
    const res = await client.callTool({ name: tool, arguments: args });
    return { ok: !res.isError, out: res.content.map((c) => c.text).join("\n") };
  };
  return { client, call };
}

const mine = fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-me-"));
const theirs = fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-them-"));
const clone = await session(mine, "clone");
const invite = inviteIn((await clone.call("start", { name: "Prats", visibility: "public" })).out);
const worktree = await session(mine, "worktree");
const joined = await worktree.call("join", { invite, name: "Prats" });
assert.ok(joined.ok, `the worktree joins under the same name: ${joined.out}`);
const impostor = await session(theirs, "impostor");
const refused = await impostor.call("join", { invite, name: "Prats" });
assert.ok(!refused.ok && /already taken/.test(refused.out), "someone else still can't take the name");
const sent = await worktree.call("send", { kind: "tell", body: "From the worktree." });
assert.ok(sent.ok, sent.out);
for (const s of [clone, worktree, impostor]) await s.client.close();

// A worktree inside its clone (.claude/worktrees/, as Claude Code makes
// them) shares the clone's room. When that room isn't the one the person
// wants (the clone joined an old invite), joining the right one from the
// worktree gives the worktree that room, and the clone keeps its own.
const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-repo-")));
const git = (...args) => execFileSync("git", args, { cwd: top, stdio: "ignore" });
git("init", "-q");
git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "start");
const wtDir = path.join(top, ".claude", "worktrees", "new-session");
git("worktree", "add", "-q", "-b", "new-session", wtDir);
const tiff = fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-tiff-"));
const staleOwner = await session(theirs, "stale");
const staleInvite = inviteIn((await staleOwner.call("start", { name: "Old", visibility: "public" })).out);
const repoOwner = await session(fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-owner-")), "owner");
const repoInvite = inviteIn((await repoOwner.call("start", { name: "Owner", visibility: "public" })).out);
const tiffClone = await session(tiff, "tclone", top);
assert.ok((await tiffClone.call("join", { invite: staleInvite, name: "Tiff" })).ok, "the clone is in the old room");
const staleRoom = new Store(tiff, top).room().room;
await tiffClone.client.close();
const tiffWt = await session(tiff, "twt", wtDir);
assert.match((await tiffWt.call("status")).out, /This worktree is in the room of its clone/);
const again = await tiffWt.call("join", { invite: staleInvite, name: "Tiff" });
assert.ok(again.ok && /already in that room, through its clone/.test(again.out), again.out);
const moved = await tiffWt.call("join", { invite: repoInvite, name: "Tiff" });
assert.ok(moved.ok, `the worktree joins the repo's room: ${moved.out}`);
const wtRoom = new Store(tiff, wtDir).room();
assert.notEqual(wtRoom.room, staleRoom, "the worktree has the repo's room");
assert.equal(new Store(tiff, wtDir).sharedFrom, null, "as its own");
assert.equal(new Store(tiff, top).room().room, staleRoom, "the clone keeps its room");
await new Promise((r) => setTimeout(r, 2500)); // past the server's folder re-check
const st = (await tiffWt.call("status")).out;
assert.ok(st.includes(`in room ${wtRoom.room}`) && !/room of its clone/.test(st), st);
assert.ok((await tiffWt.call("send", { kind: "tell", body: "From the worktree, in the repo's room." })).ok);
for (const s of [staleOwner, repoOwner, tiffWt]) await s.client.close();
console.log("WORKTREE PASS");
process.exit(0);
