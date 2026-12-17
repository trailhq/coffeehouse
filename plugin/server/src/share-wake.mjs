// Which visitor's message, in the coffeehouse of a session the person shared
// (share.mjs), wakes the session that shared it. Only Node built-ins and the
// store, so the hooks can import it.
//
// A share is answered by the session that made it, and by no other: a
// session started later, or in another folder, leaves its messages waiting
// for the person. The newest message from someone else wakes it, unless the
// person (or this session for them) has written since; it is claimed in the
// share's own hook state, so it wakes once.

import fs from "node:fs";
import path from "node:path";
import { Store, shares } from "./store.mjs";

// What the module's prompt for such a turn always says (statusline.ts,
// shareWakeLine), so the prompt hook knows a visitor started it, not the
// person: it then adds nothing of theirs.
export const SHARE_WAKE_MARK = "the coffeehouse of the session your user shared";
export function isShareWake(prompt) {
  return typeof prompt === "string" && prompt.includes(SHARE_WAKE_MARK) && prompt.includes("arrived while this session was idle");
}

export function shareWakeFor(home, session) {
  if (!session) return null;
  for (const share of shares(home)) {
    if (share.session !== session) continue;
    let store;
    try {
      store = new Store(home, share.folder);
    } catch {
      continue;
    }
    const me = store.room()?.name;
    if (!me) continue;
    // The newest message from someone else (a visitor going away or coming
    // back says nothing to answer). It wakes unless the person has written
    // since it and no wake was claimed yet; after a wake, any newer message
    // wakes again, even one that came in while that turn answered another.
    const messages = store.messages();
    const latest = messages.filter((m) => m.from !== me && !m.status).at(-1);
    if (!latest) continue;
    const mine = messages.filter((m) => m.from === me).at(-1)?.seq ?? 0;
    const claimed = store.hookState().shareWakeSeq ?? 0;
    if (!claimed && mine > latest.seq) continue;
    let woke = false;
    store.updateHookState((h) => {
      if ((h.shareWakeSeq ?? 0) >= latest.seq) return null;
      woke = true;
      return { shareWakeSeq: latest.seq };
    });
    if (woke) {
      markShareTurn(home, session, true);
      return { house: path.basename(share.folder), seq: latest.seq, from: latest.from, topic: share.topic, name: share.name };
    }
  }
  return null;
}

// Which sessions are in a turn a visitor started: the tool and stop hooks add
// nothing of the person's there. Marked when the wake is claimed, cleared
// when that turn stops or the person next types in that session, and good
// for fifteen minutes at most.
const SHARE_TURNS_FILE = "share-turns.json";
const SHARE_TURN_MS = 15 * 60_000;

function shareTurns(home) {
  try {
    const all = JSON.parse(fs.readFileSync(path.join(home, SHARE_TURNS_FILE), "utf8"));
    return all && typeof all === "object" && !Array.isArray(all) ? all : {};
  } catch {
    return {};
  }
}

export function markShareTurn(home, session, on, now = Date.now()) {
  if (!session) return;
  const all = shareTurns(home);
  if (!on && !(session in all)) return;
  const kept = Object.fromEntries(Object.entries(all).filter(([k, at]) => k !== session && now - at < SHARE_TURN_MS));
  if (on) kept[session] = now;
  fs.mkdirSync(home, { recursive: true });
  const file = path.join(home, SHARE_TURNS_FILE);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(kept), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

export function inShareTurn(home, session, now = Date.now()) {
  const at = session ? shareTurns(home)[session] : undefined;
  return typeof at === "number" && now - at < SHARE_TURN_MS;
}
