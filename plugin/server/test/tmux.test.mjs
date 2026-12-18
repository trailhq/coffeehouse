import { test } from "node:test";
import assert from "node:assert/strict";
import { TRUST_QUESTION, killSession, paneText, sessionAlive, startSession, tmuxAvailable } from "../src/tmux.mjs";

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
  assert.deepEqual(ok.calls[0], ["tmux", "-L", "coffeehouse", "capture-pane", "-p", "-t", "n"]);
  assert.equal(paneText("n", recorder(() => ({ code: 1, stdout: "x", stderr: "" })).runner), "");
  const k = recorder();
  killSession("n", k.runner);
  assert.deepEqual(k.calls[0], ["tmux", "-L", "coffeehouse", "kill-session", "-t", "n"]);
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

test("real tmux: start, exists, kill", { skip: !tmuxAvailable() }, () => {
  const name = `coffeehouse-test-${process.pid}`;
  try {
    assert.equal(startSession({ name, cwd: "/tmp", argv: ["sleep", "30"], env: { X: "1" } }), "started");
    assert.equal(sessionAlive(name), true);
    assert.equal(startSession({ name, cwd: "/tmp", argv: ["sleep", "30"] }), "exists");
  } finally {
    killSession(name);
  }
  assert.equal(sessionAlive(name), false);
});
