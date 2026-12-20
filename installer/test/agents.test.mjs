import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { PLUGIN_ID, claudeCode, codex, grok, marketplaceSource } from "../src/agents.mjs";
import { claudePath } from "../src/claude-path.mjs";
import { orgLibraryCopy } from "../src/existing.mjs";

// A stand-in for the agents' CLIs: records each call, answers from a table
// keyed by the arguments, and fails the calls named in `fail`.
function fakeRun(answers = {}, fail = []) {
  const calls = [];
  const run = (cmd, args) => {
    const key = [cmd, ...args].join(" ");
    calls.push(key);
    if (fail.some((f) => key.includes(f))) return { ok: false, code: 1, stdout: "", stderr: `error: ${key} went wrong\n`, timedOut: false, error: null };
    return { ok: true, code: 0, stdout: answers[key] ?? "", stderr: "", timedOut: false, error: null };
  };
  return { run, calls };
}

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "ch-installer-"));
const base = () => ({ source: "acme/coffeehouse", home: tmp(), appData: tmp() });

test("marketplaceSource reads the server package's GitHub repository, and the environment wins", () => {
  const dir = tmp();
  const pkg = path.join(dir, "package.json");
  fs.writeFileSync(pkg, JSON.stringify({ repository: { url: "git+https://github.com/acme/coffeehouse.git" } }));
  assert.equal(marketplaceSource({}, pkg), "acme/coffeehouse");
  assert.equal(marketplaceSource({ COFFEEHOUSE_MARKETPLACE: "me/fork" }, pkg), "me/fork");
  assert.equal(marketplaceSource({}, path.join(dir, "missing.json")), null);
});

test("Claude Code, fresh: adds the marketplace, then installs the plugin", async () => {
  const { run, calls } = fakeRun({ "claude plugin list --json": "[]", "claude plugin marketplace list --json": "[]" });
  const r = await claudeCode.setup({ ...base(), run });
  assert.equal(r.status, "installed");
  assert.deepEqual(calls.slice(-2), ["claude plugin marketplace add acme/coffeehouse", `claude plugin install ${PLUGIN_ID}`]);
  assert.match(r.next[0], /\/house/);
});

test("Claude Code with the marketplace already added installs without adding it again", async () => {
  const { run, calls } = fakeRun({ "claude plugin list --json": "[]", "claude plugin marketplace list --json": JSON.stringify([{ name: "coffeehouse" }]) });
  await claudeCode.setup({ ...base(), run });
  assert.ok(!calls.some((c) => c.includes("marketplace add")));
  assert.equal(calls.at(-1), `claude plugin install ${PLUGIN_ID}`);
});

test("Claude Code with the README install updates it in place", async () => {
  const { run, calls } = fakeRun({ "claude plugin list --json": JSON.stringify([{ id: PLUGIN_ID }]) });
  const r = await claudeCode.setup({ ...base(), run });
  assert.equal(r.status, "updated");
  assert.deepEqual(calls.slice(-2), ["claude plugin marketplace update coffeehouse", `claude plugin update ${PLUGIN_ID}`]);
});

test("Claude Code with a copy from another marketplace is left alone, unless forced", async () => {
  const answers = { "claude plugin list --json": JSON.stringify([{ id: "coffeehouse@claudeai-organization-library" }]), "claude plugin marketplace list --json": "[]" };
  const skipped = fakeRun(answers);
  const r = await claudeCode.setup({ ...base(), run: skipped.run });
  assert.equal(r.status, "skipped");
  assert.match(r.detail, /organization's plugin library/);
  assert.ok(!skipped.calls.some((c) => c.includes("install")));
  const forced = fakeRun(answers);
  assert.equal((await claudeCode.setup({ ...base(), run: forced.run, force: true })).status, "installed");
});

test("Claude Code with the org library's copy on disk is left alone", async () => {
  const b = base();
  const synced = path.join(b.home, ".claude", "plugins", "synced", "bucket", "coffeehouse", ".claude-plugin");
  fs.mkdirSync(synced, { recursive: true });
  fs.writeFileSync(path.join(synced, "plugin.json"), JSON.stringify({ name: "coffeehouse", version: "0.1.42" }));
  const { run } = fakeRun({ "claude plugin list --json": "[]" });
  const r = await claudeCode.setup({ ...b, run });
  assert.equal(r.status, "skipped");
  assert.match(r.detail, /0\.1\.42/);
});

test("the desktop app's org-library copy is found too", () => {
  const appData = tmp();
  const plugin = path.join(appData, "local-agent-mode-sessions", "a", "b", "rpm", "plugin_x", ".claude-plugin");
  fs.mkdirSync(plugin, { recursive: true });
  fs.writeFileSync(path.join(plugin, "plugin.json"), JSON.stringify({ name: "coffeehouse", version: "0.1.44" }));
  assert.deepEqual(orgLibraryCopy({ home: tmp(), appData }), { source: "library", version: "0.1.44" });
  assert.equal(orgLibraryCopy({ home: tmp(), appData: tmp() }), null);
});

test("Claude Code: a failing command is reported with its last line", async () => {
  const { run } = fakeRun({ "claude plugin list --json": "[]", "claude plugin marketplace list --json": "[]" }, ["marketplace add"]);
  const r = await claudeCode.setup({ ...base(), run });
  assert.equal(r.status, "failed");
  assert.match(r.detail, /went wrong/);
});

test("Codex, fresh: adds the marketplace and plugin, turns the status line on, and leaves the daemon to the person", async () => {
  const { run, calls } = fakeRun({ "codex plugin marketplace list": "MARKETPLACE  ROOT\nopenai-bundled  /x\n" });
  const r = await codex.setup({ ...base(), run });
  assert.equal(r.status, "installed");
  assert.ok(calls.includes("codex plugin marketplace add acme/coffeehouse"));
  assert.ok(calls.includes(`codex plugin add ${PLUGIN_ID}`));
  assert.ok(calls.includes("codex features enable tui_extensions_statusline"));
  assert.ok(!calls.some((c) => c.includes("daemon restart")));
  assert.match(r.next.join(" "), /daemon restart/);
  assert.match(r.next.join(" "), /\/hooks/);
});

test("Codex with the marketplace already there refreshes it, and restarts the daemon on a yes", async () => {
  const { run, calls } = fakeRun({ "codex plugin marketplace list": "MARKETPLACE  ROOT\ncoffeehouse  /y\n" });
  const r = await codex.setup({ ...base(), run, confirm: async () => true });
  assert.equal(r.status, "updated");
  assert.ok(calls.includes("codex plugin marketplace upgrade coffeehouse"));
  assert.ok(calls.includes("codex app-server daemon restart"));
});

test("Grok Build without a yes installs nothing and says how", async () => {
  const { run, calls } = fakeRun();
  const r = await grok.setup({ ...base(), run, env: {} });
  assert.equal(r.status, "skipped");
  assert.equal(calls.length, 0);
  assert.match(r.next[0], /--trust/);
});

test("Grok Build with --trust installs and adds the status line, once", async () => {
  const b = base();
  const { run, calls } = fakeRun();
  const env = { COFFEEHOUSE_HOME: path.join(b.home, ".coffeehouse") };
  assert.equal((await grok.setup({ ...b, run, trust: true, env })).status, "installed");
  assert.deepEqual(calls, ["grok plugin install acme/coffeehouse#plugin --trust"]);
  const config = fs.readFileSync(path.join(b.home, ".grok", "config.toml"), "utf8");
  assert.match(config, /\[ui\.status_line\]/);
  const again = await grok.setup({ ...b, run, trust: true, env });
  assert.equal(fs.readFileSync(path.join(b.home, ".grok", "config.toml"), "utf8"), config);
  assert.match(again.next[0], /already has a status line/);
});

const listed = (...plugins) => ({ "claude plugin list --json": JSON.stringify(plugins.map((p) => ({ id: PLUGIN_ID, scope: "user", enabled: true, ...p }))), "claude plugin marketplace list --json": "[]" });

test("Claude Code already at the installer's version, or past it, is left as it is", async () => {
  for (const version of ["0.1.76", "0.1.77", "0.2.0", "1.0.0"]) {
    const { run, calls } = fakeRun(listed({ version }));
    const r = await claudeCode.setup({ ...base(), run, wanted: "0.1.76" });
    assert.deepEqual([r.status, r.detail], ["current", `already up to date (${version})`]);
    assert.deepEqual(calls, ["claude plugin list --json"]);
  }
});

test("Claude Code with an older copy, one with no version, one turned off, or one for another project alone is updated", async () => {
  for (const p of [{ version: "0.1.75" }, { version: undefined }, { version: "unknown" }, { version: "0.1.76", enabled: false }, { version: "0.1.76", scope: "project" }]) {
    const { run, calls } = fakeRun(listed(p));
    const r = await claudeCode.setup({ ...base(), run, wanted: "0.1.76" });
    assert.equal(r.status, "updated", JSON.stringify(p));
    assert.deepEqual(calls.slice(-2), ["claude plugin marketplace update coffeehouse", `claude plugin update ${PLUGIN_ID}`]);
  }
});

const executable = (file) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  return file;
};

test("claude is found on PATH, else as the running session's own, else as the desktop app's newest copy", () => {
  const home = tmp();
  const none = { PATH: tmp() };
  const at = { home, platform: "darwin" };
  assert.equal(claudePath(none, at), null);
  const app = (v) => path.join(home, "Library", "Application Support", "Claude", "claude-code", v, "build-1", "claude.app", "Contents", "MacOS", "claude");
  executable(app("2.1.9"));
  const newest = executable(app("2.1.40"));
  assert.equal(claudePath(none, at), newest);
  const own = executable(path.join(tmp(), "claude"));
  assert.equal(claudePath({ ...none, CLAUDE_CODE_EXECPATH: own }, at), own);
  assert.equal(claudePath({ ...none, CLAUDE_CODE_EXECPATH: path.join(home, "gone") }, at), newest);
  const dir = path.dirname(executable(path.join(tmp(), "claude")));
  assert.equal(claudePath({ PATH: dir, CLAUDE_CODE_EXECPATH: own }, at), path.join(dir, "claude"));
});
