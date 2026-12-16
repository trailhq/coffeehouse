// A shared session: its snapshot (snapshot.mjs) sealed for the page, the
// link that opens it, and the first message of the coffeehouse made for it.
//
// The link is <site>/s#<key>~<invite>. Everything after # stays in the
// browser: the key opens the snapshot, and the invite (an up1. invite, which
// names its relay and room) says where to fetch it and is the one a visitor
// joins with. The relay keeps only ciphertext.
//
// Sealed format, which the site's /s page opens the same way: the snapshot as
// JSON, gzipped, then AES-256-GCM under a fresh 32-byte key with
// SNAPSHOT_CONTEXT as additional data; base64url of the 12-byte IV followed
// by the ciphertext.

import { webcrypto } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import { newKey } from "./crypto.mjs";
import { siteUrl } from "./invite.mjs";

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

export function shareLink({ key, invite, env = process.env }) {
  return `${siteUrl(env)}/s#${key}~${invite}`;
}

export function firstMessage({ name, topic, summary }) {
  return `${name} invited you to collaborate on ${topic}.\n\n${summary}\n\nYou can talk with ${name} and their Claude session here.`;
}
