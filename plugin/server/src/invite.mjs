// An invite carries everything a teammate's Claude needs to join a room:
// the relay URL, the room id, the room token (lets you connect) and the
// message key (lets you read). The relay only ever sees the token's hash and
// never the key, so share invites only by direct message.

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const PREFIX = "up1.";

// Where a repo publishes its room, so that everyone working in it is offered
// the same room: { "name": "Checkout team", "invite": "up1..." }, and the
// relay its new rooms use, { "relay": "https://..." }. "name" is what the
// room is called wherever it's offered or listed; without one, the repo's
// folder name is shown, as older versions do. Committing an invite shares the room with
// everyone who can read the repo, which is the point; keep it out of repos
// you wouldn't share the room with.
//
// Read in this order. New repos publish .coffeehouse.json at their root,
// where any coding agent's session finds it. .claude/coffeehouse.json came
// first, and was .claude/unpair.json when Coffeehouse was called unpair;
// repos that published those keep working.
export const REPO_ROOM_FILES = [".coffeehouse.json", path.join(".claude", "coffeehouse.json"), path.join(".claude", "unpair.json")];

function readRoomFile(projectDir, file) {
  try {
    return JSON.parse(fs.readFileSync(path.join(projectDir, file), "utf8"));
  } catch {
    return null;
  }
}

export function encodeInvite({ relayUrl, room, token, key }) {
  for (const [field, value] of Object.entries({ relayUrl, room, token, key })) {
    if (typeof value !== "string" || value.length === 0) throw new Error(`invite is missing ${field}`);
  }
  const json = JSON.stringify({ u: relayUrl, r: room, t: token, k: key });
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
  if (!relayUrlOrNull(u)) throw new Error("the invite's relay address isn't an https address, so joining would send the room's credentials unencrypted; ask for an invite to an https relay");
  return { relayUrl: u, room: r, token: t, key: k };
}

// The invite a repo publishes (see REPO_ROOM_FILES), with the file it came
// from and the room's name (roomName, null without one); null when there is
// none or it isn't a well-formed invite. The file comes from the repo, so
// only a decodable invite is passed on, and its name only as a cleaned
// label (see cleanLabel).
export function repoInvite(projectDir) {
  for (const file of REPO_ROOM_FILES) {
    const parsed = readRoomFile(projectDir, file);
    // A file that only names a relay (see repoRelay) doesn't hide a later
    // file's invite.
    if (parsed?.invite === undefined) continue;
    const invite = typeof parsed.invite === "string" ? parsed.invite.trim() : "";
    if (!/^up1\.[A-Za-z0-9_-]+$/.test(invite)) return null;
    try {
      return { invite, file, roomName: cleanLabel(typeof parsed.name === "string" ? parsed.name : "") || null, ...decodeInvite(invite) };
    } catch {
      return null;
    }
  }
  return null;
}

// A label as the agent may see it: what a room's member typed, so plain
// characters only, on one line, at most 60.
export function cleanLabel(text) {
  return String(text ?? "")
    .replace(/[^\w ./'@:#();,!?-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
}

// The relay a repo names for new rooms, and the file it names it in, so a
// team gets its own relay without everyone setting COFFEEHOUSE_RELAY_URL.
// Only an http(s) URL without a user name or password is taken; a file
// without one doesn't hide a later file's. It decides only where new rooms
// are made: an invite carries its own relay, and nothing signed in for one
// relay is sent to another.
function repoRelayFrom(projectDir) {
  for (const file of REPO_ROOM_FILES.slice(0, 2)) {
    const url = relayUrlOrNull(readRoomFile(projectDir, file)?.relay);
    if (url) return { url, file };
  }
  return null;
}

export function repoRelay(projectDir) {
  return repoRelayFrom(projectDir)?.url ?? null;
}

// A relay on this machine, for local testing, may use plain http.
const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

// A relay address, or null when it isn't one to connect to. Only https: over
// plain http, the room token and member secret would cross the network
// unencrypted.
export function relayUrlOrNull(value) {
  if (typeof value !== "string" || value.trim().length === 0 || value.length > 2048) return null;
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  const local = url.protocol === "http:" && LOCAL_HOSTS.includes(url.hostname);
  if ((url.protocol !== "https:" && !local) || url.username || url.password || url.search || url.hash) return null;
  return url.href.replace(/\/+$/, "");
}

// Where start makes a new room, and why: COFFEEHOUSE_RELAY_URL (or the
// older UNPAIR_RELAY_URL), else the relay the repo names (the source is then
// that file), else the built-in relay.
export function newRoomRelay({ env = process.env, projectDir, builtIn }) {
  const fromEnv = env.COFFEEHOUSE_RELAY_URL || env.UNPAIR_RELAY_URL;
  if (fromEnv) return { url: fromEnv, source: env.COFFEEHOUSE_RELAY_URL ? "COFFEEHOUSE_RELAY_URL" : "UNPAIR_RELAY_URL" };
  const fromRepo = projectDir ? repoRelayFrom(projectDir) : null;
  if (fromRepo) return { url: fromRepo.url, source: fromRepo.file };
  return { url: builtIn, source: "built-in" };
}

// Where a README badge leads by default: the site's /open page, whose one
// button opens Claude Code in the visitor's clone of the repo (a claude-cli://
// deep link; GitHub strips those from READMEs, so the badge needs a page).
// COFFEEHOUSE_SITE_URL points it at another deployment of the site.
export const DEFAULT_SITE_URL = "https://coffeehouse.trailhq.com";

export function siteUrl(env = process.env) {
  const own = env.COFFEEHOUSE_SITE_URL?.trim();
  return (own && /^https?:\/\//.test(own) ? own : DEFAULT_SITE_URL).replace(/\/+$/, "");
}

// "owner/name" from a GitHub remote URL (https or ssh), or null.
export function githubRemoteRepo(remote) {
  const m = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(String(remote ?? "").trim());
  return m && ![m[1], m[2]].some((p) => p === "." || p === "..") ? `${m[1]}/${m[2]}` : null;
}

export function badgeLink(repo, env = process.env) {
  return `${siteUrl(env)}/open?repo=${repo}`;
}

// The URL of a room's "N online" badge (relay/src/badge.js). Derived from the
// room token's hash, so it can be published without giving away the invite.
// After a rotation the relay pins the key it had (badgeKey, from its room
// frame), so published badges keep working with the new token.
export function badgeUrl({ relayUrl, room, token, badgeKey = null }) {
  const hash = (text) => createHash("sha256").update(text).digest("base64url");
  const key = typeof badgeKey === "string" && /^[A-Za-z0-9_-]{22}$/.test(badgeKey) ? badgeKey : hash(`unpair-badge:${hash(token)}`).slice(0, 22);
  return `${relayUrl.replace(/\/+$/, "")}/rooms/${room}/badge/${key}`;
}
