// Short invite codes, like K7QM-4XPA-9RTW-HD3F: 16 characters of Crockford
// base32, 80 bits. A code stands in for the long up1. invite.
//
// The member who makes a code uploads two things to the room's relay: the
// code's lookup and the invite sealed under a key. Both come from one scrypt
// call on the code (64 bytes: the first half is the lookup, the second the
// key), so whoever holds the lookups pays scrypt for every guess, never a
// fast hash. Whoever has the code fetches the sealed copy by lookup and opens
// it here. The relay never sees the code.

import { scrypt as scryptCb } from "node:crypto";
import { promisify } from "node:util";
import { decrypt, encrypt } from "./crypto.mjs";
import { decodeInvite } from "./invite.mjs";
import { isPlainName, sameRelay } from "./store.mjs";
import { repoKeyOf } from "./repo.mjs";

const scrypt = promisify(scryptCb);

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const SEAL_CONTEXT = "coffeehouse-code";
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

function format(sixteen) {
  return sixteen.match(/.{4}/g).join("-");
}

export function newCode() {
  const bytes = new Uint8Array(10);
  globalThis.crypto.getRandomValues(bytes);
  // 80 bits, five at a time.
  let bits = 0n;
  for (const b of bytes) bits = (bits << 8n) | BigInt(b);
  let out = "";
  for (let i = 15; i >= 0; i--) out += ALPHABET[Number((bits >> BigInt(i * 5)) & 31n)];
  return format(out);
}

// The 16 characters of a code as typed, or null: case, spaces and dashes
// don't matter, I and L read as 1 and O as 0.
function canonical(text) {
  const chars = text.replace(/[\s-]/g, "").toUpperCase().replace(/[IL]/g, "1").replace(/O/g, "0");
  if (chars.length !== 16) return null;
  for (const c of chars) if (!ALPHABET.includes(c)) return null;
  return chars;
}

// One code from what the person pasted: a bare code, a relay and a code
// (relay.example.com/CODE, with or without its scheme), or a link that
// carries the code after # (a site's join page, which names no relay).
export function parseCode(text) {
  const input = String(text ?? "").trim();
  if (!input) return null;
  let relayUrl = null;
  let candidate = input;
  const hash = input.lastIndexOf("#");
  if (hash >= 0) {
    candidate = input.slice(hash + 1);
  } else {
    const m = /^(https?:\/\/)?([A-Za-z0-9.-]+(?::\d{1,5})?)\/([^/]+)$/.exec(input);
    if (m && (m[2].includes(".") || m[2].includes(":") || m[2] === "localhost")) {
      relayUrl = `${m[1] ?? "https://"}${m[2].toLowerCase()}`;
      candidate = m[3];
    }
  }
  const sixteen = canonical(candidate);
  return sixteen ? { code: format(sixteen), relayUrl } : null;
}

function sixteenOf(code) {
  const sixteen = canonical(code);
  if (!sixteen) throw new Error("that isn't an invite code");
  return sixteen;
}

// The lookup and the sealing key, from one scrypt call. The salt is fixed:
// the lookup must be the same for everyone who has the code.
async function codeKeys(code) {
  const both = Buffer.from(await scrypt(sixteenOf(code), SEAL_CONTEXT, 64, SCRYPT));
  return { lookup: both.subarray(0, 32).toString("base64url"), key: both.subarray(32).toString("base64url") };
}

export async function codeLookup(code) {
  return (await codeKeys(code)).lookup;
}

// A 32-byte AES key from a low-entropy secret, salted so each secret's key
// must be guessed on its own.
export async function wrapKey(secret, salt) {
  return Buffer.from(await scrypt(secret, salt, 32, SCRYPT)).toString("base64url");
}

// `by`: the name of the member who made the code, so whoever joins with it
// knows who invited them (their first hello can go to that person). It is
// sealed with the rest, so the relay never sees it, and a client from before
// it reads the invite as it always did.
export async function sealInvite(code, invite, { by = null } = {}) {
  const { key } = await codeKeys(code);
  const { relayUrl, room, token, key: roomKey, ticket } = invite;
  // x: a private room's one-time ticket, which the joiner redeems.
  return encrypt(key, { u: relayUrl, r: room, t: token, k: roomKey, ...(ticket && { x: ticket }), ...(isPlainName(by) && { b: by }) }, SEAL_CONTEXT);
}

export async function openInvite(code, sealed) {
  let opened;
  try {
    opened = await decrypt((await codeKeys(code)).key, sealed, SEAL_CONTEXT);
  } catch {
    throw new Error("this code doesn't open the invite");
  }
  const { u, r, t, k, x, b } = opened ?? {};
  if (![u, r, t, k].every((v) => typeof v === "string" && v.length > 0)) throw new Error("this code doesn't open the invite");
  // by: a name a member typed, so only a plain one is kept.
  return { relayUrl: u, room: r, token: t, key: k, ...(typeof x === "string" && x.length > 0 && { ticket: x }), ...(isPlainName(b) && { by: b }) };
}

// A public room's invite in the repo directory, sealed under the repo's
// first commit. Anyone who knows that commit can open it: a clone, a fork,
// or the relay if it learns the commit. That is the point of a public room;
// a private room lists no invite.
const REPO_CONTEXT = "coffeehouse-repo";

export async function sealForRepo(commit, invite) {
  const { relayUrl, room, token, key: roomKey } = invite;
  return encrypt(await wrapKey(commit, repoKeyOf(commit)), { u: relayUrl, r: room, t: token, k: roomKey }, REPO_CONTEXT);
}

export async function openFromRepo(commit, sealed) {
  let opened;
  try {
    opened = await decrypt(await wrapKey(commit, repoKeyOf(commit)), sealed, REPO_CONTEXT);
  } catch {
    throw new Error("this repo's entry can't be opened here");
  }
  const { u, r, t, k } = opened ?? {};
  if (![u, r, t, k].every((v) => typeof v === "string" && v.length > 0)) throw new Error("this repo's entry can't be opened here");
  return { relayUrl: u, room: r, token: t, key: k };
}

// What join does with what the user pasted: an up1. invite is decoded
// as before; a code is looked up on the one relay it names, else this
// folder's default relay, and opened here. The room inside must be on the
// relay that was asked: a code can't send this member's credentials to a
// server the person never chose (design principle 5).
export async function resolveInvite(text, { fetchCode, defaultRelay }) {
  const input = String(text ?? "").trim();
  if (input.startsWith("up1.")) return decodeInvite(input);
  const parsed = parseCode(input);
  if (!parsed) throw new Error("that isn't an invite: paste the code (like K7QM-4XPA-9RTW-HD3F) or the up1. text");
  const relay = parsed.relayUrl ?? defaultRelay;
  let sealed;
  try {
    sealed = await fetchCode(relay, await codeLookup(parsed.code));
  } catch (err) {
    if (err?.fromRelay) throw new Error(err.message);
    throw new Error(`couldn't reach ${relay} to look up the code`);
  }
  if (!sealed) throw new Error(`no invite with that code on ${relay}: check it, or ask for a new one`);
  const invite = await openInvite(parsed.code, sealed);
  if (!sameRelay(invite.relayUrl, relay)) throw new Error("that code's room is on another relay, so it wasn't used");
  return invite;
}
