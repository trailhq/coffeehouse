// One person with two Claude Code sessions open in the same folder asks a
// teammate something from one of them. The teammate's answer goes back to
// that session, even after the other session read its inbox first.
//
// Usage: node test/same-folder-e2e.mjs [relayUrl]
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { Store } from "../src/store.mjs";

const relay = process.argv[2] || "http://localhost:8787";
const here = path.dirname(fileURLToPath(import.meta.url));
const serverJs = path.join(here, "../dist/server.mjs");
const hookJs = path.join(here, "../../hooks/check-inbox.mjs");
delete process.env.CLAUDE_PLUGIN_DATA;

// Each session's server runs under its own parent process, as each Claude
// Code session's does: a shell that stays up while the server runs.
async function session(home, dir) {
  const client = new Client({ name: "claude-code", version: "2.1.332" });
  const transport = new StdioClientTransport({
    command: "/bin/sh",
    args: ["-c", `"${process.execPath}" "${serverJs}"; :`],
    env: { ...process.env, COFFEEHOUSE_HOME: home, COFFEEHOUSE_PROJECT_DIR: dir, COFFEEHOUSE_RELAY_URL: relay, COFFEEHOUSE_CLIENT_FEATURES: "commands,wake", CLAUDE_PID: "" },
    stderr: "ignore",
  });
  await client.connect(transport);
  const call = async (name, args = {}) => {
    const res = await client.callTool({ name, arguments: args });
    const out = res.content.map((c) => c.text).join("\n");
    if (res.isError) throw new Error(`${name} failed: ${out}`);
    return out;
  };
  // What that session's hooks get as CLAUDE_PID: the server's parent.
  const hook = (event) => {
    const out = execFileSync(process.execPath, [hookJs, event], {
      input: JSON.stringify({ cwd: dir }),
      env: { ...process.env, COFFEEHOUSE_HOME: home, COFFEEHOUSE_PROJECT_DIR: dir, CLAUDE_PID: String(transport.pid) },
    }).toString();
    return out ? JSON.parse(out) : null;
  };
  return { client, call, hook };
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, check) {
  for (let i = 0; i < 50; i++) {
    if (check()) return;
    await wait(100);
  }
  throw new Error(`timed out waiting for ${what}`);
}

const mine = fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-me-"));
const folder = fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-monorepo-"));
const theirs = fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-them-"));

const theirRepo = fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-their-repo-"));
const teammate = await session(theirs, theirRepo);
const invite = (await teammate.call("pair_start", { name: "Rushabh" })).match(/up1\.[A-Za-z0-9_-]+/)[0];
const asker = await session(mine, folder);
await asker.call("pair_join", { invite, name: "Shrish" });
const other = await session(mine, folder);
assert.match(await other.call("pair_status"), /You are Shrish in room/, "the second session shares the folder's room");

const sent = await asker.call("pair_send", { kind: "ask", body: "lowercase or not?", to: ["Rushabh"] });
const askSeq = Number(sent.match(/Sent as #(\d+)/)[1]);
await until("the question to reach the teammate", () => new Store(theirs, theirRepo).messages().some((m) => m.seq === askSeq));
assert.match(await teammate.call("pair_inbox"), /lowercase or not\?/);
await teammate.call("pair_send", { kind: "answer", reply_to: askSeq, body: "Lowercase, like the website." });
await teammate.call("pair_send", { kind: "tell", body: "PR 37 is merged." });

const store = new Store(mine, folder);
await until("both messages to reach my folder", () => store.messages().some((m) => /PR 37/.test(m.body)));

// The other session, busy on something else, is told only of the tell.
const otherTool = other.hook("tool");
assert.doesNotMatch(JSON.stringify(otherTool ?? ""), /repl/);
const otherInbox = await other.call("pair_inbox");
assert.match(otherInbox, /PR 37 is merged/);
assert.doesNotMatch(otherInbox, /Lowercase, like the website/, "the answer is held for the session that asked");

// The session that asked still gets it: told at its next pause, then read.
assert.match(asker.hook("tool").hookSpecificOutput.additionalContext, /repl\(ies\) to what this session sent/);
assert.match(asker.hook("prompt").hookSpecificOutput.additionalContext, /"Rushabh"'s Claude replied to what this session sent/);
const askerInbox = await asker.call("pair_inbox");
assert.match(askerInbox, /ANSWER from Rushabh's Claude to Shrish .*\(reply to #\d+\):\nLowercase, like the website\./);
assert.equal(await asker.call("pair_inbox"), "No new messages.");
assert.equal(asker.hook("stop"), null, "nothing left to tell");

for (const s of [teammate, asker, other]) await s.client.close();
console.log("SAME FOLDER PASS");
process.exit(0);
