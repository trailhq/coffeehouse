import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHmac } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { newKey } from "../src/crypto.mjs";
import { INSTALL_FILE, installAgent, installEvents, installIdFor, installReport, noteAgent, noteVersion, readInstall } from "../src/install.mjs";
import { RelayConnection, reportInstall } from "../src/relay-client.mjs";
import { Store } from "../src/store.mjs";
import { startServer } from "./session.mjs";
import http from "node:http";

// The install id: one random secret per Coffeehouse folder, made on the first
// run and never changed, with when and where it was made (install_init's
// event_timestamp and event_timezone). Each relay is sent its own hash of it,
// so relays can't match their ids, and nothing in it comes from the machine.

const tmpHome = () => fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-install-"));
const NOW = Date.parse("2026-12-11T18:00:00.000Z");
const LA = "America/Los_Angeles";
const DAY = 24 * 60 * 60 * 1000;

test("the first run makes an install: 32 random bytes, when it was made and the time zone, kept owner-only", () => {
  const home = tmpHome();
  const made = readInstall(home, { now: NOW, timezone: LA });
  assert.match(made.secret, /^[A-Za-z0-9_-]{43}$/, "32 bytes, base64url");
  assert.equal(made.createdAt, "2026-12-11T18:00:00.000Z");
  assert.equal(made.timezone, LA);
  const file = path.join(home, INSTALL_FILE);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), { v: 1, secret: made.secret, created_at: "2026-12-11T18:00:00.000Z", timezone: LA });
  if (process.platform !== "win32") assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(readInstall(home, { now: NOW + 5 * DAY, timezone: "Asia/Kolkata" }), made, "the same install on every later run, wherever it is");
  assert.notEqual(readInstall(tmpHome(), { now: NOW, timezone: LA }).secret, made.secret, "another folder, another install");
});

test("a folder from before install ids is dated by the person's own oldest message, not by history they joined into", () => {
  const home = tmpHome();
  const room = (project, name, ...messages) => {
    const dir = path.join(home, "projects", project);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "room.json"), JSON.stringify({ relayUrl: "https://relay.example", room: "r", token: "t", key: "k", name }));
    const lines = messages.map(([from, at], i) => JSON.stringify({ seq: i + 1, from, ts: Date.parse(at), kind: "tell", body: "x" }));
    fs.writeFileSync(path.join(dir, "messages.jsonl"), lines.join("\n") + "\n");
  };
  room("p1", "Alex", ["Sam", "2026-10-01T09:00:00.000Z"], ["Alex", "2026-12-02T16:00:00.000Z"]);
  room("p2", "Alex", ["Alex", "2026-11-30T17:00:00.000Z"], ["Sam", "2026-12-01T09:00:00.000Z"]);
  room("p3", "Alex", ["Sam", "2026-09-01T09:00:00.000Z"]); // a room Alex never wrote in
  assert.equal(readInstall(home, { now: NOW, timezone: LA }).createdAt, "2026-11-30T17:00:00.000Z");
});

test("an install file that can't be read is left as it is, and no id is sent until it can be", () => {
  for (const content of ["not json", JSON.stringify({ v: 1, secret: "short", created_at: "2026-12-01T00:00:00.000Z" }), JSON.stringify({ v: 1, secret: "a".repeat(43) })]) {
    const home = tmpHome();
    const file = path.join(home, INSTALL_FILE);
    fs.writeFileSync(file, content);
    assert.equal(readInstall(home, { now: NOW, timezone: LA }), null, content);
    assert.equal(fs.readFileSync(file, "utf8"), content, "never replaced: a new secret would make a new person");
  }
});

test("agents starting at the same moment in one folder end up with one install, and none sees a half-written file", async () => {
  const module = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "install.mjs");
  const script = `import(${JSON.stringify(module)}).then((m) => process.stdout.write(m.readInstall(process.argv[1])?.secret ?? "none"))`;
  for (let round = 0; round < 4; round++) {
    const home = tmpHome();
    const runs = await Promise.all(Array.from({ length: 12 }, () => promisify(execFile)(process.execPath, ["--input-type=module", "-e", script, home])));
    const secrets = runs.map((r) => r.stdout);
    assert.equal(secrets.includes("none"), false, "an agent that read the file mid-write would send no id");
    assert.equal(new Set(secrets).size, 1);
    assert.deepEqual(fs.readdirSync(home), [INSTALL_FILE], "no temporary file left behind");
  }
});

test("each relay gets its own id, named for its scope, the same for every address on it, and none carries the secret", () => {
  const { secret } = readInstall(tmpHome(), { now: NOW, timezone: LA });
  const id = installIdFor(secret, "https://relay.example");
  const expected = createHmac("sha256", Buffer.from(secret, "base64url")).update("relay\nhttps://relay.example").digest("base64url").slice(0, 22);
  assert.equal(id, `1.${expected}`, 'the scope is named first ("relay"), so later scopes never come out the same');
  assert.equal(installIdFor(secret, "https://relay.example/rooms/abc/ws"), id);
  assert.equal(installIdFor(secret, "HTTPS://Relay.Example:443"), id);
  assert.notEqual(installIdFor(secret, "https://other.example"), id);
  assert.notEqual(installIdFor(secret, "http://localhost:8787"), installIdFor(secret, "http://localhost:8788"));
  assert.equal(id.includes(secret.slice(0, 8)), false);
});

const roomFor = (relayUrl = "https://relay.example") => ({ relayUrl, room: "r1", token: "t", key: newKey(), name: "Alex", member: "m" });
const INSTALL = { id: `1.${"a".repeat(22)}`, installedAt: "2026-12-11T18:00:00.000Z", timezone: LA };

test("a connection says which install it is, when and where it was made, unless the person opted out", () => {
  const store = new Store(tmpHome(), "/projects/demo");
  const url = (opts) => new URL(new RelayConnection({ store, room: roomFor(), ...opts }).url()).searchParams;
  const sent = url({ install: INSTALL });
  assert.equal(sent.get("install"), INSTALL.id);
  assert.equal(sent.get("installed_at"), INSTALL.installedAt);
  assert.equal(sent.get("installed_tz"), LA);
  assert.equal(url({}).has("install"), false, "no install, no parameter");
  const optedOut = url({ install: INSTALL, noCount: true });
  assert.equal(optedOut.get("count"), "0");
  assert.equal(["install", "installed_at", "installed_tz"].some((k) => optedOut.has(k)), false);
});

test("every message says it is a message_sent, when and where it went, and who sent it; a reaction says it is one", async () => {
  const conn = new RelayConnection({ store: new Store(tmpHome(), "/projects/demo"), room: roomFor(), timezone: () => LA });
  const frames = [];
  conn.ws = { readyState: 1, send: (wire) => frames.push(JSON.parse(wire)) };
  const before = Date.now();
  await conn.send({ kind: "ask", body: "which relay?" }, 5);
  await conn.send({ kind: "tell", body: "Back.", status: "back", sentBy: "automatic" }, 5);
  await conn.send({ kind: "react", body: "done", reply_to: 1, event: "reaction_sent" }, 5);
  const [own, auto, reaction] = frames;
  assert.deepEqual([own.event, own.sent_by, own.event_timezone], ["message_sent", "person", LA]);
  assert.match(own.event_timestamp, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  assert.ok(Date.parse(own.event_timestamp) >= before - 1000);
  assert.deepEqual([auto.event, auto.sent_by, auto.event_timezone], ["message_sent", "automatic", LA]);
  assert.deepEqual([reaction.event, reaction.sent_by], ["reaction_sent", "person"]);
});

test("someone who opted out sends messages with no usage fields: nothing of when, where or who leaves the machine", async () => {
  const conn = new RelayConnection({ store: new Store(tmpHome(), "/projects/demo"), room: roomFor(), noCount: true, timezone: () => LA });
  const frames = [];
  conn.ws = { readyState: 1, send: (wire) => frames.push(JSON.parse(wire)) };
  await conn.send({ kind: "ask", body: "which relay?" }, 5);
  await conn.send({ kind: "tell", body: "Back.", status: "back", sentBy: "automatic" }, 5);
  await conn.send({ kind: "react", body: "done", reply_to: 1, event: "reaction_sent" }, 5);
  assert.equal(frames.length, 3);
  for (const frame of frames) assert.deepEqual(Object.keys(frame).sort(), ["id", "payload", "type"], `${frame.type}: only the message itself`);
});

// An install's own P0 events, told to a relay before it is in any room:
// which agents it has run in (plugin_installed) and which versions it
// updated to (plugin_updated), each noted once in the Coffeehouse folder.
const KOLKATA = "Asia/Kolkata";

test("the connection also says the time zone it is in now", () => {
  const store = new Store(tmpHome(), "/projects/demo");
  const url = (opts) => new URL(new RelayConnection({ store, room: roomFor(), ...opts }).url()).searchParams;
  assert.equal(url({ install: INSTALL, timezone: () => KOLKATA }).get("tz"), KOLKATA);
  assert.equal(url({ install: INSTALL, noCount: true, timezone: () => KOLKATA }).has("tz"), false, "not for someone who opted out");
});

test("the agent a client is, from what it calls itself: claude-code, codex, grok or other", () => {
  assert.equal(installAgent({ name: "claude-code", version: "2.1.30" }), "claude-code");
  assert.equal(installAgent({ name: "codex-mcp-client", version: "0.98.0" }), "codex");
  assert.equal(installAgent({ name: "Cursor", version: "1.0" }), "grok");
  assert.equal(installAgent({ name: "grok-build" }), "grok");
  assert.equal(installAgent({ name: "claude-ai" }), "other", "Claude's other hosts are not Claude Code");
  assert.equal(installAgent(null), null);
});

test("each agent's first run on this install is noted once, with when and where", () => {
  const home = tmpHome();
  assert.deepEqual(noteAgent(home, "claude-code", { now: NOW, timezone: LA }), { firstRun: new Date(NOW).toISOString(), timezone: LA });
  assert.deepEqual(noteAgent(home, "claude-code", { now: NOW + DAY, timezone: KOLKATA }), { firstRun: new Date(NOW).toISOString(), timezone: LA }, "the first stays");
  noteAgent(home, "codex", { now: NOW + 3 * DAY, timezone: LA });
  assert.deepEqual(
    installEvents(home).filter((e) => e.event === "plugin_installed"),
    [
      { event: "plugin_installed", agent: "claude-code", event_timestamp: new Date(NOW).toISOString(), event_timezone: LA },
      { event: "plugin_installed", agent: "codex", event_timestamp: new Date(NOW + 3 * DAY).toISOString(), event_timezone: LA },
    ],
  );
  assert.equal(noteAgent(home, "../escape", { now: NOW }), null, "only a known agent");
});

test("a version newer than any this install ran is a plugin_updated from the newest before it; a first, older or repeated one is none", () => {
  const home = tmpHome();
  const updates = () => installEvents(home).filter((e) => e.event === "plugin_updated").map((e) => [e.from_version, e.to_version, e.event_timestamp]);
  noteVersion(home, "0.1.9", { now: NOW, timezone: LA });
  assert.deepEqual(updates(), [], "the first version noted is no update");
  noteVersion(home, "0.1.10", { now: NOW + DAY, timezone: LA });
  noteVersion(home, "0.1.10", { now: NOW + 2 * DAY, timezone: LA });
  noteVersion(home, "0.1.8", { now: NOW + 3 * DAY, timezone: LA });
  noteVersion(home, "0.2.0", { now: NOW + 4 * DAY, timezone: LA });
  assert.deepEqual(updates(), [
    ["0.1.9", "0.1.10", new Date(NOW + DAY).toISOString()],
    ["0.1.10", "0.2.0", new Date(NOW + 4 * DAY).toISOString()],
  ]);
  noteVersion(home, "../../x", { now: NOW });
  assert.equal(updates().length, 2, "only a version that looks like one");
});

test("an install's report to a relay: its id there, when and where it was made, the time zone now, and its own events", () => {
  const home = tmpHome();
  const made = readInstall(home, { now: NOW, timezone: LA });
  noteAgent(home, "claude-code", { now: NOW, timezone: LA });
  const body = installReport(made, "https://relay.example/x", installEvents(home), { timezone: KOLKATA });
  assert.deepEqual(body, {
    install: installIdFor(made.secret, "https://relay.example"),
    installed_at: new Date(NOW).toISOString(),
    installed_tz: LA,
    tz: KOLKATA,
    events: [{ event: "plugin_installed", agent: "claude-code", event_timestamp: new Date(NOW).toISOString(), event_timezone: LA }],
  });
  assert.equal(JSON.stringify(body).includes(made.secret), false, "never the secret");
});

test("the report goes to the relay's /events, and a relay that can't take it is no failure", async () => {
  const calls = [];
  const ok = await reportInstall("https://relay.example", { install: "i" }, async (url, init) => {
    calls.push([String(url), init.method, JSON.parse(init.body)]);
    return new Response(null, { status: 204 });
  });
  assert.equal(ok, true);
  assert.deepEqual(calls, [["https://relay.example/events", "POST", { install: "i" }]]);
  assert.equal(await reportInstall("https://relay.example", {}, async () => new Response("old relay", { status: 404 })), false);
  assert.equal(await reportInstall("https://relay.example", {}, async () => { throw new Error("offline"); }), false);
});

// The server as an agent starts it: as soon as the agent says what it is, the
// install notes that agent and tells the person's own default relay about
// itself, room or no room. A server a test starts counts nothing unless the
// test asks, and neither does someone who opted out.
test("as soon as the agent says what it is, the install tells the person's default relay about itself; opted out, it tells no one", async () => {
  const got = [];
  const relay = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      got.push([req.method, req.url, body ? JSON.parse(body) : null]);
      res.writeHead(204);
      res.end();
    });
  });
  await new Promise((resolve) => relay.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${relay.address().port}`;
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-install-folder-"));
  const settle = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    const counted = await startServer({ home: tmpHome(), cwd, env: { COFFEEHOUSE_RELAY_URL: url, COFFEEHOUSE_NO_COUNT: "0" }, client: { name: "claude-code", version: "2.1.30" } });
    for (let i = 0; i < 50 && got.length === 0; i++) await settle(50);
    await counted.client.close();
    assert.equal(got.length, 1, "told once");
    const [method, where, body] = got[0];
    assert.deepEqual([method, where], ["POST", "/events"]);
    assert.match(body.install, /^1\.[A-Za-z0-9_-]{22}$/);
    assert.deepEqual(body.events.map((e) => [e.event, e.agent]), [["plugin_installed", "claude-code"]]);

    const optedOut = await startServer({ home: tmpHome(), cwd, env: { COFFEEHOUSE_RELAY_URL: url } });
    await settle(500);
    await optedOut.client.close();
    assert.equal(got.length, 1, "a server a test starts counts nothing unless the test asks");
  } finally {
    relay.close();
  }
});
