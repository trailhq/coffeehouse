// unpair relay: one Durable Object per room.
//
//   POST /rooms                                 -> { room, token }
//   GET  /rooms/:room/ws?token=...&name=...     -> WebSocket (see protocol.js)
//   GET  /config                                -> { github } (sign-in settings)
//   POST /rooms/:room/sign-in                   -> { login } (see github.js)
//   POST /rooms/:room/leave                     -> { freed } (see members.js)
//   GET  /rooms/:room/badge/:key[.json]         -> "unpair | N online" (see badge.js)
//
// The room token is checked on every connection; only its SHA-256 is stored.

import { DurableObject } from "cloudflare:workers";
import { BADGE_HEADERS, badgeJson, badgeKey, badgeSvg, isBadgeKey } from "./badge.js";
import { SignInError, admit, checkGitHubUser, claim, githubConfig, isOwner, publicConfig } from "./github.js";
import { leave } from "./members.js";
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
      // The creator's member-secret hash, if the client sent it: their first
      // GitHub sign-in from that device makes them the room's owner.
      let creator = null;
      try {
        const body = await request.json();
        if (typeof body?.creator === "string" && /^[A-Za-z0-9_-]{43}$/.test(body.creator)) creator = body.creator;
      } catch {
        // No body: a client from before sign-in.
      }
      await stub.init(await sha256(token), creator);
      return Response.json({ room, token });
    }

    if (request.method === "GET" && url.pathname === "/config") {
      return Response.json(publicConfig(githubConfig(env)));
    }

    const signIn = url.pathname.match(/^\/rooms\/([^/]+)\/(?:sign-in|leave)$/);
    if (signIn && request.method === "POST") {
      try {
        validateRoomId(signIn[1]);
      } catch (err) {
        return new Response(err.message, { status: 400 });
      }
      return env.ROOMS.getByName(signIn[1]).fetch(request);
    }

    const badge = url.pathname.match(/^\/rooms\/([^/]+)\/badge\/([^/.]+)(\.json|\.svg)?$/);
    if (badge && request.method === "GET") {
      try {
        validateRoomId(badge[1]);
      } catch {
        return new Response("no such badge", { status: 404 });
      }
      if (!isBadgeKey(badge[2])) return new Response("no such badge", { status: 404 });
      return env.ROOMS.getByName(badge[1]).fetch(request);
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
    if (version < 4) {
      // GitHub sign-in: the account a name belongs to, the devices (member
      // secrets) that account signed in from and when, and accounts the
      // owner removed.
      this.sql.exec(`ALTER TABLE members ADD COLUMN github_id INTEGER`);
      this.sql.exec(`ALTER TABLE members ADD COLUMN login TEXT`);
      this.sql.exec(`CREATE TABLE IF NOT EXISTS devices (
        secret_hash TEXT PRIMARY KEY,
        github_id INTEGER NOT NULL,
        checked_at INTEGER NOT NULL
      )`);
      this.sql.exec(`CREATE TABLE IF NOT EXISTS removed (
        github_id INTEGER PRIMARY KEY,
        login TEXT NOT NULL,
        by_login TEXT NOT NULL,
        ts INTEGER NOT NULL
      )`);
      // Who GitHub said sent each message, when the sender was signed in.
      this.sql.exec(`ALTER TABLE messages ADD COLUMN sender_login TEXT`);
      this.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('schema', '4')`);
    }
    if (version < 5) {
      // Member secrets an owner removed from a room anyone with the invite
      // can join. Not a ban on the person (the invite gets them back under a
      // new secret), but that device can't reconnect and its name is free.
      this.sql.exec(`CREATE TABLE IF NOT EXISTS removed_secrets (
        secret_hash TEXT PRIMARY KEY,
        by_login TEXT NOT NULL,
        ts INTEGER NOT NULL
      )`);
      this.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('schema', '5')`);
    }
  }

  removedSecret(secretHash) {
    return this.sql.exec(`SELECT by_login FROM removed_secrets WHERE secret_hash = ?`, secretHash).toArray()[0] ?? null;
  }

  // POST /rooms/:room/leave { token, name, member }
  // Gives the name back to the room, so whoever leaves can come back under
  // it (or someone else can take it). Only the name's own holder can: its
  // secret, or one of its account's devices. A signed-in name stays with the
  // account while another of its devices still uses it.
  async leave(request) {
    let body;
    try {
      body = await request.json();
    } catch {
      return new Response("expected a JSON body", { status: 400 });
    }
    const stored = this.meta("token_hash");
    if (!stored) return new Response("no such room", { status: 404 });
    if (!safeEqual(await sha256(String(body?.token ?? "")), stored)) {
      return new Response("wrong room token", { status: 403 });
    }
    let name, secretHash;
    try {
      name = validateName(body.name);
      secretHash = await sha256(validateMemberSecret(body.member));
    } catch (err) {
      return new Response(err.message, { status: 400 });
    }
    const skeleton = nameSkeleton(name);
    const row = this.memberRow(skeleton);
    const device = this.deviceRow(secretHash);
    const otherDevices =
      row?.github_id != null
        ? this.sql.exec(`SELECT COUNT(*) AS n FROM devices WHERE github_id = ? AND secret_hash != ?`, row.github_id, secretHash).one().n
        : 0;
    const verdict = leave({ row, secretHash, device, otherDevices }, safeEqual);
    if (!verdict.ok) return new Response(verdict.reason, { status: verdict.status });
    if (verdict.dropDevice) this.sql.exec(`DELETE FROM devices WHERE secret_hash = ?`, secretHash);
    if (verdict.freeName) {
      this.sql.exec(`DELETE FROM members WHERE name = ?`, skeleton);
      this.sql.exec(`DELETE FROM reads WHERE name = ?`, name);
    }
    this.closeWhere((a) => a.secretHash === secretHash, 1000, "left the room");
    this.broadcastPresence();
    return Response.json({ freed: verdict.freeName });
  }

  meta(key) {
    const row = this.sql.exec(`SELECT value FROM meta WHERE key = ?`, key).toArray();
    return row.length ? row[0].value : null;
  }

  requireSignIn() {
    return this.meta("require_sign_in") === "1";
  }

  owners() {
    return JSON.parse(this.meta("owners") ?? "[]");
  }

  isOwner(githubId, login) {
    return isOwner({ githubId, login, owners: this.owners(), admins: githubConfig(this.env).admins });
  }

  memberRow(skeleton) {
    return this.sql.exec(`SELECT secret_hash, github_id, login FROM members WHERE name = ?`, skeleton).toArray()[0] ?? null;
  }

  deviceRow(secretHash) {
    return this.sql.exec(`SELECT github_id, checked_at FROM devices WHERE secret_hash = ?`, secretHash).toArray()[0] ?? null;
  }

  // Closes every connection of the members matching `which`, with a reason
  // the client shows its user. 4001: sign in needed. 4003: removed.
  closeWhere(which, code, reason) {
    for (const ws of this.ctx.getWebSockets()) {
      if (!which(ws.deserializeAttachment())) continue;
      try {
        ws.close(code, reason);
      } catch {
        // Already closing.
      }
    }
  }

  // POST /rooms/:room/sign-in { token, name, member, githubToken }
  // Checks the GitHub token once, binds the name to that account and this
  // device, and forgets the token.
  async signIn(request) {
    let body;
    try {
      body = await request.json();
    } catch {
      return new Response("expected a JSON body", { status: 400 });
    }
    const stored = this.meta("token_hash");
    if (!stored) return new Response("no such room", { status: 404 });
    if (!safeEqual(await sha256(String(body?.token ?? "")), stored)) {
      return new Response("wrong room token", { status: 403 });
    }
    let name, secretHash;
    try {
      name = validateName(body.name);
      secretHash = await sha256(validateMemberSecret(body.member));
    } catch (err) {
      return new Response(err.message, { status: 400 });
    }

    let who;
    try {
      who = await checkGitHubUser(githubConfig(this.env), body.githubToken);
    } catch (err) {
      if (err instanceof SignInError) return new Response(err.message, { status: err.status });
      throw err;
    }
    const removedBy = this.removedSecret(secretHash)?.by_login;
    if (removedBy) return new Response(`removed from this room by ${removedBy}`, { status: 403 });
    const removed = this.sql.exec(`SELECT by_login FROM removed WHERE github_id = ?`, who.id).toArray();
    if (removed.length) {
      return new Response(`${who.login} was removed from this room by ${removed[0].by_login}`, { status: 403 });
    }

    const skeleton = nameSkeleton(name);
    const row = this.memberRow(skeleton);
    const verdict = claim({ row, secretHash, githubId: who.id, requireSignIn: this.requireSignIn() }, safeEqual);
    if (!verdict.ok) {
      return new Response(`the name "${name}" is ${verdict.reason.replace(/^name /, "")} in this room; pick another`, { status: 409 });
    }

    // One name per account: signing in under a new name gives up the old one.
    const old = this.sql
      .exec(`SELECT name FROM members WHERE github_id = ? AND name != ?`, who.id, skeleton)
      .toArray()
      .map((r) => r.name);
    if (old.length) {
      this.sql.exec(`DELETE FROM members WHERE github_id = ? AND name != ?`, who.id, skeleton);
      this.closeWhere((a) => old.includes(nameSkeleton(a.name)), 4001, `${who.login} signed in as ${name}`);
    }
    // A name taken over from an unsigned holder: drop their connections.
    if (row && row.github_id == null && !safeEqual(row.secret_hash, secretHash)) {
      this.closeWhere((a) => nameSkeleton(a.name) === skeleton, 4001, `${who.login} signed in as ${name}`);
    }
    this.sql.exec(
      `INSERT OR REPLACE INTO members (name, secret_hash, github_id, login) VALUES (?, ?, ?, ?)`,
      skeleton,
      secretHash,
      who.id,
      who.login,
    );
    this.sql.exec(
      `INSERT OR REPLACE INTO devices (secret_hash, github_id, checked_at) VALUES (?, ?, ?)`,
      secretHash,
      who.id,
      Date.now(),
    );
    // The room's creator, signing in from the device that made the room,
    // becomes its owner. Once only: a later sign-in can't move ownership.
    const creator = this.meta("creator_hash");
    if (creator && safeEqual(creator, secretHash) && this.owners().length === 0) {
      this.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('owners', ?)`, JSON.stringify([who.id]));
    }
    return Response.json({ login: who.login, via: who.via, owner: this.isOwner(who.id, who.login) });
  }

  // The README badge: how many people are connected, nothing else. Same
  // answer for a wrong key and a missing room, so it reveals neither.
  async badge(url) {
    const [, key, ext] = url.pathname.match(/\/badge\/([^/.]+)(\.json|\.svg)?$/) ?? [];
    const tokenHash = this.meta("token_hash");
    if (!tokenHash || !key || !safeEqual(key, await badgeKey(tokenHash))) {
      return new Response("no such badge", { status: 404, headers: BADGE_HEADERS });
    }
    const online = new Set(this.ctx.getWebSockets().map((ws) => ws.deserializeAttachment()?.name).filter(Boolean)).size;
    if (ext === ".json") return Response.json(badgeJson(online), { headers: BADGE_HEADERS });
    return new Response(badgeSvg(online), { headers: { ...BADGE_HEADERS, "Content-Type": "image/svg+xml; charset=utf-8" } });
  }

  async init(tokenHash, creatorHash = null) {
    const existing = this.sql.exec(`SELECT value FROM meta WHERE key = 'token_hash'`).toArray();
    if (existing.length > 0) throw new Error("room already exists");
    this.sql.exec(`INSERT INTO meta (key, value) VALUES ('token_hash', ?)`, tokenHash);
    if (creatorHash) this.sql.exec(`INSERT INTO meta (key, value) VALUES ('creator_hash', ?)`, creatorHash);
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (request.method === "POST" && url.pathname.endsWith("/sign-in")) return this.signIn(request);
    if (request.method === "POST" && url.pathname.endsWith("/leave")) return this.leave(request);
    if (request.method === "GET" && url.pathname.includes("/badge/")) return this.badge(url);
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

    // A name belongs to the first member secret that used it, or, once
    // signed in, to a GitHub account and the devices it signed in from.
    // Compared by skeleton so lookalikes ("Shrish" vs "ShrIsh") count as
    // the same name.
    const removedBy = this.removedSecret(secretHash)?.by_login;
    if (removedBy) return new Response(`removed from this room by ${removedBy}`, { status: 403 });

    const skeleton = nameSkeleton(name);
    const row = this.memberRow(skeleton);
    const verdict = admit(
      { requireSignIn: this.requireSignIn(), row, secretHash, device: this.deviceRow(secretHash) },
      safeEqual,
    );
    if (!verdict.ok) {
      const reason =
        verdict.status === 409
          ? `the name "${name}" is taken in this room (or looks too much like one that is); pick another`
          : verdict.reason;
      return new Response(reason, { status: verdict.status });
    }
    if (verdict.claim) this.sql.exec(`INSERT INTO members (name, secret_hash) VALUES (?, ?)`, skeleton, secretHash);
    const login = verdict.signedIn ? row.login : null;
    const githubId = verdict.signedIn ? row.github_id : null;

    // The same member may hold several connections at once (two Claude
    // sessions in one folder, or a reconnect before the old socket is gone).
    // They all stay; presence lists the name once.

    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ name, login, githubId, secretHash });
    this.broadcastPresence();
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, raw) {
    const { name, login, githubId } = ws.deserializeAttachment();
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
        .exec(`SELECT seq, sender, sender_login, ts, cid, payload FROM messages WHERE seq > ? ORDER BY seq`, frame.since)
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

    if (frame.type === "require_sign_in") {
      if (githubId == null) {
        ws.send(JSON.stringify({ type: "error", error: "sign in with GitHub first (/unpair:verify); then you can require it" }));
        return;
      }
      if (!this.isOwner(githubId, login)) {
        ws.send(JSON.stringify({ type: "error", error: "only the room's owner (its creator) or a relay admin can require sign-in" }));
        return;
      }
      if (this.requireSignIn()) {
        ws.send(JSON.stringify({ type: "notice", text: "This room already requires GitHub sign-in." }));
        return;
      }
      this.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('require_sign_in', '1')`);
      this.closeWhere((a) => a.githubId == null, 4001, "this room now requires GitHub sign-in; sign in with /unpair:verify");
      ws.send(JSON.stringify({ type: "notice", text: `This room now requires GitHub sign-in. Members who haven't signed in are disconnected until they do.` }));
      this.broadcastPresence();
      return;
    }

    if (frame.type === "remove") {
      if (!this.isOwner(githubId, login)) {
        ws.send(JSON.stringify({ type: "error", error: "only the room's owner (its creator) or a relay admin can remove members" }));
        return;
      }
      const skeleton = nameSkeleton(frame.name);
      const target = this.memberRow(skeleton);
      if (!target) {
        ws.send(JSON.stringify({ type: "error", error: `nobody named "${frame.name}" in this room` }));
        return;
      }
      if (target.github_id === githubId) {
        ws.send(JSON.stringify({ type: "error", error: "you can't remove yourself" }));
        return;
      }
      if (this.isOwner(target.github_id, target.login)) {
        ws.send(JSON.stringify({ type: "error", error: `${frame.name} is an owner of this room and can't be removed` }));
        return;
      }
      if (target.github_id != null) {
        this.sql.exec(
          `INSERT OR REPLACE INTO removed (github_id, login, by_login, ts) VALUES (?, ?, ?, ?)`,
          target.github_id,
          target.login,
          login,
          Date.now(),
        );
        this.sql.exec(`DELETE FROM devices WHERE github_id = ?`, target.github_id);
        this.sql.exec(`DELETE FROM members WHERE github_id = ?`, target.github_id);
      } else {
        // An unsigned member: refuse its secret from now on. In a room anyone
        // with the invite can join, that's all removal can do.
        this.sql.exec(
          `INSERT OR REPLACE INTO removed_secrets (secret_hash, by_login, ts) VALUES (?, ?, ?)`,
          target.secret_hash,
          login,
          Date.now(),
        );
      }
      this.sql.exec(`DELETE FROM members WHERE name = ?`, skeleton);
      this.closeWhere(
        (a) => nameSkeleton(a.name) === skeleton || (target.github_id != null && a.githubId === target.github_id),
        4003,
        `removed from this room by ${login}`,
      );
      const who = target.login ? `${frame.name} (GitHub ${target.login})` : frame.name;
      const text = this.requireSignIn()
        ? `Removed ${who}. They can't connect or sign in to this room again.`
        : `Removed ${who}: disconnected, and their name is free. Anyone with the invite can still join under a new name; for a removal that holds, require sign-in.`;
      ws.send(JSON.stringify({ type: "notice", text }));
      this.broadcastPresence();
      return;
    }

    // frame.type === "send"
    const dup = this.sql.exec(`SELECT seq, sender, sender_login, ts, cid, payload FROM messages WHERE cid = ?`, frame.id).toArray();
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
        `INSERT INTO messages (sender, sender_login, ts, cid, payload) VALUES (?, ?, ?, ?, ?) RETURNING seq, sender, sender_login, ts, cid, payload`,
        name,
        login ?? null,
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
    const attachments = sockets.map((s) => s.deserializeAttachment());
    const members = [...new Set(attachments.map((a) => a.name))];
    const signedIn = Object.fromEntries(attachments.filter((a) => a.login).map((a) => [a.name, a.login]));
    const wire = JSON.stringify({ type: "presence", members, signedIn, requireSignIn: this.requireSignIn() });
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
  const wire = { type: "msg", seq: row.seq, from: row.sender, ts: row.ts, id: row.cid, payload: row.payload };
  // The sender's GitHub login when they were signed in: the relay vouches
  // for it, the ciphertext can't.
  if (row.sender_login) wire.login = row.sender_login;
  return wire;
}
