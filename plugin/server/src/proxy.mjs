// Reaching the relay (and GitHub) through the HTTP proxy the environment
// names, where there is one.
//
// Some machines can reach the internet only through a proxy: a cloud coding
// sandbox, a company network. They say so in HTTPS_PROXY / HTTP_PROXY (and
// NO_PROXY for what to reach directly), which curl, git and most tools read.
// Node's fetch (before NODE_USE_ENV_PROXY, Node 24) and the `ws` client don't,
// so without this the plugin tries to connect directly, fails, and keeps
// retrying while the room never hears from it.
//
// Everything goes through a CONNECT tunnel: the proxy learns the host and port
// and nothing else. TLS runs end to end inside the tunnel and is verified as
// usual, so the room's token and secrets reach only the relay, as without a
// proxy (unless the machine itself trusts the proxy's certificates, which is
// that machine's choice, not ours). With no
// proxy set, or a host NO_PROXY names, requests go out exactly as before.
// Only http: and https: proxies are understood; any other kind is ignored.

import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";

const SECURE = new Set(["https:", "wss:"]);
const DEFAULT_PORT = { "http:": 80, "ws:": 80, "https:": 443, "wss:": 443 };

// The first of the variables that is set, lower case first as curl reads them.
function envVar(env, ...names) {
  for (const n of names) {
    const v = env[n.toLowerCase()] ?? env[n.toUpperCase()];
    if (v && v.trim()) return v.trim();
  }
  return null;
}

function bareHost(hostname) {
  return hostname.replace(/^\[|\]$/g, "").toLowerCase();
}

// Whether NO_PROXY says to reach this host directly. It is a comma list of
// "*", host names (".example.com" and "*.example.com" cover subdomains, a
// plain name covers itself and its subdomains, as curl reads it), IP
// addresses and CIDR ranges, each with an optional ":port".
export function bypassed(url, env = process.env) {
  const list = envVar(env, "no_proxy");
  if (!list) return false;
  const host = bareHost(url.hostname);
  const port = Number(url.port || DEFAULT_PORT[url.protocol]);
  const ipKind = net.isIP(host);
  for (let entry of list.split(/[\s,]+/)) {
    entry = entry.trim().toLowerCase();
    if (!entry) continue;
    if (entry === "*") return true;
    let entryPort = null;
    const m = entry.match(/^\[?([^\]]*?)\]?:(\d+)$/);
    if (m && !net.isIP(entry)) [entry, entryPort] = [m[1], Number(m[2])];
    if (entryPort !== null && entryPort !== port) continue;
    if (entry.includes("/")) {
      const [base, bits] = entry.split("/");
      const kind = net.isIP(base);
      if (!ipKind || kind !== ipKind) continue;
      try {
        const block = new net.BlockList();
        block.addSubnet(base, Number(bits), kind === 6 ? "ipv6" : "ipv4");
        if (block.check(host, ipKind === 6 ? "ipv6" : "ipv4")) return true;
      } catch {
        // A malformed range matches nothing.
      }
      continue;
    }
    const name = entry.replace(/^\*?\./, "");
    if (host === name || host.endsWith(`.${name}`)) return true;
  }
  return false;
}

// The proxy to reach this URL through, or null to connect directly.
export function proxyFor(target, env = process.env) {
  const url = new URL(target);
  const raw = SECURE.has(url.protocol) ? envVar(env, "https_proxy", "http_proxy") : url.protocol in DEFAULT_PORT ? envVar(env, "http_proxy") : null;
  if (!raw) return null;
  let proxy;
  try {
    proxy = new URL(raw.includes("://") ? raw : `http://${raw}`);
  } catch {
    return null;
  }
  if (proxy.protocol !== "http:" && proxy.protocol !== "https:") return null;
  if (bypassed(url, env)) return null;
  return proxy;
}

// A connection to host:port through the proxy, once it has said yes. The
// error names the proxy's answer, never its credentials.
export function tunnel(proxy, host, port, { timeout = 15_000 } = {}) {
  return new Promise((resolve, reject) => {
    const proxyPort = Number(proxy.port || (proxy.protocol === "https:" ? 443 : 80));
    const proxyHost = bareHost(proxy.hostname);
    const socket =
      proxy.protocol === "https:"
        ? tls.connect({ host: proxyHost, port: proxyPort, servername: net.isIP(proxyHost) ? undefined : proxyHost })
        : net.connect({ host: proxyHost, port: proxyPort });
    const where = `${host.includes(":") ? `[${host}]` : host}:${port}`;
    const fail = (err) => {
      socket.destroy();
      reject(err);
    };
    socket.setTimeout(timeout, () => fail(new Error(`the proxy at ${proxy.host} didn't answer in time`)));
    socket.once("error", (err) => fail(new Error(`can't reach the proxy at ${proxy.host}: ${err.code || err.message}`)));
    socket.once(proxy.protocol === "https:" ? "secureConnect" : "connect", () => {
      const lines = [`CONNECT ${where} HTTP/1.1`, `Host: ${where}`];
      if (proxy.username || proxy.password) {
        const user = `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`;
        lines.push(`Proxy-Authorization: Basic ${Buffer.from(user).toString("base64")}`);
      }
      socket.write(`${lines.join("\r\n")}\r\n\r\n`);
    });
    let head = Buffer.alloc(0);
    const onData = (chunk) => {
      head = Buffer.concat([head, chunk]);
      const end = head.indexOf("\r\n\r\n");
      if (end === -1) {
        if (head.length > 16_384) fail(new Error(`the proxy at ${proxy.host} sent an answer too long to read`));
        return;
      }
      socket.off("data", onData);
      const status = Number(head.subarray(0, end).toString("latin1").match(/^HTTP\/1\.[01] (\d{3})/)?.[1]);
      if (status !== 200) return fail(new Error(`the proxy at ${proxy.host} refused to connect to ${where} (HTTP ${status || "?"})`));
      socket.setTimeout(0);
      socket.removeAllListeners("error");
      socket.removeAllListeners("timeout");
      const rest = head.subarray(end + 4);
      if (rest.length) socket.unshift(rest);
      resolve(socket);
    };
    socket.on("data", onData);
  });
}

// An http(s) Agent whose every connection is a tunnel through the proxy: for
// http.request, https.request and the `ws` client's `agent` option.
export function tunnelAgent(proxy, protocol) {
  const secure = SECURE.has(protocol);
  const Base = secure ? https.Agent : http.Agent;
  const agent = new Base({ keepAlive: false });
  agent.createConnection = (options, callback) => {
    const host = bareHost(options.host || options.hostname || "localhost");
    const port = Number(options.port || (secure ? 443 : 80));
    tunnel(proxy, host, port).then(
      (raw) => {
        if (!secure) return callback(null, raw);
        const servername = options.servername || (net.isIP(host) ? undefined : host);
        const socket = tls.connect({ ...options, host, port, servername, socket: raw });
        socket.once("error", (err) => callback(err));
        socket.once("secureConnect", () => {
          socket.removeAllListeners("error");
          callback(null, socket);
        });
      },
      (err) => callback(err),
    );
  };
  return agent;
}

// Options for the `ws` client to reach this URL: an agent when there is a
// proxy, nothing extra when there isn't.
export function wsOptions(url, options = {}, env = process.env) {
  const proxy = proxyFor(url, env);
  return proxy ? { ...options, agent: tunnelAgent(proxy, new URL(url).protocol) } : options;
}

const NULL_BODY = new Set([101, 204, 205, 304]);

function headerObject(headers) {
  const out = {};
  if (!headers) return out;
  for (const [k, v] of headers instanceof Headers ? headers : Object.entries(headers)) out[k] = v;
  return out;
}

// One request through the proxy, as fetch would answer it: a Response, with
// redirects followed unless `redirect` says otherwise. Only what this plugin
// sends: a URL, a method, headers, a string body, a signal.
export async function fetchVia(proxy, input, init = {}) {
  let url = new URL(input);
  let method = (init.method || "GET").toUpperCase();
  let body = init.body ?? null;
  if (body !== null && typeof body !== "string") body = String(body);
  const headers = headerObject(init.headers);
  for (let hop = 0; ; hop++) {
    const res = await new Promise((resolve, reject) => {
      const lib = url.protocol === "https:" ? https : http;
      const sent = { ...headers };
      if (body !== null) sent["Content-Length"] = Buffer.byteLength(body);
      const req = lib.request(url, { method, headers: sent, agent: tunnelAgent(proxy, url.protocol), signal: init.signal }, (r) => {
        const chunks = [];
        r.on("data", (c) => chunks.push(c));
        r.on("error", reject);
        r.on("end", () => resolve({ status: r.statusCode, statusText: r.statusMessage, headers: r.headers, body: Buffer.concat(chunks) }));
      });
      req.on("error", reject);
      req.end(body ?? undefined);
    });
    const location = res.headers.location;
    if (res.status >= 300 && res.status < 400 && location && init.redirect !== "manual") {
      if (init.redirect === "error") throw new TypeError(`redirected from ${url}`);
      if (hop >= 20) throw new TypeError(`too many redirects from ${input}`);
      url = new URL(location, url);
      if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === "POST")) {
        method = "GET";
        body = null;
        for (const k of Object.keys(headers)) if (/^content-/i.test(k)) delete headers[k];
      }
      continue;
    }
    const out = new Headers();
    for (const [k, v] of Object.entries(res.headers)) for (const one of [].concat(v)) out.append(k, one);
    return new Response(NULL_BODY.has(res.status) ? null : res.body, { status: res.status, statusText: res.statusText, headers: out });
  }
}

// fetch, through the proxy when the environment names one for this URL.
export function netFetch(input, init) {
  const proxy = proxyFor(input);
  return proxy ? fetchVia(proxy, input, init) : fetch(input, init);
}
