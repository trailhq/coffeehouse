// buildSnapshot: a Claude Code transcript made fit to share. What the person
// and the agent said and did stays; what the session was given in hiding
// (reminders, memory, CLAUDE.md, hook output, skill bodies) goes, and so does
// anything that looks like a secret.

import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { buildSnapshot, dropEntries, firstEntries } from "../src/snapshot.mjs";

const jsonl = fs.readFileSync(new URL("./fixtures/transcript.jsonl", import.meta.url), "utf8");
const snap = () => buildSnapshot(jsonl, { repoDir: "/x/repo" });

test("what the person and the agent said stays, in order", () => {
  const s = snap();
  assert.equal(s.version, 1);
  assert.equal(s.title, "Fix the parser crash");
  const said = s.entries.filter((e) => e.kind !== "tool").map((e) => [e.kind, e.text]);
  assert.deepEqual(said, [
    ["user", "Why does the parser crash on empty input?"],
    ["assistant", "Let me look at the parser."],
    ["assistant", "It indexes an empty string. Three ways to fix it."],
  ]);
});

test("a tool call and its result are one step", () => {
  const read = snap().entries.find((e) => e.kind === "tool" && e.input.file_path === "src/parse.js");
  assert.equal(read.tool, "Read");
  assert.equal(read.result, "function parse(s) { return s[0]; }");
  const hosts = snap().entries.find((e) => e.kind === "tool" && e.input.file_path === "/etc/hosts");
  assert.equal(hosts.result, "127.0.0.1 localhost", "a result given as blocks is joined");
});

test("hidden context goes and is counted: reminders, hooks, skills, the summary of earlier turns", () => {
  const s = snap();
  const all = JSON.stringify(s.entries);
  for (const gone of ["secret plans", "user works on Acme", "3 unread", "# TDD", "continued from a previous", "hook ran"]) assert.ok(!all.includes(gone), gone);
  assert.equal(s.removed.context, 6);
});

test("thinking and side chains aren't shared", () => {
  const all = JSON.stringify(snap().entries);
  assert.ok(!all.includes("private reasoning"));
  assert.ok(!all.includes("side chain"));
});

test("anything that looks like a secret is replaced and counted", () => {
  const s = snap();
  const env = s.entries.find((e) => e.kind === "tool" && e.tool === "Bash");
  assert.equal(env.result, "[removed]");
  assert.ok(!JSON.stringify(s).includes("sk-ant-"));
  assert.equal(s.removed.secrets, 1);
});

test("a file read from outside the repo is flagged, not dropped", () => {
  const s = snap();
  assert.deepEqual(
    s.outside.map((o) => o.path),
    ["/etc/hosts"],
  );
  assert.equal(s.entries[s.outside[0].index].input.file_path, "/etc/hosts");
});

test("dropEntries takes out the steps named, and their flags", () => {
  const s = snap();
  const d = dropEntries(s, s.outside.map((o) => o.index));
  assert.equal(d.entries.length, s.entries.length - 1);
  assert.deepEqual(d.outside, []);
  assert.ok(!JSON.stringify(d.entries).includes("/etc/hosts"));
});

test("a broken line is skipped, and an empty transcript is an empty snapshot", () => {
  assert.doesNotThrow(snap);
  assert.deepEqual(buildSnapshot("", { repoDir: "/x/repo" }).entries, []);
});

test("a very long result is cut", () => {
  const big = [
    { type: "assistant", message: { content: [{ type: "tool_use", id: "b", name: "Bash", input: { command: "yes" } }] } },
    { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "b", content: "y\n".repeat(50_000) }] } },
  ].map((o) => JSON.stringify(o)).join("\n");
  const r = buildSnapshot(big, { repoDir: "/x/repo" }).entries[0].result;
  assert.ok(r.length < 25_000);
  assert.match(r, /\[cut\]$/);
});

test("a secret in a tool's input is removed from that value, and the input stays whole", () => {
  const line = JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "q", name: "Bash", input: { command: 'echo API_TOKEN=abcd1234efgh"done', n: 2 } }] } });
  const s = buildSnapshot(line, { repoDir: "/x/repo" });
  assert.deepEqual(s.entries[0].input, { command: 'echo [removed]"done', n: 2 });
  assert.equal(s.removed.secrets, 1);
});

// One tool step whose result is `text`, as a transcript holds it.
const withResult = (text) =>
  [
    { type: "assistant", message: { content: [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "cat x" } }] } },
    { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: text }] } },
  ]
    .map((o) => JSON.stringify(o))
    .join("\n");

test("a private key is removed whole, body and end line too", () => {
  const pem = "before\n-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQ\nAAAAAAAAAAEAAAAzAAAAC3NzaC1lZDI1NTE5\n-----END OPENSSH PRIVATE KEY-----\nafter";
  const s = buildSnapshot(withResult(pem), { repoDir: "/x/repo" });
  assert.equal(s.entries[0].result, "before\n[removed]\nafter");
  assert.equal(s.removed.secrets, 1);
  const cut = buildSnapshot(withResult("-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA1234567890abcdef"), { repoDir: "/x/repo" });
  assert.equal(cut.entries[0].result, "[removed]", "a key cut short is removed to the end");
});

test("common key shapes in files and headers are removed", () => {
  for (const [text, kept] of [
    ['{"api_key": "abcd1234efgh5678ijkl"}', '{"api_key": "[removed]"}'],
    ["Authorization: Bearer abcdefghijklmnop1234567890", "Authorization: Bearer [removed]"],
    ["//registry.npmjs.org/:_authToken=npm_abcdefghijklmnopqrstuvwxyz0123", "//registry.npmjs.org/:_authToken=[removed]"],
    ["db_password=hunter2hunter2", "db_password=[removed]"],
    ["aws_secret_access_key = wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", "aws_secret_access_key = [removed]"],
    ["token hf_abcdefghijklmnopqrstuvwxyz0123", "token [removed]"],
  ]) {
    const s = buildSnapshot(withResult(text), { repoDir: "/x/repo" });
    assert.equal(s.entries[0].result, kept, text);
  }
});

test("ordinary text that mentions keys and tokens is kept", () => {
  const text = "The token count is 42. Set the password in the settings page. key = value";
  assert.equal(buildSnapshot(withResult(text), { repoDir: "/x/repo" }).entries[0].result, text);
});

// A shared page shows the session's work, never the person's coffeehouses:
// their other rooms, teammates' messages, invites.
const lines = (...rows) => rows.map((r) => JSON.stringify(r)).join("\n");
const call = (id, name, input) => ({ type: "assistant", message: { content: [{ type: "tool_use", id, name, input }] } });
const result = (id, text) => ({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: text }] } });

test("Coffeehouse's own steps aren't shared: what the room said, and the person's rooms, stay with them", () => {
  const s = buildSnapshot(
    lines(
      { type: "user", message: { content: "fix the parser" } },
      call("a", "mcp__plugin_coffeehouse_coffeehouse__inbox", { house: "team" }),
      result("a", "#12 TELL from Prats: the launch slips to Friday"),
      call("b", "mcp__coffeehouse__history", {}),
      result("b", "#13 ASK from Shrish: can you look at billing?"),
      call("c", "ToolSearch", { query: "select:mcp__plugin_coffeehouse_coffeehouse__send" }),
      result("c", "loaded"),
      call("d", "Bash", { command: "cat ~/.coffeehouse/houses/team/room.json" }),
      result("d", '{"room":"abc","token":"t"}'),
      call("e", "Read", { file_path: "/x/repo/src/parse.js" }),
      result("e", "function parse() {}"),
    ),
    { repoDir: "/x/repo" },
  );
  assert.deepEqual(
    s.entries.map((e) => e.tool ?? e.kind),
    ["user", "Read"],
  );
  assert.equal(s.removed.coffeehouse, 4);
  assert.doesNotMatch(JSON.stringify(s), /Prats|Shrish|billing|launch|room\.json/);
});

test("an invite or a join code anywhere in the session is removed", () => {
  const s = buildSnapshot(
    lines(
      { type: "user", message: { content: "join with npx @trailhq/coffeehouse join K7QM-4XPA-9RTW-HD3F or https://coffeehouse.trailhq.com/join#up1.eyJ1IjoiaHR0cHM6Ly9yZWxheS5leGFtcGxlIn0abcdefghijkl" } },
      { type: "assistant", message: { content: [{ type: "text", text: "The page: https://coffeehouse.trailhq.com/s#relay.example/ABCD-EFGH-JKMN-PQRS" }] } },
    ),
    { repoDir: "/x/repo" },
  );
  const text = s.entries.map((e) => e.text).join("\n");
  assert.doesNotMatch(text, /K7QM|up1\.|ABCD-EFGH/);
  assert.match(text, /join \[removed\]/);
});

test("a shell command that reads a file outside the repo is flagged like a Read, and drops with it", () => {
  const s = buildSnapshot(
    lines(
      call("a", "Bash", { command: "cat /etc/hosts | head" }),
      result("a", "127.0.0.1 localhost"),
      call("b", "Bash", { command: "cat ~/notes/private.md" }),
      result("b", "my notes"),
      call("c", "Bash", { command: "cat /x/repo/src/parse.js && ls src" }),
      result("c", "ok"),
    ),
    { repoDir: "/x/repo", home: "/home/me" },
  );
  assert.deepEqual(
    s.outside.map((o) => [o.index, o.path]),
    [
      [0, "/etc/hosts"],
      [1, "~/notes/private.md"],
    ],
  );
  assert.deepEqual(dropEntries(s, s.outside.map((o) => o.index)).entries.map((e) => e.input.command), ["cat src/parse.js && ls src"]);
});

test("paths name the repo's files from its top and the home folder as ~, so the page doesn't show who or where", () => {
  const s = buildSnapshot(
    lines(
      call("a", "Read", { file_path: "/home/me/code/repo/src/parse.js" }),
      result("a", "error at /home/me/code/repo/src/parse.js:3 (see /home/me/.npmrc)"),
      { type: "assistant", message: { content: [{ type: "text", text: "Fixed /home/me/code/repo/src/parse.js." }] } },
    ),
    { repoDir: "/home/me/code/repo", home: "/home/me" },
  );
  assert.equal(s.entries[0].input.file_path, "src/parse.js");
  assert.equal(s.entries[0].result, "error at src/parse.js:3 (see ~/.npmrc)");
  assert.equal(s.entries[1].text, "Fixed src/parse.js.");
  assert.doesNotMatch(JSON.stringify(s), /\/home\/me/);
});

test("Coffeehouse's wake prompts aren't shown as if the person typed them", async () => {
  const { WAKE_MARK } = await import("../src/wake.mjs");
  const { SHARE_WAKE_MARK } = await import("../src/share-wake.mjs");
  const s = buildSnapshot(
    lines(
      { type: "user", message: { content: `The coffeehouse plugin sent a message: 1 message ${WAKE_MARK}.` } },
      { type: "user", message: { content: `A visitor asked in ${SHARE_WAKE_MARK}.` } },
      { type: "user", message: { content: "what's next?" } },
    ),
    { repoDir: "/x/repo" },
  );
  assert.deepEqual(s.entries.map((e) => e.text), ["what's next?"]);
  assert.equal(s.removed.context, 2);
});

test("code that names a token is kept; only a literal value is removed", () => {
  for (const [text, kept] of [
    ["const token = getToken()", "const token = getToken()"],
    ["password = user.password", "password = user.password"],
  ]) {
    assert.equal(buildSnapshot(withResult(text), { repoDir: "/x/repo" }).entries[0].result, kept, text);
  }
  assert.doesNotMatch(buildSnapshot(withResult('const token = "abcd1234efgh5678"'), { repoDir: "/x/repo" }).entries[0].result, /abcd1234/);
});

test("the first entries carry what was removed up to them, so the page counts what the preview counted", () => {
  const s = buildSnapshot(
    lines(
      { type: "user", message: { content: "one" } },
      { type: "attachment" },
      { type: "user", message: { content: "two" } },
      { type: "attachment" },
      { type: "attachment" },
    ),
    { repoDir: "/x/repo" },
  );
  assert.equal(s.removed.context, 3);
  const first = firstEntries(s, 1);
  assert.equal(first.removed.context, 1);
  assert.deepEqual(Object.keys(first).sort(), ["entries", "outside", "removed", "title", "version"]);
});
