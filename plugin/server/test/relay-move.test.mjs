// A room whose saved relay no longer answers (its Worker was deleted or
// renamed) is offered a move to the person's default relay, and moved only
// on their yes, through the move_room tool.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { moveKey, moveRoom, moveTarget, relayAt, relayMove, undoMove } from "../src/relay-move.mjs";
import { Store } from "../src/store.mjs";

const OLD = "https://old.example.com";
const NEW = "https://new.example.com";
const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const answer = (status, body) => async () => new Response(body, { status });
const RELAY_HOME = "Coffeehouse relay. POST /rooms, then GET /rooms/:room/ws";

function storeWith(room) {
  const store = new Store(tmp("home-"), tmp("proj-"));
  store.saveRoom({ relayUrl: OLD, room: "a".repeat(24), token: "t".repeat(43), key: "k".repeat(43), name: "Me", member: "m".repeat(43), ...room });
  return store;
}

test("relayAt knows a relay by its own answer, old name or new", async () => {
  assert.equal(await relayAt(NEW, answer(404, RELAY_HOME)), "relay");
  assert.equal(await relayAt(NEW, answer(404, "unpair relay. POST /rooms, then GET /rooms/:room/ws")), "relay");
});

test("relayAt says none only for a 404 that isn't the relay's, as a deleted Worker answers", async () => {
  assert.equal(await relayAt(OLD, answer(404, "error code: 1042")), "none");
  assert.equal(await relayAt(OLD, answer(404, "Not Found")), "none");
});

test("relayAt says unknown for a relay behind a VPN or access proxy, so its credentials stay put", async () => {
  assert.equal(await relayAt(OLD, answer(401, "Unauthorized")), "unknown");
  assert.equal(await relayAt(OLD, answer(403, "Forbidden")), "unknown");
  assert.equal(await relayAt(OLD, answer(407, "Proxy Authentication Required")), "unknown");
  assert.equal(await relayAt(OLD, answer(200, "<html>Sign in to continue</html>")), "unknown");
  const redirect = async () => new Response(null, { status: 302, headers: { location: "https://login.example.com/" } });
  assert.equal(await relayAt(OLD, redirect), "unknown");
});

test("relayAt follows no redirect, so a sign-in page it leads to can't pass for gone", async () => {
  let init;
  await relayAt(OLD, async (_url, i) => {
    init = i;
    return new Response("error code: 1042", { status: 404 });
  });
  assert.equal(init.redirect, "manual");
});

test("relayAt says unknown when nothing answers, so being offline never offers a move", async () => {
  assert.equal(
    await relayAt(OLD, async () => {
      throw new TypeError("fetch failed");
    }),
    "unknown",
  );
  assert.equal(await relayAt(OLD, answer(503, "upstream unavailable")), "unknown");
});

test("relayAt asks only the address's root, so no room credential goes along", async () => {
  let asked;
  await relayAt(OLD, async (url, init) => {
    asked = { url: String(url), init };
    return new Response(RELAY_HOME, { status: 404 });
  });
  assert.equal(asked.url, `${OLD}/`);
  assert.equal(asked.init?.headers, undefined);
});

test("moveTarget is the person's setting or the built-in relay, never the repo's", () => {
  assert.equal(moveTarget({ env: { COFFEEHOUSE_RELAY_URL: NEW }, builtIn: OLD }), NEW);
  assert.equal(moveTarget({ env: { UNPAIR_RELAY_URL: NEW }, builtIn: OLD }), NEW);
  assert.equal(moveTarget({ env: {}, builtIn: OLD }), OLD);
  assert.equal(moveTarget.length, 1, "takes no project folder, so a repo file can't name the destination");
});

test("moveKey names a move by both addresses", () => {
  assert.equal(moveKey({ from: OLD, to: NEW }), `${OLD} ${NEW}`);
  assert.equal(moveKey(null), null);
});

test("relayMove offers the default relay when the saved one is gone and the default answers", async () => {
  const probe = async (url) => (url === OLD ? "none" : "relay");
  assert.deepEqual(await relayMove({ relayUrl: OLD, defaultRelay: NEW, probe }), { from: OLD, to: NEW });
});

test("relayMove offers nothing while the saved relay answers, or can't be told", async () => {
  assert.equal(await relayMove({ relayUrl: OLD, defaultRelay: NEW, probe: async () => "relay" }), null);
  assert.equal(await relayMove({ relayUrl: OLD, defaultRelay: NEW, probe: async (u) => (u === OLD ? "unknown" : "relay") }), null);
});

test("relayMove offers nothing when the default is the same relay, or isn't a relay either", async () => {
  assert.equal(await relayMove({ relayUrl: OLD, defaultRelay: `${OLD}/`, probe: async () => "none" }), null);
  assert.equal(await relayMove({ relayUrl: OLD, defaultRelay: NEW, probe: async () => "none" }), null);
});

test("moveRoom points the room at the new relay and drops what lived on the old one", () => {
  const store = storeWith({ code: "AAAA-BBBB-CCCC-DDDD", registered: ["x:public"], label: "team" });
  const before = moveRoom(store, NEW);
  const room = store.room();
  assert.equal(room.relayUrl, NEW);
  assert.equal(room.movedFrom, OLD);
  assert.equal(room.code, undefined, "the code was stored on the old relay");
  assert.equal(room.registered, undefined, "the repo listing was on the old relay");
  assert.equal(room.token, "t".repeat(43), "same room, same credentials");
  assert.equal(room.label, "team");
  assert.equal(before.relayUrl, OLD);
});

test("undoMove puts the room back as it was", () => {
  const store = storeWith({ code: "AAAA-BBBB-CCCC-DDDD" });
  const before = moveRoom(store, NEW);
  undoMove(store, before);
  assert.deepEqual(store.room(), before);
});

test("pendingMove holds the offer only while the room is still saved at the gone address", async () => {
  const { pendingMove } = await import("../src/relay-move.mjs");
  const gone = { from: OLD, to: NEW };
  assert.deepEqual(pendingMove({ relayGone: gone }, { relayUrl: OLD }), gone);
  assert.equal(pendingMove({ relayGone: gone }, { relayUrl: NEW }), null, "already moved");
  assert.equal(pendingMove({ relayGone: null }, { relayUrl: OLD }), null);
  assert.equal(pendingMove({ relayGone: gone }, null), null);
});
