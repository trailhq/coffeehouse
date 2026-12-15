// End-to-end check of a review against a running relay (npm run dev in
// relay/): an author and a reviewer, each with the bundled server in a clone
// of the same repository, go through request, findings, fixes, a second
// round, the reviewer's decisions, and a dry-run post. Nothing leaves this
// machine: the repository's remote is a folder, and posting only prints.
//
// Usage: node test/review-e2e.mjs [relayUrl]

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { inviteIn } from "./invite-of.mjs";

// Made-up people, new on every run: kept out of the relay's usage counts.
process.env.COFFEEHOUSE_NO_COUNT = "1";

const relay = process.argv[2] || "http://localhost:8787";
const here = path.dirname(fileURLToPath(import.meta.url));
const serverJs = path.join(here, "../dist/server.mjs");
const hookJs = path.join(here, "../../hooks/check-inbox.mjs");
delete process.env.CLAUDE_PLUGIN_DATA;
const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
const git = (cwd, ...args) => execFileSync("git", ["-C", cwd, "-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8" }).trim();
const plain = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE_|COFFEEHOUSE_|UNPAIR_)/.test(k)));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// The repository: main, and a pull request's branch one commit ahead.
const origin = tmp("review-e2e-origin-");
git(origin, "init", "-q", "--bare", "-b", "main");
const authorDir = tmp("review-e2e-author-");
execFileSync("git", ["clone", "-q", origin, authorDir], { stdio: "ignore" });
fs.writeFileSync(path.join(authorDir, "app.js"), "export const greet = () => 'hi';\n");
git(authorDir, "add", ".");
git(authorDir, "commit", "-q", "-m", "start");
git(authorDir, "push", "-q", "origin", "HEAD:main");
git(authorDir, "checkout", "-q", "-b", "fix/greeting");
fs.writeFileSync(path.join(authorDir, "app.js"), "export const greet = (name) => `hi ${name}`;\n");
git(authorDir, "commit", "-q", "-am", "greet by name");
git(authorDir, "push", "-q", "origin", "fix/greeting");
const first = git(authorDir, "rev-parse", "HEAD");
const reviewerDir = tmp("review-e2e-reviewer-");
execFileSync("git", ["clone", "-q", origin, reviewerDir], { stdio: "ignore" });

const homes = { author: tmp("review-e2e-home-a-"), reviewer: tmp("review-e2e-home-r-") };
fs.writeFileSync(path.join(homes.reviewer, "settings.json"), JSON.stringify({ reviewChecks: { syntax: "node --check app.js" } }));

async function session(projectDir, home, env = {}) {
  const client = new Client({ name: "claude-code", version: "2.1.337" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [serverJs],
      cwd: projectDir,
      env: { ...plain, COFFEEHOUSE_NO_COUNT: "1", COFFEEHOUSE_HOME: home, COFFEEHOUSE_PROJECT_DIR: projectDir, COFFEEHOUSE_RELAY_URL: relay, COFFEEHOUSE_CLIENT_FEATURES: "commands,wake", ...env },
      stderr: "ignore",
    }),
  );
  return {
    client,
    call: async (name, args = {}) => {
      const res = await client.callTool({ name, arguments: args });
      const out = res.content.map((c) => c.text).join("\n");
      if (res.isError) throw new Error(`${name} failed: ${out}`);
      return out;
    },
  };
}
const status = (dir, home) => JSON.parse(execFileSync(process.execPath, [hookJs, "status", "--features=commands,wake"], { env: { ...plain, COFFEEHOUSE_NO_COUNT: "1", COFFEEHOUSE_HOME: home, CLAUDE_PROJECT_DIR: dir } }).toString());
const seqOf = (sent) => Number(sent.match(/Sent as #(\d+)/)[1]);

const author = await session(authorDir, homes.author);
const reviewer = await session(reviewerDir, homes.reviewer, { COFFEEHOUSE_REVIEW_DRY_RUN: "1" });
const invite = inviteIn(await author.call("start", { name: "Rushabh" }));
await reviewer.call("join", { invite, name: "Saxena" });
await wait(500);

// 1. Asking.
const pr = "https://github.com/acme/app/pull/12";
const review = { pr, commit: first, branch: "fix/greeting", base: "main" };
const request = seqOf(await author.call("send", { kind: "ask", to: ["Saxena"], body: "Please review PR 12: greet by name.", review: { ...review, kind: "request" } }));
await wait(500);
assert.equal(status(reviewerDir, homes.reviewer).reviewAsks, 1, "a wake for this is a review wake");
assert.equal(status(authorDir, homes.author).reviewAsks, 0);
const inbox = await reviewer.call("inbox");
assert.match(inbox, new RegExp(`ASK from Rushabh's Claude to Saxena[^\\n]*\\n\\[review request: ${pr} at commit ${first}, branch fix/greeting into main\\]\\nPlease review PR 12`));
console.log("ask ok: the request reached the reviewer marked as a review");

// 2. Reviewing, in a copy of its own.
// A checkout that fails tells the author nothing; one that works tells them
// once, by the reviewer's 👀, with nothing to read and nothing to wake for.
const startsTold = () => status(authorDir, homes.author).reviewsStarted.map((r) => [r.who, r.pr]);
const bad = seqOf(await author.call("send", { kind: "ask", to: ["Saxena"], body: "Please review PR 13.", review: { pr: "https://github.com/acme/app/pull/13", commit: "b".repeat(40), kind: "request" } }));
await wait(500);
await assert.rejects(reviewer.call("review", { action: "checkout", seq: bad }));
await wait(500);
assert.deepEqual(startsTold(), []);
// The reviewer's person declines that one, so it doesn't wait on them below.
await reviewer.call("react", { seq: bad, what: "done" });
const out = await reviewer.call("review", { action: "checkout", seq: request });
assert.match(out, new RegExp(`Coffeehouse put your user's 👀 on #${request}, so Rushabh knows this review has started\\.`));
await wait(500);
const told = status(authorDir, homes.author);
assert.deepEqual(startsTold(), [["Saxena", "PR #12"]]);
assert.deepEqual([told.unreadForMe, told.latestForMe], [0, null], "nothing wakes or interrupts the author");
assert.ok(told.awaiting >= 1, "the request is still open");
assert.deepEqual(told.moves.waiting.find((m) => m.pr.number === 12).acted, [{ kind: "seen", by: "Saxena", ago: "" }], "the pane's Waiting on shows it");
assert.doesNotMatch(await reviewer.call("review", { action: "checkout", seq: request }), /👀/, "once per request");
await wait(300);
assert.equal(status(authorDir, homes.author).reviewsStarted[0].seq, told.reviewsStarted[0].seq);
assert.match(await author.call("inbox"), /"Saxena"'s agent has started reviewing PR #12 \(your user's request #\d+\)/);
assert.doesNotMatch(await author.call("inbox"), /started reviewing/, "and the agent is told once");
console.log("started ok: the author saw the reviewer's 👀, once, with nothing to wake for");
const copy = out.match(/in (\/.*\/reviews\/[0-9a-f]{16})/)[1];
assert.ok(copy.startsWith(homes.reviewer), "the copy is under Coffeehouse's folder");
assert.equal(git(reviewerDir, "rev-parse", "--abbrev-ref", "HEAD"), "main", "the reviewer's checkout is untouched");
assert.equal(git(reviewerDir, "status", "--porcelain"), "");
assert.match(out, /Checks your user set up to run in this copy \(action check, with name\): syntax\./);
assert.match(await reviewer.call("review", { action: "diff", seq: request }), /\+export const greet = \(name\)/);
assert.match(await reviewer.call("review", { action: "check", seq: request, name: "syntax" }), /Check "syntax" passed/);
const routine = [{ file: "app.js", line: 1, what: "greet() says 'hi undefined' with no name.", fix: "Default the name." }];
const human = [{ file: "app.js", line: 1, why: "behaviour", what: "Callers now have to pass a name.", recommendation: "Keep the old greeting when there is no name." }];
const report1 = await reviewer.call("review", { action: "report", seq: request, routine, human });
assert.match(report1, /kind: "findings"/);
const findings = report1.slice(report1.indexOf("Review of "));
const findingsSeq = seqOf(await reviewer.call("send", { kind: "answer", reply_to: request, body: findings, review: { ...review, kind: "findings" } }));
console.log("review ok: checked out apart from the reviewer's work, read, checked and reported");

// 3. The routine loop: the author's side reads the findings, fixes, pushes.
await wait(500);
const back = await author.call("inbox");
assert.match(back, /\[review findings: [^\]]*\]\nReview of [^\n]* round 1, by Saxena's agent\. Not yet seen by Saxena\./);
assert.match(back, /Routine \(1\), for the author's agent to fix:\n1\. app\.js:1: greet\(\) says 'hi undefined' with no name\. Suggested fix: Default the name\./);
assert.match(back, /Needs Saxena \(1\), not yet seen by Saxena\. Nothing here is approved:/);
fs.writeFileSync(path.join(authorDir, "app.js"), "export const greet = (name = 'there') => `hi ${name}`;\n");
git(authorDir, "commit", "-q", "-am", "default the name");
git(authorDir, "push", "-q", "origin", "fix/greeting");
const second = git(authorDir, "rev-parse", "HEAD");
const fixes = seqOf(await author.call("send", { kind: "ask", to: ["Saxena"], body: "Fixed: 1. the name defaults to 'there'.", review: { ...review, commit: second, kind: "fixes" } }));
await wait(500);
assert.equal(status(reviewerDir, homes.reviewer).reviewAsks, 1);
await reviewer.call("inbox");
const again = await reviewer.call("review", { action: "checkout", seq: fixes });
assert.match(again, new RegExp(`at commit ${second}`));
assert.match(again, new RegExp(`your user's 👀 on #${fixes}`), "a round of fixes is a request of its own");
await wait(500);
assert.deepEqual(startsTold(), [["Saxena", "PR #12"]]);
assert.match(again, new RegExp(`You reviewed this pull request before, at commit ${first.slice(0, 12)} \\(#${findingsSeq}\\)`));
assert.match(await reviewer.call("review", { action: "diff", seq: fixes, since: first }), /\+export const greet = \(name = 'there'\)/);
const report2 = await reviewer.call("review", { action: "report", seq: fixes, human });
assert.match(report2, /kind: "waiting"/);
assert.match(report2, /round 2[\s\S]*Routine: all settled\./);
await reviewer.call("send", { kind: "answer", reply_to: fixes, body: report2.slice(report2.indexOf("Review of ")), review: { ...review, commit: second, kind: "waiting" } });
console.log("loop ok: fixes were checked against the last round, and nothing routine is left");

// 4. The reviewer's own list waits for them, and nothing in it is approved.
await wait(500);
assert.match(await author.call("inbox"), /\[review waiting: [^\]]*\][\s\S]*Needs Saxena \(1\), not yet seen by Saxena\. Nothing here is approved:/);
assert.deepEqual(status(reviewerDir, homes.reviewer).decisions, [{ who: "Rushabh", count: 1, seen: false }]);
const grouped = await reviewer.call("inbox", { grouped: true });
assert.match(grouped, /== Reviews waiting on your decision \(1\) ==[\s\S]*1\. app\.js:1 \[behaviour change\]: Callers now have to pass a name\.\n   Recommended: Keep the old greeting/);
assert.equal(status(reviewerDir, homes.reviewer).decisions[0].seen, true);
const decided = await reviewer.call("review", { action: "decide", seq: fixes, decisions: [{ item: 1, verdict: "ok", note: "Every caller passes one already." }] });
const decisions = decided.slice(decided.indexOf("Saxena's decisions on"));
await reviewer.call("send", { kind: "answer", reply_to: fixes, body: decisions, review: { ...review, commit: second, kind: "decisions" } });
assert.deepEqual(status(reviewerDir, homes.reviewer).decisions, [], "decided and sent: the list is done");
assert.ok(!fs.existsSync(copy.replace(/[0-9a-f]{16}$/, second.slice(0, 16))), "and so is the copy");
await wait(500);
assert.match(await author.call("inbox"), /\[review decisions: [^\]]*\]\nSaxena's decisions on [^\n]*\. Saxena has seen this review\.[\s\S]*Decision: fine as it is\. Every caller passes one already\.[\s\S]*Merging is still yours to do\./);
console.log("decisions ok: the list waited, the reviewer decided, and the author was told");

// 5. On the pull request: shown first, and here only printed.
assert.match(await reviewer.call("review", { action: "post", seq: fixes }), /^Nothing has been posted\./);
const dry = await reviewer.call("review", { action: "post", seq: fixes, confirm: true });
assert.match(dry, /^Dry run \(COFFEEHOUSE_REVIEW_DRY_RUN=1\): nothing was posted and GitHub was not contacted\./);
assert.match(dry, /Saxena's decisions on[\s\S]*round by round[\s\S]*round 1[\s\S]*round 2/);
console.log("post ok (dry run): what would go on the pull request:\n");
console.log(dry.slice(dry.indexOf("with this text:") + 17).replace(/^/gm, "    "));

await author.client.close();
await reviewer.client.close();
console.log("\nREVIEW E2E PASS");
process.exit(0);
