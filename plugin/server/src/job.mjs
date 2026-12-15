// A coffeehouse agent's job: the commands it may run with nobody at the
// keyboard.
//
// A coffeehouse agent is a session of the person's own with a home of its own
// (COFFEEHOUSE_HOME; see skills/agent). When they make it, they name the
// commands its job needs, in that home's settings.json:
//
//   "job": {
//     "commands": { "vercel-invite": "vercel teams invite {email} --scope acme" },
//     "values":   { "email": "[a-z0-9.]+@acme\\.com" },
//     "log":      "/Users/me/work/site/access-log.md"
//   }
//
// They are the person's own words, never anything a message says. A teammate
// can ask for what a command does and supply a value for a {placeholder};
// nothing a message says adds a command, changes one or adds an argument:
// - a command runs without a shell, and each word is one argument, so a value
//   is never read as a second command, a pipe or a redirect;
// - a value fills its placeholder whole, can't start with "-" (so it is never
//   read as an option) and must match the pattern the person gave for it, or
//   a narrow default (letters, digits and . _ @ + -);
// - the program, the first word, is always the person's.
// Every run, and every note, adds a line to the log, written here and not by
// the agent, so the person can read afterwards what was done and for whom.
//
// Only an agent has a job: one in the person's own home (~/.coffeehouse) is
// ignored, so a session they work in is never given one by a stray setting.

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { settings } from "./store.mjs";

const NAME = /^[A-Za-z0-9_-]{1,32}$/;
const PLACEHOLDER = /\{([a-z][a-z0-9_]{0,31})\}/g;
// What a shell would read as more than a word. No shell runs, so in a command
// these would be passed along as plain text, which is never what was meant.
const SHELL_ONLY = /[|&;<>()$`"'\\*?~]/;
const DEFAULT_VALUE = "[A-Za-z0-9][A-Za-z0-9._@+-]*";
const VALUE_CHARS = 200;
const OUTPUT_CHARS = 4000;
const NOTE_CHARS = 300;
const RUN_TIMEOUT_MS = 2 * 60 * 1000;

// Whether `home` is the person's own home, where no job is read.
function personsHome(home, userHome) {
  const same = (dir) => path.resolve(dir) === path.resolve(home);
  return same(path.join(userHome, ".coffeehouse")) || same(path.join(userHome, ".unpair"));
}

// One command as the person wrote it: its words, the values it needs, or why
// it can't be used.
function parseCommand(command, patterns) {
  if (typeof command !== "string" || !command.trim()) return { why: "it is empty" };
  if (SHELL_ONLY.test(command)) return { why: "it has a character only a shell reads (a quote, pipe, redirect, $ or the like); no shell runs it, so put those steps in a script and name the script" };
  const words = command.trim().split(/\s+/);
  if (words[0].includes("{")) return { why: "its program, the first word, can't be a value" };
  const needs = [...new Set([...command.matchAll(PLACEHOLDER)].map((m) => m[1]))];
  if (command.replace(PLACEHOLDER, "").match(/[{}]/)) return { why: "a {value} is named with lowercase letters, digits and _ only" };
  const tests = {};
  for (const value of needs) {
    const pattern = patterns?.[value];
    if (pattern !== undefined && typeof pattern !== "string") return { why: `the pattern for {${value}} isn't text` };
    try {
      tests[value] = new RegExp(`^(?:${pattern ?? DEFAULT_VALUE})$`);
    } catch {
      return { why: `the pattern for {${value}} isn't one that can be read` };
    }
  }
  return { command: command.trim(), words, needs, tests };
}

// The job set up in this home, or null: none set, or the home is the
// person's own. `commands`: the usable ones by name; `broken`: why each of
// the others can't run; `log`: the file every run is written to.
export function jobOf(home, { userHome = os.homedir(), projectDir = process.cwd() } = {}) {
  if (!home || personsHome(home, userHome)) return null;
  const job = settings(home).job;
  if (!job || typeof job !== "object" || Array.isArray(job)) return null;
  const named = job.commands && typeof job.commands === "object" && !Array.isArray(job.commands) ? job.commands : {};
  const commands = {};
  const broken = {};
  for (const [name, command] of Object.entries(named)) {
    if (!NAME.test(name)) continue;
    const parsed = parseCommand(command, job.values);
    if (parsed.why) broken[name] = parsed.why;
    else commands[name] = parsed;
  }
  const log = typeof job.log === "string" && job.log.trim() ? path.resolve(projectDir, job.log.trim()) : path.join(home, "job-log.md");
  return { commands, broken, log };
}

// The arguments to run for a named command with these values. Throws, saying
// why, when the command isn't one the person named or a value isn't one it
// takes.
export function jobArgs(job, name, values = {}) {
  const command = job.commands[name ?? ""];
  if (!command) {
    const names = Object.keys(job.commands);
    throw new Error(names.length ? `there is no command named "${name ?? ""}": your user named ${names.join(", ")}, and only those run` : "your user named no commands for this job, so none can run");
  }
  const given = values && typeof values === "object" && !Array.isArray(values) ? values : {};
  const extra = Object.keys(given).filter((k) => !command.needs.includes(k));
  if (extra.length) throw new Error(`"${name}" takes ${command.needs.length ? command.needs.join(", ") : "no values"}, not ${extra.join(", ")}: nothing can be added to a command`);
  for (const key of command.needs) {
    const value = given[key];
    if (typeof value !== "string" || !value) throw new Error(`"${name}" needs a value for ${key}`);
    if (value.length > VALUE_CHARS || /[\u0000-\u001f\u007f]/.test(value)) throw new Error(`the value for ${key} is too long or has a character that can't be used`);
    if (value.startsWith("-")) throw new Error(`the value for ${key} can't start with "-": it would be read as an option`);
    if (!command.tests[key].test(value)) throw new Error(`the value for ${key} isn't one your user allowed for this job, so "${name}" wasn't run. Don't try another spelling: answer that your user will get back to them`);
  }
  return command.words.map((word) => word.replace(PLACEHOLDER, (_, key) => given[key]));
}

// Runs the arguments without a shell, in the session's folder, and resolves
// with how it ended and the end of what it printed.
export function runJob(args, { cwd, timeoutMs = RUN_TIMEOUT_MS } = {}) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(args[0], args.slice(1), { cwd, shell: false, stdio: ["ignore", "pipe", "pipe"] });
    } catch (err) {
      return resolve({ ok: false, how: `couldn't start: ${err.message}`, output: "" });
    }
    let out = "";
    const keep = (d) => {
      out = (out + d).slice(-OUTPUT_CHARS);
    };
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);
    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({ ok: false, how: `couldn't start: ${err.message}`, output: out.trim() });
    });
    child.on("exit", (code, signal) => {
      clearTimeout(timer);
      resolve({ ok: code === 0, how: timedOut ? `stopped after ${Math.round(timeoutMs / 1000)}s` : signal ? `stopped by ${signal}` : `exit ${code}`, output: out.trim() });
    });
  });
}

const oneLine = (text) => String(text ?? "").replace(/\s+/g, " ").trim();

// Who a run or note was for: the sender of the message it names, as the store
// has it, never as the agent says.
function forWhom(asker, seq) {
  return asker ? ` for ${JSON.stringify(oneLine(asker).slice(0, 60))} (#${seq})` : "";
}

// One line added to the job's log. Only ever added to: nothing here reads,
// replaces or removes what the file holds.
function addToLog(job, line, now) {
  const at = new Date(now).toISOString().replace("T", " ").slice(0, 16);
  fs.mkdirSync(path.dirname(job.log), { recursive: true });
  fs.appendFileSync(job.log, `- ${at} UTC · ${line}\n`);
}

export function logRun(job, { name, values, asker, seq, how }, now = Date.now()) {
  const given = Object.entries(values ?? {}).map(([k, v]) => `${k}=${oneLine(v)}`).join(", ");
  addToLog(job, `ran ${name}${given ? ` (${given})` : ""}${forWhom(asker, seq)} · ${how}`, now);
}

export function logNote(job, { text, asker, seq }, now = Date.now()) {
  const said = oneLine(text).slice(0, NOTE_CHARS);
  if (!said) throw new Error("a note needs text");
  addToLog(job, `note${forWhom(asker, seq)} · ${said}`, now);
}

// What action list tells the agent.
export function describeJob(job) {
  const names = Object.keys(job.commands);
  const lines = names.length
    ? ["The commands your user named for this job (action run, with name and values). Only these run, exactly as written, with a value in each {placeholder}:", ...names.map((name) => `- ${name}: ${job.commands[name].command}`)]
    : ["Your user named no commands for this job, so none can run."];
  for (const [name, why] of Object.entries(job.broken)) lines.push(`- ${name} can't run: ${why}. Tell your user.`);
  lines.push(`Every run, and every note (action note), adds a line to ${job.log}.`);
  return lines.join("\n");
}
