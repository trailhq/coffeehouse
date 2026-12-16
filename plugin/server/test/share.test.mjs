// share.mjs: a snapshot sealed for the page, the link that opens it, and the
// first message of its coffeehouse.

import assert from "node:assert/strict";
import { test } from "node:test";
import { firstMessage, openSnapshot, sealSnapshot, shareLink } from "../src/share.mjs";

const snap = { version: 1, title: "t", entries: [{ kind: "user", text: "hi ".repeat(500), at: null }], removed: { context: 0, secrets: 0 }, outside: [] };

test("a sealed snapshot opens with its key, and is compressed", async () => {
  const { data, key } = await sealSnapshot(snap);
  assert.match(data, /^[A-Za-z0-9_-]+$/);
  assert.match(key, /^[A-Za-z0-9_-]{43}$/);
  assert.ok(data.length < JSON.stringify(snap).length / 2);
  assert.deepEqual(await openSnapshot(data, key), snap);
});

test("the wrong key doesn't open it", async () => {
  const { data } = await sealSnapshot(snap);
  const other = await sealSnapshot(snap);
  await assert.rejects(openSnapshot(data, other.key));
});

test("the link is the site's /s page, with the key and the invite after #", () => {
  assert.equal(shareLink({ key: "KEY", invite: "up1.abc", env: { COFFEEHOUSE_SITE_URL: "https://x.test/" } }), "https://x.test/s#KEY~up1.abc");
  assert.equal(shareLink({ key: "KEY", invite: "up1.abc", env: {} }), "https://coffeehouse.trailhq.com/s#KEY~up1.abc");
});

test("the coffeehouse's first message says who, what, and that they can be asked", () => {
  assert.equal(
    firstMessage({ name: "Anay", topic: "the parser crash on empty input", summary: "Found it.\nThree fixes." }),
    "Anay invited you to collaborate on the parser crash on empty input.\n\nFound it.\nThree fixes.\n\nYou can talk with Anay and their Claude session here.",
  );
});
