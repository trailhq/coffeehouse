// A session the desktop app started in a folder it made (no folder chosen)
// and then moved into a project that has a room. Claude Code's hooks keep the
// old folder in CLAUDE_PROJECT_DIR and only run in the new one; the session
// still lands in the project's room, stays there after a cd into a
// subfolder, and a session started in the project stays in its room when its
// hooks run in another folder it was given. A session that moves from one
// repo into another moves to the other's room, and a published room name is
// shown to whoever joins from it.
//
// Usage: node test/moved-session-e2e.mjs [relayUrl]
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { encodeInvite } from "../src/invite.mjs";
import { Store } from "../src/store.mjs";

const relay = process.argv[2] || "http://localhost:8787";
const here = path.dirname(fileURLToPath(import.meta.url));
const serverJs = path.join(here, "../dist/server.mjs");
const hookJs = path.join(here, "../../hooks/check-inbox.mjs");
delete process.env.CLAUDE_PLUGIN_DATA;

const home = fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-moved-"));
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-app-")));
const scratch = path.join(root, "Claude", "scratch-workspaces", "scratch-1");
const project = path.join(root, "work", "todos");
const added = path.join(root, "work", "notes");
for (const dir of [scratch, path.join(project, "src"), added]) fs.mkdirSync(dir, { recursive: true });

// Servers started here are this process's children: like a session's, they
// read the folder its hooks recorded under CLAUDE_PID, which is this process.
const base = { ...process.env, COFFEEHOUSE_HOME: home, COFFEEHOUSE_PROJECT_DIR: "", UNPAIR_PROJECT_DIR: "", COFFEEHOUSE_RELAY_URL: relay };

async function session(env) {
  const client = new Client({ name: "moved", version: "0" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [serverJs], env: { ...base, ...env, CLAUDE_PID: "" }, stderr: "ignore" }));
  const call = async (tool, args = {}) => {
    const res = await client.callTool({ name: tool, arguments: args });
    return { ok: !res.isError, out: res.content.map((c) => c.text).join("\n") };
  };
  return { client, call };
}

// A hook as Claude Code runs it: in the session's working folder, told it on
// stdin, with the folder the session started in as CLAUDE_PROJECT_DIR.
const hook = (event, cwd, startedIn) =>
  execFileSync(process.execPath, [hookJs, event], {
    cwd,
    input: JSON.stringify({ cwd }),
    env: { ...base, CLAUDE_PROJECT_DIR: startedIn, CLAUDE_PID: String(process.pid) },
  });

// An earlier session left the project in a room.
const earlier = await session({ COFFEEHOUSE_PROJECT_DIR: project });
const started = await earlier.call("start", { name: "Prats", visibility: "public" });
assert.ok(started.ok, started.out);
const room = (await earlier.call("status")).out.match(/ in room (\S+) on /)?.[1];
assert.ok(room, "the project has a room");
await earlier.client.close();
const inTheRoom = (status) => new RegExp(` in room ${room} on `).test(status);

// This session starts in the app's folder, which has no room.
const moved = await session({ CLAUDE_PROJECT_DIR: scratch });
hook("session", scratch, scratch);
assert.match((await moved.call("status")).out, /^Not in a room/, "no room before the move");

// The app moves it into the project: its hooks run there, CLAUDE_PROJECT_DIR unchanged.
hook("prompt", project, scratch);
let status = (await moved.call("status")).out;
assert.ok(inTheRoom(status), `after the move the session is in the project's room: ${status}`);

// Claude cds into a subfolder: still the project's room.
hook("tool", path.join(project, "src"), scratch);
status = (await moved.call("status")).out;
assert.ok(inTheRoom(status), `a cd into a subfolder keeps the room: ${status}`);
await moved.client.close();

// A session started in the project keeps its room when its hooks run in
// another folder it was given (an added working directory).
const inProject = await session({ CLAUDE_PROJECT_DIR: project });
hook("session", project, project);
hook("tool", added, project);
status = (await inProject.call("status")).out;
assert.ok(inTheRoom(status), `a session started in the project stays in its room: ${status}`);
await inProject.client.close();

// A session started in one repo that moves into another: its hooks run in
// the second, CLAUDE_PROJECT_DIR still names the first. It leaves the first
// repo's room for the second's, and comes back when its hooks run in the
// first again.
const billing = path.join(root, "work", "billing");
for (const dir of [path.join(billing, ".git"), path.join(billing, "src")]) fs.mkdirSync(dir, { recursive: true });
// Servers here read the folder hooks recorded for this process: record billing.
hook("session", billing, billing);
const billingStarter = await session({ COFFEEHOUSE_PROJECT_DIR: billing });
const billingStarted = await billingStarter.call("start", { name: "Prats", visibility: "public" });
assert.ok(billingStarted.ok, billingStarted.out);
const billingRoom = (await billingStarter.call("status")).out.match(/ in room (\S+) on /)?.[1];
assert.ok(billingRoom && billingRoom !== room, "the second repo has its own room");
await billingStarter.client.close();
const roaming = await session({ CLAUDE_PROJECT_DIR: project });
hook("session", project, project);
assert.ok(inTheRoom((await roaming.call("status")).out), "starts in the first repo's room");
hook("prompt", path.join(billing, "src"), project);
status = (await roaming.call("status")).out;
assert.match(status, new RegExp(` in room ${billingRoom} on `), `after moving into the second repo, its room: ${status}`);
hook("tool", project, project);
status = (await roaming.call("status")).out;
assert.ok(inTheRoom(status), `back in the first repo, its room again: ${status}`);
await roaming.client.close();

// A repo that publishes the room with a name: whoever joins from it sees it.
const shared = path.join(root, "work", "billing-clone");
fs.mkdirSync(path.join(shared, ".git"), { recursive: true });
const billingCreds = new Store(home, billing).room();
fs.writeFileSync(path.join(shared, ".coffeehouse.json"), JSON.stringify({ name: "Billing crew", invite: encodeInvite(billingCreds) }));
hook("session", shared, shared);
const joiner = await session({ COFFEEHOUSE_PROJECT_DIR: shared });
const joined = await joiner.call("join", { invite: encodeInvite(billingCreds), name: "Ana" });
assert.ok(joined.ok, joined.out);
status = (await joiner.call("status")).out;
assert.match(status, /The room is called "Billing crew"\./, `the published name is the room's: ${status}`);
await joiner.client.close();

console.log("MOVED SESSION PASS");
process.exit(0);
