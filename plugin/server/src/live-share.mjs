// A live shared session: the Claude Code session that shared it answers the
// visitors, without asking its person each time, until the share is closed or
// its time is up. The yes to the share's preview is the yes for those
// answers, and for nothing else.
//
// Shares made before this (no `live` in shares.json) keep being answered by a
// fresh session given only the page (share-answer.mjs): that is what their
// person said yes to. A live share keeps its page under another name than
// theirs, so an older plugin running on the same computer finds no page to
// answer from and leaves its questions alone.

import fs from "node:fs";
import path from "node:path";
import { dropLinks, noteEnded } from "./session-links.mjs";
import { SNAPSHOT_FILE } from "./share-answer.mjs";
import { removeEmails } from "./share.mjs";
import { dropShare, shares, updateShare } from "./store.mjs";
import { dropVisit, removeOwnFolder, visits } from "./visits.mjs";

const HOUR_MS = 60 * 60_000;
export const DEFAULT_HOURS = 24;
export const MAX_HOURS = 168;
const ANSWERS_AN_HOUR = 30;
const PAGE_FILE = "page.json";
// What the relay says to a connection it ends (relay/src/index.js).
const ENDED = { "this shared session expired": "expired", "this coffeehouse was closed": "closed" };

export function savePage(folder, snapshot) {
  fs.writeFileSync(path.join(folder, PAGE_FILE), JSON.stringify(snapshot), { mode: 0o600 });
}

// This person's live share whose coffeehouse is this room, or null.
export function liveShare(home, room) {
  return shares(home).find((s) => s.room === room && s.live === true) ?? null;
}

// What visitors are told by itself, in the sharer's name, when nobody can
// answer them now: neither answers their question, which stays open.
export const CLOSED_LINE = (name) => `${name}'s session is closed right now. Your question waits until it's open again.`;
export const LIMIT_LINE = "This shared session has answered as much as it can this hour. Your question waits.";
export const isAutomaticLine = (body, name) => body === CLOSED_LINE(name) || body === LIMIT_LINE;

const lately = (share, now) => (Array.isArray(share?.answered) ? share.answered : []).filter((at) => now - at < HOUR_MS);

export function overLimit(share, now = Date.now()) {
  return lately(share, now).length >= ANSWERS_AN_HOUR;
}

export function noteAnswered(home, room, now = Date.now()) {
  updateShare(home, room, (s) => ({ ...s, answered: [...lately(s, now), now] }));
}

// An answer nobody read before it went, without the email addresses its
// share's page doesn't show: Claude Code tells every session its account's.
export function withoutEmails(body, folder) {
  let shown = "";
  for (const file of [PAGE_FILE, SNAPSHOT_FILE]) {
    try {
      shown += fs.readFileSync(path.join(folder, file), "utf8");
    } catch {
      // Not this one; with no page at all, every address goes.
    }
  }
  return removeEmails(body, shown);
}

export function timeLeft(ms) {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "under a minute";
  const [d, h, m] = [Math.floor(minutes / 1440), Math.floor((minutes % 1440) / 60), minutes % 60];
  if (d) return h ? `${d}d ${h}h` : `${d}d`;
  if (h) return m ? `${h}h ${m}m` : `${h}h`;
  return `${m}m`;
}

// Why a share or a visit is over, or null. The relay's word decides: its
// clock, not this computer's, ends a share. This computer's decides only
// while nothing is connected, as after a sleep or off the network.
export function endedWhy({ expiresAt }, { open = false, refused = null } = {}, now = Date.now()) {
  if (refused && ENDED[refused]) return ENDED[refused];
  return !open && Number.isFinite(expiresAt) && now >= expiresAt ? "expired" : null;
}

// Removes what is over from this computer: the share or visit, its folder
// and its links to sessions, each of which is told why (takeEnded). state
// gives how a room's connection stands: { open, refused }. Returns the rooms
// dropped.
export function dropEnded(home, now = Date.now(), state = () => ({})) {
  const dropped = [];
  for (const s of shares(home).filter((x) => x.live === true)) {
    const why = endedWhy(s, state(s.room) ?? {}, now);
    if (!why) continue;
    noteEnded(home, s.room, { host: s.name, topic: s.topic, why });
    dropShare(home, s.room);
    dropLinks(home, s.room);
    removeOwnFolder(home, s.folder);
    dropped.push(s.room);
  }
  for (const v of visits(home)) {
    const why = endedWhy(v, state(v.room) ?? {}, now);
    if (!why) continue;
    noteEnded(home, v.room, { host: v.host, topic: v.topic, why });
    dropVisit(home, v.room);
    dropped.push(v.room);
  }
  return dropped;
}
