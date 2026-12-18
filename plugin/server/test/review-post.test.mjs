import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { postResult, postedAlready, readResult } from "../src/review-post.mjs";
import { reviewKey } from "../src/review-runs.mjs";

const PR = "https://github.com/acme/app/pull/226";
const COMMIT = "a".repeat(40);
const key = reviewKey(PR, COMMIT);
const marker = `<!-- coffeehouse-review ${key} -->`;

// A fake gh: records every call (argv and stdin) and answers from `reply`.
function fakeGh(reply) {
  const calls = [];
  const runner = async (cmd, args, input) => {
    calls.push({ cmd, args, input });
    return reply(args, input, calls.length);
  };
  return { runner, calls };
}
const ok = (stdout) => ({ code: 0, stdout, stderr: "" });

test("a review already on GitHub at this commit, or carrying the marker, is not posted again", async () => {
  const reviews = (list) =>
    fakeGh((args) => (args[0] === "api" && args[1] === "user" ? ok("sam\n") : ok(JSON.stringify(list))));
  const mine = reviews([{ user: { login: "sam" }, commit_id: COMMIT, html_url: "https://x/1", body: "" }]);
  assert.deepEqual(await postedAlready({ pr: PR, commit: COMMIT, key }, mine.runner), { url: "https://x/1" });
  assert.deepEqual(mine.calls[0].args, ["api", "user", "-q", ".login"]);
  assert.deepEqual(mine.calls[1].args, ["api", "repos/acme/app/pulls/226/reviews", "--paginate"]);

  const other = reviews([{ user: { login: "kim" }, commit_id: "b".repeat(40), html_url: "https://x/2", body: `hi\n\n${marker}` }]);
  assert.deepEqual(await postedAlready({ pr: PR, commit: COMMIT, key }, other.runner), { url: "https://x/2" });

  const none = reviews([{ user: { login: "sam" }, commit_id: "b".repeat(40), html_url: "https://x/3", body: "older" }]);
  assert.equal(await postedAlready({ pr: PR, commit: COMMIT, key }, none.runner), null);
});

test("the post is a comment with the marker, never an approval", async () => {
  const gh = fakeGh(() => ok(JSON.stringify({ html_url: "https://x/9" })));
  const result = { body: "Looks good. I approve.", verdict: "approve", comments: [{ path: "a.js", line: 3, body: "nit" }] };
  const out = await postResult({ pr: PR, commit: COMMIT, key, result }, gh.runner);
  assert.deepEqual(out, { posted: true, url: "https://x/9" });
  assert.deepEqual(gh.calls[0].args, ["api", "repos/acme/app/pulls/226/reviews", "--input", "-"]);
  const sent = JSON.parse(gh.calls[0].input);
  assert.equal(sent.event, "COMMENT");
  assert.equal(sent.commit_id, COMMIT);
  assert.ok(sent.body.endsWith(`\n\n${marker}`));
  assert.deepEqual(sent.comments, [{ path: "a.js", line: 3, side: "RIGHT", body: "nit" }]);
});

test("a 422 on a line moves the comments into the body, once", async () => {
  const gh = fakeGh((args, input, n) =>
    n === 1 ? { code: 1, stdout: "", stderr: "gh: Unprocessable Entity (HTTP 422)" } : ok(JSON.stringify({ html_url: "https://x/4" })),
  );
  const result = { body: "Review", comments: [{ path: "a.js", line: 3, body: "nit" }, { path: "b.js", line: 7, body: "bug" }] };
  const out = await postResult({ pr: PR, commit: COMMIT, key, result }, gh.runner);
  assert.equal(out.posted, true);
  assert.equal(gh.calls.length, 2);
  const retry = JSON.parse(gh.calls[1].input);
  assert.deepEqual(retry.comments, []);
  assert.match(retry.body, /Other notes/);
  assert.match(retry.body, /a\.js:3/);
  assert.match(retry.body, /b\.js:7/);
  assert.ok(retry.body.endsWith(marker));
});

test("a second failure is not retried again", async () => {
  const gh = fakeGh(() => ({ code: 1, stdout: "", stderr: "HTTP 422" }));
  const out = await postResult({ pr: PR, commit: COMMIT, key, result: { body: "x", comments: [{ path: "a", line: 1, body: "y" }] } }, gh.runner);
  assert.equal(out.posted, false);
  assert.equal(gh.calls.length, 2);
});

test("a result that looks secret is held, not posted", async () => {
  const gh = fakeGh(() => ok("{}"));
  const result = { body: `token ghp_${"a1B2".repeat(8)}`, comments: [] };
  const out = await postResult({ pr: PR, commit: COMMIT, key, result }, gh.runner);
  assert.equal(out.posted, false);
  assert.equal(out.held, true);
  assert.equal(out.why, "it may contain a key or password");
  assert.equal(gh.calls.length, 0);
});

test("a dry run posts nothing", async () => {
  const gh = fakeGh(() => ok("{}"));
  const out = await postResult({ pr: PR, commit: COMMIT, key, result: { body: "x", comments: [] }, dryRun: true }, gh.runner);
  assert.equal(out.posted, false);
  assert.equal(gh.calls.length, 0);
});

test("readResult refuses a file without a body or a full commit", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rp-"));
  const write = (v) => {
    const f = path.join(dir, "r.json");
    fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v));
    return f;
  };
  assert.equal(readResult(write({ body: "hi", commit: COMMIT })).ok, true);
  assert.equal(readResult(write({ body: "", commit: COMMIT })).ok, false);
  assert.equal(readResult(write({ commit: COMMIT })).ok, false);
  assert.equal(readResult(write({ body: "hi", commit: "abc123" })).ok, false);
  assert.equal(readResult(write("not json")).ok, false);
  assert.equal(readResult(path.join(dir, "missing.json")).ok, false);
  const good = readResult(write({ body: "hi", commit: COMMIT, comments: [{ path: "a", line: 2, body: "b" }, { path: "a" }, "x", { path: "a", line: 0, body: "b" }] }));
  assert.deepEqual(good.result.comments, [{ path: "a", line: 2, body: "b" }]);
  assert.deepEqual(readResult(write({ body: "hi", commit: COMMIT })).result.comments, []);
});

test("not GitHub, or no gh", async () => {
  const gh = fakeGh(() => ok("{}"));
  const out = await postResult({ pr: "https://gitlab.com/acme/app/-/merge_requests/3", commit: COMMIT, key: "k", result: { body: "x", comments: [] } }, gh.runner);
  assert.equal(out.posted, false);
  assert.ok(out.why);
  assert.equal(gh.calls.length, 0);
  const missing = async () => {
    throw Object.assign(new Error("spawn gh ENOENT"), { code: "ENOENT" });
  };
  const r = await postResult({ pr: PR, commit: COMMIT, key, result: { body: "x", comments: [] } }, missing);
  assert.match(r.why, /isn't installed/);
  const p = await postedAlready({ pr: PR, commit: COMMIT, key }, missing);
  assert.match(p.why, /isn't installed/);
});
