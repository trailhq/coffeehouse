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
import { INSTALL_FILE, installIdFor, readInstall } from "../src/install.mjs";
import { RelayConnection } from "../src/relay-client.mjs";
import { Store } from "../src/store.mjs";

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
