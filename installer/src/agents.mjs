// Setting Coffeehouse up in each coding agent, with that agent's own plugin
// commands: the README's steps, run for the person. Each setup returns
// { status, detail, next } where status is installed, updated, skipped or
// failed, and next is what the person still does in that agent.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { findOnPath, lastLine, run as defaultRun } from "./run.mjs";
import { atLeast } from "./versions.mjs";
import { ORG_LIBRARY, orgLibraryCopy, sourceWords } from "./existing.mjs";

export const PLUGIN = "coffeehouse";
export const MARKETPLACE = "coffeehouse";
export const PLUGIN_ID = `${PLUGIN}@${MARKETPLACE}`;

// The GitHub repository the plugin's marketplace lives in, "owner/name":
// COFFEEHOUSE_MARKETPLACE, else the repository the bundled server's package
// names, so another team's build installs from its own repository.
export function marketplaceSource(env, serverPackage) {
  const own = env.COFFEEHOUSE_MARKETPLACE?.trim();
  if (own) return own;
  let url = null;
  try {
    const { repository } = JSON.parse(fs.readFileSync(serverPackage, "utf8"));
    url = typeof repository === "string" ? repository : repository?.url;
  } catch {
    // no package
  }
  return /github\.com[/:]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(url ?? "")?.[1] ?? null;
}

// Where Coffeehouse keeps rooms, which every copy of it reads (store.mjs).
export function coffeehouseHome(env, home = os.homedir()) {
  if (env.COFFEEHOUSE_HOME?.trim()) return env.COFFEEHOUSE_HOME.trim();
  const current = path.join(home, ".coffeehouse");
  const old = path.join(home, ".unpair");
  return !fs.existsSync(current) && fs.existsSync(old) ? old : current;
}

const ROOM_OPENS = "The room opens beside the chat in the desktop app; in a terminal, type /house.";

// What Claude Code has installed: [{ id, version, scope, enabled }], one for
// each place it is installed for (the person, or a project).
function claudePlugins(run) {
  const listed = run("claude", ["plugin", "list", "--json"]);
  if (listed.ok) {
    try {
      return JSON.parse(listed.stdout).filter((p) => typeof p?.id === "string");
    } catch {
      // older Claude Code: read the text list below
    }
  }
  const text = run("claude", ["plugin", "list"]);
  return [...`${text.stdout}`.matchAll(/\b(coffeehouse@[\w.-]+)/g)].map((m) => ({ id: m[1] }));
}

export const claudeCode = {
  id: "claude",
  name: "Claude Code",
  cmd: "claude",
  // `wanted`: the version to have. One at it or past it, on for this person
  // in every folder, is left as it is.
  async setup({ run = defaultRun, source, force, home, appData, wanted }) {
    const plugins = claudePlugins(run);
    const own = plugins.filter((p) => p.id === PLUGIN_ID);
    if (own.length) {
      const current = own.find((p) => (p.scope ?? "user") === "user" && p.enabled !== false && atLeast(p.version, wanted));
      if (current) return { status: "current", detail: `already up to date (${current.version})`, version: current.version, next: [`Open Claude Code in this folder. ${ROOM_OPENS}`] };
      const steps = [
        ["plugin", "marketplace", "update", MARKETPLACE],
        ["plugin", "update", PLUGIN_ID],
      ];
      for (const args of steps) {
        const r = run("claude", args);
        if (!r.ok) return { status: "failed", detail: `\`claude ${args.join(" ")}\` failed: ${lastLine(r)}` };
      }
      return { status: "updated", detail: "updated to the latest release", next: [`Open Claude Code in this folder (if it's already open, type /reload-plugins there). ${ROOM_OPENS}`] };
    }
    const found = plugins.find((p) => p.id.startsWith(`${PLUGIN}@`));
    const other = found?.id;
    const library = other ? null : orgLibraryCopy({ home, appData });
    if (!force && (other || library)) {
      const from = sourceWords(other ? other.split("@")[1] : ORG_LIBRARY);
      const has = library?.version ?? found?.version ?? null;
      const version = library?.version ? ` (${library.version})` : "";
      return {
        status: "skipped",
        version: has,
        organization: Boolean(library) || other?.split("@")[1] === ORG_LIBRARY,
        detail: `already installed from ${from}${version}, and a second copy would clash`,
        next: [`Open Claude Code in this folder. ${ROOM_OPENS}`],
      };
    }
    if (!source) return { status: "failed", detail: "this build doesn't name the GitHub repository to install from; set COFFEEHOUSE_MARKETPLACE to owner/name" };
    const markets = run("claude", ["plugin", "marketplace", "list", "--json"]);
    let names = [];
    try {
      names = JSON.parse(markets.stdout).map((m) => m.name);
    } catch {
      names = [...`${markets.stdout}`.matchAll(/^\s*❯?\s*([\w.-]+)\s*$/gm)].map((m) => m[1]);
    }
    if (!names.includes(MARKETPLACE)) {
      const r = run("claude", ["plugin", "marketplace", "add", source]);
      if (!r.ok) return { status: "failed", detail: `\`claude plugin marketplace add ${source}\` failed: ${lastLine(r)}` };
    }
    const r = run("claude", ["plugin", "install", PLUGIN_ID]);
    if (!r.ok) return { status: "failed", detail: `\`claude plugin install ${PLUGIN_ID}\` failed: ${lastLine(r)}` };
    return { status: "installed", detail: `installed from ${source}`, next: [`Open Claude Code in this folder (if it's already open, type /reload-plugins there). ${ROOM_OPENS}`] };
  },
};

export const codex = {
  id: "codex",
  name: "Codex",
  cmd: "codex",
  async setup({ run = defaultRun, source, confirm }) {
    if (!source) return { status: "failed", detail: "this build doesn't name the GitHub repository to install from; set COFFEEHOUSE_MARKETPLACE to owner/name" };
    const markets = run("codex", ["plugin", "marketplace", "list"]);
    const had = new RegExp(`^${MARKETPLACE}\\s`, "m").test(markets.stdout);
    if (!had) {
      const r = run("codex", ["plugin", "marketplace", "add", source]);
      if (!r.ok) return { status: "failed", detail: `\`codex plugin marketplace add ${source}\` failed: ${lastLine(r)}` };
    } else {
      // A Git marketplace is a snapshot: refresh it so the add below gets the
      // latest release. A local one has nothing to refresh.
      run("codex", ["plugin", "marketplace", "upgrade", MARKETPLACE]);
    }
    const add = run("codex", ["plugin", "add", PLUGIN_ID]);
    if (!add.ok) return { status: "failed", detail: `\`codex plugin add ${PLUGIN_ID}\` failed: ${lastLine(add)}` };
    const next = [];
    const statusLine = run("codex", ["features", "enable", "tui_extensions_statusline"]);
    if (!statusLine.ok) next.push("Turn on Custom status line in Codex's /experimental.");
    // The daemon serves every Codex window, so restarting it is the person's call.
    const restarted = (await confirm?.("Restart Codex's background server now, so it loads Coffeehouse? Quit Codex first.", true)) && run("codex", ["app-server", "daemon", "restart"]).ok;
    next.push(
      restarted ? "Open Codex again in this folder." : "Quit Codex, run `codex app-server daemon restart`, and open Codex again in this folder.",
      "Trust Coffeehouse's hooks in /hooks (Codex asks you, not this command), then pick Coffeehouse in /statusline.",
    );
    return { status: had ? "updated" : "installed", detail: had ? "updated to the latest release" : `installed from ${source}`, next };
  },
};

export const STATUS_LINE_TABLE = (home) => `\n[ui.status_line]\ntype = "command"\ncommand = "${path.join(home, "status-line.mjs")}"\nrefresh_interval = 5\n`;

export const grok = {
  id: "grok",
  name: "Grok Build",
  cmd: "grok",
  async setup({ run = defaultRun, source, trust, confirm, env, home }) {
    if (!source) return { status: "failed", detail: "this build doesn't name the GitHub repository to install from; set COFFEEHOUSE_MARKETPLACE to owner/name" };
    const target = `${source}#plugin`;
    // Grok asks the person to trust a plugin before it runs its hooks and
    // server. Only the person answers that: --trust, or a yes typed here.
    const yes = trust || (await confirm?.("Grok Build runs a plugin's hooks and server only once you trust it. Trust Coffeehouse and install it in Grok Build?", false));
    if (!yes) {
      return { status: "skipped", detail: "needs your yes to trust it", next: [`To add it, run \`grok plugin install ${target} --trust\`, then quit Grok and open it again here.`] };
    }
    const r = run("grok", ["plugin", "install", target, "--trust"]);
    if (!r.ok) return { status: "failed", detail: `\`grok plugin install ${target}\` failed: ${lastLine(r)}` };
    const next = [];
    const config = path.join(home, ".grok", "config.toml");
    const chHome = coffeehouseHome(env, home);
    let text = "";
    try {
      text = fs.readFileSync(config, "utf8");
    } catch {
      // no config yet
    }
    if (/^\s*\[ui\.status_line\]/m.test(text)) {
      next.push(`Your Grok config already has a status line. To show the room there, set its command to "${path.join(chHome, "status-line.mjs")}" in ${config}.`);
    } else {
      fs.mkdirSync(path.dirname(config), { recursive: true });
      fs.appendFileSync(config, STATUS_LINE_TABLE(chHome));
    }
    next.push("Quit Grok and open it again in this folder.");
    return { status: "installed", detail: `installed from ${source}`, next };
  },
};

export const AGENTS = [claudeCode, codex, grok];

// The agents whose command is on PATH, in AGENTS order.
export function foundAgents(env = process.env, agents = AGENTS) {
  return agents.filter((a) => findOnPath(a.cmd, env));
}
