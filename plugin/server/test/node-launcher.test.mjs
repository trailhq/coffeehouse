// bin/node.sh starts the room's server and hooks. An agent opened from the
// Dock often has no `node` on its PATH though the person's terminal does, and
// a bare `node` then failed with "ENOENT". The launcher looks where Node is
// usually installed, and when there is none it can use, says so in a sentence
// the person can act on. These run it against stand-in Nodes: programs that
// answer --version and otherwise say which one ran.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const pluginRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const LAUNCHER = path.join(pluginRoot, "bin", "node.sh");
const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
// Windows has no sh outside Git Bash; the launcher is not what runs there.
const opts = { skip: process.platform === "win32" };
const BREW = process.platform === "darwin" ? " (or `brew install node`)" : "";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-node-"));

// A stand-in Node of the given version at dir/node.
function fakeNode(dir, version) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "node"), `#!/bin/sh\n[ "$1" = --version ] && { echo v${version}; exit 0; }\necho "node ${version} ran: $*"\necho "PATH starts: \${PATH%%:*}"\n`, { mode: 0o755 });
  return dir;
}

// The few programs the launcher calls, in a folder of their own: a PATH of
// /usr/bin would find the Node some machines keep there.
const TOOLS = tmp();
if (!opts.skip) {
  for (const tool of ["ls", "sort", "dirname", "uname", "sed"]) {
    const at = ["/usr/bin", "/bin"].map((dir) => path.join(dir, tool)).find((file) => fs.existsSync(file));
    fs.symlinkSync(at, path.join(TOOLS, tool));
  }
}

// Runs the launcher as an agent would, with only the PATH, home and folders
// the test names, so the machine's own Node is never found.
function launch(args, { home = tmp(), pathDirs = [], dirs = [], env = {} } = {}) {
  const ran = spawnSync("/bin/sh", [LAUNCHER, ...args], {
    env: { PATH: [...pathDirs, TOOLS].join(":"), HOME: home, COFFEEHOUSE_NODE_DIRS: dirs.join(":"), ...env },
    encoding: "utf8",
  });
  return { code: ran.status, out: ran.stdout, err: ran.stderr };
}

test("it runs the script with the Node on the PATH, and leaves the PATH alone", opts, () => {
  const bin = fakeNode(path.join(tmp(), "bin"), "20.1.0");
  const ran = launch(["/plugin/server.mjs", "a b", "c"], { pathDirs: [bin], dirs: [fakeNode(path.join(tmp(), "brew"), "22.0.0")] });
  assert.equal(ran.code, 0);
  assert.equal(ran.out, `node 20.1.0 ran: /plugin/server.mjs a b c\nPATH starts: ${bin}\n`);
  assert.equal(ran.err, "");
});

test("with no Node on the PATH it finds Homebrew's or the installer's, and puts it on the PATH for what the script starts", opts, () => {
  const brew = fakeNode(path.join(tmp(), "brew"), "22.0.0");
  const ran = launch(["/plugin/server.mjs"], { dirs: ["/nowhere", brew] });
  assert.equal(ran.out, `node 22.0.0 ran: /plugin/server.mjs\nPATH starts: ${brew}\n`);
});

test("it finds the Node a version manager keeps in the person's home", opts, async (t) => {
  const places = {
    volta: (home) => path.join(home, ".volta", "bin"),
    fnm: (home) => path.join(home, ".local", "share", "fnm", "aliases", "default", "bin"),
    "fnm on a Mac": (home) => path.join(home, "Library", "Application Support", "fnm", "aliases", "default", "bin"),
    asdf: (home) => path.join(home, ".asdf", "shims"),
    mise: (home) => path.join(home, ".local", "share", "mise", "shims"),
    nodenv: (home) => path.join(home, ".nodenv", "shims"),
  };
  for (const [name, place] of Object.entries(places)) {
    await t.test(name, () => {
      const home = tmp();
      fakeNode(place(home), "20.5.0");
      assert.match(launch(["x.mjs"], { home }).out, /^node 20\.5\.0 ran: x\.mjs\n/);
    });
  }
});

// nvm has no fixed path to its default: alias/default names a version, part
// of one, or another alias.
test("it finds nvm's default version", opts, async (t) => {
  const nvmHome = (alias, extra = {}) => {
    const home = tmp();
    for (const v of ["16.20.2", "20.9.0", "20.11.1", "22.3.0", "9.11.2"]) fakeNode(path.join(home, ".nvm", "versions", "node", `v${v}`, "bin"), v);
    fs.mkdirSync(path.join(home, ".nvm", "alias", "lts"), { recursive: true });
    if (alias !== null) fs.writeFileSync(path.join(home, ".nvm", "alias", "default"), `${alias}\n`);
    for (const [name, to] of Object.entries(extra)) fs.writeFileSync(path.join(home, ".nvm", "alias", name), `${to}\n`);
    return home;
  };
  const ranWith = (home, env) => /^node (\S+) ran/.exec(launch(["x.mjs"], { home, env }).out)?.[1];
  await t.test("a whole version", () => assert.equal(ranWith(nvmHome("v20.9.0")), "20.9.0"));
  await t.test("the newest of a major version", () => assert.equal(ranWith(nvmHome("20")), "20.11.1"));
  await t.test("through another alias", () => assert.equal(ranWith(nvmHome("lts/*", { "lts/*": "lts/iron", "lts/iron": "v20.11.1" })), "20.11.1"));
  await t.test("the newest installed, when the alias is a word or missing", () => {
    assert.equal(ranWith(nvmHome("node")), "22.3.0");
    assert.equal(ranWith(nvmHome(null)), "22.3.0");
  });
  await t.test("the newest installed, when the default is too old", () => assert.equal(ranWith(nvmHome("16")), "22.3.0"));
  await t.test("where NVM_DIR says nvm is", () => {
    const home = nvmHome("22");
    const moved = path.join(tmp(), "nvm");
    fs.renameSync(path.join(home, ".nvm"), moved);
    assert.equal(ranWith(home, { NVM_DIR: moved }), "22.3.0");
  });
});

test("a Node too old on the PATH is passed over for a newer one elsewhere", opts, () => {
  const old = fakeNode(path.join(tmp(), "bin"), "16.20.2");
  const home = tmp();
  fakeNode(path.join(home, ".volta", "bin"), "18.0.0");
  assert.match(launch(["x.mjs"], { home, pathDirs: [old] }).out, /^node 18\.0\.0 ran/);
});

test("a shim with nothing behind it is passed over", opts, () => {
  const home = tmp();
  const shims = path.join(home, ".asdf", "shims");
  fs.mkdirSync(shims, { recursive: true });
  fs.writeFileSync(path.join(shims, "node"), "#!/bin/sh\necho 'No version is set for command node' >&2\nexit 126\n", { mode: 0o755 });
  fakeNode(path.join(home, ".nodenv", "shims"), "20.0.0");
  assert.match(launch(["x.mjs"], { home }).out, /^node 20\.0\.0 ran/);
});

test("with only a Node that is too old, it says which one it found and what to do", opts, () => {
  const old = fakeNode(path.join(tmp(), "bin"), "16.20.2");
  const ran = launch(["/plugin/server/dist/server.mjs"], { pathDirs: [old] });
  assert.equal(ran.code, 127);
  assert.equal(ran.out, "", "nothing on stdout, where the agent reads the server");
  assert.equal(ran.err, `Coffeehouse needs Node 18 or later, and found only Node 16.20.2 (${old}/node). Install it from https://nodejs.org${BREW}, then restart Claude Code.\n`);
});

test("with no Node anywhere, the server and the hooks fail with one sentence the person can act on", opts, () => {
  const sentence = (app) => `Coffeehouse needs Node 18 or later, and couldn't find it. Install it from https://nodejs.org${BREW}, then restart ${app}.\n`;
  const server = launch(["/plugin/server/dist/server.mjs"]);
  assert.deepEqual(server, { code: 127, out: "", err: sentence("Claude Code") });
  // A hook that can't run fails, as a missing `node` always made it: the
  // check that holds a woken turn to Coffeehouse's tools is never passed
  // by default.
  for (const step of ["prompt", "pretool", "tool", "stop", "end", "status"]) {
    assert.deepEqual(launch(["/plugin/hooks/check-inbox.mjs", step, "--features=commands,wake"]), { code: 127, out: "", err: sentence("Claude Code") }, step);
  }
  // It names the agent the person has to restart.
  assert.equal(launch(["/plugin/hooks/check-inbox.mjs", "prompt", "--agent=codex", "--features=wake"]).err, sentence("Codex"));
  assert.equal(launch(["/plugin/server/dist/server.mjs"], { env: { COFFEEHOUSE_AGENT: "grok" } }).err, sentence("Grok Build"));
});

// The session hook is where an agent shows a person something and tells the
// model something, and it reads both only from a hook that exits 0.
test("with no Node, the session hook warns the person and tells the agent why the room's tools are missing", opts, () => {
  const ran = launch(["/plugin/hooks/check-inbox.mjs", "session", "--agent=codex", "--features=wake,server-wake"]);
  assert.equal(ran.code, 0);
  assert.equal(ran.err, "");
  const said = JSON.parse(ran.out);
  const sentence = `Coffeehouse needs Node 18 or later, and couldn't find it. Install it from https://nodejs.org${BREW}, then restart Codex.`;
  assert.equal(said.systemMessage, sentence);
  assert.equal(said.hookSpecificOutput.hookEventName, "SessionStart");
  assert.ok(said.hookSpecificOutput.additionalContext.includes(sentence));
  // A path with a quote in it still makes JSON.
  const odd = fakeNode(path.join(tmp(), 'a "b" \\c'), "12.0.0");
  const quoted = JSON.parse(launch(["/plugin/hooks/check-inbox.mjs", "session"], { pathDirs: [odd] }).out);
  assert.ok(quoted.systemMessage.includes(`found only Node 12.0.0 (${odd}/node)`));
});

test("every adapter starts its server and each hook through the launcher, never a bare node", () => {
  for (const adapter of ["claude-code", "codex", "grok"]) {
    const server = readJson(path.join(pluginRoot, "adapters", adapter, "mcp.json")).mcpServers.coffeehouse;
    assert.equal(server.command, "sh", adapter);
    assert.match(server.args[0], /(^\.|^\$\{CLAUDE_PLUGIN_ROOT\})\/bin\/node\.sh$/, adapter);
    assert.match(server.args[1], /\/server\/dist\/server\.mjs$/, adapter);
    const hooks = readJson(path.join(pluginRoot, "adapters", adapter, "hooks.json")).hooks;
    for (const [event, groups] of Object.entries(hooks)) {
      for (const hook of groups.flatMap((g) => g.hooks)) {
        assert.match(hook.command, /^sh "\$\{CLAUDE_PLUGIN_ROOT\}\/bin\/node\.sh" "\$\{CLAUDE_PLUGIN_ROOT\}\/hooks\/check-inbox\.mjs" \w+ /, `${adapter} ${event}`);
      }
    }
  }
});

test("the real thing: the launcher starts this Node on a script", opts, () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, "hi.mjs"), "console.log(process.versions.node, process.argv.slice(2).join('|'));\n");
  const ran = launch([path.join(dir, "hi.mjs"), "one two", "three"], { pathDirs: [path.dirname(process.execPath)] });
  assert.equal(ran.out, `${process.versions.node} one two|three\n`);
});
