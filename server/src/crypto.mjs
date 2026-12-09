// End-to-end encryption for room messages: AES-256-GCM with a key that lives
// only in the invite. The relay stores and forwards ciphertext it can't read.

// node:crypto's webcrypto works on Node 18+, unlike the global `crypto` (19+).
import { webcrypto } from "node:crypto";

const { subtle } = webcrypto;

export function newKey() {
  return Buffer.from(webcrypto.getRandomValues(new Uint8Array(32))).toString("base64url");
}

async function importKey(key) {
  const raw = Buffer.from(key, "base64url");
  if (raw.length !== 32) throw new Error("room key must be 32 bytes");
  return subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

// `context` (the room id) is bound as AES-GCM additional data, so ciphertext
// from one room can't be replayed into another.
export async function encrypt(key, message, context = "") {
  const iv = webcrypto.getRandomValues(new Uint8Array(12));
  const plain = new TextEncoder().encode(JSON.stringify(message));
  const params = { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(context) };
  const cipher = new Uint8Array(await subtle.encrypt(params, await importKey(key), plain));
  return Buffer.concat([iv, cipher]).toString("base64url");
}

export async function decrypt(key, payload, context = "") {
  const bytes = Buffer.from(payload, "base64url");
  if (bytes.length < 13) throw new Error("ciphertext too short");
  const plain = await subtle.decrypt(
    { name: "AES-GCM", iv: bytes.subarray(0, 12), additionalData: new TextEncoder().encode(context) },
    await importKey(key),
    bytes.subarray(12),
  );
  return JSON.parse(new TextDecoder().decode(plain));
}
