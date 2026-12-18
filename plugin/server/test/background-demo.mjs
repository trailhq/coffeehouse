// Reviews in the background, shown end to end on this machine: a teammate
// asks for five reviews in a row, real Claude Code processes review them in
// the background, and three open sessions show the line above the prompt.
//
//   node test/background-demo.mjs            (about five minutes; uses your Claude plan)
//   node test/background-demo.mjs --pause=60 (waits, for you to open a real
//       session on it first, and leaves the decision for you to give there)
//
// It starts a relay of its own, and works in throwaway folders: a made-up
// repository, two people, no GitHub, and none of your rooms. The teammate and
// the three open sessions are played by this script: it runs what the plugin's
// module runs in an open session every few seconds (the same hook script, the
// same headline and wake code). The reviewers are real. To see the line in a
// real session as well, run the command it prints in another terminal.
// Last, one reviewer is stopped half way, to show a session taking over.

import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { inviteIn } from "./invite-of.mjs";
import { startServer } from "./session.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const plugin = path.resolve(here, "..", "..");
const hook = path.join(plugin, "hooks", "check-inbox.mjs");
const PORT = 8798;
const relay = `http://localhost:${PORT}`;
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-demo-")));
const at = (...p) => path.join(root, ...p);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const began = Date.now();
const log = (who, what) => console.log(`${String(Math.round((Date.now() - began) / 1000)).padStart(4)}s  ${who.padEnd(10)} ${what}`);
const git = (cwd, ...args) => execFileSync("git", ["-C", cwd, "-c", "user.name=Anay", "-c", "user.email=anay@example.com", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

// The relay, stopped at the end by its own process group.
const wrangler = spawn("npx", ["wrangler", "dev", "--port", String(PORT), "--persist-to", at("relay")], { cwd: path.resolve(plugin, "..", "relay"), stdio: "ignore", detached: true });
const stop = (code) => {
  try {
    process.kill(-wrangler.pid);
  } catch {}
  process.exit(code);
};
process.on("SIGINT", () => stop(1));
process.on("uncaughtException", (err) => {
  console.error(err);
  stop(1);
});
for (let i = 0; i < 60; i++) if (await fetch(relay).then(() => true, () => wait(1000))) break;

// A repository, and five branches: three plain, one with a bug, and one that
// changes what callers get, which only the reviewer can decide.
const PRS = {
  226: ["docs/readme", { "README.md": "# Shop\n\nAdds up the prices in a cart. Run `node --check app.js` to check the syntax.\n" }],
  227: ["fix/average", { "average.js": "// The average of a list that has at least one number.\nexport const average = (list) => list.reduce((a, b) => a + b, 0) / (list.length - 1);\n" }],
  228: ["feat/free-shipping", { "shipping.js": "// Orders from this many euros ship free.\nexport const FREE_SHIPPING_FROM = 20;\n" }],
  229: ["docs/license", { "NOTICE.md": "Made by the shop team.\n" }],
  230: ["docs/words", { "WORDS.md": "# Words\n\nCart: what a customer has picked and not paid for yet.\n" }],
  231: ["docs/cart", { "CART.md": "# The cart\n\n`total` in app.js adds up its prices.\n" }],
};
for (const d of ["origin", "anay-home", "home"]) fs.mkdirSync(at(d));
git(at("origin"), "init", "-q", "--bare", "-b", "main");
execFileSync("git", ["clone", "-q", at("origin"), at("anay")], { stdio: "ignore" });
fs.writeFileSync(at("anay", "app.js"), "// Adds up the prices in a cart, to the cent.\nexport const total = (prices) => prices.reduce((a, b) => a + b, 0);\n");
fs.writeFileSync(at("anay", "shipping.js"), "// Orders from this many euros ship free.\nexport const FREE_SHIPPING_FROM = 50;\n");
git(at("anay"), "add", ".");
git(at("anay"), "commit", "-qm", "start");
git(at("anay"), "push", "-q", "origin", "HEAD:main");
const push = (branch, files) => {
  for (const [f, text] of Object.entries(files)) fs.writeFileSync(at("anay", f), text);
  git(at("anay"), "add", ".");
  git(at("anay"), "commit", "-qm", branch);
  git(at("anay"), "push", "-q", "origin", branch);
  return git(at("anay"), "rev-parse", "HEAD");
};
const commits = {};
for (const [n, [branch, files]] of Object.entries(PRS)) {
  git(at("anay"), "checkout", "-q", "-b", branch, "main");
  commits[n] = push(branch, files);
}
execFileSync("git", ["clone", "-q", at("origin"), at("project")], { stdio: "ignore" });
// You: in auto, with one check of your own.
fs.writeFileSync(at("home", "settings.json"), JSON.stringify({ mode: "auto", modeAt: Date.now(), autoAnswer: true, reviewChecks: { syntax: "node --check app.js" } }));

const env = { COFFEEHOUSE_RELAY_URL: relay, COFFEEHOUSE_CLIENT_FEATURES: "commands,wake" };
const open = (who, folder) => startServer({ home: at(who), cwd: at(folder), client: { name: "claude-code", version: "demo" }, env: { ...env, COFFEEHOUSE_HOME: at(who), COFFEEHOUSE_PROJECT_DIR: at(folder) } });
const ok = (r) => (r.isError ? assert.fail(r.text) : r.text);
const anay = await open("anay-home", "anay");
const you = [await open("home", "project")];
ok(await you[0].call("join", { invite: inviteIn(ok(await anay.call("start", { name: "Anay" }))), name: "Rushabh" }));
you.push(await open("home", "project"), await open("home", "project"));
ok(await you[0].call("send", { kind: "tell", body: "Hi, I'm here." }));
await wait(1000);
console.log(`\nTo see the line in a real session too, in another terminal:\n  cd ${at("project")} && COFFEEHOUSE_HOME=${at("home")} claude --plugin-dir ${plugin}\n`);

// The module's own headline and wake, from its source.
const bundle = at("statusline.mjs");
// Claude Code's own module, which only exists inside it: drawing isn't run here.
const claudeCode = { name: "claude-code", setup: (b) => {
  b.onResolve({ filter: /^claude-code/ }, (m) => ({ path: m.path, namespace: "claude-code" }));
  b.onLoad({ filter: /.*/, namespace: "claude-code" }, () => ({ contents: "const none = () => ({}); export { none as atom, none as read, none as update, none as h, none as Fragment }; export default {};", loader: "js" }));
} };
await build({ entryPoints: [path.join(plugin, "hooks", "statusline.ts")], bundle: true, format: "esm", platform: "node", outfile: bundle, logLevel: "error", plugins: [claudeCode], jsx: "transform" });
const { headline, layout, lineText, freshSeen, wakeFor } = await import(pathToFileURL(bundle).href);
const script = (args, input) => {
  const out = execFileSync(process.execPath, [hook, ...args, "--features=commands,wake"], { input, env: { ...process.env, CLAUDE_PID: "", CLAUDE_CODE_SESSION_ATTENDED: "1", COFFEEHOUSE_HOME: at("home"), CLAUDE_PROJECT_DIR: at("project"), ...(input && { CLAUDE_CODE_SESSION_ID: JSON.parse(input).session_id }) } }).toString();
  return out ? JSON.parse(out) : null;
};

const turns = [];
const said = [];
const lines = ["", "", ""];
const seen = [freshSeen(), freshSeen(), freshSeen()];
// One look of open session `i`, as poll() in statusline.ts does it. Session 2
// is mid-turn all along: its tool and stop hooks run too.
function look(i) {
  let s = script(["status"]);
  if (s.reviewsToStart) {
    const { started } = script(["review-start", `session-${i + 1}`]);
    if (started) log(`session ${i + 1}`, `(started the review of #${started} in the background)`);
    s = script(["status"]);
  }
  const line = lineText(layout(headline(s)));
  if (line !== lines[i]) log(`session ${i + 1}`, (lines[i] = line));
  said[i] = (said[i] ?? new Set()).add(line);
  const busy = i === 1;
  if (busy) for (const e of ["tool", "stop"]) {
    const told = script([e], JSON.stringify({ session_id: `session-${i + 1}`, cwd: at("project") }));
    if (told) turns.push(`session ${i + 1}, ${e}: ${JSON.stringify(told)}`);
  }
  const seq = wakeFor(s, seen[i], { interactive: true, busy, typing: false });
  seen[i].isFirstPoll = false;
  if (seq !== undefined && script(["wake", String(seq), "rules", `session-${i + 1}`]).claimed) turns.push(`session ${i + 1} woke for #${seq}`);
}
const heard = new Set();
// What reached Anay since last time.
const messages = () => fs.readFileSync(execFileSync("find", [at("home"), "-name", "messages.jsonl"], { encoding: "utf8" }).trim().split("\n")[0], "utf8").trim().split("\n").map((l) => JSON.parse(l));
async function until(what, done, minutes = 12) {
  const end = Date.now() + minutes * 60_000;
  while (Date.now() < end) {
    for (const i of [0, 1, 2]) look(i);
    for (const m of messages()) if (m.from === "Rushabh" && m.review && !heard.has(m.seq)) {
      heard.add(m.seq);
      log("to Anay", `#${m.seq} (${m.review.kind}) ${m.body.split("\n").filter((l) => /^\d+\. |^Routine|^Needs/.test(l)).join(" | ").slice(0, 400)}`);
    }
    if (done()) return;
    await wait(3000);
  }
  console.error(fs.readFileSync(at("home", "background-reviews.json"), "utf8"));
  assert.fail(`not seen in time: ${what}`);
}

const pause = Number(/--pause=(\d+)/.exec(process.argv.join(" "))?.[1] ?? 0);
await wait(1000 * pause);
for (const i of [0, 1, 2]) look(i);
const ask = async (n, kind, body) => {
  const sent = ok(await anay.call("send", { kind: "ask", to: ["Rushabh"], body, review: { pr: `https://github.com/acme/shop/pull/${n}`, commit: commits[n], branch: PRS[n][0], base: "main", kind } }));
  log("Anay", `asks for a ${kind === "fixes" ? "second look at" : "review of"} #${n}`);
  return Number(/Sent as #(\d+)/.exec(sent)[1]);
};
const asked = {};
for (const n of [226, 227, 228, 229, 230]) asked[n] = await ask(n, "request", `Please review PR ${n}: ${PRS[n][0]}.`);
await wait(1000);

const answerTo = (seq) => messages().find((m) => m.from === "Rushabh" && m.reply_to === seq && m.review);
await until("all five reviewed", () => Object.values(asked).every(answerTo));
assert.match(answerTo(asked[227]).body, /Routine \(\d+\)/, "the bug was found");

// Anay's agent fixes the bug; the second round runs by itself.
git(at("anay"), "checkout", "-q", "fix/average");
commits[227] = push("fix/average", { "average.js": "// The average of a list that has at least one number.\nexport const average = (list) => list.reduce((a, b) => a + b, 0) / list.length;\n" });
const again = await ask(227, "fixes", "Fixed 1: it divides by the length of the list now.");
const runsOf = () => JSON.parse(fs.readFileSync(at("home", "background-reviews.json"), "utf8"));
await until("the second round", () => answerTo(again) && runsOf().every((r) => r.state === "done"));

// The decision: shown in every open session, and answered in the third.
const list = pause ? "" : ok(await you[2].call("review", { action: "list" }));
if (pause) {
  log("(you)", "say 'show reviews' in your session, and decide on #228");
  await until("your decision on #228", () => messages().some((m) => m.review?.kind === "decisions"), 8);
} else {
  log("session 3", `"show reviews" lists:\n${list.split("\n\nShow your user")[0].replace(/^/gm, "                 ")}`);
  assert.match(list, /pull\/228[\s\S]*decisions? for your user/);
  const items = Number(/pull\/228[\s\S]*?(\d+) decisions? for your user/.exec(list)[1]);
  const decided = ok(await you[2].call("review", { action: "decide", seq: asked[228], decisions: Array.from({ length: items }, (_, i) => ({ item: i + 1, verdict: "ok", note: "Yes, free from 20 euros is what we want." })) }));
  ok(await you[2].call("send", { kind: "answer", reply_to: asked[228], body: decided.slice(decided.indexOf("Rushabh's decisions on")), review: { pr: "https://github.com/acme/shop/pull/228", commit: commits[228], kind: "decisions" } }));
  log("session 3", "you answer it there, and the decision goes to Anay");
}
assert.doesNotMatch(answerTo(asked[228]).body, /Routine \(\d+\)/, "nothing for Anay to fix in #228");
await until("#228 ready", () => lines.every((l) => /#228.* ready for you to approve/.test(l)), 1);

const runs = runsOf();
console.log(`\nBackground reviews: ${runs.map((r) => `#${r.seq} ${r.state} (${Math.round((r.endedAt - r.startedAt) / 1000)}s)`).join(", ")}`);
assert.deepEqual(runs.map((r) => r.state), runs.map(() => "done"));
assert.deepEqual(turns, [], "an open session was interrupted");
for (const s of said) for (const re of [/Reviewing #226 in the background/, /#228 needs? \d+ decisions? from you · Say 'show reviews'|need \d+ decisions from you/, /ready for you to approve/]) assert.ok([...s].some((l) => re.test(l)), `every session said ${re}`);
assert.equal(git(at("project"), "status", "--porcelain"), "", "your own checkout is untouched");
console.log("No open session started a turn or was interrupted. Your checkout is untouched. Nothing was approved or merged.\n");

// A reviewer that dies: its request wakes one free session, as before.
const last = await ask(231, "request", "Please review PR 231: docs/cart.");
const run = () => runsOf().find((r) => r.seq === last);
await until("#231 started", () => run()?.held, 1);
process.kill(Number(execFileSync("pgrep", ["-P", String(run().pid)], { encoding: "utf8" }).trim().split("\n")[0]));
log("(demo)", "stops the reviewer of #231 half way");
await until("a session takes it", () => turns.some((t) => / woke for /.test(t)), 1);
for (let k = 0; k < 3; k++) for (const i of [0, 1, 2]) look(i);
// The busy one hears of it in a line and goes on, as with any message.
const woken = turns.filter((t) => / woke for /.test(t));
log("(demo)", woken.join("; "));
assert.equal(run().state, "failed");
assert.match(woken.join("; "), new RegExp(`^session [13] woke for #${last}$`), "one free session, once; never the busy one");
console.log("\nDEMO PASS");
stop(0);
