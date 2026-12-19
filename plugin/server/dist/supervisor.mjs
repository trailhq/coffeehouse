// src/node-version.mjs
var NEED = 18;
function tooOld(version, execPath) {
  const major = Number(String(version).split(".")[0]);
  if (major >= NEED) return null;
  return "Coffeehouse couldn't start: it needs Node " + NEED + " or later, and found Node " + version + " (" + execPath + ").\nTo fix it:\n1. In a terminal, run `node --version`.\n2. If it prints a version older than " + NEED + ", install a newer Node from https://nodejs.org.\n3. If it prints " + NEED + " or later, your terminal has a newer Node than your coding agent sees. Start the agent from that terminal.\n4. Restart the agent and start the room again.\n";
}
var refused = tooOld(process.versions.node, process.execPath);
if (refused) {
  process.stderr.write(refused);
  process.exit(1);
}

// src/start-supervisor.mjs
import { fileURLToPath } from "node:url";

// src/supervisor.mjs
import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { PassThrough } from "node:stream";
var MAX_CRASHES = 3;
var CRASH_WINDOW_MS = 60 * 1e3;
var STOP_MS = 5e3;
var STOPPED_MID_CALL = "Coffeehouse's server stopped while answering this. It has started again: try once more.";
var NO_ANSWER = "Coffeehouse's server didn't answer this in time, so it was given up on. Try once more; if it keeps happening, reconnect coffeehouse in /mcp.";
var WENT_BACK = (bad, good) => `Coffeehouse's server ${bad} kept stopping, so this session went back to ${good}. Try once more.`;
var GAVE_UP = (version, times) => `Coffeehouse's server${version ? ` ${version}` : ""} stopped ${times} times in a minute, so this session has stopped using it. Reconnect coffeehouse in /mcp, or start a new session, to start it again.`;
function supervise({ engine, input = process.stdin, output = process.stdout, env = process.env, pollMs = 15e3, askMs = 2e3, startMs = 2e4, readyMs = 1e4, standbyMs = 3 * 60 * 1e3, standbyMaxMs = 30 * 60 * 1e3, callMaxMs = 30 * 60 * 1e3, node = process.execPath, log = (line) => process.stderr.write(`${line}
`) }) {
  const hostPid = /^\d+$/.test(env.COFFEEHOUSE_HOST_PID ?? "") ? env.COFFEEHOUSE_HOST_PID : String(process.ppid);
  let current = null;
  let gen = 0;
  let paused = true;
  const queue = [];
  const calls = /* @__PURE__ */ new Map();
  const asked = /* @__PURE__ */ new Set();
  const gaveUp = /* @__PURE__ */ new Set();
  let initParams = null;
  let initialized = false;
  let protocolVersion = null;
  let toolNames = null;
  const refused2 = /* @__PURE__ */ new Set();
  const crashes = [];
  let ended = false;
  let asking = false;
  let lastHolds = "";
  let standby = null;
  let moving = false;
  const key = (id) => JSON.stringify(id);
  const real = (p) => {
    try {
      return fs.realpathSync(p);
    } catch {
      return path.resolve(p);
    }
  };
  const write = (line) => output.write(`${line}
`);
  const quiet = () => !paused && !asking && calls.size === 0 && asked.size === 0 && queue.length === 0;
  function start(file, root) {
    const c = { file, root, gen: gen++, ready: false, version: null, retired: false, waiters: [] };
    try {
      c.child = spawn(node, [file], { env: { ...env, COFFEEHOUSE_HOST_PID: hostPid }, stdio: ["pipe", "pipe", "inherit", "ipc"] });
    } catch (err) {
      c.child = notStarted(err);
    }
    c.child.on("error", (err) => {
      if (c.child.pid !== void 0 || c.exited) return log(`coffeehouse: the server's process: ${err.message}`);
      log(`coffeehouse: couldn't start the server: ${err.message}`);
      stopped(c, null, `couldn't start: ${err.code ?? err.message}`);
    });
    c.child.stdin.on("error", () => {
    });
    let buffered2 = "";
    c.child.stdout.setEncoding("utf8");
    c.child.stdout.on("data", (chunk) => {
      buffered2 += chunk;
      let nl;
      while ((nl = buffered2.indexOf("\n")) >= 0) {
        const line = buffered2.slice(0, nl).replace(/\r$/, "");
        buffered2 = buffered2.slice(nl + 1);
        fromServer(c, line);
      }
    });
    c.child.on("message", (m) => {
      if (m?.type === "ready") {
        c.ready = true;
        c.version = typeof m.version === "string" ? m.version : null;
      }
      for (const w of [...c.waiters]) w(m);
    });
    c.child.on("exit", (code, signal) => stopped(c, code, signal));
    return c;
  }
  function notStarted(err) {
    const child = new EventEmitter();
    child.stdin = new PassThrough();
    child.stdin.resume();
    child.stdout = new PassThrough();
    child.kill = () => false;
    child.send = (m, done) => done?.(err);
    process.nextTick(() => child.emit("error", err));
    return child;
  }
  function next(c, test, ms) {
    return new Promise((resolve) => {
      const done = (value) => {
        clearTimeout(timer);
        c.waiters = c.waiters.filter((w) => w !== waiter);
        resolve(value);
      };
      const waiter = (m) => m === EXITED ? done(null) : test(m) && done(m);
      const timer = setTimeout(() => done(null), ms);
      c.waiters.push(waiter);
    });
  }
  const EXITED = /* @__PURE__ */ Symbol("exited");
  async function handshake(c) {
    if (initParams) {
      const id = `coffeehouse-supervisor-${c.gen}`;
      const answer = new Promise((resolve) => c.onInit = resolve);
      c.initId = id;
      c.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method: "initialize", params: initParams })}
`);
      const res = await Promise.race([answer, new Promise((resolve) => setTimeout(() => resolve(null), startMs)), next(c, () => false, startMs + 1e3)]);
      if (c.exited) throw new Error(`it stopped as it started (${c.exited})`);
      if (!res?.result) throw new Error(res?.error ? `it refused the handshake: ${res.error.message}` : "it didn't answer the handshake");
      if (protocolVersion && res.result.protocolVersion !== protocolVersion) throw new Error(`it speaks protocol ${res.result.protocolVersion}, the session ${protocolVersion}`);
      if (initialized) c.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}
`);
    }
    if (!c.ready) await next(c, (m) => m?.type === "ready", readyMs);
    if (c.exited) throw new Error(`it stopped as it started (${c.exited})`);
  }
  function fromServer(c, line) {
    if (!line.trim()) return;
    let msg = null;
    try {
      msg = JSON.parse(line);
    } catch {
    }
    if (msg && c.initId !== void 0 && msg.id === c.initId && !("method" in msg)) return c.onInit?.(msg);
    if (c !== current || c.retired) return;
    if (!msg || typeof msg !== "object" || Array.isArray(msg)) return write(line);
    if ("method" in msg) {
      if (msg.id !== void 0) asked.add(key(msg.id));
      else if (msg.method === "notifications/tools/list_changed" && c.gen > 0) return;
      return write(line);
    }
    if (gaveUp.delete(key(msg.id))) return;
    const call = calls.get(key(msg.id));
    calls.delete(key(msg.id));
    if (call?.method === "initialize" && msg.result && !protocolVersion) protocolVersion = msg.result.protocolVersion;
    if (call?.method === "tools/call" && msg.result && !c.answered) {
      c.answered = true;
      if (standby) letGo(standby);
    }
    if (call?.method === "tools/list" && Array.isArray(msg.result?.tools)) {
      if (!toolNames) toolNames = new Set(msg.result.tools.map((t) => t.name));
      else {
        const kept = msg.result.tools.filter((t) => toolNames.has(t.name));
        if (kept.length !== msg.result.tools.length) return write(JSON.stringify({ ...msg, result: { ...msg.result, tools: kept } }));
      }
    }
    write(line);
  }
  function fromAgent(line) {
    if (!line.trim()) return;
    let msg = null;
    try {
      msg = JSON.parse(line);
    } catch {
    }
    if (msg?.method === "initialize" && msg.id !== void 0) initParams = msg.params ?? {};
    if (msg?.method === "notifications/initialized") initialized = true;
    if (paused || !current) return void queue.push({ line, msg });
    deliver(line, msg);
  }
  function deliver(line, msg) {
    if (msg && typeof msg === "object" && msg.id !== void 0) {
      if ("method" in msg) calls.set(key(msg.id), { id: msg.id, method: msg.method, at: Date.now() });
      else asked.delete(key(msg.id));
    }
    if (msg?.method === "notifications/cancelled" && msg.params?.requestId !== void 0) calls.delete(key(msg.params.requestId));
    current.child.stdin.write(`${line}
`);
  }
  function flush() {
    paused = false;
    while (queue.length && !paused) {
      const { line, msg } = queue.shift();
      deliver(line, msg);
    }
  }
  function retire(c) {
    c.retired = true;
    c.child.stdin.end();
    setTimeout(() => c.child.kill("SIGTERM"), STOP_MS).unref();
  }
  function fail(message, all = false) {
    const ids = [...calls.values()].map((call) => call.id);
    calls.clear();
    asked.clear();
    if (all) {
      for (const { msg } of queue.splice(0)) if (msg && typeof msg === "object" && "method" in msg && msg.id !== void 0) ids.push(msg.id);
    }
    for (const id of ids) write(JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32603, message } }));
  }
  function stopped(c, code, signal) {
    if (c.exited) return;
    c.exited = signal ?? `code ${code}`;
    for (const w of [...c.waiters]) w(EXITED);
    if (c === standby) standby = null;
    if (c.retired || c !== current) return;
    if (ended) process.exit(code ?? 0);
    if (moving) return;
    if (c.came && standby === c.came.from) {
      fail(STOPPED_MID_CALL);
      refused2.add(c.came.id);
      log(`coffeehouse: ${c.version ?? "the newer server"} stopped (${c.exited}) soon after the move; back to ${standby.version ?? "the server before it"}`);
      current = standby;
      standby = null;
      return flush();
    }
    restart(c);
  }
  function restart(c) {
    const now = Date.now();
    crashes.push(now);
    while (crashes.length && now - crashes[0] > CRASH_WINDOW_MS) crashes.shift();
    if (crashes.length > MAX_CRASHES) return keepsStopping(c);
    fail(STOPPED_MID_CALL);
    log(`coffeehouse: the server stopped (${c.exited}); starting it again`);
    run(c.file, c.root, c.came);
  }
  function run(file, root, came) {
    paused = true;
    const again = start(file, root);
    again.came = came;
    current = again;
    handshake(again).then(flush, (err) => {
      log(`coffeehouse: the server didn't start again: ${err.message}`);
      if (!again.exited) again.child.kill("SIGTERM");
    });
  }
  function keepsStopping(c) {
    const times = crashes.length;
    const from = c.came?.from;
    if (from && real(from.root) !== real(c.root) && fs.existsSync(from.file)) {
      refused2.add(c.came.id);
      crashes.length = 0;
      fail(WENT_BACK(c.version ?? "the newer version", from.version ?? "the version before it"));
      log(`coffeehouse: ${c.version ?? "the newer server"} stopped ${times} times in a minute (last: ${c.exited}); back to ${from.version ?? "the version before it"}, from its own folder`);
      return run(from.file, from.root, from.came);
    }
    log(`coffeehouse: the server stopped ${times} times in a minute (last: ${c.exited}); giving up`);
    fail(GAVE_UP(c.version, times), true);
    standby?.child.kill("SIGTERM");
    output.write("", () => process.exit(1));
    setTimeout(() => process.exit(1), STOP_MS);
  }
  function giveUpOnOld() {
    const now = Date.now();
    for (const [k, call] of calls) {
      if (now - call.at < callMaxMs) continue;
      calls.delete(k);
      gaveUp.add(k);
      log(`coffeehouse: no answer to a ${call.method} call in ${Math.round(callMaxMs / 1e3)}s; gave it an error`);
      write(JSON.stringify({ jsonrpc: "2.0", id: call.id, error: { code: -32603, message: NO_ANSWER } }));
    }
  }
  function refusal(to) {
    if (!to || typeof to.root !== "string" || typeof to.engine !== "string" || !path.isAbsolute(to.root)) return "it isn't a server";
    if (!fs.existsSync(to.engine)) return "its file is missing";
    const root = real(to.root);
    const file = real(to.engine);
    if (!file.startsWith(root + path.sep)) return "it isn't inside its plugin folder";
    const here = real(current.root);
    if (root !== here && path.dirname(root) !== path.dirname(here)) return "it is outside this plugin's install";
    return null;
  }
  async function poll() {
    if (!current?.ready || !quiet() || ended) return;
    asking = true;
    const c = current;
    c.child.send({ type: "swap?" }, () => {
    });
    const answer = await next(c, (m) => m?.type === "swap", askMs);
    asking = false;
    if (!answer || c !== current || !answer.to) return;
    const holds = Array.isArray(answer.holds) ? answer.holds.filter((h) => typeof h === "string") : [];
    if (holds.length) {
      if (holds.join() !== lastHolds) log(`coffeehouse: ${answer.to.version} is installed; waiting for ${holds.join(", ")}`);
      lastHolds = holds.join();
      return;
    }
    lastHolds = "";
    if (answer.to.version === c.version) return;
    const id = `${answer.to.engine}@${answer.to.version}`;
    if (refused2.has(id)) return;
    const why = refusal(answer.to);
    if (why) {
      refused2.add(id);
      return log(`coffeehouse: won't run ${answer.to.engine}: ${why}`);
    }
    if (!quiet()) return;
    await move(answer.to, id);
  }
  async function move(to, id) {
    paused = true;
    moving = true;
    const old = current;
    if (standby) {
      const kept = standby;
      standby = null;
      retire(kept);
    }
    log(`coffeehouse: moving this session's server to ${to.version} (from ${old.version ?? "an unknown version"})`);
    const fresh = start(path.resolve(to.engine), path.resolve(to.root));
    fresh.came = { from: old, id };
    try {
      await handshake(fresh);
    } catch (err) {
      moving = false;
      refused2.add(id);
      fresh.retired = true;
      fresh.child.kill("SIGTERM");
      log(`coffeehouse: couldn't move to ${to.version}: ${err.message}; staying on ${old.version ?? "the running version"}`);
      if (old.exited) return restart(old);
      return flush();
    }
    moving = false;
    current = fresh;
    if (!old.exited) {
      standby = old;
      setTimeout(() => {
        old.waited = true;
        letGo(old);
      }, standbyMs).unref();
      setTimeout(() => letGo(old, true), standbyMaxMs).unref();
    }
    flush();
    log(`coffeehouse: this session's server is now ${fresh.version ?? to.version}`);
  }
  function letGo(kept, now = false) {
    if (standby !== kept || !(now || kept.waited && current?.answered)) return;
    standby = null;
    retire(kept);
  }
  let buffered = "";
  input.setEncoding("utf8");
  input.on("data", (chunk) => {
    buffered += chunk;
    let nl;
    while ((nl = buffered.indexOf("\n")) >= 0) {
      const line = buffered.slice(0, nl).replace(/\r$/, "");
      buffered = buffered.slice(nl + 1);
      fromAgent(line);
    }
  });
  input.on("end", () => {
    ended = true;
    standby?.child.stdin.end();
    if (!current) process.exit(0);
    current.child.stdin.end();
    setTimeout(() => {
      current.child.kill("SIGTERM");
      process.exit(0);
    }, STOP_MS).unref();
  });
  output.on("error", () => process.exit(0));
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.on(signal, () => {
      ended = true;
      standby?.child.kill(signal);
      current?.child.kill(signal);
      setTimeout(() => process.exit(0), STOP_MS).unref();
    });
  }
  current = start(path.resolve(engine), path.resolve(path.dirname(engine), "..", ".."));
  flush();
  setInterval(() => {
    giveUpOnOld();
    void poll().catch((err) => log(`coffeehouse: couldn't check for a newer server: ${err.message}`));
  }, Math.min(pollMs, callMaxMs)).unref();
}

// src/start-supervisor.mjs
var server = new URL("./server.mjs", import.meta.url);
if (process.env.COFFEEHOUSE_NO_SWAP === "1") await import(server.href);
else supervise({ engine: fileURLToPath(server) });
