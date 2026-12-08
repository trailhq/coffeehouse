// Wire protocol between Coffeehouse clients and the relay.
//
// The relay never sees message contents: `payload` is ciphertext made by the
// clients with a key the relay never receives. The relay only checks shapes,
// sizes and the room token, stores frames in order, and fans them out.
//
// Client -> relay frames:
//   { type: "send", id, payload }   id: client message id (for de-dup), payload: ciphertext string
//   { type: "sync", since }         ask for every stored message with seq > since
//   { type: "read", seq }           I have read every message up to seq
//   { type: "active", ago? }        this session just had a turn (ago: or that
//                                   many ms ago, after a reconnect); sent at
//                                   most once a minute
//   { type: "require_sign_in" }     owner only: from now on, only GitHub-signed-in
//                                   members may connect
//   { type: "remove", name }        owner only: drop a member and their account
//   { type: "make_private" }        creator only: from now on only members
//                                   admitted with a one-time invite may join;
//                                   everyone in the room stays in
//   { type: "invites" }             ask for a private room's invites
//   { type: "rotate", tokenHash }   creator only, public rooms: a new room
//                                   token (its hash); members carry on, the
//                                   old token and codes admit nobody new
//
// Relay -> client frames:
//   { type: "msg", seq, from, ts, id, payload, login? }
//                                   login: the sender's GitHub account, when
//                                   they were signed in
//   { type: "presence", members, signedIn, requireSignIn, active? }
//                                   names of everyone connected right now;
//                                   signedIn maps a name to its GitHub login;
//                                   active: the members with a turn in the
//                                   last 10 minutes (the rest are idle). A
//                                   relay from before activity leaves it out,
//                                   and a client sends "active" frames only
//                                   to a relay whose presence carries it
//   { type: "read", name, seq }     name has read every message up to seq
//                                   (after each sync, one per member who has)
//   { type: "error", error }
//   { type: "notice", text }        the outcome of require_sign_in or remove
//   { type: "room", visibility, creator, badgeKey, tokenCurrent }
//                                   on connect and after a change: whether the
//                                   room is public or private, whether this
//                                   connection is its creator, its badge key,
//                                   and whether this connection's token is the
//                                   current one (false after a rotation)
//   { type: "invites", invites: [{ createdBy, expiresAt, usedBy, usedAt }] }
//                                   a private room's invites, by name

export const MAX_PAYLOAD_CHARS = 64 * 1024;
export const MAX_NAME_CHARS = 32;
// ASCII letters, digits, space, dot, apostrophe, hyphen, underscore. Names
// reach the reading Claude's context, and ASCII-only rules out lookalikes
// from other scripts (a Cyrillic "а" in place of a Latin "a").
const NAME = /^[A-Za-z0-9 .'_-]{1,32}$/;

// The key a name is owned under. Two names with the same skeleton, such as
// "Sam", "sam", "5am" and "SAm", count as the same name.
export function nameSkeleton(name) {
  return name
    .toLowerCase()
    .replace(/[ .'_-]/g, "")
    .replace(/rn/g, "m")
    .replace(/vv/g, "w")
    .replace(/[1i|]/g, "l")
    .replace(/0/g, "o")
    .replace(/5/g, "s");
}
export const MAX_ID_CHARS = 64;
export const MAX_MESSAGES_PER_ROOM = 10_000;

export class ProtocolError extends Error {}

export function parseClientFrame(raw) {
  if (typeof raw !== "string") throw new ProtocolError("frames must be text");
  let frame;
  try {
    frame = JSON.parse(raw);
  } catch {
    throw new ProtocolError("frame is not valid JSON");
  }
  if (frame === null || typeof frame !== "object") throw new ProtocolError("frame must be an object");

  if (frame.type === "send") {
    if (typeof frame.payload !== "string" || frame.payload.length === 0) {
      throw new ProtocolError("send needs a non-empty string payload");
    }
    if (frame.payload.length > MAX_PAYLOAD_CHARS) {
      throw new ProtocolError(`payload is over ${MAX_PAYLOAD_CHARS} characters`);
    }
    if (typeof frame.id !== "string" || frame.id.length === 0 || frame.id.length > MAX_ID_CHARS) {
      throw new ProtocolError("send needs a string id of 1 to 64 characters");
    }
    return { type: "send", id: frame.id, payload: frame.payload };
  }

  if (frame.type === "sync") {
    if (!Number.isInteger(frame.since) || frame.since < 0) {
      throw new ProtocolError("sync needs a non-negative integer since");
    }
    return { type: "sync", since: frame.since };
  }

  if (frame.type === "read") {
    if (!Number.isInteger(frame.seq) || frame.seq < 0) {
      throw new ProtocolError("read needs a non-negative integer seq");
    }
    return { type: "read", seq: frame.seq };
  }

  if (frame.type === "active") {
    if (frame.ago !== undefined && (!Number.isInteger(frame.ago) || frame.ago < 0)) {
      throw new ProtocolError("active takes a non-negative integer ago, in milliseconds");
    }
    return { type: "active", ago: frame.ago ?? 0 };
  }

  if (frame.type === "require_sign_in") return { type: "require_sign_in" };

  if (frame.type === "make_private") return { type: "make_private" };

  if (frame.type === "invites") return { type: "invites" };

  if (frame.type === "rotate") {
    if (typeof frame.tokenHash !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(frame.tokenHash)) {
      throw new ProtocolError("rotate needs a tokenHash of 43 base64url characters");
    }
    return { type: "rotate", tokenHash: frame.tokenHash };
  }

  if (frame.type === "remove") return { type: "remove", name: validateName(frame.name) };

  throw new ProtocolError(`unknown frame type ${JSON.stringify(frame.type)}`);
}

export function validateName(name) {
  if (typeof name !== "string") throw new ProtocolError("name is required");
  const trimmed = name.trim();
  if (!NAME.test(trimmed)) {
    throw new ProtocolError(`name must be 1 to ${MAX_NAME_CHARS} plain letters (A to Z), digits, spaces or . ' _ -`);
  }
  return trimmed;
}

// Each member's client makes a random secret and keeps it. The relay binds a
// name to the first secret it sees, so nobody else in the room can use or
// take over that name.
const MEMBER_SECRET = /^[A-Za-z0-9_-]{32,128}$/;

export function validateMemberSecret(secret) {
  if (typeof secret !== "string" || !MEMBER_SECRET.test(secret)) {
    throw new ProtocolError("member secret missing or malformed; update the Coffeehouse plugin (it was called unpair)");
  }
  return secret;
}

const ROOM_ID = /^[a-z0-9]{16,64}$/;

export function validateRoomId(id) {
  if (typeof id !== "string" || !ROOM_ID.test(id)) throw new ProtocolError("bad room id");
  return id;
}

export function randomToken(bytes = 32) {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return base64url(buf);
}

export function randomRoomId() {
  const buf = new Uint8Array(12);
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function sha256(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return base64url(new Uint8Array(digest));
}

// Compare two strings without leaking where they differ through timing.
export function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function base64url(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
