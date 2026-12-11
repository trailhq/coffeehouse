// The install id: how a relay that counts usage can tell the same person came
// back, without knowing who they are.
//
// One random secret per Coffeehouse folder, made on the first run and never
// changed, kept in install.json with when it was made and the time zone it
// was made in: install_init's event_timestamp and event_timezone. Every
// agent that reads the folder (Claude Code, Codex, Grok Build, the npx
// installer) is the same install, under any name and in any room. The secret
// never leaves the machine: each relay is sent its own hash of it ("1." and
// 22 characters), so two relays can't match their ids, and nothing in it
// comes from the machine (no hardware id, no hostname).

import { createHmac, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { isClaudeCode, plainClient } from "./agent.mjs";

export const INSTALL_FILE = "install.json";

const SECRET = /^[A-Za-z0-9_-]{43}$/;

// The machine's time zone, as a name such as America/Los_Angeles.
export function currentTimezone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

// This folder's install, made if there is none yet: { secret, createdAt,
// timezone }. Null when install.json is there but can't be read: it is never
// replaced, since a new secret would make the same person look new. Agents
// starting at once all end up with the one install: the file is only ever
// created where none exists, and appears whole.
export function readInstall(home, { now = Date.now(), timezone = currentTimezone() } = {}) {
  const file = path.join(home, INSTALL_FILE);
  const existing = readFile(file);
  if (existing !== undefined) return existing;
  const made = { v: 1, secret: randomBytes(32).toString("base64url"), created_at: new Date(oldestOwnMessage(home) ?? now).toISOString(), timezone };
  try {
    fs.mkdirSync(home, { recursive: true, mode: 0o700 });
    publish(file, JSON.stringify(made));
  } catch (err) {
    if (err.code === "EEXIST") return readFile(file) ?? null;
    return null;
  }
  return { secret: made.secret, createdAt: made.created_at, timezone: made.timezone };
}

// Puts `text` at `file` only if nothing is there yet, whole: written under a
// name of its own first, then linked into place, which fails if another
// agent got there first. So no one ever reads a half-written install. Where
// the file system has no links, created in place instead.
function publish(file, text) {
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString("hex")}`;
  fs.writeFileSync(tmp, text, { flag: "wx", mode: 0o600 });
  try {
    fs.linkSync(tmp, file);
  } catch (err) {
    if (err.code === "EEXIST") throw err;
    fs.writeFileSync(file, text, { flag: "wx", mode: 0o600 });
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

// The install as stored; null when it's there but unreadable or malformed,
// undefined when there's no file at all.
function readFile(file) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (err) {
    return err.code === "ENOENT" ? undefined : null;
  }
  try {
    const { secret, created_at: createdAt, timezone } = JSON.parse(text);
    if (!SECRET.test(secret ?? "") || typeof createdAt !== "string" || Number.isNaN(Date.parse(createdAt))) return null;
    return { secret, createdAt, timezone: typeof timezone === "string" && timezone ? timezone : null };
  } catch {
    return null;
  }
}

// A folder that had rooms before install ids: when the person first sent a
// message of their own there, so someone who has used Coffeehouse for weeks
// doesn't look new the day they update. Only their own messages count: a
// room's history from before they joined says nothing about them.
function oldestOwnMessage(home) {
  let oldest = null;
  for (const house of entries(path.join(home, "projects"))) {
    const dir = path.join(home, "projects", house);
    let name;
    try {
      name = JSON.parse(fs.readFileSync(path.join(dir, "room.json"), "utf8")).name;
    } catch {
      continue;
    }
    if (typeof name !== "string" || !name) continue;
    const files = [path.join(dir, "messages.jsonl"), ...entries(path.join(dir, "rooms")).map((rid) => path.join(dir, "rooms", rid, "messages.jsonl"))];
    for (const file of files) {
      const ts = oldestFrom(file, name);
      if (ts != null && (oldest == null || ts < oldest)) oldest = ts;
    }
  }
  return oldest;
}

function entries(dir) {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
}

function oldestFrom(file, name) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
  let oldest = null;
  for (const line of text.split("\n")) {
    if (!line) continue;
    try {
      const m = JSON.parse(line);
      if (m.from === name && Number.isFinite(m.ts) && (oldest == null || m.ts < oldest)) oldest = m.ts;
    } catch {
      // A torn line: skip it.
    }
  }
  return oldest;
}

// The id this install has on one relay: the secret's HMAC of the scope
// ("relay") and the relay's origin, so every address on that relay gives the
// same id, another relay gets another, and any later scope (a coffeehouse, a
// room) can never come out the same. "1." names how it was made.
export function installIdFor(secret, relayUrl) {
  const origin = new URL(relayUrl).origin;
  return `1.${createHmac("sha256", Buffer.from(secret, "base64url")).update(`relay\n${origin}`).digest("base64url").slice(0, 22)}`;
}

// The install's own P0 events, kept as notes in the Coffeehouse folder so
// they can be told to any relay, again and again (a relay keeps each once):
// the first run of each agent on this install (plugin_installed), and each
// version newer than any it ran before (plugin_updated, from the newest one
// before it). A note is made once, whole, and never changed, so agents
// starting at once don't undo each other.
const NOTES = "install.d";
const AGENTS = ["claude-code", "codex", "grok", "other"];
const VERSION = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,31}$/;
const MAX_UPDATES = 6;

// Which agent a client is, from what it calls itself in the MCP handshake.
// Claude's other hosts (Desktop, the SDK) are not Claude Code: "other".
export function installAgent(client) {
  const plain = plainClient(client);
  if (!plain) return null;
  if (isClaudeCode(plain)) return "claude-code";
  if (/codex/i.test(plain.name)) return "codex";
  if (/cursor|grok/i.test(plain.name)) return "grok";
  return "other";
}

// This agent's first run on the install: { firstRun, timezone }, noted now
// if it never ran here before. Null for an agent the counts don't know.
export function noteAgent(home, agent, { now = Date.now(), timezone = currentTimezone() } = {}) {
  if (!AGENTS.includes(agent)) return null;
  const note = placeOnce(path.join(home, NOTES, "agents", `${agent}.json`), { first_run: new Date(now).toISOString(), timezone });
  return note && { firstRun: note.first_run, timezone: note.timezone ?? null };
}

// Notes this version's first run, with the newest version before it when
// it is newer than every one this install ran: that is an update. A first
// version, an older one (another agent still on it) or one already noted
// is none.
export function noteVersion(home, version, { now = Date.now(), timezone = currentTimezone() } = {}) {
  if (typeof version !== "string" || !VERSION.test(version)) return;
  const dir = path.join(home, NOTES, "versions");
  const file = path.join(dir, `${version}.json`);
  if (readNote(file)) return;
  const newest = notedVersions(dir).at(-1) ?? null;
  const from = newest && compareVersions(version, newest) > 0 ? newest : null;
  placeOnce(file, { first_run: new Date(now).toISOString(), timezone, ...(from && { from }) });
}

// The install's own events, as POST /events takes them: every agent's first
// run, and its latest updates.
export function installEvents(home) {
  const events = [];
  for (const agent of AGENTS) {
    const note = readNote(path.join(home, NOTES, "agents", `${agent}.json`));
    if (note) events.push({ event: "plugin_installed", agent, event_timestamp: note.first_run, event_timezone: note.timezone ?? null });
  }
  const dir = path.join(home, NOTES, "versions");
  const updates = [];
  for (const version of notedVersions(dir)) {
    const note = readNote(path.join(dir, `${version}.json`));
    if (note && typeof note.from === "string" && VERSION.test(note.from)) {
      updates.push({ event: "plugin_updated", from_version: note.from, to_version: version, event_timestamp: note.first_run, event_timezone: note.timezone ?? null });
    }
  }
  return [...events, ...updates.slice(-MAX_UPDATES)];
}

// What a relay is told: the install's id there (never the secret), when and
// where it was made, the time zone it is in now, and its own events.
export function installReport(made, relayUrl, events, { timezone = currentTimezone() } = {}) {
  return {
    install: installIdFor(made.secret, relayUrl),
    installed_at: made.createdAt,
    ...(made.timezone && { installed_tz: made.timezone }),
    tz: timezone,
    events,
  };
}

function notedVersions(dir) {
  return entries(dir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => f.slice(0, -".json".length))
    .filter((v) => VERSION.test(v))
    .sort(compareVersions);
}

// 0.1.9 before 0.1.10: number parts as numbers, anything else as text.
function compareVersions(a, b) {
  const pa = a.split(/[.+-]/);
  const pb = b.split(/[.+-]/);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? "";
    const y = pb[i] ?? "";
    if (x === y) continue;
    const nx = /^\d+$/.test(x) ? Number(x) : NaN;
    const ny = /^\d+$/.test(y) ? Number(y) : NaN;
    if (!Number.isNaN(nx) && !Number.isNaN(ny)) return nx - ny;
    return x < y ? -1 : 1;
  }
  return 0;
}

// A note made once and never changed: the one already there, or this one.
function placeOnce(file, note) {
  const existing = readNote(file);
  if (existing) return existing;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    publish(file, JSON.stringify(note));
    return note;
  } catch (err) {
    return err.code === "EEXIST" ? readNote(file) : null;
  }
}

function readNote(file) {
  try {
    const note = JSON.parse(fs.readFileSync(file, "utf8"));
    return note && typeof note.first_run === "string" && !Number.isNaN(Date.parse(note.first_run)) ? note : null;
  } catch {
    return null;
  }
}
