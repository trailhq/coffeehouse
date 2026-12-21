// The room pane's History.

import { agentName } from "../../server/src/agent.mjs";
import { closesAsk, isPlainName } from "../../server/src/store.mjs";
import { emit, room, store } from "./setup.mjs";
import { ago, personBadge, whole } from "./shared.mjs";

function onHistory() {
  printHistory();
}

// The events this module answers, for check-inbox.mjs to look up.
export const events = { history: onHistory };

// The room's last messages from everyone, newest first, each whole: shown to
// the person in the room pane's History and never put in a prompt.
function printHistory() {
  // Declared here, not beside the function: this runs before the rest of
  // this file's constants exist.
  const HISTORY_MAX = 50;
  if (!room) {
    emit({ messages: [] });
    return;
  }
  const now = Date.now();
  const all = store.messages();
  const reactions = store.reactionsBySeq();
  const messages = all
    .filter((m) => !m.status)
    .slice(-HISTORY_MAX)
    .reverse()
    .map((m) => ({
      seq: m.seq,
      from: isPlainName(m.from) ? m.from : "a teammate",
      kind: m.kind,
      to: (Array.isArray(m.to) ? m.to : []).filter(isPlainName),
      ago: ago(now - m.ts),
      minutes: Math.max(0, Math.round((now - m.ts) / 60000)),
      // When it was said, so the pane can tell a message from after the
      // person joined, or a teammate arrived, from the room's older ones.
      ...(Number.isFinite(m.ts) ? { at: m.ts } : {}),
      body: whole(m.body),
      ...(m.kind === "ask" ? { answered: all.some((a) => a.reply_to === m.seq && a.from !== m.from) || (reactions.get(m.seq) ?? []).some((r) => closesAsk(m, r)) } : {}),
      reactions: reactions.get(m.seq) ?? [],
      // The message it replies to, so the pane can show a message's replies.
      ...(Number.isInteger(m.reply_to) ? { replyTo: m.reply_to } : {}),
      // Which agent sent it, as one of agentName's words, and the sender's
      // badge: the same as on their seat, whenever the message was sent.
      agent: agentName(m.client),
      ...personBadge(isPlainName(m.from) ? m.from : "a teammate"),
    }));
  emit({ messages });
}
