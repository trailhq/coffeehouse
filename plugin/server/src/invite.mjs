// An invite carries everything a teammate's Claude needs to join a room:
// the relay URL, the room id, the room token (lets you connect) and the
// message key (lets you read). The relay only ever sees the token's hash and
// never the key, so share invites only by direct message.
//
// It can also carry the room's topic ("naming"), so whoever joins knows what
// the room is for. Clients from before topics ignore the extra field.

import { isTopic } from "./store.mjs";

const PREFIX = "up1.";

export function encodeInvite({ relayUrl, room, token, key, topic }) {
  for (const [field, value] of Object.entries({ relayUrl, room, token, key })) {
    if (typeof value !== "string" || value.length === 0) throw new Error(`invite is missing ${field}`);
  }
  const json = JSON.stringify({ u: relayUrl, r: room, t: token, k: key, ...(isTopic(topic) && { n: topic }) });
  return PREFIX + Buffer.from(json, "utf8").toString("base64url");
}

export function decodeInvite(invite) {
  const text = String(invite ?? "").trim();
  if (!text.startsWith(PREFIX)) {
    throw new Error(`that doesn't look like a unpair invite (it should start with ${PREFIX})`);
  }
  let parsed;
  try {
    parsed = JSON.parse(Buffer.from(text.slice(PREFIX.length), "base64url").toString("utf8"));
  } catch {
    throw new Error("the invite is damaged; ask for it again and paste it whole");
  }
  const { u, r, t, k } = parsed;
  if (![u, r, t, k].every((v) => typeof v === "string" && v.length > 0)) {
    throw new Error("the invite is incomplete; ask for it again and paste it whole");
  }
  // A topic that isn't plain words is left out, not shown: it's someone
  // else's text. The invite still works without it.
  return { relayUrl: u, room: r, token: t, key: k, ...(isTopic(parsed.n) && { topic: parsed.n }) };
}
