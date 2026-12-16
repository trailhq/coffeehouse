// Which visitor's message, in the coffeehouse of a session the person shared
// (share.mjs), wakes the session that shared it. Only Node built-ins and the
// store, so the hooks can import it.
//
// A share is answered by the session that made it, and by no other: a
// session started later, or in another folder, leaves its messages waiting
// for the person. The newest message from someone else wakes it, unless the
// person (or this session for them) has written since; it is claimed in the
// share's own hook state, so it wakes once.

import path from "node:path";
import { Store, shares } from "./store.mjs";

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
    const messages = store.messages();
    const latest = messages.at(-1);
    if (!latest || latest.from === me) continue;
    let woke = false;
    store.updateHookState((h) => {
      if ((h.shareWakeSeq ?? 0) >= latest.seq) return null;
      woke = true;
      return { shareWakeSeq: latest.seq };
    });
    if (woke) return { house: path.basename(share.folder), seq: latest.seq, from: latest.from, topic: share.topic, name: share.name };
  }
  return null;
}
