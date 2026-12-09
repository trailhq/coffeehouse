#!/usr/bin/env node
import { terminalPrompts } from "../src/ask.mjs";
import { main } from "../src/cli.mjs";

const [major] = process.versions.node.split(".").map(Number);
if (major < 18) {
  console.error(`Coffeehouse needs Node 18 or later; this is Node ${process.versions.node}. Install a newer Node (https://nodejs.org), then run this again.`);
  process.exit(1);
}

const prompts = terminalPrompts();
process.exitCode = await main(process.argv.slice(2), { prompts });
