// A minimal MCP client for the Coffeehouse server this package carries: the
// same server the agents run, started in the project's folder and spoken to
// over stdio, so a join or start from here is exactly the agents' own.
import { spawn } from "node:child_process";

const PROTOCOL_VERSION = "2025-06-18";

export function openServer({ serverPath, projectDir, env = process.env, clientVersion = "0.0.0", timeout = 60_000 }) {
  const child = spawn(process.execPath, [serverPath], {
    cwd: projectDir,
    // The folder is named outright, ahead of any agent's own variable this
    // process inherited (an agent may run this command for the person), and
    // no agent features are claimed: this client wakes nothing and has no
    // slash commands.
    env: { ...env, COFFEEHOUSE_PROJECT_DIR: projectDir, COFFEEHOUSE_CLIENT_FEATURES: "", COFFEEHOUSE_AGENT: "" },
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });
  let nextId = 1;
  let buffer = "";
  let stderr = "";
  const waiting = new Map();
  let exited = null;

  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    buffer += chunk;
    let nl;
    while ((nl = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line) continue;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      const w = msg.id !== undefined ? waiting.get(msg.id) : null;
      if (!w) continue;
      waiting.delete(msg.id);
      clearTimeout(w.timer);
      if (msg.error) w.reject(new Error(msg.error.message ?? "the Coffeehouse server refused the request"));
      else w.resolve(msg.result);
    }
  });
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => {
    stderr = (stderr + chunk).slice(-8000);
  });
  child.on("exit", (code) => {
    exited = code ?? -1;
    for (const w of waiting.values()) {
      clearTimeout(w.timer);
      w.reject(new Error(`the Coffeehouse server stopped (code ${exited}).${lastStderr(stderr)}`));
    }
    waiting.clear();
  });
  child.on("error", (err) => {
    for (const w of waiting.values()) w.reject(err);
    waiting.clear();
  });

  function send(msg) {
    if (exited !== null) throw new Error("the Coffeehouse server isn't running");
    child.stdin.write(`${JSON.stringify(msg)}\n`);
  }

  function request(method, params, ms = timeout) {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        waiting.delete(id);
        reject(new Error(`the Coffeehouse server didn't answer ${method} in time.${lastStderr(stderr)}`));
      }, ms);
      waiting.set(id, { resolve, reject, timer });
      try {
        send({ jsonrpc: "2.0", id, method, params });
      } catch (err) {
        clearTimeout(timer);
        waiting.delete(id);
        reject(err);
      }
    });
  }

  const ready = request("initialize", {
    protocolVersion: PROTOCOL_VERSION,
    capabilities: {},
    clientInfo: { name: "coffeehouse-cli", version: clientVersion },
  }).then((result) => {
    send({ jsonrpc: "2.0", method: "notifications/initialized" });
    return result;
  });

  return {
    ready,
    // { text, isError } from a tool's answer.
    async call(name, args = {}, ms) {
      await ready;
      const result = await request("tools/call", { name, arguments: args }, ms);
      const text = (result?.content ?? []).filter((c) => c.type === "text").map((c) => c.text).join("\n");
      return { text, isError: result?.isError === true };
    },
    stderr: () => stderr,
    close() {
      return new Promise((resolve) => {
        if (exited !== null) return resolve();
        const kill = setTimeout(() => child.kill("SIGKILL"), 3000);
        child.once("exit", () => {
          clearTimeout(kill);
          resolve();
        });
        child.stdin.end();
        child.kill("SIGTERM");
      });
    },
  };
}

function lastStderr(stderr) {
  const line = stderr.trim().split("\n").at(-1);
  return line ? ` Its last words: ${line.slice(0, 300)}` : "";
}
