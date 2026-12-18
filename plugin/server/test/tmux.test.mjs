import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { TRUST_QUESTION, killSession, listSessions, paneText, sessionAlive, sessionVar, sessionWith, killSessionById, startSession, tmuxAvailable, withSocket } from "../src/tmux.mjs";

const recorder = (answer = () => ({ code: 0, stdout: "", stderr: "" })) => {
  const calls = [];
  const runner = (cmd, args) => {
    calls.push([cmd, ...args]);
    return answer(cmd, args);
  };
  return { calls, runner };
};

test("every call goes to Coffeehouse's own tmux server", () => {
  const { calls, runner } = recorder();
  tmuxAvailable(runner);
  startSession({ name: "n", cwd: "/w", argv: ["x"], env: {} }, runner);
  sessionAlive("n", runner);
  paneText("n", runner);
  killSession("n", runner);
  assert.equal(calls.length, 5);
  assert.deepEqual(calls[0], ["tmux", "-V"]);
  for (const c of calls.slice(1)) assert.deepEqual(c.slice(0, 3), ["tmux", "-L", "coffeehouse"]);
});

test("startSession is one new-session with cwd, one -e per env entry and the argv after --", () => {
  const { calls, runner } = recorder();
  const said = startSession({ name: "n", cwd: "/w", argv: ["claude", "-p", "a b"], env: { A: "1", B: "two words" } }, runner);
  assert.equal(said, "started");
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], ["tmux", "-L", "coffeehouse", "new-session", "-d", "-s", "n", "-c", "/w", "-e", "A=1", "-e", "B=two words", "--", "claude", "-p", "a b"]);
});

test("a duplicate session is 'exists', any other failure is an error", () => {
  const dup = recorder(() => ({ code: 1, stdout: "", stderr: "duplicate session: n" }));
  assert.equal(startSession({ name: "n", cwd: "/w", argv: ["x"] }, dup.runner), "exists");
  const bad = recorder(() => ({ code: 1, stdout: "", stderr: "no server" }));
  assert.deepEqual(startSession({ name: "n", cwd: "/w", argv: ["x"] }, bad.runner), { error: "no server" });
});

test("sessionAlive, paneText and killSession", () => {
  assert.equal(sessionAlive("n", recorder(() => ({ code: 0, stdout: "", stderr: "" })).runner), true);
  assert.equal(sessionAlive("n", recorder(() => ({ code: 1, stdout: "", stderr: "" })).runner), false);
  const ok = recorder(() => ({ code: 0, stdout: "hello\n", stderr: "" }));
  assert.equal(paneText("n", ok.runner), "hello\n");
  assert.deepEqual(ok.calls[0], ["tmux", "-L", "coffeehouse", "capture-pane", "-p", "-t", "=n:"]);
  assert.equal(paneText("n", recorder(() => ({ code: 1, stdout: "x", stderr: "" })).runner), "");
  const k = recorder();
  killSession("n", k.runner);
  assert.deepEqual(k.calls[0], ["tmux", "-L", "coffeehouse", "kill-session", "-t", "=n"]);
});

test("a runner that throws is a failure, not a crash", () => {
  const boom = () => { throw new Error("spawn"); };
  assert.equal(tmuxAvailable(boom), false);
  assert.equal(sessionAlive("n", boom), false);
  assert.equal(paneText("n", boom), "");
  assert.deepEqual(startSession({ name: "n", cwd: "/w", argv: ["x"] }, boom), { error: "spawn" });
});

test("the trust question is recognised", () => {
  assert.ok(TRUST_QUESTION.test("Do you trust this folder?"));
});

test("tmuxAvailable needs tmux 3.2 or newer, and takes an unreadable version as new enough", () => {
  const v = (out) => tmuxAvailable(() => ({ code: 0, stdout: out, stderr: "" }));
  assert.equal(v("tmux 3.4\n"), true);
  assert.equal(v("tmux next-3.5\n"), true);
  assert.equal(v("tmux 3.3a\n"), true);
  assert.equal(v("tmux 3.2\n"), true);
  assert.equal(v("tmux 3.1c\n"), false);
  assert.equal(v("tmux 2.9\n"), false);
  assert.equal(v("tmux master\n"), true);
  assert.equal(tmuxAvailable(() => ({ code: 1, stdout: "", stderr: "" })), false);
});

// Real sessions run on a tmux server of the test's own, never Coffeehouse's.
const socket = `coffeehouse-test-${process.pid}`;
const real = withSocket(socket);
const sleeper = (name) => startSession({ name, cwd: "/tmp", argv: ["sh", "-c", "echo pane-of-" + name + "; sleep 30"], env: { X: "1" } }, real);

test("real tmux: start, exists, kill", { skip: !tmuxAvailable() }, () => {
  const name = "review-a";
  try {
    assert.equal(sleeper(name), "started");
    assert.equal(sessionAlive(name, real), true);
    assert.equal(sleeper(name), "exists");
    assert.equal(sessionVar(name, "X", real), "1");
    assert.equal(sessionVar(name, "Y", real), null);
    const found = sessionWith(name, "X", real);
    assert.match(found.sid, /^\$\d+$/);
    assert.equal(found.value, "1");
    assert.equal(sessionWith(name, "Y", real).value, null);
    assert.equal(sessionWith("review-", "X", real), null, "never a name it only starts with");
    killSessionById(found.sid, real);
    assert.equal(sessionAlive(name, real), false);
    assert.equal(sleeper(name), "started");
    killSession(name, real);
    assert.equal(sessionAlive(name, real), false);
  } finally {
    spawnSync("tmux", ["-L", socket, "kill-server"]);
  }
});

test("real tmux: a name is never taken for another that starts with it", { skip: !tmuxAvailable() }, () => {
  try {
    assert.equal(sleeper("review-x-10"), "started");
    assert.equal(sessionAlive("review-x-1", real), false);
    assert.equal(paneText("review-x-1", real), "");
    assert.equal(sleeper("review-x-1"), "started");
    killSession("review-x-1", real);
    assert.equal(sessionAlive("review-x-1", real), false);
    assert.equal(sessionAlive("review-x-10", real), true);
    killSession("review-x-2", real);
    killSession("review-x-1", real);
    assert.equal(sessionAlive("review-x-10", real), true);
    for (let i = 0; i < 20 && !paneText("review-x-10", real).includes("pane-of-review-x-10"); i++) spawnSync("sleep", ["0.1"]);
    assert.match(paneText("review-x-10", real), /pane-of-review-x-10/);
  } finally {
    spawnSync("tmux", ["-L", socket, "kill-server"]);
  }
});

test("listSessions names the sessions on Coffeehouse's own server, and none when it isn't running", () => {
  const { calls, runner } = recorder(() => ({ code: 0, stdout: "coffeehouse-review-acme-app-1\nwork\n\n", stderr: "" }));
  assert.deepEqual(listSessions(runner), ["coffeehouse-review-acme-app-1", "work"]);
  assert.deepEqual(calls[0], ["tmux", "-L", "coffeehouse", "ls", "-F", "#S"]);
  const none = recorder(() => ({ code: 1, stdout: "", stderr: "no server running on /tmp/tmux-501/coffeehouse" }));
  assert.deepEqual(listSessions(none.runner), []);
});

test("sessionVar reads what a session was started with, exactly by name", () => {
  const { calls, runner } = recorder(() => ({ code: 0, stdout: "COFFEEHOUSE_REVIEW_ID=abc\n", stderr: "" }));
  assert.equal(sessionVar("n", "COFFEEHOUSE_REVIEW_ID", runner), "abc");
  assert.deepEqual(calls[0], ["tmux", "-L", "coffeehouse", "show-environment", "-t", "=n", "COFFEEHOUSE_REVIEW_ID"]);
  assert.equal(sessionVar("n", "X", recorder(() => ({ code: 1, stdout: "", stderr: "unknown variable: X" })).runner), null);
  assert.equal(sessionVar("n", "X", recorder(() => ({ code: 0, stdout: "-X\n", stderr: "" })).runner), null, "removed");
});

test("sessionWith reads the id, then the variable through it; killSessionById takes only an id", () => {
  const { calls, runner } = recorder((cmd, args) => (args.includes("display-message") ? { code: 0, stdout: "$7\n", stderr: "" } : { code: 0, stdout: "V=x\n", stderr: "" }));
  assert.deepEqual(sessionWith("n", "V", runner), { sid: "$7", value: "x" });
  assert.deepEqual(calls[0], ["tmux", "-L", "coffeehouse", "display-message", "-p", "-t", "=n:", "#{session_id}"]);
  assert.deepEqual(calls[1], ["tmux", "-L", "coffeehouse", "show-environment", "-t", "$7", "V"]);
  assert.equal(sessionWith("n", "V", recorder(() => ({ code: 0, stdout: "\n", stderr: "" })).runner), null, "no such session");
  const kill = recorder();
  killSessionById("$7", kill.runner);
  killSessionById("n", kill.runner);
  assert.deepEqual(kill.calls, [["tmux", "-L", "coffeehouse", "kill-session", "-t", "$7"]]);
});
