// Moving a room whose saved relay is gone. A relay's address can stop
// answering for good (its Worker was deleted, or its account's workers.dev
// subdomain renamed), and nothing at the old address can send anyone on.
// The plugin can't know where the room went, and must not guess: the room's
// credentials go only where the person chose (principle 5). So it offers
// the person's own default relay (COFFEEHOUSE_RELAY_URL or the built-in one;
// never the repo's relay setting, which a checked-out branch decides, nor an
// address from an invite or a relay's answer), and the move_room tool moves
// the room only on their yes.

import { sameRelay } from "./store.mjs";

// Our hosted relay: where new rooms go unless the person or the repo names another.
export const BUILT_IN_RELAY = "https://coffeehouse.trailhq.workers.dev";

// Every relay, back to when Coffeehouse was called unpair, answers a route it
// doesn't have with this. An answer without it came from something else at
// the address, such as a Worker that was deleted or renamed: no relay is there.
export const RELAY_FALLBACK = /relay\. POST \/rooms/i;

// What answers at a relay address: "relay" (a Coffeehouse relay, by its
// answer to a route it doesn't have), "none" (a 404 that isn't the relay's:
// a deleted or renamed Worker answers so) or "unknown" (anything else).
// Only a 404 counts as gone: a relay behind a VPN or an access proxy, asked
// from outside it, answers 401, 403, 407 or a redirect to a sign-in page,
// and taking that for gone would send the room's credentials elsewhere.
// No answer is "unknown" too, so being offline never looks like a relay
// that's gone. Asks only the address's root, with no credential, and
// follows no redirect.
export async function relayAt(relayUrl, fetchImpl = fetch) {
  let res;
  try {
    res = await fetchImpl(new URL("/", relayUrl), { redirect: "manual", signal: AbortSignal.timeout(10_000) });
  } catch {
    return "unknown";
  }
  const body = await res.text().catch(() => "");
  if (RELAY_FALLBACK.test(body)) return "relay";
  return res.status === 404 ? "none" : "unknown";
}

// The person's own default relay for a move: their setting or the built-in
// one. Not the repo's relay setting: that decides only where new rooms are
// made, and a branch someone pushed must not decide where an existing
// room's credentials go (principle 5).
export function moveTarget({ env = process.env, builtIn }) {
  return env.COFFEEHOUSE_RELAY_URL || env.UNPAIR_RELAY_URL || builtIn;
}

// { from, to } when the room's saved relay is gone and the default relay
// is another address that answers as a relay; else null.
export async function relayMove({ relayUrl, defaultRelay, probe = relayAt }) {
  if (!defaultRelay || sameRelay(relayUrl, defaultRelay)) return null;
  if ((await probe(relayUrl)) !== "none") return null;
  if ((await probe(defaultRelay)) !== "relay") return null;
  return { from: relayUrl, to: defaultRelay };
}

// Points the saved room at the new relay. Its invite code and repo listing
// were stored on the old relay, so they go; the room, its credentials and
// everything else stay. Gives back the room as it was, for undoMove.
export function moveRoom(store, to) {
  const before = store.room();
  const { code, myCode, registered, asked, ...rest } = before;
  store.saveRoom({ ...rest, relayUrl: to, movedFrom: before.relayUrl });
  return before;
}

export function undoMove(store, before) {
  store.saveRoom(before);
}

// The offer the server recorded (state.relayGone), while it still fits the
// saved room; else null. Both addresses are the person's own: the room's
// saved relay and their default.
export function pendingMove(state, room) {
  const gone = state?.relayGone;
  return gone && room && sameRelay(gone.from, room.relayUrl) ? gone : null;
}

// The key a move is remembered by: once declined or tried and failed, the
// same move isn't offered again.
export const moveKey = (move) => (move ? `${move.from} ${move.to}` : null);

export const moveOffer = (gone) =>
  `No Coffeehouse relay answers at this room's saved address, ${gone.from}, so this session can't reach the room. Your default relay, ${gone.to}, answers. Ask your user, once, whether to move this room there (its credentials go to that relay); on a yes, use the move_room tool.`;
