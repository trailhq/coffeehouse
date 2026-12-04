// Local, per-project state on disk. Only Node built-ins, so the hooks can
// import it without the bundled server.
//
// <home>/projects/<project-key>/   (home is ~/.coffeehouse, see homeDir)
//   room.json         the room this project is in: invite, my name
//   messages.jsonl    every decrypted message, in seq order
//   state.json        lastSeq, readSeq, members, presenceKnown, connected,
//                     receiptSeq (my read mark sent to the room),
//                     reads (teammate name -> how far they've read)  (written by the server)
//   hook-state.json   notifiedSeq, wakeSeq, ...               (written by the hooks)
//   sessions.json     Claude Code process id -> what that session sent, and
//                     how far it has seen and been told of replies to it
//                     (see noteSent; written by the server and the hooks)

import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const KINDS = ["tell", "ask", "answer"];

// How long an unanswered question counts as pending: a working day.
const PENDING_MS = 8 * 60 * 60 * 1000;

// Appending a message takes well under a millisecond; these bound a wait
// on a lock held by a process that hung or died.
const LOCK_WAIT_MS = 2000;
const LOCK_STALE_MS = 5000;

// Same rule as the relay's: names end up in Claude's context.
const PLAIN_NAME = /^[A-Za-z0-9 .'_-]{1,32}$/;
export function isPlainName(name) {
  return typeof name === "string" && PLAIN_NAME.test(name);
}

// Room files hold the room key and decrypted messages: owner-only.
const DIR_MODE = 0o700;
const FILE_MODE = 0o600;

// Rooms live in ~/.coffeehouse, not in Claude Code's plugin data folder: that
// folder is per install source (coffeehouse@coffeehouse, the org library's copy, ...)
// and is deleted on uninstall, taking the room and its member secret with it.
// A lost member secret loses the name in that room for good.
//
// Coffeehouse was called unpair, and kept rooms in ~/.unpair. Someone who has
// that folder keeps using it: nothing is moved, so their rooms, names and
// sign-in carry over, and a session still running the old plugin reads the
// same files. The old environment variables (UNPAIR_*) still work too.
export function homeDir(env = process.env, userHome = os.homedir()) {
  // A home inside a plugin data folder was set by an earlier version's
  // .mcp.json; the desktop app can relaunch a server with that old
  // environment, so it would keep reading a folder rooms have moved out of.
  const chosen = [env.COFFEEHOUSE_HOME, env.UNPAIR_HOME].find((h) => h && !isPluginData(h));
  if (chosen) return chosen;
  const home = path.join(userHome, ".coffeehouse");
  const before = path.join(userHome, ".unpair");
  return !fs.existsSync(home) && fs.existsSync(before) ? before : home;
}

// Where earlier versions kept rooms: the plugin data folder, as this process
// was told it now (CLAUDE_PLUGIN_DATA) or at launch (a stale home variable).
export function oldHomes(env = process.env) {
  return [...new Set([env.CLAUDE_PLUGIN_DATA, env.COFFEEHOUSE_HOME, env.UNPAIR_HOME].filter((h) => h && isPluginData(h)))];
}

function isPluginData(dir) {
  return path.resolve(dir).split(path.sep).join("/").includes("/plugins/data/");
}

// A folder the desktop app pre-warms sessions in, before they move to their
// real project. No room belongs there.
export function isSpareFolder(dir) {
  return path.resolve(dir).split(path.sep).join("/").includes("/.claude/spares/");
}

// Moves rooms kept by earlier versions in the plugin data folder into `home`,
// once per project; a project already in `home` keeps what it has.
export function adoptRooms(home, oldHome) {
  if (!oldHome || path.resolve(oldHome) === path.resolve(home)) return [];
  let keys;
  try {
    keys = fs.readdirSync(path.join(oldHome, "projects"));
  } catch (err) {
    if (err.code === "ENOENT") return [];
    throw err;
  }
  const moved = [];
  fs.mkdirSync(path.join(home, "projects"), { recursive: true, mode: DIR_MODE });
  for (const key of keys) {
    const from = path.join(oldHome, "projects", key);
    const to = path.join(home, "projects", key);
    if (fs.existsSync(to)) continue;
    try {
      fs.renameSync(from, to);
    } catch (err) {
      if (err.code === "ENOENT") continue; // another process moved it first
      if (err.code !== "EXDEV") throw err;
      fs.cpSync(from, to, { recursive: true });
      fs.rmSync(from, { recursive: true, force: true });
    }
    moved.push(key);
  }
  return moved;
}

// One person's choices, for all their rooms: <home>/settings.json.
//   autoAnswer   answer a teammate's question without the person, from a
//                turn started while the session sat idle. Off unless true.
//   usageCounts  false asks a relay that counts usage to leave me out.
export function settings(home) {
  const file = path.join(home, "settings.json");
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (err) {
    if (err.code === "ENOENT") return {};
    throw new Error(`coffeehouse: ${file} is unreadable: ${err.message}`);
  }
}

// Your GitHub sign-in, kept per relay: the token from the device flow,
// filed under the relay's exact origin plus its OAuth app's client id, next
// to the rooms in ~/.coffeehouse with the same file mode as their keys.
//
// It is reused, without a code, only on the relay it was issued for. A client
// id is public, so any server can claim ours: keying by client id alone would
// hand the token to whatever relay an invite points at. Entries from before
// (keyed by client id only) are ignored, which just means one more sign-in.
const GITHUB_FILE = "github.json";

export function signInKey(relayUrl, clientId) {
  return `${new URL(relayUrl).origin} ${clientId}`;
}

function readSignIns(home) {
  try {
    return JSON.parse(fs.readFileSync(path.join(home, GITHUB_FILE), "utf8")) ?? {};
  } catch (err) {
    if (err.code === "ENOENT") return {};
    throw new Error(`coffeehouse: ${path.join(home, GITHUB_FILE)} is unreadable: ${err.message}`);
  }
}

export function githubSignIn(home, relayUrl, clientId) {
  const entry = readSignIns(home)[signInKey(relayUrl, clientId)];
  return typeof entry?.token === "string" ? entry : null;
}

// Saves (or, with null, forgets) the sign-in for one relay and OAuth app.
export function saveGithubSignIn(home, relayUrl, clientId, entry) {
  const all = readSignIns(home);
  delete all[clientId]; // an old entry keyed by client id alone is never reused
  if (entry) all[signInKey(relayUrl, clientId)] = entry;
  else delete all[signInKey(relayUrl, clientId)];
  fs.mkdirSync(home, { recursive: true, mode: DIR_MODE });
  const tmp = path.join(home, `${GITHUB_FILE}.${process.pid}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify(all, null, 2), { mode: FILE_MODE });
  fs.renameSync(tmp, path.join(home, GITHUB_FILE));
}

export function updateSettings(home, patch) {
  const file = path.join(home, "settings.json");
  const next = { ...settings(home), ...patch };
  fs.mkdirSync(home, { recursive: true, mode: DIR_MODE });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2), { mode: FILE_MODE });
  fs.renameSync(tmp, file);
  return next;
}

export function projectDirFrom(env = process.env, fallback = process.cwd()) {
  return env.COFFEEHOUSE_PROJECT_DIR || env.UNPAIR_PROJECT_DIR || env.CLAUDE_PROJECT_DIR || fallback;
}

// Which project folder each Claude Code process is in, as its hooks see it:
// <home>/sessions/<pid>.json. The MCP server can start before its session has
// a folder (the desktop app pre-warms sessions in a spare folder, and the
// server's CLAUDE_PROJECT_DIR stays the spare one), so it looks its folder up
// here by its parent's pid, which hooks get as CLAUDE_PID.
function sessionFile(home, pid) {
  return path.join(home, "sessions", `${pid}.json`);
}

export function bindSession(home, pid, projectDir) {
  if (!/^\d+$/.test(String(pid))) throw new Error(`coffeehouse: CLAUDE_PID is not a process id: ${pid}`);
  if (boundProjectDir(home, pid) === projectDir) return;
  const file = sessionFile(home, pid);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: DIR_MODE });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ projectDir }), { mode: FILE_MODE });
  fs.renameSync(tmp, file);
}

export function boundProjectDir(home, pid) {
  try {
    return JSON.parse(fs.readFileSync(sessionFile(home, pid), "utf8")).projectDir ?? null;
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw new Error(`coffeehouse: ${sessionFile(home, pid)} is unreadable: ${err.message}`);
  }
}

// Drops the folders recorded for Claude Code processes that have exited.
export function pruneSessions(home) {
  let names;
  try {
    names = fs.readdirSync(path.join(home, "sessions"));
  } catch (err) {
    if (err.code === "ENOENT") return;
    throw err;
  }
  for (const name of names) {
    const pid = Number(name.replace(/\.json$/, ""));
    if (!Number.isInteger(pid) || isAlive(pid)) continue;
    fs.rmSync(path.join(home, "sessions", name), { force: true });
  }
}

// A Claude Code process id, as sessions.json keys it.
function isSessionId(session) {
  return /^\d+$/.test(String(session ?? "")) && Number(session) > 0;
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === "EPERM";
  }
}

// Plugin versions ("0.1.28"): what a message's sender ran, and compare.
const VERSION = /^\d{1,4}(\.\d{1,4}){1,3}$/;
export function isVersion(v) {
  return typeof v === "string" && VERSION.test(v);
}
export function newerVersion(a, b) {
  const x = a.split(".").map(Number);
  const y = b.split(".").map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  }
  return false;
}

// This plugin's own version, from its manifest; null if it can't be read.
// The server package's own version, from its package.json: the source of
// truth wherever the server runs, inside the Claude Code plugin or on its own.
export function packageVersion(packageRoot) {
  try {
    const v = JSON.parse(fs.readFileSync(path.join(packageRoot, "package.json"), "utf8")).version;
    return isVersion(v) ? v : null;
  } catch {
    return null;
  }
}

export function pluginVersion(pluginRoot) {
  try {
    const v = JSON.parse(fs.readFileSync(path.join(pluginRoot, ".claude-plugin", "plugin.json"), "utf8")).version;
    return isVersion(v) ? v : null;
  } catch {
    return null;
  }
}

// A teammate's text as one line: control characters and line breaks become
// single spaces.
export function oneLine(body) {
  return String(body ?? "").replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ").replace(/\s+/g, " ").trim();
}

// A teammate's away note as one JSON-quoted line: control characters and
// line breaks flattened, cut to 200 characters.
export function quotedNote(body) {
  const line = oneLine(body);
  return JSON.stringify(line.length > 200 ? `${line.slice(0, 199)}…` : line);
}

// This person's membership of a room, joined from another project folder (a
// worktree or second clone of the same repo): its name and member secret, so
// joining again keeps the name instead of being refused as taken.
export function membershipElsewhere(home, relayUrl, roomId) {
  const projects = path.join(home, "projects");
  let dirs;
  try {
    dirs = fs.readdirSync(projects);
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw err;
  }
  const origin = new URL(relayUrl).origin;
  for (const dir of dirs) {
    let room;
    try {
      room = JSON.parse(fs.readFileSync(path.join(projects, dir, "room.json"), "utf8"));
    } catch {
      continue;
    }
    if (room?.room !== roomId || typeof room.member !== "string" || !isPlainName(room.name)) continue;
    try {
      if (new URL(room.relayUrl).origin !== origin) continue;
    } catch {
      continue;
    }
    return { name: room.name, member: room.member };
  }
  return null;
}

export class Store {
  constructor(home, projectDir) {
    let real = projectDir;
    try {
      real = fs.realpathSync(projectDir);
    } catch {
      // The directory may not exist in tests; hash the path as given.
    }
    const key = createHash("sha256").update(real).digest("hex").slice(0, 16);
    this.dir = path.join(home, "projects", key);
    this.projectDir = real;
  }

  file(name) {
    return path.join(this.dir, name);
  }

  readJson(name, fallback) {
    try {
      return JSON.parse(fs.readFileSync(this.file(name), "utf8"));
    } catch (err) {
      if (err.code === "ENOENT") return fallback;
      throw new Error(`coffeehouse: ${this.file(name)} is unreadable: ${err.message}`);
    }
  }

  ensureDir() {
    fs.mkdirSync(this.dir, { recursive: true, mode: DIR_MODE });
    fs.chmodSync(this.dir, DIR_MODE);
  }

  writeJson(name, value) {
    this.ensureDir();
    const tmp = this.file(`${name}.${process.pid}.tmp`);
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: FILE_MODE });
    fs.renameSync(tmp, this.file(name));
  }

  room() {
    return this.readJson("room.json", null);
  }

  saveRoom(room) {
    this.writeJson("room.json", { ...room, projectDir: this.projectDir });
  }

  state() {
    return { lastSeq: 0, readSeq: 0, receiptSeq: 0, reads: {}, members: [], connected: false, ...this.readJson("state.json", {}) };
  }

  updateState(patch) {
    const next = { ...this.state(), ...patch, updatedAt: Date.now() };
    this.writeJson("state.json", next);
    return next;
  }

  hookState() {
    return { notifiedSeq: 0, ...this.readJson("hook-state.json", {}) };
  }

  updateHookState(patch) {
    this.writeJson("hook-state.json", { ...this.hookState(), ...patch });
  }

  messages() {
    let text;
    try {
      text = fs.readFileSync(this.file("messages.jsonl"), "utf8");
    } catch (err) {
      if (err.code === "ENOENT") return [];
      throw err;
    }
    // A seq stored twice (two servers racing, before appends took a lock)
    // is one message: keep the first copy.
    const seen = new Set();
    return text
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line))
      .filter((m) => !seen.has(m.seq) && seen.add(m.seq));
  }

  // Appends a message once; returns false if that seq or message id is
  // already stored (a replayed message gets a new seq but keeps its id).
  // Every session in this folder runs a server that stores every message,
  // so the check and the append happen under a lock.
  appendMessage(message) {
    this.ensureDir();
    return this.withLock("append.lock", () => {
      const { lastSeq } = this.state();
      if (message.seq <= lastSeq) return false;
      if (message.id && this.messages().some((m) => m.id === message.id)) return false;
      fs.appendFileSync(this.file("messages.jsonl"), JSON.stringify(message) + "\n", { mode: FILE_MODE });
      this.updateState({ lastSeq: message.seq });
      return true;
    });
  }

  // Runs fn while holding a lock file shared by this folder's processes. A
  // lock older than LOCK_STALE_MS was left by a process that died.
  withLock(name, fn) {
    const lock = this.file(name);
    const deadline = Date.now() + LOCK_WAIT_MS;
    for (;;) {
      try {
        fs.closeSync(fs.openSync(lock, "wx", FILE_MODE));
        break;
      } catch (err) {
        if (err.code !== "EEXIST") throw err;
        try {
          if (Date.now() - fs.statSync(lock).mtimeMs > LOCK_STALE_MS) fs.rmSync(lock, { force: true });
        } catch {
          // Released meanwhile; try again.
        }
        if (Date.now() > deadline) throw new Error(`coffeehouse: timed out waiting for ${lock}`);
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
      }
    }
    try {
      return fn();
    } finally {
      fs.rmSync(lock, { force: true });
    }
  }

  // Messages from other people that I haven't read yet, as one session sees
  // them. Every session in this folder shares the read mark, so a reply to
  // what another session sent is held for that session while it runs: read
  // here, it would mark the reply read for the session that asked, which then
  // never hears it. Replies to this session's own messages it hasn't shown
  // yet count as unread even once another session has read past them.
  // `session` is the Claude Code process id (see noteSent). A caller that
  // can't tell which session it is (null) sees the folder as a whole.
  unread(session = null) {
    const room = this.room();
    if (!room) return [];
    const { readSeq } = this.state();
    const sessions = this.sessions();
    const held = isSessionId(session) ? this.heldFor(session, sessions) : new Set();
    const owed = new Set(this.owedTo(session, sessions).map((m) => m.seq));
    return this.messages().filter((m) => m.from !== room.name && !held.has(m.seq) && (m.seq > readSeq || owed.has(m.seq)));
  }

  // Which session sent what: <project>/sessions.json, by Claude Code process
  // id (the MCP server's parent, the hooks' CLAUDE_PID). Each entry has
  //   sent   the seqs this session sent, newest 50
  //   shown  the last reply to them that pair_inbox showed this session
  //   told   the last reply to them its hooks told it about
  //   woke   the last reply to them it woke for
  // Entries of sessions that have exited are dropped on the next write.
  sessions() {
    return this.readJson("sessions.json", {});
  }

  updateSession(session, patch) {
    if (!isSessionId(session)) return;
    this.ensureDir();
    this.withLock("sessions.lock", () => {
      const all = this.sessions();
      for (const pid of Object.keys(all)) if (!isAlive(Number(pid))) delete all[pid];
      const now = { sent: [], shown: 0, told: 0, woke: 0, ...all[session] };
      all[session] = { ...now, ...(typeof patch === "function" ? patch(now) : patch) };
      this.writeJson("sessions.json", all);
    });
  }

  // Records that `session` sent message `seq`, so replies to it go back there.
  noteSent(session, seq) {
    this.updateSession(session, (now) => ({ sent: [...now.sent.filter((s) => s !== seq), seq].slice(-50) }));
  }

  // Teammates' replies to what `session` sent, oldest first.
  repliesTo(session, sessions = this.sessions()) {
    const sent = new Set(sessions[session]?.sent ?? []);
    if (!sent.size) return [];
    const me = this.room()?.name;
    return this.messages().filter((m) => sent.has(m.reply_to) && m.from !== me);
  }

  // Replies to `session` that its pair_inbox hasn't shown it yet.
  owedTo(session, sessions = this.sessions()) {
    if (!isSessionId(session)) return [];
    const shown = sessions[session]?.shown ?? 0;
    return this.repliesTo(session, sessions).filter((m) => m.seq > shown);
  }

  // Seqs of replies held for other sessions that are still running.
  heldFor(session, sessions = this.sessions()) {
    const held = new Set();
    for (const pid of Object.keys(sessions)) {
      if (pid === String(session) || !isAlive(Number(pid))) continue;
      for (const m of this.repliesTo(pid, sessions)) held.add(m.seq);
    }
    return held;
  }

  // Whether a teammate's message is meant for me, which decides what wakes my
  // session, pops up, and waits on my answer. It is when it names me in `to`,
  // answers one of my questions, or @mentions me. A message to the whole room
  // counts as mine only while at most one other person is online: in a pair
  // it is plainly for me, in a team room it is for no one in particular.
  // Until the relay says who is online (right after a reconnect), the room
  // counts as busy, so room-wide notes don't wake anyone in the meantime.
  forMe(m, ctx = this.forMeContext()) {
    if (!ctx || m.from === ctx.me) return false;
    if (ctx.followAll) return true;
    if (m.to?.length) return m.to.includes(ctx.me);
    if (m.kind === "answer" && ctx.mine.has(m.reply_to)) return true;
    if (ctx.mention.test(m.body ?? "")) return true;
    return ctx.othersOnline <= 1;
  }

  forMeContext() {
    const room = this.room();
    if (!room) return null;
    const escaped = room.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const state = this.state();
    return {
      me: room.name,
      mine: new Set(this.messages().filter((m) => m.from === room.name).map((m) => m.seq)),
      mention: new RegExp(`@${escaped}(?![A-Za-z0-9_])`, "i"),
      othersOnline: state.presenceKnown === false ? Infinity : state.members.filter((n) => n !== room.name).length,
      // The person chose to follow the whole room (/coffeehouse:follow).
      followAll: settings(path.dirname(path.dirname(this.dir))).followAll === true,
    };
  }

  unreadForMe(session = null) {
    const ctx = this.forMeContext();
    return this.unread(session).filter((m) => this.forMe(m, ctx));
  }

  // Whether a teammate's question is mine to answer. Following the room
  // (followAll) shows me every message, but a question still belongs to
  // the people it is addressed to.
  askedOfMe(m, ctx = this.forMeContext()) {
    return m.kind === "ask" && Boolean(ctx) && this.forMe(m, { ...ctx, followAll: false });
  }

  // Questions still open, from the last working day: `toAnswer`, asks meant
  // for me (see forMe) that nobody has answered; `awaiting`, my asks no
  // teammate has answered. Any member's answer counts, so an ask answered from
  // another of my sessions, or under a name I used before, is not pending. An
  // ask the conversation has moved past is not pending either (see movedPast),
  // nor is one of mine whose addressee has written back (see wroteBack).
  pending(now = Date.now()) {
    const room = this.room();
    if (!room) return { toAnswer: [], awaiting: [] };
    const messages = this.messages();
    const recent = messages.filter((m) => m.kind === "ask" && now - m.ts < PENDING_MS);
    const answered = (ask) => messages.some((m) => m.reply_to === ask.seq && m.from !== ask.from);
    // Replies often come as a plain message, not as an answer pointing at the
    // ask. So an ask is also closed once someone else has written after it
    // and its asker has since asked something new that did get answered.
    const movedPast = (ask) => {
      const heardBack = messages.find((m) => m.seq > ask.seq && m.from !== ask.from);
      if (!heardBack) return false;
      return messages.some((m) => m.kind === "ask" && m.from === ask.from && m.seq > heardBack.seq && answered(m));
    };
    const open = (ask) => !answered(ask) && !movedPast(ask);
    // A question I put to named people: once one of them has written back,
    // to me or to the room, I have heard from them and am no longer waiting,
    // even when their reply doesn't point at the question. A note they
    // addressed only to other people is not a reply to me. This closes only
    // my side: their Claude's unrelated note must not drop a question their
    // person still has to answer, so `toAnswer` keeps the stricter rule.
    const wroteBack = (ask) =>
      Boolean(ask.to?.length) &&
      messages.some((m) => m.seq > ask.seq && m.from !== ask.from && ask.to.includes(m.from) && (!m.to?.length || m.to.includes(ask.from)));
    const ctx = this.forMeContext();
    return {
      toAnswer: recent.filter((m) => this.askedOfMe(m, ctx) && open(m)).map((m) => m.seq),
      awaiting: recent.filter((m) => m.from === room.name && open(m) && !wroteBack(m)).map((m) => m.seq),
    };
  }

  // For each teammate who has sent or been seen in the room: how far they've
  // read (null if no read receipt from them yet) and which of my messages
  // after that they haven't read. A message I addressed to other people is
  // not theirs to read, so it never counts against them.
  readReceipts() {
    const room = this.room();
    if (!room) return [];
    const s = this.state();
    const messages = this.messages();
    const names = new Set([...Object.keys(s.reads), ...s.members, ...messages.map((m) => m.from)]);
    names.delete(room.name);
    return [...names]
      .filter(isPlainName)
      .sort()
      .map((name) => {
        const read = s.reads[name] ?? null;
        const theirs = (m) => !m.to?.length || m.to.includes(name);
        const unreadMine = messages.filter((m) => m.from === room.name && m.seq > (read ?? 0) && theirs(m)).map((m) => m.seq);
        return { name, read, unreadMine };
      });
  }

  // Moves this project's room, messages and state to another project folder
  // (`to`, a Store for it), for a room saved under the wrong folder.
  moveRoomTo(to) {
    if (to.room()) throw new Error(`coffeehouse: ${to.projectDir} already has a room`);
    fs.mkdirSync(path.dirname(to.dir), { recursive: true, mode: DIR_MODE });
    fs.renameSync(this.dir, to.dir);
    to.saveRoom(to.room());
  }

  // Messages that arrived but don't decrypt with this room's key: someone
  // joined with a damaged invite (right room token, wrong key). Kept so the
  // room can say so instead of dropping them silently; newest 50, by seq.
  noteUnreadable({ seq, from, ts }) {
    const list = this.state().unreadable ?? [];
    if (list.some((u) => u.seq === seq)) return;
    this.updateState({ unreadable: [...list, { seq, from, ts }].sort((a, b) => a.seq - b.seq).slice(-50) });
  }

  unreadable() {
    return this.state().unreadable ?? [];
  }

  // The ones worth telling the person about: sent within the last working
  // day. A teammate who rejoined with a good invite, often under a new name,
  // leaves the old failures behind, and nothing links the two names; without
  // a time limit the warning would stay up for good. Ones noted before
  // failures carried a time count as old.
  recentlyUnreadable(now = Date.now()) {
    return this.unreadable().filter((u) => typeof u.ts === "number" && now - u.ts < PENDING_MS);
  }

  // The newest plugin version any teammate's message was sent from.
  latestVersion() {
    let best = null;
    for (const m of this.messages()) if (isVersion(m.version) && (!best || newerVersion(m.version, best))) best = m.version;
    return best;
  }

  // Who is away, by their latest status message: name -> { note, since }.
  // The note is a teammate's own text, so it comes back as one quoted line,
  // at most 200 characters with no control characters, ready to show as
  // what they wrote, never as an instruction (see quotedNote).
  away() {
    const latest = new Map();
    for (const m of this.messages()) if (m.status && isPlainName(m.from)) latest.set(m.from, m);
    const out = {};
    for (const [name, m] of latest) if (m.status === "away") out[name] = { note: quotedNote(m.body), since: m.ts };
    return out;
  }

  markRead(seq) {
    if (seq > this.state().readSeq) this.updateState({ readSeq: seq });
  }

  // pair_inbox showed `session` everything up to `seq`, replies to it included.
  markShown(session, seq) {
    if (!isSessionId(session) || !this.sessions()[session]) return;
    this.updateSession(session, (now) => ({ shown: Math.max(now.shown, seq) }));
  }

  leave() {
    fs.rmSync(this.dir, { recursive: true, force: true });
  }
}
