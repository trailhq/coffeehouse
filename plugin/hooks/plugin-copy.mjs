// A copy of the files the mods run, under Coffeehouse's own folder.
//
// The desktop app deletes a plugin's folder when it installs a new version,
// while a session that was already open goes on running the old version's
// mods. Those mods run check-inbox from the plugin's folder, so the room pane
// and the status line broke until the session was restarted. The mods ask for
// this copy while the folder is there, and run from it once the folder is
// gone (hooks/node.ts), so the session keeps the version it started with.
//
// One copy per plugin folder, remade when its files change (a checkout used
// with --plugin-dir), and dropped once no session has asked for it in
// KEEP_DAYS.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

// check-inbox, what it imports, and the launcher the mods start it with.
export const COPIED = [".claude-plugin/plugin.json", "hooks/check-inbox.mjs", "hooks/plugin-copy.mjs", "hooks/status-line.mjs", "scripts/node.sh", "server/src"];
const KEEP_DAYS = 30;
const STAMP = ".copied-from";

// The folder the copy is in. Throws if a part is missing and no earlier copy
// of this plugin folder is there to fall back on.
export function keepCopy(pluginDir, home, now = Date.now()) {
  const copies = path.join(home, "plugin-copies");
  const name = crypto.createHash("sha256").update(path.resolve(pluginDir)).digest("hex").slice(0, 16);
  const dir = path.join(copies, name);
  const stamp = path.join(dir, STAMP);
  const want = fingerprint(pluginDir);
  let have = null;
  try {
    have = fs.readFileSync(stamp, "utf8");
  } catch {
    // Not copied yet.
  }
  if (have !== want) {
    fs.mkdirSync(copies, { recursive: true, mode: 0o700 });
    // Copied whole into a folder of its own first, so a session never runs a
    // half-written copy.
    const fresh = fs.mkdtempSync(path.join(copies, `.${name}-`));
    try {
      for (const part of COPIED) fs.cpSync(path.join(pluginDir, part), path.join(fresh, part), { recursive: true });
      fs.writeFileSync(path.join(fresh, STAMP), want);
      fs.rmSync(dir, { recursive: true, force: true });
      fs.renameSync(fresh, dir);
    } catch (err) {
      fs.rmSync(fresh, { recursive: true, force: true });
      // Another session put the same copy in place first.
      if (!fs.existsSync(stamp)) throw err;
    }
  }
  const t = new Date(now);
  fs.utimesSync(stamp, t, t);
  prune(copies, name, now);
  return dir;
}

// What the copy is of: the plugin folder, and a hash of every file copied.
function fingerprint(pluginDir) {
  const hash = crypto.createHash("sha256").update(path.resolve(pluginDir));
  for (const part of COPIED) {
    for (const file of filesIn(path.join(pluginDir, part))) {
      hash.update(path.relative(pluginDir, file)).update(fs.readFileSync(file));
    }
  }
  return hash.digest("hex");
}

function filesIn(p) {
  if (!fs.statSync(p).isDirectory()) return [p];
  return fs
    .readdirSync(p)
    .sort()
    .flatMap((entry) => filesIn(path.join(p, entry)));
}

// Drops copies no session has asked for in KEEP_DAYS, and half-made ones
// left by a session that stopped while copying.
function prune(copies, mine, now) {
  for (const entry of fs.readdirSync(copies)) {
    if (entry === mine) continue;
    const dir = path.join(copies, entry);
    try {
      const used = fs.statSync(entry.startsWith(".") ? dir : path.join(dir, STAMP)).mtimeMs;
      const days = entry.startsWith(".") ? 1 : KEEP_DAYS;
      if (now - used > days * 86_400_000) fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // Gone already, or not a copy.
    }
  }
}
