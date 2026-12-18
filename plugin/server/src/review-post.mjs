// Putting a finished review on the pull request itself, so it is on record
// where the code is and not only in the room.
//
// GitHub is one host, not a requirement: a pull request anywhere else, or a
// machine without the GitHub CLI, gets the text back for the person to post.
// It goes up as the reviewer, through the `gh` they are signed in to
// (Coffeehouse never sees their token), and always as a comment: approving
// or requesting changes on the host is the person's own act.

import { spawn } from "node:child_process";
import { plainReview, samePr } from "./review.mjs";

const GITHUB_PR = /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull\/\d+$/;
const MAX_BODY = 60_000;

// What goes on the pull request: the reviewer's decisions, then each round of
// routine findings their agent sent, oldest first, as the room has them.
export function reviewRecord(store, pr, reviewer) {
  const mine = store.messages().filter((m) => m.from === reviewer && samePr(m.review?.pr, pr) && plainReview(m.review));
  const decisions = mine.filter((m) => m.review.kind === "decisions").at(-1) ?? null;
  const rounds = mine.filter((m) => m.review.kind === "findings" || m.review.kind === "waiting");
  if (!decisions && !rounds.length) return null;
  const parts = [];
  if (decisions) parts.push(decisions.body);
  else parts.push(`${reviewer} has not decided anything on this pull request yet. What follows is their agent's review, not an approval.`);
  if (rounds.length) parts.push("---", `What ${reviewer}'s agent found, round by round, as it was sent at the time, before ${reviewer} had seen it (routine findings were settled with the author's agent):`, ...rounds.map((m) => m.body));
  parts.push("---", "Reviewed through Coffeehouse.");
  const body = parts.join("\n\n");
  return { decided: Boolean(decisions), body: body.length > MAX_BODY ? `${body.slice(0, MAX_BODY)}\n… (cut: the full review is in the room)` : body };
}

function run(cmd, args, input, timeoutMs = 30_000) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, GH_PROMPT_DISABLED: "1", NO_COLOR: "1" } });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, stdout, stderr });
    });
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

const squash = (s) => String(s ?? "").replace(/\s+/g, " ").trim();

// The head commit, branch and base of a pull request on GitHub, from the `gh`
// the person is signed in to; { why } when it can't be had. For a review
// asked for in words (headFor in tools/review.mjs), which names no commit.
export async function headOfPr(pr, runner = run) {
  if (!GITHUB_PR.test(pr)) return { why: "it isn't a github.com pull request, and Coffeehouse can read only those with gh" };
  let out;
  try {
    out = await runner("gh", ["pr", "view", pr, "--json", "headRefOid,headRefName,baseRefName"], "");
  } catch (err) {
    if (err.code === "ENOENT") return { why: "the GitHub CLI (gh) isn't installed" };
    return { why: `the GitHub CLI (gh) couldn't be run: ${squash(err.message).slice(0, 160)}` };
  }
  if (out.code !== 0) return { why: `the GitHub CLI (gh) said: ${squash(out.stderr || out.stdout).slice(0, 200) || `exit ${out.code}`}` };
  try {
    const { headRefOid, headRefName, baseRefName } = JSON.parse(out.stdout);
    return { commit: headRefOid, branch: headRefName, base: baseRefName };
  } catch {
    return { why: "the GitHub CLI (gh) gave an answer Coffeehouse couldn't read" };
  }
}

// Posts the record as a comment review. `dryRun` (COFFEEHOUSE_REVIEW_DRY_RUN=1,
// for demos and tests) contacts nothing and says what would have been posted.
export async function postReview({ pr, body, dryRun = false }, runner = run) {
  if (!GITHUB_PR.test(pr)) return { posted: false, why: "this pull request isn't on github.com, and Coffeehouse posts only there so far" };
  const argv = ["pr", "review", pr, "--comment", "--body-file", "-"];
  if (dryRun) return { posted: false, dryRun: true, command: `gh ${argv.join(" ")}` };
  let out;
  try {
    out = await runner("gh", argv, body);
  } catch (err) {
    if (err.code === "ENOENT") return { posted: false, why: "the GitHub CLI (gh) isn't installed" };
    return { posted: false, why: `the GitHub CLI (gh) couldn't be run: ${squash(err.message).slice(0, 160)}` };
  }
  if (out.code !== 0) return { posted: false, why: `the GitHub CLI (gh) said: ${squash(out.stderr || out.stdout).slice(0, 200) || `exit ${out.code}`}` };
  return { posted: true };
}
