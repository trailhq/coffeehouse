// One person, one entry, against a real relay. Each home is one computer.
//   1. A second computer is refused the person's name, told to link rather
//      than pick a new one, joins with a link code from the first, and the
//      room lists the person once.
//   2. A second name someone already has (a past duplicate) folds into the
//      one they keep with a code: teammates see one person, and a message to
//      the old name reaches them.
//   3. Two names held on one computer fold without a code, and a folder that
//      joins under another name on a computer already in the room asks
//      whether that is the same person.
//   4. The linked computer leaving keeps the name with the person.
// No GitHub sign-in anywhere.
//
// Usage: node test/link-e2e.mjs [relayUrl]
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { inviteIn } from "./invite-of.mjs";

process.env.COFFEEHOUSE_NO_COUNT = "1";
const relay = process.argv[2] || "http://localhost:8787";
const serverJs = path.join(path.dirname(fileURLToPath(import.meta.url)), "../dist/server.mjs");
delete process.env.CLAUDE_PLUGIN_DATA;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));

const open = [];
async function session(home, label) {
  const dir = tmp(`${label}-`);
  const client = new Client({ name: "link-e2e", version: "0" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [serverJs],
      env: { ...process.env, COFFEEHOUSE_HOME: home, COFFEEHOUSE_PROJECT_DIR: dir, COFFEEHOUSE_RELAY_URL: relay, CLAUDE_PID: "" },
      stderr: "ignore",
    }),
  );
  open.push(client);
  const call = async (tool, args = {}) => {
    const res = await client.callTool({ name: tool, arguments: args });
    return { ok: !res.isError, out: res.content.map((c) => c.text).join("\n") };
  };
  return { client, call, dir, home };
}
const codeIn = (out) => /\b([A-HJKMNP-Z2-9]{5}-[A-HJKMNP-Z2-9]{5})\b/.exec(out)?.[1];
// Waits until the status tool says what we expect, for the relay's frames to land.
async function until(s, test, what) {
  let out = "";
  for (let i = 0; i < 40; i++) {
    out = (await s.call("status")).out;
    if (test(out)) return out;
    await sleep(150);
  }
  assert.fail(`${what}; status said:\n${out}`);
}
const presence = (out) => /^Connected\..*$/m.exec(out)?.[0] ?? "";

try {
  // ---- 1. A second computer joins as the person ----
  const laptopHome = tmp("coffeehouse-laptop-");
  const laptop = await session(laptopHome, "laptop");
  const invite = inviteIn((await laptop.call("start", { name: "Sam", visibility: "public" })).out);
  const ana = await session(tmp("coffeehouse-ana-"), "ana");
  assert.ok((await ana.call("join", { invite, name: "Ana" })).ok);

  const desktopHome = tmp("coffeehouse-desktop-");
  const desktop = await session(desktopHome, "desktop");
  const refused = await desktop.call("join", { invite, name: "Sam" });
  assert.ok(!refused.ok, "a second computer is refused the name, as before");
  assert.match(refused.out, /whether "Sam" is them on another computer/, "and told to link, not to pick a second name");

  const made = await laptop.call("link");
  assert.ok(made.ok, made.out);
  const code = codeIn(made.out);
  assert.ok(code, `a link code: ${made.out}`);
  const bad = await desktop.call("join", { invite, name: "Sam", link_code: "AAAAA-AAAAA" });
  assert.ok(!bad.ok && /link code/.test(bad.out), `a wrong code is refused: ${bad.out}`);
  const joined = await desktop.call("join", { invite, name: "Sam", link_code: code });
  assert.ok(joined.ok, `the second computer joins as Sam: ${joined.out}`);
  const once = await until(ana, (out) => /Connected\./.test(out) && /Sam/.test(presence(out)), "Ana sees Sam");
  assert.equal(presence(once).match(/\bSam\b/g).length, 1, `one Sam: ${presence(once)}`);
  assert.equal((await desktop.call("join", { invite, name: "Sam", link_code: code })).ok, false, "already in: nothing to join");
  const reuse = await session(tmp("coffeehouse-thief-"), "thief");
  assert.equal((await reuse.call("join", { invite, name: "Sam", link_code: code })).ok, false, "a used code admits nobody");

  // ---- 2. A past duplicate folds into the name kept ----
  const oldHome = tmp("coffeehouse-old-");
  const old = await session(oldHome, "old");
  assert.ok((await old.call("join", { invite, name: "Sam tmp" })).ok, "the duplicate, as people have them today");
  await until(ana, (out) => /Sam tmp/.test(presence(out)), "Ana sees the duplicate");
  const code2 = codeIn((await laptop.call("link")).out);
  const linked = await old.call("link", { code: code2 });
  assert.ok(linked.ok, linked.out);
  assert.match(linked.out, /This computer is Sam in this coffeehouse now, and "Sam tmp" stands for Sam/);
  await until(old, (out) => /You are Sam in room/.test(out), "the old computer reconnects as Sam");
  const folded = await until(ana, (out) => !/Sam tmp/.test(presence(out)) && /\bSam\b/.test(presence(out)), "Ana sees one Sam again");
  assert.equal(presence(folded).match(/\bSam\b/g).length, 1, presence(folded));
  // A message to the old name reaches the person.
  const sent = await ana.call("send", { kind: "ask", body: "Old name still works?", to: ["Sam tmp"] });
  assert.ok(sent.ok, sent.out);
  let got = "";
  for (let i = 0; i < 40 && !/Old name still works/.test(got); i++) {
    got = (await laptop.call("inbox")).out;
    await sleep(150);
  }
  assert.match(got, /Old name still works/, "the kept name's computer gets it");
  assert.doesNotMatch((await ana.call("status")).out, /Sam tmp has read/, "read receipts list Sam once");

  // ---- 3. Two names on one computer, and a folder joining under another ----
  // A name this computer holds from long ago: its room file as an older
  // plugin left it, in another folder of the laptop's home.
  const longAgo = await session(tmp("coffeehouse-longago-"), "longago");
  assert.ok((await longAgo.call("join", { invite, name: "Sammy" })).ok);
  await longAgo.client.close();
  const sammyDir = path.join(longAgo.home, "projects");
  for (const d of fs.readdirSync(sammyDir)) fs.cpSync(path.join(sammyDir, d), path.join(laptopHome, "projects", d), { recursive: true });
  const listed = await laptop.call("link");
  assert.match(listed.out, /This computer also holds Sammy here/, listed.out);
  const fold = await laptop.call("link", { fold: ["Sammy", "Ana"] });
  assert.ok(fold.ok, fold.out);
  assert.match(fold.out, /Folded Sammy into Sam/);
  assert.match(fold.out, /Ana \(this computer doesn't hold that name here/, "someone else's name can't be folded");
  // A folder joining under another name on a computer already in the room:
  // the name asked for is used (one home can hold a test persona), and the
  // person is asked whether the room now lists them twice.
  const second = await session(laptopHome, "laptop-b");
  const alsoHere = await second.call("join", { invite, name: "Tester" });
  assert.ok(alsoHere.ok, alsoHere.out);
  assert.match(alsoHere.out, /also in this coffeehouse as Sam \(another folder\)\. Ask the user whether Sam is them too/);
  assert.match(alsoHere.out, /Joined as Tester/);
  const agent = await session(laptopHome, "laptop-agent");
  assert.doesNotMatch((await agent.call("join", { invite, name: "Sam's review agent" })).out, /also in this coffeehouse/, "an agent of theirs isn't asked about");

  // ---- 4. The linked computer leaves; the name stays ----
  const left = await desktop.call("leave");
  assert.ok(left.ok, left.out);
  assert.ok((await laptop.call("status")).out.includes("You are Sam"), "the laptop is still Sam");
  const thief = await session(tmp("coffeehouse-thief2-"), "thief2");
  assert.equal((await thief.call("join", { invite, name: "Sam" })).ok, false, "and nobody else can take it");

  console.log("link e2e: all good");
} finally {
  for (const c of open) await c.close().catch(() => {});
}
