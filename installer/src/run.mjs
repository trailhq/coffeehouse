// Running the agents' own commands: never through a shell, always with a time
// limit, so a stuck agent CLI can't hang the setup.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

// Long enough for a marketplace add, which clones a repository.
export const COMMAND_TIMEOUT_MS = 120_000;

export function run(cmd, args, { env = process.env, cwd, timeout = COMMAND_TIMEOUT_MS } = {}) {
  const result = spawnSync(cmd, args, { env, cwd, encoding: "utf8", timeout, shell: false, windowsHide: true });
  const timedOut = result.error?.code === "ETIMEDOUT";
  return {
    ok: result.status === 0 && !result.error,
    code: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
    timedOut,
    error: result.error && !timedOut ? result.error.message : null,
  };
}

// The last meaningful line a failed command printed, for a one-line report.
export function lastLine(result) {
  if (result.timedOut) return "it didn't finish in time";
  if (result.error) return result.error;
  const lines = `${result.stderr}\n${result.stdout}`.split("\n").map((l) => l.trim()).filter(Boolean);
  return lines.at(-1) ?? `it exited with code ${result.code}`;
}

export function isExecutable(file) {
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

// The command's full path if it's on PATH, else null.
export function findOnPath(cmd, env = process.env) {
  const exts = process.platform === "win32" ? (env.PATHEXT ?? ".EXE;.CMD;.BAT").split(";") : [""];
  for (const dir of (env.PATH ?? "").split(path.delimiter).filter(Boolean)) {
    for (const ext of exts) {
      const full = path.join(dir, cmd + ext);
      if (isExecutable(full)) return full;
    }
  }
  return null;
}
