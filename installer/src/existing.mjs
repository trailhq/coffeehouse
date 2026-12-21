// A Coffeehouse that Claude Code got some other way, which a second copy
// would clash with (every message announced twice). The CLI's own list shows
// marketplace installs; an organization's plugin library on claude.ai doesn't
// show there, so it is found where Claude Code puts it, by the same marks the
// plugin uses to tell such a copy (plugin/server/src/store.mjs, installSource).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const ORG_LIBRARY = "claudeai-organization-library";

// Where the Claude desktop app keeps its data on this platform.
export function claudeAppData(env = process.env, home = os.homedir(), platform = process.platform) {
  if (platform === "darwin") return path.join(home, "Library", "Application Support", "Claude");
  if (platform === "win32") return path.join(env.APPDATA ?? path.join(home, "AppData", "Roaming"), "Claude");
  return path.join(env.XDG_CONFIG_HOME ?? path.join(home, ".config"), "Claude");
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

export function dirs(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => path.join(dir, d.name));
  } catch {
    return [];
  }
}

// { source, version } for an org-library copy on this machine, else null.
export function orgLibraryCopy({ home = os.homedir(), appData = claudeAppData(process.env, home) } = {}) {
  // The CLI syncs the library into ~/.claude/plugins/synced/<bucket>/<plugin>/.
  for (const bucket of dirs(path.join(home, ".claude", "plugins", "synced"))) {
    const manifest = readJson(path.join(bucket, "coffeehouse", ".claude-plugin", "plugin.json"));
    if (manifest) return { source: "library", version: manifest.version ?? null };
  }
  // The desktop app unpacks it into a session's rpm/plugin_<id>/ folder.
  for (const a of dirs(path.join(appData, "local-agent-mode-sessions"))) {
    for (const b of dirs(a)) {
      for (const plugin of dirs(path.join(b, "rpm"))) {
        const manifest = readJson(path.join(plugin, ".claude-plugin", "plugin.json"));
        if (manifest?.name === "coffeehouse") return { source: "library", version: manifest.version ?? null };
      }
    }
  }
  return null;
}

// How a marketplace name reads to a person.
export function sourceWords(marketplace) {
  return marketplace === ORG_LIBRARY || marketplace === "library" ? "your organization's plugin library on claude.ai" : `the "${marketplace}" marketplace`;
}
