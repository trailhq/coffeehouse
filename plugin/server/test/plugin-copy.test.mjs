// The desktop app deletes a plugin's folder when it installs a new version,
// while a session that was already open goes on running the old version's
// mods. The mods keep a copy of the scripts they run (hooks/plugin-copy.mjs)
// and run from it once the folder is gone. These install the plugin into a
// folder of their own, keep the copy the way the mods ask for it, delete the
// folder, and run check-inbox from the copy.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { COPIED, keepCopy } from "../../hooks/plugin-copy.mjs";

const pluginRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const tmp = (what) => fs.mkdtempSync(path.join(os.tmpdir(), `coffeehouse-copy-${what}-`));

// The plugin as an agent installs it: what the copy takes, plus the rest of
// hooks/, which the copy leaves behind.
function install() {
  const dir = path.join(tmp("install"), "plugin_01Example");
  for (const part of [...COPIED, "hooks"]) fs.cpSync(path.join(pluginRoot, part), path.join(dir, part), { recursive: true });
  return dir;
}

function checkInbox(root, args, home, project) {
  const ran = spawnSync(process.execPath, [path.join(root, "hooks", "check-inbox.mjs"), ...args], {
    env: { PATH: process.env.PATH, HOME: home, COFFEEHOUSE_HOME: home, CLAUDE_PROJECT_DIR: project },
    encoding: "utf8",
  });
  assert.equal(ran.status, 0, ran.stderr);
  return JSON.parse(ran.stdout);
}

test("check-inbox runs from the kept copy once the plugin's folder is deleted", () => {
  const home = tmp("home");
  const project = tmp("project");
  const installed = install();

  const { dir } = checkInbox(installed, ["keep-copy"], home, project);
  assert.ok(dir.startsWith(path.join(home, "plugin-copies") + path.sep), dir);
  fs.rmSync(path.dirname(installed), { recursive: true, force: true });

  const status = checkInbox(dir, ["status", "--pane"], home, project);
  assert.equal(status.inRoom, false);
  // The copy names the version the session started with, so the notice of a
  // newer one still reaches it.
  const version = JSON.parse(fs.readFileSync(path.join(pluginRoot, ".claude-plugin", "plugin.json"), "utf8")).version;
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, ".claude-plugin", "plugin.json"), "utf8")).version, version);
});

test("the copy is made once per plugin folder and made again when its files change", () => {
  const home = tmp("home");
  const installed = install();
  const dir = keepCopy(installed, home);
  const script = path.join(dir, "hooks", "check-inbox.mjs");
  const first = fs.statSync(script).ino;

  assert.equal(keepCopy(installed, home), dir);
  assert.equal(fs.statSync(script).ino, first, "unchanged files are not copied again");

  fs.appendFileSync(path.join(installed, "hooks", "check-inbox.mjs"), "\n// changed\n");
  assert.equal(keepCopy(installed, home), dir);
  assert.match(fs.readFileSync(script, "utf8"), /\/\/ changed\n$/);

  assert.notEqual(keepCopy(install(), home), dir, "another install folder has a copy of its own");
});

test("a copy no session has asked for in 30 days is dropped", () => {
  const home = tmp("home");
  const now = Date.now();
  const old = keepCopy(install(), home, now - 31 * 86_400_000);
  const recent = keepCopy(install(), home, now - 2 * 86_400_000);
  keepCopy(install(), home, now);

  assert.equal(fs.existsSync(old), false);
  assert.equal(fs.existsSync(recent), true);
});
