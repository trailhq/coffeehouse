// Coffeehouse relay: one Durable Object per room.
//
//   POST /rooms                                 -> { room, token }
//   GET  /rooms/:room/ws                        -> WebSocket (see protocol.js), credentials in headers (credentials.js)
//   GET  /config                                -> { github, credentials, rooms } (sign-in settings, see credentials.js; room policy, see rooms-policy.js)
//   POST /rooms/:room/sign-in                   -> { login } (see github.js)
//   POST /rooms/:room/leave                     -> { freed } (gives the leaver's name back, see members.js)
//   GET  /rooms/:room/badge/:key[.json]         -> "coffeehouse | N active · M members" (see badge.js)
//   GET  /metrics                               -> usage counts, when enabled (see metrics.js)
//   POST /metrics/pr                            -> 204 (a session's time to its first PR, see metrics.js)
//   POST /rooms/:room/codes                     -> { ok } (a member stores an invite code's sealed copy)
//   GET  /codes/:lookup                         -> { sealed } (see directory.js)
//   POST /rooms/:room/redeem                    -> { ok } (a private room's one-time invite admits a member)
//   POST /repos/:repoKey/rooms                  -> { ok } (a member lists the room under its repo)
//   DELETE /repos/:repoKey/rooms/:room          -> { ok } (the creator takes it off)
//   GET  /repos/:repoKey/rooms                  -> { rooms } (a repo's rooms, by its first commit)
//
// The room token is checked on every connection; only its SHA-256 is stored.

import { DurableObject } from "cloudflare:workers";
import { Directory, MAX_REPO_ROOMS, validateLookup, validateRepoKey, validateSealed } from "./directory.js";
import { effectiveVisibility, policyOf, roomsConfig } from "./rooms-policy.js";
import { BADGE_HEADERS, badgeJson, badgeKey, badgeSvg, isBadgeKey } from "./badge.js";
import { allowed, clientKey, tooMany } from "./limits.js";
import { Metrics, installFrom, metricsResponse, prResponse } from "./metrics.js";
import { SignInError, admit, checkGitHubUser, claim, githubConfig, isOwner, publicConfig } from "./github.js";
import { leave } from "./members.js";
import { createKeyTables, dropDevice, dropFromRoom, dropName, hasKey, keysOf, publishKey, storeWrapped, wrappedFor } from "./room-keys.js";
import { SILENT_CLOSE, SWEEP_MS, isActive, isSilent, presenceOf, turnTime } from "./presence.js";
import { installTag, roomCounts } from "./room-counts.js";
import { LINK_CODE_MS, LINK_CODES_PER_NAME, aliasesFrame, canonicalOf, linkVerdict, newLinkCode, normalLinkCode } from "./aliases.js";
import {
  FEATURES,
  MAX_INNER_ROOMS,
  MAX_MESSAGES_PER_ROOM,
  MAX_ROOMS_PER_SEAT_PER_DAY,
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
import { credentialsFrom, relayConfig } from "./credentials.js";

// A code's sealed copy, for whoever has the code: the plugin, or the site's
// /join page, which opens the invite in the browser to show who it is from.
// The copy is useless without the code, and the lookup is derived from the
// code by scrypt, so any web page may ask (CORS *, as the badge does). A
// simple GET with no credentials, so browsers send no preflight.
async function lookupCode(lookup, request, env) {
  if (!(await allowed(env.LIMIT_CONNECTS, clientKey(request)))) return tooMany("code lookups");
  try {
    validateLookup(lookup);
  } catch {
    return new Response("no such code", { status: 404 });
  }
  const found = await env.DIRECTORY.getByName(`code:${lookup}`).get();
  if (found?.retired) return new Response(found.retired, { status: 410 });
  return found ? Response.json(found) : new Response("no such code", { status: 404 });
}

const CODE_CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Expose-Headers": "Retry-After" };

function withCors(response) {
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(CODE_CORS)) headers.set(k, v);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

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
      let visibility = null;
      try {
        const body = await request.json();
        if (typeof body?.creator === "string" && /^[A-Za-z0-9_-]{43}$/.test(body.creator)) creator = body.creator;
        if (body?.visibility === "public" || body?.visibility === "private") visibility = body.visibility;
      } catch {
        // No body: a client from before sign-in.
      }
      const policy = policyOf(env);
      if (policy.privateOnly && visibility === "public") return new Response("this relay allows private rooms only", { status: 400 });
      await stub.init(await sha256(token), creator, policy.privateOnly ? "private" : visibility);
      ctx.waitUntil(record(new Metrics(env.METRICS).roomCreated(room)));
      return Response.json({ room, token });
    }

    if (request.method === "GET" && url.pathname === "/metrics") {
      return metricsResponse(request, env);
    }

    if (request.method === "POST" && url.pathname === "/metrics/pr") {
      if (!env.METRICS) return new Response("not found", { status: 404 });
      if (!(await allowed(env.LIMIT_PRS, clientKey(request)))) return tooMany("reports");
      return prResponse(request, env);
    }

    if (request.method === "GET" && url.pathname === "/config") {
      return Response.json({ ...relayConfig(publicConfig(githubConfig(env))), rooms: roomsConfig(policyOf(env)) });
    }

    const codes = url.pathname.match(/^\/rooms\/([^/]+)\/(?:codes|redeem)$/);
    if (codes && request.method === "POST") {
      if (!(await allowed(env.LIMIT_CONNECTS, clientKey(request)))) return tooMany("invite requests");
      try {
        validateRoomId(codes[1]);
      } catch (err) {
        return new Response(err.message, { status: 400 });
      }
      return env.ROOMS.getByName(codes[1]).fetch(request);
    }

    const code = url.pathname.match(/^\/codes\/([^/]+)$/);
    if (code && request.method === "GET") return withCors(await lookupCode(code[1], request, env));

    const repo = url.pathname.match(/^\/repos\/([^/]+)\/rooms(?:\/([^/]+))?$/);
    if (repo) {
      if (!policyOf(env).repoDirectory) return new Response("this relay has no repo directory", { status: 404 });
      try {
        validateRepoKey(repo[1]);
      } catch (err) {
        return new Response(err.message, { status: 400 });
      }
      if (request.method === "GET" && !repo[2]) {
        if (!(await allowed(env.LIMIT_CONNECTS, clientKey(request)))) return tooMany("repo lookups");
        return Response.json({ rooms: await repoRooms(env, repo[1]) });
      }
      if (!(await allowed(env.LIMIT_CONNECTS, clientKey(request)))) return tooMany("repo listings");
      let roomId;
      try {
        roomId = validateRoomId(request.method === "DELETE" ? repo[2] : (await request.clone().json())?.room);
      } catch {
        return new Response("bad room id", { status: 400 });
      }
      if ((request.method === "POST" && !repo[2]) || request.method === "DELETE") return env.ROOMS.getByName(roomId).fetch(request);
    }

    const signIn = url.pathname.match(/^\/rooms\/([^/]+)\/(sign-in|leave)$/);
    if (signIn && request.method === "POST") {
      if (signIn[2] === "leave" && !(await allowed(env.LIMIT_CONNECTS, clientKey(request)))) return tooMany("leave requests");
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

export { Directory };

// How many invite codes a public room keeps before it must be rotated.
// Not exported: the Workers runtime takes every export of this module for a
// handler, and refuses to start on anything else.
const MAX_CODES_PER_ROOM = 100;
// How many codes one member may make for a room. A client keeps the one it
// made, so more than one means it lost it; each member counts once against
// MAX_CODES_PER_ROOM.
const MAX_CODES_PER_MEMBER = 20;
// A private room's invites that are neither used nor expired.
const MAX_OPEN_TICKETS = 100;
// How long an offer to hand a coffeehouse over stands. Long enough for
// someone away for a few days to see it, short enough that a forgotten offer
// doesn't hand the house over months later.
const HAND_OVER_MS = 7 * 24 * 60 * 60 * 1000;

// A repo's rooms, each with how many people are in it (a public room's). A
// room nobody is in any more, its last member gone, isn't offered: it's
// taken off the list here, so a newcomer starts a room of their own.
async function repoRooms(env, repoKey) {
  const entry = env.DIRECTORY.getByName(`repo:${repoKey}`);
  const listed = await entry.listRooms();
  const counted = await Promise.all(listed.map(async (r) => ({ r, seen: await env.ROOMS.getByName(r.room).listing() })));
  const rooms = [];
  for (const { r, seen } of counted) {
    if (seen.empty) {
      await entry.dropRoom(r.room);
      continue;
    }
    rooms.push(seen.members == null ? r : { ...r, members: seen.members });
  }
  return rooms;
}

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
  //   4: GitHub sign-in (devices, removed, sender_login).
  //   5: codes, the invite codes this room's members made (directory.js).
  //   6: admitted and tickets, for private rooms.
  //   7: repos, the repo keys this room is listed under (directory.js).
  //   8: former_tokens, the room tokens rotated away (members keep using them).
  //   9: rooms inside this coffeehouse (rooms, room_messages, room_members,
  //      room_reads). The tables above stay as they are: they are the main
  //      room. visibility and epoch are kept for private rooms.
  //  10: private rooms' keys (member_keys, room_keys, see room-keys.js),
  //      and on each member row the name as they typed it (display, for
  //      someone added to a room by another) and their sealed look.
  //  11: member_installs, which install each name connected from (room-counts.js).
  //  12: one person, one name (aliases.js): aliases, a person's other names
  //      folded into the one they keep; name_devices, member secrets that
  //      may connect under a name they didn't claim (a person's other
  //      computer, linked); link_codes, the one-time codes that link one.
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
      this.sql.exec(`CREATE TABLE IF NOT EXISTS codes (lookup TEXT PRIMARY KEY, created_at INTEGER NOT NULL)`);
      this.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('schema', '5')`);
    }
    if (version < 6) {
      // A private room lets in only the member secrets in admitted: its
      // members when it went private, and whoever redeemed a ticket since.
      this.sql.exec(`CREATE TABLE IF NOT EXISTS admitted (secret_hash TEXT PRIMARY KEY, via TEXT NOT NULL, at INTEGER NOT NULL)`);
      this.sql.exec(`CREATE TABLE IF NOT EXISTS tickets (
        hash TEXT PRIMARY KEY,
        lookup TEXT NOT NULL,
        created_by TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        redeemed_by TEXT,
        redeemed_name TEXT,
        redeemed_at INTEGER
      )`);
      this.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('schema', '6')`);
    }
    if (version < 7) {
      this.sql.exec(`CREATE TABLE IF NOT EXISTS repos (repo_key TEXT PRIMARY KEY)`);
      this.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('schema', '7')`);
    }
    if (version < 8) {
      this.sql.exec(`CREATE TABLE IF NOT EXISTS former_tokens (hash TEXT PRIMARY KEY, until INTEGER NOT NULL)`);
      this.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('schema', '8')`);
    }
    if (version < 9) {
      this.sql.exec(`CREATE TABLE IF NOT EXISTS rooms (
        rid TEXT PRIMARY KEY,
        meta TEXT NOT NULL,
        visibility TEXT NOT NULL,
        created_by TEXT NOT NULL,
        created_by_name TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        archived_at INTEGER,
        epoch INTEGER NOT NULL DEFAULT 0
      )`);
      this.sql.exec(`CREATE TABLE IF NOT EXISTS room_messages (
        rid TEXT NOT NULL,
        seq INTEGER NOT NULL,
        sender TEXT NOT NULL,
        sender_login TEXT,
        ts INTEGER NOT NULL,
        cid TEXT NOT NULL UNIQUE,
        payload TEXT NOT NULL,
        epoch INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (rid, seq)
      )`);
      this.sql.exec(`CREATE TABLE IF NOT EXISTS room_members (
        rid TEXT NOT NULL,
        name TEXT NOT NULL,
        display TEXT NOT NULL,
        added_by TEXT NOT NULL,
        at INTEGER NOT NULL,
        PRIMARY KEY (rid, name)
      )`);
      this.sql.exec(`CREATE TABLE IF NOT EXISTS room_reads (rid TEXT NOT NULL, name TEXT NOT NULL, seq INTEGER NOT NULL, PRIMARY KEY (rid, name))`);
      this.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('schema', '9')`);
    }
    if (version < 10) {
      createKeyTables(this.sql);
      this.sql.exec(`ALTER TABLE members ADD COLUMN display TEXT`);
      this.sql.exec(`ALTER TABLE members ADD COLUMN look TEXT`);
      this.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('schema', '10')`);
    }
    if (version < 11) {
      // Which install each name has connected from, as this coffeehouse's own
      // scramble of it (room-counts.js), never the id: so an event in a room can
      // count users, an agent on its person's machine being the same one.
      this.sql.exec(`CREATE TABLE IF NOT EXISTS member_installs (name TEXT NOT NULL, tag TEXT NOT NULL, seen_at INTEGER NOT NULL, PRIMARY KEY (name, tag))`);
      this.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('schema', '11')`);
    }
    if (version < 12) {
      this.sql.exec(`CREATE TABLE IF NOT EXISTS aliases (name TEXT PRIMARY KEY, display TEXT NOT NULL, to_name TEXT NOT NULL, at INTEGER NOT NULL)`);
      this.sql.exec(`CREATE TABLE IF NOT EXISTS name_devices (secret_hash TEXT PRIMARY KEY, name TEXT NOT NULL, at INTEGER NOT NULL)`);
      this.sql.exec(`CREATE TABLE IF NOT EXISTS link_codes (hash TEXT PRIMARY KEY, name TEXT NOT NULL, expires_at INTEGER NOT NULL)`);
      this.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('schema', '12')`);
    }
    // Who made each standing code (their member-secret hash), so a member's
    // newer code takes the place of their older one in the count. Added in
    // place rather than as a schema version: it needs no backfill (older
    // codes have no maker and keep counting), and a column that's there is fine.
    // Only a column already there is skipped: any other failure is real.
    const hasMember = this.sql.exec(`PRAGMA table_info(codes)`).toArray().some((c) => c.name === "member");
    if (!hasMember) this.sql.exec(`ALTER TABLE codes ADD COLUMN member TEXT`);
  }

  // ---- Rooms inside this coffeehouse ----

  innerRoom(rid) {
    return this.sql.exec(`SELECT rid, visibility, epoch FROM rooms WHERE rid = ? AND archived_at IS NULL`, rid).toArray()[0] ?? null;
  }

  follows(rid, skeleton) {
    return this.sql.exec(`SELECT 1 FROM room_members WHERE rid = ? AND name = ?`, rid, skeleton).toArray().length > 0;
  }

  // A member's name as they type it: as they last connected with it, or,
  // from before the relay kept that, as someone online now uses it, or as
  // whoever asked typed it.
  displayOf(skeleton, typed) {
    const kept = this.memberRow(skeleton)?.display;
    if (kept) return kept;
    for (const ws of this.live()) {
      const n = ws.deserializeAttachment().name;
      if (nameSkeleton(n) === skeleton) return n;
    }
    return typed;
  }

  // The rooms as one member sees them. A private room is left out for
  // anyone who isn't in it, and carries its key wrapped for this device
  // (secretHash) when a member wrapped it for this device.
  roomsFrame(skeleton, secretHash = null) {
    const rooms = [];
    for (const r of this.sql.exec(`SELECT rid, meta, visibility, created_by_name, epoch FROM rooms WHERE archived_at IS NULL ORDER BY created_at, rid`).toArray()) {
      const members = this.sql.exec(`SELECT name, display FROM room_members WHERE rid = ? ORDER BY at, name`, r.rid).toArray();
      const joined = members.some((m) => m.name === skeleton);
      if (r.visibility === "private" && !joined) continue;
      const key = r.visibility === "private" ? wrappedFor(this.sql, r.rid, r.epoch, secretHash) : null;
      const last = this.sql.exec(`SELECT COALESCE(MAX(seq), 0) AS seq, COALESCE(MAX(ts), 0) AS ts FROM room_messages WHERE rid = ?`, r.rid).toArray()[0];
      rooms.push({
        id: r.rid,
        meta: r.meta,
        visibility: r.visibility,
        joined,
        members: members.map((m) => m.display),
        lastSeq: last.seq,
        lastTs: last.ts,
        epoch: r.epoch,
        createdBy: r.created_by_name,
        ...(key && { key }),
      });
    }
    // Archived rooms: gone from every list, their sealed names sent apart so
    // clients keep the names taken. Older clients ignore the field.
    const archived = this.sql
      .exec(`SELECT rid, meta, visibility FROM rooms WHERE archived_at IS NOT NULL ORDER BY created_at, rid`)
      .toArray()
      .filter((r) => r.visibility !== "private" || this.follows(r.rid, skeleton))
      .map((r) => ({ id: r.rid, meta: r.meta }));
    return { type: "rooms", rooms, ...(archived.length && { archived }), features: FEATURES };
  }

  // Tells every connection that asked for rooms how they now stand.
  broadcastRooms() {
    for (const ws of this.live()) {
      const a = ws.deserializeAttachment();
      if (a.rooms !== true) continue;
      try {
        ws.send(JSON.stringify(this.roomsFrame(nameSkeleton(a.name), a.secretHash)));
      } catch {
        // Closing.
      }
    }
  }

  // To the connections that asked for rooms and follow this one.
  sendRoom(rid, wire) {
    for (const ws of this.live()) {
      const a = ws.deserializeAttachment();
      if (a.rooms !== true || !this.follows(rid, nameSkeleton(a.name))) continue;
      try {
        ws.send(wire);
      } catch {
        // Closing.
      }
    }
  }

  // A room frame (create, join, leave), or a send, sync or read that names
  // a room. Returns once it has answered.
  async innerFrame(ws, frame) {
    const { name, login, room: house, counted, install, secretHash } = ws.deserializeAttachment();
    const skeleton = nameSkeleton(name);
    const refuse = (error) => ws.send(JSON.stringify({ type: "error", error }));
    const notice = (text) => ws.send(JSON.stringify({ type: "notice", text }));

    // The list again, for a member about to offer to start a room that may
    // already be there.
    if (frame.type === "rooms") return ws.send(JSON.stringify(this.roomsFrame(skeleton, secretHash)));

    if (frame.type === "room_create") {
      // A private room's key is one the rest of the coffeehouse never holds:
      // its starter's client made it and wrapped it for its own device, whose
      // public key it published on connecting (see room-keys.js).
      if (frame.visibility === "private" && !hasKey(this.sql, secretHash)) return refuse("this device has no key for private rooms yet; update Coffeehouse and reconnect");
      if (this.sql.exec(`SELECT 1 FROM rooms WHERE rid = ?`, frame.rid).toArray().length) return refuse("that room id is taken; make a new one");
      const live = this.sql.exec(`SELECT COUNT(*) AS n FROM rooms WHERE archived_at IS NULL`).one().n;
      if (live >= MAX_INNER_ROOMS) return refuse(`this coffeehouse has ${MAX_INNER_ROOMS} rooms; that is the most it holds`);
      const now = Date.now();
      const mine = this.sql.exec(`SELECT COUNT(*) AS n FROM rooms WHERE created_by = ? AND created_at > ?`, skeleton, now - 24 * 60 * 60 * 1000).one().n;
      if (mine >= MAX_ROOMS_PER_SEAT_PER_DAY) return refuse(`you started ${MAX_ROOMS_PER_SEAT_PER_DAY} rooms in the last day; that is the most one member can`);
      // Checked before the room is stored, so a refusal leaves nothing.
      if (frame.visibility === "private") {
        const own = this.sql.exec(`SELECT kid FROM member_keys WHERE secret_hash = ?`, secretHash).one().kid;
        if (!frame.keys.some((k) => k.kid === own)) return refuse("a private room's key must be wrapped for this device");
      }
      this.sql.exec(
        `INSERT INTO rooms (rid, meta, visibility, created_by, created_by_name, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
        frame.rid,
        frame.meta,
        frame.visibility,
        skeleton,
        name,
        now,
      );
      this.sql.exec(`INSERT INTO room_members (rid, name, display, added_by, at) VALUES (?, ?, ?, ?, ?)`, frame.rid, skeleton, name, skeleton, now);
      if (frame.visibility === "private") storeWrapped(this.sql, { rid: frame.rid, epoch: 0, skeleton, keys: frame.keys, by: skeleton, now });
      const where = { room: frame.rid, roomVisibility: frame.visibility, pluginVersion: frame.pluginVersion };
      this.installEvent({ install, counted, room: house }, "room_created", where);
      this.installEvent({ install, counted, room: house }, "room_joined", where, { rid: frame.rid, name: skeleton });
      this.broadcastRooms();
      return notice("Room started.");
    }

    const rid = frame.room;
    const inner = this.innerRoom(rid);
    if (!inner) return refuse("no such room in this coffeehouse");
    const following = this.follows(rid, skeleton);

    if (frame.type === "room_join") {
      if (inner.visibility === "private" && !following) return refuse("that room is private: someone in it has to add you");
      if (!following) {
        this.sql.exec(`INSERT INTO room_members (rid, name, display, added_by, at) VALUES (?, ?, ?, ?, ?)`, rid, skeleton, name, skeleton, Date.now());
        this.installEvent({ install, counted, room: house }, "room_joined", { room: rid, roomVisibility: inner.visibility, pluginVersion: frame.pluginVersion }, { rid, name: skeleton });
        this.broadcastRooms();
      }
      return notice("Joined the room.");
    }

    // Someone in a room adds another member of the coffeehouse to it. A
    // private room's key comes wrapped for each of their devices; adding
    // someone already in it hands the key to a device of theirs that lacks it.
    if (frame.type === "room_add") {
      if (!following) return refuse("only someone in that room can add people to it; join it first");
      const target = nameSkeleton(frame.name);
      const row = this.memberRow(target);
      if (!row) return refuse(`nobody called ${frame.name} is in this coffeehouse; send them an invite`);
      const display = this.displayOf(target, frame.name);
      const already = this.follows(rid, target);
      const now = Date.now();
      if (inner.visibility === "private") {
        if (!frame.keys) return refuse("adding someone to a private room needs its key, wrapped for them; update Coffeehouse");
        const stored = storeWrapped(this.sql, { rid, epoch: inner.epoch, skeleton: target, keys: frame.keys, by: skeleton, now });
        if (stored === 0) return refuse(`${display} can't hold a private room's key yet: they need to update Coffeehouse, then be added again`);
      }
      if (already) {
        if (inner.visibility === "private") this.broadcastRooms();
        return notice(inner.visibility === "private" ? `${display} is already in the room; their devices have its key now.` : `${display} is already in the room.`);
      }
      this.sql.exec(`INSERT INTO room_members (rid, name, display, added_by, at) VALUES (?, ?, ?, ?, ?)`, rid, target, display, skeleton, now);
      this.broadcastRooms();
      return notice(`Added ${display} to the room.`);
    }

    // Archive: the room's creator, or the coffeehouse's creator or owner.
    // Hidden from every list and closed to sends; its messages and its name
    // stay (archived_at is set, nothing is deleted).
    if (frame.type === "room_archive") {
      const { githubId } = ws.deserializeAttachment();
      const row = this.sql.exec(`SELECT created_by FROM rooms WHERE rid = ?`, rid).one();
      const allowed = row.created_by === skeleton || this.isCreator(secretHash) || (githubId != null && this.isOwner(githubId, login));
      if (!allowed) return refuse("only whoever started that room, or the coffeehouse's creator or owner, can archive it");
      this.sql.exec(`UPDATE rooms SET archived_at = ? WHERE rid = ?`, Date.now(), rid);
      this.broadcastRooms();
      return notice("Room archived.");
    }

    if (frame.type === "room_leave") {
      if (following) {
        this.sql.exec(`DELETE FROM room_members WHERE rid = ? AND name = ?`, rid, skeleton);
        // Back in only when someone adds them again, with the key then.
        if (inner.visibility === "private") dropFromRoom(this.sql, rid, skeleton);
        this.broadcastRooms();
      }
      return notice("Left the room.");
    }

    if (!following) return refuse("join that room first");

    if (frame.type === "sync") {
      const rows = this.sql
        .exec(`SELECT rid, seq, sender, sender_login, ts, cid, payload FROM room_messages WHERE rid = ? AND seq > ? ORDER BY seq`, rid, frame.since)
        .toArray();
      for (const row of rows) ws.send(JSON.stringify(toWire(row)));
      for (const r of this.sql.exec(`SELECT name, seq FROM room_reads WHERE rid = ?`, rid).toArray()) {
        ws.send(JSON.stringify({ type: "read", room: rid, name: r.name, seq: r.seq }));
      }
      return;
    }

    if (frame.type === "read") {
      const last = this.sql.exec(`SELECT COALESCE(MAX(seq), 0) AS n FROM room_messages WHERE rid = ?`, rid).one().n;
      const seq = Math.min(frame.seq, last);
      const prev = this.sql.exec(`SELECT seq FROM room_reads WHERE rid = ? AND name = ?`, rid, name).toArray();
      if (prev.length && prev[0].seq >= seq) return;
      this.sql.exec(`INSERT OR REPLACE INTO room_reads (rid, name, seq) VALUES (?, ?, ?)`, rid, name, seq);
      this.sendRoom(rid, JSON.stringify({ type: "read", room: rid, name, seq }));
      return;
    }

    // frame.type === "send"
    const dup = this.sql.exec(`SELECT rid, seq, sender, sender_login, ts, cid, payload FROM room_messages WHERE cid = ?`, frame.id).toArray();
    if (dup.length > 0) {
      ws.send(JSON.stringify(toWire(dup[0])));
      return;
    }
    if (!(await allowed(this.env.LIMIT_SENDS, `${house ?? "room"}:${skeleton}`))) return refuse("sending too fast; wait a minute and send again");
    const stats = this.sql.exec(`SELECT COUNT(*) AS n, COALESCE(MAX(seq), 0) AS last FROM room_messages WHERE rid = ?`, rid).one();
    if (stats.n >= MAX_MESSAGES_PER_ROOM) return refuse("room is full; start a new room");
    const row = this.sql
      .exec(
        `INSERT INTO room_messages (rid, seq, sender, sender_login, ts, cid, payload, epoch) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING rid, seq, sender, sender_login, ts, cid, payload`,
        rid,
        stats.last + 1,
        name,
        login ?? null,
        Date.now(),
        frame.id,
        frame.payload,
        inner.epoch,
      )
      .one();
    this.sendRoom(rid, JSON.stringify(toWire(row)));
    // Counted against the coffeehouse and the seat, as a main-room message
    // is: the seat counts never say which room. The install's message_sent
    // does, by the room's hash (see metrics.js).
    if (house && counted !== false) void record(this.metrics.seatActive(house, skeleton, { messages: 1 }));
    if (frame.event === "message_sent") {
      this.installEvent({ install, counted, room: house }, "message_sent", { sentBy: frame.sentBy, agent: install?.agent, room: rid, roomVisibility: inner.visibility, pluginVersion: frame.pluginVersion }, { rid, name: skeleton, messages: stats.last });
    }
  }

  meta(key) {
    const row = this.sql.exec(`SELECT value FROM meta WHERE key = ?`, key).toArray();
    return row.length ? row[0].value : null;
  }

  visibility() {
    return effectiveVisibility(this.meta("visibility") ?? undefined, policyOf(this.env));
  }

  // A P0 event the relay sees for itself, for a connection's install: in
  // this coffeehouse, at the relay's time (a message's is the time the room
  // shows for it), in the connection's time zone. None for a client that
  // opted out, or one from before install ids.
  // An event in a room (inRoom: { rid, name, messages? }, rid null for main)
  // also says who was in it and how many messages it had before (messages,
  // when the caller knows it, else read): see room-counts.js. Read here, at
  // once and locally, then worked out with the write, which nothing waits for.
  // Every event says which code made it: the local server (the connection's
  // version) and the plugin's files (the frame's plugin version, else the
  // connection's, else none).
  installEvent({ install, counted, room }, event, extra = {}, inRoom = null) {
    if (!install || counted === false) return;
    const seen = inRoom ? this.roomNow(inRoom) : null;
    const { pluginVersion, ...rest } = extra;
    void record(
      this.metrics.eventRecorded({
        event,
        install: install.id,
        eventTimezone: install.currentTimezone ?? install.timezone,
        house: room,
        houseVisibility: this.visibility(),
        ...rest,
        serverVersion: install.version ?? null,
        pluginVersion: pluginVersion ?? install.pluginVersion ?? null,
        ...(seen && { counts: this.countsFrom(seen, install.id) }),
      }),
    );
  }

  // Who is in a room right now, for the counts on an event in it: the room's
  // member names (its own list, or the coffeehouse's for main), the installs
  // this coffeehouse has seen them on, and the open connections, active or
  // not. Local reads only. A part that can't be read is null.
  roomNow({ rid, name, messages }) {
    const read = (f) => {
      try {
        return f();
      } catch {
        return null;
      }
    };
    const now = Date.now();
    return {
      self: name,
      // A name folded into another (aliases.js) stays reserved in members but
      // is the same person: not a member of its own.
      members: read(() => (rid ? this.sql.exec(`SELECT name FROM room_members WHERE rid = ?`, rid) : this.sql.exec(`SELECT name FROM members WHERE name NOT IN (SELECT name FROM aliases)`)).toArray().map((r) => r.name)),
      stored: read(() => this.sql.exec(`SELECT name, tag FROM member_installs`).toArray().map((r) => ({ name: r.name, tag: r.tag }))),
      live: read(() =>
        this.live()
          .map((ws) => ws.deserializeAttachment())
          .map((a) => ({ name: nameSkeleton(a.name), id: a.install?.id ?? null, active: isActive(a, now) })),
      ),
      roomMessages: Number.isInteger(messages) ? messages : read(() => (rid ? this.sql.exec(`SELECT COALESCE(MAX(seq), 0) AS n FROM room_messages WHERE rid = ?`, rid) : this.sql.exec(`SELECT COALESCE(MAX(seq), 0) AS n FROM messages`)).one().n),
    };
  }

  async countsFrom(seen, id) {
    const tag = (i) => (i ? this.tagOf(i).catch(() => null) : null);
    const live = seen.live && (await Promise.all(seen.live.map(async (l) => ({ name: l.name, tag: await tag(l.id), active: l.active }))));
    return { ...roomCounts({ members: seen.members, stored: seen.stored, live, self: { name: seen.self, tag: await tag(id) } }), room_messages: seen.roomMessages };
  }

  // This coffeehouse's scramble of an install id, from a key of its own made
  // the first time it's needed.
  tagOf(id) {
    this.tags ??= new Map();
    if (!this.tags.has(id)) {
      if (!this.meta("install_tag_key")) {
        const key = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, "0")).join("");
        this.sql.exec(`INSERT OR IGNORE INTO meta (key, value) VALUES ('install_tag_key', ?)`, key);
      }
      // A scramble that failed is tried again next time, not kept as failed.
      const made = installTag(this.meta("install_tag_key"), id);
      made.catch(() => this.tags.delete(id));
      this.tags.set(id, made);
    }
    return this.tags.get(id);
  }

  // A name that left or was removed: which installs it connected from goes too.
  // Only for the counts, so it never stands in the way of the leaving.
  forgetInstalls(skeleton) {
    try {
      this.sql.exec(`DELETE FROM member_installs WHERE name = ?`, skeleton);
    } catch (err) {
      console.error(`coffeehouse: couldn't forget ${skeleton}'s installs: ${err.message}`);
    }
  }

  // A name folded into another (foldName): the installs it connected from
  // are the kept name's. Only for the counts, so it never stands in the way.
  moveInstalls(from, to) {
    try {
      this.sql.exec(`INSERT INTO member_installs (name, tag, seen_at) SELECT ?, tag, seen_at FROM member_installs WHERE name = ? ON CONFLICT (name, tag) DO UPDATE SET seen_at = MAX(seen_at, excluded.seen_at)`, to, from);
      this.sql.exec(`DELETE FROM member_installs WHERE name = ?`, from);
    } catch (err) {
      console.error(`coffeehouse: couldn't move ${from}'s installs to ${to}: ${err.message}`);
    }
  }

  // A counted install connected under this name: kept as its scramble.
  async noteInstall(skeleton, id) {
    const tag = await this.tagOf(id);
    this.sql.exec(`INSERT INTO member_installs (name, tag, seen_at) VALUES (?, ?, ?) ON CONFLICT (name, tag) DO UPDATE SET seen_at = excluded.seen_at`, skeleton, tag, Date.now());
  }

  // Why a private room won't let this member secret in, or null.
  privateRefusal(secretHash) {
    if (this.visibility() !== "private") return null;
    const admitted = this.sql.exec(`SELECT 1 FROM admitted WHERE secret_hash = ?`, secretHash).toArray().length > 0;
    // A room the relay's policy (ROOM_VISIBILITY) made private, from before
    // visibility or stored as public: nobody was admitted, so the members it
    // knew stay.
    const before = this.meta("visibility") !== "private" && this.isMemberSecret(secretHash);
    return admitted || before ? null : "this is a private room: join with an invite code";
  }

  // Why this token won't do for this member secret, or null. The current
  // token admits anyone; a token rotated away admits only members the room
  // already knows, so a leaked old invite lets nobody new in.
  async tokenRefusal(tokenHash, secretHash) {
    const current = this.meta("token_hash");
    if (current && safeEqual(tokenHash, current)) return null;
    const former = this.sql.exec(`SELECT 1 FROM former_tokens WHERE hash = ?`, tokenHash).toArray().length > 0;
    if (!former) return { status: 403, reason: "wrong room token" };
    return this.isMemberSecret(secretHash) ? null : { status: 403, reason: "this room's invite was changed; ask a member for the new one" };
  }

  isCreator(secretHash) {
    const creator = this.meta("creator_hash");
    return Boolean(creator && secretHash && safeEqual(creator, secretHash));
  }

  // The room as a connection sees it. The badge key is the pinned one when
  // there is one (a rotated room), else derived from the token as always.
  // tokenCurrent: false when this connection used a token rotated away, so
  // its plugin can pick up the new invite (from the repo) before it makes
  // codes that would carry the old one.
  // who is the connection's { name, githubId, login }: a pending hand-over
  // shows only to the member it's offered to and to the creator, and owner
  // says whether this connection's GitHub account owns the house, so a
  // plugin's cached ownership follows a hand-over.
  async roomFrame(secretHash, tokenHash = null, who = {}) {
    const current = this.meta("token_hash");
    const badge = this.meta("badge_key") ?? (await badgeKey(current));
    const tokenCurrent = tokenHash ? safeEqual(tokenHash, current) : true;
    const creator = this.isCreator(secretHash);
    const frame = { type: "room", visibility: this.visibility(), creator, badgeKey: badge, tokenCurrent };
    const offer = this.handOver();
    if (offer && this.offeredTo(offer, who.name, secretHash)) frame.handOverToYou = { from: offer.from, at: offer.at };
    if (offer && creator) frame.handOverPending = { to: offer.toName, at: offer.at };
    const declined = this.metaJson("hand_over_declined");
    if (declined && creator) frame.handOverDeclined = { by: declined.by, at: declined.at };
    frame.owner = who.githubId != null && this.isOwner(who.githubId, who.login);
    const handed = this.metaJson("handed_over");
    // Only for a while: someone who joins months later isn't told of an old hand-over.
    if (handed && Date.now() - handed.at <= HAND_OVER_MS) frame.handedOver = { from: handed.from, to: handed.to, at: handed.at };
    return frame;
  }

  metaJson(key) {
    const value = this.meta(key);
    return value == null ? null : JSON.parse(value);
  }

  // The pending offer to hand this coffeehouse over, or null. One past
  // HAND_OVER_MS is cleared here, so it shows nowhere and can't be accepted.
  handOver() {
    const offer = this.metaJson("hand_over");
    if (offer && Date.now() - offer.at > HAND_OVER_MS) {
      this.sql.exec(`DELETE FROM meta WHERE key = 'hand_over'`);
      return null;
    }
    return offer;
  }

  // Whether this connection is the member an offer was made to: under the
  // offered name, and with that member's own secret, or a device of the
  // GitHub account they had when it was made. The name alone isn't enough:
  // it can be freed while the offer stands (a rename, a removal, sign-in
  // becoming required) and taken by someone else.
  offeredTo(offer, name, secretHash) {
    if (!name || !secretHash || nameSkeleton(name) !== offer.to) return false;
    if (offer.memberSecret && safeEqual(secretHash, offer.memberSecret)) return true;
    return offer.memberGithubId != null && this.deviceRow(secretHash)?.github_id === offer.memberGithubId;
  }

  async broadcastRoom() {
    for (const ws of this.live()) {
      try {
        const { secretHash, tokenHash, name, githubId, login } = ws.deserializeAttachment();
        ws.send(JSON.stringify(await this.roomFrame(secretHash, tokenHash, { name, githubId, login })));
      } catch {
        // Closing.
      }
    }
  }

  // Retires every standing code this room made (a room going private, or
  // rotated): each keeps its reason, so nobody learns a code never existed
  // and no other room can claim it. One that can't be reached now is still
  // forgotten here; the room has moved on either way.
  async retireCodes(reason) {
    for (const { lookup } of this.sql.exec(`SELECT lookup FROM codes`).toArray()) {
      try {
        await this.env.DIRECTORY.getByName(`code:${lookup}`).retire(reason);
      } catch (err) {
        console.error(`retiring a code failed: ${err?.message ?? err}`);
      }
    }
    this.sql.exec(`DELETE FROM codes`);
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
    return this.sql.exec(`SELECT secret_hash, github_id, login, display, look FROM members WHERE name = ?`, skeleton).toArray()[0] ?? null;
  }

  deviceRow(secretHash) {
    return this.sql.exec(`SELECT github_id, checked_at FROM devices WHERE secret_hash = ?`, secretHash).toArray()[0] ?? null;
  }

  // ---- One person, one name (aliases.js) ----

  // The name (skeleton) a member secret was linked to, or null.
  linkedName(secretHash) {
    return this.sql.exec(`SELECT name FROM name_devices WHERE secret_hash = ?`, secretHash).toArray()[0]?.name ?? null;
  }

  // Whether this member secret holds the name: its own, a device of its
  // GitHub account, or a device linked to it.
  holdsName(skeleton, secretHash) {
    const row = this.memberRow(skeleton);
    if (!row) return false;
    if (safeEqual(row.secret_hash, secretHash)) return true;
    if (row.github_id != null && this.deviceRow(secretHash)?.github_id === row.github_id) return true;
    return this.linkedName(secretHash) === skeleton;
  }

  // A link code for this name, minted for one use. A name's oldest open
  // code goes once it has LINK_CODES_PER_NAME.
  async mintLinkCode(skeleton, now = Date.now()) {
    // Hashed first, so the cap and the insert below run without a wait.
    const code = newLinkCode();
    const hash = await linkCodeHash(code);
    this.sql.exec(`DELETE FROM link_codes WHERE expires_at <= ?`, now);
    const open = this.sql.exec(`SELECT hash FROM link_codes WHERE name = ? ORDER BY expires_at`, skeleton).toArray();
    for (const r of open.slice(0, Math.max(0, open.length - LINK_CODES_PER_NAME + 1))) this.sql.exec(`DELETE FROM link_codes WHERE hash = ?`, r.hash);
    const expiresAt = now + LINK_CODE_MS;
    this.sql.exec(`INSERT INTO link_codes (hash, name, expires_at) VALUES (?, ?, ?)`, hash, skeleton, expiresAt);
    return { code, expiresAt };
  }

  // The name a link code was for, used up; null when there's no such code
  // standing. `only`: use it up only if it is for this name.
  async takeLinkCode(code, only = null, now = Date.now()) {
    const hash = await linkCodeHash(code);
    return hash ? this.takeLinkCodeHash(hash, only, now) : null;
  }

  // The same, from the code's hash. Synchronous, so nothing else can use
  // the code between finding it and deleting it.
  takeLinkCodeHash(hash, only = null, now = Date.now()) {
    const row = this.sql.exec(`SELECT name, expires_at FROM link_codes WHERE hash = ?`, hash).toArray()[0];
    if (!row || row.expires_at <= now || (only && row.name !== only)) return null;
    this.sql.exec(`DELETE FROM link_codes WHERE hash = ?`, hash);
    return row.name;
  }

  // Folds the name `from` into `to` (skeletons): `from` becomes an alias of
  // `to`, the secret that held it (fromSecret) a device of `to`, and its
  // rooms and private-room keys `to`'s. `from` stays reserved for its own
  // secret, so nobody else can take it and receive what's sent to it.
  foldName(from, fromDisplay, to, fromSecret, now = Date.now()) {
    // A name folded into `from` before now stands for `to`; and `to` was
    // never an alias of `from` (that would loop).
    this.sql.exec(`DELETE FROM aliases WHERE name = ?`, to);
    this.sql.exec(`UPDATE aliases SET to_name = ? WHERE to_name = ?`, to, from);
    this.sql.exec(`INSERT OR REPLACE INTO aliases (name, display, to_name, at) VALUES (?, ?, ?, ?)`, from, fromDisplay, to, now);
    this.sql.exec(`UPDATE name_devices SET name = ? WHERE name = ?`, to, from);
    if (fromSecret) this.sql.exec(`INSERT OR REPLACE INTO name_devices (secret_hash, name, at) VALUES (?, ?, ?)`, fromSecret, to, now);
    // Its private-room keys go with it: room keys are wrapped per device,
    // so the device keeps reading the rooms it could.
    this.sql.exec(`UPDATE member_keys SET name = ? WHERE name = ?`, to, from);
    this.moveInstalls(from, to);
    const toDisplay = this.displayOf(to, to);
    let moved = false;
    for (const { rid } of this.sql.exec(`SELECT rid FROM room_members WHERE name = ?`, from).toArray()) {
      this.sql.exec(`INSERT OR IGNORE INTO room_members (rid, name, display, added_by, at) VALUES (?, ?, ?, ?, ?)`, rid, to, toDisplay, to, now);
      moved = true;
    }
    this.sql.exec(`DELETE FROM room_members WHERE name = ?`, from);
    return moved;
  }

  // A name given up or removed: what tied other names and devices to it.
  forgetLinks(skeleton) {
    this.sql.exec(`DELETE FROM aliases WHERE to_name = ? OR name = ?`, skeleton, skeleton);
    this.sql.exec(`DELETE FROM name_devices WHERE name = ?`, skeleton);
    this.sql.exec(`DELETE FROM link_codes WHERE name = ?`, skeleton);
  }

  aliasMap() {
    return new Map(this.sql.exec(`SELECT name, to_name FROM aliases`).toArray().map((r) => [r.name, r.to_name]));
  }

  aliases() {
    const rows = this.sql.exec(`SELECT name, display, to_name FROM aliases ORDER BY at`).toArray();
    return aliasesFrame(rows, (s) => this.displayOf(s, s));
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

  // POST /rooms/:room/leave { token, name, member }
  // Gives the name back to the room when its holder leaves, so anyone can
  // take it, the leaver included. Without this the name stayed held for a
  // secret that left with the person, and rejoining was refused as taken.
  // Only the name's own holder can give it up (see members.js). The secret's
  // other standing (a private room's admission, being its creator) stays, so
  // the same person coming back with it is still who they were.
  async leave(request) {
    let body;
    try {
      body = await request.json();
    } catch {
      return new Response("expected a JSON body", { status: 400 });
    }
    if (!this.meta("token_hash")) return new Response("no such room", { status: 404 });
    let name, secretHash;
    try {
      name = validateName(body?.name);
      secretHash = await sha256(validateMemberSecret(body?.member));
    } catch (err) {
      return new Response(err.message, { status: 400 });
    }
    const refused = await this.tokenRefusal(await sha256(String(body?.token ?? "")), secretHash);
    if (refused) return new Response(refused.reason, { status: refused.status });

    const skeleton = nameSkeleton(name);
    const row = this.memberRow(skeleton);
    // A computer linked to the name (aliases.js) gives up only its link: the
    // name stays with the rest of its devices.
    if (row && !safeEqual(row.secret_hash, secretHash) && this.linkedName(secretHash) === skeleton) {
      this.sql.exec(`DELETE FROM name_devices WHERE secret_hash = ?`, secretHash);
      dropDevice(this.sql, secretHash);
      this.closeWhere((a) => a.secretHash != null && safeEqual(a.secretHash, secretHash), 1000, "left the room");
      this.broadcastPresence();
      return Response.json({ freed: false });
    }
    const otherDevices =
      row?.github_id != null
        ? this.sql.exec(`SELECT COUNT(*) AS n FROM devices WHERE github_id = ? AND secret_hash != ?`, row.github_id, secretHash).one().n
        : 0;
    const verdict = leave({ row, secretHash, device: this.deviceRow(secretHash), otherDevices }, safeEqual);
    if (!verdict.ok) return new Response(verdict.reason, { status: verdict.status });
    if (verdict.dropDevice) this.sql.exec(`DELETE FROM devices WHERE secret_hash = ?`, secretHash);
    // The leaving device's key goes with it; a name given back takes every
    // device's under it.
    dropDevice(this.sql, secretHash);
    if (verdict.freeName) {
      dropName(this.sql, skeleton);
      this.forgetInstalls(skeleton);
      this.forgetLinks(skeleton);
      this.sql.exec(`DELETE FROM members WHERE name = ?`, skeleton);
      this.sql.exec(`DELETE FROM reads WHERE name = ?`, name);
      // Out of the coffeehouse is out of every room in it, as for a removal.
      const followed = this.sql.exec(`SELECT 1 FROM room_members WHERE name = ?`, skeleton).toArray().length > 0;
      this.sql.exec(`DELETE FROM room_members WHERE name = ?`, skeleton);
      if (followed) this.broadcastRooms();
    }
    // A connection still open with this secret would claim the name again.
    this.closeWhere((a) => a.secretHash != null && safeEqual(a.secretHash, secretHash), 1000, "left the room");
    this.broadcastPresence();
    return Response.json({ freed: verdict.freeName });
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
    if (!this.meta("token_hash")) return new Response("no such room", { status: 404 });
    let name, secretHash;
    try {
      name = validateName(body.name);
      secretHash = await sha256(validateMemberSecret(body.member));
    } catch (err) {
      return new Response(err.message, { status: 400 });
    }
    // As for connecting: a token rotated away still serves members it knew.
    const refused = await this.tokenRefusal(await sha256(String(body?.token ?? "")), secretHash);
    if (refused) return new Response(refused.reason, { status: refused.status });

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

  // The README badge: how many people are active and, in a public room, how
  // many have joined; nothing else. A private room was made private to control
  // who knows about it, so its badge doesn't say how big it is. Same answer for a wrong key and a missing room, so it
  // reveals neither.
  async badge(url) {
    const [, key, ext] = url.pathname.match(/\/badge\/([^/.]+)(\.json|\.svg)?$/) ?? [];
    const tokenHash = this.meta("token_hash");
    const expected = this.meta("badge_key") ?? (tokenHash ? await badgeKey(tokenHash) : null);
    if (!tokenHash || !key || !expected || !safeEqual(key, expected)) {
      return new Response("no such badge", { status: 404, headers: BADGE_HEADERS });
    }
    const now = Date.now();
    const active = new Set(
      this.live()
        .map((ws) => ws.deserializeAttachment())
        .filter((a) => isActive(a, now))
        .map((a) => a.name),
    ).size;
    const members = this.visibility() === "private" ? null : this.sql.exec(`SELECT COUNT(*) AS n FROM members`).one().n;
    const room = url.pathname.match(/^\/rooms\/([^/]+)\//)?.[1];
    if (room) void record(this.metrics.badgeViewed(room));
    if (ext === ".json") return Response.json(badgeJson(active, members), { headers: BADGE_HEADERS });
    return new Response(badgeSvg(active, members), { headers: { ...BADGE_HEADERS, "Content-Type": "image/svg+xml; charset=utf-8" } });
  }

  // For a repo's list (GET /repos/:key/rooms): how many people are in this
  // room, for the newcomer to see what they'd join; 0 when nobody is (or the
  // room is gone), and the list drops it. Like the badge, a private room's
  // size isn't told: { members: null, empty }.
  async listing() {
    const n = this.meta("token_hash") ? this.sql.exec(`SELECT COUNT(*) AS n FROM members`).one().n : 0;
    return { empty: n === 0, members: this.visibility() === "private" ? null : n };
  }

  // POST /rooms/:room/codes { token, member, lookup, sealed }
  // A member stores an invite code's sealed copy; the room keeps the lookup
  // so it can count its codes and drop them on rotation.
  async addCode(request) {
    const room = new URL(request.url).pathname.match(/^\/rooms\/([^/]+)\/codes$/)?.[1];
    let body, lookup, sealed, secretHash;
    try {
      body = await request.json();
      lookup = validateLookup(body?.lookup);
      sealed = validateSealed(body?.sealed);
      secretHash = await sha256(validateMemberSecret(body?.member));
    } catch (err) {
      return new Response(err instanceof ProtocolError ? err.message : "bad request", { status: 400 });
    }
    if (!this.meta("token_hash")) return new Response("no such room", { status: 404 });
    const codeToken = await sha256(String(body?.token ?? ""));
    const refused = await this.tokenRefusal(codeToken, secretHash);
    if (refused) return new Response(refused.reason, { status: refused.status });
    if (!this.isMemberSecret(secretHash)) return new Response("not a member of this room", { status: 403 });
    // A code seals the invite its maker has: with a rotated-away token, it
    // would let nobody in.
    if (!safeEqual(codeToken, this.meta("token_hash"))) return new Response("this room's invite was changed: pull the repo's latest .coffeehouse.json, or ask a member for the new invite", { status: 409 });
    if (this.visibility() === "private") {
      // A private room's invite is one-time: a ticket the joiner redeems, and
      // a code that lasts the policy's hours. It is never a standing code.
      const ticketHash = body?.ticketHash;
      if (typeof ticketHash !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(ticketHash)) {
        return new Response("a private room's invites are one-time; update Coffeehouse", { status: 400 });
      }
      let by = "a member";
      try {
        if (body?.name !== undefined) by = validateName(body.name);
      } catch {
        // Recorded without a name.
      }
      const now = Date.now();
      // Unused invites that expired over a week ago are forgotten.
      this.sql.exec(`DELETE FROM tickets WHERE redeemed_by IS NULL AND expires_at < ?`, now - 7 * 24 * 60 * 60 * 1000);
      if (this.sql.exec(`SELECT 1 FROM tickets WHERE hash = ?`, ticketHash).toArray().length) return new Response("that invite already exists; make a new one", { status: 409 });
      const open = this.sql.exec(`SELECT COUNT(*) AS n FROM tickets WHERE redeemed_by IS NULL AND expires_at > ?`, now).toArray()[0].n;
      if (open >= MAX_OPEN_TICKETS) return new Response(`this room has ${MAX_OPEN_TICKETS} open invites; wait for some to be used or expire`, { status: 409 });
      const expiresAt = now + policyOf(this.env).ttlHours * 60 * 60 * 1000;
      if (!(await this.env.DIRECTORY.getByName(`code:${lookup}`).put({ room, sealed, expiresAt }))) return new Response("that code is taken; make a new one", { status: 409 });
      this.sql.exec(
        `INSERT INTO tickets (hash, lookup, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?)`,
        ticketHash,
        lookup,
        by,
        Date.now(),
        expiresAt,
      );
      return Response.json({ ok: true, expiresAt });
    }
    // Each member's standing codes count once: a member's newer code takes
    // the place of their older one in the count. Every code stays in the
    // table, so the older one still works (an invite already sent isn't
    // broken) and a rotation still retires it.
    const count = this.sql
      .exec(`SELECT (SELECT COUNT(*) FROM codes WHERE member IS NULL) + (SELECT COUNT(DISTINCT member) FROM codes WHERE member IS NOT NULL AND member != ?) AS n`, secretHash)
      .toArray()[0].n;
    if (count >= MAX_CODES_PER_ROOM) {
      return new Response(`this room has ${MAX_CODES_PER_ROOM} invite codes; rotate it to start over`, { status: 409 });
    }
    // One member making codes over and over (a client that lost its saved
    // one) still can't fill the directory.
    const mine = this.sql.exec(`SELECT COUNT(*) AS n FROM codes WHERE member = ?`, secretHash).toArray()[0].n;
    if (mine >= MAX_CODES_PER_MEMBER) {
      return new Response(`you have made ${MAX_CODES_PER_MEMBER} invite codes for this room; use one you have, or ask its creator to rotate it`, { status: 409 });
    }
    // Claimed in the directory first, so a code taken by another room is
    // never recorded here.
    if (!(await this.env.DIRECTORY.getByName(`code:${lookup}`).put({ room, sealed }))) return new Response("that code is taken; make a new one", { status: 409 });
    this.sql.exec(`INSERT OR REPLACE INTO codes (lookup, created_at, member) VALUES (?, ?, ?)`, lookup, Date.now(), secretHash);
    return Response.json({ ok: true });
  }

  // POST   /repos/:repoKey/rooms        { room, token, member, label, sealed?, ask? }
  // DELETE /repos/:repoKey/rooms/:room  { token, member }
  // A member lists this room under a repo; only the creator takes it off.
  async repoEntry(request) {
    const [, repoKey, roomInPath] = new URL(request.url).pathname.match(/^\/repos\/([^/]+)\/rooms(?:\/([^/]+))?$/);
    let body, secretHash;
    try {
      body = await request.json();
      secretHash = await sha256(validateMemberSecret(body?.member));
    } catch (err) {
      return new Response(err instanceof ProtocolError ? err.message : "bad request", { status: 400 });
    }
    if (!this.meta("token_hash")) return new Response("no such room", { status: 404 });
    const refused = await this.tokenRefusal(await sha256(String(body?.token ?? "")), secretHash);
    if (refused) return new Response(refused.reason, { status: refused.status });
    if (!this.isMemberSecret(secretHash)) return new Response("not a member of this room", { status: 403 });
    const room = roomInPath ?? body.room;
    this.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('room_id', ?)`, room);
    const entry = this.env.DIRECTORY.getByName(`repo:${repoKey}`);
    if (request.method === "DELETE") {
      if (!this.isCreator(secretHash)) return new Response("only the room's creator can take it out of the repo's list", { status: 403 });
      await entry.dropRoom(room);
      this.sql.exec(`DELETE FROM repos WHERE repo_key = ?`, repoKey);
      return Response.json({ ok: true });
    }
    const visibility = this.visibility();
    const label = typeof body.label === "string" ? body.label.trim() : "";
    if (label.length < 1 || label.length > 60 || /[\u0000-\u001f\u007f]/.test(label)) return new Response("a label is 1 to 60 characters", { status: 400 });
    const ask = body.ask ?? [];
    let names;
    try {
      if (!Array.isArray(ask) || ask.length > 10) throw new ProtocolError("ask is up to 10 names");
      names = ask.map(validateName);
    } catch (err) {
      return new Response(err.message, { status: 400 });
    }
    let sealed = null;
    if (body.sealed !== undefined && body.sealed !== null) {
      if (visibility === "private") return new Response("a private room's entry can't carry an invite", { status: 400 });
      if (!safeEqual(await sha256(String(body?.token ?? "")), this.meta("token_hash"))) {
        return new Response("this room's invite was changed: pull the repo's latest .coffeehouse.json, or ask a member for the new invite", { status: 409 });
      }
      try {
        sealed = validateSealed(body.sealed);
      } catch (err) {
        return new Response(err.message, { status: 400 });
      }
    }
    if (!(await entry.setRoom({ room, visibility, label, sealed, ask: names }))) {
      return new Response(`this repo already lists ${MAX_REPO_ROOMS} rooms`, { status: 409 });
    }
    this.sql.exec(`INSERT OR IGNORE INTO repos (repo_key) VALUES (?)`, repoKey);
    return Response.json({ ok: true });
  }

  // Every repo entry of this room keeps no invite from now on.
  async clearRepoInvites() {
    const room = this.meta("room_id");
    if (!room) return;
    for (const { repo_key } of this.sql.exec(`SELECT repo_key FROM repos`).toArray()) {
      await this.env.DIRECTORY.getByName(`repo:${repo_key}`).clearInvite(room, this.visibility());
    }
  }

  // POST /rooms/:room/redeem { ticket, member, name }
  // A private room's one-time invite admits the member secret that redeems
  // it. The same secret may redeem it again (a join retried under another
  // name); anyone else is refused.
  async redeem(request) {
    let body, secretHash, name;
    try {
      body = await request.json();
      secretHash = await sha256(validateMemberSecret(body?.member));
      name = validateName(body?.name);
    } catch (err) {
      return new Response(err instanceof ProtocolError ? err.message : "bad request", { status: 400 });
    }
    if (typeof body?.ticket !== "string" || body.ticket.length < 32 || body.ticket.length > 128) {
      return new Response("not an invite to this room", { status: 403 });
    }
    const row = this.sql.exec(`SELECT * FROM tickets WHERE hash = ?`, await sha256(body.ticket)).toArray()[0];
    if (!row) return new Response("not an invite to this room", { status: 403 });
    if (row.redeemed_by && !safeEqual(row.redeemed_by, secretHash)) {
      return new Response("this invite was already used; ask for a new one", { status: 410 });
    }
    if (!row.redeemed_by && Date.now() > row.expires_at) {
      const hours = Math.round((row.expires_at - row.created_at) / (60 * 60 * 1000));
      return new Response(`this invite expired (they last ${hours} hours); ask for a new one`, { status: 410 });
    }
    if (!row.redeemed_by) {
      this.sql.exec(`UPDATE tickets SET redeemed_by = ?, redeemed_name = ?, redeemed_at = ? WHERE hash = ?`, secretHash, name, Date.now(), row.hash);
      await this.env.DIRECTORY.getByName(`code:${row.lookup}`).retire("this invite was already used; ask for a new one");
    }
    this.sql.exec(`INSERT OR IGNORE INTO admitted (secret_hash, via, at) VALUES (?, 'invite', ?)`, secretHash, Date.now());
    return Response.json({ ok: true });
  }

  // Whether a member secret holds a name in this room, or signed in from
  // a device of one that does.
  isMemberSecret(secretHash) {
    if (this.sql.exec(`SELECT 1 FROM members WHERE secret_hash = ?`, secretHash).toArray().length) return true;
    return this.sql.exec(`SELECT 1 FROM devices WHERE secret_hash = ?`, secretHash).toArray().length > 0;
  }

  async init(tokenHash, creatorHash = null, visibility = null) {
    const existing = this.sql.exec(`SELECT value FROM meta WHERE key = 'token_hash'`).toArray();
    if (existing.length > 0) throw new Error("room already exists");
    this.sql.exec(`INSERT INTO meta (key, value) VALUES ('token_hash', ?)`, tokenHash);
    if (creatorHash) this.sql.exec(`INSERT INTO meta (key, value) VALUES ('creator_hash', ?)`, creatorHash);
    if (visibility) this.sql.exec(`INSERT INTO meta (key, value) VALUES ('visibility', ?)`, visibility);
    // A private room's creator is its first admitted member.
    if (visibility === "private" && creatorHash) this.sql.exec(`INSERT INTO admitted (secret_hash, via, at) VALUES (?, 'creator', ?)`, creatorHash, Date.now());
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (request.method === "POST" && url.pathname.endsWith("/sign-in")) return this.signIn(request);
    if (request.method === "POST" && url.pathname.endsWith("/leave")) return this.leave(request);
    if (request.method === "POST" && url.pathname.endsWith("/codes")) return this.addCode(request);
    if (request.method === "POST" && url.pathname.endsWith("/redeem")) return this.redeem(request);
    if (url.pathname.startsWith("/repos/")) return this.repoEntry(request);
    if (request.method === "GET" && url.pathname.includes("/badge/")) return this.badge(url);
    const stored = this.sql.exec(`SELECT value FROM meta WHERE key = 'token_hash'`).toArray();
    if (stored.length === 0) return new Response("no such room", { status: 404 });

    const credentials = credentialsFrom(request);
    const tokenHash = await sha256(credentials.token);
    // A token that was never this room's is refused before anything else.
    if ((await this.tokenRefusal(tokenHash, null))?.reason === "wrong room token") {
      return new Response("wrong room token", { status: 403 });
    }

    let name, secretHash;
    try {
      name = validateName(credentials.name);
      secretHash = await sha256(validateMemberSecret(credentials.member));
    } catch (err) {
      return new Response(err.message, { status: 400 });
    }
    const refused = await this.tokenRefusal(tokenHash, secretHash);
    if (refused) return new Response(refused.reason, { status: refused.status });

    const closed = this.privateRefusal(secretHash);
    if (closed) return new Response(closed, { status: 403 });

    // A name belongs to the first member secret that used it, or, once
    // signed in, to a GitHub account and the devices it signed in from.
    // Compared by skeleton so lookalikes ("Will" vs "WiIl") count as
    // the same name.
    const skeleton = nameSkeleton(name);
    const row = this.memberRow(skeleton);
    let verdict = admit(
      { requireSignIn: this.requireSignIn(), row, secretHash, device: this.deviceRow(secretHash) },
      safeEqual,
    );
    // The person's other computer (aliases.js): a device linked to the name
    // before, or one bringing a link code made under it now. Only where the
    // name would otherwise be refused as someone else's, and never past a
    // sign-in the room requires.
    if (!verdict.ok && (verdict.status === 409 || verdict.status === 401) && row && !this.requireSignIn()) {
      const linked = this.linkedName(secretHash) === skeleton || (credentials.link && (await this.takeLinkCode(credentials.link, skeleton)) === skeleton);
      if (linked) {
        this.sql.exec(`INSERT OR REPLACE INTO name_devices (secret_hash, name, at) VALUES (?, ?, ?)`, secretHash, skeleton, Date.now());
        verdict = { ok: true, claim: false, signedIn: false };
      }
    }
    if (!verdict.ok) {
      const reason =
        verdict.status === 409
          ? `the name "${name}" is taken in this room (or looks too much like one that is); pick another`
          : verdict.reason;
      return new Response(reason, { status: verdict.status });
    }
    if (verdict.claim) this.sql.exec(`INSERT INTO members (name, secret_hash) VALUES (?, ?)`, skeleton, secretHash);
    // The name as this member types it, for when someone else adds them to
    // a room by a name typed another way ("priya" for "Priya").
    if (row?.display !== name) this.sql.exec(`UPDATE members SET display = ? WHERE name = ?`, name, skeleton);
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
    // The install it says it is, counted alongside the seat: every agent and
    // name in one Coffeehouse folder is one install. Its install_init is
    // stored once; the agent and version it connects with are its
    // plugin_installed and plugin_updated; each approved send is a
    // message_sent. Never kept for a client that opted out, or one from
    // before install ids.
    const install = counted ? installFrom(url.searchParams) : null;
    // A client that knows about the rooms inside a coffeehouse asks for
    // them (rooms=1). One that doesn't gets exactly what it always got.
    const inner = url.searchParams.get("rooms") === "1";
    // connectedAt: for the sweep, until the first ping. activeAt: when this
    // session last had a turn; none yet, so a new connection starts idle.
    server.serializeAttachment({ name, login, githubId, room, counted, ...(install && { install }), connectedAt: Date.now(), activeAt: 0, secretHash, tokenHash, ...(inner && { rooms: true }) });
    server.send(JSON.stringify(await this.roomFrame(secretHash, tokenHash, { name, githubId, login })));
    if (inner) server.send(JSON.stringify(this.roomsFrame(skeleton, secretHash)));
    if (room && counted) void record(this.metrics.seatActive(room, skeleton));
    if (install) void record(this.noteInstall(skeleton, install.id));
    if (install) {
      // How the install arrived, decided once, by its first connection (its
      // install_init is stored once): under a name new to this coffeehouse,
      // or under one already in it, so its person was here before it. Its
      // plugin events are worked out once that is stored, so they read the
      // decision whichever connection made it.
      // One install's connections here are recorded in the order they came,
      // so its first decides even when a second (another session, a quick
      // reconnect) arrives before the first is written.
      const arrivedAs = verdict.claim ? "new" : "member";
      this.installWrites ??= new Map();
      const before = this.installWrites.get(install.id) ?? Promise.resolve();
      const written = before
        .then(() => this.metrics.eventRecorded({ event: "install_init", install: install.id, eventTimestamp: install.installedOn, eventTimezone: install.timezone, arrivedAs, serverVersion: install.version ?? null, pluginVersion: install.pluginVersion ?? null }))
        .then(() => this.metrics.installSeen({ install: install.id, agent: install.agent ?? null, version: install.version ?? null, pluginVersion: install.pluginVersion ?? null, eventTimezone: install.currentTimezone ?? install.timezone }));
      const settled = record(written);
      this.installWrites.set(install.id, settled);
      void settled.finally(() => {
        if (this.installWrites.get(install.id) === settled) this.installWrites.delete(install.id);
      });
    }
    // A new name in this coffeehouse: the install joined its main room. The
    // first from the device that made the coffeehouse also started it. A
    // coffeehouse is made only here, so a relay move can't look like one.
    if (verdict.claim) {
      const creator = this.meta("creator_hash");
      if (creator && safeEqual(creator, secretHash)) this.installEvent({ install, counted, room }, "house_created");
      this.installEvent({ install, counted, room }, "room_joined", { roomVisibility: this.visibility() }, { rid: null, name: skeleton });
    }
    await this.scheduleSweep();
    this.broadcastPresence();
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, raw) {
    const { name, login, githubId, room, counted, install } = ws.deserializeAttachment();
    let frame;
    try {
      frame = parseClientFrame(raw);
    } catch (err) {
      if (!(err instanceof ProtocolError)) throw err;
      ws.send(JSON.stringify({ type: "error", error: err.message }));
      return;
    }

    // Anything about a room inside this coffeehouse. A connection that never
    // asked for rooms is answered as a relay from before them would.
    if (frame.type === "rooms" || frame.type === "room_create" || frame.type === "room_join" || frame.type === "room_leave" || frame.room !== undefined) {
      if (ws.deserializeAttachment().rooms !== true) {
        ws.send(JSON.stringify({ type: "error", error: "this connection didn't ask for rooms; update the Coffeehouse plugin" }));
        return;
      }
      return this.innerFrame(ws, frame);
    }

    if (frame.type === "link_code") return this.linkCodeFrame(ws);
    if (frame.type === "link") return this.linkFrame(ws, frame);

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

    // This device's public key, sealed by the client (room-keys.js). Kept
    // without a word back: a notice would answer whatever else the client
    // is waiting on.
    if (frame.type === "key") {
      const a = ws.deserializeAttachment();
      publishKey(this.sql, { secretHash: a.secretHash, skeleton: nameSkeleton(name), kid: frame.kid, pub: frame.pub, now: Date.now() });
      return;
    }

    // A member's public keys, for wrapping a private room's key for them,
    // and whether that name is a member at all (none to wrap for either way).
    if (frame.type === "keys") {
      const skeleton = nameSkeleton(frame.name);
      ws.send(JSON.stringify({ type: "keys", name: frame.name, keys: keysOf(this.sql, skeleton), member: this.memberRow(skeleton) !== null }));
      return;
    }

    // One of the guide's events, for the usage counts: recorded against this
    // connection's install, never for someone who opted out. Silent.
    if (frame.type === "event") {
      this.installEvent({ install, counted, room }, frame.event, { detail: frame.detail, pluginVersion: frame.pluginVersion });
      return;
    }

    // The character this member picked, sealed by the client: kept on their
    // member row and shown in presence. Silent, like "key".
    if (frame.type === "look") {
      const skeleton = nameSkeleton(name);
      if ((this.memberRow(skeleton)?.look ?? null) === frame.look) return;
      this.sql.exec(`UPDATE members SET look = ? WHERE name = ?`, frame.look, skeleton);
      this.broadcastPresence();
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

    if (frame.type === "make_private") {
      const { secretHash } = ws.deserializeAttachment();
      if (!this.isCreator(secretHash)) {
        ws.send(JSON.stringify({ type: "error", error: "only the room's creator can make it private" }));
        return;
      }
      if (this.visibility() === "private") {
        ws.send(JSON.stringify({ type: "notice", text: "This room is already private." }));
        return;
      }
      this.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('visibility', 'private')`);
      const now = Date.now();
      for (const table of ["members", "devices"]) {
        for (const { secret_hash } of this.sql.exec(`SELECT secret_hash FROM ${table}`).toArray()) {
          this.sql.exec(`INSERT OR IGNORE INTO admitted (secret_hash, via, at) VALUES (?, 'before private', ?)`, secret_hash, now);
        }
      }
      await this.retireCodes("this room is now private: ask a member for a new invite");
      await this.clearRepoInvites();
      for (const peer of this.live()) {
        try {
          peer.send(JSON.stringify({ type: "notice", text: `${name} made this room private. Everyone in it stays in; each new invite works once.` }));
        } catch {
          // Closing.
        }
      }
      await this.broadcastRoom();
      return;
    }

    if (frame.type === "rotate") {
      const { secretHash } = ws.deserializeAttachment();
      if (!this.isCreator(secretHash)) {
        ws.send(JSON.stringify({ type: "error", error: "only the room's creator can rotate its invite" }));
        return;
      }
      if (this.visibility() === "private") {
        ws.send(JSON.stringify({ type: "error", error: "a private room has no standing invite to rotate" }));
        return;
      }
      const current = this.meta("token_hash");
      // The README badge's URL is derived from the token: pin it first, so
      // published badges keep working.
      if (!this.meta("badge_key")) this.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('badge_key', ?)`, await badgeKey(current));
      this.sql.exec(`INSERT OR IGNORE INTO former_tokens (hash, until) VALUES (?, ?)`, current, Date.now());
      this.sql.exec(`UPDATE meta SET value = ? WHERE key = 'token_hash'`, frame.tokenHash);
      await this.retireCodes("this room's invite was changed: pull the repo's latest .coffeehouse.json, or ask a member for the new invite");
      try {
        await this.clearRepoInvites();
      } catch (err) {
        console.error(`clearing repo invites failed: ${err?.message ?? err}`);
      }
      for (const peer of this.live()) {
        try {
          peer.send(JSON.stringify({ type: "notice", text: `${name} changed this room's invite` }));
        } catch {
          // Closing.
        }
      }
      await this.broadcastRoom();
      return;
    }

    if (frame.type === "hand_over") {
      await this.handOverFrame(ws, frame);
      return;
    }

    if (frame.type === "invites") {
      const rows = this.sql.exec(`SELECT created_by, expires_at, redeemed_name, redeemed_at FROM tickets ORDER BY created_at DESC LIMIT 100`).toArray();
      const invites = rows.map((r) => ({ createdBy: r.created_by, expiresAt: r.expires_at, usedBy: r.redeemed_name ?? null, usedAt: r.redeemed_at ?? null }));
      ws.send(JSON.stringify({ type: "invites", invites }));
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
      if (!this.requireSignIn()) {
        ws.send(JSON.stringify({ type: "error", error: "removing someone only holds in a room that requires GitHub sign-in; require it first" }));
        return;
      }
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
      }
      dropName(this.sql, skeleton);
      this.forgetInstalls(skeleton);
      this.forgetLinks(skeleton);
      this.sql.exec(`DELETE FROM members WHERE name = ?`, skeleton);
      // Out of the coffeehouse is out of every room in it.
      const followed = this.sql.exec(`SELECT 1 FROM room_members WHERE name = ?`, skeleton).toArray().length > 0;
      this.sql.exec(`DELETE FROM room_members WHERE name = ?`, skeleton);
      if (followed) this.broadcastRooms();
      this.closeWhere(
        (a) => nameSkeleton(a.name) === skeleton || (target.github_id != null && a.githubId === target.github_id),
        4003,
        `removed from this room by ${login}`,
      );
      const who = target.login ? `${frame.name} (GitHub ${target.login})` : frame.name;
      ws.send(JSON.stringify({ type: "notice", text: `Removed ${who}. They can't connect or sign in to this room again.` }));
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
    if (frame.event === "message_sent") {
      this.installEvent({ install, counted, room }, "message_sent", { sentBy: frame.sentBy, agent: install?.agent, roomVisibility: this.visibility(), pluginVersion: frame.pluginVersion }, { rid: null, name: nameSkeleton(name), messages: row.seq - 1 });
    }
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

  // The creator offers the house to one member, and it moves only when that
  // member accepts from their own connection (see offeredTo). Each answer goes to the
  // sender alone; what everyone sees is a handed_over frame and fresh room
  // frames, never a notice, which a plugin would take as the answer to its
  // own pending owner action.
  async handOverFrame(ws, frame) {
    const { name, secretHash } = ws.deserializeAttachment();
    const refuse = (error) => ws.send(JSON.stringify({ type: "error", error }));
    const tell = (text) => ws.send(JSON.stringify({ type: "notice", text }));
    const setMeta = (key, value) => this.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)`, key, JSON.stringify(value));
    const clear = (key) => this.sql.exec(`DELETE FROM meta WHERE key = ?`, key);

    if (frame.action === "offer" || frame.action === "cancel") {
      if (!this.isCreator(secretHash)) return refuse("only the coffeehouse's creator can hand it over");
      if (frame.action === "cancel") {
        if (!this.handOver()) return refuse("there's no offer to cancel");
        clear("hand_over");
        tell("Offer cancelled.");
        return this.broadcastRoom();
      }
      const to = nameSkeleton(frame.name);
      const member = this.memberRow(to);
      if (!member) return refuse(`nobody named "${frame.name}" in this coffeehouse`);
      if (to === nameSkeleton(name)) return refuse("you already have it");
      // The creator at the time rides along, so an offer outlives no change
      // of creator: accept checks it still holds. So does the member's
      // identity, so the offer follows them and not whoever has the name.
      setMeta("hand_over", {
        to,
        toName: frame.name,
        from: name,
        at: Date.now(),
        creator: this.meta("creator_hash"),
        memberSecret: member.secret_hash,
        memberGithubId: member.github_id ?? null,
      });
      clear("hand_over_declined");
      tell(`Offered this coffeehouse to ${frame.name}. It's theirs once they accept; you can cancel until then.`);
      return this.broadcastRoom();
    }

    // accept or decline: only from the offered member's own connection, and
    // every refusal reads the same, so it tells nobody else about the offer.
    const offer = this.handOver();
    const none = "there's no offer for you, or it expired";
    if (!offer || !this.offeredTo(offer, name, secretHash)) return refuse(none);
    if (frame.action === "decline") {
      clear("hand_over");
      setMeta("hand_over_declined", { by: offer.toName, at: Date.now() });
      tell("Declined.");
      return this.broadcastRoom();
    }
    const creator = this.meta("creator_hash");
    if (!creator || !offer.creator || !safeEqual(creator, offer.creator)) {
      clear("hand_over");
      return refuse(none);
    }
    // The accepting device becomes creator, as the device that starts a house
    // is. Ownership follows the member's GitHub account when they have one;
    // with none, the existing rule makes the creator's first sign-in owner.
    const githubId = this.memberRow(offer.to)?.github_id ?? null;
    const at = Date.now();
    this.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('creator_hash', ?)`, secretHash);
    setMeta("owners", githubId != null ? [githubId] : []);
    clear("hand_over");
    clear("hand_over_declined");
    setMeta("handed_over", { from: offer.from, to: offer.toName, at });
    this.sendAll(JSON.stringify({ type: "handed_over", from: offer.from, to: offer.toName, at }));
    tell("This coffeehouse is yours now.");
    return this.broadcastRoom();
  }

  // A link code for this connection's name, for the person's other computer
  // (aliases.js). Only the name's holder gets one: a connection under a name
  // is admitted only with a secret that holds it.
  async linkCodeFrame(ws) {
    const { name } = ws.deserializeAttachment();
    if (this.requireSignIn()) {
      ws.send(JSON.stringify({ type: "error", error: "this room requires GitHub sign-in: sign in with the same account on both computers instead of linking" }));
      return;
    }
    const { code, expiresAt } = await this.mintLinkCode(nameSkeleton(name));
    ws.send(JSON.stringify({ type: "link_code", code, expiresAt }));
  }

  // Folds one of the person's names into another (aliases.js). From the
  // connection under the name to fold, with a link code made under the name
  // to keep; or from the connection under the name to keep, with the
  // secret of the name to fold. Answers the asker with "linked", then tells
  // everyone through presence (its aliases) and the rooms frame.
  async linkFrame(ws, frame) {
    const { name, secretHash } = ws.deserializeAttachment();
    const here = nameSkeleton(name);
    let from, fromDisplay, to, fromSecret, proven;
    // With a code: its hash, and the name it was made under. Both are known
    // before anything below is decided, and nothing below waits, so the
    // code can't be used by anyone else in between.
    let codeHash = null;
    let minted = null;
    if (frame.code !== undefined) {
      from = here;
      fromDisplay = name;
      fromSecret = secretHash;
      // The code is used up only by a link that goes through.
      codeHash = await linkCodeHash(frame.code);
      const row = codeHash ? this.sql.exec(`SELECT name, expires_at FROM link_codes WHERE hash = ?`, codeHash).toArray()[0] : null;
      minted = row && row.expires_at > Date.now() ? row.name : null;
      to = minted;
      proven = Boolean(to);
    } else {
      from = nameSkeleton(frame.name);
      fromDisplay = this.displayOf(from, frame.name);
      to = here;
      fromSecret = await sha256(frame.member);
      proven = this.holdsName(from, fromSecret);
    }
    // Always into the name the person keeps now, never into one already
    // folded; a name already folded into it is answered as linked again.
    if (to) to = canonicalOf(this.aliasMap(), to);
    // A code is spent by the name it was made under, not the name that one
    // stands for now, and a link that can't spend it doesn't go through.
    const spend = () => !codeHash || this.takeLinkCodeHash(codeHash, minted) === minted;
    if (to && proven && from !== to && canonicalOf(this.aliasMap(), from) === to) {
      spend();
      ws.send(JSON.stringify({ type: "linked", from: fromDisplay, to: this.displayOf(to, to) }));
      return;
    }
    const verdict = linkVerdict({ from, to: to ?? "", toRow: to ? this.memberRow(to) : null, proven, requireSignIn: this.requireSignIn() });
    if (!verdict.ok) {
      ws.send(JSON.stringify({ type: "error", error: `couldn't link: ${verdict.reason}` }));
      return;
    }
    if (!spend()) {
      ws.send(JSON.stringify({ type: "error", error: "couldn't link: that link code was just used; ask for a new one" }));
      return;
    }
    const moved = this.foldName(from, fromDisplay, to, fromSecret);
    ws.send(JSON.stringify({ type: "linked", from: fromDisplay, to: this.displayOf(to, to) }));
    if (moved) this.broadcastRooms();
    this.broadcastPresence();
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
    // Each listed member's sealed look, when they picked one. Left out when
    // nobody did, so the frame is what it always was.
    const looks = {};
    for (const m of members) {
      const look = this.memberRow(nameSkeleton(m))?.look;
      if (look) looks[m] = look;
    }
    // A person's other names and the one each stands for now (aliases.js).
    // Left out when there are none, so the frame is what it always was.
    const aliases = this.aliases();
    const wire = JSON.stringify({ type: "presence", members, signedIn, requireSignIn: this.requireSignIn(), active, ...(Object.keys(looks).length && { looks }), ...(Object.keys(aliases).length && { aliases }) });
    for (const s of sockets) {
      try {
        s.send(wire);
      } catch {
        // The socket is closing; its own close event will update presence.
      }
    }
  }
}

// How a link code is kept: the hash of the code as typed, made comparable.
// Null for anything that can't be a code.
async function linkCodeHash(code) {
  const plain = normalLinkCode(code);
  return plain ? sha256(plain) : null;
}

// Counting must never hold up or break the room: a failed write is logged
// (visible in `wrangler tail`) and the message still goes through.
function record(promise) {
  return promise.catch((err) => console.error("metrics write failed:", err?.message ?? err));
}

function toWire(row) {
  // `room` only on a message from a room inside the coffeehouse: a main-room
  // message is the frame it always was.
  const wire = { type: "msg", ...(row.rid && { room: row.rid }), seq: row.seq, from: row.sender, ts: row.ts, id: row.cid, payload: row.payload };
  // The sender's GitHub login when they were signed in: the relay vouches
  // for it, the ciphertext can't.
  if (row.sender_login) wire.login = row.sender_login;
  return wire;
}
