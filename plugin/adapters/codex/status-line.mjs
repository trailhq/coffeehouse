import path from "node:path";
import { Store } from "../../server/src/store.mjs";

const URI = "ui://coffeehouse/statusline";
export const statusLineMetadata = { "openai/ui": { entrypoints: [{ type: "statusline", resourceUri: URI }] } };

// Codex shows this under its composer. Keep one priority and leave previews
// and presence details to the inbox.
function statusLine(house) {
  if (!house.room()) return "Coffeehouse · not joined";
  const store = house.current();
  const pending = store.pending().toAnswer.length;
  const directed = store.unreadForMe().length;
  const unread = store.unread().length;
  const connection = store.state().connected ? null : "offline";
  const priority = pending ? `${pending} for you` : directed ? `${directed} new for you` : unread ? `${unread} unread` : null;
  return [`☕ ${store.roomName()}`, connection, priority].filter(Boolean).join(" · ");
}

export function registerStatusLine(server, home, currentStore) {
  const mimeType = "application/json";
  server.registerResource("statusline", URI, { title: "Coffeehouse status line", mimeType }, async (uri, extra) => {
    // Codex sends the displayed thread's folder. Read its local store only.
    const cwd = extra?._meta?.["com.openai/codex-statusline-state"]?.thread?.workspace?.cwd;
    const shown = typeof cwd === "string" && path.isAbsolute(cwd) ? new Store(home, cwd) : currentStore();
    return { contents: [{ uri: uri.href, mimeType, text: JSON.stringify(statusLine(shown)) }] };
  });
}
