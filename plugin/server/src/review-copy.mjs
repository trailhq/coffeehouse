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
import os from "node:os";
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
// Fetching a commit or cloning a repository can take a while on a big one.
const FETCH_TIMEOUT_MS = 10 * 60 * 1000;

// The repository a pull request's link names: its host and path, as a key to
// compare remotes by ("github.com/acme/app"), the https address to clone it
// from, and the pull request's number with the ref its host keeps it under,
// when the link's shape says. GitHub's /owner/repo/pull/N, GitLab's
// /group/repo/-/merge_requests/N and Bitbucket's /owner/repo/pull-requests/N.
export function prRepo(pr) {
  let url;
  try {
    url = new URL(pr);
  } catch {
    return null;
  }
  const parts = url.pathname.split("/").filter(Boolean);
  const at = parts.findIndex((p, i) => i >= 2 && ["pull", "pulls", "merge_requests", "pull-requests"].includes(p));
  if (at < 0) return null;
  const repoParts = parts.slice(0, at).filter((p, i, all) => !(p === "-" && i === all.length - 1));
  if (repoParts.length < 2) return null;
  const repoPath = repoParts.join("/").replace(/\.git$/i, "");
  const number = /^\d+$/.test(parts[at + 1] ?? "") ? parts[at + 1] : null;
  const ref = number && (parts[at] === "pull" || parts[at] === "pulls") ? `refs/pull/${number}/head` : number && parts[at] === "merge_requests" ? `refs/merge-requests/${number}/head` : null;
  return { host: url.hostname.toLowerCase(), key: `${url.hostname}/${repoPath}`.toLowerCase(), url: `https://${url.host}/${repoPath}.git`, ref };
}

// A remote's address as the same kind of key: https://host/a/b.git,
// ssh://git@host:22/a/b and git@host:a/b all give "host/a/b". Null for a
// local path, which names no host.
export function remoteKey(address) {
  const s = String(address ?? "").trim();
  let host;
  let p;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) {
    try {
      const u = new URL(s);
      host = u.hostname;
      p = u.pathname;
    } catch {
      return null;
    }
  } else {
    const scp = s.match(/^(?:[^@/\s]+@)?([^:/\s]+):(?!\/)(.+)$/);
    if (!scp) return null;
    [, host, p] = scp;
  }
  if (!host || host === "file") return null;
  const repoPath = p.replace(/^\/+|\/+$/g, "").replace(/\.git$/i, "");
  return repoPath ? `${host}/${repoPath}`.toLowerCase() : null;
}

// The remotes of the git checkout at `dir` (a clone, a worktree or a bare
// repository), read from its config without running git, so that looking
// through a folder of many clones stays quick. Null when `dir` is no checkout.
function remotesOf(dir) {
  let gitDir = null;
  try {
    const dotGit = path.join(dir, ".git");
    const stat = fs.statSync(dotGit, { throwIfNoEntry: false });
    if (stat?.isDirectory()) gitDir = dotGit;
    else if (stat?.isFile()) {
      const linked = fs.readFileSync(dotGit, "utf8").match(/^gitdir:\s*(.+)$/m)?.[1]?.trim();
      if (linked) {
        gitDir = path.resolve(dir, linked);
        const common = fs.readFileSync(path.join(gitDir, "commondir"), { encoding: "utf8", flag: "r" }).trim();
        gitDir = path.resolve(gitDir, common);
      }
    } else if (fs.existsSync(path.join(dir, "HEAD")) && fs.existsSync(path.join(dir, "objects"))) gitDir = dir;
  } catch {
    // A worktree without commondir is its own: its config is in gitDir.
  }
  if (!gitDir) return null;
  let config;
  try {
    config = fs.readFileSync(path.join(gitDir, "config"), "utf8");
  } catch {
    return null;
  }
  const remotes = [];
  let current = null;
  for (const line of config.split("\n")) {
    const section = line.match(/^\s*\[\s*remote\s+"([^"]+)"\s*\]/);
    if (section) current = section[1];
    else if (/^\s*\[/.test(line)) current = null;
    else if (current) {
      const url = line.match(/^\s*url\s*=\s*(.+?)\s*$/)?.[1];
      if (url) remotes.push({ name: current, url });
    }
  }
  return remotes;
}

// Where to look for a clone of the pull request's repository when this
// session's folder isn't one: the folders the person named in their settings
// ("reviewRepos": a clone, or a folder of clones), the folders beside this
// session's, and the usual places people keep code in their home folder.
export function reviewSearchRoots({ projectDir, settings = {}, userHome = os.homedir() } = {}) {
  const named = Array.isArray(settings?.reviewRepos) ? settings.reviewRepos.filter((d) => typeof d === "string" && d.trim()).map((d) => path.resolve(userHome, d.replace(/^~(?=$|\/)/, userHome))) : [];
  const near = projectDir ? [path.dirname(projectDir), path.dirname(path.dirname(projectDir))] : [];
  const usual = ["work", "code", "src", "projects", "dev", "repos", "git", "github", "Developer", "Documents/GitHub"].map((d) => path.join(userHome, d));
  return [...new Set([...named, ...near, ...usual])].filter((d) => d !== userHome && !userHome.startsWith(d + path.sep) && d !== path.parse(d).root);
}

const MAX_DIRS_PER_ROOT = 400;

// Clones of the repository `key` names in the roots, and the remote of each
// that points at it; and every host a remote seen on the way uses.
function findClones(roots, key, skip) {
  const found = [];
  const hosts = new Set();
  const seen = new Set();
  const look = (dir) => {
    let real;
    try {
      real = fs.realpathSync(dir);
    } catch {
      return;
    }
    if (seen.has(real)) return;
    seen.add(real);
    const remotes = remotesOf(real);
    if (!remotes) return false;
    for (const r of remotes) {
      const k = remoteKey(r.url);
      if (k) hosts.add(k.split("/")[0]);
      if (k === key && real !== skip && !found.some((f) => f.repo === real)) found.push({ repo: real, remote: r.name });
    }
    return true;
  };
  for (const root of roots) {
    if (look(root)) continue;
    let entries = [];
    try {
      entries = fs.readdirSync(root, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries.slice(0, MAX_DIRS_PER_ROOT)) if (e.isDirectory() && !e.name.startsWith(".")) look(path.join(root, e.name));
  }
  return { found, hosts };
}

// Fetches the commit into `repo` from `remote` unless it is there already:
// the commit itself, else the pull request's branch, else the ref its host
// keeps the pull request under (a pull request from a fork has no branch in
// the repository). Whether the commit is there after.
function obtain(repo, remote, review, ref) {
  if (has(repo, review.commit)) return true;
  if (!remote) return false;
  const opts = { timeout: FETCH_TIMEOUT_MS };
  for (const want of [review.commit, review.branch && `refs/heads/${review.branch}`, ref]) {
    if (!want) continue;
    tryGit(repo, ["fetch", "--no-tags", remote, want], opts);
    if (has(repo, review.commit)) return true;
  }
  return false;
}

// Where a repository is cloned when this machine has no clone of it: under
// Coffeehouse's own folder, one per repository, shared by every project.
export function clonesRoot(store) {
  return path.join(store.home, "clones");
}

// Checks the commit out, fetching it from the repository's remote if this
// machine doesn't have it. The repository is this session's own when it has
// the commit (or its remote does); else a clone of the pull request's
// repository found beside it or where the person keeps code (see
// reviewSearchRoots); else a clone Coffeehouse makes of it under its own
// folder, from the pull request's host over https, and only from a host one
// of the person's own clones already uses. Returns where the copy is, the
// commit the pull request branched from, and the list of files it changes.
//
// `roots`: where to look for clones; `cloneUrl`: the address to clone the
// repository from in place of its https one, or null not to clone (both for
// tests).
export function checkoutReview(store, review, { now = Date.now(), roots = reviewSearchRoots({ projectDir: store.projectDir }), cloneUrl } = {}) {
  const target = prRepo(review.pr);
  const own = tryGit(store.projectDir, ["rev-parse", "--show-toplevel"]);
  const ownRemotes = own ? (tryGit(own, ["remote"]) ?? "").split("\n").filter(Boolean) : [];
  const ownRemote = ownRemotes.includes("origin") ? "origin" : (ownRemotes[0] ?? null);
  // Whether this session's own repository is the pull request's: then a
  // commit it can't get hasn't been pushed, and nothing else is tried.
  const ownIsIt = Boolean(own && target && (remotesOf(own) ?? []).some((r) => remoteKey(r.url) === target.key));
  let repo = null;
  let remote = null;
  if (own && obtain(own, ownRemote, review, ownIsIt ? target.ref : null)) [repo, remote] = [own, ownRemote];
  let searched = [];
  let cloneFailed = null;
  if (!repo && own && (ownIsIt || !target)) {
    throw new Error(
      `commit ${review.commit.slice(0, 12)} isn't in this repository${ownRemote ? ` or on its remote "${ownRemote}"` : " and it has no remote"}. ` +
        "Either this session is in a different repository from the pull request, or the commit hasn't been pushed",
    );
  }
  if (!repo && target) {
    const cached = path.join(clonesRoot(store), target.key);
    const { found, hosts } = findClones(roots, target.key, own);
    for (const r of own ? (remotesOf(own) ?? []) : []) if (remoteKey(r.url)) hosts.add(remoteKey(r.url).split("/")[0]);
    searched = roots.filter((d) => fs.existsSync(d));
    const candidates = [...(remotesOf(cached) ? [{ repo: fs.realpathSync(cached), remote: "origin" }] : []), ...found];
    for (const c of candidates) {
      if (obtain(c.repo, c.remote, review, target.ref)) {
        [repo, remote] = [c.repo, c.remote];
        break;
      }
    }
    // No clone here has it: clone the repository for reviews, if its host is
    // one this person already works with.
    const from = cloneUrl === undefined ? target.url : cloneUrl;
    if (!repo && from && !remotesOf(cached) && hosts.has(target.host)) {
      fs.mkdirSync(path.dirname(cached), { recursive: true, mode: 0o700 });
      try {
        git(path.dirname(cached), ["clone", "--bare", "--filter=blob:none", "--no-tags", "--quiet", from, cached], { timeout: FETCH_TIMEOUT_MS });
        if (obtain(cached, "origin", review, target.ref)) [repo, remote] = [fs.realpathSync(cached), "origin"];
        else cloneFailed = `the clone of ${target.key} doesn't have the commit`;
      } catch (err) {
        fs.rmSync(cached, { recursive: true, force: true });
        cloneFailed = `cloning ${from} failed: ${String(err.stderr || err.message).trim().split("\n").at(-1)}`;
      }
    } else if (!repo && !remotesOf(cached)) cloneFailed = from && !hosts.has(target.host) ? `none of your clones uses ${target.host}, so Coffeehouse didn't clone from it` : null;
  }
  if (!repo) {
    const where = own ? `this session's repository (${own})` : `this session's folder (${store.projectDir}), which isn't a git repository,`;
    const settingsFile = path.join(store.home, "settings.json");
    throw new Error(
      `commit ${review.commit.slice(0, 12)} isn't in ${where} ` +
        (target
          ? `and no clone of ${target.key} that has it was found in ${searched.length ? searched.join(", ") : "the folders searched"}${cloneFailed ? `; ${cloneFailed}` : ""}. ` +
            `Clone ${target.url} into one of those folders, or add the folder of a clone you have to "reviewRepos" in ${settingsFile} (a list of folders), then ask for the checkout again; if a clone has it already, the commit may not be pushed yet`
          : `and the pull request's link doesn't say which repository it is in. Open this session in a clone of that repository and ask again`),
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
