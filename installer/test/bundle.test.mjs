// The package carries the plugin's server and is released with it, so
// packing refuses a server of another version: that folder isn't a release.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { bundle } from "../scripts/bundle.mjs";

const PLUGIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "plugin");
const serverVersion = JSON.parse(fs.readFileSync(path.join(PLUGIN, "server", "package.json"), "utf8")).version;

function packageAt(version) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-bundle-"));
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "x", version }));
  return dir;
}

test("bundles the server when it is the package's version", () => {
  const dir = packageAt(serverVersion);
  assert.equal(bundle(PLUGIN, dir), serverVersion);
  assert.ok(fs.existsSync(path.join(dir, "server", "dist", "server.mjs")));
});

test("refuses a server of another version", () => {
  assert.throws(() => bundle(PLUGIN, packageAt("0.0.1")), (err) => err.message.includes(`server is ${serverVersion} but this package is 0.0.1`));
});
