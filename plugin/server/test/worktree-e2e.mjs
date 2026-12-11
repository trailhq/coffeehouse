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
import { inviteIn } from "./invite-of.mjs";

// Made-up people, new on every run: kept out of the relay's usage counts.
process.env.COFFEEHOUSE_NO_COUNT = "1";

const relay = process.argv[2] || "http://localhost:8787";
const serverJs = path.join(path.dirname(fileURLToPath(import.meta.url)), "../dist/server.mjs");
delete process.env.CLAUDE_PLUGIN_DATA;

async function session(home, label) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `${label}-`));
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
console.log("WORKTREE PASS");
process.exit(0);
