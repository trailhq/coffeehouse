import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { main, parseArgs } from "../src/cli.mjs";
import { cleanName, parseInvite, parseRepoRooms, parseStatus } from "../src/room.mjs";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "ch-cli-"));

// A PATH holding stand-in agent commands (never run: `run` is faked) next to
// node, and a home and room store of their own, with no relay to reach.
function sandbox(agents = ["claude"]) {
  const bin = tmp();
  for (const a of agents) fs.writeFileSync(path.join(bin, a), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  const home = tmp();
  const env = {
    PATH: [bin, path.dirname(process.execPath)].join(path.delimiter),
    HOME: home,
    COFFEEHOUSE_HOME: path.join(home, ".coffeehouse"),
    COFFEEHOUSE_RELAY_URL: "http://127.0.0.1:9",
    COFFEEHOUSE_NO_COUNT: "1",
    COFFEEHOUSE_MARKETPLACE: "acme/coffeehouse",
  };
  const lines = [];
  const calls = [];
  const run = (cmd, args) => {
    calls.push([cmd, ...args].join(" "));
    const stdout = args.join(" ") === "plugin list --json" || args.join(" ") === "plugin marketplace list --json" ? "[]" : "";
    return { ok: true, code: 0, stdout, stderr: "", timedOut: false, error: null };
  };
  return { env, home, cwd: tmp(), out: (l) => lines.push(l), lines, calls, run };
}

test("parseArgs reads the command, the invite and the flags", () => {
  const a = parseArgs(["join", "K7QM-4XPA-9RTW-HD3F", "--name", "Priya", "--no-open"]);
  assert.equal(a.command, "join");
  assert.equal(a.invite, "K7QM-4XPA-9RTW-HD3F");
  assert.equal(a.flags.name, "Priya");
  assert.equal(a.flags.open, false);
  assert.equal(parseArgs([]).command, "setup");
  assert.equal(parseArgs(["join"]).invite, null);
  assert.throws(() => parseArgs(["frobnicate"]), /unknown command/);
  assert.throws(() => parseArgs(["start", "--public", "--private"]), /not both/);
  assert.throws(() => parseArgs(["--wat"]), /unknown option/);
});

test("cleanName keeps what the room accepts", () => {
  assert.equal(cleanName("Shrish Dwivedi"), "Shrish Dwivedi");
  assert.equal(cleanName("José  O’Brien"), "Jose OBrien");
  assert.equal(cleanName("🙂"), null);
  assert.equal(cleanName("x".repeat(40)).length, 32);
});

test("the server's answers are read into plain results", () => {
  assert.deepEqual(parseStatus("Not in a room. Ask to start a room, or to join one with an invite."), { inRoom: false });
  const st = parseStatus('You are Priya in room 5103f186d25614636c5996de on https://relay.example. Not signed in with GitHub.\nThe room is called "assign".\nConnected. 3 active: Sam, Ana, Lee.\nUnread: 0.');
  assert.equal(st.name, "Priya");
  assert.equal(st.room, "5103f186d25614636c5996de");
  assert.equal(st.relayUrl, "https://relay.example");
  assert.equal(st.label, "assign");
  assert.equal(st.connected, "3 active: Sam, Ana, Lee.");
  const inv = parseInvite("Room created. Give the user...\n\n```text\nInstall Coffeehouse first...\nclaude plugin marketplace add acme/coffeehouse && claude plugin install coffeehouse@coffeehouse\n```\n\n```text\nJoin my coffeehouse...\n/coffeehouse:join K7QM-4XPA-9RTW-HD3F Your Name\n```");
  assert.equal(inv.blocks.length, 2);
  assert.equal(inv.code, "K7QM-4XPA-9RTW-HD3F");
  // Today's invites put the join command first and the install line last.
  const joinFirst = parseInvite("Room created. Show the user...\n\n```text\n/coffeehouse:join K7QM-4XPA-9RTW-HD3F Your Name\n```\nIf they don't have Coffeehouse:\n```text\nclaude plugin marketplace add acme/coffeehouse && claude plugin install coffeehouse@coffeehouse\n```\nSend it by DM.");
  assert.equal(joinFirst.code, "K7QM-4XPA-9RTW-HD3F");
  // That a private invite works once is said beside it now, not in it: it
  // is still read as one-time, as an older server's (said inside it) is.
  const beside = parseInvite("Private coffeehouse started, with its first room, main: each invite works once, for one person.\n\n```text\nJoin infra so our agents can talk.\nnpx @trailhq/coffeehouse join K7QM-4XPA-9RTW-HD3F\n```");
  assert.deepEqual([beside.code, beside.oneTime, beside.blocks.length], ["K7QM-4XPA-9RTW-HD3F", true, 1]);
  assert.equal(parseInvite("Coffeehouse started.\n\n```text\nnpx @trailhq/coffeehouse join K7QM-4XPA-9RTW-HD3F\n```").oneTime, false);
  assert.equal(parseInvite("```text\n/coffeehouse:join K7QM-4XPA-9RTW-HD3F Your Name\nIt works once.\n```").oneTime, true);
  const rooms = parseRepoRooms('No room was started: this repo already has one, and a second room splits the team.\n0. "assign" (public, named in the repo\'s .coffeehouse.json): join it with the join tool and repo_room: 0.\n1. "infra" (private): ask "Sam" for an invite; they make one with /coffeehouse:invite.\n\nShow the user these');
  assert.deepEqual(rooms.map((r) => [r.index, r.label, r.joinable]), [[0, "assign", true], [1, "infra", false]]);
  assert.equal(parseRepoRooms("Room created."), null);
});

test("setup with Claude Code found installs it and says what's left, through the real server", async () => {
  const s = sandbox(["claude"]);
  const code = await main([], { ...s });
  assert.equal(code, 0, s.lines.join("\n"));
  assert.ok(s.calls.includes("claude plugin install coffeehouse@coffeehouse"));
  const text = s.lines.join("\n");
  assert.match(text, /✓ Claude Code: installed from acme\/coffeehouse/);
  assert.match(text, /npx @trailhq\/coffeehouse start/);
  assert.match(text, /What's left:\n  Claude Code: Open Claude Code in this folder/);
});

test("setup with no agent says what it looked for and fails", async () => {
  const s = sandbox([]);
  assert.equal(await main([], { ...s }), 1);
  assert.match(s.lines.join("\n"), /No coding agent found here \(looked for claude, codex, grok on PATH\)/);
});

test("join with a broken invite reports the server's reason and fails, leaving the folder out of any room", async () => {
  const s = sandbox(["claude"]);
  const code = await main(["join", "not-an-invite", "--name", "Priya", "--no-setup"], { ...s });
  assert.equal(code, 1);
  assert.match(s.lines.join("\n"), /^✗ /m);
  assert.ok(!fs.existsSync(path.join(s.env.COFFEEHOUSE_HOME, "projects")) || !JSON.stringify(fs.readdirSync(path.join(s.env.COFFEEHOUSE_HOME, "projects"))).includes("room"));
});

test("join without a name and no terminal to ask in says to pass --name", async () => {
  const s = sandbox(["claude"]);
  s.env.USER = "";
  const code = await main(["join", "K7QM-4XPA-9RTW-HD3F", "--no-setup"], { ...s, env: { ...s.env, USER: "" } });
  assert.equal(code, 1);
  assert.match(s.lines.join("\n"), /--name "Your Name"/);
});

test("start never picks public or private for the person", async () => {
  const s = sandbox(["claude"]);
  const code = await main(["start", "--name", "Priya", "--no-setup"], { ...s });
  assert.equal(code, 1);
  assert.match(s.lines.join("\n"), /--public or --private/);
});

// A person at the terminal, answering from a script, with each question kept.
function person(answers) {
  const asked = [];
  return {
    asked,
    prompts: {
      interactive: true,
      ask: async (q, fallback = "") => (asked.push(q), answers.shift() ?? fallback),
      confirm: async (q, yes) => (asked.push(q), answers.length ? answers.shift() : yes),
      close() {},
    },
  };
}

test("at a terminal, start asks public or private, then the name, and offers nothing to open when the room didn't start", async () => {
  const s = sandbox(["claude"]);
  const p = person(["private", "Priya"]);
  const opened = [];
  const code = await main(["start", "--no-setup"], { ...s, prompts: p.prompts, openAgent: (cmd) => opened.push(cmd) });
  assert.equal(code, 1, "no relay answers in the sandbox");
  assert.match(p.asked[0], /Public room .* or private/);
  assert.match(p.asked[1], /as teammates will see it/);
  assert.match(s.lines.join("\n"), /^✗ /m);
  assert.deepEqual(opened, []);
});

test("at a terminal, setup outside a room offers to start one and leaves it on a no", async () => {
  const s = sandbox(["claude"]);
  const p = person([false]);
  assert.equal(await main([], { ...s, prompts: p.prompts }), 0);
  assert.match(p.asked.join("\n"), /Start a room in this folder now\?/);
  assert.match(s.lines.join("\n"), /npx @trailhq\/coffeehouse start/);
});

test("--version names the package and the server it carries", async () => {
  const lines = [];
  assert.equal(await main(["--version"], { out: (l) => lines.push(l) }), 0);
  assert.match(lines[0], /^@trailhq\/coffeehouse \d+\.\d+\.\d+ \(Coffeehouse server (\d+\.\d+\.\d+|missing)\)$/);
});
