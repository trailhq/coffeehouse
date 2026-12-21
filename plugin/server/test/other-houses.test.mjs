// Your other coffeehouses on this computer: one session reaches every
// coffeehouse its person is in, whatever folder it runs in, each on its own
// relay. What the hooks and the server read of them, and the one claim that
// decides which server listens to each.

import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { newKey } from "../src/crypto.mjs";
import { RelayConnection } from "../src/relay-client.mjs";
import { LISTENER_STALE_MS, Store, findHouse, houseKey, otherHouses, yourHouses } from "../src/store.mjs";

const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));

// A folder that exists, in a room on `relayUrl` with id `id`.
function joined(home, folder, { relayUrl = "https://relay.example", id = "r1", name = "Me", label } = {}) {
  fs.mkdirSync(folder, { recursive: true });
  const store = new Store(home, folder);
  store.saveRoom({ relayUrl, room: id, token: "t", key: newKey(), name, member: "m", ...(label && { label }) });
  return store;
}

test("your coffeehouses are one per room on its relay, named by their folder, the shortest path kept", () => {
  const home = tmp("coffeehouse-houses-home-");
  const top = tmp("coffeehouse-houses-");
  joined(home, path.join(top, "assign"), { relayUrl: "https://other-relay.example", id: "a1" });
  joined(home, path.join(top, "coffeehouse"), { id: "c1" });
  // A second clone of coffeehouse's repo, deeper: the same coffeehouse.
  joined(home, path.join(top, "clones", "coffeehouse-two"), { id: "c1" });
  // The same room id on another relay is another coffeehouse.
  joined(home, path.join(top, "lab"), { relayUrl: "https://third.example", id: "c1" });
  const houses = yourHouses(home);
  assert.deepEqual(
    houses.map((h) => h.name),
    ["assign", "coffeehouse", "lab"],
  );
  assert.equal(houses.find((h) => h.name === "coffeehouse").folder, fs.realpathSync(path.join(top, "coffeehouse")));
  assert.equal(houses.find((h) => h.name === "assign").key, "https://other-relay.example#a1");
  // Each comes with its own folder's store: its room file, its relay.
  assert.equal(houses.find((h) => h.name === "assign").store.room().relayUrl, "https://other-relay.example");
});

test("a spare folder, a folder that is gone and a room file without a name are no coffeehouse", () => {
  const home = tmp("coffeehouse-houses-home-");
  const top = tmp("coffeehouse-houses-");
  joined(home, path.join(top, ".claude", "spares", "x"), { id: "s1" });
  const gone = path.join(top, "gone");
  joined(home, gone, { id: "g1" });
  fs.rmSync(gone, { recursive: true });
  joined(home, path.join(top, "nameless"), { id: "n1", name: "" });
  assert.deepEqual(yourHouses(home), []);
  assert.deepEqual(yourHouses(path.join(top, "no-home")), []);
});

test("two coffeehouses whose folders share a name are told apart by the folder above", () => {
  const home = tmp("coffeehouse-houses-home-");
  const top = tmp("coffeehouse-houses-");
  joined(home, path.join(top, "work", "api"), { id: "w1" });
  joined(home, path.join(top, "side", "api"), { id: "s1" });
  const houses = yourHouses(home);
  assert.deepEqual(
    houses.map((h) => h.name),
    ["side/api", "work/api"],
  );
  // "api" alone could be either: the answer says so instead of guessing.
  assert.match(findHouse(houses, "api").why, /more than one of your coffeehouses is called "api"/);
  assert.equal(findHouse(houses, "work/api").house.key, "https://relay.example#w1");
});

test("a coffeehouse is found by its name, its folder's name or its label, any case", () => {
  const home = tmp("coffeehouse-houses-home-");
  const top = tmp("coffeehouse-houses-");
  joined(home, path.join(top, "assign"), { id: "a1", label: "Trail frontend" });
  joined(home, path.join(top, "coffeehouse"), { id: "c1" });
  const houses = yourHouses(home);
  assert.equal(findHouse(houses, "Assign").house.name, "assign");
  assert.equal(findHouse(houses, " #assign ").house.name, "assign");
  assert.equal(findHouse(houses, "trail frontend").house.name, "assign");
  const none = findHouse(houses, "pricing");
  assert.equal(none.house, undefined);
  assert.match(none.why, /you aren't in a coffeehouse called "pricing" on this computer; yours are "assign", "coffeehouse"/);
  assert.match(findHouse(houses, "").why, /no coffeehouse named/);
});

test("your other coffeehouses leave out the one this folder is in, from any of its clones", () => {
  const home = tmp("coffeehouse-houses-home-");
  const top = tmp("coffeehouse-houses-");
  joined(home, path.join(top, "assign"), { relayUrl: "https://other-relay.example", id: "a1" });
  joined(home, path.join(top, "coffeehouse"), { id: "c1" });
  const clone = joined(home, path.join(top, "clones", "coffeehouse-two"), { id: "c1" });
  assert.deepEqual(
    otherHouses(home, clone).map((h) => h.name),
    ["assign"],
  );
  // A folder in no coffeehouse has them all.
  const nowhere = new Store(home, path.join(top, "elsewhere"));
  assert.deepEqual(
    otherHouses(home, nowhere).map((h) => h.name),
    ["assign", "coffeehouse"],
  );
  assert.equal(otherHouses(home, null).length, 2);
});

test('"otherHouses": false in settings.json turns them off', () => {
  const home = tmp("coffeehouse-houses-home-");
  const top = tmp("coffeehouse-houses-");
  joined(home, path.join(top, "assign"), { id: "a1" });
  fs.writeFileSync(path.join(home, "settings.json"), JSON.stringify({ otherHouses: false }));
  assert.deepEqual(otherHouses(home, null), []);
  // Unreadable settings don't take them away.
  fs.writeFileSync(path.join(home, "settings.json"), "{");
  assert.equal(otherHouses(home, null).length, 1);
});

test("houseKey is a coffeehouse's relay origin and room id, or null", () => {
  assert.equal(houseKey({ relayUrl: "https://relay.example/some/path", room: "r1" }), "https://relay.example#r1");
  assert.equal(houseKey({ relayUrl: "not a url", room: "r1" }), null);
  assert.equal(houseKey({ relayUrl: "https://relay.example" }), null);
  assert.equal(houseKey(null), null);
});

test("what is new for me across a coffeehouse's rooms: how much is for me, and a question first", () => {
  const home = tmp("coffeehouse-houses-home-");
  const house = joined(home, path.join(tmp("coffeehouse-houses-"), "assign"));
  assert.deepEqual(house.news(), { unread: 0, forMe: 0, ask: null });
  // Several people online: a message to everyone isn't for me.
  house.updateState({ members: ["Me", "Alex", "Rushabh", "Priya"], presenceKnown: true });
  house.appendMessage({ seq: 1, from: "Alex", ts: 1, id: "1", kind: "tell", body: "for everyone", reply_to: null, to: null });
  house.appendMessage({ seq: 2, from: "Rushabh", ts: 2, id: "2", kind: "tell", body: "for you", reply_to: null, to: ["Me"] });
  assert.deepEqual(house.news(), { unread: 2, forMe: 1, ask: null });
  // A room inside it that I follow counts too, and names where a question is.
  const rid = "0123456789abcdef";
  house.saveRooms([{ id: rid, name: "pricing", visibility: "public", joined: true, members: ["Me", "Rushabh"], lastSeq: 1, lastTs: 3, createdBy: "Rushabh" }]);
  house.inner(rid).appendMessage({ seq: 1, from: "Rushabh", ts: Date.now(), id: "3", kind: "ask", body: "Is the export job done?", reply_to: null, to: ["Me"] });
  const news = house.news();
  assert.equal(news.unread, 3);
  assert.equal(news.forMe, 2);
  assert.deepEqual(news.ask, { seq: 1, from: "Rushabh", body: "Is the export job done?", room: "pricing" });
  // Read there: nothing for me any more.
  house.inner(rid).markRead(1);
  house.markRead(2);
  assert.deepEqual(house.news(), { unread: 0, forMe: 0, ask: null });
});

test("a session in another folder doesn't take the coffeehouse's presence from a live session in its own folder", async () => {
  const home = tmp("coffeehouse-houses-home-");
  const house = joined(home, path.join(tmp("coffeehouse-houses-"), "assign"));
  const room = house.room();
  const own = new RelayConnection({ store: house, room });
  const guest = new RelayConnection({ store: house, room, guest: true });
  await own.handle(JSON.stringify({ type: "presence", members: ["Me", "Rushabh"] }));
  // The guest's own view of the room doesn't replace the live session's, so
  // its exit can't record the room as empty (only an owner does that).
  await guest.handle(JSON.stringify({ type: "presence", members: ["Me"] }));
  assert.deepEqual(house.state().members, ["Me", "Rushabh"]);
  assert.equal(own.ownsState(), true);
  assert.equal(guest.ownsState(), false);
  // With nobody in the folder (its owner's process gone), the guest keeps it.
  const dead = spawn(process.execPath, ["-e", ""], { stdio: "ignore" });
  await new Promise((r) => dead.on("exit", r));
  house.updateState({ ownerPid: dead.pid });
  await guest.handle(JSON.stringify({ type: "presence", members: ["Me", "Karthik"] }));
  assert.deepEqual(house.state().members, ["Me", "Karthik"]);
  assert.equal(guest.ownsState(), true);
  // A session in the folder takes it back at once.
  await own.handle(JSON.stringify({ type: "presence", members: ["Me", "Rushabh"] }));
  assert.equal(own.ownsState(), true);
  assert.deepEqual(house.state().members, ["Me", "Rushabh"]);
});

test("one server on the computer listens to a coffeehouse: the claim is held, refreshed, and freed when its process goes", async () => {
  const home = tmp("coffeehouse-houses-home-");
  const house = joined(home, path.join(tmp("coffeehouse-houses-"), "assign"));
  const now = Date.now();
  assert.equal(house.claimListener(1111111, now), true);
  // Another live process (this one) can't take a fresh claim...
  const sleeper = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "ignore" });
  try {
    house.writeJson("listener.json", { pid: sleeper.pid, at: now });
    assert.equal(house.claimListener(process.pid, now + 1000), false);
    // ...but a stale one is free.
    assert.equal(house.claimListener(process.pid, now + LISTENER_STALE_MS + 1), true);
    assert.equal(house.readJson("listener.json", null).pid, process.pid);
    // Its holder refreshes it.
    assert.equal(house.claimListener(process.pid, now + LISTENER_STALE_MS + 2000), true);
    assert.equal(house.readJson("listener.json", null).at, now + LISTENER_STALE_MS + 2000);
    // Freed only by the process holding it.
    house.releaseListener(sleeper.pid);
    assert.ok(fs.existsSync(house.file("listener.json")));
    house.releaseListener(process.pid);
    assert.ok(!fs.existsSync(house.file("listener.json")));
  } finally {
    sleeper.kill();
  }
  // A claim whose process is gone is free at once.
  const dead = spawn(process.execPath, ["-e", ""], { stdio: "ignore" });
  await new Promise((r) => dead.on("exit", r));
  house.writeJson("listener.json", { pid: dead.pid, at: Date.now() });
  assert.equal(house.claimListener(process.pid), true);
  // An inner room's store claims for its coffeehouse.
  const rid = "0123456789abcdef";
  assert.equal(house.inner(rid).claimListener(process.pid), true);
  assert.ok(fs.existsSync(path.join(house.dir, "listener.json")));
});

test("a listening connection is uncounted until it is used, then reconnects counted", () => {
  const home = tmp("coffeehouse-houses-home-");
  const house = joined(home, path.join(tmp("coffeehouse-houses-"), "assign"));
  const conn = new RelayConnection({ store: house, room: house.room(), noCount: true });
  conn.credentialsIn = "headers";
  assert.equal(new URL(conn.url()).searchParams.get("count"), "0");
  let closed = 0;
  conn.ws = { readyState: 1, close: () => closed++ };
  conn.countFromNow();
  assert.equal(closed, 1);
  assert.equal(new URL(conn.url()).searchParams.get("count"), null);
  // Once counted, again changes nothing.
  conn.countFromNow();
  assert.equal(closed, 1);
});

// The hook script, as the room pane runs it.
const HOOK = path.join(path.dirname(new URL(import.meta.url).pathname), "..", "..", "hooks", "check-inbox.mjs");
function hook(store, args) {
  const env = { PATH: process.env.PATH, COFFEEHOUSE_HOME: store.home, COFFEEHOUSE_PROJECT_DIR: store.projectDir };
  return JSON.parse(execFileSync(process.execPath, [HOOK, ...args], { env, input: "{}" }).toString() || "{}");
}

test("the pane's switcher lists every other coffeehouse, quiet ones too, and can show one whole without marking it read or moving a room", () => {
  const home = tmp("coffeehouse-houses-home-");
  const top = tmp("coffeehouse-houses-");
  const here = joined(home, path.join(top, "coffeehouse"), { id: "c1" });
  const assign = joined(home, path.join(top, "assign"), { relayUrl: "https://other-relay.example", id: "a1" });
  joined(home, path.join(top, "site"), { relayUrl: "https://third.example", id: "s1" });
  assign.updateState({ members: ["Me", "Rushabh", "Alex"], presenceKnown: true });
  assign.appendMessage({ seq: 1, from: "Alex", ts: Date.now() - 60_000, id: "1", kind: "tell", body: "Moved the nightly sync to 02:00", reply_to: null, to: null });
  assign.appendMessage({ seq: 2, from: "Rushabh", ts: Date.now(), id: "2", kind: "ask", body: "Is the export job still on the old queue?", reply_to: null, to: ["Me"] });
  // A room of assign's that you're in, and one you aren't.
  const BILLING = "0123456789abcdef";
  assign.saveRooms([
    { id: BILLING, name: "billing", visibility: "public", joined: true, members: ["Me", "Alex"], lastSeq: 1, lastTs: Date.now(), createdBy: "Alex" },
    { id: "fedcba9876543210", name: "exports", visibility: "public", joined: false, members: ["Rushabh"], lastSeq: 0, lastTs: 0, createdBy: "Rushabh" },
  ]);
  assign.inner(BILLING).appendMessage({ seq: 1, from: "Alex", ts: Date.now(), id: "b1", kind: "tell", body: "Invoices go out Friday", reply_to: null, to: null });

  const status = hook(here, ["status", "--pane"]);
  // Every other coffeehouse, by name, the quiet one too; this one isn't listed.
  // assign's count is what its For you lists across its rooms: the question
  // to you in main, and Alex's two messages to everyone (one in main, one in
  // billing), which For you lists for a day.
  assert.deepEqual(
    status.houses.map((h) => [h.house, h.forMe]),
    [
      ["assign", 3],
      ["site", 0],
    ],
  );
  // The question's first words only, as the line above the prompt shows it.
  assert.equal(status.houses[0].ask.from, "Rushabh");
  assert.equal(status.houses[0].ask.room, "main");
  assert.match(status.houses[0].ask.quote, /^Is the export job still on the old/);
  assert.equal(status.houses[1].ask, null);
  assert.equal(status.houses[0].home, undefined);
  assert.equal(status.lookingAt, undefined);
  // otherHouses is as it was: only where something is for you.
  assert.deepEqual(
    status.otherHouses.map((h) => h.house),
    ["assign"],
  );

  // The pane showing assign: its status as this folder's would be, its
  // main room by default, and this folder's coffeehouse among the others.
  const there = hook(here, ["status", "--pane", "--house=assign"]);
  assert.equal(there.lookingAt, "assign");
  assert.equal(there.room, "main");
  assert.equal(there.name, "Me");
  assert.equal(there.needsYouCount, 1);
  assert.equal(there.needsYou[0].from, "Rushabh");
  // What the switcher counted for assign is what its For you lists: the
  // question to you, and the two messages to everyone.
  // Sorted here: two of them can be written in the same millisecond.
  assert.deepEqual(
    there.moves.yours.map((x) => [x.from, x.room, x.toRoom === true].join(" ")).sort(),
    ["Alex billing true", "Alex main true", "Rushabh main false"],
  );
  assert.deepEqual(
    there.rooms.map((r) => [r.name, r.joined]),
    [
      ["billing", true],
      ["exports", false],
    ],
  );
  assert.deepEqual(
    there.houses.map((h) => [h.house, h.forMe, h.home === true]),
    [
      ["coffeehouse", 0, true],
      ["site", 0, false],
    ],
  );
  assert.deepEqual(
    hook(here, ["history", "--house=assign"]).messages.map((m) => [m.seq, m.from, m.kind]),
    [
      [2, "Rushabh", "ask"],
      [1, "Alex", "tell"],
    ],
  );
  // One of its rooms you're in, by name; one you aren't in shows main.
  assert.equal(hook(here, ["status", "--pane", "--house=assign", "--room=billing"]).room, "billing");
  assert.deepEqual(
    hook(here, ["history", "--house=assign", "--room=billing"]).messages.map((m) => m.body),
    ["Invoices go out Friday"],
  );
  assert.equal(hook(here, ["status", "--pane", "--house=assign", "--room=exports"]).room, "main");
  // Showing it marks nothing read, and moves no folder's room.
  assert.equal(assign.news().forMe, 2);
  assert.equal(assign.currentRoom(), null);
  // Only reading takes the flag: a switch still means this folder's rooms.
  assert.deepEqual(hook(here, ["switch", "billing", "--house=assign"]), { ok: false });
  assert.equal(assign.currentRoom(), null);

  // A name that isn't one of your other coffeehouses shows nothing, and says why.
  assert.match(hook(here, ["status", "--pane", "--house=nowhere"]).why, /aren't in a coffeehouse called "nowhere"/);
  assert.match(hook(here, ["status", "--pane", "--house=coffeehouse"]).why, /aren't in a coffeehouse called "coffeehouse"/);
});

test("a share and a visit are told apart from a team's coffeehouse, and stay reachable with the others turned off", () => {
  const home = tmp("coffeehouse-houses-home-");
  const top = tmp("coffeehouse-houses-");
  joined(home, path.join(top, "assign"), { id: "a1" });
  joined(home, path.join(home, "shares", "my-topic"), { id: "s1" });
  joined(home, path.join(home, "visits", "their-topic"), { id: "v1" });
  const kinds = (houses) => houses.map((h) => [h.name, h.kind]);
  assert.deepEqual(kinds(yourHouses(home)), [["assign", null], ["my-topic", "share"], ["their-topic", "visit"]]);
  fs.writeFileSync(path.join(home, "settings.json"), JSON.stringify({ otherHouses: false }));
  assert.deepEqual(kinds(otherHouses(home)), [["my-topic", "share"], ["their-topic", "visit"]]);
});
