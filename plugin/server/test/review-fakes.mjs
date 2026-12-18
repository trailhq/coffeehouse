// What the review-runs and review-runner tests share: a home in a room, review
// requests, and a tmux, gh and checkout that never leave the test.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { newKey } from "../src/crypto.mjs";
import { takeReview as take, takeReviews as takeAll } from "../src/review-runs.mjs";
import { Store, updateSettings } from "../src/store.mjs";

export const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
export const COMMIT = "a".repeat(40);
export const COMMIT_B = "b".repeat(40);
export const pr = (n) => `https://github.com/acme/app/pull/${n}`;
export const LOGIN = "sam";
const ID_VAR = "COFFEEHOUSE_REVIEW_SESSION";

export function setup({ mode = "auto", home = tmp("coffeehouse-runs-home-") } = {}) {
  const folder = tmp("coffeehouse-runs-proj-");
  const store = new Store(home, folder);
  store.saveRoom({ relayUrl: "http://127.0.0.1:9", room: "r1", token: "t", key: newKey(), name: "Sam", member: "m".repeat(43) });
  updateSettings(home, { mode, modeAt: 1, autoAnswer: mode === "auto" });
  return { home, folder, store };
}
export const request = (store, seq, n = seq, extra = {}) =>
  store.appendMessage({ seq, ts: Date.now() - 60_000 + seq, from: "Anay", kind: "ask", body: `Please review ${n}`, to: ["Sam"], review: { pr: pr(n), commit: COMMIT, kind: "request" }, ...extra });

// Never the real tmux: clean-up lists and kills sessions through this.
export const noTmux = () => ({ code: 1, stdout: "", stderr: "no server running" });
export const takeReview = (store, now = Date.now(), opts = {}) => take(store, now, { tmux: noTmux, ...opts });
export const takeReviews = (store, now = Date.now(), opts = {}) => takeAll(store, now, { tmux: noTmux, ...opts });

export const posted = (n, id = 99) => ({ html_url: `https://github.com/acme/app/pull/${n}#pullrequestreview-${id}`, id });
export const review = (commit = COMMIT, body = "Looks fine to me.") => JSON.stringify({ skill: "my-review", verdict: "looks good", body, comments: [], commit });

// A tmux that keeps sessions in memory. `script(name, polls, session)` runs
// each time a session's id is read (what the runner does once a poll), so a
// test can write the result file, change the pane or end the session after
// so many polls.
export function fakeTmux(script = () => {}, { list = null } = {}) {
  const sessions = new Map();
  const calls = [];
  const killedNames = [];
  let next = 0;
  // A target by exact name (=name, =name:) or by tmux's id ($N).
  const nameOf = (t) => (t.startsWith("$") ? [...sessions].find(([, s]) => s.sid === t)?.[0] : t.replace(/^=/, "").replace(/:$/, ""));
  const runner = (cmd, args) => {
    const a = args.slice(2);
    calls.push(a);
    const target = nameOf(a[a.indexOf("-t") + 1] ?? "");
    if (a[0] === "new-session") {
      const name = a[a.indexOf("-s") + 1];
      if (sessions.has(name)) return { code: 1, stdout: "", stderr: `duplicate session: ${name}` };
      const env = Object.fromEntries(a.filter((x, i) => a[i - 1] === "-e").map((e) => [e.slice(0, e.indexOf("=")), e.slice(e.indexOf("=") + 1)]));
      sessions.set(name, { sid: `$${next++}`, polls: 0, pane: "", argv: a.slice(a.indexOf("--") + 1), cwd: a[a.indexOf("-c") + 1], env });
      return { code: 0, stdout: "", stderr: "" };
    }
    if (a[0] === "has-session") return { code: sessions.has(target) ? 0 : 1, stdout: "", stderr: "" };
    // As tmux does: nothing printed, and success, for a name it doesn't have.
    if (a[0] === "display-message") return { code: 0, stdout: `${sessions.get(target)?.sid ?? ""}\n`, stderr: "" };
    if (a[0] === "show-environment") {
      const s = sessions.get(target);
      if (!s) return { code: 1, stdout: "", stderr: "no such session" };
      s.polls++;
      script(target, s.polls, s, sessions);
      const v = sessions.get(target)?.env?.[a.at(-1)];
      return v === undefined ? { code: 1, stdout: "", stderr: "unknown variable" } : { code: 0, stdout: `${a.at(-1)}=${v}\n`, stderr: "" };
    }
    if (a[0] === "capture-pane") return sessions.has(target) ? { code: 0, stdout: sessions.get(target).pane, stderr: "" } : { code: 1, stdout: "", stderr: "" };
    if (a[0] === "kill-session") {
      if (target) killedNames.push(target);
      sessions.delete(target);
      return { code: 0, stdout: "", stderr: "" };
    }
    if (a[0] === "ls") return { code: 0, stdout: (list ?? [...sessions.keys()]).join("\n"), stderr: "" };
    return { code: 1, stdout: "", stderr: "unknown" };
  };
  // A session already there, started with `id` (a run's sessionId, or another's).
  const add = (name, id) => sessions.set(name, { sid: `$${next++}`, polls: 0, pane: "", env: { [ID_VAR]: id } });
  return { runner, sessions, calls, add, started: () => calls.filter((c) => c[0] === "new-session").length, killed: () => [...killedNames], kills: () => calls.filter((c) => c[0] === "kill-session").map((c) => c[c.indexOf("-t") + 1]) };
}

// A gh that answers what the runner asks: the pull request's head, who is
// signed in, its reviews, and a POST of a new one.
export function fakeGh({ head = COMMIT, reviews = [], headFails = false } = {}) {
  const posts = [];
  const runner = async (cmd, args, input) => {
    if (args[0] === "pr" && args[1] === "view") return headFails ? { code: 1, stdout: "", stderr: "HTTP 502" } : { code: 0, stdout: JSON.stringify({ headRefOid: head, headRefName: "b", baseRefName: "main" }), stderr: "" };
    if (args[0] === "api" && args[1] === "user") return { code: 0, stdout: `${LOGIN}\n`, stderr: "" };
    if (args[0] === "api" && args.includes("--input")) {
      posts.push(JSON.parse(input));
      return { code: 0, stdout: JSON.stringify(posted(/pulls\/(\d+)/.exec(args[1])[1])), stderr: "" };
    }
    if (args[0] === "api" && /\/reviews$/.test(args[1])) return { code: 0, stdout: JSON.stringify([reviews]), stderr: "" };
    return { code: 1, stdout: "", stderr: "unexpected" };
  };
  return { runner, posts };
}

export const fakeCheckout = () => async () => ({ dir: tmp("coffeehouse-runs-copy-"), from: "f".repeat(40), files: "" });

export const deps = (tmux, gh, extra = {}) => ({ claude: "claude", tmux: tmux.runner, gh: gh.runner, checkout: fakeCheckout(), configDir: tmp("coffeehouse-runs-config-"), pollMs: 10, ...extra });
export const writeResult = (run, text = review(run.commit)) => {
  fs.mkdirSync(path.dirname(run.resultFile), { recursive: true });
  fs.writeFileSync(run.resultFile, text);
};
