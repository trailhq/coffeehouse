// The same person in two folders of one repo (a clone and a worktree) joins
// the room from both under one name, and the room still refuses that name
// to anyone else.
//
// Usage: node test/worktree-e2e.mjs [relayUrl]
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const relay = process.argv[2] || "http://localhost:8787";
const serverJs = path.join(path.dirname(fileURLToPath(import.meta.url)), "../dist/server.mjs");
delete process.env.CLAUDE_PLUGIN_DATA;

async function session(home, label) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `${label}-`));
  const client = new Client({ name: "worktree", version: "0" });
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [serverJs],
    env: { ...process.env, UNPAIR_HOME: home, UNPAIR_PROJECT_DIR: dir, UNPAIR_RELAY_URL: relay, CLAUDE_PID: "" },
    stderr: "ignore",
  }));
  const call = async (tool, args = {}) => {
    const res = await client.callTool({ name: tool, arguments: args });
    return { ok: !res.isError, out: res.content.map((c) => c.text).join("\n") };
  };
  return { client, call };
}

const mine = fs.mkdtempSync(path.join(os.tmpdir(), "unpair-me-"));
const theirs = fs.mkdtempSync(path.join(os.tmpdir(), "unpair-them-"));
const clone = await session(mine, "clone");
const invite = (await clone.call("pair_start", { name: "Prats" })).out.match(/up1\.[A-Za-z0-9_-]+/)[0];
const worktree = await session(mine, "worktree");
const joined = await worktree.call("pair_join", { invite, name: "Prats" });
assert.ok(joined.ok, `the worktree joins under the same name: ${joined.out}`);
const impostor = await session(theirs, "impostor");
const refused = await impostor.call("pair_join", { invite, name: "Prats" });
assert.ok(!refused.ok && /already taken/.test(refused.out), "someone else still can't take the name");
const sent = await worktree.call("pair_send", { kind: "tell", body: "From the worktree." });
assert.ok(sent.ok, sent.out);
// Leaving from the worktree keeps the name: the clone is still in the room with it.
const leftWorktree = await worktree.call("pair_leave");
assert.match(leftWorktree.out, /stays yours: another folder/, leftWorktree.out);
const stillTaken = await impostor.call("pair_join", { invite, name: "Prats" });
assert.ok(!stillTaken.ok && /already taken/.test(stillTaken.out), "the clone keeps the name");
const sentAfter = await clone.call("pair_send", { kind: "tell", body: "From the clone, after the worktree left." });
assert.ok(sentAfter.ok, sentAfter.out);
// Leaving from the last folder gives it back.
const leftClone = await clone.call("pair_leave");
assert.match(leftClone.out, /is free again/, leftClone.out);
const taken = await impostor.call("pair_join", { invite, name: "Prats" });
assert.ok(taken.ok, `the name is free after the last folder leaves: ${taken.out}`);
for (const s of [clone, worktree, impostor]) await s.client.close();
console.log("WORKTREE PASS");
process.exit(0);
