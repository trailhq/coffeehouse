// Time to first pull request: once per session, Claude Code's hooks module
// (hooks/pr-time.ts) runs hooks/report-pr.mjs with the minutes from the
// session's first prompt to the first pull request it opened. This says
// whether and where that goes, and sends it.
//
// What's sent is { minutes, inRoom } and nothing else: no room, name, repo,
// branch, link or title, and no credential. A person who opted out of the
// usage counts (COFFEEHOUSE_NO_COUNT=1, or "usageCounts": false) sends
// nothing. It goes to the relay of the room this folder is in; outside a
// room, to the person's own default relay (COFFEEHOUSE_RELAY_URL or the
// built-in one), never to a relay a repo's file names.

import { BUILT_IN_RELAY, moveTarget } from "./relay-move.mjs";
import { relayUrlOrNull } from "./invite.mjs";
import { settings } from "./store.mjs";

// A week: what the relay takes at most (relay/src/metrics.js). A session open
// longer reports a week.
export const MAX_PR_MINUTES = 7 * 24 * 60;

// Whether the person opted out of the relay's usage counts.
export function countsOff(home, env = process.env) {
  if (env.COFFEEHOUSE_NO_COUNT === "1") return true;
  try {
    return settings(home).usageCounts === false;
  } catch {
    // A settings file that can't be read can't say yes: count nothing.
    return true;
  }
}

// Whole minutes from `since` to `now`, capped at a week; null when either
// isn't a time or the clock went backwards.
export function prMinutes(since, now) {
  if (!Number.isFinite(since) || !Number.isFinite(now) || now < since) return null;
  return Math.min(MAX_PR_MINUTES, Math.round((now - since) / 60_000));
}

// { url, body } to send, or null when nothing should go: opted out, no
// minutes, or no relay to send to. `room` is the folder's saved room, if any.
export function prReport({ minutes, room, home, env = process.env, builtIn = BUILT_IN_RELAY }) {
  if (countsOff(home, env)) return null;
  if (!Number.isInteger(minutes) || minutes < 0 || minutes > MAX_PR_MINUTES) return null;
  const relay = relayUrlOrNull(room ? room.relayUrl : moveTarget({ env, builtIn }));
  if (!relay) return null;
  return { url: `${relay}/metrics/pr`, body: { minutes, inRoom: Boolean(room) } };
}

// Sends it. A relay without metrics answers 404, and an older relay doesn't
// have the route at all: either way nothing more happens. Never throws.
export async function sendPrReport(report, fetchImpl = fetch) {
  if (!report) return false;
  try {
    const res = await fetchImpl(report.url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(report.body),
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    return res.ok;
  } catch {
    return false;
  }
}
