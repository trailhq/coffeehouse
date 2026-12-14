// A room whose saved relay is gone (its address answers, but not as a relay,
// like a deleted Worker's "error code: 1042") is offered a move to the
// person's default relay: in status, at session start and when an invite is
// asked for. move_room moves it, and the room's messages are all there.
// A relay that refuses the room's credentials leaves it where it was, and
// that move isn't offered again. An offer left from before is dropped once
// the saved relay lets the session in.
//
// Usage: node test/relay-move-e2e.mjs [relayUrl]
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { Store } from "../src/store.mjs";

// Made-up people, new on every run: kept out of the relay's usage counts.
process.env.COFFEEHOUSE_NO_COUNT = "1";

const relay = process.argv[2] || "http://localhost:8787";
const here = path.dirname(fileURLToPath(import.meta.url));
const serverJs = path.join(here, "../dist/server.mjs");
const hookJs = path.join(here, "../../hooks/check-inbox.mjs");
delete process.env.CLAUDE_PLUGIN_DATA;

const home = fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-relaymove-"));
const project = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-relaymove-proj-")));
const base = { ...process.env, COFFEEHOUSE_HOME: home, COFFEEHOUSE_PROJECT_DIR: project, UNPAIR_PROJECT_DIR: "", COFFEEHOUSE_RELAY_URL: relay, CLAUDE_PID: "" };

// What a deleted Worker's address answers.
const gone = http.createServer((req, res) => {
  res.writeHead(404, { "Content-Type": "text/plain" });
  res.end("error code: 1042");
});
await new Promise((r) => gone.listen(0, "127.0.0.1", r));
const goneUrl = `http://localhost:${gone.address().port}`;

async function session() {
  const client = new Client({ name: "relaymove", version: "0" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [serverJs], env: base, stderr: "ignore" }));
  const call = async (tool, args = {}) => {
    const res = await client.callTool({ name: tool, arguments: args });
    return { ok: !res.isError, out: res.content.map((c) => c.text).join("\n") };
  };
  return { client, call };
}

const hook = (event) => String(execFileSync(process.execPath, [hookJs, event], { cwd: project, input: JSON.stringify({ cwd: project, prompt: "hi" }), env: { ...base, CLAUDE_PROJECT_DIR: project } }));
const store = new Store(home, project);
const until = async (what, check, ms = 30_000) => {
  const start = Date.now();
  while (Date.now() - start < ms) {
    const got = await check();
    if (got) return got;
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`timed out waiting for ${what}`);
};

try {
  // A room on the relay, with a message in it.
  const first = await session();
  assert.ok((await first.call("start", { name: "Ana", visibility: "public" })).ok);
  await until("connected", () => store.state().connected);
  assert.ok((await first.call("send", { kind: "tell", body: "before the move" })).ok);
  await until("the message on the relay", async () => /Connected/.test((await first.call("status")).out) && store.messages().length > 0);
  await first.client.close();

  // The relay's address is gone: the room is saved at an address that answers, but not as a relay.
  store.saveRoom({ ...store.room(), relayUrl: goneUrl });
  store.updateState({ connected: false });
  const second = await session();
  const offer = await until("the move offer in status", async () => {
    const { out } = await second.call("status");
    return /No Coffeehouse relay answers at this room's saved address/.test(out) && out;
  });
  assert.match(offer, new RegExp(`${goneUrl}.*Your default relay, ${relay.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}, answers`));
  assert.match(hook("session"), /use the move_room tool/, "a new session is told");
  assert.doesNotMatch(hook("session"), /move_room/, "once: a person who said no isn't asked every session");
  assert.doesNotMatch(hook("prompt"), /move_room/, "nor at the next prompt");
  store.updateHookState({ moveOffered: null });
  assert.match(hook("prompt"), /use the move_room tool/, "a prompt is told when the session wasn't");
  assert.doesNotMatch(hook("prompt"), /move_room/, "and not again");
  const invite = await second.call("invite");
  assert.match(invite.out, /No invite was made: no Coffeehouse relay answers/);
  assert.doesNotMatch(invite.out, /up1\./, "no full invite naming the gone address");

  // The person says yes.
  const moved = await second.call("move_room");
  assert.ok(moved.ok, moved.out);
  assert.match(moved.out, /Moved this room/);
  assert.match(moved.out, /Other sessions open in this folder/);
  assert.equal(store.room().relayUrl, relay);
  assert.equal(store.room().movedFrom, goneUrl);
  assert.doesNotMatch((await second.call("status")).out, /No Coffeehouse relay answers/);
  assert.match((await second.call("history")).out, /before the move/, "same room, same messages");
  assert.match((await second.call("invite")).out, /\/coffeehouse:join (?:\S+\/)?[0-9A-Z]{4}-/, "a short code again");
  await second.client.close();

  // A relay that doesn't take the room's credentials: the room stays where it was.
  const before = store.room();
  store.saveRoom({ ...before, relayUrl: goneUrl, token: "x".repeat(43) });
  store.updateState({ connected: false, relayGone: null });
  const third = await session();
  await until("the move offer again", async () => /move_room/.test((await third.call("status")).out));
  const refused = await third.call("move_room");
  assert.equal(refused.ok, false);
  assert.match(refused.out, /Not moved: .* didn't take the room/);
  assert.equal(store.room().relayUrl, goneUrl, "put back");
  assert.match(refused.out, /won't be offered again/);
  await third.client.close();

  // The failed move isn't offered again in a later session.
  store.updateState({ connected: false });
  const fourth = await session();
  await new Promise((r) => setTimeout(r, 18_000));
  assert.doesNotMatch((await fourth.call("status")).out, /move_room/, "a failed move isn't offered again");
  assert.equal(store.state().relayGone, null);
  await fourth.client.close();

  // An offer left from before is dropped once the saved relay lets the session in.
  store.saveRoom({ ...store.room(), relayUrl: relay, token: before.token });
  store.updateState({ connected: false, relayGone: { from: relay, to: goneUrl } });
  const fifth = await session();
  await until("connected", () => store.state().connected);
  await until("the stale offer cleared", () => store.state().relayGone == null);
  assert.doesNotMatch((await fifth.call("status")).out, /move_room/);
  assert.match((await fifth.call("invite")).out, /\/coffeehouse:join (?:\S+\/)?[0-9A-Z]{4}-/, "invites work again");
  await fifth.client.close();
  console.log("relay-move e2e: ok");
} finally {
  gone.close();
}
