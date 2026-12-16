// A shared session's pieces that don't need a relay: what the relay is asked,
// how its answers are read, and where the shares are kept.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { closeHouse, shareSupported, uploadSnapshot } from "../src/relay-client.mjs";
import { dropShare, saveShare, shares } from "../src/store.mjs";

const room = { relayUrl: "https://relay.example", room: "a".repeat(24), member: "secret-1", token: "t", key: "k", name: "Anay" };
const answer = (status, body = "") => async () => new Response(body || null, { status });
const OLD = "Coffeehouse relay. POST /rooms, then GET /rooms/:room/ws";

test("the snapshot goes to the coffeehouse's own relay, with the member secret and never the key", async () => {
  const calls = [];
  const fake = async (url, init) => {
    calls.push({ url: String(url), body: JSON.parse(init.body) });
    return new Response(null, { status: 204 });
  };
  assert.equal(await uploadSnapshot(room, "sealed", fake), "ok");
  assert.equal(calls[0].url, `https://relay.example/rooms/${room.room}/snapshot`);
  assert.deepEqual(calls[0].body, { member: "secret-1", data: "sealed" });
});

test("the relay's answers to a snapshot are told apart", async () => {
  assert.equal(await uploadSnapshot(room, "s", answer(404, OLD)), "unsupported");
  assert.equal(await uploadSnapshot(room, "s", answer(413, "the snapshot is too big")), "too big");
  assert.equal(await uploadSnapshot(room, "s", answer(410, "this coffeehouse was closed")), "closed");
  await assert.rejects(uploadSnapshot(room, "s", answer(403, "only the creator")), /only the creator/);
});

test("closing asks the coffeehouse's relay, and an older relay says it can't", async () => {
  const calls = [];
  const fake = async (url, init) => {
    calls.push({ url: String(url), body: JSON.parse(init.body) });
    return new Response(null, { status: 204 });
  };
  assert.equal(await closeHouse(room, fake), "ok");
  assert.deepEqual(calls[0], { url: `https://relay.example/rooms/${room.room}/close`, body: { member: "secret-1" } });
  assert.equal(await closeHouse(room, answer(404, OLD)), "unsupported");
  assert.equal(await closeHouse(room, answer(410, "closed")), "ok", "already closed is closed");
});

test("whether a relay keeps shared sessions is asked before anything is made", async () => {
  assert.equal(await shareSupported("https://relay.example", answer(404, "no snapshot")), true);
  assert.equal(await shareSupported("https://relay.example", answer(404, OLD)), false);
  await assert.rejects(shareSupported("https://relay.example", async () => { throw new Error("down"); }), /couldn't reach/);
});

test("shares are kept in the Coffeehouse folder, one per coffeehouse", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ch-shares-"));
  assert.deepEqual(shares(home), []);
  const one = { room: "r1", relayUrl: "https://relay.example", folder: "/f/1", session: "s1", name: "Anay", topic: "the crash", link: "https://x/s#k~i", createdAt: 1 };
  saveShare(home, one);
  saveShare(home, { ...one, room: "r2", topic: "other" });
  saveShare(home, { ...one, topic: "renamed" });
  assert.deepEqual(shares(home).map((s) => [s.room, s.topic]), [["r1", "renamed"], ["r2", "other"]]);
  dropShare(home, "r1");
  assert.deepEqual(shares(home).map((s) => s.room), ["r2"]);
});
