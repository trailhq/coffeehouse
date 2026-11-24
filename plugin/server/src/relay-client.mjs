// Keeps one WebSocket open to the relay for the room this project is in.
// Reconnects with backoff, catches up with a sync on every (re)connect, and
// resends anything still unconfirmed. The relay de-duplicates by message id.

import { randomUUID } from "node:crypto";
import { decrypt, encrypt } from "./crypto.mjs";

const MAX_BACKOFF_MS = 30_000;

export async function createRoom(relayUrl) {
  const res = await fetch(new URL("/rooms", relayUrl), { method: "POST" });
  if (!res.ok) throw new Error(`relay at ${relayUrl} refused to create a room: ${res.status} ${await res.text()}`);
  return res.json();
}

export class RelayConnection {
  constructor({ store, room, log = () => {} }) {
    this.store = store;
    this.room = room; // { relayUrl, room, token, key, name }
    this.log = log;
    this.ws = null;
    this.pending = new Map(); // id -> { frame, resolve }
    this.backoff = 1000;
    this.closed = false;
    this.lastError = null;
  }

  url() {
    const u = new URL(`/rooms/${this.room.room}/ws`, this.room.relayUrl);
    u.protocol = u.protocol === "https:" ? "wss:" : "ws:";
    u.searchParams.set("token", this.room.token);
    u.searchParams.set("name", this.room.name);
    return u.toString();
  }

  connect() {
    if (this.closed) return;
    const ws = new WebSocket(this.url());
    this.ws = ws;

    ws.onopen = () => {
      this.backoff = 1000;
      this.lastError = null;
      this.store.updateState({ connected: true });
      ws.send(JSON.stringify({ type: "sync", since: this.store.state().lastSeq }));
      for (const { frame } of this.pending.values()) ws.send(JSON.stringify(frame));
    };

    ws.onmessage = (event) => {
      this.handle(String(event.data)).catch((err) => this.log(`unpair: dropped a frame: ${err.message}`));
    };

    ws.onerror = () => {
      this.lastError = `can't reach the relay at ${this.room.relayUrl}`;
    };

    ws.onclose = () => {
      this.store.updateState({ connected: false, members: [] });
      if (this.closed) return;
      setTimeout(() => this.connect(), this.backoff);
      this.backoff = Math.min(this.backoff * 2, MAX_BACKOFF_MS);
    };
  }

  async handle(raw) {
    const frame = JSON.parse(raw);
    if (frame.type === "presence") {
      this.store.updateState({ members: frame.members });
      return;
    }
    if (frame.type === "error") {
      this.lastError = frame.error;
      this.log(`unpair relay error: ${frame.error}`);
      return;
    }
    if (frame.type !== "msg") return;

    let body;
    try {
      body = await decrypt(this.room.key, frame.payload);
    } catch {
      body = { kind: "tell", body: "[a message this invite's key can't decrypt]" };
    }
    this.store.appendMessage({
      seq: frame.seq,
      from: frame.from,
      ts: frame.ts,
      id: frame.id,
      kind: body.kind,
      body: body.body,
      reply_to: body.reply_to ?? null,
    });
    // My own messages count as read.
    if (frame.from === this.room.name) this.store.markRead(frame.seq);

    const waiter = this.pending.get(frame.id);
    if (waiter) {
      this.pending.delete(frame.id);
      waiter.resolve(frame.seq);
    }
  }

  // Resolves with the relay's seq once stored, or with null after timeoutMs
  // (the message stays queued and goes out on the next reconnect).
  async send({ kind, body, reply_to = null }, timeoutMs = 10_000) {
    const id = randomUUID();
    const payload = await encrypt(this.room.key, { v: 1, kind, body, reply_to });
    const frame = { type: "send", id, payload };
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), timeoutMs);
      this.pending.set(id, {
        frame,
        resolve: (seq) => {
          clearTimeout(timer);
          resolve(seq);
        },
      });
      if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(frame));
    });
  }

  close() {
    this.closed = true;
    this.ws?.close();
  }
}
