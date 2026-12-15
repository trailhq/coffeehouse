// A review asked for in words (see "A review asked for in words" in
// review.mjs), decided once, as the message arrives: which pull request it
// asks this person to look at, and whether it is a first request or a fixes
// round. Fixes when they already reviewed it: in the room (the fast path),
// or on GitHub, by asking the `gh` they are signed in to whether they have a
// review on it (found on 2026-12-14: Rushabh's review of #162 was left on
// GitHub by another session, with gh pr review). gh is asked only for that,
// once per pull request per process; the head commit is asked for later, by
// the review tool. A gh that fails leaves it a first request.

import { execFile } from "node:child_process";
import { askedPr, reviewedPrs } from "./review.mjs";

const TIMEOUT_MS = 8000;
// What is older than this isn't waiting (REVIEW_OPEN_MS): history replayed on
// joining isn't read for asks.
const OLD_MS = 3 * 24 * 60 * 60 * 1000;
const squash = (s) => String(s ?? "").replace(/\s+/g, " ").trim();

function gh(args, cwd) {
  return new Promise((resolve, reject) => {
    execFile("gh", args, { cwd, timeout: TIMEOUT_MS, encoding: "utf8", maxBuffer: 4 * 1024 * 1024, env: { ...process.env, GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1" } }, (err, stdout, stderr) =>
      err ? reject(Object.assign(err, { stderr })) : resolve(stdout),
    );
  });
}

// What gh said already, in this process: the login, and each pull request's
// answer, so a busy room asks once.
export function askedReviewCache() {
  return { login: undefined, reviewed: new Map() };
}

// { pr, kind } when message `m` asks this person to look at a pull request,
// else null. Never throws.
export async function askedReviewFor(store, m, { cache = askedReviewCache(), run = gh, repoOf = folderRepo, now = Date.now(), log = () => {} } = {}) {
  try {
    const me = store.room()?.name;
    if (!me || now - (m?.ts ?? now) > OLD_MS) return null;
    // "PR #162" is read in the folder's own repository, asked of git only
    // when the message could be one at all.
    // A reply with no names is addressed to me when it answers one of mine.
    const repliesToMe = Number.isInteger(m.reply_to) && store.messages().some((x) => x.seq === m.reply_to && x.from === me);
    if (!askedPr(m, me, "o/r", { repliesToMe }) && !askedPr(m, me, null, { repliesToMe })) return null;
    const pr = askedPr(m, me, await repoOf(store.projectDir), { repliesToMe });
    if (!pr) return null;
    if (reviewedPrs(store, me).has(pr)) return { pr, kind: "fixes" };
    return { pr, kind: (await reviewedOnGithub(store, pr, { cache, run, log })) ? "fixes" : "request" };
  } catch (err) {
    log(`coffeehouse: couldn't read a message as a review request: ${err.message}`);
    return null;
  }
}

async function reviewedOnGithub(store, pr, { cache, run, log }) {
  if (cache.reviewed.has(pr)) return cache.reviewed.get(pr);
  if (cache.login === undefined) cache.login = squash(await run(["api", "user", "--jq", ".login"], store.projectDir).catch(() => "")) || null;
  if (!cache.login) return false;
  const [, repo, n] = pr.match(/^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)$/);
  let by;
  try {
    by = await run(["api", "--paginate", `repos/${repo}/pulls/${n}/reviews`, "--jq", ".[].user.login"], store.projectDir);
  } catch (err) {
    log(`coffeehouse: couldn't ask GitHub about reviews on ${pr}: ${squash(err.stderr || err.message).slice(0, 160)}`);
    return false;
  }
  const mine = by.split("\n").some((l) => l.trim().toLowerCase() === cache.login.toLowerCase());
  cache.reviewed.set(pr, mine);
  return mine;
}

function git(args, cwd) {
  return new Promise((resolve) => execFile("git", args, { cwd, timeout: 3000, encoding: "utf8" }, (err, stdout) => resolve(err ? "" : stdout.trim())));
}

// The folder's GitHub repository (owner/name), from its origin remote.
async function folderRepo(dir) {
  const url = await git(["remote", "get-url", "origin"], dir);
  const m = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(url);
  return m ? `${m[1]}/${m[2]}` : null;
}
