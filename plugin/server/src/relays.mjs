// Our hosted relay is moving to a new address. A room made or joined at an
// older address is the same room at the new one: the same Worker and the same
// Durable Objects, so the same invite, token and member secret work at either.
//
// The list is written here, in the plugin's own code, and never taken from an
// invite or a relay's answer: a room's credentials only ever go to addresses
// this code names for that relay (design principle 5). A relay anyone else
// runs is untouched: it has one address, the one its invite names.
//
// Newest first. During the move a room tries the address that answered last,
// then the others, so it keeps working before, during and after the switch.
export const HOSTED_RELAY_ADDRESSES = ["https://coffeehouse.trailhq.workers.dev", "https://unpair-relay.unpair-relay.workers.dev"];

const GROUPS = [HOSTED_RELAY_ADDRESSES];

// The address of each group that answered last, by the group's newest address.
const preferred = new Map();

function originOf(url) {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

function groupOf(url) {
  const origin = originOf(url);
  return origin ? (GROUPS.find((group) => group.includes(origin)) ?? null) : null;
}

// The same relay under another origin: `url` with its origin swapped.
function at(origin, url) {
  const u = new URL(url);
  return origin + u.pathname.replace(/\/+$/, "") + u.search;
}

// Every address `url`'s relay answers at, the one to try first first.
export function addressesOf(url) {
  const group = groupOf(url);
  if (!group) return [url];
  const first = preferred.get(group[0]) ?? group[0];
  return [first, ...group.filter((origin) => origin !== first)].map((origin) => at(origin, url));
}

// The address to use for `url`'s relay now, such as in an invite or a badge.
export function currentAddress(url) {
  return addressesOf(url)[0];
}

// The address `url`'s relay is known by for good: its newest. Used as a key,
// so a sign-in made at an old address is found at the new one.
export function canonicalAddress(url) {
  const group = groupOf(url);
  return group ? at(group[0], url) : url;
}

export function sameRelay(a, b) {
  const ga = groupOf(a);
  if (ga) return ga === groupOf(b);
  const oa = originOf(a);
  return oa !== null && oa === originOf(b);
}

// `url` answered: try it first from now on.
export function noteAnswered(url) {
  const group = groupOf(url);
  if (group) preferred.set(group[0], originOf(url));
}

// `url` couldn't be reached at all: try the group's next address first.
export function noteUnreachable(url) {
  const group = groupOf(url);
  if (!group) return;
  const origin = originOf(url);
  const next = group[(group.indexOf(origin) + 1) % group.length];
  if (next !== origin) preferred.set(group[0], next);
}

// fetch() at `path` on `base`'s relay, at each of its addresses in turn until
// one answers. An HTTP answer, even an error, ends it: only an address that
// can't be reached at all (no such host, connection refused) moves on.
export async function relayFetch(base, path, init, fetchImpl = fetch) {
  let last;
  for (const address of addressesOf(base)) {
    let res;
    try {
      res = await fetchImpl(new URL(path, address), init);
    } catch (err) {
      last = err;
      noteUnreachable(address);
      continue;
    }
    noteAnswered(address);
    return res;
  }
  throw last;
}

// For tests: forget which addresses answered.
export function resetRelayPreferences() {
  preferred.clear();
}
