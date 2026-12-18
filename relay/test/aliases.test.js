// One person, one name: a person's other computer joins under their name
// with a link code, and a name they already hold elsewhere folds into the
// one they keep, by a code or by its secret. No sign-in provider is needed.
// The folded name stays reserved, its history and rooms follow the person,
// and every client is told through presence which name it stands for now.

import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeD1, installSocketRuntime, namespace, opts } from "./harness.js";

const { Room } = await import("../src/index.js");
const { Directory } = await import("../src/directory.js");
const { aliasesFrame, canonicalOf, linkVerdict, newLinkCode, normalLinkCode, LINK_CODE_MS } = await import("../src/aliases.js");
const { nameSkeleton, parseClientFrame, sha256 } = await import("../src/protocol.js");

const HOUSE = "a".repeat(24);
const TOKEN = "t".repeat(43);
const LAPTOP = "l".repeat(43);
const DESKTOP = "d".repeat(43);
const STRANGER = "s".repeat(43);

// ---- The rules alone ----

test("a link code is ten letters and digits nobody misreads, in two fives", () => {
  const code = newLinkCode();
  assert.match(code, /^[A-HJKMNP-Z2-9]{5}-[A-HJKMNP-Z2-9]{5}$/);
  assert.notEqual(newLinkCode(), code);
  assert.equal(normalLinkCode(code.toLowerCase().replace("-", " ")), code.replace("-", ""), "case, spaces and dashes don't matter");
  for (const bad of ["", "ABCDE", "ABCDE-FGHJ0", "ABCDE-FGHJI", null, 42]) assert.equal(normalLinkCode(bad), null, String(bad));
});

test("a link code's letters are drawn evenly: bytes past the last whole round of the alphabet are skipped", () => {
  // 31 letters: bytes 248..255 would make the first eight letters likelier.
  const feeds = [[248, 255, 0, 30, 31, 247, 249, 62, 93, 1, 2, 3, 4, 5], [6, 7, 8]];
  const asked = [];
  const code = newLinkCode((n) => (asked.push(n), Uint8Array.from(feeds.shift() ?? [])));
  // 0→A 30→9 31→A 247→9 62→A 93→A 1→B 2→C 3→D 4→E, skipping 248, 255, 249.
  assert.equal(code, "A9A9A-ABCDE");
  assert.deepEqual(asked, [10], "enough good bytes in one draw: no second draw");
  // Every letter comes up equally often over every byte that's used.
  const counts = new Map();
  for (let b = 0; b < 248; b++) {
    const letter = newLinkCode((n) => Uint8Array.from({ length: n }, () => b))[0];
    counts.set(letter, (counts.get(letter) ?? 0) + 1);
  }
  assert.equal(counts.size, 31);
  assert.deepEqual(new Set(counts.values()), new Set([8]));
});

test("a name stands for where its alias chain ends, and a loop stops", () => {
  assert.equal(canonicalOf({ b: "a" }, "b"), "a");
  assert.equal(canonicalOf(new Map([["c", "b"], ["b", "a"]]), "c"), "a");
  assert.equal(canonicalOf({}, "a"), "a");
  assert.equal(typeof canonicalOf({ a: "b", b: "a" }, "a"), "string", "a bad loop still ends");
});

test("presence's aliases are typed names, each pointing at the name it stands for now", () => {
  const rows = [
    { name: "samtmp", display: "Sam tmp", to_name: "samr" },
    { name: "samr", display: "Sam R", to_name: "sam" },
  ];
  assert.deepEqual(aliasesFrame(rows, (s) => ({ sam: "Sam" })[s] ?? s), { "Sam tmp": "Sam", "Sam R": "Sam" });
});

test("a link needs proof, a name that's held, two different names, and no sign-in requirement", () => {
  const ok = { from: "samtmp", to: "sam", toRow: { secret_hash: "x" }, proven: true, requireSignIn: false };
  assert.deepEqual(linkVerdict(ok), { ok: true });
  assert.equal(linkVerdict({ ...ok, proven: false }).ok, false);
  assert.equal(linkVerdict({ ...ok, toRow: null }).ok, false);
  assert.equal(linkVerdict({ ...ok, to: "samtmp" }).ok, false);
  assert.match(linkVerdict({ ...ok, requireSignIn: true }).reason, /sign in with the same account/);
});

test("the link frames are checked", () => {
  const parse = (f) => parseClientFrame(JSON.stringify(f));
  assert.deepEqual(parse({ type: "link_code" }), { type: "link_code" });
  assert.deepEqual(parse({ type: "link", code: "ABCDE-FGHJK" }), { type: "link", code: "ABCDE-FGHJK" });
  assert.deepEqual(parse({ type: "link", name: "Sam tmp", member: DESKTOP }), { type: "link", name: "Sam tmp", member: DESKTOP });
  assert.throws(() => parse({ type: "link", code: 7 }));
  assert.throws(() => parse({ type: "link", name: "Sam tmp" }), /member secret/);
});

// ---- In a room ----

installSocketRuntime();

async function setup({ requireSignIn = false } = {}) {
  const env = { METRICS: fakeD1() };
  env.DIRECTORY = namespace(Directory, env);
  env.ROOMS = namespace(Room, env);
  const room = env.ROOMS.getByName(HOUSE);
  await room.init(await sha256(TOKEN), await sha256(LAPTOP), "public");
  if (requireSignIn) room.sql.exec(`INSERT OR REPLACE INTO meta (key, value) VALUES ('require_sign_in', '1')`);
  const sockets = [];
  room.ctx.getWebSockets = () => sockets;
  // Opens a connection the way a plugin does, credentials in headers. A
  // refused one comes back as { refused: status, reason }.
  const connect = async (name, member, { link } = {}) => {
    const headers = { Upgrade: "websocket", "X-Coffeehouse-Token": TOKEN, "X-Coffeehouse-Name": name, "X-Coffeehouse-Member-Secret": member, ...(link && { "X-Coffeehouse-Link-Token": link }) };
    const res = await room.fetch(new Request(`https://relay.test/rooms/${HOUSE}/ws?rooms=1`, { headers }));
    if (!res.upgraded) return { refused: res.status, reason: await res.text() };
    const ws = sockets.at(-1);
    ws.last = (type) => ws.sent.filter((f) => f.type === type).at(-1);
    return ws;
  };
  const say = (ws, frame) => room.webSocketMessage(ws, JSON.stringify(frame));
  // acceptWebSocket isn't in the stand-in ctx's list: keep what it accepts.
  room.ctx.acceptWebSocket = (ws) => sockets.push(ws);
  const codeFor = async (ws) => {
    await say(ws, { type: "link_code" });
    return ws.last("link_code").code;
  };
  return { room, sockets, connect, say, codeFor };
}

test("the person's other computer joins under their name with a link code, once", opts, async () => {
  const { room, connect, codeFor } = await setup();
  const laptop = await connect("Sam", LAPTOP);
  assert.equal((await connect("Sam", DESKTOP)).refused, 409, "a second computer is refused the name, as before");

  const code = await codeFor(laptop);
  assert.ok(laptop.last("link_code").expiresAt > Date.now());
  const desktop = await connect("Sam", DESKTOP, { link: code });
  assert.equal(desktop.refused, undefined, desktop.reason);
  assert.deepEqual(desktop.last("presence").members, ["Sam"], "one person in the room");
  assert.equal(desktop.last("presence").aliases, undefined, "no aliases, no field: the frame is what it always was");

  // Linked for good: it reconnects without the code, and the code is spent.
  assert.equal((await connect("Sam", DESKTOP)).refused, undefined);
  assert.equal((await connect("Sam", STRANGER, { link: code })).refused, 409, "a used code admits nobody else");
  // A code is for its own name only.
  const other = await connect("Ana", STRANGER);
  assert.equal((await connect("Sam", "x".repeat(43), { link: await codeFor(other) })).refused, 409);
  assert.equal(room.sql.exec(`SELECT name FROM name_devices WHERE secret_hash = ?`, await sha256(DESKTOP)).one().name, nameSkeleton("Sam"));
});

test("a code runs out, and a name keeps only its newest few", opts, async () => {
  const { room, connect, codeFor } = await setup();
  const laptop = await connect("Sam", LAPTOP);
  const code = await codeFor(laptop);
  room.sql.exec(`UPDATE link_codes SET expires_at = ?`, Date.now() - 1);
  assert.equal((await connect("Sam", DESKTOP, { link: code })).refused, 409);
  for (let i = 0; i < 5; i++) await codeFor(laptop);
  assert.equal(room.sql.exec(`SELECT COUNT(*) AS n FROM link_codes`).one().n, 3);
  assert.ok(LINK_CODE_MS >= 10 * 60_000, "long enough to walk to the other computer");
});

test("a second name folds into the one the person keeps, with a code from it", opts, async () => {
  const { room, connect, say, codeFor } = await setup();
  const laptop = await connect("Sam", LAPTOP);
  const desktop = await connect("Sam tmp", DESKTOP);
  assert.deepEqual(laptop.last("presence").members.sort(), ["Sam", "Sam tmp"], "two entries for one person: the bug");

  await say(desktop, { type: "link", code: await codeFor(laptop) });
  assert.deepEqual(desktop.last("linked"), { type: "linked", from: "Sam tmp", to: "Sam" });
  assert.deepEqual(laptop.last("presence").aliases, { "Sam tmp": "Sam" }, "everyone learns what the old name stands for");

  // The desktop now connects as Sam with its own secret.
  const again = await connect("Sam", DESKTOP);
  assert.equal(again.refused, undefined, again.reason);
  // The old name stays reserved: nobody else can take it and get what's sent to it.
  assert.equal((await connect("Sam tmp", STRANGER)).refused, 409);
  // A plugin from before, still holding the old name, keeps connecting.
  assert.equal((await connect("Sam tmp", DESKTOP)).refused, undefined);
});

test("a computer holding both names' secrets folds one into the other without a code", opts, async () => {
  const { room, connect, say } = await setup();
  const laptop = await connect("Sam", LAPTOP);
  await connect("Sam tmp", DESKTOP);

  await say(laptop, { type: "link", name: "Sam tmp", member: STRANGER });
  assert.match(laptop.last("error").error, /couldn't link/, "the wrong secret proves nothing");
  assert.equal(laptop.last("linked"), undefined);

  await say(laptop, { type: "link", name: "Sam tmp", member: DESKTOP });
  assert.deepEqual(laptop.last("linked"), { type: "linked", from: "Sam tmp", to: "Sam" });
  assert.deepEqual(laptop.last("presence").aliases, { "Sam tmp": "Sam" });
  // Asked again, it's already done.
  await say(laptop, { type: "link", name: "Sam tmp", member: DESKTOP });
  assert.equal(laptop.sent.filter((f) => f.type === "linked").length, 2);
  assert.equal(room.sql.exec(`SELECT COUNT(*) AS n FROM aliases`).one().n, 1);
});

test("a third name folds in too, and earlier ones follow it to the name kept", opts, async () => {
  const { connect, say, codeFor } = await setup();
  const laptop = await connect("Sam", LAPTOP);
  const desktop = await connect("Sam R", DESKTOP);
  const old = await connect("Sam tmp", STRANGER);
  // Sam tmp folds into Sam R, then Sam R into Sam.
  await say(old, { type: "link", code: await codeFor(desktop) });
  await say(desktop, { type: "link", code: await codeFor(laptop) });
  assert.deepEqual(laptop.last("presence").aliases, { "Sam tmp": "Sam", "Sam R": "Sam" });
  // A code from a folded name links to the name it stands for now.
  const spare = await connect("Spare", "z".repeat(43));
  const fromOld = await codeFor(old);
  await say(spare, { type: "link", code: fromOld });
  assert.deepEqual(spare.last("linked"), { type: "linked", from: "Spare", to: "Sam" });
  // ...and is spent by it, though it was made under the folded name.
  const late = await connect("Late", "y".repeat(43));
  await say(late, { type: "link", code: fromOld });
  assert.match(late.last("error").error, /couldn't link/, "a used code links nobody else");
  assert.equal(late.last("linked"), undefined);
  assert.equal((await connect("Late", "y".repeat(43))).refused, undefined, "and Late is still only Late");
  assert.equal(laptop.last("presence").aliases.Late, undefined);
});

test("a code presented for a link already made is spent too", opts, async () => {
  const { room, connect, say, codeFor } = await setup();
  const laptop = await connect("Sam", LAPTOP);
  const desktop = await connect("Sam tmp", DESKTOP);
  await say(desktop, { type: "link", code: await codeFor(laptop) });
  // Asked again with a fresh code: answered as linked, and that code is gone.
  const again = await codeFor(laptop);
  await say(desktop, { type: "link", code: again });
  assert.equal(desktop.sent.filter((f) => f.type === "linked").length, 2);
  assert.equal(room.sql.exec(`SELECT COUNT(*) AS n FROM link_codes`).one().n, 0);
  const stranger = await connect("Eve", STRANGER);
  await say(stranger, { type: "link", code: again });
  assert.match(stranger.last("error").error, /couldn't link/);
  assert.equal(laptop.last("presence").aliases.Eve, undefined);
});

test("the folded name's rooms become the kept name's", opts, async () => {
  const { room, connect, say, codeFor } = await setup();
  const laptop = await connect("Sam", LAPTOP);
  const desktop = await connect("Sam tmp", DESKTOP);
  await say(desktop, { type: "room_create", rid: "r".repeat(16), meta: "m", visibility: "public" });
  assert.deepEqual(room.sql.exec(`SELECT display FROM room_members`).toArray().map((r) => r.display), ["Sam tmp"]);
  await say(desktop, { type: "link", code: await codeFor(laptop) });
  assert.deepEqual(room.sql.exec(`SELECT name, display FROM room_members`).toArray().map((r) => [r.name, r.display]), [[nameSkeleton("Sam"), "Sam"]]);
  assert.deepEqual(laptop.last("rooms").rooms[0].members, ["Sam"], "the rooms list is told");
});

test("for the counts, a folded name is the person it stands for: not a member of its own, and its installs are theirs", opts, async () => {
  const { room, connect, say, codeFor } = await setup();
  const laptop = await connect("Sam", LAPTOP);
  const desktop = await connect("Sam tmp", DESKTOP);
  await connect("Ana", STRANGER);
  room.sql.exec(`INSERT INTO member_installs (name, tag, seen_at) VALUES (?, 'L', 5), (?, 'D', 1), (?, 'L', 9)`, nameSkeleton("Sam"), nameSkeleton("Sam tmp"), nameSkeleton("Sam tmp"));
  const members = () => room.roomNow({ rid: null, name: nameSkeleton("Sam"), messages: 0 }).members.sort();
  assert.equal(members().length, 3, "two entries for one person: the bug");

  await say(desktop, { type: "link", code: await codeFor(laptop) });
  assert.deepEqual(members(), [nameSkeleton("Ana"), nameSkeleton("Sam")].sort());
  assert.deepEqual(
    room.sql.exec(`SELECT name, tag, seen_at FROM member_installs ORDER BY tag`).toArray().map((r) => [r.name, r.tag, r.seen_at]),
    [[nameSkeleton("Sam"), "D", 1], [nameSkeleton("Sam"), "L", 9]],
    "an install both names were seen on is one, last seen when either was",
  );
});

test("a room that requires sign-in gives no link codes", opts, async () => {
  const { say } = await setup({ requireSignIn: true });
  // Nobody unsigned gets in there, so this stands in for a signed-in device.
  const signedIn = { attachment: { name: "Sam", secretHash: await sha256(LAPTOP) }, sent: [], deserializeAttachment() { return this.attachment; }, send(w) { this.sent.push(JSON.parse(w)); } };
  await say(signedIn, { type: "link_code" });
  assert.match(signedIn.sent.at(-1).error, /requires GitHub sign-in/);
});

test("the linked computer leaving gives up its link, and the name stays with the person", opts, async () => {
  const { room, connect, codeFor } = await setup();
  const laptop = await connect("Sam", LAPTOP);
  await connect("Sam", DESKTOP, { link: await codeFor(laptop) });
  const res = await room.fetch(new Request(`https://relay.test/rooms/${HOUSE}/leave`, { method: "POST", body: JSON.stringify({ token: TOKEN, name: "Sam", member: DESKTOP }) }));
  assert.deepEqual(await res.json(), { freed: false });
  assert.equal((await connect("Sam", DESKTOP)).refused, 409, "the link is gone");
  assert.equal((await connect("Sam", LAPTOP)).refused, undefined, "the name is still the laptop's");
  // The name given up entirely takes its links with it.
  await connect("Sam", DESKTOP, { link: await codeFor(laptop) });
  await room.fetch(new Request(`https://relay.test/rooms/${HOUSE}/leave`, { method: "POST", body: JSON.stringify({ token: TOKEN, name: "Sam", member: LAPTOP }) }));
  assert.equal(room.sql.exec(`SELECT COUNT(*) AS n FROM name_devices`).one().n, 0);
});
