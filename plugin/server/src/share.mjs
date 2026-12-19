// A shared session: its snapshot (snapshot.mjs) sealed for the page, the
// link that opens it, and the first message of the coffeehouse made for it.
//
// The link is <site>/s#<code>, with the relay's address before the code when
// it isn't the built-in one. Everything after # stays in the browser: the
// code opens the room's invite, sealed on the relay (codes.mjs), and that
// invite holds the snapshot's key; the same code is what a visitor joins
// with. The relay keeps only ciphertext.
//
// Sealed format, which the site's /s page opens the same way: the snapshot as
// JSON, gzipped, then AES-256-GCM under a fresh 32-byte key with
// SNAPSHOT_CONTEXT as additional data; base64url of the 12-byte IV followed
// by the ciphertext.

import { createHash, webcrypto } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { newKey } from "./crypto.mjs";
import { relayPrefix, siteUrl } from "./invite.mjs";

export const SNAPSHOT_CONTEXT = "coffeehouse-snapshot/v1";
const { subtle } = webcrypto;
const aad = new TextEncoder().encode(SNAPSHOT_CONTEXT);

const importKey = (key) => subtle.importKey("raw", Buffer.from(key, "base64url"), "AES-GCM", false, ["encrypt", "decrypt"]);

export async function sealSnapshot(snapshot) {
  const key = newKey();
  const iv = webcrypto.getRandomValues(new Uint8Array(12));
  const plain = gzipSync(Buffer.from(JSON.stringify(snapshot), "utf8"));
  const cipher = new Uint8Array(await subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad }, await importKey(key), plain));
  return { data: Buffer.concat([iv, cipher]).toString("base64url"), key };
}

export async function openSnapshot(data, key) {
  const bytes = Buffer.from(data, "base64url");
  const plain = await subtle.decrypt({ name: "AES-GCM", iv: bytes.subarray(0, 12), additionalData: aad }, await importKey(key), bytes.subarray(12));
  return JSON.parse(gunzipSync(Buffer.from(plain)).toString("utf8"));
}

// The page's link: a short code, which opens the room's invite and in it the
// snapshot's key (codes.mjs, sealInvite), with the relay's address before it
// when it isn't the built-in one, as a /join link has.
export function shareLink({ code, relayUrl, builtIn, env = process.env }) {
  return `${siteUrl(env)}/s#${relayPrefix(relayUrl, builtIn)}${code}`;
}

// The key a share call's session note is filed under (store.mjs,
// noteShareCall): its topic and summary, as the tool reads them (trimmed).
export function shareCallKey({ topic, summary }) {
  const t = (v) => (typeof v === "string" ? v.trim() : "");
  return createHash("sha256").update(JSON.stringify([t(topic), t(summary)])).digest("base64url");
}

export function firstMessage({ name, topic, summary }) {
  return `${name} invited you to collaborate on ${topic}.\n\n${summary}\n\nYou can talk with ${name} and their Claude session here.`;
}

// Whether `file` is a Claude Code transcript: a .jsonl under the projects
// folder of Claude Code's config (CLAUDE_CONFIG_DIR, else ~/.claude). The
// path reaches the share tool from the session's own hooks; anything else is
// never read, so the tool can't be pointed at another file to publish.
export function transcriptAllowed(file, { env = process.env, home = os.homedir() } = {}) {
  if (typeof file !== "string" || !path.isAbsolute(file) || !file.endsWith(".jsonl")) return false;
  const projects = path.resolve(env.CLAUDE_CONFIG_DIR?.trim() || path.join(home, ".claude"), "projects");
  const rel = path.relative(projects, path.resolve(file));
  return !rel.startsWith("..") && !path.isAbsolute(rel) && rel !== "";
}

// The folder name of a share's coffeehouse, which is also what the person
// calls it in the tools' house: share-<topic, a few words>-<room, 6>.
export function shareFolderName(topic, room) {
  const words = String(topic ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
  let slug = "";
  for (const w of words) {
    if ((slug ? slug.length + 1 : 0) + w.length > 30) break;
    slug = slug ? `${slug}-${w}` : w;
  }
  return ["share", slug, String(room).slice(0, 6)].filter(Boolean).join("-");
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// What the share tool shows before anything leaves the computer.
export function previewText({ snapshot, name, topic, summary, page = null }) {
  const said = snapshot.entries.filter((e) => e.kind !== "tool").length;
  const steps = snapshot.entries.length - said;
  const { context, secrets, coffeehouse = 0 } = snapshot.removed;
  const lines = [
    "Nothing is shared yet. If the user says yes, this goes out:",
    `- A page anyone with the link can open, showing this session as it is now: ${plural(said, "message")} and ${plural(steps, "step")} (each tool call with its result).`,
  ];
  const left = [context && `${plural(context, "piece")} of hidden context (memory, CLAUDE.md, reminders, hook output, skill text)`, secrets && `${plural(secrets, "thing")} that looked like a secret, shown as [removed] (most keys and passwords are caught, not every shape)`, coffeehouse && `${plural(coffeehouse, "Coffeehouse step")} and invite codes (the Coffeehouse tool calls themselves; anything Claude wrote about them, such as a teammate's message it repeated, stays on the page)`].filter(Boolean);
  if (left.length) lines.push(`- Left out: ${left.join("; ")}.`);
  if (snapshot.outside.length) {
    const files = [...new Set(snapshot.outside.map((o) => o.path))];
    lines.push(`- Files read from outside this repo, which the page would show: ${files.join(", ")}. To leave those steps out, call again with drop_outside: true.`);
  }
  lines.push(
    `- A public coffeehouse anyone with the link can join with npx, to ask about ${topic}. A fresh Claude Code session that is given only this page answers there, without asking the user each time: it has no tools, no files and nothing else of theirs, and this session is never asked. Its answers show in that coffeehouse.`,
    "",
    "Its first message, word for word:",
    firstMessage({ name, topic, summary }),
    "",
    ...(page ? ["", `The page exactly as it would look, on this computer only: ${page}`, "Give the user that link and ask them to open it and read it before they say yes: secrets are caught by pattern, and only they can tell what else they'd rather not show."] : []),
    "Show all of this to the user and ask once. Call again with confirm: true only after they say yes in a later message.",
  );
  return lines.join("\n");
}
