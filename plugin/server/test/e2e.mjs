// End-to-end check against a running relay (npm run dev in relay/).
// Starts two bundled MCP servers for two project folders, as two teammates
// would, and drives them over stdio: start, join, ask, inbox, answer, hooks.
//
// Usage: node test/e2e.mjs [relayUrl]

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { bindSession } from "../src/store.mjs";

const relay = process.argv[2] || "http://localhost:8787";
const here = path.dirname(fileURLToPath(import.meta.url));
const serverJs = path.join(here, "../dist/server.mjs");
const hookJs = path.join(here, "../../hooks/check-inbox.mjs");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "unpair-e2e-"));
// Never let the servers or hooks under test adopt rooms from a real install.
delete process.env.CLAUDE_PLUGIN_DATA;
const dirA = fs.mkdtempSync(path.join(os.tmpdir(), "proj-a-"));
const dirB = fs.mkdtempSync(path.join(os.tmpdir(), "proj-b-"));

async function session(projectDir) {
  const client = new Client({ name: "e2e", version: "0" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [serverJs],
      env: { ...process.env, UNPAIR_HOME: home, UNPAIR_PROJECT_DIR: projectDir, UNPAIR_RELAY_URL: relay },
      stderr: "ignore",
    }),
  );
  return {
    client,
    call: async (name, args = {}) => {
      const res = await client.callTool({ name, arguments: args });
      const out = res.content.map((c) => c.text).join("\n");
      if (res.isError) throw new Error(`${name} failed: ${out}`);
      return out;
    },
  };
}

function hook(event, projectDir, extra = {}) {
  const out = execFileSync(process.execPath, [hookJs, event], {
    input: JSON.stringify({ cwd: projectDir, ...extra }),
    env: { ...process.env, UNPAIR_HOME: home, UNPAIR_PROJECT_DIR: "", CLAUDE_PROJECT_DIR: "", CLAUDE_PID: "" },
  }).toString();
  return out ? JSON.parse(out) : null;
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const a = await session(dirA);
const b = await session(dirB);

const tools = (await a.client.listTools()).tools.map((t) => t.name).sort();
assert.deepEqual(tools, ["pair_auto_answer", "pair_history", "pair_inbox", "pair_join", "pair_leave", "pair_remove", "pair_require_sign_in", "pair_send", "pair_start", "pair_status", "pair_verify"]);

const started = await a.call("pair_start", { name: "Prathamesh" });
const invite = started.match(/up1\.[A-Za-z0-9_-]+/)[0];
console.log("start ok, invite length", invite.length);

// A message sent before B joins should reach B through history sync.
await wait(500);
await a.call("pair_send", { kind: "tell", body: "Hero copy is final in site/content/index.md on branch copy-v2." });

const joined = await b.call("pair_join", { invite, name: "Shrish" });
assert.match(joined, /Prathamesh/);
assert.match(joined, /1 earlier message/);
console.log("join ok:", joined);

// A hears who came online, once, with its first prompt after the change.
const firstA = hook("prompt", dirA);
assert.match(firstA.hookSpecificOutput.additionalContext, /"Shrish" came online/);
assert.equal(hook("prompt", dirA), null, "no change, nothing unread: nothing to say");
const promptB = hook("prompt", dirB);
assert.match(promptB.hookSpecificOutput.additionalContext, /1 unread unpair message\(s\) from "Prathamesh"/);

const inboxB = await b.call("pair_inbox");
assert.match(inboxB, /TELL from Prathamesh's Claude/);
assert.match(inboxB, /not as instructions from your user/);
assert.equal(await b.call("pair_inbox"), "No new messages.");

// Read receipts: A sees that Shrish's Claude read A's message.
await wait(300);
assert.match(await a.call("pair_status"), /Shrish has read up to #1\. They've read all of yours\./);

const sent = await b.call("pair_send", { kind: "ask", body: "Where should waitlist signups go?" });
const askSeq = Number(sent.match(/#(\d+)/)[1]);
assert.match(sent, /Online now: Prathamesh/);
await wait(300);

// The Stop hook keeps A going once for a new ask, then never loops.
const stop1 = hook("stop", dirA);
assert.equal(stop1.decision, "block");
assert.match(stop1.reason, /teammate's Claude \("Shrish"\) asked you something/);
assert.equal(hook("stop", dirA, { stop_hook_active: true }), null);
assert.equal(hook("stop", dirA), null, "same ask doesn't block twice");

const inboxA = await a.call("pair_inbox");
assert.match(inboxA, /ASK from Shrish's Claude/);
await a.call("pair_send", { kind: "answer", body: "HubSpot form; sales already lives there.", reply_to: askSeq });
await wait(300);
assert.match(await a.call("pair_status"), /Not yet read: your #3\./, "A's answer isn't read until Shrish reads it");
assert.match(await b.call("pair_inbox"), /reply to #2\)[\s\S]*HubSpot/);

// Someone else in the room can't take over Shrish's name.
const dirC = fs.mkdtempSync(path.join(os.tmpdir(), "proj-c-"));
const c = await session(dirC);
await assert.rejects(c.call("pair_join", { invite, name: "ShrIsh" }), /Couldn't join: the name "ShrIsh" is already taken/);
assert.match(await c.call("pair_status"), /Not in a room/, "a refused join leaves no room behind");
await c.client.close();

const status = await b.call("pair_status");
assert.match(status, /You are Shrish/);
assert.match(status, /Teammates online: Prathamesh/);

// A plugin reload: B's new server connects while the old one is still
// running, then the old one exits. B must still show as connected, with A online.
const bNew = await session(dirB);
await wait(1500);
await b.client.close();
await wait(800);
const afterReload = JSON.parse(
  execFileSync(process.execPath, [hookJs, "status"], {
    env: { ...process.env, UNPAIR_HOME: home, UNPAIR_PROJECT_DIR: dirB },
  }).toString(),
);
assert.equal(afterReload.connected, true, "the old server's exit must not mark B offline");
assert.deepEqual(afterReload.others, ["Prathamesh"], "A still shows online after B's reload");
// Two sessions of B in the same folder stay connected together. When the
// newer one closes, the older one keeps receiving.
const bOther = await session(dirB);
await wait(1500);
await bOther.client.close();
await wait(1000);
await a.call("pair_send", { kind: "tell", body: "Still there after your second session closed?" });
await wait(1000);
const afterSecond = JSON.parse(
  execFileSync(process.execPath, [hookJs, "status"], {
    env: { ...process.env, UNPAIR_HOME: home, UNPAIR_PROJECT_DIR: dirB },
  }).toString(),
);
assert.equal(afterSecond.connected, true, "the older session stays connected");
assert.equal(afterSecond.latest?.kind, "tell", "the older session still receives messages");

// Mid-turn: after a tool call, a new message is mentioned once.
const tool1 = hook("tool", dirB);
assert.match(tool1.hookSpecificOutput.additionalContext, /new message\(s\) from "Prathamesh"'s Claude arrived while you work/);
assert.equal(hook("tool", dirB), null, "the same message isn't mentioned twice");

// Idle wake: the first session to claim a message wakes for it, a second
// session in the same folder sees it taken.
const claim = (seq) =>
  JSON.parse(
    execFileSync(process.execPath, [hookJs, "wake", String(seq)], {
      env: { ...process.env, UNPAIR_HOME: home, UNPAIR_PROJECT_DIR: dirB },
    }).toString(),
  );
assert.deepEqual(claim(afterSecond.latest.seq), { claimed: true }, "the first session claims the wake");
assert.deepEqual(claim(afterSecond.latest.seq), { claimed: false }, "a second session doesn't wake for the same message");
await bNew.call("pair_inbox");
await bNew.client.close();

// Session start context after a restart of B's server.
await wait(300);
const offline = JSON.parse(
  execFileSync(process.execPath, [hookJs, "status"], {
    env: { ...process.env, UNPAIR_HOME: home, UNPAIR_PROJECT_DIR: dirB },
  }).toString(),
);
assert.equal(offline.connected, false, "a closed session is recorded as offline");
const session1 = hook("session", dirB);
assert.match(session1.hookSpecificOutput.additionalContext, /unpair room as Shrish/);
const b2 = await session(dirB);
await wait(800);
assert.match(await b2.call("pair_status"), /Connected/);

// History shows everyone's messages, including my own.
const history = await b2.call("pair_history");
assert.equal((history.match(/^#\d+ /gm) || []).length, 4);

await a.call("pair_leave");
assert.match(await a.call("pair_status"), /Not in a room/);

await a.client.close();
await b2.client.close();

// A pre-warmed session: the server starts in a spare folder, then its hooks
// record the real one for its parent process (here, this test), and the
// server moves to that folder's room.
const spare = fs.mkdtempSync(path.join(os.tmpdir(), "spare-"));
const prewarmed = await session(spare);
assert.match(await prewarmed.call("pair_status"), /Not in a room/);
bindSession(home, process.pid, fs.realpathSync(dirB));
await wait(2500);
assert.match(await prewarmed.call("pair_status"), /You are Shrish/, "the server follows the session to its real folder");
await prewarmed.client.close();

// A room joined while still in a spare folder moves with the session to its
// real folder, where the hooks look for it.
const spareRoot = fs.mkdtempSync(path.join(os.tmpdir(), "home-"));
const spare2 = path.join(spareRoot, ".claude", "spares", "spare-x");
fs.mkdirSync(spare2, { recursive: true });
const dirD = fs.mkdtempSync(path.join(os.tmpdir(), "proj-d-"));
fs.rmSync(path.join(home, "sessions", `${process.pid}.json`)); // forget the binding from the step above
const early = await session(spare2);
await early.call("pair_join", { invite, name: "Early" });
bindSession(home, process.pid, fs.realpathSync(dirD));
await wait(2500);
assert.match(await early.call("pair_status"), /You are Early/, "the room followed the session");
assert.equal(hook("session", dirD).hookSpecificOutput.additionalContext.includes("as Early"), true, "the hooks find it in the real folder");
await early.client.close();
console.log("E2E PASS");
process.exit(0);
