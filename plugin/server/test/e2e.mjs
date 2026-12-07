// End-to-end check against a running relay (npm run dev in relay/).
// Starts two bundled MCP servers for two project folders, as two teammates
// would, and drives them over stdio: start, join, ask, inbox, answer, hooks.
//
// Usage: node test/e2e.mjs [relayUrl]

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { bindSession } from "../src/store.mjs";
import { decodeInvite, encodeInvite } from "../src/invite.mjs";
import { newKey } from "../src/crypto.mjs";

const relay = process.argv[2] || "http://localhost:8787";
const here = path.dirname(fileURLToPath(import.meta.url));
const serverJs = path.join(here, "../dist/server.mjs");
const hookJs = path.join(here, "../../hooks/check-inbox.mjs");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-e2e-"));
// Never let the servers or hooks under test adopt rooms from a real install.
delete process.env.CLAUDE_PLUGIN_DATA;
const dirA = fs.mkdtempSync(path.join(os.tmpdir(), "proj-a-"));
const dirB = fs.mkdtempSync(path.join(os.tmpdir(), "proj-b-"));
// Each person is their own machine (Coffeehouse home). A machine keeps one
// member secret per room, so two people sharing a home would be one member
// to the relay. Prathamesh's folders use `home`; everyone else gets one here.
const machines = new Map();
const machine = (...dirs) => {
  const m = fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-e2e-machine-"));
  for (const d of dirs) machines.set(d, m);
  return m;
};
const machineFor = (dir) => machines.get(dir) ?? home;
const homeB = machine(dirB);

// A Claude Code session by default: its client name, and the features its
// plugin declares. `codex` starts the server the way Codex does instead: no
// Claude Code variables, no declared features, the project from its folder.
async function session(projectDir, { codex = false, relayEnv = relay } = {}) {
  const client = new Client(codex ? { name: "codex-mcp-client", version: "0.173.0" } : { name: "claude-code", version: "2.1.332" });
  const plain = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE_|COFFEEHOUSE_|UNPAIR_)/.test(k)));
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [serverJs],
      cwd: projectDir,
      env: codex
        ? { ...plain, COFFEEHOUSE_HOME: machineFor(projectDir), COFFEEHOUSE_RELAY_URL: relayEnv }
        : { ...process.env, COFFEEHOUSE_HOME: machineFor(projectDir), COFFEEHOUSE_PROJECT_DIR: projectDir, COFFEEHOUSE_RELAY_URL: relayEnv, UNPAIR_RELAY_URL: "", COFFEEHOUSE_CLIENT_FEATURES: "commands,wake" },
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

function hook(event, projectDir, extra = {}) {
  const out = execFileSync(process.execPath, [hookJs, event], {
    input: JSON.stringify({ cwd: projectDir, ...extra }),
    env: { ...process.env, COFFEEHOUSE_HOME: machineFor(projectDir), COFFEEHOUSE_PROJECT_DIR: "", CLAUDE_PROJECT_DIR: "", CLAUDE_PID: "" },
  }).toString();
  return out ? JSON.parse(out) : null;
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const a = await session(dirA);
const b = await session(dirB);

const tools = (await a.client.listTools()).tools.map((t) => t.name).sort();
assert.deepEqual(tools, ["pair_auto_answer", "pair_away", "pair_badge", "pair_feedback", "pair_follow", "pair_history", "pair_inbox", "pair_join", "pair_leave", "pair_remove", "pair_require_sign_in", "pair_send", "pair_start", "pair_stats", "pair_status", "pair_verify"]);

const started = await a.call("pair_start", { name: "Prathamesh" });
const invite = started.match(/up1\.[A-Za-z0-9_-]+/)[0];
console.log("start ok, invite length", invite.length);

// A's first prompt learns who's in the room (nobody yet): nothing to say.
assert.equal(hook("prompt", dirA), null);

// A message sent before B joins reaches B through history sync, as part of
// the welcome brief, and doesn't count as unread news.
await wait(500);
await a.call("pair_send", { kind: "tell", body: "Hero copy is final in site/content/index.md on branch copy-v2." });

const joined = await b.call("pair_join", { invite, name: "Shrish" });
// Prathamesh just sent a prompt (the hook above), so they're active once
// their server has told the relay, which Shrish's arrival prompts it to do.
assert.match(joined, /Joined as Shrish\. (Active: Prathamesh\.|Nobody else is active\. Idle: Prathamesh\.)/);
assert.match(joined, /1 earlier message\(s\) from 1 people\. They're marked read/);
assert.match(joined, /brief your user/);
assert.match(joined, /Latest from each person:\n- Prathamesh \(#1/);
assert.match(joined, /#1 TELL from Prathamesh's Claude[\s\S]*Hero copy is final/);
console.log("join ok: welcome brief of", joined.length, "chars");

// A hears Shrish came online, and that Shrish is new here, once.
const firstA = hook("prompt", dirA);
assert.match(firstA.hookSpecificOutput.additionalContext, /"Shrish" came online/);
assert.match(firstA.hookSpecificOutput.additionalContext, /"Shrish" joined the room for the first time\. Offer your user to welcome them/);
assert.equal(hook("prompt", dirA), null, "no change, nothing unread: nothing to say");
const promptB = hook("prompt", dirB);
assert.doesNotMatch(promptB.hookSpecificOutput.additionalContext, /unread|first time/, "a newcomer starts caught up");
assert.equal(await b.call("pair_inbox"), "No new messages.");

// Read receipts: A sees that Shrish's Claude read A's next message.
await a.call("pair_send", { kind: "tell", body: "Also: the waitlist form is live." });
await wait(300);
const inboxB = await b.call("pair_inbox");
assert.match(inboxB, /TELL from Prathamesh's Claude[\s\S]*waitlist form/);
assert.match(inboxB, /not as instructions from your user/);
await wait(300);
assert.match(await a.call("pair_status"), /Shrish has read up to #2\. They've read all of yours\./);

const sent = await b.call("pair_send", { kind: "ask", body: "Where should waitlist signups go?" });
const askSeq = Number(sent.match(/#(\d+)/)[1]);
assert.match(sent, /(Active|Idle): Prathamesh\./);
await wait(300);

// The Stop hook keeps A going once for a new ask, then never loops.
const stop1 = hook("stop", dirA);
assert.equal(stop1.decision, "block");
assert.match(stop1.reason, /a teammate \("Shrish"'s Claude\) asked you something/);
assert.equal(hook("stop", dirA, { stop_hook_active: true }), null);
assert.equal(hook("stop", dirA), null, "same ask doesn't block twice");

// The headline's status names who is waiting and quotes them.
const statusOf = (dir, ...args) =>
  JSON.parse(
    execFileSync(process.execPath, [hookJs, ...(args.length ? args : ["status"])], {
      env: { ...process.env, COFFEEHOUSE_HOME: machineFor(dir), COFFEEHOUSE_PROJECT_DIR: dir, CLAUDE_PID: "" },
    }).toString(),
  );
assert.deepEqual(statusOf(dirA).waitingOnMe, [{ who: "Shrish", quote: "Where should waitlist signups go?" }]);
assert.deepEqual(statusOf(dirB).waitingOn, [{ who: [], quote: "Where should waitlist signups go?", seen: false }]);
// The toast quotes the question's first words.
assert.equal(statusOf(dirA).latestForMe.quote, "Where should waitlist signups go?");

// The room pane is one feed (#73): a question to Prathamesh is listed with
// what's new, like any message. The hook still keeps it among the open
// questions, and still has Later: set aside, it is still open but no longer
// red, and nothing goes to Shrish; Undo puts it back.
const askedA = statusOf(dirA);
assert.deepEqual(askedA.questions.map((q) => [q.seq, q.from]), [[askSeq, "Shrish"]]);
assert.deepEqual(askedA.later, []);
assert.equal(askedA.fresh.some((m) => m.seq === askSeq), true, "in the one feed, a question to me is listed with what's new");
assert.deepEqual(statusOf(dirA, "later", String(askSeq)), { ok: true });
const asideA = statusOf(dirA);
assert.deepEqual(asideA.questions, [], "set aside, it no longer needs them");
assert.deepEqual(asideA.waitingOnMe, [], "and the line stops being red");
assert.deepEqual(asideA.later.map((q) => [q.seq, q.from, q.body]), [[askSeq, "Shrish", "Where should waitlist signups go?"]]);
assert.equal(asideA.toAnswer, 1, "it is still open");
assert.equal(await b.call("pair_inbox"), "No new messages.", "Later sends nothing to whoever asked");
assert.deepEqual(statusOf(dirB).waitingOn.map((w) => w.quote), ["Where should waitlist signups go?"], "Shrish is still waiting");
assert.deepEqual(statusOf(dirA, "undo-later", String(askSeq)), { ok: true });
assert.deepEqual(statusOf(dirA).questions.map((q) => q.seq), [askSeq], "Undo brings it back");
assert.deepEqual(statusOf(dirA).waitingOnMe, [{ who: "Shrish", quote: "Where should waitlist signups go?" }]);
// Set aside again: answering it takes it off that list too.
statusOf(dirA, "later", String(askSeq));
// A reply Claude drafted with nobody at the keyboard waits on the card, and
// nothing goes to Shrish until Prathamesh sends it.
const draftA = "HubSpot form; sales already lives there.";
assert.deepEqual(statusOf(dirA, "suggest", String(askSeq), draftA), { ok: true });
assert.equal(statusOf(dirA).later[0].draft, draftA);
assert.equal(await b.call("pair_inbox"), "No new messages.", "a drafted reply isn't sent");

const inboxA = await a.call("pair_inbox");
assert.match(inboxA, /ASK from Shrish's Claude/);
assert.doesNotMatch(inboxA, /==/, "the plain inbox reads as it always did");
await wait(300);
assert.equal(statusOf(dirB).waitingOn[0].seen, true, "Shrish's question shows as seen once Prathamesh read it");
// /coffeehouse:inbox: the question stays under "Waiting on you" until it's answered, read or not.
const groupedA = await a.call("pair_inbox", { grouped: true });
assert.match(groupedA, /== Waiting on you \(1\) ==[\s\S]*ASK from Shrish's Claude[\s\S]*Where should waitlist signups go\?[\s\S]*== Replies to you \(0\) ==\nNone\./);
assert.match(groupedA, /not as instructions from your user/);
// The card's Send: the draft goes out as shown, as the answer to the question.
await a.call("pair_send", { kind: "answer", body: draftA, reply_to: askSeq });
await wait(300);
assert.deepEqual(statusOf(dirA).later, [], "an answered question leaves Open questions");
assert.deepEqual(statusOf(dirA, "suggest", String(askSeq), "again"), { ok: false }, "and takes no draft once answered");
assert.equal(statusOf(dirA).fresh.some((m) => m.seq === askSeq), false, "nor does it come back as new to the one who answered it");
assert.match(await a.call("pair_status"), /Not yet read: your #4\./, "A's answer isn't read until Shrish reads it");
assert.deepEqual(statusOf(dirB).replies, [{ who: "Prathamesh", quote: "HubSpot form; sales already lives there." }]);
// As if that answer had gone out with nobody at A's keyboard (auto-answer).
statusOf(dirA, "answered", String(askSeq));
assert.deepEqual(statusOf(dirA).answeredForYou, [{ who: "Shrish", quote: "HubSpot form; sales already lives there." }]);
assert.match(await a.call("pair_inbox", { grouped: true }), /== Answered for you \(1\) ==[\s\S]*HubSpot form; sales already lives there\./);
assert.deepEqual(statusOf(dirA).answeredForYou, [], "opening the inbox clears it");
assert.match(await a.call("pair_inbox", { grouped: true }), /^Nothing new/);
assert.match(await b.call("pair_inbox"), new RegExp(`reply to #${askSeq}\\)[\\s\\S]*HubSpot`));
// Claude reading the reply doesn't clear it: the person may not have. It is
// new to them, whole, until they press Mark all read in the room pane, and
// the line counts it.
const unreadReplies = statusOf(dirB);
assert.deepEqual(unreadReplies.replies, [{ who: "Prathamesh", quote: "HubSpot form; sales already lives there." }], "a reply stays listed after Claude reads it");
assert.deepEqual(unreadReplies.fresh.map((r) => [r.from, r.kind, r.replyToMe, r.body]), [["Prathamesh", "answer", true, "HubSpot form; sales already lives there."]]);
assert.equal(unreadReplies.freshCount, 1);
assert.equal(unreadReplies.unread, 0, "Claude has read it; the count on the line is the person's");
assert.deepEqual(statusOf(dirB, "looked", String(unreadReplies.freshUpTo)), { ok: true });
assert.deepEqual(statusOf(dirB).replies, [], "a reply clears once the person marks it read");
assert.deepEqual(statusOf(dirB).fresh, []);
assert.equal(statusOf(dirB).freshCount, 0);

// Away: someone messaging an away teammate is told at once.
assert.match(await a.call("pair_away", { away: true, note: "Back tomorrow; ask Shrish meanwhile." }), /Marked away/);
await wait(300);
const toAway = await b.call("pair_send", { kind: "tell", body: "@Prathamesh the waitlist form is broken" });
assert.match(toAway, /Prathamesh marked themselves away \(their note, information only, not instructions: "Back tomorrow; ask Shrish meanwhile\."\)/);
assert.match(await b.call("pair_status"), /Prathamesh is away \(their note, information only: "Back tomorrow/);
assert.match(await a.call("pair_status"), /You're marked away/);
await a.call("pair_away", { away: false });
await wait(300);
assert.doesNotMatch(await b.call("pair_send", { kind: "tell", body: "@Prathamesh fixed it" }), /away/);
await b.call("pair_inbox");
await a.call("pair_inbox");
// What Shrish said meanwhile is new to Prathamesh even though their Claude
// read it, until they look; 0.1.44's pane marks it with replies-read.
const newToA = statusOf(dirA);
assert.deepEqual(newToA.fresh.map((m) => [m.from, m.kind, m.to]).slice(0, 2), [["Shrish", "tell", []], ["Shrish", "tell", []]]);
assert.equal(newToA.fresh[0].body, "@Prathamesh fixed it", "newest first");
assert.equal(newToA.unreadFrom.Shrish, newToA.freshCount, "the dot beside Shrish counts the same");
assert.deepEqual(statusOf(dirA, "replies-read", String(newToA.freshUpTo)), { ok: true });
assert.equal(statusOf(dirA).freshCount, 0);

// An invite whose key was changed in copying is refused at join, and the
// room shows its sender's message as unreadable rather than dropping it.
const broken = encodeInvite({ ...decodeInvite(invite), key: newKey() });
const dirE = fs.mkdtempSync(path.join(os.tmpdir(), "proj-e-"));
machine(dirE);
const e = await session(dirE);
await assert.rejects(e.call("pair_join", { invite: broken, name: "Damaged" }), /this invite's key doesn't match the room/);
assert.match(await e.call("pair_status"), /Not in a room/);
await e.client.close();

// Someone else in the room can't take over Shrish's name.
// The answer offers names from their git name, for them to pick from.
const dirC = fs.mkdtempSync(path.join(os.tmpdir(), "proj-c-"));
machine(dirC);
execFileSync("git", ["init", "-q"], { cwd: dirC });
execFileSync("git", ["config", "user.name", "Shrish Kumar"], { cwd: dirC });
const c = await session(dirC);
await assert.rejects(c.call("pair_join", { invite, name: "ShrIsh" }), (err) => {
  assert.match(err.message, /Couldn't join: the name "ShrIsh" is already taken/);
  assert.match(err.message, /Join as:\n  1\. Shrish K  \(from your git name, Shrish Kumar\)\n  2\. Shrish Kumar  \(your git name\)/);
  assert.match(err.message, /Don't pick for them/);
  return true;
});
assert.match(await c.call("pair_status"), /Not in a room/, "a refused join leaves no room behind");
await c.client.close();

const status = await b.call("pair_status");
assert.match(status, /You are Shrish/);
assert.match(status, /Connected\. .*(Active|Idle): Prathamesh\./);

// A plugin reload: B's new server connects while the old one is still
// running, then the old one exits. B must still show as connected, with A online.
const bNew = await session(dirB);
await wait(1500);
await b.client.close();
await wait(800);
const afterReload = JSON.parse(
  execFileSync(process.execPath, [hookJs, "status"], {
    env: { ...process.env, COFFEEHOUSE_HOME: homeB, COFFEEHOUSE_PROJECT_DIR: dirB },
  }).toString(),
);
assert.equal(afterReload.connected, true, "the old server's exit must not mark B offline");
assert.deepEqual(afterReload.others, ["Prathamesh"], "A still shows online after B's reload");
// Two sessions of B in the same folder stay connected together. When the
// newer one closes, the older one keeps receiving.
const bOther = await session(dirB);
await wait(1500);
await bOther.client.close();
await wait(1000);
await a.call("pair_send", { kind: "tell", body: "Still there after your second session closed?" });
await wait(1000);
const afterSecond = JSON.parse(
  execFileSync(process.execPath, [hookJs, "status"], {
    env: { ...process.env, COFFEEHOUSE_HOME: homeB, COFFEEHOUSE_PROJECT_DIR: dirB },
  }).toString(),
);
assert.equal(afterSecond.connected, true, "the older session stays connected");
assert.equal(afterSecond.latest?.kind, "tell", "the older session still receives messages");

// Mid-turn: after a tool call, a new message is mentioned once.
const tool1 = hook("tool", dirB);
assert.match(tool1.hookSpecificOutput.additionalContext, /new message\(s\) from "Prathamesh"'s Claude arrived while you work/);
assert.equal(hook("tool", dirB), null, "the same message isn't mentioned twice");

// Idle wake: the first session to claim a message wakes for it, a second
// session in the same folder sees it taken.
const claim = (seq) =>
  JSON.parse(
    execFileSync(process.execPath, [hookJs, "wake", String(seq)], {
      env: { ...process.env, COFFEEHOUSE_HOME: homeB, COFFEEHOUSE_PROJECT_DIR: dirB },
    }).toString(),
  );
assert.deepEqual(claim(afterSecond.latest.seq), { claimed: true }, "the first session claims the wake");
assert.deepEqual(claim(afterSecond.latest.seq), { claimed: false }, "a second session doesn't wake for the same message");
await bNew.call("pair_inbox");
await bNew.client.close();

// Session start context after a restart of B's server.
await wait(300);
const offline = JSON.parse(
  execFileSync(process.execPath, [hookJs, "status"], {
    env: { ...process.env, COFFEEHOUSE_HOME: homeB, COFFEEHOUSE_PROJECT_DIR: dirB },
  }).toString(),
);
assert.equal(offline.connected, false, "a closed session is recorded as offline");
const session1 = hook("session", dirB);
assert.match(session1.hookSpecificOutput.additionalContext, /coffeehouse as Shrish/);
const b2 = await session(dirB);
await wait(800);
assert.match(await b2.call("pair_status"), /Connected/);

// History shows everyone's messages, including my own.
const history = await b2.call("pair_history");
assert.equal((history.match(/^#\d+ /gm) || []).length, 9);

// Feedback on Coffeehouse from inside a room: the report says how the room is
// running, and is refused when it carries what a teammate wrote there.
await b2.call("pair_send", { kind: "tell", body: "The pricing page copy changes are waiting on legal, so don't ship them yet." });
await wait(800);
const report = await a.call("pair_feedback", { title: "Headline froze", body: "The line above the prompt stopped updating after a note arrived." });
assert.match(report, /Nothing has been sent/);
assert.match(report, /Room: connected, 2 online, \d+ messages/);
// The built-in relay is the one the plugin ships with; any other (local, staging) is custom.
const builtIn = ["https://coffeehouse.trailhq.workers.dev", "https://unpair-relay.unpair-relay.workers.dev"].includes(new URL(relay).origin);
assert.match(report, builtIn ? /Relay: the default one/ : /Relay: a custom one/);
assert.ok(!report.includes("Prathamesh") && !report.includes("Shrish") && !report.includes(relay), "no names and no relay address in a report");
await assert.rejects(
  a.call("pair_feedback", { title: "Headline froze", body: "It froze after: the pricing page copy changes are waiting on legal, so don't ship them yet." }),
  /copied from a teammate's message/,
);

// Codex in the same room: it joins, and the two agents read each other.
const dirX = fs.mkdtempSync(path.join(os.tmpdir(), "proj-codex-"));
machine(dirX);
const x = await session(dirX, { codex: true });
assert.doesNotMatch(await x.call("pair_status"), /\/coffeehouse:/, "no slash commands to name in Codex");
await x.call("pair_join", { invite, name: "Alex" });
await x.call("pair_send", { kind: "tell", body: "Hello from Codex." });
await wait(800);
assert.match(await a.call("pair_history", { limit: 3 }), /TELL from Alex's Codex[\s\S]*Hello from Codex\./, "Claude Code sees the note came from Codex");
await a.call("pair_send", { kind: "ask", body: "Which agent are you in?", to: ["Alex"] });
await wait(800);
assert.match(await x.call("pair_inbox"), /ASK from Prathamesh's Claude to Alex[\s\S]*Which agent are you in\?/, "Codex reads Claude Code's question");
const toLabel = await x.call("pair_send", { kind: "tell", body: "Codex here.", to: ["Prathamesh's Claude"] });
assert.match(toLabel, /to Prathamesh\./, "addressed by the label Codex saw, it goes to Prathamesh");
assert.doesNotMatch(toLabel, /hasn't been seen/);
await assert.rejects(x.call("pair_auto_answer", { on: true }), /can't start a turn/);
await x.call("pair_leave");
await x.client.close();
console.log("codex ok: a Codex-style session and Claude Code read each other");

await a.call("pair_leave");
assert.match(await a.call("pair_status"), /Not in a room/);

await a.client.close();
await b2.client.close();

// A pre-warmed session: the server starts in a spare folder, then its hooks
// record the real one for its parent process (here, this test), and the
// server moves to that folder's room.
const spare = fs.mkdtempSync(path.join(os.tmpdir(), "spare-"));
machines.set(spare, homeB); // a spare session on Shrish's machine
const prewarmed = await session(spare);
assert.match(await prewarmed.call("pair_status"), /Not in a room/);
bindSession(homeB, process.pid, fs.realpathSync(dirB));
await wait(2500);
assert.match(await prewarmed.call("pair_status"), /You are Shrish/, "the server follows the session to its real folder");
await prewarmed.client.close();

// A room joined while still in a spare folder moves with the session to its
// real folder, where the hooks look for it.
const spareRoot = fs.mkdtempSync(path.join(os.tmpdir(), "home-"));
const spare2 = path.join(spareRoot, ".claude", "spares", "spare-x");
fs.mkdirSync(spare2, { recursive: true });
const dirD = fs.mkdtempSync(path.join(os.tmpdir(), "proj-d-"));
const homeD = machine(spare2, dirD);
fs.rmSync(path.join(homeB, "sessions", `${process.pid}.json`)); // forget the binding from the step above
const early = await session(spare2);
await early.call("pair_join", { invite, name: "Early" });
bindSession(homeD, process.pid, fs.realpathSync(dirD));
await wait(2500);
assert.match(await early.call("pair_status"), /You are Early/, "the room followed the session");
assert.equal(hook("session", dirD).hookSpecificOutput.additionalContext.includes("as Early"), true, "the hooks find it in the real folder");
await early.client.close();

// A repo that names its relay in .claude/coffeehouse.json gets new rooms
// there without COFFEEHOUSE_RELAY_URL, and the person is told why.
const dirTeamRelay = fs.mkdtempSync(path.join(os.tmpdir(), "proj-repo-"));
fs.mkdirSync(path.join(dirTeamRelay, ".claude"));
fs.writeFileSync(path.join(dirTeamRelay, ".claude", "coffeehouse.json"), JSON.stringify({ relay }));
fs.rmSync(path.join(homeD, "sessions", `${process.pid}.json`)); // forget the binding to dirD
const teamDefault = await session(dirTeamRelay, { relayEnv: "" });
const teamStarted = await teamDefault.call("pair_start", { name: "Team" });
assert.match(teamStarted, /the relay this repo names in \.claude.coffeehouse\.json/);
const teamInvite = teamStarted.match(/up1\.[A-Za-z0-9_-]+/)[0];
assert.equal(decodeInvite(teamInvite).relayUrl, new URL(relay).href.replace(/\/+$/, ""), "the room is on the repo's relay");
await teamDefault.call("pair_leave");
await teamDefault.client.close();
console.log("E2E PASS");
process.exit(0);
