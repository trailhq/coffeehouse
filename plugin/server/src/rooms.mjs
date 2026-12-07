// What the /room pane lists in a folder that has no room of its own, read
// from this computer alone (no relay is asked):
// - the rooms this person is in, one line per room, from each project's
//   room.json, with the folder it lives in;
// - the rooms they could join: a room a repo publishes (REPO_ROOM_FILES), in
//   any folder Claude Code has worked in on this computer, that they're not
//   in yet;
// - this folder: whether it can hold a room (a session with no folder can't
//   keep one) and whether it's a repo that already publishes its room;
// - the name they last joined a room with, to fill in.
// Only the invite of a room published by this very folder is passed on, so
// the pane can join it in one press; the others are joined from their own
// folder.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { REPO_ROOM_FILES, encodeInvite, repoInvite } from "./invite.mjs";
import { canonicalAddress } from "./relays.mjs";
import { isPlainName, isSpareFolder } from "./store.mjs";

// How many of the folders Claude Code has worked in are looked at, newest
// first, and how much of each session's transcript is read for its folder.
const MAX_FOLDERS = 400;
const HEAD_BYTES = 64 * 1024;

export function roomsHere({ home, here, env = process.env, userHome = os.homedir() }) {
  const joined = joinedRooms(home, userHome);
  const inRoom = new Set(joined.map((r) => r.key));
  const hereRoot = repoRoot(here);
  const candidates = [...new Set([hereRoot ?? here, ...joined.map((r) => r.path), ...workedFolders(env, userHome).map((d) => repoRoot(d) ?? d)])];
  const open = new Map();
  for (const folder of candidates) {
    if (!exists(folder) || isSpareFolder(folder)) continue;
    const published = repoInvite(folder);
    if (!published) continue;
    const key = roomKey(published.relayUrl, published.room);
    if (inRoom.has(key)) continue;
    const isHere = folder === (hereRoot ?? here);
    const was = open.get(key);
    // One line per room: this folder first, then the shortest path (a clone
    // over its worktrees).
    if (was && (was.here || (!isHere && was.path.length <= folder.length))) continue;
    open.set(key, { ...place(folder, userHome), file: published.file, here: isHere, ...(isHere && { invite: published.invite }) });
  }
  return {
    here: {
      ...place(here, userHome),
      noFolder: isSpareFolder(here),
      repo: hereRoot !== null,
      published: repoInvite(hereRoot ?? here) !== null,
    },
    name: lastName(home),
    joined: joined.map(({ key, ...room }) => room),
    open: [...open.values()],
  };
}

// Puts this folder's room in the repo, for everyone who works in it: the
// room's invite in .coffeehouse.json at the repo's root (or the folder's, outside
// a repo), keeping what the file already says (a relay). Nothing is
// committed: the person commits it.
export function publishRoom(store) {
  const room = store.room();
  if (!room) return { ok: false, why: "this folder isn't in a room" };
  if (isSpareFolder(store.projectDir)) return { ok: false, why: "this session has no project folder" };
  const folder = repoRoot(store.projectDir) ?? store.projectDir;
  const already = repoInvite(folder);
  if (already) return { ok: false, why: `${already.file} already publishes a room` };
  const file = path.join(folder, REPO_ROOM_FILES[0]);
  let kept = {};
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) kept = parsed;
  } catch {
    // No file yet, or one that isn't JSON: written fresh.
  }
  fs.writeFileSync(file, `${JSON.stringify({ ...kept, invite: encodeInvite(room) }, null, 2)}\n`);
  return { ok: true, file: REPO_ROOM_FILES[0], folder };
}

// The rooms in this person's projects, one per room: a room kept in two
// folders (a clone and its worktree) is listed once, at the shorter path.
// A folder that's gone, or a session's temporary one, keeps nobody's room.
function joinedRooms(home, userHome) {
  const byRoom = new Map();
  for (const { room } of roomFiles(home)) {
    if (typeof room.projectDir !== "string" || !exists(room.projectDir) || isSpareFolder(room.projectDir)) continue;
    const key = roomKey(room.relayUrl, room.room);
    const was = byRoom.get(key);
    if (was && was.path.length <= room.projectDir.length) continue;
    byRoom.set(key, { key, ...place(room.projectDir, userHome) });
  }
  return [...byRoom.values()].sort((a, b) => a.label.localeCompare(b.label));
}

// The name this person last joined or started a room with.
function lastName(home) {
  const named = roomFiles(home).filter(({ room }) => isPlainName(room.name));
  named.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return named[0]?.room.name ?? null;
}

function roomFiles(home) {
  const projects = path.join(home, "projects");
  let dirs;
  try {
    dirs = fs.readdirSync(projects);
  } catch {
    return [];
  }
  const found = [];
  for (const dir of dirs) {
    const file = path.join(projects, dir, "room.json");
    try {
      const room = JSON.parse(fs.readFileSync(file, "utf8"));
      if (room && typeof room.room === "string" && typeof room.relayUrl === "string") found.push({ room, mtimeMs: fs.statSync(file).mtimeMs });
    } catch {
      // Not a room, or not one this version reads.
    }
  }
  return found;
}

// The folders Claude Code has worked in on this computer, newest first: the
// folder each project's latest session ran in, as its transcript records it.
// Only that field is read.
function workedFolders(env, userHome) {
  const projects = path.join(env.CLAUDE_CONFIG_DIR || path.join(userHome, ".claude"), "projects");
  let dirs;
  try {
    dirs = fs.readdirSync(projects, { withFileTypes: true }).filter((d) => d.isDirectory());
  } catch {
    return [];
  }
  const latest = [];
  for (const d of dirs) {
    const dir = path.join(projects, d.name);
    let newest = null;
    try {
      for (const name of fs.readdirSync(dir)) {
        if (!name.endsWith(".jsonl")) continue;
        const mtimeMs = fs.statSync(path.join(dir, name)).mtimeMs;
        if (!newest || mtimeMs > newest.mtimeMs) newest = { file: path.join(dir, name), mtimeMs };
      }
    } catch {
      continue;
    }
    if (newest) latest.push(newest);
  }
  latest.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const folders = [];
  for (const { file } of latest.slice(0, MAX_FOLDERS)) {
    const cwd = cwdOf(file);
    if (cwd && path.isAbsolute(cwd)) folders.push(cwd);
  }
  return folders;
}

function cwdOf(file) {
  let fd;
  try {
    fd = fs.openSync(file, "r");
    const buf = Buffer.alloc(HEAD_BYTES);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    const m = buf.subarray(0, n).toString("utf8").match(/"cwd":"((?:[^"\\]|\\.)*)"/);
    return m ? JSON.parse(`"${m[1]}"`) : null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

// The repo a folder is in: the nearest folder up from it holding .git (a
// clone's folder, or a worktree's file), or null outside one.
function repoRoot(dir) {
  let at = path.resolve(dir);
  for (;;) {
    if (exists(path.join(at, ".git"))) return at;
    const up = path.dirname(at);
    if (up === at) return null;
    at = up;
  }
}

// A folder as the pane shows it: its name, and its path with ~ for home.
function place(folder, userHome) {
  const shown = folder === userHome || folder.startsWith(userHome + path.sep) ? `~${folder.slice(userHome.length)}` : folder;
  return { label: path.basename(folder) || folder, path: folder, shown };
}

function roomKey(relayUrl, room) {
  let relay = relayUrl;
  try {
    relay = canonicalAddress(relayUrl);
  } catch {
    // Kept as written.
  }
  return `${relay}#${room}`;
}

function exists(p) {
  try {
    fs.statSync(p);
    return true;
  } catch {
    return false;
  }
}
