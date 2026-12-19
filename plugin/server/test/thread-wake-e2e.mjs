// A reply goes back to the session that sent what it answers, through a real
// relay (see src/thread.mjs).
//
// One person, Alex, has Claude Code sessions in one project folder: each is a
// process (stood in for here by a sleeping one) whose hooks record which
// session it runs, and whose Coffeehouse server sends for it. A teammate,
// Priya, has her own Coffeehouse folder. The checks:
// - a send records its session on Alex's computer, and nothing of it reaches
//   the relay or Priya;
// - Priya's reply belongs to the session that asked: only it may claim the
//   wake, the status names it for the other sessions' modules, the other
//   sessions' hooks don't put it to their agents, and their inbox leaves it
//   unread, while its own shows it;
// - once that session's process is gone, the next reply goes by the old rule:
//   another session claims it and reads it;
// - a review thread does the same: the line a reviewer's Coffeehouse sends
//   once their review is posted on GitHub (review-announce.mjs, an answer to
//   the request) goes back to the session that asked for the review.
//
// The checks run one after another and all run, so a build without the
// routing (main before PR #241) shows which ones fail. Exits 1 if any did.
//
// Usage: node test/thread-wake-e2e.mjs [relayUrl]

import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { inviteIn } from "./invite-of.mjs";
import { RelayConnection } from "../src/relay-client.mjs";
import { Store } from "../src/store.mjs";

// Made-up people, new on every run: kept out of the relay's usage counts.
process.env.COFFEEHOUSE_NO_COUNT = "1";
delete process.env.CLAUDE_PLUGIN_DATA;
// Run from a review session, the servers would inherit its variable and do nothing.
delete process.env.COFFEEHOUSE_REVIEW_SESSION;

const relay = process.argv[2] || "http://localhost:8787";
const here = path.dirname(fileURLToPath(import.meta.url));
const serverJs = path.join(here, "../dist/server.mjs");
const hookJs = path.join(here, "../../hooks/check-inbox.mjs");
const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Alex's Coffeehouse folder and project, and Priya's.
const alexHome = tmp("coffeehouse-thread-alex-");
const alexDir = tmp("coffeehouse-thread-proj-");
const priyaHome = tmp("coffeehouse-thread-priya-");
const priyaDir = tmp("coffeehouse-thread-priya-proj-");
// Session ids as Claude Code gives them, distinctive enough to search for.
const run = Math.random().toString(36).slice(2, 8);
const SID = { A: `e2e-${run}-session-a`, B: `e2e-${run}-session-b`, C: `e2e-${run}-session-c` };

// The room's invite, from session A's start.
let invite;
const results = [];
async function check(what, fn) {
  try {
    await fn();
    results.push({ what, ok: true });
    console.log(`ok   ${what}`);
  } catch (err) {
    results.push({ what, ok: false });
    console.log(`FAIL ${what}\n     ${String(err.message).split("\n")[0]}`);
  }
}
function expect(cond, why) {
  if (!cond) throw new Error(why);
}
async function until(what, test, ms = 15_000) {
  const start = Date.now();
  for (;;) {
    if (await test()) return;
    if (Date.now() - start > ms) throw new Error(`timed out waiting for ${what}`);
    await wait(200);
  }
}

// A Claude Code process: alive until killed. Its pid is what the hooks get
// as CLAUDE_PID, and what the server is told as COFFEEHOUSE_HOST_PID (as the
// supervisor tells it).
const processes = [];
function claudeProcess() {
  const p = spawn(process.execPath, ["-e", "setInterval(() => {}, 1 << 30)"], { stdio: "ignore" });
  processes.push(p);
  return p;
}

// One of Alex's sessions: its process, its hooks, and its server.
async function session(name, { start = false } = {}) {
  const proc = claudeProcess();
  const env = { ...process.env, COFFEEHOUSE_HOME: alexHome, COFFEEHOUSE_RELAY_URL: relay, CLAUDE_PROJECT_DIR: alexDir, CLAUDE_PID: String(proc.pid) };
  const hook = (event, input = {}, args = []) => {
    const out = execFileSync(process.execPath, [hookJs, event, ...args, "--features=commands,wake"], {
      cwd: alexDir,
      input: JSON.stringify({ cwd: alexDir, session_id: SID[name], ...input }),
      env,
      stdio: ["pipe", "pipe", "ignore"],
    }).toString();
    return out ? JSON.parse(out) : null;
  };
  // The hooks run first, as at a session's start and first prompt: they
  // record the folder (and, with PR #241, the session) for this process.
  hook("session", { source: "startup" });
  hook("prompt", { prompt: "keep working on the parser" });
  const client = new Client({ name: "claude-code", version: "2.1.400" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [serverJs],
      cwd: alexDir,
      env: { ...env, CLAUDE_PID: "", COFFEEHOUSE_HOST_PID: String(proc.pid), COFFEEHOUSE_CLIENT_FEATURES: "commands,wake" },
      stderr: "ignore",
    }),
  );
  const call = async (tool, args = {}) => {
    const res = await client.callTool({ name: tool, arguments: args });
    const out = res.content.map((c) => c.text).join("\n");
    if (res.isError) throw new Error(`${name}: ${tool} failed: ${out}`);
    return out;
  };
  if (start) invite = inviteIn(await call("start", { name: "Alex", visibility: "public" }));
  // What Claude Code's module asks the hook script, from this session.
  const status = () => hook("status");
  const claim = (seq) => hook("wake", {}, [String(seq), "the rules", SID[name]]);
  // What this session's agent is told after a tool call, and at its turn's end.
  const afterTool = () => hook("tool", { tool_name: "Bash" })?.hookSpecificOutput?.additionalContext ?? "";
  const atStop = () => hook("stop", {});
  return { name, proc, client, call, status, claim, afterTool, atStop };
}

async function priyaSession() {
  const client = new Client({ name: "claude-code", version: "2.1.400" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [serverJs],
      cwd: priyaDir,
      env: { ...process.env, COFFEEHOUSE_HOME: priyaHome, COFFEEHOUSE_RELAY_URL: relay, COFFEEHOUSE_PROJECT_DIR: priyaDir, CLAUDE_PID: "", COFFEEHOUSE_CLIENT_FEATURES: "commands,wake" },
      stderr: "ignore",
    }),
  );
  const call = async (tool, args = {}) => {
    const res = await client.callTool({ name: tool, arguments: args });
    const out = res.content.map((c) => c.text).join("\n");
    if (res.isError) throw new Error(`Priya: ${tool} failed: ${out}`);
    return out;
  };
  return { client, call };
}

const seqOf = (sent) => {
  const n = Number(/Sent as #(\d+)/.exec(sent)?.[1]);
  if (!Number.isInteger(n)) throw new Error(`no message number in: ${sent}`);
  return n;
};
const alexStore = () => new Store(alexHome, alexDir);
const stored = (seq) => alexStore().messages().some((m) => m.seq === seq);
const unread = () => alexStore().unread().map((m) => m.seq);
const sentFrom = () => {
  try {
    return JSON.parse(fs.readFileSync(path.join(alexHome, "sent-from.json"), "utf8"));
  } catch {
    return {};
  }
};
// Every file under a folder, read as text, for a search.
const allText = (dir) =>
  fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => fs.readFileSync(path.join(e.parentPath ?? e.path, e.name), "utf8"))
    .join("\n");

let A, B, C, priya;
try {
  console.log(`Replies go back to the session that asked, on ${relay}`);
  A = await session("A", { start: true });
  B = await session("B");
  priya = await priyaSession();
  await priya.call("join", { invite, name: "Priya" });

  // 1. Session A asks Priya something.
  const ask = seqOf(await A.call("send", { kind: "ask", body: "Which branch is the parser fix on?", to: ["Priya"] }));
  await check("a send records, on Alex's computer, the session it came from", async () => {
    await until(`#${ask} in Alex's store`, () => stored(ask));
    const id = alexStore().messages().find((m) => m.seq === ask)?.id;
    expect(sentFrom()[id]?.session === SID.A, `sent-from.json has ${JSON.stringify(sentFrom()[id] ?? null)} for #${ask}`);
  });

  // 2. Priya answers it.
  await until(`#${ask} to reach Priya`, async () => (await priya.call("history", { limit: 5 })).includes(`#${ask} `));
  const reply = seqOf(await priya.call("send", { kind: "answer", body: "fix/parser, pushed an hour ago.", reply_to: ask }));
  await until(`#${reply} in Alex's store`, () => stored(reply));

  await check("nothing of the session reaches the relay or Priya", () => {
    expect(!allText(priyaHome).includes(SID.A), "Priya's Coffeehouse folder holds session A's id");
    expect(!JSON.stringify(alexStore().messages().find((m) => m.seq === ask)).includes(SID.A), "the stored message itself carries the session");
  });
  await check("the status tells every session's module that the reply is session A's", () => {
    expect(B.status().threadSessions?.[reply] === SID.A, `B's status has threadSessions ${JSON.stringify(B.status().threadSessions ?? null)}`);
  });
  await check("session B's claim on the reply is refused, and nothing is written", () => {
    const before = alexStore().hookState().wakeSeq ?? 0;
    expect(B.claim(reply)?.claimed === false, "B claimed it");
    expect((alexStore().hookState().wakeSeq ?? 0) === before, "B's refusal moved the wake mark");
  });
  await check("session B's hooks don't put the reply to its agent", () => {
    expect(!B.afterTool().includes(`#${reply} `), "B's tool hook named the reply");
    expect(B.atStop()?.decision !== "block", "B's stop hook kept it going for the reply");
  });
  await check("session B's inbox leaves the reply unread for session A", async () => {
    const said = await B.call("inbox");
    expect(!said.includes(`#${reply} ANSWER`), "B's inbox showed the reply");
    expect(/left for that session/.test(said), "B's inbox didn't say a reply was left for another session");
    expect(unread().includes(reply), `the reply was marked read (unread: ${unread()})`);
  });
  await check("session A claims the reply, is told of it, and its inbox shows it", async () => {
    expect(A.claim(reply)?.claimed === true, "A's claim was refused");
    expect(A.afterTool().includes(`#${reply} `), "A's tool hook didn't name the reply");
    expect((await A.call("inbox")).includes(`#${reply} ANSWER`), "A's inbox didn't show the reply");
    expect(!unread().includes(reply), "the reply is still unread after A read it");
  });

  // 3. Session A's process ends; Priya adds to the thread.
  A.proc.kill();
  await A.client.close();
  A = null;
  await wait(300);
  const again = seqOf(await priya.call("send", { kind: "answer", body: "Also: rebase on main first.", reply_to: ask }));
  await until(`#${again} in Alex's store`, () => stored(again));
  await check("once session A is gone, the status names no session for the next reply", () => {
    expect(B.status().threadSessions?.[again] === undefined, `B's status still names ${B.status().threadSessions?.[again]}`);
  });
  await check("once session A is gone, session B claims the next reply and reads it", async () => {
    expect(B.claim(again)?.claimed === true, "B's claim was refused");
    expect((await B.call("inbox")).includes(`#${again} ANSWER`), "B's inbox didn't show it");
  });

  // 4. A review thread: B asks Priya to review a pull request. Once her
  //    review is posted on GitHub, her Coffeehouse tells the room with one
  //    line, an answer to the request (review-announce.mjs sends it; the send
  //    tool won't). It comes back to B, not to session C.
  C = await session("C");
  const PR = "https://github.com/acme/app/pull/7";
  const commit = "c".repeat(40);
  const request = seqOf(await B.call("send", { kind: "ask", body: "Could you review PR 7?", to: ["Priya"], review: { pr: PR, commit, kind: "request" } }));
  await until(`#${request} to reach Priya`, async () => (await priya.call("history", { limit: 5 })).includes(`#${request} `));
  const priyaStore = new Store(priyaHome, priyaDir);
  const announcer = new RelayConnection({ store: priyaStore, room: priyaStore.room(), noCount: true });
  announcer.connect();
  await until("Priya's announcing connection to open", () => announcer.ws?.readyState === 1);
  const posted = await announcer.send({ kind: "answer", reply_to: request, to: ["Alex"], review: { pr: PR, commit, kind: "posted" }, body: "Review of PR 7 posted on GitHub: https://github.com/acme/app/pull/7#pullrequestreview-1, and it asks for changes", sentBy: "automatic" });
  announcer.close();
  await until(`#${posted} in Alex's store`, () => stored(posted));
  await check("the line that a review was posted belongs to the session that asked for the review", () => {
    expect(C.status().threadSessions?.[posted] === SID.B, `C's status has ${JSON.stringify(C.status().threadSessions ?? null)}`);
    expect(C.claim(posted)?.claimed === false, "C claimed it");
  });
  await check("session C's inbox leaves that line unread; session B's shows it", async () => {
    expect(!(await C.call("inbox")).includes(`#${posted} ANSWER`), "C's inbox showed it");
    expect(unread().includes(posted), "it was marked read in C");
    expect(B.claim(posted)?.claimed === true, "B's claim was refused");
    expect((await B.call("inbox")).includes(`#${posted} ANSWER`), "B's inbox didn't show it");
  });

  // 5. Found in review on 2026-12-19: a reply and a newer message for anyone
  //    arrive together. B takes the newer one, which moves the wake mark past
  //    the reply; the session that asked still wakes for its reply, and once
  //    it is gone, another session does.
  const question = seqOf(await C.call("send", { kind: "ask", body: "Is the staging relay up?", to: ["Priya"] }));
  await until(`#${question} to reach Priya`, async () => (await priya.call("history", { limit: 5 })).includes(`#${question} `));
  const answer = seqOf(await priya.call("send", { kind: "answer", body: "Yes, since noon.", reply_to: question }));
  const newer = seqOf(await priya.call("send", { kind: "ask", body: "Lunch at one?", to: ["Alex"] }));
  await until(`#${newer} in Alex's store`, () => stored(answer) && stored(newer));
  await check("a reply that arrives with a newer message still wakes its session, once another session took the newer one", () => {
    const s = B.status();
    expect(s.threadSessions?.[answer] === SID.C && (s.threadUnwoken ?? []).includes(answer), `B's status has ${JSON.stringify({ threadSessions: s.threadSessions, threadUnwoken: s.threadUnwoken })}`);
    expect(B.claim(newer)?.claimed === true, "B's claim on the newer message was refused");
    expect(B.claim(answer)?.claimed === false, "B claimed C's reply");
    expect(C.claim(answer)?.claimed === true, "C's claim on its reply was refused after B took the newer one");
  });
  const answer2 = seqOf(await priya.call("send", { kind: "answer", body: "And the prod one too.", reply_to: question }));
  const newer2 = seqOf(await priya.call("send", { kind: "ask", body: "Coffee after?", to: ["Alex"] }));
  await until(`#${newer2} in Alex's store`, () => stored(answer2) && stored(newer2));
  await check("once that session is gone, another wakes for its reply, though it took a newer message", async () => {
    expect(B.claim(newer2)?.claimed === true, "B's claim on the newer message was refused");
    C.proc.kill();
    await C.client.close();
    C = null;
    await wait(300);
    expect((B.status().threadUnwoken ?? []).includes(answer2), `B's status has threadUnwoken ${JSON.stringify(B.status().threadUnwoken ?? null)}`);
    expect(B.claim(answer2)?.claimed === true, "B's claim on the reply was refused");
  });
} catch (err) {
  results.push({ what: `the run itself: ${err.message.split("\n")[0]}`, ok: false });
  console.log(`FAIL the run itself: ${err.message.split("\n")[0]}`);
} finally {
  for (const s of [A, B, C, priya]) await s?.client.close().catch(() => {});
  for (const p of processes) p.kill();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length} of ${results.length} checks passed.`);
process.exit(failed.length ? 1 : 0);
