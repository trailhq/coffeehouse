// End-to-end check of sharing a session, against a running relay (npx
// wrangler dev --port 8793 in relay/), with the bundled server as Claude Code
// runs it:
// 1. Anay's session previews a share: nothing is made on the relay.
// 2. With confirm, the share is made: the link's key opens the snapshot the
//    relay keeps, and it is the session as the snapshot builder makes it.
// 3. A maintainer joins with the link's invite and reads the first message.
// 4. A relay older than shared sessions is asked first, and nothing is left
//    behind: no share is saved.
// 5. Closing the share closes its coffeehouse: the snapshot is gone (410),
//    the share is forgotten, and its folder is removed.
// 6. The maintainer is told; a late joiner is turned away.
//
// Usage: node test/share-e2e.mjs [relayUrl]

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { codeLookup, openInvite } from "../src/codes.mjs";
import { openSnapshot } from "../src/share.mjs";
import { buildSnapshot } from "../src/snapshot.mjs";
import { Store, shares } from "../src/store.mjs";

const relay = process.argv[2] || "http://localhost:8793";
const here = path.dirname(fileURLToPath(import.meta.url));
const serverJs = path.join(here, "../dist/server.mjs");
const hookJs = path.join(here, "../../hooks/check-inbox.mjs");
for (const name of ["CLAUDE_PLUGIN_DATA", "CLAUDE_PROJECT_DIR", "CLAUDE_PID", "CLAUDE_CONFIG_DIR", "COFFEEHOUSE_PROJECT_DIR", "UNPAIR_HOME"]) delete process.env[name];
process.env.COFFEEHOUSE_NO_COUNT = "1";
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-share-")));
const anayHome = path.join(root, "anay-home");
const theirHome = path.join(root, "their-home");
const repo = path.join(root, "work", "parser");
const theirDir = path.join(root, "theirs", "parser");
const config = path.join(root, "claude-config");
const transcript = path.join(config, "projects", "-work-parser", "s-anay.jsonl");
for (const d of [anayHome, theirHome, repo, theirDir, path.dirname(transcript)]) fs.mkdirSync(d, { recursive: true });
fs.copyFileSync(path.join(here, "fixtures", "transcript.jsonl"), transcript);

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, check, ms = 20_000) {
  const start = Date.now();
  for (;;) {
    if (await check()) return;
    if (Date.now() - start > ms) throw new Error(`timed out waiting for ${what}`);
    await wait(150);
  }
}

async function session(home, projectDir, relayUrl) {
  const client = new Client({ name: "claude-code", version: "2.1.345" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [serverJs],
    cwd: projectDir,
    env: { ...process.env, COFFEEHOUSE_HOME: home, COFFEEHOUSE_PROJECT_DIR: projectDir, COFFEEHOUSE_RELAY_URL: relayUrl, UNPAIR_RELAY_URL: "", CLAUDE_CONFIG_DIR: config, COFFEEHOUSE_SITE_URL: "https://site.test", COFFEEHOUSE_CLIENT_FEATURES: "commands,wake" },
    stderr: "ignore",
  });
  await client.connect(transport);
  const call = async (name, args = {}) => {
    const res = await client.callTool({ name, arguments: args });
    return { text: res.content.map((c) => c.text).join("\n"), isError: res.isError === true };
  };
  return {
    client,
    call,
    ok: async (name, args = {}) => {
      const r = await call(name, args);
      if (r.isError) throw new Error(`${name} failed: ${r.text}`);
      return r.text;
    },
  };
}

const share = { topic: "the parser crash on empty input", summary: "It indexes an empty string. Three ways to fix it.", name: "Anay" };
// What the module does before each share call: note the session's own
// transcript and id under the call's topic and summary (the call itself is
// left as the agent wrote it).
const hookRun = (home, event, ...args) =>
  JSON.parse(execFileSync(process.execPath, [hookJs, event, ...args], { input: "{}", env: { ...process.env, COFFEEHOUSE_HOME: home, COFFEEHOUSE_PROJECT_DIR: "", CLAUDE_PROJECT_DIR: repo, CLAUDE_PID: "", CLAUDE_CONFIG_DIR: config } }).toString());
const note = (home = anayHome, call = share) => assert.equal(hookRun(home, "share-context", JSON.stringify({ topic: call.topic, summary: call.summary }), transcript, "s-anay").ok, true);

// 1. A preview makes nothing.
const anay = await session(anayHome, repo, relay);
const unnoted = await anay.call("share_session", { ...share, transcript_path: transcript });
assert.equal(unnoted.isError, true, "a path the agent names is never read");
assert.match(unnoted.text, /Claude Code/);
note();
const early = await anay.call("share_session", { ...share, confirm: true });
assert.equal(early.isError, true, "a share with no preview before it is refused");
assert.match(early.text, /preview/i);
assert.deepEqual(shares(anayHome), []);
note();
const preview = await anay.ok("share_session", share);
// The session goes on after the preview; only what was previewed is shared.
const previewed = buildSnapshot(fs.readFileSync(transcript, "utf8"), { repoDir: repo }).entries;
fs.appendFileSync(transcript, JSON.stringify({ type: "user", message: { role: "user", content: "after the preview: the deploy key is in ~/notes" } }) + "\n");
note();
const changed = await anay.call("share_session", { ...share, drop_outside: true, confirm: true });
assert.equal(changed.isError, true, "leaving out steps the preview showed needs a new preview");
assert.match(changed.text, /preview/i);
note();
const renamed = await anay.call("share_session", { ...share, name: "Someone Else", confirm: true });
assert.equal(renamed.isError, true, "the first message goes out under the name the preview showed");
assert.match(renamed.text, /name/i);
assert.match(preview, /^Nothing is shared yet\./);
assert.match(preview, /\/etc\/hosts/, "the file from outside the repo is named");
assert.match(preview, /Anay invited you to collaborate on the parser crash on empty input\./);
assert.deepEqual(shares(anayHome), []);
console.log("1 ok: the preview made nothing");

// 2. Confirmed: the link opens the snapshot the relay keeps.
note();
const done = await anay.ok("share_session", { ...share, confirm: true });
const link = /https:\/\/site\.test\/s#(\S+)/.exec(done)?.[0];
assert.ok(link, done);
// The link is a short code (after the local relay's address), as the site's
// page reads it: the code's lookup finds the sealed invite on the relay, the
// code opens it, and the invite holds the room and the snapshot's key.
const invite = link.split("#")[1];
assert.ok(done.includes(`npx @trailhq/coffeehouse join ${invite}`), "the person is given the join command too");
const code = invite.split("/").at(-1);
assert.match(code, /^[0-9A-Z]{4}(-[0-9A-Z]{4}){3}$/, "a short code");
assert.equal(invite, `${new URL(relay).origin}/${code}`);
const got = await fetch(new URL(`/codes/${await codeLookup(code)}`, relay));
assert.equal(got.status, 200);
const seat = await openInvite(code, (await got.json()).sealed);
assert.equal(seat.by, "Anay");
assert.ok(seat.snapshotKey, "the invite carries the snapshot's key");
const { relayUrl, room } = seat;
assert.equal(new URL(relayUrl).origin, new URL(relay).origin);
const res = await fetch(new URL(`/rooms/${room}/snapshot`, relayUrl));
assert.equal(res.status, 200);
const opened = await openSnapshot((await res.json()).data, seat.snapshotKey);
assert.deepEqual(opened.entries, previewed, "exactly what the preview showed, nothing the session did after it");
assert.equal(opened.title, share.topic);
assert.equal(opened.by, "Anay", "the page names who shared it");
assert.equal(opened.summary, share.summary, "and says why it was shared");
const [saved] = shares(anayHome);
assert.equal(saved.room, room);
assert.equal(saved.session, "s-anay");
assert.ok(fs.existsSync(saved.folder) && saved.folder.startsWith(path.join(anayHome, "shares")), "its folder is Coffeehouse's, not the repo's");
assert.deepEqual(fs.readdirSync(repo), [], "nothing was written to the repo");
assert.match(await anay.ok("status"), /Shared session open: "the parser crash on empty input"/);
console.log("2 ok: shared; the link opens the snapshot");

// 3. A maintainer joins with the invite and reads the first message.
const them = await session(theirHome, theirDir, relay);
await them.ok("join", { invite, name: "Maintainer" });
await until("the first message to reach the maintainer", async () => /invited you to collaborate on the parser crash/.test((await them.call("history")).text));
console.log("3 ok: the maintainer joined and read the first message");

// 3b. The maintainer asks; on Anay's computer, the hook script says the
// session that shared wakes for it, once, and no other session does.
const hook = (event, ...args) =>
  JSON.parse(
    execFileSync(process.execPath, [hookJs, event, ...args], {
      input: "{}",
      env: { ...process.env, COFFEEHOUSE_HOME: anayHome, COFFEEHOUSE_PROJECT_DIR: "", CLAUDE_PROJECT_DIR: repo, CLAUDE_PID: "" },
    }).toString(),
  );
assert.equal(hook("status").sharesOpen, true, "the repo's folder is in no coffeehouse, and still says a share is open");
await them.ok("send", { kind: "ask", body: "Which of the three fixes would you pick?" });
await until("the question to reach Anay's copy of the share", () => new Store(anayHome, saved.folder).messages().some((m) => m.from === "Maintainer"));
assert.equal(hook("share-wake", "s-other").wake, null);
const woke = hook("share-wake", "s-anay").wake;
assert.equal(woke.from, "Maintainer");
assert.equal(woke.house, path.basename(saved.folder));
assert.equal(hook("share-wake", "s-anay").wake, null, "once");
console.log("3b ok: the question wakes the session that shared, once");

// 4. An older relay: asked first, nothing left behind.
const old = http.createServer((req, res) => {
  res.writeHead(404);
  res.end("Coffeehouse relay. POST /rooms, then GET /rooms/:room/ws");
});
await new Promise((r) => old.listen(0, "127.0.0.1", r));
const oldHome = path.join(root, "old-home");
fs.mkdirSync(oldHome);
const onOld = await session(oldHome, repo, `http://127.0.0.1:${old.address().port}`);
note(oldHome);
await onOld.ok("share_session", share);
note(oldHome);
const refused = await onOld.call("share_session", { ...share, confirm: true });
assert.equal(refused.isError, true);
assert.match(refused.text, /doesn't keep shared sessions yet/);
assert.deepEqual(shares(oldHome), []);
await onOld.client.close();
old.close();
console.log("4 ok: an older relay is refused before anything is made");

// 5. Closing the share closes its coffeehouse, even with the share's own
// room file gone: the share's record is enough to reach its relay.
fs.rmSync(path.join(new Store(anayHome, saved.folder).dir, "room.json"), { force: true });
const closed = await anay.ok("close_share", {});
assert.match(closed, /^Closed\./);
assert.equal((await fetch(new URL(`/rooms/${room}/snapshot`, relayUrl))).status, 410);
assert.deepEqual(shares(anayHome), []);
assert.equal(fs.existsSync(saved.folder), false);
console.log("5 ok: closed; the page's snapshot is gone");

// 6. The maintainer who was in it is told, and anyone joining later is
// turned away rather than left retrying.
await until("the maintainer to be told it closed", async () => /this coffeehouse was closed/.test((await them.call("status")).text));
const lateHome = path.join(root, "late-home");
const lateDir = path.join(root, "late", "parser");
fs.mkdirSync(lateHome);
fs.mkdirSync(lateDir, { recursive: true });
const late = await session(lateHome, lateDir, relay);
const turnedAway = await late.call("join", { invite, name: "Late" });
assert.match(turnedAway.text, /this coffeehouse was closed/);
await late.client.close();
console.log("6 ok: the maintainer was told, and a late joiner is turned away");

await anay.client.close();
await them.client.close();
fs.rmSync(root, { recursive: true, force: true });
console.log("share e2e: all ok");
