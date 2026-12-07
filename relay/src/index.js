// Coffeehouse relay: one Durable Object per room.
//
//   POST /rooms                                 -> { room, token }
//   GET  /rooms/:room/ws?token=...&name=...     -> WebSocket (see protocol.js)
//   GET  /config                                -> { github } (sign-in settings)
//   POST /rooms/:room/sign-in                   -> { login } (see github.js)
//   GET  /rooms/:room/badge/:key[.json]         -> "coffeehouse | N active" (see badge.js)
//   GET  /metrics                               -> usage counts, when enabled (see metrics.js)
//
// The room token is checked on every connection; only its SHA-256 is stored.

import { DurableObject } from "cloudflare:workers";
import { BADGE_HEADERS, badgeJson, badgeKey, badgeSvg, isBadgeKey } from "./badge.js";
import { allowed, clientKey, tooMany } from "./limits.js";
import { Metrics, metricsResponse } from "./metrics.js";
import { SignInError, admit, checkGitHubUser, claim, githubConfig, isOwner, publicConfig } from "./github.js";
import { SILENT_CLOSE, SWEEP_MS, isActive, isSilent, presenceOf, turnTime } from "./presence.js";
import {
  MAX_MESSAGES_PER_ROOM,
  ProtocolError,
  agentHashes,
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
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (request.method === "POST" && url.pathname === "/rooms") {
      if (!(await allowed(env.LIMIT_ROOMS, clientKey(request)))) return tooMany("new rooms");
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
      ctx.waitUntil(record(new Metrics(env.METRICS).roomCreated(room)));
      return Response.json({ room, token });
    }

    if (request.method === "GET" && url.pathname === "/metrics") {
      return metricsResponse(request, env);
    }

    if (request.method === "GET" && url.pathname === "/config") {
      return Response.json(publicConfig(githubConfig(env)));
    }

    const signIn = url.pathname.match(/^\/rooms\/([^/]+)\/sign-in$/);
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
      if (!(await allowed(env.LIMIT_CONNECTS, clientKey(request)))) return tooMany("connections");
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

    return new Response("Coffeehouse relay. POST /rooms, then GET /rooms/:room/ws", { status: 404 });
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
    this.metrics = new Metrics(env.METRICS);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    ctx.blockConcurrencyWhile(async () => this.migrate());
  }

  // Schema versions, recorded in meta so each step runs once per room.
  //   2: members are keyed by name skeleton instead of the name as typed.
  //      Rows are rewritten in insertion order; when two old names share a
  //      skeleton, the first owner keeps it.
  //   3: reads, how far each member has read (read receipts).
  //   4: GitHub sign-in (below).
  //   5: removal without sign-in. identities: each member secret with the
  //      agent-account hashes it connected with. bans: one row per removal,
  //      and the secrets and agent hashes it keeps out, each tied to its ban
  //      so a ban can be listed or lifted whole.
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
      this.sql.exec(`CREATE TABLE IF NOT EXISTS identities (
        secret_hash TEXT NOT NULL,
        agent_hash TEXT NOT NULL,
        ts INTEGER NOT NULL,
        PRIMARY KEY (secret_hash, agent_hash)
      )`);
      this.sql.exec(`CREATE TABLE IF NOT EXISTS bans (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        by_name TEXT NOT NULL,
        ts INTEGER NOT NULL
      )`);
      this.sql.exec(`CREATE TABLE IF NOT EXISTS banned_secrets (secret_hash TEXT PRIMARY KEY, ban_id INTEGER NOT NULL)`);
      this.sql.exec(`CREATE TABLE IF NOT EXISTS banned_agents (agent_hash TEXT PRIMARY KEY, ban_id INTEGER NOT NULL)`);
      this.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('schema', '5')`);
    }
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

  // Who may remove members: the room's creator, from a device holding the
  // member secret that made the room, with no sign-in needed; or, as before,
  // a GitHub-signed-in owner or relay admin. Never an agent hash: those are
  // self-reported, fine for keeping someone out, not for letting them act.
  ownsRoom({ secretHash, githubId, login }) {
    const creator = this.meta("creator_hash");
    if (creator && typeof secretHash === "string" && safeEqual(creator, secretHash)) return true;
    return this.isOwner(githubId, login);
  }

  // The ban keeping out this member secret, or any of these agent hashes.
  banOf(secretHash, agents) {
    const bySecret = this.sql
      .exec(`SELECT b.by_name FROM banned_secrets s JOIN bans b ON b.id = s.ban_id WHERE s.secret_hash = ?`, secretHash)
      .toArray();
    if (bySecret.length) return bySecret[0];
    for (const h of agents) {
      const byAgent = this.sql
        .exec(`SELECT b.by_name FROM banned_agents a JOIN bans b ON b.id = a.ban_id WHERE a.agent_hash = ?`, h)
        .toArray();
      if (byAgent.length) return byAgent[0];
    }
    return null;
  }

  memberRow(skeleton) {
    return this.sql.exec(`SELECT secret_hash, github_id, login FROM members WHERE name = ?`, skeleton).toArray()[0] ?? null;
  }

  deviceRow(secretHash) {
    return this.sql.exec(`SELECT github_id, checked_at FROM devices WHERE secret_hash = ?`, secretHash).toArray()[0] ?? null;
  }

  // The connections that count. A socket this relay closed can stay in
  // getWebSockets() until its peer answers the close, which a dead peer never
  // does, so each is marked gone first and left out from then on.
  live(leaving) {
    return this.ctx.getWebSockets().filter((ws) => {
      if (ws === leaving) return false;
      const a = ws.deserializeAttachment();
      return a != null && a.gone !== true;
    });
  }

  drop(ws, code, reason) {
    try {
      ws.serializeAttachment({ ...ws.deserializeAttachment(), gone: true });
      ws.close(code, reason);
    } catch {
      // Already closing.
    }
  }

  // Closes every connection of the members matching `which`, with a reason
  // the client shows its user. 4001: sign in needed. 4003: removed.
  closeWhere(which, code, reason) {
    for (const ws of this.live()) {
      if (which(ws.deserializeAttachment())) this.drop(ws, code, reason);
    }
  }

  // A room with connections checks them every SWEEP_MS; an empty room has no
  // alarm, so it costs nothing.
  async scheduleSweep() {
    if ((await this.ctx.storage.getAlarm()) == null) await this.ctx.storage.setAlarm(Date.now() + SWEEP_MS);
  }

  // The sweep. The relay answers pings without waking (the auto-response in
  // the constructor), so nothing else would notice a client that stopped:
  // drop every connection silent for SILENT_MS, and tell the room when that,
  // or time passing since someone's last turn, changed who is here or active.
  async alarm() {
    try {
      const now = Date.now();
      let dropped = 0;
      for (const ws of this.live()) {
        const lastPing = this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? null;
        if (!isSilent({ lastPing, connectedAt: ws.deserializeAttachment().connectedAt }, now)) continue;
        this.drop(ws, SILENT_CLOSE, "no ping for a minute; reconnect");
        dropped++;
      }
      if (dropped || this.activeNow(now) !== this.meta("active_shown")) this.broadcastPresence();
    } catch (err) {
      // A throw would be retried a few times and then leave the room unswept.
      console.error("sweep failed:", err?.message ?? err);
    }
    if (this.live().length) await this.ctx.storage.setAlarm(Date.now() + SWEEP_MS);
  }

  // Who is active right now, as one string to compare with what the room
  // was last told.
  activeNow(now, leaving) {
    return JSON.stringify(presenceOf(this.live(leaving).map((ws) => ws.deserializeAttachment()), now).active.sort());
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
    // A removed member stays out this way too: signing in would otherwise
    // bind a name to a banned secret, or take over an unsigned one.
    const ban = this.banOf(secretHash, []);
    if (ban) return new Response(`removed from this room by ${ban.by_name}`, { status: 403 });

    let who;
    try {
      who = await checkGitHubUser(githubConfig(this.env), body.githubToken);
    } catch (err) {
      if (err instanceof SignInError) return new Response(err.message, { status: err.status });
      throw err;
    }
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

  // The README badge: how many people are active, nothing else. Same
  // answer for a wrong key and a missing room, so it reveals neither.
  async badge(url) {
    const [, key, ext] = url.pathname.match(/\/badge\/([^/.]+)(\.json|\.svg)?$/) ?? [];
    const tokenHash = this.meta("token_hash");
    if (!tokenHash || !key || !safeEqual(key, await badgeKey(tokenHash))) {
      return new Response("no such badge", { status: 404, headers: BADGE_HEADERS });
    }
    const now = Date.now();
    const active = new Set(
      this.live()
        .map((ws) => ws.deserializeAttachment())
        .filter((a) => isActive(a, now))
        .map((a) => a.name),
    ).size;
    const room = url.pathname.match(/^\/rooms\/([^/]+)\//)?.[1];
    if (room) void record(this.metrics.badgeViewed(room));
    if (ext === ".json") return Response.json(badgeJson(active), { headers: BADGE_HEADERS });
    return new Response(badgeSvg(active), { headers: { ...BADGE_HEADERS, "Content-Type": "image/svg+xml; charset=utf-8" } });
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
    const agents = agentHashes(url.searchParams.get("agents"));
    // Someone removed stays out, under any name: by their secret, which the
    // plugin keeps one of per machine and room, or by an agent account seen
    // with it. Refused before the name is looked at, so it isn't claimed.
    const ban = this.banOf(secretHash, agents);
    if (ban) return new Response(`removed from this room by ${ban.by_name}`, { status: 403 });

    // A name belongs to the first member secret that used it, or, once
    // signed in, to a GitHub account and the devices it signed in from.
    // Compared by skeleton so lookalikes ("Will" vs "WiIl") count as
    // the same name.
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
    for (const h of agents) {
      this.sql.exec(`INSERT OR IGNORE INTO identities (secret_hash, agent_hash, ts) VALUES (?, ?, ?)`, secretHash, h, Date.now());
    }
    const login = verdict.signedIn ? row.login : null;
    const githubId = verdict.signedIn ? row.github_id : null;

    // The same member may hold several connections at once (two Claude
    // sessions in one folder, or a reconnect before the old socket is gone).
    // They all stay; presence lists the name once.

    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    // The room id rides on the socket so sent messages can be counted
    // against it; the Durable Object isn't told its own name.
    const room = url.pathname.match(/^\/rooms\/([^/]+)\/ws$/)?.[1] ?? null;
    // A client can ask to be left out of the usage counts (count=0): its seat
    // is then never recorded, connecting or sending.
    const counted = url.searchParams.get("count") !== "0";
    // connectedAt: for the sweep, until the first ping. activeAt: when this
    // session last had a turn; none yet, so a new connection starts idle.
    // secretHash and agents: who this connection is, for owner actions and so
    // a removal can close every connection it bans.
    server.serializeAttachment({ name, login, githubId, secretHash, agents, room, counted, connectedAt: Date.now(), activeAt: 0 });
    // Whether this seat owns the room, so its agent knows before it offers an
    // owner's action. Older clients ignore frames they don't know.
    server.send(JSON.stringify({ type: "seat", owner: this.ownsRoom({ secretHash, githubId, login }) }));
    if (room && counted) void record(this.metrics.seatActive(room, skeleton));
    await this.scheduleSweep();
    this.broadcastPresence();
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, raw) {
    const { name, login, githubId, secretHash, agents: myAgents = [], room, counted } = ws.deserializeAttachment();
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
      this.sendAll(wire);
      return;
    }

    if (frame.type === "active") {
      // This session had a turn. The room is told only when that changes who
      // is active; the sweep tells it when someone goes idle.
      const a = ws.deserializeAttachment();
      const now = Date.now();
      ws.serializeAttachment({ ...a, activeAt: turnTime(a.activeAt, frame.ago, now) });
      if (this.activeNow(now) !== this.meta("active_shown")) this.broadcastPresence();
      return;
    }

    if (frame.type === "require_sign_in") {
      if (githubId == null) {
        ws.send(JSON.stringify({ type: "error", error: "sign in with GitHub first (the verify command); then you can require it" }));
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
      this.closeWhere((a) => a.githubId == null, 4001, "this room now requires GitHub sign-in; sign in with the verify command");
      ws.send(JSON.stringify({ type: "notice", text: `This room now requires GitHub sign-in. Members who haven't signed in are disconnected until they do.` }));
      this.broadcastPresence();
      return;
    }

    if (frame.type === "remove") {
      if (!this.ownsRoom({ secretHash, githubId, login })) {
        ws.send(JSON.stringify({ type: "error", error: "only the room's owner (its creator, from the device that started it) or a relay admin can remove members" }));
        return;
      }
      const skeleton = nameSkeleton(frame.name);
      const target = this.memberRow(skeleton);
      if (!target) {
        ws.send(JSON.stringify({ type: "error", error: `nobody named "${frame.name}" in this room` }));
        return;
      }
      if (safeEqual(target.secret_hash, secretHash ?? "") || (githubId != null && target.github_id === githubId)) {
        ws.send(JSON.stringify({ type: "error", error: "you can't remove yourself" }));
        return;
      }
      if (this.ownsRoom({ secretHash: target.secret_hash, githubId: target.github_id, login: target.login })) {
        ws.send(JSON.stringify({ type: "error", error: `${frame.name} is an owner of this room and can't be removed` }));
        return;
      }
      const by = login ?? name;
      // The ban: the member's secret, every agent account seen with it, and
      // every other secret seen with one of those accounts (the same person
      // on another machine). Never an owner's own: the remover, the creator,
      // a GitHub owner's devices and any owner connected now. An account one
      // of them shares with the member (one person's two sessions, or a
      // shared login) is left out, so the ban can't reach them through it.
      const agentsOf = (secret) =>
        secret ? this.sql.exec(`SELECT agent_hash FROM identities WHERE secret_hash = ?`, secret).toArray().map((r) => r.agent_hash) : [];
      const ownerSockets = this.live().map((s) => s.deserializeAttachment()).filter((a) => this.ownsRoom(a));
      const ownerDevices = this.owners().flatMap((id) =>
        this.sql.exec(`SELECT secret_hash FROM devices WHERE github_id = ?`, id).toArray().map((r) => r.secret_hash),
      );
      const keep = new Set([secretHash, this.meta("creator_hash"), ...ownerDevices, ...ownerSockets.map((a) => a.secretHash)].filter(Boolean));
      const theirs = new Set([...myAgents, ...ownerSockets.flatMap((a) => a.agents ?? []), ...[...keep].flatMap(agentsOf)]);
      const agents = new Set(agentsOf(target.secret_hash).filter((h) => !theirs.has(h)));
      const secrets = new Set([target.secret_hash]);
      for (const h of agents) {
        for (const r of this.sql.exec(`SELECT secret_hash FROM identities WHERE agent_hash = ?`, h).toArray()) {
          if (!keep.has(r.secret_hash)) secrets.add(r.secret_hash);
        }
      }
      // Everyone else the ban reaches, by the names they hold or are
      // connected under, so the remover is told.
      const also = new Set();
      for (const s of secrets) {
        for (const r of this.sql.exec(`SELECT name FROM members WHERE secret_hash = ?`, s).toArray()) also.add(r.name);
      }
      for (const a of this.live().map((w) => w.deserializeAttachment())) {
        if (secrets.has(a.secretHash) || (a.agents ?? []).some((h) => agents.has(h))) also.add(nameSkeleton(a.name));
      }
      const alsoNames = this.live()
        .map((w) => w.deserializeAttachment().name)
        .filter((n, i, all) => also.has(nameSkeleton(n)) && nameSkeleton(n) !== skeleton && all.indexOf(n) === i);
      const ban = this.sql
        .exec(`INSERT INTO bans (name, by_name, ts) VALUES (?, ?, ?) RETURNING id`, frame.name, by, Date.now())
        .one().id;
      // A secret or account already held by an earlier ban stays with it, so
      // lifting one ban never lifts another's.
      for (const s of secrets) {
        this.sql.exec(`INSERT OR IGNORE INTO banned_secrets (secret_hash, ban_id) VALUES (?, ?)`, s, ban);
        this.sql.exec(`DELETE FROM members WHERE secret_hash = ?`, s);
      }
      for (const h of agents) this.sql.exec(`INSERT OR IGNORE INTO banned_agents (agent_hash, ban_id) VALUES (?, ?)`, h, ban);
      if (target.github_id != null) {
        this.sql.exec(
          `INSERT OR REPLACE INTO removed (github_id, login, by_login, ts) VALUES (?, ?, ?, ?)`,
          target.github_id,
          target.login,
          by,
          Date.now(),
        );
        this.sql.exec(`DELETE FROM devices WHERE github_id = ?`, target.github_id);
        this.sql.exec(`DELETE FROM members WHERE github_id = ?`, target.github_id);
      }
      this.sql.exec(`DELETE FROM members WHERE name = ?`, skeleton);
      this.closeWhere(
        (a) =>
          secrets.has(a.secretHash) ||
          (a.agents ?? []).some((h) => agents.has(h)) ||
          nameSkeleton(a.name) === skeleton ||
          (target.github_id != null && a.githubId === target.github_id),
        4003,
        `removed from this room by ${by}`,
      );
      const who = target.login ? `${frame.name} (GitHub ${target.login})` : frame.name;
      const reach = target.login ? "their GitHub account" : agents.size ? "that machine or that agent account" : "that machine";
      const others = alsoNames.length ? ` Also removed, because they share ${frame.name}'s machine or agent account: ${alsoNames.join(", ")}.` : "";
      ws.send(JSON.stringify({ type: "notice", text: `Removed ${who}. They can't connect to this room again from ${reach}.${others}` }));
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
    // One seat sending faster than a person approves messages is a client
    // gone wrong, or abuse. The message is refused, not dropped silently: the
    // client keeps it and can send it again.
    if (!(await allowed(this.env.LIMIT_SENDS, `${room ?? "room"}:${nameSkeleton(name)}`))) {
      ws.send(JSON.stringify({ type: "error", error: "sending too fast; wait a minute and send again" }));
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
    this.sendAll(wire);
    // A seat that opted out is never counted. Sockets from before the counts
    // carry no room; they're counted once they reconnect.
    if (room && counted !== false) void record(this.metrics.seatActive(room, nameSkeleton(name), { messages: 1 }));
  }

  async webSocketClose(ws) {
    try {
      ws.close();
    } catch {
      // Already closed, by the sweep or an owner.
    }
    await this.left(ws);
  }

  async webSocketError(ws) {
    await this.left(ws);
  }

  async left(ws) {
    this.broadcastPresence(ws);
    if (!this.live(ws).length) await this.ctx.storage.deleteAlarm();
  }

  sendAll(wire) {
    for (const s of this.live()) {
      try {
        s.send(wire);
      } catch {
        // The socket is closing; its own close event will update presence.
      }
    }
  }

  broadcastPresence(leaving) {
    const sockets = this.live(leaving);
    const { members, signedIn, active } = presenceOf(sockets.map((s) => s.deserializeAttachment()), Date.now());
    // What the room was last told about who is active, so the sweep can
    // tell when time alone has changed it. Written only when it changes.
    const shown = JSON.stringify([...active].sort());
    if (shown !== this.meta("active_shown")) this.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('active_shown', ?)`, shown);
    const wire = JSON.stringify({ type: "presence", members, signedIn, requireSignIn: this.requireSignIn(), active });
    for (const s of sockets) {
      try {
        s.send(wire);
      } catch {
        // The socket is closing; its own close event will update presence.
      }
    }
  }
}

// Counting must never hold up or break the room: a failed write is logged
// (visible in `wrangler tail`) and the message still goes through.
function record(promise) {
  return promise.catch((err) => console.error("metrics write failed:", err?.message ?? err));
}

function toWire(row) {
  const wire = { type: "msg", seq: row.seq, from: row.sender, ts: row.ts, id: row.cid, payload: row.payload };
  // The sender's GitHub login when they were signed in: the relay vouches
  // for it, the ciphertext can't.
  if (row.sender_login) wire.login = row.sender_login;
  return wire;
}
