// What ties a shared session's coffeehouse to a Claude Code session, instead
// of to a project folder: the session that shared it (role "host"), which
// answers there, and each session a visitor joined it from ("visitor").
//
// <home>/session-links.json:
//   links: [{ sid, room, role, pid, seenAt }]. sid is the Claude Code
//     session's id, which a resumed session keeps; seenAt is when its module
//     last asked, so "is that session open" is a question of time.
//   waiting: [{ room, pid, at }], visits joined where no session id is known:
//     by a session's server (pid, its Claude Code process), or by the
//     installer (no pid), whose visit goes to the first session seen next.
//   ended: [{ sid, room, role, host, topic, why, at }], what a session that
//     was linked to it is told once it is over.

import fs from "node:fs";
import path from "node:path";
import { withHomeLock } from "./store.mjs";

const FILE = "session-links.json";
const LOCK = "session-links.lock";
// A session asks every few seconds while it runs; past this it is closed.
const OPEN_MS = 60_000;
// How often a session's last-seen time is written while nothing changes.
const TOUCH_MS = 15_000;
// How long the installer's visit waits for a session.
const WAIT_MS = 30 * 60_000;
// A cleared session's process asks again within seconds. Much later, the
// same process id is another session's.
const REPLACED_MS = 10 * 60_000;
// How long a closed session can still hear that a share it was in is over.
const ENDED_MS = 7 * 24 * 60 * 60_000;

function read(home) {
  let all = null;
  try {
    all = JSON.parse(fs.readFileSync(path.join(home, FILE), "utf8"));
  } catch {
    // None yet, or damaged: no links.
  }
  const list = (v, ok) => (Array.isArray(v) ? v.filter((e) => e && typeof e.room === "string" && ok(e)) : []);
  return {
    links: list(all?.links, (l) => typeof l.sid === "string" && l.sid && (l.role === "host" || l.role === "visitor") && Number.isFinite(l.seenAt)),
    waiting: list(all?.waiting, (w) => Number.isFinite(w.at)),
    ended: list(all?.ended, (e) => typeof e.sid === "string" && Number.isFinite(e.at)),
  };
}

// fn changes what it is given, under the lock; nothing is written when it
// returns false.
function update(home, fn) {
  return withHomeLock(home, LOCK, () => {
    const all = read(home);
    const said = fn(all);
    if (said === false) return said;
    const file = path.join(home, FILE);
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(all, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, file);
    return said;
  });
}

const put = (all, link) => {
  all.links = [...all.links.filter((l) => !(l.sid === link.sid && l.room === link.room)), link];
};

export function linkSession(home, sid, { room, role, pid = null }, now = Date.now()) {
  if (!sid) throw new Error("a link needs a session");
  update(home, (all) => put(all, { sid, room, role, pid, seenAt: now }));
}

export function linksFor(home, sid) {
  if (!sid) return [];
  return read(home)
    .links.filter((l) => l.sid === sid)
    .map(({ room, role, seenAt }) => ({ room, role, seenAt }));
}

// This session is here, in this process.
export function touchLinks(home, sid, { pid = null } = {}, now = Date.now()) {
  const stale = (l) => l.sid === sid && (l.pid !== pid || now - l.seenAt >= TOUCH_MS);
  if (!sid || !read(home).links.some(stale)) return;
  update(home, (all) => {
    for (const l of all.links) if (l.sid === sid) Object.assign(l, { pid, seenAt: now });
  });
}

// Whether the session that shared this room is open on this computer.
export function sessionOpen(home, room, now = Date.now()) {
  return read(home).links.some((l) => l.room === room && l.role === "host" && now - l.seenAt < OPEN_MS);
}

// The shares of a session this one took the place of (/clear starts a new
// session in the same process): the new one lacks what that one knew, so it
// doesn't answer for it.
export function replacedBy(home, sid, pid, now = Date.now()) {
  if (!pid) return [];
  const { links } = read(home);
  return links.filter((l) => l.role === "host" && l.pid === pid && l.sid !== sid && now - l.seenAt < REPLACED_MS).map(({ room }) => ({ room }));
}

export function dropLinks(home, room) {
  const has = ({ links, waiting }) => [...links, ...waiting].some((e) => e.room === room);
  if (!has(read(home))) return;
  update(home, (all) => {
    all.links = all.links.filter((l) => l.room !== room);
    all.waiting = all.waiting.filter((w) => w.room !== room);
  });
}

// Says to every session linked to a room that it is over: before dropLinks.
export function noteEnded(home, room, { host, topic, why }, now = Date.now()) {
  if (!read(home).links.some((l) => l.room === room)) return;
  update(home, (all) => {
    const told = all.links.filter((l) => l.room === room).map((l) => ({ sid: l.sid, room, role: l.role, host, topic, why, at: now }));
    all.ended = [...all.ended.filter((e) => now - e.at < ENDED_MS && e.room !== room), ...told];
  });
}

// What this session was in that is over now, told once.
export function takeEnded(home, sid) {
  if (!sid || !read(home).ended.some((e) => e.sid === sid)) return [];
  let mine = [];
  update(home, (all) => {
    mine = all.ended.filter((e) => e.sid === sid);
    all.ended = all.ended.filter((e) => e.sid !== sid);
  });
  return mine.map(({ role, host, topic, why }) => ({ role, host, topic, why }));
}

export function leaveWaiting(home, { room, pid = null }, now = Date.now()) {
  update(home, (all) => {
    all.waiting = [...all.waiting.filter((w) => now - w.at < WAIT_MS && !(w.room === room && w.pid === pid)), { room, pid, at: now }];
  });
}

// The visits waiting for this session, linked to it from here on. Each goes
// to one session, once.
export function claimWaiting(home, sid, { pid = null } = {}, now = Date.now()) {
  const mine = (w) => now - w.at < WAIT_MS && (w.pid === null || w.pid === undefined || w.pid === pid);
  if (!sid || !read(home).waiting.some(mine)) return [];
  let claimed = [];
  update(home, (all) => {
    claimed = [...new Set(all.waiting.filter(mine).map((w) => w.room))];
    all.waiting = all.waiting.filter((w) => !mine(w));
    for (const room of claimed) put(all, { sid, room, role: "visitor", pid, seenAt: now });
  });
  return claimed;
}
