// `coffeehouse [setup | join [invite] | start]`: set Coffeehouse up in every
// coding agent here, then join or start this folder's room through the
// bundled server, and say what's left to do in each agent.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AGENTS, claudeCode, foundAgents, marketplaceSource } from "./agents.mjs";
import { claudePath } from "./claude-path.mjs";
import { claudeAppData } from "./existing.mjs";
import { NAME_RULE, PACKAGE_ROOT, Room, cleanName } from "./room.mjs";
import { findOnPath, run as runCommand } from "./run.mjs";
import { compareVersions } from "./versions.mjs";

const PKG = JSON.parse(fs.readFileSync(path.join(PACKAGE_ROOT, "package.json"), "utf8"));
const SERVER_PACKAGE = path.join(PACKAGE_ROOT, "server", "package.json");
const NPX = `npx ${PKG.name}`;
// The first release whose plugin can visit a shared session.
const VISITS_SINCE = "0.1.76";
const MARK = { installed: "✓", updated: "✓", current: "✓", skipped: "–", failed: "✗" };

export const HELP = `Coffeehouse: a room inside your coding agents.

  ${NPX}                 set it up in every agent on this machine
  ${NPX} join <code>     set up, then join a room from an invite
  ${NPX} join            set up, then join the room this repo publishes
  ${NPX} start           set up, then start a room here and get an invite

Options
  --name <name>     the name teammates see (asked if left out)
  --public          with start: one invite that keeps working
  --private         with start: a new invite per person, each used once
  --trust           you trust Coffeehouse in Grok Build (it asks otherwise)
  --no-setup        only join or start; leave the agents as they are
  --no-open         don't offer to open your agent afterwards
  --force           install in Claude Code even if another copy is there
  -v, --version     print the version
`;

export function parseArgs(argv) {
  const flags = { name: null, public: false, private: false, trust: false, setup: true, open: true, force: false, help: false, version: false };
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--name") flags.name = argv[++i] ?? "";
    else if (a.startsWith("--name=")) flags.name = a.slice(7);
    else if (a === "--public") flags.public = true;
    else if (a === "--private") flags.private = true;
    else if (a === "--trust") flags.trust = true;
    else if (a === "--no-setup") flags.setup = false;
    else if (a === "--no-open") flags.open = false;
    else if (a === "--force") flags.force = true;
    else if (a === "-h" || a === "--help" || a === "help") flags.help = true;
    else if (a === "-v" || a === "--version" || a === "version") flags.version = true;
    else if (a.startsWith("-")) throw new Error(`unknown option ${a}; see ${NPX} --help`);
    else rest.push(a);
  }
  const command = rest[0] ?? "setup";
  if (!["setup", "join", "start"].includes(command)) throw new Error(`unknown command "${command}"; see ${NPX} --help`);
  if (flags.public && flags.private) throw new Error("choose --public or --private, not both");
  return { command, invite: command === "join" ? (rest[1] ?? null) : null, flags };
}

function gitName(cwd, env) {
  const r = runCommand("git", ["config", "user.name"], { cwd, env, timeout: 3000 });
  return r.ok ? cleanName(r.stdout) : null;
}

async function chooseName({ flags, prompts, cwd, env, out }) {
  if (flags.name !== null) {
    if (NAME_RULE.test(flags.name.trim())) return flags.name.trim();
    out(`✗ "${flags.name}" can't be a room name: use 1 to 32 letters (A to Z), digits, spaces or . ' _ -`);
    return null;
  }
  const suggested = gitName(cwd, env) ?? cleanName(env.USER ?? env.USERNAME) ?? "";
  for (let tries = 0; tries < 3; tries++) {
    const name = await prompts.ask("Your name, as teammates will see it", suggested);
    if (NAME_RULE.test(name)) return name;
    if (!prompts.interactive) break;
    out("  Use 1 to 32 letters (A to Z), digits, spaces or . ' _ -");
  }
  out(`✗ No name to join with. Run it again with --name "Your Name".`);
  return null;
}

// The coffeehouse's name when this folder knows one. A room id means
// nothing to a person, so without a name it's just "the coffeehouse".
function roomWords(st) {
  return st.label ? `the "${st.label}" coffeehouse` : "the coffeehouse";
}

// The server's refusals are written for an agent ("Ask the user for
// another name…"); a person at the terminal gets them in their own words.
function personWords(text, name) {
  const first = text.split("\n")[0];
  if (/already taken/i.test(first)) return `"${name}" is already taken in this coffeehouse. Pick another name.`;
  return first.replace(/\s*Ask the user[^.]*\.?/i, "").trim();
}

async function doJoin({ room, invite, flags, prompts, cwd, env, out }) {
  let name = await chooseName({ flags, prompts, cwd, env, out });
  for (let tries = 0; name && tries < 3; tries++) {
    const res = invite ? await room.join({ invite, name }) : await room.join({ repoRoom: 0, name });
    if (res.ok) {
      const st = await room.status();
      out(`✓ You joined ${st.inRoom ? roomWords(st) : "the coffeehouse"} as ${name}.${st.connected ? ` ${st.connected}` : ""}`);
      return true;
    }
    out(`✗ ${personWords(res.text, name)}`);
    // A name someone else has: ask for another, as the agents do.
    if (!prompts.interactive || flags.name !== null || !/name/i.test(res.text)) return false;
    name = await prompts.ask("Another name");
    if (!NAME_RULE.test(name)) return false;
  }
  return false;
}

// A shared session's code: Claude Code alone is set up, the visit is saved for
// the next session that opens, and nothing is asked but a name nobody here
// has given yet. The folder doesn't matter, nor a coffeehouse it is in.
async function visitShare({ room, share, invite, flags, prompts, cwd, env, out, setupClaude }) {
  const host = share.by ?? "a teammate";
  let has = { status: "current" };
  if (flags.setup) {
    has = await setupClaude();
    if (!has) {
      out("✗ Claude Code wasn't found here. Install it (https://claude.com/claude-code), then run this again.");
      return false;
    }
    if (has.status === "failed") return false;
    if (has.organization && has.version && compareVersions(has.version, VISITS_SINCE) < 0) {
      out(`✗ Your organization installed Coffeehouse ${has.version}, which is too old for this. Ask whoever runs your Claude plugins to update it.`);
      return false;
    }
  }
  let name = flags.name === null && share.name ? share.name : await chooseName({ flags, prompts, cwd, env, out });
  for (let tries = 0; name && tries < 3; tries++) {
    const res = await room.join({ invite, name });
    if (res.ok) {
      const left = /The shared session ends in ([^.]+)\./.exec(res.text)?.[1];
      out(`✓ ${res.text.split("\n")[0]}${left ? ` It closes in ${left}.` : ""}`);
      const fresh = has.status === "installed" || has.status === "updated";
      out(fresh ? `Open a new Claude session, in any folder: it connects to ${host}'s session by itself.` : `Type /coffeehouse:join ${invite} in a Claude session, or open a new one.`);
      return true;
    }
    if (!/already taken/i.test(res.text)) {
      out(`✗ ${personWords(res.text, name)}`);
      return false;
    }
    const again = prompts.interactive && flags.name === null;
    out(`✗ "${name}" is already taken there.${again ? "" : " Run it again with --name and another name."}`);
    if (!again) return false;
    name = await prompts.ask("Another name");
    if (!NAME_RULE.test(name)) return false;
  }
  return false;
}

async function doStart({ room, flags, prompts, cwd, env, out }) {
  let visibility = flags.public ? "public" : flags.private ? "private" : null;
  if (!visibility && prompts.interactive) {
    const answer = (await prompts.ask("Public room (one invite that keeps working) or private (one invite per person, used once)? public/private", "")).toLowerCase();
    visibility = answer.startsWith("pr") ? "private" : answer.startsWith("pu") ? "public" : null;
  }
  if (!visibility) {
    out("✗ Choose the kind of room: run it again with --public or --private.");
    return false;
  }
  const name = await chooseName({ flags, prompts, cwd, env, out });
  if (!name) return false;
  const res = await room.start({ name, visibility });
  if (res.repoRooms) {
    out("– No room started: this repo already has one, and a second room splits the team.");
    for (const r of res.repoRooms) out(`    ${r.label} (${r.detail})${r.joinable ? "" : `: private, ask ${r.ask ?? "someone in it"} for an invite`}`);
    const first = res.repoRooms.find((r) => r.joinable);
    if (first && (await prompts.confirm(`Join "${first.label}" as ${name}?`, true))) {
      const joined = await room.join({ repoRoom: first.index, name });
      out(joined.ok ? `✓ Joined "${first.label}" as ${name}.` : `✗ ${joined.text.split("\n")[0]}`);
      return joined.ok;
    }
    out(`  Join it with \`${NPX} join\`, or start a separate room from Claude Code with /coffeehouse:start.`);
    return false;
  }
  if (!res.ok) {
    out(`✗ ${res.text.split("\n")[0]}`);
    return false;
  }
  out(`✓ Started a ${visibility} room as ${name}. Send this to a teammate in a direct message${res.invite.oneTime ? " (it works once, for one person, within 12 hours)" : " (anyone who has it can read the room)"}:`);
  for (const block of res.invite.blocks) out(`\n${block.replace(/^/gm, "    ")}`);
  if (res.invite.code) out(`\n  Or one line sets everything up: ${NPX} join ${res.invite.code}`);
  return true;
}

// Nobody at the terminal: every question gets its default, every yes is a no.
const NO_TERMINAL = { interactive: false, ask: async (_q, fallback = "") => fallback, confirm: async () => false, close() {} };

export async function main(argv, { env = process.env, cwd = process.cwd(), out = console.log, prompts = NO_TERMINAL, run = runCommand, home = os.homedir(), openAgent, openRoom = (o) => new Room(o) } = {}) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (err) {
    out(`✗ ${err.message}`);
    return 2;
  }
  const { command, invite, flags } = args;
  if (flags.help) {
    out(HELP);
    return 0;
  }
  if (flags.version) {
    const server = (() => {
      try {
        return JSON.parse(fs.readFileSync(SERVER_PACKAGE, "utf8")).version;
      } catch {
        return "missing";
      }
    })();
    out(`${PKG.name} ${PKG.version} (Coffeehouse server ${server})`);
    return 0;
  }

  let failed = false;
  const done = [];
  const source = marketplaceSource(env, SERVER_PACKAGE);
  // `bin`: where the agent's command is, when it isn't on PATH.
  const setUp = async (agent, bin = agent.cmd) => {
    out(`· ${agent.name}…`);
    const runIn = (cmd, a, opts = {}) => run(cmd === agent.cmd ? bin : cmd, a, { env, ...opts });
    let result;
    try {
      result = await agent.setup({ run: runIn, source, force: flags.force, trust: flags.trust, confirm: prompts.confirm, env, home, appData: claudeAppData(env, home), wanted: PKG.version });
    } catch (err) {
      result = { status: "failed", detail: err.message };
    }
    out(`${MARK[result.status]} ${agent.name}: ${result.detail}`);
    return result;
  };
  const roomHere = () => openRoom({ projectDir: cwd, env, clientVersion: PKG.version });

  let room = null;
  if (command === "join" && invite) {
    let opened = { share: false };
    try {
      room = roomHere();
      opened = await room.peek(invite);
      if (opened.share || opened.over) {
        if (opened.over) {
          out(`✗ ${opened.over[0].toUpperCase()}${opened.over.slice(1)}. Ask whoever sent the link for a new one.`);
          return 1;
        }
        const setupClaude = async () => {
          const bin = findOnPath(claudeCode.cmd, env) ? claudeCode.cmd : claudePath(env, { home });
          return bin ? setUp(claudeCode, bin) : null;
        };
        return (await visitShare({ room, share: opened, invite, flags, prompts, cwd, env, out, setupClaude })) ? 0 : 1;
      }
    } catch (err) {
      // Not looked at: an ordinary join below says what is wrong.
      if (opened.share) {
        out(`✗ ${err.message}`);
        return 1;
      }
    } finally {
      if (opened.share || opened.over) {
        await room?.close();
        prompts.close();
      }
    }
  }

  if (flags.setup) {
    const agents = foundAgents(env, AGENTS);
    if (!agents.length) {
      out(`– No coding agent found here (looked for ${AGENTS.map((a) => a.cmd).join(", ")} on PATH). Install one, then run this again.`);
      if (command === "setup") return 1;
    }
    for (const agent of agents) {
      const result = await setUp(agent);
      if (result.status === "failed") failed = true;
      else done.push({ agent, ...result });
    }
  }

  let inRoom = false;
  try {
    room ??= roomHere();
    const st = await room.status();
    if (st.inRoom && command !== "setup") {
      out(`– This folder is already in ${roomWords(st)} as ${st.name}. To join another, leave this one in your agent first.`);
      inRoom = true;
    } else if (command === "join") {
      inRoom = await doJoin({ room, invite, flags, prompts, cwd, env, out });
      failed ||= !inRoom;
    } else if (command === "start") {
      inRoom = await doStart({ room, flags, prompts, cwd, env, out });
      failed ||= !inRoom;
    } else if (st.inRoom) {
      out(`✓ This folder is in ${roomWords(st)} as ${st.name}.`);
      inRoom = true;
    } else if (await prompts.confirm("Start a room in this folder now?", false)) {
      inRoom = await doStart({ room, flags, prompts, cwd, env, out });
    } else {
      out(`  Start a room with \`${NPX} start\`, or join one with \`${NPX} join <code>\`.`);
    }
  } catch (err) {
    out(`✗ ${err.message}`);
    failed = true;
  } finally {
    await room?.close();
  }

  const steps = done.filter((d) => d.next?.length);
  if (steps.length) {
    out("\nWhat's left:");
    for (const d of steps) for (const line of d.next) out(`  ${d.agent.name}: ${line}`);
  }

  const first = done.find((d) => d.status !== "failed");
  if (inRoom && first && flags.open && (await prompts.confirm(`Open ${first.agent.name} here now?`, true))) {
    prompts.close();
    (openAgent ?? ((cmd) => spawnSync(cmd, [], { stdio: "inherit", cwd, env })))(first.agent.cmd);
  }
  prompts.close();
  return failed ? 1 : 0;
}
