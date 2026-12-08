// What Anthropic's plugin directory checks in the hooks before it lists the
// plugin. Its validator runs only in the directory's portal, on a pushed
// branch, so these tests keep its rules from slipping back in meanwhile.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const hooks = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "hooks");
const source = (file) => fs.readFileSync(path.join(hooks, file), "utf8");
const files = fs.readdirSync(hooks).filter((f) => /\.(ts|tsx|mjs)$/.test(f));

// A permission check may refuse (deny), ask, or pass the check on to the
// person's own settings, never answer allow: the person's rules decide.
test("no hook answers a permission check with allow", () => {
  for (const file of files) assert.doesNotMatch(source(file), /decision:\s*['"]allow['"]/, file);
});

// The directory wants a permission hook written in the file that registers
// it, as on(event, hook), with its answer a fixed 'deny' in the return.
test("the chat-yes check on sends is registered in register.ts, and only refuses", () => {
  const register = source("register.ts");
  const check = /on\('tool\.check', async \(\$, e, next\) => \{([\s\S]*?)\n {2}\}\)/.exec(register);
  assert.ok(check, "register.ts registers the send check itself");
  assert.match(check[1], /SEND_TOOL\.test\(e\.tool\)/);
  assert.match(check[1], /return \{ decision: 'deny', reason: NO_CHAT_YES \}/);
  assert.doesNotMatch(source("one-yes.ts"), /tool\.check/, "one-yes.ts registers no permission hook of its own");
});

// The guide says how sending works now: the chat yes is required and
// enforced; Claude Code's prompt asks too, unless the person chose "always
// allow" for the send tool, which never skips the chat yes.
test("the guide describes the chat yes and what always allow does", () => {
  const guide = fs.readFileSync(path.join(hooks, "..", "..", "docs", "guide.md"), "utf8");
  const start = guide.indexOf("### Your yes before sending");
  assert.ok(start >= 0, "the section has its new name");
  const section = guide.slice(start, guide.indexOf("\n### ", start + 1));
  assert.match(section, /always allow/i);
  assert.match(section, /refused/);
  assert.doesNotMatch(section, /No second prompt/);
});
