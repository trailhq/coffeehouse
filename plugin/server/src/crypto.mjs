// End-to-end encryption for room messages: AES-256-GCM with a key that lives
// only in the invite. The relay stores and forwards ciphertext it can't read.

const { subtle } = globalThis.crypto;

export function newKey() {
  return Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
}

async function importKey(key) {
  const raw = Buffer.from(key, "base64url");
  if (raw.length !== 32) throw new Error("room key must be 32 bytes");
  return subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function encrypt(key, message) {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const plain = new TextEncoder().encode(JSON.stringify(message));
  const cipher = new Uint8Array(await subtle.encrypt({ name: "AES-GCM", iv }, await importKey(key), plain));
  return Buffer.concat([iv, cipher]).toString("base64url");
}

export async function decrypt(key, payload) {
  const bytes = Buffer.from(payload, "base64url");
  if (bytes.length < 13) throw new Error("ciphertext too short");
  const plain = await subtle.decrypt(
    { name: "AES-GCM", iv: bytes.subarray(0, 12) },
    await importKey(key),
    bytes.subarray(12),
  );
  return JSON.parse(new TextDecoder().decode(plain));
}
