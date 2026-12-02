// A room is entered per session: the session that starts or joins it is in,
// another session in the same folder is out until it joins, and stepping out
// keeps the person's place in the room.
//
// One server process stands in for each session in turn: the server learns
// which session it serves from what the hooks record for its parent (this
// process), so rewriting that record is a new session in the same folder.
//
// Usage: node test/session-e2e.mjs [relayUrl]
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { Store, bindSession } from "../src/store.mjs";

const relay = process.argv[2] || "http://localhost:8787";
const serverJs = path.join(path.dirname(fileURLToPath(import.meta.url)), "../dist/server.mjs");
delete process.env.CLAUDE_PLUGIN_DATA;

const home = fs.mkdtempSync(path.join(os.tmpdir(), "unpair-session-"));
const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "proj-session-")));
const iAm = (sessionId) => bindSession(home, process.pid, dir, sessionId);

iAm("first");
const client = new Client({ name: "session", version: "0" });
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
const store = () => new Store(home, dir);

// The session that starts the room is in it; the folder's other sessions aren't.
const started = await call("pair_start", { name: "Rushabh", topic: "naming" });
assert.ok(started.ok, started.out);
assert.equal(store().room().newSessions, "out");
assert.match((await call("pair_status")).out, /Topic: "naming"\.[\s\S]*This session is in the room\. New sessions in this folder start outside it/);
assert.ok((await call("pair_send", { kind: "tell", body: "From the first session." })).ok);

// A second session in the same folder: the room doesn't follow it.
iAm("second");
const outside = await call("pair_status");
assert.match(outside.out, /as Rushabh, but this session is not in it/);
const refused = await call("pair_send", { kind: "tell", body: "Should not go." });
assert.ok(!refused.ok && /this session isn't in it/.test(refused.out), refused.out);
assert.ok(!(await call("pair_inbox")).ok);
assert.equal(store().messages().length, 1, "nothing was sent from the session that is out");
const wrongRoom = await call("pair_join", { invite: started.out.match(/up1\.[A-Za-z0-9_-]+/)[0], name: "Rushabh" });
assert.ok(!wrongRoom.ok && /call pair_join without an invite/.test(wrongRoom.out), wrongRoom.out);

// It joins by asking, with no invite, and is then in like the first.
const entered = await call("pair_join");
assert.match(entered.out, /This session is now in the room as Rushabh, on the topic "naming"\./);
assert.ok((await call("pair_send", { kind: "tell", body: "From the second session." })).ok);

// Its topic is its own.
assert.match((await call("pair_start", { topic: "pricing" })).out, /Started the topic "pricing" in this room \(it was on "naming"\)/);
iAm("first");
assert.match((await call("pair_status")).out, /Topic: "naming"\./);

// Stepping out keeps the person's place: same name, same messages.
iAm("second");
const stepped = await call("pair_leave");
assert.match(stepped.out, /This session is out of the room[\s\S]*still Rushabh in the room/);
assert.equal(store().room().name, "Rushabh");
assert.equal(store().messages().length, 2);
assert.ok(!(await call("pair_send", { kind: "tell", body: "Should not go." })).ok);
iAm("first");
assert.ok((await call("pair_send", { kind: "tell", body: "The first session is still in." })).ok);

// Stepping the whole folder out, then one session back in.
assert.match((await call("pair_leave", { scope: "folder" })).out, /Every session in this folder is out of the room/);
assert.ok(!(await call("pair_send", { kind: "tell", body: "Should not go." })).ok);
iAm("third");
assert.match((await call("pair_status")).out, /this session is not in it/);
assert.match((await call("pair_join", { every_session: true })).out, /Every session opened in this folder is in the room from now on/);
iAm("fourth");
assert.match((await call("pair_status")).out, /This session is in the room\. New sessions in this folder start in it/);

// Leaving for good is still there, and is the only thing that drops the room.
assert.match((await call("pair_leave", { scope: "room" })).out, /Left the room and deleted the local messages/);
assert.equal(store().room(), null);

await client.close();
console.log("SESSION PASS");
process.exit(0);
