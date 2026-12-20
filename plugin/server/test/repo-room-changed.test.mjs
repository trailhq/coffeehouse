// #213: a repo that publishes a different coffeehouse than the one a folder
// joined must say so — the folder stayed on the old room with no notice, and
// a message to teammates went to the wrong place.
import { test } from "node:test";
import assert from "node:assert/strict";
import { repoRoomChanged } from "../src/invite.mjs";

test("#213: the repo now publishes a different room — status says which", () => {
  const changed = repoRoomChanged(
    { name: "old-house", room: "r-old", relayUrl: "https://relay-a.example" },
    { room: "r-new", relayUrl: "https://relay-a.example", roomName: "New House" },
  );
  assert.deepEqual(changed, { room: "r-new", name: "New House" });
});

test("#213: the same room, renamed in the invite — nothing to say", () => {
  const changed = repoRoomChanged(
    { name: "old-house", room: "r-old", relayUrl: "https://relay-a.example" },
    { room: "r-old", relayUrl: "https://relay-a.example", roomName: "Renamed" },
  );
  assert.equal(changed, null);
});

test("#213: the same room id on a different relay is a different coffeehouse", () => {
  const changed = repoRoomChanged(
    { name: "house", room: "r-1", relayUrl: "https://relay-a.example" },
    { room: "r-1", relayUrl: "https://relay-b.example", roomName: null },
  );
  assert.deepEqual(changed, { room: "r-1", name: "r-1" });
});

test("#213: nothing to say when the repo publishes nothing or the folder isn't joined", () => {
  assert.equal(repoRoomChanged({ room: "r-1", relayUrl: "https://a" }, null), null);
  assert.equal(repoRoomChanged(null, { room: "r-2", relayUrl: "https://a" }), null);
});

test("#213: a published name is cleaned, and a whitespace-only one falls back to the id", () => {
  const changed = repoRoomChanged(
    { room: "r-1", relayUrl: "https://a" },
    { room: "r-2", relayUrl: "https://a", roomName: "  bug house  " },
  );
  assert.equal(changed.name, "bug house");
  const fallback = repoRoomChanged({ room: "r-1", relayUrl: "https://a" }, { room: "r-2", relayUrl: "https://a", roomName: "   " });
  assert.equal(fallback.name, "r-2");
});
