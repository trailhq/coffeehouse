// unpair relay: one Durable Object per room.
//
//   POST /rooms                                 -> { room, token }
//   GET  /rooms/:room/ws?token=...&name=...     -> WebSocket (see protocol.js)
//
// The room token is checked on every connection; only its SHA-256 is stored.

import { DurableObject } from "cloudflare:workers";
import {
  MAX_MESSAGES_PER_ROOM,
  ProtocolError,
  parseClientFrame,
  randomRoomId,
  randomToken,
  safeEqual,
  nameSkeleton,
  sha256,
  validateMemberSecret,
  validateName,
  validateRoomId,
} from "./protocol.js";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "POST" && url.pathname === "/rooms") {
      const room = randomRoomId();
      const token = randomToken();
      const stub = env.ROOMS.getByName(room);
      await stub.init(await sha256(token));
      return Response.json({ room, token });
    }

    const match = url.pathname.match(/^\/rooms\/([^/]+)\/ws$/);
    if (match && request.method === "GET") {
      if (request.headers.get("Upgrade") !== "websocket") {
        return new Response("expected a WebSocket upgrade", { status: 426 });
      }
      let room;
      try {
        room = validateRoomId(match[1]);
      } catch (err) {
        return new Response(err.message, { status: 400 });
      }
      return env.ROOMS.getByName(room).fetch(request);
    }

    return new Response("unpair relay. POST /rooms, then GET /rooms/:room/ws", { status: 404 });
  },
};

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS members (name TEXT PRIMARY KEY, secret_hash TEXT NOT NULL)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS messages (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      sender TEXT NOT NULL,
      ts INTEGER NOT NULL,
      cid TEXT NOT NULL UNIQUE,
      payload TEXT NOT NULL
    )`);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    ctx.blockConcurrencyWhile(async () => this.migrate());
  }

  // Schema versions, recorded in meta so each step runs once per room.
  //   2: members are keyed by name skeleton instead of the name as typed.
  //      Rows are rewritten in insertion order; when two old names share a
  //      skeleton, the first owner keeps it.
  //   3: reads, how far each member has read (read receipts).
  migrate() {
    const row = this.sql.exec(`SELECT value FROM meta WHERE key = 'schema'`).toArray();
    const version = row.length ? Number(row[0].value) : 1;
    if (version < 2) {
      const members = this.sql.exec(`SELECT name, secret_hash FROM members ORDER BY rowid`).toArray();
      this.sql.exec(`DELETE FROM members`);
      for (const m of members) {
        this.sql.exec(`INSERT OR IGNORE INTO members (name, secret_hash) VALUES (?, ?)`, nameSkeleton(m.name), m.secret_hash);
      }
      this.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('schema', '2')`);
    }
    if (version < 3) {
      this.sql.exec(`CREATE TABLE IF NOT EXISTS reads (name TEXT PRIMARY KEY, seq INTEGER NOT NULL)`);
      this.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('schema', '3')`);
    }
  }

  async init(tokenHash) {
    const existing = this.sql.exec(`SELECT value FROM meta WHERE key = 'token_hash'`).toArray();
    if (existing.length > 0) throw new Error("room already exists");
    this.sql.exec(`INSERT INTO meta (key, value) VALUES ('token_hash', ?)`, tokenHash);
  }

  async fetch(request) {
    const url = new URL(request.url);
    const stored = this.sql.exec(`SELECT value FROM meta WHERE key = 'token_hash'`).toArray();
    if (stored.length === 0) return new Response("no such room", { status: 404 });

    const token = url.searchParams.get("token") ?? "";
    if (!safeEqual(await sha256(token), stored[0].value)) {
      return new Response("wrong room token", { status: 403 });
    }

    let name, secretHash;
    try {
      name = validateName(url.searchParams.get("name"));
      secretHash = await sha256(validateMemberSecret(url.searchParams.get("member")));
    } catch (err) {
      return new Response(err.message, { status: 400 });
    }

    // A name belongs to the first member secret that used it, compared by
    // skeleton so lookalikes ("Shrish" vs "ShrIsh") count as the same name.
    const skeleton = nameSkeleton(name);
    const owner = this.sql.exec(`SELECT secret_hash FROM members WHERE name = ?`, skeleton).toArray();
    if (owner.length === 0) {
      this.sql.exec(`INSERT INTO members (name, secret_hash) VALUES (?, ?)`, skeleton, secretHash);
    } else if (!safeEqual(owner[0].secret_hash, secretHash)) {
      return new Response(`the name "${name}" is taken in this room (or looks too much like one that is); pick another`, { status: 409 });
    }

    // The same member may hold several connections at once (two Claude
    // sessions in one folder, or a reconnect before the old socket is gone).
    // They all stay; presence lists the name once.

    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ name });
    this.broadcastPresence();
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, raw) {
    const { name } = ws.deserializeAttachment();
    let frame;
    try {
      frame = parseClientFrame(raw);
    } catch (err) {
      if (!(err instanceof ProtocolError)) throw err;
      ws.send(JSON.stringify({ type: "error", error: err.message }));
      return;
    }

    if (frame.type === "sync") {
      const rows = this.sql
        .exec(`SELECT seq, sender, ts, cid, payload FROM messages WHERE seq > ? ORDER BY seq`, frame.since)
        .toArray();
      for (const row of rows) ws.send(JSON.stringify(toWire(row)));
      for (const r of this.sql.exec(`SELECT name, seq FROM reads`).toArray()) {
        ws.send(JSON.stringify({ type: "read", name: r.name, seq: r.seq }));
      }
      return;
    }

    if (frame.type === "read") {
      // The name is the connection's own, never the client's say. A mark only
      // moves forward, and never past the last stored message.
      const last = this.sql.exec(`SELECT COALESCE(MAX(seq), 0) AS n FROM messages`).one().n;
      const seq = Math.min(frame.seq, last);
      const prev = this.sql.exec(`SELECT seq FROM reads WHERE name = ?`, name).toArray();
      if (prev.length && prev[0].seq >= seq) return;
      this.sql.exec(`INSERT OR REPLACE INTO reads (name, seq) VALUES (?, ?)`, name, seq);
      const wire = JSON.stringify({ type: "read", name, seq });
      for (const peer of this.ctx.getWebSockets()) peer.send(wire);
      return;
    }

    // frame.type === "send"
    const dup = this.sql.exec(`SELECT seq, sender, ts, cid, payload FROM messages WHERE cid = ?`, frame.id).toArray();
    if (dup.length > 0) {
      // A resend after a reconnect: echo the stored copy so the sender learns its seq.
      ws.send(JSON.stringify(toWire(dup[0])));
      return;
    }
    const count = this.sql.exec(`SELECT COUNT(*) AS n FROM messages`).one().n;
    if (count >= MAX_MESSAGES_PER_ROOM) {
      ws.send(JSON.stringify({ type: "error", error: "room is full; start a new room" }));
      return;
    }
    const row = this.sql
      .exec(
        `INSERT INTO messages (sender, ts, cid, payload) VALUES (?, ?, ?, ?) RETURNING seq, sender, ts, cid, payload`,
        name,
        Date.now(),
        frame.id,
        frame.payload,
      )
      .one();
    const wire = JSON.stringify(toWire(row));
    for (const peer of this.ctx.getWebSockets()) peer.send(wire);
  }

  async webSocketClose(ws) {
    ws.close();
    this.broadcastPresence(ws);
  }

  async webSocketError(ws) {
    this.broadcastPresence(ws);
  }

  broadcastPresence(leaving) {
    const sockets = this.ctx.getWebSockets().filter((s) => s !== leaving);
    const members = [...new Set(sockets.map((s) => s.deserializeAttachment().name))];
    const wire = JSON.stringify({ type: "presence", members });
    for (const s of sockets) {
      try {
        s.send(wire);
      } catch {
        // The socket is closing; its own close event will update presence.
      }
    }
  }
}

function toWire(row) {
  return { type: "msg", seq: row.seq, from: row.sender, ts: row.ts, id: row.cid, payload: row.payload };
}
