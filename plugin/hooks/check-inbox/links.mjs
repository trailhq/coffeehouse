// The shared sessions a Claude Code session is linked to (session-links.mjs):
// one it shared, where it answers visitors, and ones it visits, whose replies
// it shows. Unlike a folder's coffeehouse, these belong to the session, in
// whatever folder it is.

import { CLOSED_LINE, liveShare, endedWhy, forVisitor, isAutomaticLine, overLimit } from "../../server/src/live-share.mjs";
import { nobodyThere } from "../../server/src/attended.mjs";
import { cleanLabel } from "../../server/src/invite.mjs";
import { looksSecret, modeOf, passedOn } from "../../server/src/mode.mjs";
import { claimWaiting, linkTurnToldAt, linksFor, noteLinkTurn, replacedBy, startLinkTurn, takeEnded, touchLinks } from "../../server/src/session-links.mjs";
import { claimMemberWake, homeDir, isPlainName, memberWakeFired, settings, shares, wakeClaimRoom, yourHouses } from "../../server/src/store.mjs";
import { allowVisit, pickVisit, visits } from "../../server/src/visits.mjs";
import { LINK_NO_RULES, linkLine, linkRules } from "../../server/src/wake.mjs";
import { args, claudePid, emit, input } from "./setup.mjs";

// One linked room: what is kept of the share or the visit, and its store.
// Null when it is gone.
export function linked(home, { room, role }) {
  const record = role === "host" ? liveShare(home, room) : visits(home).find((v) => v.room === room);
  const house = record && yourHouses(home).find((h) => h.store.room()?.room === room);
  if (!house) return null;
  return { room, role, house: house.name, store: house.store, record, host: role === "host" ? record.name : record.host, topic: record.topic, expiresAt: record.expiresAt ?? null };
}

// What the pane lists apart from the person's coffeehouses: the sessions they
// shared and the ones they visit, still open. Null when there are none.
export function sharedSessions(home) {
  const [mine, theirs] = [shares(home), visits(home)];
  if (!mine.length && !theirs.length) return null;
  const houses = yourHouses(home);
  const list = (records, tell) =>
    records.flatMap((r) => {
      const h = houses.find((x) => x.store.room()?.room === r.room);
      if (!h || endedWhy(r, { open: h.store.state().connected === true })) return [];
      return [{ house: cleanLabel(h.name), topic: cleanLabel(r.topic), expiresAt: r.expiresAt ?? null, ...tell(r, h.store) }];
    });
  return {
    shared: list(mine, (r, store) => ({ open: store.pending().toAnswer.length, link: r.link })),
    visiting: list(theirs, (r, store) => ({ host: r.host, hostOpen: hostOpen(store, r.host) })),
  };
}

// Whether the session a visit is to can answer now, as far as can be told
// from here: whoever shared it is online, and the last thing they sent isn't
// that it is closed.
function hostOpen(store, host) {
  const s = store.state();
  if (s.connected !== true || !s.members?.includes(host)) return false;
  return store.messages().findLast((m) => m.from === host && !m.status)?.body !== CLOSED_LINE(host);
}

// The message this session should have a turn for, or null.
function toWake(home, l) {
  const { store, record } = l;
  if (endedWhy(record, { open: store.state().connected === true })) return null;
  const fresh = (m) => m && !memberWakeFired(home, wakeClaimRoom(store), m.seq, m.ts);
  if (l.role === "host") {
    // Each question gets its turn, the one that waited longest first: a
    // later one's never takes an earlier one's place.
    if (overLimit(record)) return null;
    const open = new Set(store.pending().toAnswer);
    return store.messages().find((m) => open.has(m.seq) && !passedOn(store, m.seq) && fresh(m)) ?? null;
  }
  const forMe = forVisitor(store, l.host);
  const newest = store.unread().findLast((m) => forMe(m) && !isAutomaticLine(m.body, l.host));
  return fresh(newest) ? newest : null;
}

const nameOf = (m) => (isPlainName(m.from) ? m.from : "a visitor");

function onLinks() {
  const home = homeDir();
  const sid = args[1];
  const pid = claudePid ? Number(claudePid) : null;
  touchLinks(home, sid, { pid });
  const isNew = new Set(claimWaiting(home, sid, { pid }));
  const quiet = nobodyThere(home, sid);
  const links = linksFor(home, sid)
    .map((link) => linked(home, link))
    .filter(Boolean)
    .map((l) => {
      const m = quiet ? null : toWake(home, l);
      return { room: l.room, house: l.house, role: l.role, host: l.host, topic: l.topic, expiresAt: l.expiresAt, ...(isNew.has(l.room) && { isNew: true }), wake: m?.seq ?? 0, ...(m && { from: nameOf(m) }), wakeRulesAt: linkTurnToldAt(home, sid, l.room) };
    });
  const replaced = replacedBy(home, sid, pid).flatMap(({ room }) => shares(home).filter((s) => s.room === room && s.live === true).map((s) => ({ room, topic: s.topic })));
  emit({ links, replaced, ended: takeEnded(home, sid) });
}

// `visit-check JSON`: a message about to go to a shared session this person
// visits ({ message, share }): which one, and what they have said about
// sending there. visit is null when it can't be told, and why says so.
function onVisitCheck() {
  const { message, share } = JSON.parse(args[1]);
  const { visit, why } = pickVisit(homeDir(), share);
  emit({
    mode: modeOf(settings(homeDir())),
    allow: visit?.allow === true,
    secret: looksSecret(message),
    visit: visit ? { room: visit.room, host: visit.host, topic: visit.topic } : null,
    ...(why && { why }),
  });
}

// `visit-allow ROOM`: their "Always allow for this shared session".
const onVisitAllow = () => emit({ ok: allowVisit(homeDir(), args[1]) });

// The events this module answers, for check-inbox.mjs to look up.
export const events = { links: onLinks, "visit-check": onVisitCheck, "visit-allow": onVisitAllow };

// `wake N` with --link: this session takes the message, and is given the
// turn's line and its rules.
export function claimLinkWake(l, sid, seq) {
  const home = homeDir();
  const m = nobodyThere(home, sid) ? null : toWake(home, l);
  if (!m || m.seq !== seq || !claimMemberWake(home, wakeClaimRoom(l.store), seq, Date.now(), m.ts)) return emit({ claimed: false });
  const about = { role: l.role, topic: l.topic, house: l.house, host: l.host, seq, from: nameOf(m) };
  const rules = linkRules(about);
  noteLinkTurn(home, sid, l.room, rules);
  emit({ claimed: true, line: linkLine(about), rules });
}

// The prompt of such a turn: its rules, and nothing else. What teammates
// wrote meanwhile is for the person's own turns, not for one that answers a
// stranger.
export function linkPrompt() {
  const rules = startLinkTurn(homeDir(), input.session_id) ?? LINK_NO_RULES;
  emit({ hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: rules } });
}
