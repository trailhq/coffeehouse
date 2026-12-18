// tmux for review sessions, through one seam so tests can swap it out.
//
// Every call goes to Coffeehouse's own tmux server (`-L coffeehouse`), so it
// never sees, lists or kills the person's own tmux sessions. Arguments are
// passed as an array, never through a shell. Only Node built-ins.

import { spawnSync } from "node:child_process";

const SOCKET = ["-L", "coffeehouse"];

// What Claude Code asks the first time it is started in a folder.
export const TRUST_QUESTION = /trust this folder/i;

function defaultRunner(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: "utf8", timeout: 10_000 });
  if (r.error) throw r.error;
  return { code: r.status ?? 1, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}

// A runner that throws (no tmux installed) is a failed call.
function run(runner, args) {
  try {
    return runner("tmux", args);
  } catch (e) {
    return { code: 1, stdout: "", stderr: String(e?.message ?? e) };
  }
}

// A runner that uses another tmux server, for tests that start real sessions.
export const withSocket = (socket, runner = defaultRunner) => (cmd, args) =>
  runner(cmd, args[0] === "-L" ? ["-L", socket, ...args.slice(2)] : args);

// new-session -e needs tmux 3.2. "tmux 3.4", "tmux next-3.5" and "tmux 3.3a" are
// all seen; a version that can't be read is taken as new enough.
export function tmuxAvailable(runner = defaultRunner) {
  const r = run(runner, ["-V"]);
  if (r.code !== 0) return false;
  const m = /(\d+)\.(\d+)/.exec(r.stdout);
  if (!m) return true;
  return Number(m[1]) > 3 || (Number(m[1]) === 3 && Number(m[2]) >= 2);
}

// Starts `argv` in a detached session of its own. One call, so it is also the
// check that the name is free: a session by that name already there is
// "exists", and nothing was started.
export function startSession({ name, cwd, argv, env = {} }, runner = defaultRunner) {
  const envArgs = Object.entries(env).flatMap(([k, v]) => ["-e", `${k}=${v}`]);
  const r = run(runner, [...SOCKET, "new-session", "-d", "-s", name, "-c", cwd, ...envArgs, "--", ...argv]);
  if (r.code === 0) return "started";
  if (/duplicate session/i.test(r.stderr)) return "exists";
  return { error: r.stderr.trim() || `tmux exited ${r.code}` };
}

// Targets are exact (`=name`): tmux otherwise falls back to a prefix match, so
// the review of #1 would find, read and kill the one of #10.
export const sessionAlive = (name, runner = defaultRunner) => run(runner, [...SOCKET, "has-session", "-t", `=${name}`]).code === 0;

export function paneText(name, runner = defaultRunner) {
  const r = run(runner, [...SOCKET, "capture-pane", "-p", "-t", `=${name}:`]);
  return r.code === 0 ? r.stdout : "";
}

export function killSession(name, runner = defaultRunner) {
  run(runner, [...SOCKET, "kill-session", "-t", `=${name}`]);
}

// The names of the sessions on Coffeehouse's own server; none when it isn't
// running.
export function listSessions(runner = defaultRunner) {
  const r = run(runner, [...SOCKET, "ls", "-F", "#S"]);
  return r.code === 0 ? r.stdout.split("\n").map((s) => s.trim()).filter(Boolean) : [];
}

// The session by this exact name, as tmux's own id for it ("$3"), and the
// value of a variable it was started with (startSession's `env`; null when
// it has none): read through the id, so the session whose value was read is
// the one killSessionById then closes, even if another took the name since.
// Null when there is no such session.
export function sessionWith(name, variable, runner = defaultRunner) {
  const d = run(runner, [...SOCKET, "display-message", "-p", "-t", `=${name}:`, "#{session_id}"]);
  // tmux prints nothing, and says it went well, for a name it doesn't have.
  const sid = d.code === 0 ? d.stdout.trim() : "";
  if (!SESSION_ID.test(sid)) return null;
  const e = run(runner, [...SOCKET, "show-environment", "-t", sid, variable]);
  const line = e.code === 0 ? e.stdout.split("\n").find((l) => l.startsWith(`${variable}=`)) : undefined;
  return { sid, value: line === undefined ? null : line.slice(variable.length + 1) };
}

const SESSION_ID = /^\$\d+$/;

// Closes the session with this id (sessionWith), and nothing else.
export function killSessionById(sid, runner = defaultRunner) {
  if (SESSION_ID.test(String(sid))) run(runner, [...SOCKET, "kill-session", "-t", sid]);
}

// A variable a session was started with (startSession's `env`), or null: how
// Coffeehouse tells its own review session from another of the same name.
export function sessionVar(name, variable, runner = defaultRunner) {
  const r = run(runner, [...SOCKET, "show-environment", "-t", `=${name}`, variable]);
  if (r.code !== 0) return null;
  const line = r.stdout.split("\n").find((l) => l.startsWith(`${variable}=`));
  return line === undefined ? null : line.slice(variable.length + 1);
}
