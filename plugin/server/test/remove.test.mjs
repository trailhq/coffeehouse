// What the plugin does so that someone removed from a room stays out: it
// keeps one member secret per machine and room, and tells the relay, as
// per-room hashes, which agent accounts the person connects with.

import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { agentAccounts, agentHashes } from "../src/accounts.mjs";
import { newKey } from "../src/crypto.mjs";
import { RelayConnection } from "../src/relay-client.mjs";
import { execFileSync } from "node:child_process";
import { Store, memberSecretFor, rememberCreatedRoom } from "../src/store.mjs";

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-remove-")));
const write = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
};
// An id token as Codex keeps it: only the claims matter here.
const jwt = (claims) => ["e30", Buffer.from(JSON.stringify(claims)).toString("base64url"), "signature"].join(".");

function signedIn(home) {
  write(path.join(home, ".claude.json"), { oauthAccount: { accountUuid: "claude-account", emailAddress: "someone@example.com" } });
  write(path.join(home, ".codex", "auth.json"), {
    tokens: {
      id_token: jwt({ "https://api.openai.com/auth": { chatgpt_user_id: "chatgpt-user", chatgpt_account_id: "the-workspace" } }),
      access_token: "not-for-us",
    },
  });
  write(path.join(home, ".grok", "auth.json"), { "cursor::session": { user_id: "grok-user", refresh_token: "not-for-us" } });
  return home;
}

test("the agent accounts on this machine come from each agent's own files, and only their ids", () => {
  assert.deepEqual(agentAccounts({ HOME: signedIn(tmp()) }), [
    { agent: "claude", id: "claude-account" },
    { agent: "codex", id: "chatgpt-user" },
    { agent: "grok", id: "grok-user" },
  ]);
});

test("an agent's own setting for where it keeps its files is followed", () => {
  const elsewhere = signedIn(tmp());
  const env = { HOME: tmp(), CLAUDE_CONFIG_DIR: elsewhere, CODEX_HOME: path.join(elsewhere, ".codex"), GROK_HOME: path.join(elsewhere, ".grok") };
  assert.deepEqual(
    agentAccounts(env).map((a) => a.agent),
    ["claude", "codex", "grok"],
  );
});

test("a missing or malformed file counts as no account, and a Codex workspace isn't a person", () => {
  assert.deepEqual(agentAccounts({ HOME: tmp() }), []);
  const odd = tmp();
  write(path.join(odd, ".claude.json"), "{ not json");
  write(path.join(odd, ".codex", "auth.json"), { tokens: { id_token: "not-a-token", account_id: "the-workspace" } });
  write(path.join(odd, ".grok", "auth.json"), { "cursor::session": { user_id: 42 } });
  assert.deepEqual(agentAccounts({ HOME: odd }), []);
});

test("each account reaches the relay only as a hash made for this room", () => {
  const accounts = agentAccounts({ HOME: signedIn(tmp()) });
  const here = agentHashes("room-one", accounts);
  assert.equal(here.length, 3);
  for (const h of here) assert.match(h, /^[A-Za-z0-9_-]{43}$/);
  assert.ok(!here.join(",").includes("claude-account"));
  assert.deepEqual(agentHashes("room-one", accounts), here, "the same every time");
  assert.equal(agentHashes("room-two", accounts).filter((h) => here.includes(h)).length, 0, "and unlike any other room's");
  assert.notEqual(agentHashes("room-one", [{ agent: "codex", id: "x" }])[0], agentHashes("room-one", [{ agent: "grok", id: "x" }])[0]);
});

const RELAY = "https://relay.example";
test("one member secret per machine and room, whatever the folder or name, and the same after leaving", () => {
  const home = tmp();
  const first = memberSecretFor(home, RELAY, "room-one");
  assert.match(first, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(memberSecretFor(home, RELAY, "room-one"), first);
  assert.notEqual(memberSecretFor(home, RELAY, "room-two"), first, "each room its own");
  assert.notEqual(memberSecretFor(tmp(), RELAY, "room-one"), first, "each machine its own");

  // A membership made before this, with a random secret, is what the room
  // knows this machine by: another folder reuses it, under any name.
  const older = "o".repeat(43);
  const store = new Store(home, path.join(tmp(), "clone"));
  store.saveRoom({ relayUrl: RELAY, room: "room-one", token: "t", key: newKey(), name: "Bob", member: older });
  assert.equal(memberSecretFor(home, RELAY, "room-one"), older);
  store.leave();
  assert.equal(memberSecretFor(home, RELAY, "room-one"), first, "leaving and joining again doesn't make a new one");
});

test("a connection tells the relay its agent hashes, and a client without any sends none", () => {
  const store = new Store(tmp(), "/projects/demo");
  const room = { relayUrl: RELAY, room: "r1", token: "t", key: newKey(), name: "Me", member: "m".repeat(43) };
  const h = `${"a".repeat(42)}A`;
  assert.equal(new URL(new RelayConnection({ store, room, agents: [h] }).url()).searchParams.get("agents"), h);
  assert.equal(new URL(new RelayConnection({ store, room }).url()).searchParams.has("agents"), false);
});

// A relay that refuses the upgrade, saying why in the body, as ours does.
async function refusingRelay(status, body) {
  const relay = http.createServer((req, res) => res.writeHead(status).end(body));
  relay.on("upgrade", (req, socket) => socket.end(`HTTP/1.1 ${status} Refused\r\nContent-Type: text/plain\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`));
  await new Promise((r) => relay.listen(0, "127.0.0.1", r));
  return relay;
}

async function refusalFrom(relay) {
  const store = new Store(tmp(), "/projects/demo");
  const room = { relayUrl: `http://127.0.0.1:${relay.address().port}`, room: "r1", token: "t", key: newKey(), name: "Bob", member: "m".repeat(43) };
  store.saveRoom(room);
  const conn = new RelayConnection({ store, room });
  try {
    conn.connect();
    const start = Date.now();
    while (!conn.refused && Date.now() - start < 3000) await new Promise((r) => setTimeout(r, 50));
    return { refused: conn.refused, lastError: conn.lastError, state: store.state() };
  } finally {
    conn.close();
    relay.close();
  }
}

test("a relay that refuses the member (403) is taken at its word, with its reason, and no retrying", async () => {
  const removed = await refusalFrom(await refusingRelay(403, "removed from this room by Alice"));
  assert.equal(removed.refused, "removed from this room by Alice; an owner can't undo this yet");
  assert.equal(removed.state.refused, removed.refused, "written where the status bar and the hooks read it");
  assert.doesNotMatch(removed.lastError ?? "", /can't connect/, "an answer from the relay isn't an unreachable relay");
  const rotated = await refusalFrom(await refusingRelay(403, "wrong room token"));
  assert.match(rotated.refused ?? "", /this room no longer accepts this invite/);
  // A 403 from anything else (a proxy, a firewall, a captive portal) isn't the
  // relay's answer: keep backing off, as before.
  const odd = await refusalFrom(await refusingRelay(403, "<html>Access denied by the proxy</html>"));
  assert.equal(odd.refused, null);
  assert.match(odd.lastError ?? "", /HTTP 403/);
});

test("a member the owner removed sees that, not a connection still being made", async () => {
  const http = (await import("node:http")).default;
  const { WebSocketServer } = await import("ws");
  const server = http.createServer((req, res) => res.writeHead(404).end());
  const sockets = [];
  new WebSocketServer({ server }).on("connection", (ws) => sockets.push(ws));
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { encodeInvite } = await import("../src/invite.mjs");
  const { startServer } = await import("./session.mjs");
  const invite = encodeInvite({ relayUrl: `http://127.0.0.1:${server.address().port}`, room: "a".repeat(24), token: "t", key: newKey() });
  const bob = await startServer({ home: tmp(), cwd: tmp() });
  try {
    const joined = await bob.call("pair_join", { invite, name: "Bob" });
    assert.ok(!joined.isError, joined.text);
    for (const ws of sockets) ws.close(4003, "removed from this room by Owner");
    const start = Date.now();
    let status = "";
    while (!/Refused/.test(status) && Date.now() - start < 3000) {
      status = (await bob.call("pair_status")).text;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.match(status, /Refused: removed from this room by Owner; an owner can't undo this yet\./);
    assert.match(status, /Not connected, and not trying again\./);
    assert.doesNotMatch(status, /connecting/);
  } finally {
    await bob.client.close();
    server.close();
  }
});

test("a refusal whose reason never finishes arriving doesn't leave the connection stuck", async () => {
  const relay = http.createServer();
  relay.on("upgrade", (req, socket) => socket.write("HTTP/1.1 403 Refused\r\nContent-Type: text/plain\r\nContent-Length: 100\r\n\r\nremoved from"));
  await new Promise((r) => relay.listen(0, "127.0.0.1", r));
  const store = new Store(tmp(), "/projects/demo");
  const room = { relayUrl: `http://127.0.0.1:${relay.address().port}`, room: "r1", token: "t", key: newKey(), name: "Bob", member: "m".repeat(43) };
  store.saveRoom(room);
  const conn = new RelayConnection({ store, room });
  try {
    conn.connect();
    const start = Date.now();
    while (!conn.lastError && Date.now() - start < 6000) await new Promise((r) => setTimeout(r, 50));
    assert.match(conn.lastError ?? "", /HTTP 403/, "the attempt ends, and is tried again later");
  } finally {
    conn.close();
    relay.closeAllConnections?.();
    relay.close();
  }
});

test("the room's creator keeps their secret after leaving, so they still own the room when they join again", () => {
  const home = tmp();
  const mine = "c".repeat(43);
  rememberCreatedRoom(home, RELAY, "room-one", mine);
  assert.equal(memberSecretFor(home, RELAY, "room-one"), mine);
  assert.notEqual(memberSecretFor(home, RELAY, "room-two"), mine, "only for the room it made");
  assert.notEqual(memberSecretFor(home, "https://other.example", "room-one"), mine, "on that relay");
});

test("a machine key left empty (a crash mid-write) is replaced, not used", () => {
  const home = tmp();
  fs.writeFileSync(path.join(home, "machine-key"), "");
  const first = memberSecretFor(home, RELAY, "room-one");
  assert.match(first, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(memberSecretFor(home, RELAY, "room-one"), first);
});

// A relay standing in for ours: it sends `seat` on each connection, as ours
// does, and the test closes connections as a removal would.
async function seatRelay(owner) {
  const { WebSocketServer } = await import("ws");
  const server = http.createServer((req, res) => res.writeHead(404).end());
  const sockets = [];
  new WebSocketServer({ server }).on("connection", (ws) => {
    sockets.push(ws);
    ws.send(JSON.stringify({ type: "seat", owner }));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { server, sockets, url: `http://127.0.0.1:${server.address().port}` };
}

test("the status says whether this seat owns the room, and joining again after a removal says why it can't", async () => {
  const { encodeInvite } = await import("../src/invite.mjs");
  const { startServer } = await import("./session.mjs");
  for (const owner of [true, false]) {
    const relay = await seatRelay(owner);
    const invite = encodeInvite({ relayUrl: relay.url, room: "a".repeat(24), token: "t", key: newKey() });
    const bob = await startServer({ home: tmp(), cwd: tmp() });
    try {
      assert.ok(!(await bob.call("pair_join", { invite, name: "Bob" })).isError);
      const status = (await bob.call("pair_status")).text;
      assert.match(status, owner ? /You own this room/ : /You don't own this room/, status);
      if (owner) continue;
      for (const ws of relay.sockets) ws.close(4003, "removed from this room by Owner");
      const start = Date.now();
      while (!/Refused/.test((await bob.call("pair_status")).text) && Date.now() - start < 3000) await new Promise((r) => setTimeout(r, 100));
      const again = await bob.call("pair_join", { invite, name: "Bobby" });
      assert.ok(again.isError);
      assert.match(again.text, /removed from this room by Owner/);
      assert.doesNotMatch(again.text, /already in a room/);
    } finally {
      await bob.client.close();
      relay.server.close();
    }
  }
});

// The hooks, as Claude Code runs them, on a folder whose room refused it.
const HOOK = path.join(path.dirname(new URL(import.meta.url).pathname), "../../hooks/check-inbox.mjs");
function hookRun(event, { home, folder, input = {} }) {
  const out = execFileSync(process.execPath, [HOOK, event, "--features=commands,wake"], {
    input: JSON.stringify({ cwd: folder, ...input }),
    env: { PATH: process.env.PATH, HOME: home, COFFEEHOUSE_HOME: path.join(home, ".coffeehouse"), COFFEEHOUSE_PROJECT_DIR: folder },
  }).toString();
  return out ? JSON.parse(out) : null;
}

test("after a removal, the status bar and the next turn say so, not that everyone went offline", () => {
  const home = tmp();
  const folder = tmp();
  const store = new Store(path.join(home, ".coffeehouse"), folder);
  store.saveRoom({ relayUrl: RELAY, room: "r1", token: "t", key: newKey(), name: "Bob", member: "m".repeat(43) });
  const why = "removed from this room by Owner; an owner can't undo this yet";
  store.updateState({ connected: false, members: [], refused: why });
  store.updateHookState({ lastOnline: ["Owner", "Carol"] });
  assert.equal(hookRun("status", { home, folder }).refused, why);
  const told = hookRun("prompt", { home, folder, input: { prompt: "what's new?" } })?.hookSpecificOutput?.additionalContext ?? "";
  assert.match(told, /removed from this room by Owner/);
  assert.doesNotMatch(told, /went offline/);
  const again = hookRun("prompt", { home, folder, input: { prompt: "and now?" } })?.hookSpecificOutput?.additionalContext ?? "";
  assert.doesNotMatch(again, /removed from this room/, "told once");
});

test("the docs say what removal keeps out, what it can't, and what the plugin reads and sends for it", () => {
  const root = path.join(path.dirname(new URL(import.meta.url).pathname), "../../..");
  const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
  const line = (text, has) => text.split("\n").find((l) => l.includes(has)) ?? "";
  const skill = read("plugin/skills/remove/SKILL.md");
  const readme = read("README.md");
  const guide = read("docs/guide.md");
  const plugin = read("plugin/README.md");
  for (const [doc, text] of [
    ["the remove skill", skill],
    ["the README's commands", line(readme, "`/coffeehouse:remove Name`")],
    ["the guide", line(guide, "`/coffeehouse:remove Name`")],
  ]) {
    assert.match(text, /machine/, `${doc}: that machine`);
    assert.match(text, /agent account/, `${doc}: their agent account`);
  }
  assert.doesNotMatch(skill, /requires GitHub sign-in/, "removing someone no longer needs a room that requires sign-in");
  assert.match(line(guide, "`/coffeehouse:remove Name`"), /new machine/, "the limit, stated");
  assert.match(line(readme, "**What the relay sees.**"), /hash of the agent account/);
  assert.match(line(plugin, "**The relay does see**"), /hash of the agent account/);
  assert.match(plugin, /~\/\.claude\.json/, "which files it reads the account from");
  assert.doesNotMatch(plugin, /reads no credentials/, "it does open Codex's sign-in file, for the user id only");
  assert.match(plugin, /machine-key/, "and the key it keeps for member secrets");
  assert.match(skill, /other sessions on that machine/, "the confirmation says their other open sessions drop too");
  assert.match(skill, /older/, "someone on an older plugin comes back from another folder");
  assert.match(line(guide, "`/coffeehouse:remove Name`"), /older/);
  assert.match(skill, /pair_status/, "the agent checks whether this seat owns the room first");
  assert.match(guide, /share a machine/i, "people sharing a machine are one member");
  const release = read(".github/workflows/release.yml");
  assert.match(release, /remove-e2e\.mjs "\$STAGING_URL"/, "releases run the removal e2e against staging too");
});
