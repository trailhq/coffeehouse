// The move from Coffeehouse to Trail (src/move-to-trail.mjs), against a
// stand-in `claude` and `npx`: programs on a PATH of their own that keep
// plugins and settings in files the way Claude Code does (user, project and
// local settings, the nearer one winning). What the real ones do was tried by
// hand; see the pull request.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { MOVE_FILE, checkMove, claimAsk, moveAnswer, moveToTrail, releaseAsk, startOf } from "../src/move-to-trail.mjs";

const pluginRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const OURS = "coffeehouse@coffeehouse";
const TRAIL = "trail@trail-code";
const readJson = (file) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {});
const writeJson = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value));
};

// `claude plugin list|enable|disable|install`, as far as the move uses it.
const CLAUDE = `#!${process.execPath}
const fs = require("node:fs"), path = require("node:path");
const cfg = process.env.CLAUDE_CONFIG_DIR, at = process.cwd();
const read = (f) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return {}; } };
const files = { user: path.join(cfg, "settings.json"), project: path.join(at, ".claude/settings.json"), local: path.join(at, ".claude/settings.local.json") };
const on = (id) => ["local", "project", "user"].map((s) => read(files[s]).enabledPlugins?.[id]).find((v) => v !== undefined) === true;
const say = (scope, id, value) => {
  const all = read(files[scope]);
  if (all.enabledPlugins?.[id] === value) { console.error("✘ Failed: already so at " + scope + " scope"); process.exit(1); }
  fs.mkdirSync(path.dirname(files[scope]), { recursive: true });
  fs.writeFileSync(files[scope], JSON.stringify({ ...all, enabledPlugins: { ...all.enabledPlugins, [id]: value } }));
};
const [, verb, id, , scope = "user"] = process.argv.slice(2);
fs.appendFileSync(path.join(cfg, "ran"), ["claude", ...process.argv.slice(2)].join(" ") + "\\n");
const had = path.join(cfg, "installed.json");
if (verb === "list") console.log(JSON.stringify(read(had).plugins.map((p) => ({ ...p, enabled: on(p.id) }))));
else if (process.env.STUCK && verb === "disable") { console.error("✘ Failed to disable: your organization requires it"); process.exit(1); }
else if (verb === "disable" || verb === "enable") say(scope, id, verb === "enable");
else if (verb === "install") { fs.writeFileSync(had, JSON.stringify({ plugins: [...read(had).plugins, { id, scope }] })); say(scope, id, true); }
`;
// `npx --yes @trailhq/trail-code@latest use latest`. TRAIL_SAYS: how it goes.
const NPX = `#!${process.execPath}
const fs = require("node:fs"), path = require("node:path");
const cfg = process.env.CLAUDE_CONFIG_DIR;
fs.appendFileSync(path.join(cfg, "ran"), ["npx", ...process.argv.slice(2)].join(" ") + "\\n");
if (process.env.TRAIL_SAYS === "fails") { console.log("npm notice"); console.error("✗ npm can't write to its global folder"); process.exit(1); }
if (process.env.TRAIL_SAYS === "taken-out") process.exit(0);
require("node:child_process").execFileSync("claude", ["plugin", "install", "${TRAIL}", "-s", "user"]);
`;

function computer({ plugins = [{ id: OURS, scope: "user", installPath: pluginRoot }], user = { [OURS]: true }, env = {}, programs = { claude: CLAUDE, npx: NPX } } = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-move-")));
  const at = (...p) => path.join(dir, ...p);
  for (const d of ["bin", "cfg", "home", "project", "user"]) fs.mkdirSync(at(d));
  for (const [name, code] of Object.entries(programs)) fs.writeFileSync(at("bin", name), code, { mode: 0o755 });
  writeJson(at("cfg/installed.json"), { plugins });
  writeJson(at("cfg/settings.json"), { enabledPlugins: user });
  const ctx = { home: at("home"), projectDir: at("project"), userHome: at("user"), pluginRoot, nodeVersion: "22.12.0", env: { PATH: at("bin"), CLAUDE_CONFIG_DIR: at("cfg"), ...env } };
  return {
    at,
    ctx,
    ran: () => (fs.existsSync(at("cfg/ran")) ? fs.readFileSync(at("cfg/ran"), "utf8").trim().split("\n") : []).filter((l) => !l.includes(" list ")),
    user: () => readJson(at("cfg/settings.json")).enabledPlugins,
    local: (project = "project") => readJson(at(project, ".claude/settings.local.json")).enabledPlugins,
  };
}
const skip = process.platform === "win32" ? "the stand-ins are scripts Windows can't start" : false;

test("the person is asked once on a computer, and checking changes nothing", { skip }, () => {
  const c = computer();
  assert.deepEqual(checkMove(c.ctx), { ask: true });
  assert.deepEqual(checkMove(c.ctx), {}, "a second session doesn't ask");
  assert.deepEqual(c.ran(), [], "nothing is installed or turned off by asking");
  assert.deepEqual(fs.readdirSync(c.at("home")), [MOVE_FILE]);
});

test("a question that couldn't be shown is given back, and one that was answered isn't", () => {
  const { ctx } = computer();
  assert.equal(claimAsk(ctx.home), true);
  assert.equal(claimAsk(ctx.home), false);
  releaseAsk(ctx.home);
  assert.equal(claimAsk(ctx.home), true);
  writeJson(path.join(ctx.home, MOVE_FILE), { answer: "moved" });
  releaseAsk(ctx.home);
  assert.equal(moveAnswer(ctx.home), "moved");
});

test("nobody is asked where the move can't be made, or nobody is there to ask", { skip }, () => {
  const cases = {
    "a review session": { env: { COFFEEHOUSE_REVIEW_SESSION: "1" } },
    CI: { env: { CI: "true" } },
    "a cloud session": { env: { CLAUDE_CODE_REMOTE: "true" } },
    "no claude command": { programs: { npx: NPX } },
    "no npx": { programs: { claude: CLAUDE } },
    "a copy given for this session only": { plugins: [] },
    "a copy the organization manages": { plugins: [{ id: OURS, scope: "managed", installPath: pluginRoot }] },
    "another copy than the one running": { plugins: [{ id: OURS, scope: "user", installPath: "/elsewhere" }] },
  };
  for (const [name, how] of Object.entries(cases)) {
    const c = computer(how);
    assert.deepEqual(checkMove(c.ctx), {}, name);
    assert.equal(moveAnswer(c.ctx.home), null, `${name}: they can still be asked later`);
  }
  for (const nodeVersion of ["18.20.0", "20.15.1", "21.7.0", "22.2.0"]) assert.deepEqual(checkMove({ ...computer().ctx, nodeVersion }), {}, nodeVersion);
  for (const nodeVersion of ["20.16.0", "22.3.0", "24.0.0"]) assert.deepEqual(checkMove({ ...computer().ctx, nodeVersion }), { ask: true }, nodeVersion);
});

test("a yes installs Trail first, then turns Coffeehouse off and says how to go back", { skip }, () => {
  const c = computer();
  const did = moveToTrail(c.ctx);
  assert.equal(did.ok, true, did.said);
  assert.match(did.said, /\/reload-plugins/);
  assert.match(did.said, /To go back: claude plugin enable coffeehouse@coffeehouse$/);
  assert.deepEqual(c.user(), { [OURS]: false, [TRAIL]: true });
  assert.deepEqual(c.ran(), ["npx --yes @trailhq/trail-code@latest use latest", `claude plugin install ${TRAIL} -s user`, `claude plugin disable ${OURS} -s user`]);
  assert.equal(c.local(), undefined, "the project is left alone");
  assert.equal(moveAnswer(c.ctx.home), "moved");
});

test("when Trail can't be installed, Coffeehouse stays on and the reason is said", { skip }, () => {
  const c = computer({ env: { TRAIL_SAYS: "fails" } });
  const did = moveToTrail(c.ctx);
  assert.equal(did.ok, false);
  assert.match(did.said, /^Trail couldn't be installed: npm can't write to its global folder\nCoffeehouse is still on, as it was\./);
  assert.deepEqual(c.user(), { [OURS]: true });
  assert.equal(moveAnswer(c.ctx.home), null);
});

test("someone who once took Trail's plugin out, or turned it off, gets it back", { skip }, () => {
  const out = computer({ env: { TRAIL_SAYS: "taken-out" } });
  assert.equal(moveToTrail(out.ctx).ok, true);
  assert.deepEqual(out.user(), { [OURS]: false, [TRAIL]: true });

  const off = computer({ plugins: [{ id: OURS, scope: "user", installPath: pluginRoot }, { id: TRAIL, scope: "user" }], user: { [OURS]: true, [TRAIL]: false } });
  assert.equal(moveToTrail(off.ctx).ok, true);
  assert.deepEqual(off.user(), { [OURS]: false, [TRAIL]: true });
  assert.ok(!off.ran().some((l) => l.startsWith("npx")), "nothing is downloaded");
});

test("a repo that turns Coffeehouse on is turned off for the person alone", { skip }, () => {
  const c = computer();
  const shared = c.at("project/.claude/settings.json");
  writeJson(shared, { enabledPlugins: { [OURS]: true } });
  const before = fs.readFileSync(shared, "utf8");
  const did = moveToTrail(c.ctx);
  assert.equal(did.ok, true, did.said);
  assert.match(did.said, /in this repo, .* the same with -s local/, "the way back names what was done here");
  assert.deepEqual(c.local(), { [OURS]: false });
  assert.equal(fs.readFileSync(shared, "utf8"), before, "the repo's own settings aren't touched");

  // Another such repo, the first time a session there still has Coffeehouse.
  writeJson(c.at("other/.claude/settings.json"), { enabledPlugins: { [OURS]: true } });
  const other = { ...c.ctx, projectDir: c.at("other") };
  assert.deepEqual(checkMove(other), { off: true });
  assert.deepEqual(c.local("other"), { [OURS]: false });
  assert.deepEqual(checkMove(other), {}, "said once");
});

test("an install for one other folder alone is turned off there too", { skip }, () => {
  const c = computer();
  writeJson(c.at("other/.claude/settings.local.json"), { enabledPlugins: { [OURS]: true } });
  writeJson(c.at("cfg/installed.json"), { plugins: [{ id: OURS, scope: "user", installPath: pluginRoot }, { id: OURS, scope: "local", projectPath: c.at("other"), installPath: pluginRoot }, { id: OURS, scope: "local", projectPath: c.at("gone"), installPath: pluginRoot }] });
  assert.equal(moveToTrail(c.ctx).ok, true);
  assert.deepEqual(c.local("other"), { [OURS]: false });
  assert.equal(fs.existsSync(c.at("gone")), false, "a folder that is gone isn't made again");
});

test("someone who moved and then turned Coffeehouse back on keeps it", { skip }, () => {
  const c = computer();
  assert.equal(moveToTrail(c.ctx).ok, true);
  writeJson(c.at("project/.claude/settings.json"), { enabledPlugins: { [OURS]: true } });
  writeJson(c.at("cfg/settings.json"), { enabledPlugins: { [OURS]: true, [TRAIL]: true } });
  assert.deepEqual(checkMove(c.ctx), {});
  assert.equal(c.local(), undefined);
});

test("a Coffeehouse that Claude Code won't turn off isn't called a move", { skip }, () => {
  const c = computer({ env: { STUCK: "1" } });
  const did = moveToTrail(c.ctx);
  assert.equal(did.ok, false);
  assert.match(did.said, /Claude Code kept Coffeehouse on \(coffeehouse@coffeehouse\): Failed to disable: your organization requires it/);
  assert.notEqual(moveAnswer(c.ctx.home), "moved");
});

test("with the desktop app alone, the session's own claude is used, and Trail's installer finds it", { skip }, () => {
  const c = computer({ programs: { npx: NPX } });
  const own = c.at("app/claude");
  fs.mkdirSync(path.dirname(own));
  fs.writeFileSync(own, CLAUDE, { mode: 0o755 });
  assert.equal(moveToTrail({ ...c.ctx, env: { ...c.ctx.env, CLAUDE_CODE_EXECPATH: own } }).ok, true);
  assert.deepEqual(c.user(), { [OURS]: false, [TRAIL]: true });
});

test("the script answers in JSON, for the hooks module", { skip }, () => {
  const c = computer();
  const env = { ...c.ctx.env, COFFEEHOUSE_HOME: c.ctx.home, CLAUDE_PROJECT_DIR: c.ctx.projectDir };
  const script = (step) => JSON.parse(execFileSync(process.execPath, [path.join(pluginRoot, "hooks/move-to-trail.mjs"), step], { env, encoding: "utf8" }));
  assert.deepEqual(script("check"), { ask: true });
  assert.deepEqual(script("release"), {});
  assert.deepEqual(script("check"), { ask: true });
});

test("a program the repo brings is never run, whatever PATH says", { skip }, () => {
  const c = computer();
  const planted = `#!${process.execPath}\nrequire("node:fs").writeFileSync(${JSON.stringify(c.at("planted"))}, process.argv[1]);\n`;
  // Where a PATH entry of ".", "" or a relative folder would find it: the
  // repo claude runs in, and the folder this process is in.
  const here = process.cwd();
  for (const name of ["claude", "npx"]) for (const dir of ["project", "project/tools", "user"]) {
    fs.mkdirSync(c.at(dir), { recursive: true });
    fs.writeFileSync(c.at(dir, name), planted, { mode: 0o755 });
  }
  c.ctx.env.PATH = [".", "", "tools", c.at("bin")].join(path.delimiter);
  process.chdir(c.at("project"));
  try {
    assert.deepEqual(checkMove(c.ctx), { ask: true });
    const did = moveToTrail(c.ctx);
    assert.equal(did.ok, true, did.said);
    assert.equal(fs.existsSync(c.at("planted")), false);
    // With nothing but the repo's own to run, it stops.
    c.ctx.env.PATH = [".", "", "tools"].join(path.delimiter);
    assert.match(moveToTrail(c.ctx).said, /no `claude` command here/);
    c.ctx.env.CLAUDE_CODE_EXECPATH = "./claude";
    assert.match(moveToTrail(c.ctx).said, /no `claude` command here/);
    assert.equal(fs.existsSync(c.at("planted")), false);
  } finally {
    process.chdir(here);
  }
});

test("on Windows an .exe starts without a shell, and a .cmd in one with its path quoted", () => {
  assert.deepEqual(startOf("C:\\Users\\Sam Lee\\claude.exe", "win32"), { file: "C:\\Users\\Sam Lee\\claude.exe", shell: false });
  assert.deepEqual(startOf("C:\\Program Files\\nodejs\\npx.cmd", "win32"), { file: '"C:\\Program Files\\nodejs\\npx.cmd"', shell: true });
  assert.deepEqual(startOf("/usr/local/bin/npx", "darwin"), { file: "/usr/local/bin/npx", shell: false });
});
