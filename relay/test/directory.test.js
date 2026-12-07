import assert from "node:assert/strict";
import { test } from "node:test";
import { namespace, opts, post, sqlite } from "./harness.js";

const { Room } = await import("../src/index.js");
const { Directory, validateLookup, validateSealed } = await import("../src/directory.js");
const { sha256 } = await import("../src/protocol.js");

const ROOM = "a".repeat(24);
const TOKEN = "t".repeat(43);
const MEMBER = "m".repeat(43);
const lookup = (n) => (String(n).padStart(3, "0") + "L".repeat(43)).slice(0, 43);
const SEALED = "s".repeat(80);

async function setup() {
  const env = {};
  env.DIRECTORY = namespace(Directory, env);
  env.ROOMS = namespace(Room, env);
  const room = env.ROOMS.getByName(ROOM);
  await room.init(await sha256(TOKEN), await sha256(MEMBER));
  room.sql.exec(`INSERT INTO members (name, secret_hash) VALUES (?, ?)`, "alice", await sha256(MEMBER));
  return { env, room };
}

const addCode = (room, body) => room.fetch(post(`/rooms/${ROOM}/codes`, { token: TOKEN, member: MEMBER, sealed: SEALED, ...body }));

test("stores and serves a sealed code", opts, async () => {
  const { env, room } = await setup();
  const res = await addCode(room, { lookup: lookup(1) });
  assert.equal(res.status, 200);
  assert.deepEqual(await env.DIRECTORY.getByName(`code:${lookup(1)}`).get(), { sealed: SEALED });
});

test("an unknown code is null", opts, async () => {
  const { env } = await setup();
  assert.equal(await env.DIRECTORY.getByName(`code:${lookup(9)}`).get(), null);
});

test("a room keeps every standing code", opts, async () => {
  const { env, room } = await setup();
  assert.equal((await addCode(room, { lookup: lookup(1) })).status, 200);
  assert.equal((await addCode(room, { lookup: lookup(2) })).status, 200);
  assert.deepEqual(await env.DIRECTORY.getByName(`code:${lookup(1)}`).get(), { sealed: SEALED });
  assert.deepEqual(await env.DIRECTORY.getByName(`code:${lookup(2)}`).get(), { sealed: SEALED });
});

test("refuses a non-member", opts, async () => {
  const { room } = await setup();
  const res = await addCode(room, { lookup: lookup(1), member: "x".repeat(43) });
  assert.equal(res.status, 403);
  assert.equal(await res.text(), "not a member of this room");
});

test("refuses a wrong room token", opts, async () => {
  const { room } = await setup();
  const res = await addCode(room, { lookup: lookup(1), token: "w".repeat(43) });
  assert.equal(res.status, 403);
  assert.equal(await res.text(), "wrong room token");
});

test("refuses the 101st code", opts, async () => {
  const { room } = await setup();
  for (let i = 0; i < 100; i++) assert.equal((await addCode(room, { lookup: lookup(i) })).status, 200);
  const res = await addCode(room, { lookup: lookup(100) });
  assert.equal(res.status, 409);
  assert.equal(await res.text(), "this room has 100 invite codes; rotate it to start over");
});

test("validateLookup rejects 42 characters and /", { skip: opts.skip }, () => {
  assert.equal(validateLookup("A".repeat(43)), "A".repeat(43));
  assert.throws(() => validateLookup("A".repeat(42)));
  assert.throws(() => validateLookup("A".repeat(42) + "/"));
});

test("validateSealed rejects 2049 characters", { skip: opts.skip }, () => {
  assert.equal(validateSealed("a".repeat(2048)), "a".repeat(2048));
  assert.throws(() => validateSealed("a".repeat(2049)));
  assert.throws(() => validateSealed("a".repeat(15)));
  assert.throws(() => validateSealed("a+b".repeat(10)));
});

void sqlite;
