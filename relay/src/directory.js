// The relay's directory: one Durable Object per entry, reached by name.
//
//   code:<lookup>   an invite code's sealed copy. The lookup is a hash of the
//                   code, and the copy is sealed under a key derived from the
//                   code, so the relay can neither read the invite nor find
//                   the code from what it stores.
//
// Each object holds one row: the room it belongs to, so the room can drop it.

import { DurableObject } from "cloudflare:workers";
import { ProtocolError } from "./protocol.js";

const LOOKUP = /^[A-Za-z0-9_-]{43}$/;
const SEALED = /^[A-Za-z0-9_-]{16,2048}$/;

export function validateLookup(value) {
  if (typeof value !== "string" || !LOOKUP.test(value)) throw new ProtocolError("bad code lookup");
  return value;
}

export function validateSealed(value) {
  if (typeof value !== "string" || !SEALED.test(value)) throw new ProtocolError("bad sealed invite");
  return value;
}

export class Directory extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS code (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      room TEXT NOT NULL,
      sealed TEXT,
      created_at INTEGER NOT NULL,
      expires_at INTEGER
    )`);
  }

  // expiresAt: when a private invite stops working; null for a public
  // room's standing code, which lasts until the room is rotated.
  async put({ room, sealed, expiresAt = null }) {
    this.sql.exec(`INSERT OR REPLACE INTO code (id, room, sealed, created_at, expires_at) VALUES (1, ?, ?, ?, ?)`, room, sealed, Date.now(), expiresAt);
  }

  async get() {
    const row = this.sql.exec(`SELECT sealed, expires_at FROM code WHERE id = 1`).toArray()[0];
    if (row?.expires_at != null && Date.now() > row.expires_at) {
      await this.drop();
      return null;
    }
    return row?.sealed ? { sealed: row.sealed } : null;
  }

  async drop() {
    this.sql.exec(`DELETE FROM code`);
  }
}
