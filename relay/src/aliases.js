// One person, one name: the rules for a person's other names in a
// coffeehouse, apart from the Durable Object so they can be tested alone.
//
// A name belongs to the member secret that first used it (or to a GitHub
// account and its devices). A person's second computer, a second agent with
// its own home, or a folder whose room file was lost makes a new secret, the
// relay refuses the person's name as taken, and they join as "Sam tmp" or
// "Sam R". The room then lists two people. Two ways put that right, neither
// needing any sign-in provider:
//
//   a link code   one computer under the name asks for a code (link_code);
//                 the other uses it, joining under that name or folding the
//                 name it already has into it (link with code).
//   a secret      a computer holding both names' secrets (two folders, or
//                 one it left) folds one into the other (link with name and
//                 member).
//
// Either way the folded name becomes an alias: the relay tells every client
// that it now stands for the other name, so history, read receipts and
// messages addressed to it all reach the one person. The folded name stays
// reserved, so nobody else can take it and receive what is sent to it, and
// the device that held it becomes a device of the name it was folded into.

// How long a link code stands, and how many one name may have open at once.
export const LINK_CODE_MS = 15 * 60_000;
export const LINK_CODES_PER_NAME = 3;
// No 0/O or 1/I/L, so a code read aloud or retyped comes out the same.
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const CODE_CHARS = 10;
// How far an alias chain is followed. A link always points the old name at
// the newest, so chains stay one step long; this only stops a bad row looping.
const MAX_HOPS = 8;

// A fresh link code: "ABCDE-FGHJK", about 49 bits. A byte is used only when
// it falls below the largest multiple of the alphabet's length (248 for 31
// letters); taking every byte modulo 31 would make the first eight letters
// come up 9 times in 256 and the rest 8, so codes would be easier to guess.
const UNBIASED_BELOW = 256 - (256 % ALPHABET.length);
export function newLinkCode(random = (n) => crypto.getRandomValues(new Uint8Array(n))) {
  let code = "";
  while (code.length < CODE_CHARS) {
    for (const byte of random(CODE_CHARS)) {
      if (byte >= UNBIASED_BELOW) continue;
      code += ALPHABET[byte % ALPHABET.length];
      if (code.length === CODE_CHARS) break;
    }
  }
  return `${code.slice(0, 5)}-${code.slice(5)}`;
}

// A link code as typed, made comparable: case, spaces and dashes don't
// matter. Null for anything that can't be a code.
export function normalLinkCode(code) {
  if (typeof code !== "string") return null;
  const plain = code.toUpperCase().replace(/[\s-]/g, "");
  if (plain.length !== CODE_CHARS) return null;
  for (const c of plain) if (!ALPHABET.includes(c)) return null;
  return plain;
}

// Whether the name `from` may be folded into the name `to`. Both are
// skeletons; toRow is the members row for `to` (null when nobody holds it);
// proven says the asker showed they hold both. Sign-in-required rooms keep
// their own way of tying names together (sign in on both computers), so a
// link never lets a device past a sign-in a room asked for.
export function linkVerdict({ from, to, toRow, proven, requireSignIn }) {
  if (requireSignIn) return { ok: false, reason: "this room requires GitHub sign-in: sign in with the same account on both computers instead" };
  if (!toRow) return { ok: false, reason: "nobody holds that name in this coffeehouse now" };
  if (from === to) return { ok: false, reason: "that is already this name" };
  if (!proven) return { ok: false, reason: "that code or secret isn't for that name (or the code ran out); ask for a new code" };
  return { ok: true };
}

// The name a name stands for now: itself, or where its alias chain ends.
// aliases: a Map or object of skeleton -> skeleton.
export function canonicalOf(aliases, name) {
  const get = (n) => (aliases instanceof Map ? aliases.get(n) : aliases?.[n]);
  let at = name;
  for (let hops = 0; hops < MAX_HOPS; hops++) {
    const next = get(at);
    if (!next || next === at) return at;
    at = next;
  }
  return at;
}

// What the presence frame says about aliases: each folded name as it was
// typed, mapped to the name it stands for now, as that name is typed.
// rows: [{ display, name, to_name }]; displayOf(skeleton) gives the typed
// name. A name that would map to itself is left out.
export function aliasesFrame(rows, displayOf) {
  const bySkeleton = new Map(rows.map((r) => [r.name, r.to_name]));
  const out = {};
  for (const r of rows) {
    const to = canonicalOf(bySkeleton, r.name);
    if (to === r.name) continue;
    out[r.display] = displayOf(to);
  }
  return out;
}
