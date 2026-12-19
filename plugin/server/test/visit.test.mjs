// Visiting a shared session: its code joins a coffeehouse of its own, from
// any folder, and leaves that folder's coffeehouse alone (src/tools/visit.mjs).

import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { WebSocketServer } from "ws";
import { codeLookup, newCode, parseCode, resolveShare, sealInvite } from "../src/codes.mjs";
import { shareLink } from "../src/share.mjs";
import { encrypt, newKey } from "../src/crypto.mjs";
import { claimWaiting } from "../src/session-links.mjs";
import { Store } from "../src/store.mjs";
import { visits } from "../src/visits.mjs";
import { startServer } from "./session.mjs";

const tmp = (p = "ch-visit-") => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
const ROOM = "abc123".padEnd(24, "0");
const HOUR = 3_600_000;
const SNAPSHOT_KEY = "S".repeat(43);
const CLAUDE = { name: "claude-code", version: "2.1.345" };
const CLI = { name: "coffeehouse-cli", version: "0.1.0" };
const FIRST = "Anay invited you to collaborate on the crash.\n\nFound it.";

// A relay holding one shared session by Anay and one ordinary coffeehouse.
async function relay({ over = null } = {}) {
  const key = newKey();
  const seen = { http: [], members: [] };
  const codes = new Map();
  const server = http.createServer((req, res) => {
    seen.http.push(`${req.method} ${req.url}`);
    const answer = (status, body) => (res.writeHead(status, { "content-type": "application/json" }), res.end(typeof body === "string" ? body : JSON.stringify(body)));
    if (req.url === "/config") return answer(200, { rooms: { visibilities: ["public", "private"], shareHours: 168 } });
    const lookup = req.url.match(/^\/codes\/(.+)$/)?.[1];
    if (lookup && over) return answer(410, over);
    if (lookup && codes.has(lookup)) return answer(200, { sealed: codes.get(lookup) });
    return answer(404, "no");
  });
  const wss = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req, socket, head) => {
    const u = new URL(req.url, "http://x");
    const name = u.searchParams.get("name") ?? req.headers["x-coffeehouse-name"];
    if (name === "Taken") return void socket.end("HTTP/1.1 409 Conflict\r\nContent-Length: 0\r\n\r\n");
    wss.handleUpgrade(req, socket, head, async (ws) => {
      const room = u.pathname.split("/")[2];
      seen.members.push({ room, name, member: u.searchParams.get("member") });
      ws.on("message", (d) => String(d) === "ping" && ws.send("pong"));
      ws.send(JSON.stringify({ type: "presence", members: ["Anay", name] }));
      if (room !== ROOM) return;
      const payload = await encrypt(key, { v: 1, from: "Anay", id: "m1", kind: "tell", body: FIRST, reply_to: null }, ROOM);
      ws.send(JSON.stringify({ type: "msg", seq: 1, ts: Date.now(), from: "Anay", id: "m1", payload }));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${server.address().port}`;
  const make = async (room, extra) => {
    const code = newCode();
    codes.set(await codeLookup(code), await sealInvite(code, { relayUrl: url, room, token: "t", key, ...extra.invite }, extra.seal));
    return code;
  };
  return {
    url,
    seen,
    share: await make(ROOM, { seal: { by: "Anay", house: "the crash", snapshotKey: SNAPSHOT_KEY, expiresAt: Date.now() + 5 * HOUR } }),
    ordinary: await make("e".repeat(24), { seal: { by: "Anay", house: "trail" } }),
    ticketed: await make("f".repeat(24), { invite: { ticket: "T1" }, seal: { by: "Anay" } }),
    close() {
      for (const c of wss.clients) c.terminate();
      server.closeAllConnections();
      server.close();
    },
  };
}

function person({ url, used = "Maint" } = {}) {
  const userHome = tmp();
  const home = path.join(userHome, ".coffeehouse");
  const folder = tmp("ch-visit-proj-");
  if (used) new Store(home, folder).saveRoom({ relayUrl: url, room: "c".repeat(24), token: "t", key: newKey(), name: used, member: "m-team" });
  return { userHome, home, folder };
}
async function withServer(p, r, fn, client = CLAUDE, cwd = p.folder) {
  const s = await startServer({ home: p.userHome, cwd, client, env: { COFFEEHOUSE_HOME: p.home, COFFEEHOUSE_PROJECT_DIR: cwd, COFFEEHOUSE_RELAY_URL: r.url } });
  try {
    return await fn(s.call);
  } finally {
    await s.client.close();
  }
}
const files = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.join(f.parentPath ?? f.path, f.name)) : []);
const tree = (dir) => Object.fromEntries(files(dir).map((f) => [f, fs.readFileSync(f, "utf8")]));

test("a share's code joins from a folder with a coffeehouse, which it leaves alone, and keeps no way to the page", async () => {
  const r = await relay();
  const p = person({ url: r.url });
  const roomFile = path.join(new Store(p.home, p.folder).dir, "room.json");
  const before = fs.readFileSync(roomFile, "utf8");
  try {
    const said = await withServer(p, r, (call) => call("join", { invite: r.share }));
    assert.equal(said.isError, false, said.text);
    assert.match(said.text, /^Connected to Anay's session: the crash\./);
    assert.match(said.text, /4h 59m/);
    assert.ok(said.text.includes(FIRST));
    assert.match(said.text, /message_session/);
    assert.equal(fs.readFileSync(roomFile, "utf8"), before);
    const [v] = visits(p.home);
    assert.deepEqual([v.room, v.host, v.topic, v.name, v.allow], [ROOM, "Anay", "the crash", "Maint", false]);
    assert.equal(path.dirname(v.folder), path.join(p.home, "visits"));
    assert.ok(Number.isFinite(v.expiresAt));
    assert.equal(new Store(p.home, v.folder).unread().length, 0, "what was there before is not news");
    for (const [file, body] of Object.entries(tree(p.home))) assert.equal(body.includes(SNAPSHOT_KEY), false, file);
    assert.equal(r.seen.http.some((x) => x.includes("/snapshot")), false);
  } finally {
    r.close();
  }
});

test("the visit waits for the Claude that asked, or from the installer for the next one to open", async () => {
  const r = await relay();
  const asked = person({ url: r.url });
  const cli = person({ url: r.url });
  try {
    await withServer(asked, r, (call) => call("join", { invite: r.share }));
    assert.deepEqual(claimWaiting(asked.home, "s-other", { pid: 999999 }), []);
    assert.deepEqual(claimWaiting(asked.home, "s-mine", { pid: process.pid }), [ROOM]);
    await withServer(cli, r, (call) => call("join", { invite: r.share }), CLI);
    assert.deepEqual(claimWaiting(cli.home, "s-next", { pid: 999999 }), [ROOM]);
  } finally {
    r.close();
  }
});

test("joining again needs no name and is the same member", async () => {
  const r = await relay();
  const p = person({ url: r.url, used: null });
  try {
    const first = await withServer(p, r, (call) => call("join", { invite: r.share }));
    assert.equal(first.isError, true);
    assert.match(first.text, /name/);
    assert.deepEqual(visits(p.home), []);
    assert.equal((await withServer(p, r, (call) => call("join", { invite: r.share, name: "Bea" }))).isError, false);
    const again = await withServer(p, r, (call) => call("join", { invite: r.share }), CLAUDE, tmp("ch-visit-else-"));
    assert.equal(again.isError, false, again.text);
    const mine = r.seen.members.filter((m) => m.room === ROOM);
    assert.ok(mine.length >= 2);
    assert.deepEqual([...new Set(mine.map((m) => `${m.name} ${m.member}`))].length, 1);
    assert.equal(visits(p.home).length, 1);
  } finally {
    r.close();
  }
});

test("a name that is taken leaves nothing behind and asks for another", async () => {
  const r = await relay();
  const p = person({ url: r.url });
  try {
    const said = await withServer(p, r, (call) => call("join", { invite: r.share, name: "Taken" }));
    assert.equal(said.isError, true);
    assert.match(said.text, /another name/);
    assert.deepEqual(visits(p.home), []);
    assert.deepEqual(files(path.join(p.home, "visits")), []);
    assert.deepEqual(claimWaiting(p.home, "s1", { pid: process.pid }), []);
    assert.equal(Object.values(tree(p.home)).some((body) => body.includes(ROOM)), false);
  } finally {
    r.close();
  }
});

test("peek says what a code is, and joins and redeems nothing", async () => {
  const r = await relay();
  const p = person({ url: r.url });
  const empty = tmp();
  try {
    await withServer(p, r, async (call) => {
      assert.deepEqual(JSON.parse((await call("join", { invite: r.share, peek: true })).text), { share: true, by: "Anay", topic: "the crash", name: "Maint" });
      assert.deepEqual(JSON.parse((await call("join", { invite: r.ticketed, peek: true })).text), { share: false });
    }, CLI, empty);
    assert.deepEqual(visits(p.home), []);
    assert.equal(r.seen.http.some((x) => x.startsWith("POST")), false);
    assert.deepEqual(r.seen.members.filter((m) => m.room !== "c".repeat(24)), [], "only their own coffeehouse was connected to");
  } finally {
    r.close();
  }
});

test("a code whose session is over says so, also in a folder with a coffeehouse", async () => {
  for (const over of ["this shared session expired", "this coffeehouse was closed"]) {
    const r = await relay({ over });
    const p = person({ url: r.url });
    try {
      const said = await withServer(p, r, (call) => call("join", { invite: r.share }));
      assert.equal(said.isError, true);
      assert.ok(said.text.includes(over), said.text);
    } finally {
      r.close();
    }
  }
});

test("an ordinary code joins the folder as before, and is refused where there is a coffeehouse", async () => {
  const r = await relay();
  const p = person({ url: r.url });
  const free = tmp("ch-visit-free-");
  try {
    assert.match((await withServer(p, r, (call) => call("join", { invite: r.ordinary, name: "Maint" }))).text, /already in a room/);
    await withServer(p, r, async (call) => {
      const unnamed = await call("join", { invite: r.ordinary });
      assert.equal(unnamed.isError, true);
      assert.match(unnamed.text, /name/);
      const said = await call("join", { invite: r.ordinary, name: "Maint" });
      assert.match(said.text, /^Joined as Maint\./);
    }, CLAUDE, free);
    assert.equal(new Store(p.home, free).room().room, "e".repeat(24));
    assert.deepEqual(visits(p.home), []);
  } finally {
    r.close();
  }
});

test("in a repo that names another relay, a share from the built-in one is still found", async () => {
  const code = newCode();
  const invite = { relayUrl: "https://built-in.example", room: ROOM, token: "t", key: newKey() };
  const at = async (seal) => {
    const sealed = await sealInvite(code, invite, seal);
    const asked = [];
    const fetchCode = async (url) => (asked.push(url), url === "https://built-in.example" ? sealed : null);
    return { asked, run: (repoRelay = true) => resolveShare(code, { fetchCode, relay: "https://repo.example", builtIn: "https://built-in.example", repoRelay }) };
  };
  const share = await at({ snapshotKey: SNAPSHOT_KEY });
  assert.equal((await share.run()).room, ROOM);
  await assert.rejects(share.run(false), /no invite with that code/, "a relay the person chose is the only one asked");
  assert.deepEqual(share.asked.slice(2), ["https://repo.example"]);
  await assert.rejects((await at({})).run(), /no invite with that code/, "an ordinary invite is looked for where it always was");
});

test("the link to a share's page works as its code does", () => {
  const code = newCode();
  for (const relayUrl of ["https://built-in.example", "https://relay.example"]) {
    const parsed = parseCode(shareLink({ code, relayUrl, builtIn: "https://built-in.example" }));
    assert.equal(parsed?.code, code);
    assert.equal(parsed.relayUrl ?? "https://built-in.example", relayUrl);
  }
});
