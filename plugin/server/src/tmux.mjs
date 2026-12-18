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

export const tmuxAvailable = (runner = defaultRunner) => run(runner, ["-V"]).code === 0;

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

export const sessionAlive = (name, runner = defaultRunner) => run(runner, [...SOCKET, "has-session", "-t", name]).code === 0;

export function paneText(name, runner = defaultRunner) {
  const r = run(runner, [...SOCKET, "capture-pane", "-p", "-t", name]);
  return r.code === 0 ? r.stdout : "";
}

export function killSession(name, runner = defaultRunner) {
  run(runner, [...SOCKET, "kill-session", "-t", name]);
}
