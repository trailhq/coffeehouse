// A repo's identity for the relay's directory: its first commit. Every
// clone has it, nobody outside a private repo can guess it, and it doesn't
// depend on where the repo is hosted. The relay is sent only a hash of it.
//
// Coffeehouse never has to be in that commit, or in any: it can be added at
// any point in a repo's life.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

function git(dir, ...args) {
  return execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", timeout: 3000, stdio: ["ignore", "pipe", "ignore"] }).trim();
}

// The repo's first commits, sorted: more than one when unrelated histories
// were merged. None outside a repo, before the first commit, or in a shallow
// clone (it reports where its history was cut, not where it began).
export function rootCommits(dir) {
  try {
    if (git(dir, "rev-parse", "--is-shallow-repository") === "true") return [];
    const out = git(dir, "rev-list", "--max-parents=0", "HEAD");
    return out ? out.split("\n").map((s) => s.trim()).filter((s) => /^[0-9a-f]{40,64}$/.test(s)).sort() : [];
  } catch {
    return [];
  }
}

export function repoKeyOf(commit) {
  return createHash("sha256").update(`coffeehouse-repo:${commit}`).digest("base64url");
}

// Who lists a room under the repo they're in: its creator, or a member whose
// repo publishes this very room. A member who joined from an unrelated
// folder never does, or the room would show up under repos it isn't for.
export function shouldRegister({ creator, repoFilePublishesThisRoom }) {
  return creator === true || repoFilePublishesThisRoom === true;
}

// The repo's top folder, or null.
export function repoTop(dir) {
  try {
    return git(dir, "rev-parse", "--show-toplevel") || null;
  } catch {
    return null;
  }
}

// The repo's origin remote URL, or "".
export function originUrl(dir) {
  try {
    return git(dir, "remote", "get-url", "origin");
  } catch {
    return "";
  }
}
