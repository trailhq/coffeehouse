import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, test } from "node:test";
import { relayGitHub } from "../src/github.mjs";
import {
  HOSTED_RELAY_ADDRESSES,
  addressesOf,
  canonicalAddress,
  currentAddress,
  relayFetch,
  resetRelayPreferences,
  sameRelay,
} from "../src/relays.mjs";
import { githubSignIn, saveGithubSignIn } from "../src/store.mjs";

const [NEW, OLD] = HOSTED_RELAY_ADDRESSES;
const CUSTOM = "https://relay.example.com";
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const unreachable = () => Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND" } });

beforeEach(() => resetRelayPreferences());

test("our hosted relay is the same relay at its old and new address", () => {
  assert.deepEqual(addressesOf(OLD), [NEW, OLD]);
  assert.deepEqual(addressesOf(`${OLD}/`), [NEW, OLD]);
  assert.equal(canonicalAddress(OLD), NEW);
  assert.ok(sameRelay(OLD, `${NEW}/rooms/abc/ws`));
});

test("a relay someone else runs keeps its one address", () => {
  assert.deepEqual(addressesOf(CUSTOM), [CUSTOM]);
  assert.equal(canonicalAddress(CUSTOM), CUSTOM);
  assert.equal(sameRelay(CUSTOM, OLD), false);
  assert.equal(sameRelay(CUSTOM, `${CUSTOM}/rooms/x`), true);
});

test("before the switch, the new address can't be reached, so the old one is used and then tried first", async () => {
  const asked = [];
  const fetchImpl = async (url) => {
    asked.push(new URL(url).origin);
    if (new URL(url).origin === NEW) throw unreachable();
    return json({ github: null });
  };

  assert.equal(await relayGitHub(OLD, fetchImpl), null);
  assert.deepEqual(asked, [NEW, OLD]);
  assert.equal(currentAddress(NEW), OLD, "an invite made now names the address that answers");

  asked.length = 0;
  await relayGitHub(NEW, fetchImpl);
  assert.deepEqual(asked, [OLD], "the old address is tried first once it answered");
});

test("after the switch, the old address can't be reached, so rooms move to the new one", async () => {
  let switched = false;
  const fetchImpl = async (url) => {
    const origin = new URL(url).origin;
    if (origin === (switched ? OLD : NEW)) throw unreachable();
    return json({ github: null });
  };
  await relayGitHub(OLD, fetchImpl);
  assert.equal(currentAddress(OLD), OLD);

  switched = true;
  await relayGitHub(OLD, fetchImpl);
  assert.equal(currentAddress(OLD), NEW);
});

test("an HTTP error from the relay is its answer: the other address isn't tried", async () => {
  const asked = [];
  const res = await relayFetch(OLD, "/rooms", { method: "POST" }, async (url) => {
    asked.push(new URL(url).origin);
    return new Response("slow down", { status: 429 });
  });
  assert.equal(res.status, 429);
  assert.deepEqual(asked, [NEW]);
});

test("when neither address answers, the error says why", async () => {
  await assert.rejects(
    relayFetch(OLD, "/config", undefined, async () => {
      throw unreachable();
    }),
    /fetch failed/,
  );
});

test("a custom relay is only ever asked at its own address", async () => {
  const asked = [];
  await assert.rejects(
    relayFetch(CUSTOM, "/config", undefined, async (url) => {
      asked.push(new URL(url).origin);
      throw unreachable();
    }),
  );
  assert.deepEqual(asked, [CUSTOM]);
});

test("a GitHub sign-in saved at the old address is found at the new one, and saved under the new one", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-relays-"));
  fs.writeFileSync(path.join(home, "github.json"), JSON.stringify({ [`${OLD} app`]: { token: "gho_old", login: "octo" } }));

  assert.equal(githubSignIn(home, NEW, "app")?.token, "gho_old");
  assert.equal(githubSignIn(home, OLD, "app")?.token, "gho_old");
  assert.equal(githubSignIn(home, CUSTOM, "app"), null, "never handed to another relay");

  saveGithubSignIn(home, OLD, "app", { token: "gho_new", login: "octo" });
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(path.join(home, "github.json"), "utf8"))), [`${NEW} app`]);
  assert.equal(githubSignIn(home, OLD, "app")?.token, "gho_new");
});
