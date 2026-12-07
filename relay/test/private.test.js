// Private rooms: one-time invites that expire, admission by member secret,
// the creator's one-way switch, and a relay-wide policy.

import assert from "node:assert/strict";
import { test } from "node:test";
import { namespace, opts, post } from "./harness.js";

const { Room } = await import("../src/index.js");
const { Directory } = await import("../src/directory.js");
const { sha256 } = await import("../src/protocol.js");
const { policyOf, effectiveVisibility, roomsConfig } = await import("../src/rooms-policy.js");

const ROOM = "b".repeat(24);
const TOKEN = "t".repeat(43);
const CREATOR = "c".repeat(43);
const BOB = "b".repeat(43);
const CAROL = "d".repeat(43);
const TICKET = "x".repeat(43);
const LOOKUP = "L".repeat(43);
const SEALED = "s".repeat(80);
const START = 1_800_000_000_000;
const H = 60 * 60 * 1000;

async function setup({ visibility = "private", env: vars = {} } = {}) {
  const env = { ...vars };
  env.DIRECTORY = namespace(Directory, env);
  env.ROOMS = namespace(Room, env);
  const room = env.ROOMS.getByName(ROOM);
  await room.init(await sha256(TOKEN), await sha256(CREATOR), visibility);
  room.sql.exec(`INSERT INTO members (name, secret_hash) VALUES (?, ?)`, "alice", await sha256(CREATOR));
  return { env, room };
}

function socket(name, secretHash) {
  return {
    attachment: { name, login: null, githubId: null, room: ROOM, counted: false, connectedAt: START, activeAt: 0, secretHash },
    sent: [],
    closed: null,
    serializeAttachment(v) {
      this.attachment = structuredClone(v);
    },
    deserializeAttachment() {
      return this.attachment;
    },
    send(wire) {
      this.sent.push(JSON.parse(wire));
    },
    close(code, reason) {
      this.closed = { code, reason };
    },
    last(type) {
      return this.sent.filter((f) => f.type === type).at(-1);
    },
  };
}

const invite = (room, body = {}) => room.fetch(post(`/rooms/${ROOM}/codes`, { token: TOKEN, member: CREATOR, lookup: LOOKUP, sealed: SEALED, ticketHash: null, ...body }));
const redeem = (room, member, name = "Bob") => room.fetch(post(`/rooms/${ROOM}/redeem`, { ticket: TICKET, member, name }));

test("a private room refuses a member secret it hasn't admitted", opts, async () => {
  const { room } = await setup();
  assert.equal(room.privateRefusal(await sha256(BOB)), "this is a private room: join with an invite code");
  assert.equal(room.privateRefusal(await sha256(CREATOR)), null);
});

test("a public room refuses nobody this way", opts, async () => {
  const { room } = await setup({ visibility: "public" });
  assert.equal(room.privateRefusal(await sha256(BOB)), null);
});

test("a ticket works once", opts, async () => {
  const { env, room } = await setup();
  assert.equal((await invite(room, { ticketHash: await sha256(TICKET) })).status, 200);
  assert.equal((await redeem(room, BOB)).status, 200);
  assert.equal(room.privateRefusal(await sha256(BOB)), null);
  assert.deepEqual(await env.DIRECTORY.getByName(`code:${LOOKUP}`).get(), { retired: "this invite was already used; ask for a new one" }, "once used, the code keeps only why it's gone");
  assert.equal((await redeem(room, BOB)).status, 200, "the same member may redeem again, to retry a join");
  const again = await redeem(room, CAROL, "Carol");
  assert.equal(again.status, 410);
  assert.equal(await again.text(), "this invite was already used; ask for a new one");
});

test("an expired ticket is refused", opts, async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: START });
  const { env, room } = await setup();
  await invite(room, { ticketHash: await sha256(TICKET) });
  t.mock.timers.tick(12 * H + 1);
  assert.equal(await env.DIRECTORY.getByName(`code:${LOOKUP}`).get(), null, "an expired code is unknown");
  const res = await redeem(room, BOB);
  assert.equal(res.status, 410);
  assert.equal(await res.text(), "this invite expired (they last 12 hours); ask for a new one");
});

test("a ticket for another room is refused", opts, async () => {
  const { room } = await setup();
  const res = await redeem(room, BOB);
  assert.equal(res.status, 403);
  assert.equal(await res.text(), "not an invite to this room");
});

test("a private room refuses a standing code", opts, async () => {
  const { room } = await setup();
  const res = await invite(room);
  assert.equal(res.status, 400);
  assert.equal(await res.text(), "a private room's invites are one-time; update Coffeehouse");
});

test("making a room private admits its current members", opts, async () => {
  const { env, room } = await setup({ visibility: "public" });
  room.sql.exec(`INSERT INTO members (name, secret_hash) VALUES (?, ?)`, "bob", await sha256(BOB));
  await invite(room);
  const alice = socket("Alice", await sha256(CREATOR));
  room.ctx.getWebSockets = () => [alice];
  await room.webSocketMessage(alice, JSON.stringify({ type: "make_private" }));
  assert.equal(room.visibility(), "private");
  assert.equal(room.privateRefusal(await sha256(BOB)), null);
  assert.equal(room.privateRefusal(await sha256(CAROL)), "this is a private room: join with an invite code");
  assert.equal(await env.DIRECTORY.getByName(`code:${LOOKUP}`).get(), null, "standing codes are dropped");
  assert.equal(alice.last("room").visibility, "private");
  assert.equal(alice.last("room").creator, true);
});

test("only the creator can make a room private", opts, async () => {
  const { room } = await setup({ visibility: "public" });
  const bob = socket("Bob", await sha256(BOB));
  await room.webSocketMessage(bob, JSON.stringify({ type: "make_private" }));
  assert.equal(bob.last("error").error, "only the room's creator can make it private");
  assert.equal(room.visibility(), "public");
});

test("the invites frame lists who made and used each invite, by name", opts, async () => {
  const { room } = await setup();
  await invite(room, { ticketHash: await sha256(TICKET), name: "Alice" });
  await redeem(room, BOB, "Bob");
  const alice = socket("Alice", await sha256(CREATOR));
  await room.webSocketMessage(alice, JSON.stringify({ type: "invites" }));
  const [one] = alice.last("invites").invites;
  assert.equal(one.createdBy, "Alice");
  assert.equal(one.usedBy, "Bob");
  assert.ok(one.expiresAt > one.usedAt - 1);
});

test("private-only policy refuses a public room and treats an unmarked room as private", { skip: opts.skip }, () => {
  const policy = policyOf({ ROOM_VISIBILITY: "private-only" });
  assert.equal(policy.privateOnly, true);
  assert.equal(effectiveVisibility(undefined, policy), "private");
  assert.equal(effectiveVisibility("public", policy), "private");
  assert.equal(effectiveVisibility(undefined, policyOf({})), "public");
  assert.equal(effectiveVisibility("private", policyOf({})), "private");
});

test("config reports the policy", { skip: opts.skip }, () => {
  assert.deepEqual(roomsConfig(policyOf({})), { visibilities: ["public", "private"], inviteTtlHours: 12, repoDirectory: true });
  assert.deepEqual(roomsConfig(policyOf({ ROOM_VISIBILITY: "private-only", INVITE_TTL_HOURS: "4", REPO_DIRECTORY: "off" })), {
    visibilities: ["private"],
    inviteTtlHours: 4,
    repoDirectory: false,
  });
});

test("INVITE_TTL_HOURS 30 is clamped to 12", { skip: opts.skip }, () => {
  assert.equal(policyOf({ INVITE_TTL_HOURS: "30" }).ttlHours, 12);
  assert.equal(policyOf({ INVITE_TTL_HOURS: "0" }).ttlHours, 1);
  assert.equal(policyOf({ INVITE_TTL_HOURS: "soon" }).ttlHours, 12);
});

test("under private-only, a room made before the policy keeps its members", opts, async () => {
  const env = { ROOM_VISIBILITY: "private-only" };
  env.DIRECTORY = namespace(Directory, env);
  env.ROOMS = namespace(Room, env);
  const room = env.ROOMS.getByName(ROOM);
  await room.init(await sha256(TOKEN), await sha256(CREATOR));
  room.sql.exec(`DELETE FROM meta WHERE key = 'visibility'`); // as a room from before visibility
  room.sql.exec(`DELETE FROM admitted`);
  room.sql.exec(`INSERT INTO members (name, secret_hash) VALUES (?, ?)`, "bob", await sha256(BOB));
  assert.equal(room.privateRefusal(await sha256(BOB)), null, "a member it already knew");
  assert.equal(room.privateRefusal(await sha256(CAROL)), "this is a private room: join with an invite code");
});
