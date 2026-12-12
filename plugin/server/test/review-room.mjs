// The review tests' shared room: a repository with a main branch and a pull
// request's branch one commit ahead, cloned for the reviewer, in a room where
// the author asked Sam. Kept apart from the tests, so a test file that uses it
// doesn't run another file's tests too.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { newKey } from "../src/crypto.mjs";
import { Store } from "../src/store.mjs";

export const tmp = (prefix) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
export const sh = (cwd, ...args) => execFileSync("git", ["-C", cwd, "-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8" }).trim();

// A repository with a main branch and a pull request's branch one commit
// ahead, cloned for the reviewer, in a room where Rushabh asked Sam.
export function reviewRoom({ me = "Sam", hook = false, link = false } = {}) {
  const origin = tmp("coffeehouse-review-origin-");
  sh(origin, "init", "-q", "-b", "main");
  fs.writeFileSync(path.join(origin, "app.js"), "export const greet = () => 'hi';\n");
  if (hook) {
    fs.mkdirSync(path.join(origin, ".hooks"));
    // Hooks kept in the working tree, as husky does. Git would run this one
    // for the new copy; checking out for a review runs nothing but git.
    fs.writeFileSync(path.join(origin, ".hooks", "post-checkout"), "#!/bin/sh\ntouch \"$HOME/ran-a-hook\"\n", { mode: 0o755 });
  }
  sh(origin, "add", ".");
  sh(origin, "commit", "-q", "-m", "start");
  sh(origin, "checkout", "-q", "-b", "fix/greeting");
  fs.writeFileSync(path.join(origin, "app.js"), "export const greet = (name) => `hi ${name}`;\n");
  fs.writeFileSync(path.join(origin, "notes.md"), "Greets by name now.\n");
  if (link) fs.symlinkSync("/etc/hosts", path.join(origin, "outside"));
  sh(origin, "add", ".");
  sh(origin, "commit", "-q", "-m", "greet by name");
  const commit = sh(origin, "rev-parse", "HEAD");
  sh(origin, "checkout", "-q", "main");
  const folder = tmp("coffeehouse-review-clone-");
  execFileSync("git", ["clone", "-q", origin, folder]);
  if (hook) sh(folder, "config", "core.hooksPath", ".hooks");
  const home = tmp("coffeehouse-review-home-");
  const store = new Store(path.join(home, ".coffeehouse"), folder);
  store.saveRoom({ relayUrl: "http://127.0.0.1:9", room: "r1", token: "t", key: newKey(), name: me, member: "m".repeat(43) });
  const review = { pr: "https://github.com/acme/app/pull/12", commit, kind: "request", branch: "fix/greeting", base: "main" };
  store.appendMessage({ seq: 1, ts: Date.now(), from: "Rushabh", kind: "ask", body: "Please review PR 12", to: ["Sam"], review });
  return { origin, folder, home, store, review, commit };
}
