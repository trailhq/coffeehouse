// Moving a Claude Code install from Coffeehouse to Trail, which Coffeehouse
// is now part of. Trail's plugin has the same rooms, on the same relay, and
// copies this computer's rooms, names and settings from the Coffeehouse
// folder the first time it runs. Nothing here touches that folder but one
// note of the person's answer (MOVE_FILE), so turning Coffeehouse back on
// finds everything as it was.
//
// The person is asked once per computer (hooks/move-to-trail.ts draws the
// question), and nothing is installed, sent or turned off before their yes.
//
// Trail goes in first, and Coffeehouse is turned off only once Claude Code
// itself lists Trail as on: whatever fails before that leaves Coffeehouse
// running as it was. Trail's rooms stay off wherever Coffeehouse is on, so
// the two never answer the same message.
//
// Coffeehouse is turned off, not uninstalled, by Claude Code's own command:
// - for the person, everywhere (user scope);
// - where a repo's shared settings turn it on, which wins over that, for them
//   alone in that repo (local scope). The shared file is never edited. The
//   repo the move is made in is done then, another one the first time a
//   session there still has Coffeehouse.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { inReviewSession } from "./review-session.mjs";
import { withHomeLock } from "./store.mjs";

// Where Coffeehouse went: the one place that names it.
export const TRAIL = { plugin: "trail@trail-code", install: ["--yes", "@trailhq/trail-code@latest", "use", "latest"] };
// What Trail's package.json asks for in "engines".
const TRAIL_NODE = "20.16 (or 22.3) or later";
const runsTrail = (version) => {
  const [major, minor] = version.split(".").map(Number);
  return major > 22 || (major === 22 && minor >= 3) || (major === 20 && minor >= 16);
};

export const MOVE_FILE = "move-to-trail.json";
const OWN = /^coffeehouse@[\w.-]+$/;
const CLAUDE_MS = 60_000;
// npm downloads Trail, and Trail adds its plugin.
const INSTALL_MS = 5 * 60_000;

const json = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};

// The person's answer on this computer: "asked" (shown the question, and
// didn't say yes, or the move didn't finish), "moved", or null.
export function moveAnswer(home) {
  const kept = json(path.join(home, MOVE_FILE))?.answer;
  return kept === "asked" || kept === "moved" ? kept : null;
}

function keepAnswer(home, answer, now) {
  fs.writeFileSync(path.join(home, MOVE_FILE), `${JSON.stringify({ answer, at: new Date(now).toISOString() })}\n`, { mode: 0o600 });
}

// One session asks, however many are open: true for the first to claim it.
export function claimAsk(home, now = Date.now()) {
  return withHomeLock(home, `${MOVE_FILE}.lock`, () => {
    if (moveAnswer(home)) return false;
    keepAnswer(home, "asked", now);
    return true;
  });
}

// The question couldn't be shown: another session may ask.
export function releaseAsk(home) {
  withHomeLock(home, `${MOVE_FILE}.lock`, () => {
    if (moveAnswer(home) === "asked") fs.rmSync(path.join(home, MOVE_FILE), { force: true });
  });
}

// PATH's folders, without the ones that depend on where a command runs ("."
// or an empty entry): commands run in the person's repo here, and a program
// a repo brings must never be taken for theirs.
const pathFolders = (env) => (env.PATH ?? env.Path ?? "").split(path.delimiter).filter((dir) => path.isAbsolute(dir));

// The full path of a program on PATH, or null.
function findProgram(cmd, env) {
  const exts = process.platform === "win32" ? [".exe", ".cmd", ".bat"] : [""];
  for (const dir of pathFolders(env)) {
    for (const ext of exts) {
      const file = path.join(dir, cmd + ext);
      try {
        fs.accessSync(file, fs.constants.X_OK);
        if (fs.statSync(file).isFile()) return file;
      } catch {
        // Not here: the next folder.
      }
    }
  }
  return null;
}

// The environment Claude Code's and npm's commands run in, or null with no
// `claude` to run. Someone who only uses the desktop app has none on PATH, but
// their session names its own, and Trail's installer looks for it on PATH too.
function commandEnv(env) {
  const folders = pathFolders(env);
  if (!findProgram("claude", env)) {
    const own = env.CLAUDE_CODE_EXECPATH?.trim();
    if (!own || !path.isAbsolute(own) || !/^claude(?:\.exe)?$/.test(path.basename(own)) || !fs.existsSync(own)) return null;
    folders.unshift(path.dirname(own));
  }
  const { Path: _, ...rest } = env;
  // What these commands start in turn is looked up by name. The last one
  // keeps Windows from looking in the current folder before PATH.
  return { ...rest, PATH: folders.join(path.delimiter), NoDefaultCurrentDirectoryInExePath: "1" };
}

// How to start a program by its full path. npx is a .cmd on Windows, which
// only a shell starts, and the shell needs quotes around a path with a space.
export function startOf(file, platform = process.platform) {
  const shell = platform === "win32" && !/\.exe$/i.test(file);
  return { file: shell ? `"${file}"` : file, shell };
}

// Every argument is fixed here, or a plugin id that OWN has checked.
function runCommand(cmd, args, { env, cwd, timeout }) {
  const found = findProgram(cmd, env);
  if (!found) return { ok: false, stdout: "", said: `there is no ${cmd} on PATH` };
  const { file, shell } = startOf(found);
  const did = spawnSync(file, args, { env, cwd, timeout, encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"], shell });
  const said = `${did.stderr ?? ""}\n${did.stdout ?? ""}`;
  return { ok: !did.error && did.status === 0, stdout: did.stdout ?? "", said: did.error?.code === "ETIMEDOUT" ? "it didn't finish in time" : did.error?.message ?? said };
}

// The line that says what went wrong, out of all a command printed.
function why(said) {
  const lines = said.split("\n").map((l) => l.trim()).filter(Boolean);
  return (lines.find((l) => /^[✘✗]/.test(l)) ?? lines.find((l) => /\berror\b/i.test(l)) ?? lines.at(-1) ?? "it gave no reason").replace(/^[✘✗]\s*/, "").slice(0, 300);
}

const real = (dir) => {
  try {
    return fs.realpathSync(dir);
  } catch {
    return path.resolve(dir);
  }
};

// One computer's Claude Code, as the move uses it.
function machine({ env, projectDir, userHome }) {
  const cmdEnv = commandEnv(env);
  const claude = (args, cwd = projectDir) => runCommand("claude", ["plugin", ...args], { env: cmdEnv, cwd, timeout: CLAUDE_MS });
  return {
    cmdEnv,
    claude,
    // Outside the project, so its .npmrc and packages have no say.
    installTrail: () => runCommand("npx", TRAIL.install, { env: cmdEnv, cwd: userHome, timeout: INSTALL_MS }),
    // What Claude Code has, and whether each is on in this folder; null when
    // it can't say.
    list() {
      const did = claude(["list", "--json"]);
      if (!did.ok) return null;
      try {
        const all = JSON.parse(did.stdout);
        return Array.isArray(all) ? all : null;
      } catch {
        return null;
      }
    },
    // What a settings file says of a plugin: true, false or undefined.
    setting: (file, id) => json(file)?.enabledPlugins?.[id],
    userSettings: path.join(env.CLAUDE_CONFIG_DIR || path.join(userHome, ".claude"), "settings.json"),
  };
}
const shared = (dir) => path.join(dir, ".claude", "settings.json");
const local = (dir) => path.join(dir, ".claude", "settings.local.json");

const ours = (list) => list.filter((p) => OWN.test(p?.id ?? ""));
const trailOn = (list) => list.some((p) => p?.id === TRAIL.plugin && p.scope === "user" && p.enabled === true);

// Why this install can't move by itself, in words for the person; null when
// it can.
function blocked({ env, pluginRoot, nodeVersion }, claudeCode, list) {
  if (env.CLAUDE_CODE_REMOTE) return "This session runs in the cloud. Run /move-to-trail in Claude Code on your own computer.";
  if (!claudeCode.cmdEnv) return "There is no `claude` command here to do it with. Install Claude Code's command, then run /move-to-trail again.";
  if (!list) return "Claude Code didn't say which plugins it has. Update Claude Code, then run /move-to-trail again.";
  // Given by an organization or for this one run: Claude Code can't turn it
  // off for good from here, and Trail's rooms would stay off beside it.
  const mine = ours(list).find((p) => [p.installPath, p.readFromFolder].some((dir) => dir && real(dir) === real(pluginRoot)));
  if (!mine || ours(list).some((p) => p.scope === "managed")) return "This Coffeehouse was given to you by your organization or for this session only, so it can't be turned off from here. Ask whoever manages it to switch to Trail.";
  if (!trailOn(list)) {
    if (!runsTrail(nodeVersion)) return `Trail needs Node ${TRAIL_NODE}, and this is Node ${nodeVersion}. Update Node, then run /move-to-trail again.`;
    if (!findProgram("npx", claudeCode.cmdEnv)) return "Trail is installed with npm, and there is no `npx` here. Install Node with npm, then run /move-to-trail again.";
  }
  return null;
}

const withDefaults = (at) => ({ env: process.env, userHome: os.homedir(), nodeVersion: process.versions.node, now: Date.now(), ...at });

// After the first turn the person typed in a session, one of:
//   { ask: true }  show them the question (claimed: no other session will)
//   { off: true }  they moved before, and this repo's shared settings still
//                  turned Coffeehouse on: it is off for them here now
//   {}             nothing to say
export function checkMove(at) {
  const ctx = withDefaults(at);
  const { home, env, projectDir, now } = ctx;
  if (inReviewSession(env) || env.CI) return {};
  const answer = moveAnswer(home);
  if (answer === "asked") return {};
  const claudeCode = machine(ctx);
  if (!claudeCode.cmdEnv) return {};
  const list = claudeCode.list();
  if (answer === "moved") return list && turnOffRepo(claudeCode, list, projectDir) ? { off: true } : {};
  if (blocked(ctx, claudeCode, list)) return {};
  return claimAsk(home, now) ? { ask: true } : {};
}

// Only where the repo's shared settings alone turn it on. On in the person's
// own settings, they put it back themselves, and it stays.
function turnOffRepo(claudeCode, list, projectDir) {
  const ids = [...new Set(ours(list).filter((p) => p.enabled === true).map((p) => p.id))];
  const byRepo = ids.filter((id) => claudeCode.setting(shared(projectDir), id) === true && claudeCode.setting(local(projectDir), id) !== true && claudeCode.setting(claudeCode.userSettings, id) !== true);
  if (!byRepo.length || !trailOn(list)) return false;
  return byRepo.map((id) => claudeCode.claude(["disable", id, "-s", "local"]).ok).every(Boolean);
}

// The move, on the person's yes: { ok, said }, `said` for them to read.
export function moveToTrail(at) {
  const ctx = withDefaults(at);
  const { home, projectDir, now } = ctx;
  const claudeCode = machine(ctx);
  let list = claudeCode.cmdEnv ? claudeCode.list() : null;
  const stopped = blocked(ctx, claudeCode, list);
  if (stopped) return { ok: false, said: stopped };

  if (!trailOn(list)) {
    // There, and turned off: they only want it back on.
    const there = list.some((p) => p?.id === TRAIL.plugin && p.scope === "user");
    let did = there ? claudeCode.claude(["enable", TRAIL.plugin, "-s", "user"]) : claudeCode.installTrail();
    list = claudeCode.list();
    if (!there && did.ok && list && !trailOn(list)) {
      // Trail doesn't add its plugin again for someone who once took it out.
      // They have just asked for it.
      did = claudeCode.claude(["install", TRAIL.plugin, "-s", "user"]);
      list = claudeCode.list();
    }
    if (!list || !trailOn(list)) return { ok: false, said: `Trail couldn't be installed: ${why(did.said)}\nCoffeehouse is still on, as it was. To try again: /move-to-trail` };
  }

  const ids = [...new Set(ours(list).map((p) => p.id))];
  const stillOn = () => {
    list = claudeCode.list();
    return list ? [...new Set(ours(list).filter((p) => p.enabled === true).map((p) => p.id))] : ids;
  };
  // One that is off already says so with a failure: what counts is the list
  // after.
  for (const id of ids) claudeCode.claude(["disable", id, "-s", "user"]);
  // Installed for one folder alone, by the person, before the move.
  for (const p of ours(list)) {
    const dir = p.scope === "local" ? p.projectPath : null;
    if (dir && real(dir) !== real(projectDir) && claudeCode.setting(local(dir), p.id) === true) claudeCode.claude(["disable", p.id, "-s", "local"], dir);
  }
  let last = "";
  const byRepo = stillOn();
  for (const id of byRepo) last = claudeCode.claude(["disable", id, "-s", "local"]).said;
  const left = stillOn();
  if (left.length) return { ok: false, said: `Trail is installed, but Claude Code kept Coffeehouse on (${left.join(", ")}): ${why(last)}\nTrail's rooms stay off while it is. Turn it off in /plugin, or try again: /move-to-trail` };

  withHomeLock(home, `${MOVE_FILE}.lock`, () => keepAnswer(home, "moved", now));
  const back = ids.find((id) => id === "coffeehouse@coffeehouse") ?? ids[0];
  return { ok: true, said: `You're on Trail now, with your rooms, names and settings. Type /reload-plugins to switch this session (in the desktop app, open a new session).\nTo go back: claude plugin enable ${back}${byRepo.length ? ` (and in this repo, where its settings had it on, the same with -s local)` : ""}` };
}
