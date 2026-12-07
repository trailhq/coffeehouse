// Removing someone from a room that needs no sign-in, so they can't come
// back with the same invite: not from the folder they were in, not from
// another folder on that machine under a new name, and not from another
// machine signed in to the same agent account.
//
//   node test/remove-e2e.mjs [relayUrl]
//
// Each person is a machine (its own Coffeehouse home) and an agent account
// (a HOME whose ~/.claude.json names it). The room's creator removes Bob
// without anyone signing in to anything.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const relay = process.argv[2] || "http://localhost:8787";
const serverJs = path.join(path.dirname(fileURLToPath(import.meta.url)), "../dist/server.mjs");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
delete process.env.CLAUDE_PLUGIN_DATA;
delete process.env.CLAUDE_CONFIG_DIR;
delete process.env.CODEX_HOME;

// A HOME signed in to a Claude account, or to none.
function accountHome(uuid) {
  const home = tmp("coffeehouse-account-");
  if (uuid) fs.writeFileSync(path.join(home, ".claude.json"), JSON.stringify({ oauthAccount: { accountUuid: uuid } }));
  return home;
}

async function session({ machine, account, label }) {
  const dir = tmp(`${label}-`);
  const client = new Client({ name: "remove-e2e", version: "0" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [serverJs],
      env: { ...process.env, HOME: account, COFFEEHOUSE_HOME: machine, COFFEEHOUSE_PROJECT_DIR: dir, COFFEEHOUSE_RELAY_URL: relay, CLAUDE_PID: "" },
      stderr: "ignore",
    }),
  );
  const call = async (tool, args = {}) => {
    const res = await client.callTool({ name: tool, arguments: args });
    return { ok: !res.isError, out: res.content.map((c) => c.text).join("\n") };
  };
  return { client, call };
}

async function until(check, what, ms = 8000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    if (await check()) return;
    await wait(200);
  }
  throw new Error(`timed out waiting for ${what}`);
}

const opened = [];
const open = async (opts) => {
  const s = await session(opts);
  opened.push(s);
  return s;
};

try {
  const alice = { machine: tmp("coffeehouse-alice-"), account: accountHome("11111111-1111-4111-8111-111111111111") };
  const bob = { machine: tmp("coffeehouse-bob-"), account: accountHome("22222222-2222-4222-8222-222222222222") };

  const a = await open({ ...alice, label: "alice" });
  const started = await a.call("pair_start", { name: "Alice" });
  assert.ok(started.ok, started.out);
  const invite = started.out.match(/up1\.[A-Za-z0-9_-]+/)[0];

  // Bob is in the room from two folders of his machine, under two names.
  const b1 = await open({ ...bob, label: "bob-clone" });
  const joined = await b1.call("pair_join", { invite, name: "Bob" });
  assert.ok(joined.ok, joined.out);
  const b2 = await open({ ...bob, label: "bob-other" });
  const joinedToo = await b2.call("pair_join", { invite, name: "Robbie" });
  assert.ok(joinedToo.ok, joinedToo.out);

  // Each seat knows whether it owns the room.
  assert.match((await a.call("pair_status")).out, /You own this room/);
  assert.match((await b1.call("pair_status")).out, /You don't own this room/);

  // Only the room's creator can remove, and never themself.
  const notOwner = await b1.call("pair_remove", { name: "Alice" });
  assert.ok(!notOwner.ok && /only the room's owner/.test(notOwner.out), notOwner.out);
  const self = await a.call("pair_remove", { name: "Alice" });
  assert.ok(!self.ok && /can't remove yourself/.test(self.out), self.out);

  const removed = await a.call("pair_remove", { name: "Bob" });
  assert.ok(removed.ok, removed.out);
  assert.match(removed.out, /Removed Bob/);
  for (const [s, who] of [[b1, "Bob"], [b2, "Robbie, the same machine"]]) {
    await until(async () => /Refused: removed from this room by Alice/.test((await s.call("pair_status")).out), `${who} disconnected`);
  }

  // Trying again in the same folder says why, not "already in a room".
  const again = await b1.call("pair_join", { invite, name: "Bob Again" });
  assert.ok(!again.ok && /removed from this room by Alice/.test(again.out) && !/already in a room/.test(again.out), again.out);

  // Back from a new folder on the same machine, under a new name.
  const b3 = await open({ ...bob, label: "bob-new-folder" });
  const sameMachine = await b3.call("pair_join", { invite, name: "Bobby" });
  assert.ok(!sameMachine.ok && /removed from this room by Alice/.test(sameMachine.out), `same machine, new folder and name: ${sameMachine.out}`);

  // Back from a new machine, signed in to the same agent account.
  const b4 = await open({ machine: tmp("coffeehouse-bob-laptop-"), account: bob.account, label: "bob-laptop" });
  const sameAccount = await b4.call("pair_join", { invite, name: "Robert" });
  assert.ok(!sameAccount.ok && /removed from this room by Alice/.test(sameAccount.out), `new machine, same agent account: ${sameAccount.out}`);

  // The limit: a new machine with no agent account in common gets in, until
  // the room's invite changes.
  const b5 = await open({ machine: tmp("coffeehouse-bob-fresh-"), account: accountHome(null), label: "bob-fresh" });
  const fresh = await b5.call("pair_join", { invite, name: "Rob" });
  assert.ok(fresh.ok, `a new machine and account isn't recognised: ${fresh.out}`);

  // The creator leaves and joins again from a new folder: still Alice, still
  // the owner, so the room isn't left without one.
  assert.ok((await a.call("pair_leave")).ok);
  const a2 = await open({ ...alice, label: "alice-again" });
  const rejoined = await a2.call("pair_join", { invite, name: "Alice" });
  assert.ok(rejoined.ok, `the creator takes their name back: ${rejoined.out}`);
  assert.match((await a2.call("pair_status")).out, /You own this room/);
  const removedRob = await a2.call("pair_remove", { name: "Rob" });
  assert.ok(removedRob.ok && /Removed Rob/.test(removedRob.out), removedRob.out);

  // The room carries on for everyone else.
  const sent = await a2.call("pair_send", { kind: "tell", body: "Still here." });
  assert.ok(sent.ok, sent.out);
  console.log("REMOVE PASS");
} finally {
  for (const s of opened) await s.client.close().catch(() => {});
}
process.exit(0);
