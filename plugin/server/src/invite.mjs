// An invite carries everything a teammate's Claude needs to join a room:
// the relay URL, the room id, the room token (lets you connect) and the
// message key (lets you read). The relay only ever sees the token's hash and
// never the key, so share invites only by direct message.
//
// It can also carry the room's topic ("naming"), so whoever joins knows what
// the room is for. Clients from before topics ignore the extra field.

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const PREFIX = "up1.";

// A room's topic: a few plain words saying what the room is for ("naming").
// It travels in the invite and ends up in Claude's context, so it is held to
// the same plain characters as a name.
const PLAIN_TOPIC = /^[A-Za-z0-9 .'_-]{1,48}$/;
export function isTopic(topic) {
  return typeof topic === "string" && PLAIN_TOPIC.test(topic);
}

// Where a repo publishes its room's invite, so that everyone working in it
// is offered the same room. Committing it shares the room with everyone who
// can read the repo, which is the point; keep it out of repos you wouldn't
// share the room with.
// New repos publish .claude/coffeehouse.json. The file was .claude/unpair.json
// when Coffeehouse was called unpair; repos that published that keep working.
export const REPO_INVITE_FILE = path.join(".claude", "coffeehouse.json");
const OLD_REPO_INVITE_FILE = path.join(".claude", "unpair.json");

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
    throw new Error(`that doesn't look like a Coffeehouse invite (it should start with ${PREFIX})`);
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

// The invite a repo publishes in .claude/coffeehouse.json (or the older
// .claude/unpair.json) as { "invite": "up1..." }, with the file it came from;
// null when there is none or it isn't a well-formed invite. The file comes
// from the repo, so only a decodable invite is passed on, never other text.
export function repoInvite(projectDir) {
  for (const file of [REPO_INVITE_FILE, OLD_REPO_INVITE_FILE]) {
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(path.join(projectDir, file), "utf8"));
    } catch {
      continue;
    }
    const invite = typeof parsed?.invite === "string" ? parsed.invite.trim() : "";
    if (!/^up1\.[A-Za-z0-9_-]+$/.test(invite)) return null;
    try {
      return { invite, file, ...decodeInvite(invite) };
    } catch {
      return null;
    }
  }
  return null;
}

// The URL of a room's "N online" badge (relay/src/badge.js). Derived from the
// room token's hash, so it can be published without giving away the invite.
export function badgeUrl({ relayUrl, room, token }) {
  const hash = (text) => createHash("sha256").update(text).digest("base64url");
  const key = hash(`unpair-badge:${hash(token)}`).slice(0, 22);
  return `${relayUrl.replace(/\/+$/, "")}/rooms/${room}/badge/${key}`;
}
