// buildSnapshot: a Claude Code transcript made fit to share. What the person
// and the agent said and did stays; what the session was given in hiding
// (reminders, memory, CLAUDE.md, hook output, skill bodies) goes, and so does
// anything that looks like a secret.

import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { buildSnapshot, dropEntries } from "../src/snapshot.mjs";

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
  const read = snap().entries.find((e) => e.kind === "tool" && e.input.file_path === "/x/repo/src/parse.js");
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
