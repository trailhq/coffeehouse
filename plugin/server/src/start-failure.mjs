// Why start made nothing, in words a person can act on. A relay that can't
// be reached is the usual cause, and "fetch failed" tells nobody anything;
// its host is named only when it isn't the built-in one.
export function startFailure(err, relayUrl, builtIn) {
  const why = String(err?.message ?? err);
  const unreachable = err?.name === "TypeError" || err?.name === "AbortError" || err?.name === "TimeoutError" || /fetch failed|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|network|timed? ?out/i.test(why);
  if (!unreachable) return `Nothing was started: ${why}`;
  let host = "";
  try {
    if (new URL(relayUrl).origin !== new URL(builtIn).origin) host = ` (${new URL(relayUrl).host})`;
  } catch {
    // Named as nothing.
  }
  return `Coffeehouse couldn't reach its server${host}, so nothing was started. Check your connection and try again.`;
}
