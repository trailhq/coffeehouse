#!/usr/bin/env node
// Copies the plugin's MCP server into the package, so `coffeehouse join` and
// `coffeehouse start` run the very code the agents' copies run, and write
// ~/.coffeehouse the way they read it. Run by `npm pack` / `npm publish`.
//
//   node scripts/bundle.mjs [plugin folder]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// What the server needs to run outside the plugin: the bundle, its package
// (it reads its version and repository there), and the licences it carries.
export function bundle(pluginDir, outDir = HERE) {
  const server = path.join(pluginDir, "server");
  const into = path.join(outDir, "server");
  fs.rmSync(into, { recursive: true, force: true });
  fs.mkdirSync(path.join(into, "dist"), { recursive: true });
  fs.copyFileSync(path.join(server, "dist", "server.mjs"), path.join(into, "dist", "server.mjs"));
  fs.copyFileSync(path.join(server, "package.json"), path.join(into, "package.json"));
  const notices = path.join(pluginDir, "THIRD_PARTY_NOTICES.md");
  if (fs.existsSync(notices)) fs.copyFileSync(notices, path.join(into, "THIRD_PARTY_NOTICES.md"));
  const license = path.join(pluginDir, "..", "LICENSE");
  if (fs.existsSync(license)) fs.copyFileSync(license, path.join(outDir, "LICENSE"));
  const version = JSON.parse(fs.readFileSync(path.join(into, "package.json"), "utf8")).version;
  // The package is released with the plugin (set-version.mjs sets both), so
  // a server of another version means this folder isn't a release: packing
  // it would ship a server nobody released.
  const mine = JSON.parse(fs.readFileSync(path.join(outDir, "package.json"), "utf8")).version;
  if (version !== mine) throw new Error(`The plugin's server is ${version} but this package is ${mine}. Pack it only from a release, where both are set together.`);
  return version;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const pluginDir = path.resolve(process.argv[2] ?? path.join(HERE, "..", "plugin"));
  const version = bundle(pluginDir);
  console.log(`bundled the Coffeehouse server ${version} from ${pluginDir}`);
}
