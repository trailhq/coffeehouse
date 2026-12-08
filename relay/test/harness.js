// A stand-in for Cloudflare's runtime, shared by the Durable Object tests:
// SQLite from node:sqlite, a Durable Object namespace that hands out one
// instance per name, and requests built like the Worker builds them.

import { register } from "node:module";

register(
  "data:text/javascript," +
    encodeURIComponent(`
      const stub = "data:text/javascript," + encodeURIComponent("export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }");
      export async function resolve(specifier, context, next) {
        return specifier === "cloudflare:workers" ? { url: stub, shortCircuit: true } : next(specifier, context);
      }
    `),
);
globalThis.WebSocketRequestResponsePair ??= class {};

export let sqlite = null;
try {
  sqlite = await import("node:sqlite");
} catch {
  // Node before 22.5: these tests are skipped.
}
export const opts = { skip: sqlite ? false : "needs node:sqlite (Node 22.5 or later)" };

export function ctxWith(sockets = []) {
  const db = new sqlite.DatabaseSync(":memory:");
  const sql = {
    exec(query, ...params) {
      const rows = db.prepare(query).all(...params);
      return { toArray: () => rows, one: () => rows[0] };
    },
  };
  const ctx = {
    alarmAt: null,
    storage: {
      sql,
      getAlarm: async () => ctx.alarmAt,
      setAlarm: async (at) => void (ctx.alarmAt = at),
      deleteAlarm: async () => void (ctx.alarmAt = null),
    },
    setWebSocketAutoResponse() {},
    blockConcurrencyWhile: (fn) => fn(),
    getWebSockets: () => sockets,
    getWebSocketAutoResponseTimestamp: () => null,
    acceptWebSocket(ws) {
      sockets.push(ws);
    },
  };
  return ctx;
}

// A namespace whose getByName(name) is the same object every time.
export function namespace(Class, env) {
  const made = new Map();
  return {
    made,
    getByName(name) {
      if (!made.has(name)) made.set(name, new Class(ctxWith(), env));
      return made.get(name);
    },
  };
}

export function post(path, body) {
  return new Request(`https://relay.test${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
}
