import assert from "node:assert/strict";
import { test } from "node:test";
import { codeLookup, newCode, openInvite, parseCode, sealInvite } from "../src/codes.mjs";

const FORMAT = /^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){3}$/;
const INVITE = { relayUrl: "https://relay.example.com", room: "a".repeat(24), token: "t".repeat(43), key: "k".repeat(43) };

test("newCode is 16 alphabet characters in four groups", () => {
  for (let i = 0; i < 50; i++) assert.match(newCode(), FORMAT);
  assert.notEqual(newCode(), newCode());
});

test("normalizes sloppy input", () => {
  assert.deepEqual(parseCode(" k7qm 4xpa-9rtw hd3f "), { code: "K7QM-4XPA-9RTW-HD3F", relayUrl: null });
  assert.deepEqual(parseCode("K7QM4XPA9RTWHD3F"), { code: "K7QM-4XPA-9RTW-HD3F", relayUrl: null });
  assert.deepEqual(parseCode("OIL0-4XPA-9RTW-HD3F"), { code: "0110-4XPA-9RTW-HD3F", relayUrl: null });
  assert.equal(parseCode("K7QM-4XPA-9RTW-HD3U"), null);
  assert.equal(parseCode("K7QM-4XPA-9RTW-HD3"), null);
});

test("parses host and link forms", () => {
  assert.deepEqual(parseCode("relay.example.com/K7QM-4XPA-9RTW-HD3F"), { code: "K7QM-4XPA-9RTW-HD3F", relayUrl: "https://relay.example.com" });
  assert.deepEqual(parseCode("http://localhost:8787/k7qm4xpa9rtwhd3f"), { code: "K7QM-4XPA-9RTW-HD3F", relayUrl: "http://localhost:8787" });
  assert.deepEqual(parseCode("https://coffeehouse.trailhq.com/j#K7QM-4XPA-9RTW-HD3F"), { code: "K7QM-4XPA-9RTW-HD3F", relayUrl: null });
});

test("up1 invites are not codes", () => {
  assert.equal(parseCode("up1.eyJ1IjoiaHR0cHM6Ly94In0"), null);
  assert.equal(parseCode(""), null);
});

test("lookup is stable and differs per code", () => {
  assert.equal(codeLookup("K7QM-4XPA-9RTW-HD3F"), codeLookup("K7QM-4XPA-9RTW-HD3F"));
  assert.match(codeLookup("K7QM-4XPA-9RTW-HD3F"), /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(codeLookup("K7QM-4XPA-9RTW-HD3F"), codeLookup("K7QM-4XPA-9RTW-HD3G"));
});

test("seal then open round-trips", async () => {
  const code = newCode();
  assert.deepEqual(await openInvite(code, await sealInvite(code, INVITE)), INVITE);
});

test("opening with another code throws", async () => {
  const sealed = await sealInvite("K7QM-4XPA-9RTW-HD3F", INVITE);
  await assert.rejects(openInvite("K7QM-4XPA-9RTW-HD3G", sealed), { message: "this code doesn't open the invite" });
  await assert.rejects(openInvite("K7QM-4XPA-9RTW-HD3F", "garbage"), { message: "this code doesn't open the invite" });
});
