// Whether a repo is public, as its own host says (src/repo-public.mjs).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { checkRepoPublic, repoPublic, webAddress } from "../src/repo-public.mjs";
import { Store } from "../src/store.mjs";

const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
const GIT = { "content-type": "application/x-git-upload-pack-advertisement" };

function repo(...remotes) {
  const dir = tmp("coffeehouse-public-");
  execFileSync("git", ["init", "-q", dir]);
  remotes.forEach((url, i) => execFileSync("git", ["-C", dir, "remote", "add", i ? `r${i}` : "origin", url]));
  return new Store(path.join(tmp("coffeehouse-public-home-"), ".coffeehouse"), dir);
}
const says = (status, headers = {}) => async () => new Response(status === 200 ? "x" : null, { status, headers });
async function ask(store, fetchImpl, now) {
  await checkRepoPublic(store, { fetchImpl, now });
  return repoPublic(store, now).public;
}

test("git's own answer is public, 401 is not, and anything else isn't known", async () => {
  const of = (fetchImpl) => ask(repo("https://git.example/a/b.git"), fetchImpl);
  assert.equal(await of(says(200, GIT)), true);
  assert.equal(await of(says(401)), false);
  for (const answer of [says(404), says(403), says(429), says(500), says(200, { "content-type": "text/html" }), says(302, { location: "https://login.example/" }), async () => { throw new Error("offline"); }]) {
    assert.equal(await of(answer), null);
  }
});

test("only the repo's own host is asked, with no name, password or token", async () => {
  const asked = [];
  const server = http.createServer((req, res) => {
    asked.push({ url: req.url, auth: req.headers.authorization, cookie: req.headers.cookie });
    if (req.url.startsWith("/a/b/")) return res.writeHead(301, { location: "/a/b.git/info/refs?service=git-upload-pack" }).end();
    res.writeHead(200, GIT).end("x");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    const store = repo(`http://me:s3cret@127.0.0.1:${server.address().port}/a/b`);
    assert.equal(await ask(store, fetch), true);
    assert.deepEqual(asked.map((a) => a.url), ["/a/b/info/refs?service=git-upload-pack", "/a/b.git/info/refs?service=git-upload-pack"]);
    assert.ok(asked.every((a) => a.auth === undefined && a.cookie === undefined));
    assert.doesNotMatch(fs.readFileSync(store.file("repo-public.json"), "utf8"), /s3cret|127\.0\.0\.1/);
  } finally {
    server.close();
  }
});

test("a redirect to another host isn't followed", async () => {
  const hosts = [];
  await ask(repo("https://git.example/a/b.git"), async (url) => (hosts.push(url.host), new Response(null, { status: 302, headers: { location: "https://other.example/a/b.git/info/refs" } })));
  assert.deepEqual(hosts, ["git.example"]);
});

test("one public remote is enough: a private copy has the public repo's first commit", async () => {
  const answer = async (url) => (url.host === "open.example" ? new Response("x", { status: 200, headers: GIT }) : new Response(null, { status: 401 }));
  assert.equal(await ask(repo("https://git.example/us/copy.git", "https://open.example/a/b.git"), answer), true);
  assert.equal(await ask(repo("https://git.example/us/copy.git"), answer), false);
});

test("a repo with no remote, or one on this computer, has nothing to clone", async () => {
  const never = async () => assert.fail("nobody is asked");
  assert.equal(await ask(repo(), never), false);
  assert.equal(await ask(repo("/srv/git/b.git"), never), false);
});

test("SSH addresses are read over the web at the same host", async () => {
  const of = async (remote) => (await webAddress(remote))?.href;
  assert.equal(await of("git@git.example:a/b.git"), "https://git.example/a/b.git");
  assert.equal(await of("ssh://git@git.example:2222/a/b.git"), "https://git.example/a/b.git");
  assert.equal(await of("ssh://git@ssh.git.example:443/a/b.git"), "https://git.example/a/b.git");
  assert.equal(await of("https://me:token@git.example:8443/a/b.git"), "https://git.example:8443/a/b.git");
  assert.equal(await webAddress("codecommit::eu-west-1://repo"), undefined);
  assert.equal(await webAddress("-oProxyCommand=x:a/b"), undefined);
});

test("asked at most once an hour; a miss is tried again sooner and keeps the last answer for a day", async () => {
  const store = repo("https://git.example/a/b.git");
  const MIN = 60 * 1000;
  let n = 0;
  const at = (minutes, status) => ask(store, async () => (n++, new Response(null, { status })), 1e12 + minutes * MIN);
  assert.equal(await at(0, 401), false);
  assert.equal(await at(30, 500), false);
  assert.equal(n, 1);
  assert.equal(await at(61, 500), false, "a host that is down changes nothing yet");
  assert.equal(await at(63, 500), false);
  assert.equal(n, 2);
  assert.equal(await at(67, 500), false);
  assert.equal(n, 3);
  assert.equal(await at(24 * 60 + 1, 500), null);
  // A new remote isn't answered for by the old one's answer.
  assert.equal(await at(24 * 60 + 10, 401), false);
  execFileSync("git", ["-C", store.projectDir, "remote", "set-url", "origin", "https://git.example/a/c.git"]);
  assert.equal(await at(26 * 60, 500), null);
});
