import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import { WebSocket, WebSocketServer } from "ws";
import { bypassed, fetchVia, proxyFor, tunnelAgent } from "../src/proxy.mjs";

// A CONNECT proxy on a free port that records where it was asked to go, and
// refuses hosts in `refuse`.
async function startProxy({ refuse = [], auth = null } = {}) {
  const asked = [];
  const server = http.createServer((_req, res) => res.writeHead(405).end());
  server.on("connect", (req, client, head) => {
    asked.push({ target: req.url, auth: req.headers["proxy-authorization"] ?? null });
    if (auth && req.headers["proxy-authorization"] !== auth) return client.end("HTTP/1.1 407 Proxy Authentication Required\r\n\r\n");
    const [host, port] = [req.url.slice(0, req.url.lastIndexOf(":")).replace(/^\[|\]$/g, ""), Number(req.url.slice(req.url.lastIndexOf(":") + 1))];
    if (refuse.includes(host)) return client.end("HTTP/1.1 403 Forbidden\r\n\r\n");
    const up = net.connect(port, host, () => {
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length) up.write(head);
      up.pipe(client);
      client.pipe(up);
    });
    up.on("error", () => client.destroy());
    client.on("error", () => up.destroy());
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { url: new URL(`http://127.0.0.1:${server.address().port}`), asked, close: () => new Promise((r) => server.close(r)) };
}

async function startTarget(handler) {
  const server = http.createServer(handler);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { server, base: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }) };
}

test("proxyFor: uses the proxy the environment names, by scheme, lower case first", () => {
  const env = { HTTPS_PROXY: "http://upper:1", https_proxy: "http://lower:2", HTTP_PROXY: "http://plain:3" };
  assert.equal(proxyFor("https://relay.example/", env).host, "lower:2");
  assert.equal(proxyFor("wss://relay.example/x", env).host, "lower:2");
  assert.equal(proxyFor("http://relay.example/", env).host, "plain:3");
  assert.equal(proxyFor("https://relay.example/", { HTTP_PROXY: "proxy:8080" }).href, "http://proxy:8080/");
  assert.equal(proxyFor("http://relay.example/", { HTTPS_PROXY: "http://p:1" }), null);
});

test("proxyFor: none set, an unknown kind of proxy, or a malformed one means connecting directly", () => {
  assert.equal(proxyFor("https://relay.example/", {}), null);
  assert.equal(proxyFor("https://relay.example/", { HTTPS_PROXY: "socks5://p:1080" }), null);
  assert.equal(proxyFor("https://relay.example/", { HTTPS_PROXY: "http://[bad" }), null);
  assert.equal(proxyFor("https://relay.example/", { HTTPS_PROXY: "  " }), null);
});

test("NO_PROXY: names, subdomains, ports, IPs, CIDR ranges and *", () => {
  const env = (list) => ({ HTTPS_PROXY: "http://p:1", NO_PROXY: list });
  const direct = (url, list) => bypassed(new URL(url), env(list));
  assert.equal(direct("https://example.com/", "example.com"), true);
  assert.equal(direct("https://api.example.com/", "example.com"), true);
  assert.equal(direct("https://api.example.com/", ".example.com"), true);
  assert.equal(direct("https://api.example.com/", "*.example.com"), true);
  assert.equal(direct("https://notexample.com/", "example.com"), false);
  assert.equal(direct("https://example.com:8443/", "example.com:8443"), true);
  assert.equal(direct("https://example.com/", "example.com:8443"), false);
  assert.equal(direct("http://10.1.2.3/", "10.0.0.0/8"), true);
  assert.equal(direct("http://11.1.2.3/", "10.0.0.0/8"), false);
  assert.equal(direct("http://[::1]:9/", "::1"), true);
  assert.equal(direct("http://127.0.0.1/", "localhost, 127.0.0.1"), true);
  assert.equal(direct("https://anything.example/", "*"), true);
  assert.equal(direct("https://relay.example/", "bad/xx,  ,other.example"), false);
  assert.equal(proxyFor("https://example.com/", env("example.com")), null);
  assert.equal(proxyFor("https://relay.example/", env("example.com")).host, "p:1");
});

test("fetchVia: a request goes through the proxy's tunnel, with method, headers and body", async () => {
  const proxy = await startProxy();
  const target = await startTarget((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => res.writeHead(201, { "Content-Type": "application/json", "X-Seen": req.headers["x-test"] || "" }).end(JSON.stringify({ method: req.method, body })));
  });
  try {
    const res = await fetchVia(proxy.url, new URL("/thing", target.base), { method: "POST", headers: { "X-Test": "yes" }, body: "a=1" });
    assert.equal(res.status, 201);
    assert.equal(res.ok, true);
    assert.equal(res.headers.get("x-seen"), "yes");
    assert.deepEqual(await res.json(), { method: "POST", body: "a=1" });
    assert.deepEqual(proxy.asked.map((a) => a.target), [new URL(target.base).host]);
  } finally {
    await target.close();
    await proxy.close();
  }
});

test("fetchVia: follows redirects unless told not to, and turns a POST into a GET on 303", async () => {
  const proxy = await startProxy();
  const target = await startTarget((req, res) => {
    if (req.url === "/old") return res.writeHead(303, { Location: "/new" }).end();
    res.writeHead(200).end(`${req.method} ${req.url}`);
  });
  try {
    const followed = await fetchVia(proxy.url, `${target.base}/old`, { method: "POST", body: "x" });
    assert.equal(await followed.text(), "GET /new");
    const manual = await fetchVia(proxy.url, `${target.base}/old`, { redirect: "manual" });
    assert.equal(manual.status, 303);
    assert.equal(manual.headers.get("location"), "/new");
  } finally {
    await target.close();
    await proxy.close();
  }
});

test("fetchVia: a proxy that refuses fails the request without naming its credentials", async () => {
  const proxy = await startProxy({ auth: "Basic " + Buffer.from("me:right").toString("base64") });
  const target = await startTarget((_req, res) => res.writeHead(200).end("ok"));
  try {
    const wrong = new URL(proxy.url);
    wrong.username = "me";
    wrong.password = "s3cret";
    await assert.rejects(fetchVia(wrong, target.base), (err) => !String(err.message).includes("s3cret") && !String(err.cause?.message ?? "").includes("s3cret"));
    const right = new URL(proxy.url);
    right.username = "me";
    right.password = "right";
    assert.equal(await (await fetchVia(right, target.base)).text(), "ok");
  } finally {
    await target.close();
    await proxy.close();
  }
});

test("fetchVia: a signal that is already aborted stops the request", async () => {
  const proxy = await startProxy();
  const target = await startTarget((_req, res) => res.writeHead(200).end("ok"));
  try {
    await assert.rejects(fetchVia(proxy.url, target.base, { signal: AbortSignal.abort() }));
  } finally {
    await target.close();
    await proxy.close();
  }
});

test("tunnelAgent: the ws client connects through the proxy", async () => {
  const proxy = await startProxy();
  const target = await startTarget((_req, res) => res.writeHead(404).end());
  const wss = new WebSocketServer({ server: target.server });
  wss.on("connection", (sock, req) => sock.send(`hello ${req.headers["x-coffeehouse-name"]}`));
  try {
    const url = `${target.base.replace("http:", "ws:")}/rooms/r/ws`;
    const ws = new WebSocket(url, { headers: { "X-Coffeehouse-Name": "Ada" }, agent: tunnelAgent(proxy.url, "ws:") });
    const got = await new Promise((resolve, reject) => {
      ws.on("message", (m) => resolve(String(m)));
      ws.on("error", reject);
    });
    ws.close();
    assert.equal(got, "hello Ada");
    assert.equal(proxy.asked.length, 1);
  } finally {
    wss.close();
    await target.close();
    await proxy.close();
  }
});

test("tunnelAgent: a refused tunnel is an error the ws client reports", async () => {
  const proxy = await startProxy({ refuse: ["127.0.0.1"] });
  try {
    const ws = new WebSocket("ws://127.0.0.1:9/x", { agent: tunnelAgent(proxy.url, "ws:") });
    const err = await new Promise((resolve) => ws.on("error", resolve));
    assert.match(err.message, /refused to connect to 127\.0\.0\.1:9 \(HTTP 403\)/);
  } finally {
    await proxy.close();
  }
});
