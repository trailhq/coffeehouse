// The reviewer's copy of a pull request: the commit under review, checked out
// in a git worktree of its own under Coffeehouse's folder, so the review never
// touches the checkout the person is working in. Everything here reads; the
// only things written are that copy and git's own record of it.
//
// The link, commit and branch names come from a teammate's message. They are
// checked in review.mjs before they get here (a full commit id, a branch name
// git can't read as an option), git is run without a shell, and no git hook
// runs: a post-checkout hook would otherwise run for the new copy (with
// core.hooksPath=.husky, a script from the working tree), and a review does
// nothing on this machine but check the commit out and read it.

import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { insideDir, reviewDir, reviewsRoot } from "./review.mjs";

const MAX_DIFF_CHARS = 60_000;
const MAX_FILE_BYTES = 400_000;
const MAX_LINES = 800;
// A copy nobody has used for this long is removed at the next checkout.
const STALE_COPY_MS = 14 * 24 * 60 * 60 * 1000;

function git(cwd, args, { timeout = 120_000 } = {}) {
  return execFileSync("git", ["-C", cwd, "-c", "core.hooksPath=/dev/null", ...args], {
    encoding: "utf8",
    timeout,
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
    // Never stop to ask for a password: nobody may be there to answer.
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  }).trim();
}

const tryGit = (cwd, args, opts) => {
  try {
    return git(cwd, args, opts);
  } catch {
    return null;
  }
};

const has = (repo, commit) => tryGit(repo, ["cat-file", "-e", `${commit}^{commit}`]) !== null;
const metaFile = (store, commit) => `${reviewDir(store, commit)}.json`;

// Checks the commit out, fetching it from the repository's remote if this
// machine doesn't have it. Returns where the copy is, the commit the pull
// request branched from, and the list of files it changes.
export function checkoutReview(store, review, now = Date.now()) {
  const repo = tryGit(store.projectDir, ["rev-parse", "--show-toplevel"]);
  if (!repo) throw new Error(`this session's folder (${store.projectDir}) isn't a git repository, so there is nothing to check the commit out of`);
  const remotes = (tryGit(repo, ["remote"]) ?? "").split("\n").filter(Boolean);
  const remote = remotes.includes("origin") ? "origin" : (remotes[0] ?? null);
  if (!has(repo, review.commit) && remote) {
    if (tryGit(repo, ["fetch", "--no-tags", remote, review.commit]) === null && review.branch) tryGit(repo, ["fetch", "--no-tags", remote, `refs/heads/${review.branch}`]);
  }
  if (!has(repo, review.commit)) {
    throw new Error(
      `commit ${review.commit.slice(0, 12)} isn't in this repository${remote ? ` or on its remote "${remote}"` : " and it has no remote"}. ` +
        "Either this session is in a different repository from the pull request, or the commit hasn't been pushed",
    );
  }
  // Where the pull request branched from: the base branch as the remote has
  // it now, else as this machine last saw it, else the commit's own parent.
  let baseTip = null;
  if (review.base && remote) {
    if (tryGit(repo, ["fetch", "--no-tags", remote, `refs/heads/${review.base}`]) !== null) baseTip = tryGit(repo, ["rev-parse", "FETCH_HEAD"]);
    baseTip ??= tryGit(repo, ["rev-parse", "--verify", "--quiet", `refs/remotes/${remote}/${review.base}`]);
  }
  const from = (baseTip && tryGit(repo, ["merge-base", review.commit, baseTip])) || tryGit(repo, ["rev-parse", "--verify", "--quiet", `${review.commit}^`]);
  if (!from) throw new Error(`couldn't tell what commit ${review.commit.slice(0, 12)} changes: it has no parent and no base branch was named`);

  pruneCopies(store, repo, now);
  const dir = reviewDir(store, review.commit);
  if (tryGit(dir, ["rev-parse", "HEAD"]) !== review.commit) {
    fs.mkdirSync(reviewsRoot(store), { recursive: true, mode: 0o700 });
    fs.rmSync(dir, { recursive: true, force: true });
    tryGit(repo, ["worktree", "prune"]);
    git(repo, ["worktree", "add", "--detach", dir, review.commit]);
  }
  fs.writeFileSync(metaFile(store, review.commit), JSON.stringify({ pr: review.pr, commit: review.commit, from, repo, at: now }), { mode: 0o600 });
  const files = git(repo, ["diff", "--no-ext-diff", "--no-textconv", "--stat=120", from, review.commit]);
  return { dir: fs.realpathSync(dir), from, files };
}

// The copy checked out for a commit, or an error saying to check it out.
function copyOf(store, commit) {
  let meta;
  try {
    meta = JSON.parse(fs.readFileSync(metaFile(store, commit), "utf8"));
  } catch {
    throw new Error("this commit isn't checked out for review yet: call the review tool with action checkout first");
  }
  const dir = reviewDir(store, commit);
  if (meta.commit !== commit || tryGit(dir, ["rev-parse", "HEAD"]) !== commit) throw new Error("the review copy is missing or at another commit: call the review tool with action checkout again");
  return { ...meta, dir: fs.realpathSync(dir) };
}

// What the pull request changes, as a diff from where it branched; one file's
// when `file` is given, and what changed since an earlier commit when `since`
// is (the commit a previous round reviewed).
export function reviewDiff(store, commit, { file = null, since = null } = {}) {
  const copy = copyOf(store, commit);
  // A file the pull request deletes isn't in the copy, so the path is checked
  // by its shape: inside the repository, and never an option to git.
  if (file !== null && (typeof file !== "string" || path.isAbsolute(file) || file.startsWith("-") || file.split("/").includes(".."))) throw new Error("file is a path inside the repository");
  const from = since && has(copy.repo, since) ? since : copy.from;
  const out = git(copy.repo, ["diff", "--no-ext-diff", "--no-textconv", from, commit, ...(file ? ["--", file] : [])]);
  if (!out) return file ? `No changes to ${file} between ${from.slice(0, 12)} and ${commit.slice(0, 12)}.` : "No changes.";
  return out.length > MAX_DIFF_CHARS ? `${out.slice(0, MAX_DIFF_CHARS)}\n… (the diff is longer: ask for one file at a time with file)` : out;
}

// Part of one file in the copy, with line numbers. Never a file outside it,
// whatever links the pull request carries.
export function reviewFile(store, commit, file, { from = 1, lines = MAX_LINES } = {}) {
  const copy = copyOf(store, commit);
  if (typeof file !== "string" || !file || !insideDir(copy.dir, file)) throw new Error("file is a path inside the review copy; this one isn't there, or leads out of it");
  const real = fs.realpathSync(path.resolve(copy.dir, file));
  const stat = fs.statSync(real);
  if (stat.isDirectory()) return fs.readdirSync(real, { withFileTypes: true }).map((e) => (e.isDirectory() ? `${e.name}/` : e.name)).join("\n");
  if (stat.size > MAX_FILE_BYTES) throw new Error(`that file is ${stat.size} bytes, too large to read whole: read its diff instead (action diff, with file)`);
  const all = fs.readFileSync(real, "utf8").split("\n");
  const start = Math.max(1, from);
  const shown = all.slice(start - 1, start - 1 + Math.min(lines, MAX_LINES));
  const more = start - 1 + shown.length < all.length ? `\n… (${all.length} lines in all: read on with from: ${start + shown.length})` : "";
  return shown.map((l, i) => `${start + i}\t${l}`).join("\n") + more;
}

// Removes the copy for a commit (the review is over), and git's record of it.
export function removeCopy(store, commit) {
  const dir = reviewDir(store, commit);
  let repo = null;
  try {
    repo = JSON.parse(fs.readFileSync(metaFile(store, commit), "utf8")).repo;
  } catch {
    // No record: remove what is there.
  }
  if (repo) tryGit(repo, ["worktree", "remove", "--force", dir]);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(metaFile(store, commit), { force: true });
  if (repo) tryGit(repo, ["worktree", "prune"]);
}

function pruneCopies(store, repo, now) {
  let names = [];
  try {
    names = fs.readdirSync(reviewsRoot(store)).filter((n) => n.endsWith(".json"));
  } catch {
    return;
  }
  for (const name of names) {
    try {
      const meta = JSON.parse(fs.readFileSync(path.join(reviewsRoot(store), name), "utf8"));
      if (now - meta.at > STALE_COPY_MS) removeCopy(store, meta.commit);
    } catch {
      // A record that can't be read is left for the person to look at.
    }
  }
  tryGit(repo, ["worktree", "prune"]);
}

// --- Checks ---
//
// The commands a person lets their agent run in a review copy, by name, from
// their own settings.json:
//
//   "reviewChecks": { "test": "npm ci && npm test", "lint": "npm run lint" }
//
// They are the person's own words, never anything a message or the pull
// request says, so a teammate can choose which commit they run on and nothing
// else. Running one runs the pull request's code on this machine, as this
// person: that is what running its checks means, and why none runs unless the
// person named it.


const CHECK_NAME = /^[A-Za-z0-9_-]{1,32}$/;
const CHECK_OUTPUT_CHARS = 12_000;
const CHECK_TIMEOUT_MS = 15 * 60 * 1000;

export function reviewChecks(settings) {
  const named = settings?.reviewChecks;
  if (!named || typeof named !== "object" || Array.isArray(named)) return {};
  return Object.fromEntries(Object.entries(named).filter(([name, command]) => CHECK_NAME.test(name) && typeof command === "string" && command.trim()));
}

// Runs one named check in the copy and resolves with how it ended and the
// end of what it printed.
export function runCheck(store, commit, command, { timeoutMs = CHECK_TIMEOUT_MS } = {}) {
  const copy = copyOf(store, commit);
  return new Promise((resolve) => {
    const child = spawn(command, { cwd: copy.dir, shell: true, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, CI: "1", GIT_TERMINAL_PROMPT: "0" } });
    let out = "";
    const keep = (d) => {
      out = (out + d).slice(-CHECK_OUTPUT_CHARS);
    };
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);
    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({ ok: false, how: `couldn't start: ${err.message}`, output: out });
    });
    child.on("exit", (code, signal) => {
      clearTimeout(timer);
      resolve({ ok: code === 0, how: timedOut ? `stopped after ${Math.round(timeoutMs / 1000)}s` : signal ? `stopped by ${signal}` : `exit ${code}`, output: out.trim() });
    });
  });
}
