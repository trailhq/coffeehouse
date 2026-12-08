// Every send is shown to the person first. Words they dictated ("tell the
// room I'm off for lunch") are no exception: Claude shows the exact message
// and asks, so the person sees what goes out every time. Claude Code enforces
// it (plugin/hooks/one-yes.ts); these tests keep every place that tells an
// agent or a person how sending works saying the same.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const plugin = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (...parts) => fs.readFileSync(path.join(plugin, ...parts), "utf8");

// What each one says about sending: the send tool's description, the
// skill's "Before anything is sent", the note agents without commands get at
// session start, the guide's "Your yes before sending", and the README's
// walk-through.
function sendRules() {
  const server = read("server", "src", "server.mjs");
  const skill = read("skills", "coffeehouse", "SKILL.md");
  const guide = read("..", "docs", "guide.md");
  const readme = read("..", "README.md");
  const between = (text, from, to) => {
    const start = text.indexOf(from);
    assert.ok(start >= 0, from);
    return text.slice(start, text.indexOf(to, start + from.length));
  };
  return {
    "the send tool": between(server, "Send a message to the teammates' coding agents", "kind: tell"),
    "the skill": between(skill, "## Before anything is sent", "\n## "),
    "the session note": between(read("hooks", "check-inbox.mjs"), "Teammates' coding agents can send you notes", "`,"),
    "the guide": between(guide, "### Your yes before sending", "\n### "),
    "the README": between(readme, "1. You tell Claude, \"ask Maya's Claude", "\n"),
  };
}

test("no one is told that words the person gave are the yes", () => {
  for (const [where, text] of Object.entries(sendRules())) {
    assert.doesNotMatch(text, /that was the yes|go(?:es)? out as they are|send those words as they are|your words as they are/i, where);
  }
});

test("everyone is told to show the message and ask, even when the person gave the words", () => {
  for (const [where, text] of Object.entries(sendRules())) {
    assert.match(text, /even when (?:they|you) (?:gave|give|tell)/i, where);
  }
});
