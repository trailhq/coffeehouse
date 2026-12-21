// Checks a copy of the plugin made for Claude's plugin directory
// (plugin/server/scripts/claude-code-copy.mjs) against the directory's rules
// that `claude plugin validate --profile directory` doesn't apply:
//   node plugin/scripts/check-directory.mjs <copy folder>
//
// The rules are the directory's pre-submission checklist
// (https://claude.com/docs/plugins/pre-submission-checklist.md), plus one its
// portal Validate applies to hooks modules that the checklist doesn't name
// ($ across files, names it can't follow, JSX names).
// Each is one of two results, as the portal reports them:
//   blocks   the portal refuses the submission until it's fixed; exits 1
//   held     it can be submitted, and a person at Anthropic reads what's
//            held first; reported, exit 0
// Run in CI (.github/workflows/ci.yml, "Directory build") on the copy the
// Release workflow would publish, so a change that the directory would
// refuse shows up in its pull request.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const KiB = 1024;
const MAX_FILES = 512;
const HELD_SIZE = 256 * KiB;
const STOP_SIZE = 5 * KiB * KiB;
// Images and fonts are the only files the size limit leaves out.
const EXEMPT = /\.(png|jpe?g|gif|webp|svg|ico|woff2?|ttf|otf)$/i;
const JUNK = new Set([".DS_Store", "Thumbs.db", "desktop.ini", "__MACOSX"]);

function walk(root, rel = "") {
  const out = [];
  for (const entry of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
    const file = path.posix.join(rel, entry.name);
    out.push({ file, entry });
    if (entry.isDirectory()) out.push(...walk(root, file));
  }
  return out;
}

// Hook and MCP server commands may name the plugin's files only from
// ${CLAUDE_PLUGIN_ROOT}: no other variable, no command substitution, no
// wildcard and no "..".
export function commandProblem(command) {
  const text = [command].flat().join(" ");
  const rest = text.replaceAll("${CLAUDE_PLUGIN_ROOT}", "");
  if (/\$\(|`/.test(rest)) return "runs a command substitution";
  if (/\$\{?[A-Za-z_]/.test(rest)) return "names a variable other than ${CLAUDE_PLUGIN_ROOT}";
  if (/[*?]/.test(rest)) return "has a wildcard";
  if (/(^|[\s/"'])\.\.(\/|$)/.test(text)) return 'has a ".." path';
  return null;
}

function commands(root, manifest) {
  const found = [];
  const read = (rel) => {
    try {
      return JSON.parse(fs.readFileSync(path.join(root, rel), "utf8"));
    } catch {
      return null;
    }
  };
  const mcp = typeof manifest.mcpServers === "string" ? read(manifest.mcpServers) : manifest.mcpServers;
  for (const [name, s] of Object.entries(mcp?.mcpServers ?? mcp ?? {})) {
    if (s?.command) found.push({ where: `MCP server ${name}`, command: [s.command, ...(s.args ?? [])] });
  }
  for (const rel of [manifest.hooks, "hooks/hooks.json"].filter((h) => typeof h === "string")) {
    for (const [event, groups] of Object.entries(read(rel)?.hooks ?? {})) {
      for (const g of groups ?? []) for (const h of g.hooks ?? []) if (h.command) found.push({ where: `${rel} ${event} hook`, command: h.command });
    }
  }
  return found;
}

// The portal's Validate reads each use of $ in a hooks module as a plain
// $.noun.method(...) call, and refuses $ handed to a function that another
// file defines (found on a scratch branch for #135). A call to a function
// imported from one of the plugin's own files, with $ among its arguments,
// is that.
export function crossFileDollar(file, src) {
  const imported = new Map();
  for (const m of src.matchAll(/import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*['"](\.{1,2}\/[^'"]+)['"]/g)) {
    for (const part of m[1].split(",")) {
      const [name, alias] = part.trim().replace(/^type\s+/, "").split(/\s+as\s+/);
      if (name) imported.set((alias ?? name).trim(), m[2]);
    }
  }
  const problems = [];
  for (const m of src.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)\s*(?:<[^<>()]*>)?\(\s*\$\s*[,)]/g)) {
    if (!imported.has(m[1])) continue;
    problems.push(`${file}:${src.slice(0, m.index).split("\n").length} hands $ to ${m[1]} from ${imported.get(m[1])}`);
  }
  return problems;
}

// The portal also refuses a hooks file where a function that receives $ is
// (or is imported from "claude-code") named anywhere other than in a plain call, such as an object key or a
// parameter of the same name ("key: x => void key($, x)"), since it can't tell
// the name means that function. Strings and comments don't count.
export function sharedDollarNames(file, src) {
  // Also the names imported from "claude-code" (read, update, atom), which
  // the portal treats the same way.
  const names = [...src.matchAll(/(?:^|\n)\s*(?:export\s+)?(?:async\s+)?function\s+([\w$]+)\s*(?:<[^>]*>)?\(\s*\$\s*[:,)]/g)].map((m) => m[1]);
  for (const m of src.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"]claude-code['"]/g)) {
    names.push(...m[1].split(",").map((p) => p.trim().split(/\s+as\s+/).pop()).filter(Boolean));
  }
  const problems = [];
  src.split("\n").forEach((raw, i) => {
    const line = raw.replace(/\/\/.*$/, "").replace(/>[^<>{}]*</g, "><").replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`/g, '""');
    if (/^\s*import\b/.test(line)) return;
    for (const name of names) {
      for (const m of line.matchAll(new RegExp(`(?<![\\w$.])${name.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")}(?![\\w$])`, "g"))) {
        const after = line.slice(m.index + name.length);
        if (/^\s*(?:<[^<>()]*>)?\(/.test(after) || /function\s+$/.test(line.slice(0, m.index))) continue;
        problems.push(`${file}:${i + 1} names ${name}, which receives $, other than in a call`);
      }
    }
  });
  return problems;
}

// A .tsx file may not give anything of its own a name its JSX may compile
// to (h, Fragment, or one starting jsx_, jsxs_, jsxDEV_ or Fragment_).
export function jsxNames(file, src) {
  if (!file.endsWith(".tsx")) return [];
  const problems = [];
  const declared = /(?:\b(?:const|let|var|function|class)\s+|[(,]\s*)(h|Fragment|(?:jsx|jsxs|jsxDEV|Fragment)_[\w$]*)\s*(?=[=,):]|=>)|\b(h|Fragment)\s*=>/g;
  src.split("\n").forEach((line, i) => {
    if (/^\s*(?:\/\/|import\b)/.test(line)) return;
    for (const m of line.matchAll(declared)) problems.push(`${file}:${i + 1} declares ${m[1] ?? m[2]}, a name JSX may compile to`);
  });
  return problems;
}

export function checkCopy(root) {
  const blocks = [];
  const held = [];
  const all = walk(root);
  const files = all.filter((x) => x.entry.isFile());
  if (files.length > MAX_FILES) blocks.push(`${files.length} files; the directory takes ${MAX_FILES} or fewer`);
  for (const { file, entry } of all) {
    if (JUNK.has(entry.name)) blocks.push(`${file}: remove it`);
    if (entry.isSymbolicLink()) blocks.push(`${file} is a symlink`);
  }
  for (const { file } of files) {
    const size = fs.statSync(path.join(root, file)).size;
    if (size > STOP_SIZE) blocks.push(`${file} is ${(size / KiB / KiB).toFixed(1)} MiB; over 5 MiB stops validation`);
    else if (size > HELD_SIZE && !EXEMPT.test(file)) held.push(`${file} is ${Math.round(size / KiB)} KiB, over 256 KiB`);
  }

  const manifestPath = path.join(root, ".claude-plugin", "plugin.json");
  if (!fs.existsSync(manifestPath)) {
    blocks.push(".claude-plugin/plugin.json is missing");
    return { blocks, held, files: files.length };
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const readme = path.join(root, "README.md");
  const words = fs.existsSync(readme) ? fs.readFileSync(readme, "utf8").split(/\s+/).filter(Boolean).length : 0;
  if (words < 40) blocks.push(`README.md has ${words} words; the directory wants at least 40`);
  if (!manifest.license && !fs.existsSync(path.join(root, "LICENSE"))) blocks.push("no license: set license in plugin.json or add LICENSE");

  for (const { where, command } of commands(root, manifest)) {
    const problem = commandProblem(command);
    if (problem) blocks.push(`${where} ${problem}: ${[command].flat().join(" ")}`);
  }

  for (const { file } of files.filter((x) => /^hooks\/[^/]+\.(ts|tsx)$/.test(x.file))) {
    const src = fs.readFileSync(path.join(root, file), "utf8");
    blocks.push(...crossFileDollar(file, src), ...sharedDollarNames(file, src), ...jsxNames(file, src));
  }
  return { blocks, held, files: files.length };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = process.argv[2];
  if (!root) {
    console.error("usage: node check-directory.mjs <copy folder>");
    process.exit(2);
  }
  const { blocks, held, files } = checkCopy(path.resolve(root));
  const ci = !!process.env.GITHUB_ACTIONS;
  for (const h of held) console.log(ci ? `::warning::Held for a reviewer: ${h}` : `held: ${h}`);
  for (const b of blocks) console.log(ci ? `::error::Blocks the submission: ${b}` : `blocks: ${b}`);
  console.log(`${files} files; ${blocks.length} would block the submission, ${held.length} would be held for a reviewer.`);
  process.exit(blocks.length ? 1 : 0);
}
