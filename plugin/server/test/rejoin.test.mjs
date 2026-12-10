import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { leftMembership, rememberLeft } from "../src/store.mjs";

const tmpHome = () => fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-rejoin-"));
const room = { relayUrl: "https://relay.example", room: "abc123", token: "t", key: "k", name: "Aarsh", member: "secret-1" };

test("leaving keeps the member secret, handed back only to a rejoin of the same room, relay and name", () => {
  const home = tmpHome();
  assert.equal(leftMembership(home, room.relayUrl, room.room, "Aarsh"), null);
  rememberLeft(home, room);
  assert.deepEqual(leftMembership(home, "https://relay.example/rooms/x", "abc123", "Aarsh"), { name: "Aarsh", member: "secret-1" });
  assert.equal(leftMembership(home, room.relayUrl, "abc123", "Someone"), null, "another name gets a new secret");
  assert.equal(leftMembership(home, room.relayUrl, "zzz", "Aarsh"), null, "another room");
  assert.equal(leftMembership(home, "https://evil.example", "abc123", "Aarsh"), null, "never another relay");
  assert.equal(fs.statSync(path.join(home, "left.json")).mode & 0o777, 0o600, "private, like room keys");
});

test("the latest membership per room wins, and the file never keeps the room key or token", () => {
  const home = tmpHome();
  rememberLeft(home, room);
  rememberLeft(home, { ...room, name: "Aarsh D", member: "secret-2" });
  assert.equal(leftMembership(home, room.relayUrl, room.room, "Aarsh"), null, "replaced by the later leave");
  assert.equal(leftMembership(home, room.relayUrl, room.room, "Aarsh D").member, "secret-2");
  const raw = fs.readFileSync(path.join(home, "left.json"), "utf8");
  assert.doesNotMatch(raw, /"token"|"key"/);
});

test("a damaged left.json is ignored rather than breaking join", () => {
  const home = tmpHome();
  fs.writeFileSync(path.join(home, "left.json"), "{not json");
  assert.equal(leftMembership(home, room.relayUrl, room.room, "Aarsh"), null);
  rememberLeft(home, room);
  assert.equal(leftMembership(home, room.relayUrl, room.room, "Aarsh").member, "secret-1");
});
