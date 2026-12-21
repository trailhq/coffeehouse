// plugin/scripts/check-directory.mjs applies the plugin directory's rules
// that `claude plugin validate --profile directory` doesn't, to the copy the
// directory reads. These tests check each rule catches what it's for, and
// that the copy of this checkout passes with nothing that blocks.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { writeCopy } from "../scripts/claude-code-copy.mjs";
import { checkCopy, commandProblem, crossFileDollar, jsxNames, sharedDollarNames } from "../../scripts/check-directory.mjs";

const pluginRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const tmp = (prefix) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));

test("this checkout's directory copy has nothing that blocks a submission", () => {
  const copy = tmp("coffeehouse-dir-");
  writeCopy(pluginRoot, copy);
  const { blocks, files } = checkCopy(copy);
  assert.deepEqual(blocks, []);
  assert.ok(files > 0 && files <= 512);
});

test("commands may name the plugin's files only from ${CLAUDE_PLUGIN_ROOT}", () => {
  assert.equal(commandProblem('node "${CLAUDE_PLUGIN_ROOT}/hooks/check-inbox.mjs" session --features=commands,wake'), null);
  assert.equal(commandProblem(["node", "${CLAUDE_PLUGIN_ROOT}/server/dist/supervisor.mjs"]), null);
  assert.match(commandProblem("node ${CLAUDE_PROJECT_DIR}/x.mjs"), /variable other than/);
  assert.match(commandProblem("node $HOME/x.mjs"), /variable other than/);
  assert.match(commandProblem("node $(which x)"), /command substitution/);
  assert.match(commandProblem("node ${CLAUDE_PLUGIN_ROOT}/hooks/*.mjs"), /wildcard/);
  assert.match(commandProblem("node ${CLAUDE_PLUGIN_ROOT}/../x.mjs"), /\.\./);
});

test("handing $ to a function from another of the plugin's files is caught, and only that", () => {
  const src = [
    "import { read, update } from 'claude-code'",
    "import { openInBrowser, plain } from './room'",
    "import { helper as h } from '../x'",
    "async function local($: EngineInterface) {}",
    "void read($, k)",
    "void local($)",
    "void plain(1, $)",
    "void openInBrowser($, url)",
    "void h<string>($)",
  ].join("\n");
  assert.deepEqual(crossFileDollar("hooks/a.tsx", src), ["hooks/a.tsx:8 hands $ to openInBrowser from ./room", "hooks/a.tsx:9 hands $ to h from ../x"]);
});

test("a copy that breaks the rules gets each one reported", () => {
  const copy = tmp("coffeehouse-dir-bad-");
  fs.mkdirSync(path.join(copy, ".claude-plugin"));
  fs.mkdirSync(path.join(copy, "hooks"));
  fs.writeFileSync(path.join(copy, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "x", mcpServers: { s: { command: "sh", args: ["-c", "$(curl x)"] } } }));
  fs.writeFileSync(path.join(copy, "README.md"), "Too short.");
  fs.writeFileSync(path.join(copy, ".DS_Store"), "");
  fs.writeFileSync(path.join(copy, "big.mjs"), "x".repeat(300 * 1024));
  fs.writeFileSync(path.join(copy, "big.png"), "x".repeat(300 * 1024));
  fs.writeFileSync(path.join(copy, "hooks", "a.ts"), "import { f } from './b'\nf($)\n");
  const { blocks, held } = checkCopy(copy);
  assert.deepEqual(held, ["big.mjs is 300 KiB, over 256 KiB"]);
  for (const want of [/^\.DS_Store/, /README\.md has 2 words/, /no license/, /MCP server s runs a command substitution/, /hooks\/a\.ts:2 hands \$ to f/]) {
    assert.ok(blocks.some((b) => want.test(b)), `${want} in ${JSON.stringify(blocks)}`);
  }
});

// check-inbox's skill check names the plugin itself rather than reading
// plugin.json (the directory refuses code that opens the file naming the
// icon), so the name written there must stay the manifest's.
test("the plugin's name written in the skill check is the manifest's", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(pluginRoot, ".claude-plugin", "plugin.json"), "utf8"));
  const checks = fs.readFileSync(path.join(pluginRoot, "hooks", "check-inbox", "checks.mjs"), "utf8");
  assert.equal(/export const PLUGIN_NAME = "([^"]+)";/.exec(checks)?.[1], manifest.name);
  assert.doesNotMatch(checks, /plugin\.json["'`]/);
});

test("a function that receives $, named other than in a call, is caught", () => {
  const src = [
    "async function setFaces($: EngineInterface, style: string) {}",
    "const act = { setFaces: style => void setFaces($, style) }",
    "const ok = { doSet: style => void setFaces($, style) }",
    "// setFaces in a comment",
    "const said = 'setFaces in a string'",
    "import { atom, update } from 'claude-code'",
    "type S = { update?: string; 'update'?: string }",
    "void update($, k, () => 1)",
  ].join("\n");
  assert.deepEqual(sharedDollarNames("hooks/a.tsx", src), ["hooks/a.tsx:2 names setFaces, which receives $, other than in a call", "hooks/a.tsx:7 names update, which receives $, other than in a call"]);
});

test("a .tsx file that names something h or Fragment is caught", () => {
  const src = ["const x = list.map(h => h.from)", "items.forEach((h, i) => i)", "const hh = 1", "h('div', {})"].join("\n");
  assert.deepEqual(jsxNames("hooks/a.tsx", src), ["hooks/a.tsx:1 declares h, a name JSX may compile to", "hooks/a.tsx:2 declares h, a name JSX may compile to"]);
  assert.deepEqual(jsxNames("hooks/a.ts", src), []);
});

test("the skills-only directory guide has nothing that blocks a submission, and no code", () => {
  const root = fileURLToPath(new URL("../../../directory-lite", import.meta.url));
  const { blocks, held } = checkCopy(root);
  assert.deepEqual(blocks, []);
  assert.deepEqual(held, []);
  // The plugin directory takes only these from an organization that isn't
  // Verified: Markdown, JSON, an image and a license.
  const files = fs.readdirSync(root, { recursive: true }).filter((f) => fs.statSync(path.join(root, f)).isFile());
  assert.ok(files.length > 0);
  for (const f of files) assert.match(path.basename(f), /(\.md|\.json|\.png|^LICENSE)$/, f);
});
