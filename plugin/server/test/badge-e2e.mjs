// The README badge against a relay: it counts who's connected, follows
// joins and leaves, and a wrong key gets nothing.
//
// Usage: node test/badge-e2e.mjs [relayUrl]
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const relay = process.argv[2] || "http://localhost:8787";
const serverJs = path.join(path.dirname(fileURLToPath(import.meta.url)), "../dist/server.mjs");
delete process.env.CLAUDE_PLUGIN_DATA;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function session(label, setup = () => {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), `coffeehouse-${label}-`));
  setup(home);
  const client = new Client({ name: "badge", version: "0" });
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [serverJs],
    env: { ...process.env, COFFEEHOUSE_HOME: home, COFFEEHOUSE_PROJECT_DIR: home, COFFEEHOUSE_RELAY_URL: relay, CLAUDE_PID: "" },
    stderr: "ignore",
  }));
  const call = async (tool, args = {}) => {
    const res = await client.callTool({ name: tool, arguments: args });
    const out = res.content.map((c) => c.text).join("\n");
    if (res.isError) throw new Error(`${label}: ${tool}: ${out}`);
    return out;
  };
  return { client, call };
}

async function online(url) {
  const res = await fetch(`${url}.json`);
  assert.equal(res.status, 200, `badge ${res.status}`);
  assert.match(res.headers.get("cache-control") ?? "", /no-cache/);
  return (await res.json()).message;
}

async function until(url, want) {
  for (let i = 0; i < 50; i++) {
    if ((await online(url)) === want) return;
    await wait(200);
  }
  assert.equal(await online(url), want);
}

const host = await session("host");
const started = await host.call("pair_start", { name: "Host" });
assert.doesNotMatch(started, /live badge/, "no repo, no README: no badge offer");
const invite = started.match(/up1\.[A-Za-z0-9_-]+/)[0];

// A room started in a GitHub repo with a README offers the badge, and the
// badge links to the site's page for that repo.
const repo = await session("repo", (dir) => {
  execFileSync("git", ["init", "-q", dir]);
  execFileSync("git", ["-C", dir, "remote", "add", "origin", "git@github.com:acme/widgets.git"]);
  fs.writeFileSync(path.join(dir, "README.md"), "# widgets\n");
});
assert.match(await repo.call("pair_start", { name: "Repo" }), /offer the user, in one line, to add the room's live badge to README\.md/);
assert.match(await repo.call("pair_badge"), /\]\(https:\/\/coffeehouse\.trailhq\.com\/open\?repo=acme\/widgets\)/);
await repo.client.close();
const out = await host.call("pair_badge", { link: "https://example.com/join" });
const url = out.match(/https?:\/\/\S+\/badge\/[A-Za-z0-9_-]{22}/)[0];
assert.match(out, /\[!\[Coffeehouse\]\(.+\)\]\(https:\/\/example\.com\/join\)/);
assert.doesNotMatch(out, new RegExp(invite.slice(4, 30)), "the badge gives nothing of the invite away");
await until(url, "1 online");

const svg = await fetch(url);
assert.equal(svg.status, 200);
assert.match(svg.headers.get("content-type"), /image\/svg\+xml/);
assert.match(await svg.text(), /coffeehouse: 1 online/);

const guest = await session("guest");
await guest.call("pair_join", { invite, name: "Guest" });
await until(url, "2 online");

const wrong = await fetch(url.replace(/.$/, (c) => (c === "A" ? "B" : "A")));
assert.equal(wrong.status, 404, "a wrong key gets nothing");

await guest.client.close();
await until(url, "1 online");
await host.client.close();
console.log("BADGE PASS");
process.exit(0);
