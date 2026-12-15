// The guide's events (How to use in the room pane), for the relay's usage
// counts: which there are, the detail each takes, and the queue this
// folder's state keeps until the server sends them (relay-client.mjs's
// sendGuideEvents). The relay keeps its own copy (relay/src/protocol.js,
// GUIDE_EVENTS); a test checks the two match.

export const GUIDE_EVENTS = Object.freeze({
  guide_banner_shown: null,
  guide_banner_closed: null,
  guide_open: Object.freeze(["banner", "button"]),
  guide_nudge_click: Object.freeze(["hello", "onboarding", "reviews", "incident", "help", "general"]),
});

// A pane that sends nothing for a while (no relay, an older one) keeps no
// more than this many.
export const MAX_QUEUED = 50;

// { event, detail } when it is one of the guide's events with a detail it
// takes (null for the two that take none), else null.
export function guideEvent(event, detail = null) {
  if (typeof event !== "string" || !Object.hasOwn(GUIDE_EVENTS, event)) return null;
  const details = GUIDE_EVENTS[event];
  if (details === null) return detail === null || detail === undefined ? { event, detail: null } : null;
  return details.includes(detail) ? { event, detail } : null;
}

// The hook-state change that queues one more, or null for anything that
// isn't a guide event.
export function queueGuideEvent(h, e, now = Date.now()) {
  const one = guideEvent(e?.event, e?.detail);
  if (!one) return null;
  const queued = Array.isArray(h.guideEvents) ? h.guideEvents : [];
  return { guideEvents: [...queued, { ...one, at: now }].slice(-MAX_QUEUED) };
}

// What is queued, and the change that empties the queue (null when it is
// already empty).
export function takeGuideEvents(h) {
  const queued = Array.isArray(h.guideEvents) ? h.guideEvents : [];
  if (!queued.length) return { events: [], change: null };
  return { events: queued.map((e) => guideEvent(e?.event, e?.detail)).filter(Boolean), change: { guideEvents: [] } };
}
