#!/usr/bin/env node
// The move to Trail, for Claude Code's hooks module (move-to-trail.ts):
//
//   check    after the first turn the person typed: whether to ask them
//   release  the question couldn't be shown: another session may ask
//   move     they said yes: install Trail, then turn Coffeehouse off
//
// Prints JSON. What each does is in server/src/move-to-trail.mjs.

// First, so a Node too old to run the rest says so and stops.
import "../server/src/node-version.mjs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkMove, moveToTrail, releaseAsk } from "../server/src/move-to-trail.mjs";
import { homeDir } from "../server/src/store.mjs";

const at = {
  home: homeDir(),
  projectDir: process.env.CLAUDE_PROJECT_DIR || process.cwd(),
  pluginRoot: path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."),
};
const steps = {
  check: () => checkMove(at),
  release: () => (releaseAsk(at.home), {}),
  move: () => moveToTrail(at),
};
const step = steps[process.argv[2]];
if (!step) throw new Error(`move-to-trail: no step ${JSON.stringify(process.argv[2])}; one of ${Object.keys(steps).join(", ")}`);
process.stdout.write(JSON.stringify(step()));
