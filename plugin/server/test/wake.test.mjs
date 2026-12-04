// Waking an idle session in an agent the server wakes itself (Codex), with
// the same rules as Claude Code's own wake (hooks/statusline.ts):
// - only a message meant for me, arriving while the session is idle, wakes it,
//   and messages waiting when the session starts never do;
// - the wake prompt carries WAKE_MARK, and only a turn that does is held to
//   Coffeehouse's own reading and replying (sending only answers, and only
//   with auto-answer on);
// - nothing wakes until the agent's hooks have run (they run only once the
//   person trusts them), because the hooks name the session and hold its
//   turns: without them there is no gate, so there is no wake.
//
// Codex's adapter declares how to wake it: COFFEEHOUSE_WAKE_COMMAND, run
// without a shell, with {session} and {prompt} filled in. Found by trying it:
// `codex queue --thread <session> --message <text>` starts a turn in an idle
// terminal session.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { clientFeatures } from "../src/agent.mjs";
import { newKey } from "../src/crypto.mjs";
import { Store, bindAgentSession, updateSettings } from "../src/store.mjs";
import { WAKE_MARK, nextWake, wakeCommand, wakePrompt } from "../src/wake.mjs";
import { startServer } from "./session.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const pluginRoot = path.resolve(here, "..", "..");
const tmp = (prefix) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const codexFile = (key) => readJson(path.join(pluginRoot, readJson(path.join(pluginRoot, ".codex-plugin", "plugin.json"))[key]));

function room({ name = "Alex" } = {}) {
  const home = tmp("coffeehouse-wake-home-");
  const folder = tmp("coffeehouse-wake-proj-");
  const store = new Store(path.join(home, ".coffeehouse"), folder);
  store.saveRoom({ relayUrl: "http://127.0.0.1:9", room: "r1", token: "t", key: newKey(), name, member: "m".repeat(43) });
  return { home, folder, store };
}
const ask = (seq, extra = {}) => ({ seq, ts: Date.now(), from: "Priya", kind: "ask", body: `question ${seq}`, to: ["Alex"], client: { name: "codex-mcp-client", version: "1" }, ...extra });

test("Codex says it can be woken, by the server, in the same words in its server entry and its hooks", () => {
  assert.deepEqual(clientFeatures({ COFFEEHOUSE_CLIENT_FEATURES: "wake,server-wake" }), { commands: false, wake: true, serverWake: true });
  const server = codexFile("mcpServers").mcpServers.coffeehouse;
  assert.equal(server.env.COFFEEHOUSE_CLIENT_FEATURES, "wake,server-wake");
  assert.deepEqual(wakeCommand(server.env.COFFEEHOUSE_WAKE_COMMAND, { session: "s1", prompt: "hi there" }), ["codex", "queue", "--thread", "s1", "--message", "hi there"]);
  for (const groups of Object.values(codexFile("hooks").hooks)) assert.match(groups[0].hooks[0].command, /--features=wake,server-wake$/);
});

test("the wake command is the agent's, run as written with the session and prompt filled in", () => {
  assert.deepEqual(wakeCommand("agent wake {session} {prompt}", { session: "s 1", prompt: "a; rm -rf /" }), ["agent", "wake", "s 1", "a; rm -rf /"], "no shell: each is one argument");
  assert.equal(wakeCommand("", { session: "s", prompt: "p" }), null);
  assert.equal(wakeCommand(undefined, { session: "s", prompt: "p" }), null);
  assert.equal(wakeCommand("agent wake {prompt}", { session: "s", prompt: "p" }), null, "a command that can't name the session can't wake the right one");
});

test("the wake prompt is Claude Code's: it carries the mark, names the sender's agent, and drafts unless auto-answer is on", () => {
  const statusline = fs.readFileSync(path.join(pluginRoot, "hooks", "statusline.ts"), "utf8");
  assert.ok(statusline.includes(`WAKE_MARK = '${WAKE_MARK}'`), "one mark for both agents' gates");
  const draft = wakePrompt({ from: "Priya's Codex", count: 1, autoAnswer: false });
  assert.ok(draft.includes(WAKE_MARK));
  assert.match(draft, /A new Coffeehouse message from Priya's Codex/);
  assert.match(draft, /show it to me for a yes/);
  assert.match(wakePrompt({ from: "Priya's Claude", count: 2, autoAnswer: true }), /2 new Coffeehouse messages[\s\S]*send the answer right away/);
});

test("a message for me wakes the session the hooks named, once, and only while it's idle", () => {
  const { store } = room();
  const seen = {};
  store.appendMessage(ask(1));
  assert.equal(nextWake({ store, seen }), null, "no session named yet: the hooks haven't run");
  store.updateHookState({ sessions: { s1: Date.now() } });
  assert.equal(nextWake({ store, seen }), null, "waiting when the session started: never wakes");
  store.appendMessage(ask(2));
  store.updateHookState({ turns: { s1: { state: "running", at: Date.now() } } });
  assert.equal(nextWake({ store, seen }), null, "mid-turn: the hooks tell it instead");
  store.updateHookState({ turns: { s1: { state: "idle", at: Date.now() } } });
  const wake = nextWake({ store, seen });
  assert.deepEqual({ seq: wake.seq, session: wake.session, mode: wake.mode }, { seq: 2, session: "s1", mode: "draft" });
  assert.ok(wake.prompt.includes(WAKE_MARK));
  assert.match(wake.prompt, /from "Priya"'s Codex/, "a teammate's name is quoted, never read as the person's words");
  assert.deepEqual(store.hookState().pendingWake, { session: "s1", seq: 2, mode: "draft" }, "the turn it starts is held until it begins");
  assert.equal(nextWake({ store, seen }), null, "once per message");
  store.appendMessage({ seq: 3, ts: Date.now(), from: "Priya", kind: "tell", body: "fyi", to: ["Sam"] });
  assert.equal(nextWake({ store, seen }), null, "a message for someone else doesn't wake me");
});

test("another session in the folder that woke for a message first keeps it", () => {
  const { store } = room();
  const seen = {};
  store.updateHookState({ sessions: { s1: Date.now() } });
  assert.equal(nextWake({ store, seen }), null);
  store.appendMessage(ask(1));
  store.updateHookState({ wakeSeq: 1 });
  assert.equal(nextWake({ store, seen }), null);
});

const HOOK = path.join(pluginRoot, "hooks", "check-inbox.mjs");
function hook(event, { home, folder, input = {}, features = "wake,server-wake" }) {
  const out = execFileSync(process.execPath, [HOOK, event, `--features=${features}`], {
    input: JSON.stringify({ cwd: folder, session_id: "s1", ...input }),
    env: { PATH: process.env.PATH, HOME: home },
  }).toString();
  return out ? JSON.parse(out) : null;
}
const decision = (out) => out?.hookSpecificOutput?.permissionDecision ?? "allow";

test("Codex's hooks name the session to wake and say when a turn runs", () => {
  const { home, folder, store } = room();
  hook("session", { home, folder });
  assert.ok(store.hookState().sessions.s1);
  hook("prompt", { home, folder, input: { prompt: "fix the tests" } });
  assert.equal(store.hookState().turns.s1.state, "running");
  hook("stop", { home, folder });
  assert.equal(store.hookState().turns.s1.state, "idle");
  hook("end", { home, folder });
  assert.equal(store.hookState().sessions.s1, undefined, "a session that ended isn't woken");
  const plain = room();
  hook("session", { ...plain, features: "none" });
  assert.equal(plain.store.hookState().sessions, undefined, "only an agent the server wakes is named");
});

test("a woken turn may only read and draft, and anything else is denied", () => {
  const { home, folder, store } = room();
  hook("session", { home, folder });
  store.updateHookState({ pendingWake: { session: "s1", seq: 2, mode: "draft" } });
  hook("prompt", { home, folder, input: { prompt: `A new Coffeehouse message ${WAKE_MARK}. Read it.` } });
  const tool = (tool_name, tool_input = {}) => decision(hook("pretool", { home, folder, input: { tool_name, tool_input } }));
  assert.equal(tool("mcp__coffeehouse__pair_inbox"), "allow");
  assert.equal(tool("mcp__coffeehouse__pair_status"), "allow");
  assert.equal(tool("Bash", { command: "ls" }), "deny");
  assert.equal(tool("apply_patch"), "deny");
  assert.equal(tool("mcp__coffeehouse__pair_auto_answer", { on: true }), "deny");
  assert.equal(tool("mcp__coffeehouse__pair_send", { kind: "answer", reply_to: 2, body: "x" }), "deny", "auto-answer is off: nothing is sent");
  assert.equal(tool("mcp__coffeehouse__pair_inbox", { grouped: true }), "deny", "only the person clears what was answered for them");
  hook("stop", { home, folder });
  assert.equal(tool("Bash", { command: "ls" }), "allow", "the next turn is the person's");
});

test("with auto-answer on, a woken turn may send answers to questions and nothing else", () => {
  const { home, folder, store } = room();
  updateSettings(path.join(home, ".coffeehouse"), { autoAnswer: true });
  hook("session", { home, folder });
  store.updateHookState({ pendingWake: { session: "s1", seq: 2, mode: "answer" } });
  hook("prompt", { home, folder, input: { prompt: `messages ${WAKE_MARK}` } });
  const tool = (tool_input) => decision(hook("pretool", { home, folder, input: { tool_name: "mcp__coffeehouse__pair_send", tool_input } }));
  assert.equal(tool({ kind: "answer", reply_to: 2, body: "yes" }), "allow");
  assert.equal(tool({ kind: "tell", body: "hello" }), "deny");
  assert.equal(tool({ kind: "answer", body: "no reply_to" }), "deny");
  const sent = (tool_response) => hook("tool", { home, folder, input: { tool_name: "mcp__coffeehouse__pair_send", tool_input: { kind: "answer", reply_to: 2, body: "yes" }, tool_response } });
  sent({ content: [{ type: "text", text: "Queued but not delivered yet (relay not reachable)." }] });
  assert.deepEqual(store.readJson("answered.json", []), [], "not delivered: not answered");
  sent({ content: [{ type: "text", text: "Sent as #9 to Priya. Online now: Priya." }] });
  assert.deepEqual(store.readJson("answered.json", []).map((a) => a.replyTo), [2], "noted for the inbox's 'answered for you'");
});

test("the person's own prompt keeps every tool, and a wake still on its way keeps waiting for its turn", () => {
  const { home, folder, store } = room();
  hook("session", { home, folder });
  store.updateHookState({ pendingWake: { session: "s1", seq: 2, mode: "draft" } });
  hook("prompt", { home, folder, input: { prompt: "run the tests" } });
  assert.equal(decision(hook("pretool", { home, folder, input: { tool_name: "Bash", tool_input: { command: "npm test" } } })), "allow");
  assert.deepEqual(store.hookState().pendingWake, { session: "s1", seq: 2, mode: "draft" });
  hook("stop", { home, folder });
  hook("prompt", { home, folder, input: {} });
  assert.equal(decision(hook("pretool", { home, folder, input: { tool_name: "Bash", tool_input: { command: "ls" } } })), "deny", "a turn with no text while a wake waits counts as the wake's");
});

test("in an agent the server doesn't wake, the gate stays out of the way", () => {
  const { home, folder, store } = room();
  store.updateHookState({ unattended: { s1: "draft" } });
  assert.equal(hook("pretool", { home, folder, features: "none", input: { tool_name: "Bash", tool_input: {} } }), null);
});

test("the server runs the agent's wake command when a message for me arrives while the session is idle", async () => {
  const { home, folder, store } = room();
  const record = path.join(tmp("coffeehouse-wake-cmd-"), "woken.json");
  const fake = path.join(path.dirname(record), "fake-agent.mjs");
  fs.writeFileSync(fake, `import fs from "node:fs"; fs.writeFileSync(${JSON.stringify(record)}, JSON.stringify(process.argv.slice(2)));\n`);
  store.updateHookState({ sessions: { s1: Date.now() } });
  bindAgentSession(path.join(home, ".coffeehouse"), "s1", folder);
  const { client } = await startServer({
    home,
    cwd: pluginRoot,
    env: { COFFEEHOUSE_CLIENT_FEATURES: "wake,server-wake", COFFEEHOUSE_WAKE_COMMAND: `${process.execPath} ${fake} queue {session} {prompt}`, COFFEEHOUSE_WAKE_POLL_MS: "100" },
  });
  try {
    await new Promise((r) => setTimeout(r, 400));
    store.appendMessage(ask(1));
    for (let i = 0; i < 40 && !fs.existsSync(record); i++) await new Promise((r) => setTimeout(r, 100));
    const [verb, session, prompt] = readJson(record);
    assert.deepEqual([verb, session], ["queue", "s1"]);
    assert.ok(prompt.includes(WAKE_MARK));
    assert.match(prompt, /"Priya"'s Codex/);
  } finally {
    await client.close();
  }
});

test("a wake on its way holds the turn even when the prompt hook didn't run, and the person's own turn is theirs", () => {
  const { home, folder, store } = room();
  hook("session", { home, folder });
  store.updateHookState({ pendingWake: { session: "s1", seq: 2, mode: "draft" } });
  const bash = () => decision(hook("pretool", { home, folder, input: { tool_name: "Bash", tool_input: { command: "ls" } } }));
  assert.equal(bash(), "deny", "no prompt hook seen since the wake: held");
  hook("prompt", { home, folder, input: { prompt: "run the tests" } });
  assert.equal(bash(), "allow", "the person typed this turn");
  hook("stop", { home, folder });
  assert.equal(bash(), "deny", "the wake is still on its way, and the next turn may be it");
});

test("a pretool hook that can't tell denies, if it holds turns at all", () => {
  const { home, folder, store } = room();
  fs.writeFileSync(store.file("hook-state.json"), "{ not json");
  assert.equal(decision(hook("pretool", { home, folder, input: { tool_name: "Bash", tool_input: {} } })), "deny");
  assert.equal(hook("pretool", { home, folder, features: "none", input: { tool_name: "Bash", tool_input: {} } }), null, "an agent that wakes itself isn't held here");
});

test("a wake turn's answer mode follows today's auto-answer setting", () => {
  const { home, folder, store } = room();
  hook("session", { home, folder });
  store.updateHookState({ pendingWake: { session: "s1", seq: 2, mode: "answer" } });
  hook("prompt", { home, folder, input: { prompt: `messages ${WAKE_MARK}` } });
  assert.equal(store.hookState().unattended.s1, "draft", "auto-answer is off now, whatever the wake said");
});

test("a turn mark left behind (an interrupted turn, a new session) doesn't stop wakes for good", () => {
  const { home, folder, store } = room();
  const seen = {};
  store.updateHookState({ sessions: { s1: Date.now() }, turns: { s1: { state: "running", at: Date.now() - 31 * 60 * 1000 } } });
  nextWake({ store, seen });
  store.appendMessage(ask(1));
  assert.equal(nextWake({ store, seen })?.seq, 1, "a turn running for over half an hour is taken as over");
  store.updateHookState({ turns: { s1: { state: "running", at: Date.now() } } });
  hook("session", { home, folder });
  assert.equal(store.hookState().turns.s1.state, "idle", "a session that starts has no turn running");
});

test("with two Codex sessions in the folder, the newest idle one is woken, and one ending leaves the other", () => {
  const { home, folder, store } = room();
  const seen = {};
  store.updateHookState({ sessions: { older: Date.now() - 1000, newer: Date.now() }, turns: { newer: { state: "running", at: Date.now() } } });
  nextWake({ store, seen });
  store.appendMessage(ask(1));
  assert.equal(nextWake({ store, seen })?.session, "older", "the newer one is busy");
  hook("end", { home, folder, input: { session_id: "newer" } });
  assert.deepEqual(Object.keys(store.hookState().sessions), ["older"]);
});

test("a wake command that fails leaves no wake pending", async () => {
  const { home, folder, store } = room();
  store.updateHookState({ sessions: { s1: Date.now() } });
  bindAgentSession(path.join(home, ".coffeehouse"), "s1", folder);
  const { client } = await startServer({
    home,
    cwd: pluginRoot,
    env: { COFFEEHOUSE_CLIENT_FEATURES: "wake,server-wake", COFFEEHOUSE_WAKE_COMMAND: `${process.execPath} -e process.exit(1) {session} {prompt}`, COFFEEHOUSE_WAKE_POLL_MS: "100" },
  });
  try {
    await new Promise((r) => setTimeout(r, 400));
    store.appendMessage(ask(1));
    for (let i = 0; i < 30 && store.hookState().wakeSeq !== 1; i++) await new Promise((r) => setTimeout(r, 100));
    await new Promise((r) => setTimeout(r, 500));
    assert.equal(store.hookState().wakeSeq, 1, "it tried");
    assert.equal(store.hookState().pendingWake, null, "and no turn is held for a wake that never came");
  } finally {
    await client.close();
  }
});

test("a wake command that fails once (Codex's control socket can refuse a connection) is tried again", async () => {
  const { home, folder, store } = room();
  store.updateHookState({ sessions: { s1: Date.now() } });
  bindAgentSession(path.join(home, ".coffeehouse"), "s1", folder);
  const dir = tmp("coffeehouse-wake-retry-");
  const tries = path.join(dir, "tries"), woken = path.join(dir, "woken");
  const flaky = path.join(dir, "flaky.mjs");
  fs.writeFileSync(flaky, `import fs from "node:fs";
const n = (fs.existsSync(${JSON.stringify(tries)}) ? Number(fs.readFileSync(${JSON.stringify(tries)}, "utf8")) : 0) + 1;
fs.writeFileSync(${JSON.stringify(tries)}, String(n));
if (n === 1) { console.error("Handshake not finished"); process.exit(1); }
fs.writeFileSync(${JSON.stringify(woken)}, process.argv[2]);
`);
  const { client } = await startServer({ home, cwd: pluginRoot, env: { COFFEEHOUSE_CLIENT_FEATURES: "wake,server-wake", COFFEEHOUSE_WAKE_COMMAND: `${process.execPath} ${flaky} {session} {prompt}`, COFFEEHOUSE_WAKE_POLL_MS: "100" } });
  try {
    await new Promise((r) => setTimeout(r, 400));
    store.appendMessage(ask(1));
    for (let i = 0; i < 40 && !fs.existsSync(woken); i++) await new Promise((r) => setTimeout(r, 100));
    assert.equal(fs.readFileSync(woken, "utf8"), "s1", "woken on the second try");
    assert.equal(fs.readFileSync(tries, "utf8"), "2");
    assert.deepEqual(store.hookState().pendingWake, { session: "s1", seq: 1, mode: "draft" }, "still held for the turn it starts");
  } finally {
    await client.close();
  }
});
