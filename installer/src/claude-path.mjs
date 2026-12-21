// Where Claude Code's own command is. Someone who only uses the desktop app
// has no `claude` on PATH: the session that runs this names its own, and the
// app keeps a copy for each version it has had.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { claudeAppData, dirs } from "./existing.mjs";
import { findOnPath, isExecutable } from "./run.mjs";
import { compareVersions } from "./versions.mjs";

// <app data>/claude-code/<version>/[<build>/]claude.app/Contents/MacOS/claude
// on a Mac, and the command itself elsewhere.
const inApp = (platform) => (platform === "darwin" ? path.join("claude.app", "Contents", "MacOS", "claude") : platform === "win32" ? "claude.exe" : "claude");

function appCopy({ env, home, platform }) {
  const versions = dirs(path.join(claudeAppData(env, home, platform), "claude-code")).sort((a, b) => compareVersions(path.basename(b), path.basename(a)));
  for (const v of versions) {
    for (const dir of [v, ...dirs(v)]) {
      const file = path.join(dir, inApp(platform));
      if (isExecutable(file)) return file;
    }
  }
  return null;
}

// Its full path, or null.
export function claudePath(env = process.env, { home = os.homedir(), platform = process.platform } = {}) {
  const own = env.CLAUDE_CODE_EXECPATH?.trim();
  return findOnPath("claude", env) ?? (own && isExecutable(own) ? own : appCopy({ env, home, platform }));
}
