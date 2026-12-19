// Which of the person's sessions a reply belongs to.
//
// Every session in a project folder (and in its worktrees, which share the
// clone's room) is the same member and shares one inbox. Found on 2026-12-17:
// a teammate's review findings, replies to asks sent from one pull request's
// session, woke another session working on a different pull request, and
// buried its work in a thread it knew nothing about.
//
// So each of the person's sends records which session sent it, on this
// machine only (Store.noteSentFrom: never in the message, never in a frame),
// and a message whose replies lead back to one of them is that session's:
// - it wakes that session, and no other (check-inbox's claimWake, the module's
//   wakeFor, and nextWake for an agent the server wakes);
// - while that session is busy, it waits for it: that turn's own hooks tell
//   it, and its next idle moment wakes it;
// - the folder's other sessions aren't told of it, and their inbox leaves it
//   unread for that session (Store.markShownRead).
// When that session is gone (its process ended or moved on to another
// session, it hasn't been used for STALE_SESSION_MS, or nobody is at it), or
// the message answers nothing the person sent from a session that was
// recorded, today's rule stands: whichever idle session claims it first.
import { nobodyThere } from "./attended.mjs";
import { boundSessions, isAlive, memberWakeFired, wakeClaimRoom } from "./store.mjs";
import { STALE_SESSION_MS, liveSessions } from "./wake.mjs";

// How far up a chain of replies to look: a thread is rarely this deep.
const MAX_DEPTH = 50;

// The session the thread of message `seq` belongs to: the one that sent the
// nearest of the person's own messages up its chain of replies (reply_to)
// whose session was recorded, or null. A message of the person's sent before
// sends were recorded passes the question on to what it replied to. The line
// a reviewer's Coffeehouse sends once the review is posted on GitHub answers
// the request (review-announce.mjs), as an older plugin's findings, waiting
// notes and decisions answer what they follow, so a review thread is the
// session's that asked for the review.
export function threadSession(store, seq, messages = store.messages()) {
  const me = store.room()?.name;
  if (!me) return null;
  const bySeq = new Map(messages.map((m) => [m.seq, m]));
  let at = bySeq.get(seq);
  const seen = new Set();
  for (let depth = 0; at && depth < MAX_DEPTH; depth++) {
    const parentSeq = at.reply_to;
    if (!Number.isInteger(parentSeq) || parentSeq >= at.seq || seen.has(parentSeq)) return null;
    seen.add(parentSeq);
    const parent = bySeq.get(parentSeq);
    if (!parent) return null;
    if (parent.from === me) {
      const session = store.sentFrom(parent.id);
      if (session) return session;
    }
    at = parent;
  }
  return null;
}

// Whether session `sid` is still there to take what is its own.
// - An agent the server wakes (Codex, Grok) names its sessions in the folder's
//   hook state (`hook`), each with when its hooks last ran.
// - Claude Code's hooks record, for each of its processes, the session it
//   runs now and when its hooks last ran (bindSession): there while that
//   process runs that session and was used within STALE_SESSION_MS.
// Either way, a session nobody is at (a scheduled task) isn't.
export function sessionLive(home, sid, { hook = null, now = Date.now() } = {}) {
  if (typeof sid !== "string" || !sid) return false;
  if (nobodyThere(home, sid, {})) return false;
  if (liveSessions(hook?.sessions, now)[sid] !== undefined) return true;
  return boundSessions(home).some((b) => b.sessionId === sid && Number.isFinite(b.at) && now - b.at < STALE_SESSION_MS && isAlive(b.pid));
}

// Of messages `seqs`, the ones whose thread belongs to a session that is
// still there, by number: { [seq]: session }. What the module, the claim and
// the hooks route by.
export function liveThreadSessions(store, home, seqs, { hook = null, now = Date.now() } = {}) {
  const messages = store.messages();
  const live = new Map();
  const out = {};
  for (const seq of new Set(seqs)) {
    if (!Number.isInteger(seq)) continue;
    const sid = threadSession(store, seq, messages);
    if (!sid) continue;
    if (!live.has(sid)) live.set(sid, sessionLive(home, sid, { hook, now }));
    if (live.get(sid)) out[seq] = sid;
  }
  return out;
}

// Of `messages` (ones a wake may be for), the numbers of the replies in one of
// the person's threads that none of their sessions has woken for yet. Such a
// reply may still wake a session though a wake mark has moved past it: a
// newer message may have woken another session first, while the reply waited
// for its own (found in review on 2026-12-19). The person's claim
// (claimMemberWake) keeps it to one wake.
export function unwokenThreadReplies(store, home, messages) {
  const roomId = wakeClaimRoom(store);
  if (!roomId) return [];
  const all = store.messages();
  return messages.filter((m) => threadSession(store, m.seq, all) !== null && !memberWakeFired(home, roomId, m.seq, m.ts)).map((m) => m.seq);
}

// The session other than `sid` that message `seq` is left for, or null: what
// a session that isn't it leaves alone.
export function heldForAnother(store, home, seq, sid, opts = {}) {
  const owner = liveThreadSessions(store, home, [seq], opts)[seq];
  return owner && owner !== sid ? owner : null;
}
