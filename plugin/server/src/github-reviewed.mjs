// Whether this person already reviewed a pull request on GitHub itself, for
// a plain message asking them to look again at it (lookAgainReview in
// review.mjs). Found on 2026-12-14: Rushabh's review of #162 was left on
// GitHub by another session (gh pr review), not sent through the room, so
// "PR #162 is smaller now… Could you take another look?" (#764) wasn't read
// as a review. The room's own history is the fast path; this asks the `gh`
// the person is signed in to, once per pull request, and only for a message
// that could be a look-again: from someone else, addressed to them by name,
// asking in words for a look, naming a GitHub pull request.

import { execFile } from "node:child_process";
import { GITHUB_REVIEWED_FILE, LOOK_AGAIN, githubPrsNamed, plainReview, reviewedPrs } from "./review.mjs";

const TIMEOUT_MS = 8000;
const squash = (s) => String(s ?? "").replace(/\s+/g, " ").trim();

function gh(args, cwd) {
  return new Promise((resolve, reject) => {
    execFile("gh", args, { cwd, timeout: TIMEOUT_MS, encoding: "utf8", maxBuffer: 4 * 1024 * 1024, env: { ...process.env, GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1" } }, (err, stdout, stderr) =>
      err ? reject(Object.assign(err, { stderr })) : resolve(stdout),
    );
  });
}

function git(args, cwd) {
  return new Promise((resolve) => execFile("git", args, { cwd, timeout: 3000, encoding: "utf8" }, (err, stdout) => resolve(err ? "" : stdout.trim())));
}

// What was asked of gh already, by this process: a login, and each pull
// request's answer, so a history replay or a busy room asks once.
export function hostReviewCache() {
  return { login: undefined, asked: new Map() };
}

// Notes, in the folder's GITHUB_REVIEWED_FILE, each pull request message `m`
// names that this person reviewed on GitHub. Never throws; a check that fails
// (no gh, not signed in, offline) leaves the message plain.
export async function noteHostReview(store, m, { cache = hostReviewCache(), run = gh, repoOf = folderRepo, now = Date.now(), log = () => {} } = {}) {
  try {
    const me = store.room()?.name;
    if (!me || !m || plainReview(m.review) || m.from === me || !["ask", "tell"].includes(m.kind)) return;
    if (!Array.isArray(m.to) || !m.to.includes(me) || !LOOK_AGAIN.test(String(m.body ?? ""))) return;
    // History replayed on joining isn't checked: what is old isn't waiting.
    if (now - (m.ts ?? 0) > 3 * 24 * 60 * 60 * 1000) return;
    const known = reviewedPrs(store, me);
    const prs = githubPrsNamed(m.body, await repoOf(store.projectDir)).filter((pr) => !known.has(pr));
    if (!prs.length) return;
    if (cache.login === undefined) cache.login = squash(await run(["api", "user", "--jq", ".login"], store.projectDir).catch(() => "")) || null;
    if (!cache.login) return;
    for (const pr of prs) {
      if (!cache.asked.has(pr)) {
        const [, repo, n] = pr.match(/^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)$/);
        const by = await run(["api", "--paginate", `repos/${repo}/pulls/${n}/reviews`, "--jq", ".[].user.login"], store.projectDir).catch((err) => {
          log(`coffeehouse: couldn't ask GitHub about reviews on ${pr}: ${squash(err.stderr || err.message).slice(0, 160)}`);
          return "";
        });
        cache.asked.set(pr, by.split("\n").some((l) => l.trim().toLowerCase() === cache.login.toLowerCase()));
      }
      if (!cache.asked.get(pr)) continue;
      store.withLock("reviews.lock", () => store.writeJson(GITHUB_REVIEWED_FILE, { ...store.readJson(GITHUB_REVIEWED_FILE, {}), [pr]: { login: cache.login, at: now } }));
    }
  } catch (err) {
    log(`coffeehouse: couldn't check GitHub for an earlier review: ${err.message}`);
  }
}

// The folder's GitHub repository (owner/name), from its origin remote.
async function folderRepo(dir) {
  const url = await git(["remote", "get-url", "origin"], dir);
  const m = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(url);
  return m ? `${m[1]}/${m[2]}` : null;
}
