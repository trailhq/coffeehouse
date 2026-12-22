// The hook script's part of a published artifact (hooks/check-inbox/
// artifacts.mjs): the files of the session that is shared are copied, from
// the call's own words, whatever folder it is in.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { saveShare } from "../src/store.mjs";

const hook = fileURLToPath(new URL("../../hooks/check-inbox.mjs", import.meta.url));

test("a shared session's files are copied, relative ones from its folder, and another's aren't", () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ch-hook-")));
  const [home, work, folder] = [path.join(root, "home"), path.join(root, "work"), path.join(root, "home", "shares", "share-x")];
  for (const d of [work, folder]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(work, "p.html"), "<p>hi</p>");
  saveShare(home, { room: "r".repeat(24), folder, session: "s1", live: true });
  const run = (sid) => execFileSync(process.execPath, [hook, "share-artifact", sid, "Artifact", JSON.stringify({ file_path: "p.html" })], { env: { ...process.env, COFFEEHOUSE_HOME: home, CLAUDE_PROJECT_DIR: work }, cwd: work, input: "" });
  run("other");
  assert.equal(fs.existsSync(path.join(folder, "artifacts")), false);
  run("s1");
  const caught = path.join(folder, "artifacts", "caught");
  const [dir] = fs.readdirSync(caught);
  assert.equal(fs.readFileSync(path.join(caught, dir, "0"), "utf8"), "<p>hi</p>");
});
