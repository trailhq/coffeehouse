// Shares that need a pass. Whoever makes a shared session's coffeehouse can
// mark it as needing passes (POST /rooms, passes: true). From then on nobody
// reads it or connects to it without one, except whoever made it, with their
// member secret. An app that knows who people are decides who may open the
// share and signs their passes; this relay only checks them, so any such app
// will do. The mark can't be taken off.
//
// The keys the relay trusts are its deployment's setting:
//   SHARE_PASS_KEYS = "<id>:<key>,<id>:<key>"
// each an Ed25519 public key as 43 base64url characters (a JWK's x), under an
// id of its own, so a new key can be trusted before the old one goes. Every
// key listed is trusted for every marked share here. With none, no share can
// ask for passes.
//
// A pass is a compact JWS (a JWT):
//   header  { alg: "EdDSA", typ: "share-pass+jwt", kid }
//   claims  { room, sub, name, iat, exp }
// sub is the app's id for the person. The relay keeps only a hash of it, and
// it says who holds a name, as a member secret does for everyone else.
//
// A pass never goes in an address, where request logs would keep it. A read
// carries it in a header named so Cloudflare's logs redact it. A connection
// sends it as its first message, since a browser can't set headers on a
// WebSocket, and hears nothing before it is checked:
//   { type: "pass", pass, token }   token: the room's, as for any connection
//   { type: "pass", pass }          later: a newer pass for the same person
// Each one taken is answered { type: "pass", expiresAt, now }.

import { ARTIFACT_PATH } from "./artifacts.js";
import { CREDENTIAL_HEADERS, credentialsFrom } from "./credentials.js";
import { nameSkeleton, sha256, validateMemberSecret, validateName } from "./protocol.js";

export const PASS_HEADER = "X-Coffeehouse-Pass-Token";
export const PASS_NEEDED = "a valid pass is needed";
// The longest a pass may last, so someone the app stops signing for is out
// within this long.
export const MAX_PASS_SECONDS = 15 * 60;
// How far ahead of this relay's clock the app's may be.
const SKEW_SECONDS = 30;
// How long a connection may take to send its first pass.
export const PASS_WAIT_MS = 10_000;

// Why a connection was closed.
const CLOSE_PASS = 4401;
const CLOSE_TOKEN = 4403;
const CLOSE_NAME = 4409;
const CLOSE_EARLY = 4425;
// What a plugin stops on, rather than trying again for ever.
const CLOSE_FOR_GOOD = 4003;

const KEY_ID = /^[A-Za-z0-9._-]{1,64}$/;
const PUBLIC_KEY = /^[A-Za-z0-9_-]{43}$/;
const PASS = /^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{86})$/;
const MAX_PASS_CHARS = 2048;
const MAX_SUB_CHARS = 128;

// ---- The keys and the pass ----

const parsed = new Map();

// The keys this relay trusts, by id. An entry that isn't one is left out, and
// so are two under one id; the log says which.
function passKeys(env = {}) {
  const setting = typeof env.SHARE_PASS_KEYS === "string" ? env.SHARE_PASS_KEYS : "";
  if (parsed.has(setting)) return parsed.get(setting);
  const keys = new Map();
  const twice = new Set();
  for (const entry of setting.split(",").map((s) => s.trim()).filter(Boolean)) {
    const at = entry.indexOf(":");
    const id = entry.slice(0, at);
    const key = entry.slice(at + 1);
    if (at < 0 || !KEY_ID.test(id) || !PUBLIC_KEY.test(key)) console.error("SHARE_PASS_KEYS: left out an entry that isn't <id>:<43 base64url characters>");
    else if (keys.has(id)) twice.add(id);
    else keys.set(id, key);
  }
  for (const id of twice) {
    keys.delete(id);
    console.error(`SHARE_PASS_KEYS: left out ${id}, which is there more than once`);
  }
  parsed.set(setting, keys);
  return keys;
}

export const passesOn = (env) => passKeys(env).size > 0;

// What GET /config adds to `rooms`.
export const passesConfig = (env) => (passesOn(env) ? { passes: { maxSeconds: MAX_PASS_SECONDS } } : {});

const bytes = (b64url) => Uint8Array.from(atob(b64url.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const json = (b64url) => JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes(b64url)));

// Who a pass is for, or null when it isn't good here and now: { person, name,
// endsAt }. person stands where a member secret's hash does; no hash has a
// colon, so it can never be taken for one.
export async function checkPass(env, pass, room, now = Date.now()) {
  try {
    if (typeof pass !== "string" || pass.length > MAX_PASS_CHARS) return null;
    const [, head, body, signature] = pass.match(PASS) ?? [];
    if (!head) return null;
    const header = json(head);
    if (header?.alg !== "EdDSA" || header.typ !== "share-pass+jwt" || header.crit !== undefined) return null;
    const trusted = passKeys(env).get(header.kid);
    if (!trusted) return null;
    const key = await crypto.subtle.importKey("raw", bytes(trusted), { name: "Ed25519" }, false, ["verify"]);
    if (!(await crypto.subtle.verify({ name: "Ed25519" }, key, bytes(signature), new TextEncoder().encode(`${head}.${body}`)))) return null;

    const { room: forRoom, sub, name, iat, exp, nbf } = json(body);
    if (forRoom !== room) return null;
    if (typeof sub !== "string" || !sub || sub.length > MAX_SUB_CHARS) return null;
    if (validateName(name) !== name) return null;
    if (!Number.isSafeInteger(iat) || !Number.isSafeInteger(exp) || exp <= iat || exp - iat > MAX_PASS_SECONDS) return null;
    const latest = now / 1000 + SKEW_SECONDS;
    if (iat > latest || (nbf !== undefined && !(Number.isSafeInteger(nbf) && nbf <= latest))) return null;
    const endsAt = exp * 1000;
    if (now >= endsAt) return null;
    return { person: `pass:${await sha256(sub)}`, name, endsAt };
  } catch {
    // Not base64url, not JSON, not a name.
    return null;
  }
}

// ---- Requests to a marked share ----

const refusal = () => new Response(PASS_NEEDED, { status: 401 });

async function isMaker(room, member) {
  try {
    return room.isCreator(await sha256(validateMemberSecret(member)));
  } catch {
    return false;
  }
}

// Why this request may not read a marked share, or null.
export async function readRefusal(room, request) {
  if (await isMaker(room, request.headers.get(CREDENTIAL_HEADERS.member))) return null;
  const id = new URL(request.url).pathname.split("/")[2];
  return (await checkPass(room.env, request.headers.get(PASS_HEADER), id)) ? null : refusal();
}

// Everything a marked share is asked, before the room answers: a response
// when it stops here, null when the room goes on. What isn't named here is
// for whoever made the share alone.
export async function guard(room, request) {
  const path = new URL(request.url).pathname;
  // Reads go through readRefusal, and writes are the maker's already.
  if (path.endsWith("/snapshot") || ARTIFACT_PATH.test(path)) return null;
  if (path.endsWith("/ws")) return connecting(room, request);
  // The badge's key comes from the room's token, and it counts who is there.
  if (path.includes("/badge/")) return new Response("no such badge", { status: 404 });
  let body = null;
  try {
    body = await request.clone().json();
  } catch {
    // Refused below.
  }
  if (!(await isMaker(room, body?.member))) return refusal();
  // A repo's list shows a room's label to anyone who knows the repo.
  if (path.startsWith("/repos/")) return new Response("a share that needs passes isn't listed under a repo", { status: 403 });
  return null;
}

// Whoever made the share connects as in any room. A connection with another
// member secret is a plugin's, which knows no passes. The rest may send one.
async function connecting(room, request) {
  const { member } = credentialsFrom(request);
  if (member !== null && (await isMaker(room, member))) return null;
  const [client, server] = Object.values(new WebSocketPair());
  if (member !== null) {
    server.accept();
    server.close(CLOSE_FOR_GOOD, PASS_NEEDED);
  } else {
    room.ctx.acceptWebSocket(server);
    server.serializeAttachment({ waiting: true, connectedAt: Date.now(), asked: room.askedFor(request) });
    await room.scheduleSweep();
  }
  return new Response(null, { status: 101, webSocket: client });
}

// ---- A connection's passes ----

// Whether a connection is in: not still waiting for its first pass, and not
// past its last one's end. True for every connection that needs none.
export const isIn = (a, now = Date.now()) => a.waiting !== true && !(a.passEnds <= now);

// When a connection is closed unless a good pass comes first, or null.
export const passDue = (a) => (a.waiting ? a.connectedAt + PASS_WAIT_MS : (a.passEnds ?? null));

export const dropForPass = (room, ws) => room.drop(ws, CLOSE_PASS, PASS_NEEDED);

// A pass being checked, by its connection: what comes behind it waits.
const checking = new WeakMap();

// A frame from a connection that needs passes. Whether it is an ordinary one
// for the room to go on with; a pass is dealt with here.
export async function passFrame(room, ws, raw) {
  while (checking.has(ws)) await checking.get(ws);
  const a = ws.deserializeAttachment();
  if (a.gone) return false;
  let frame = null;
  try {
    frame = JSON.parse(raw);
  } catch {
    // The room answers that, once the connection is in.
  }
  const isPass = frame?.type === "pass";
  if (a.waiting ? !isPass : !isIn(a)) {
    dropForPass(room, ws);
    return false;
  }
  if (!isPass) return true;
  const work = (a.waiting ? enter : renew)(room, ws, frame).catch((err) => {
    console.error("checking a pass failed:", err?.message ?? err);
    dropForPass(room, ws);
  });
  checking.set(ws, work);
  await work;
  checking.delete(ws);
  return false;
}

const told = (ws, endsAt) => ws.send(JSON.stringify({ type: "pass", expiresAt: endsAt, now: Date.now() }));

async function enter(room, ws, frame) {
  const { asked } = ws.deserializeAttachment();
  const who = await checkPass(room.env, frame.pass, asked.room);
  if (!who) return dropForPass(room, ws);
  const tokenHash = await sha256(String(frame.token ?? ""));
  const wrongToken = await room.tokenRefusal(tokenHash, who.person);
  // Waiting for those, the share may have closed, or the wait run out.
  if (ws.deserializeAttachment().gone) return;
  if (wrongToken) return room.drop(ws, CLOSE_TOKEN, wrongToken.reason);

  // Whoever made the share comes first, so nobody can take their name before
  // they have it, and it stays theirs whatever they do with it later.
  const hosts = room.metaJson("host_names") ?? [];
  if (!hosts.length) return room.drop(ws, CLOSE_EARLY, "whoever shared this session hasn't connected yet; try again soon");
  const skeleton = nameSkeleton(who.name);
  const row = room.memberRow(skeleton);
  if (hosts.includes(skeleton) || (row && row.secret_hash !== who.person)) {
    return room.drop(ws, CLOSE_NAME, "that name is taken in this share, or looks too much like one that is");
  }
  room.keepName(who.name, who.person, row);
  told(ws, who.endsAt);
  await room.welcome(ws, { ...asked, name: who.name, secretHash: who.person, tokenHash, claim: !row, passEnds: who.endsAt });
}

async function renew(room, ws, frame) {
  const who = await checkPass(room.env, frame.pass, ws.deserializeAttachment().room);
  const a = ws.deserializeAttachment();
  if (a.gone) return;
  if (!who || !isIn(a) || who.person !== a.secretHash || who.name !== a.name) return dropForPass(room, ws);
  ws.serializeAttachment({ ...a, passEnds: who.endsAt });
  await room.scheduleSweep();
  told(ws, who.endsAt);
}
