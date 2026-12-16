// Whether the repo a folder is in is public: whether someone who isn't signed
// in can read it. Asked because a coffeehouse listed under a repo is offered
// to anyone with a clone of it (see repo.mjs), and where the repo is public
// that can be a stranger, whose questions auto must not answer (mode.mjs).
//
// Each git remote is asked what `git clone` asks first, at the repo's own
// host, with no credential and no cookie: git's own answer means anyone can
// read it, "sign in" (401) means they can't. GitHub, GitLab, Bitbucket and
// Codeberg all answer so. Anything else (no answer, another status, a
// redirect to another host, a host that has git over SSH only) leaves it
// unknown, and unknown is treated as public. Every remote counts, not only
// origin: a private copy of a public project has the same first commit, so it
// is listed where the project's clones look. Nothing is sent anywhere but to
// those hosts, and a name or a password in a remote's address is left out.
//
// Only the session's server asks (server.mjs), in the background; everything
// else reads the answer it kept with the coffeehouse.

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";

const FILE = "repo-public.json";
const ASK_MS = 5000;
const MAX_REMOTES = 10;
const MAX_REDIRECTS = 3;
// An answer is asked for again after an hour, so a repo made public is
// noticed, and after five minutes when there was none.
const AGAIN_MS = 60 * 60 * 1000;
const RETRY_MS = 5 * 60 * 1000;
// An answer holds through a host that can't be reached for at most a day.
const HOLDS_MS = 24 * 60 * 60 * 1000;
const GIT_ANSWER = "application/x-git-upload-pack-advertisement";

const run = (cmd, args) =>
  new Promise((resolve, reject) => execFile(cmd, args, { encoding: "utf8", timeout: 3000 }, (err, out) => (err ? reject(err) : resolve(out))));

// The host an SSH address means, through the person's own SSH settings: an
// alias ("github-work"), or GitHub's and others' SSH over port 443.
async function sshHost(host) {
  if (!/^[A-Za-z0-9][\w.-]*$/.test(host)) return null;
  let real = host;
  try {
    real = /^hostname (\S+)$/m.exec(await run("ssh", ["-G", host]))?.[1] ?? host;
  } catch {}
  return real.replace(/^(?:alt)?ssh\./, "");
}

// Where a remote is read over the web, with no user, password or SSH port:
// a URL, null for one on this computer (nobody else's), undefined for one
// that can't be told.
export async function webAddress(remote) {
  const isWindowsPath = /^[A-Za-z]:[\\/]/.test(remote);
  const scp = isWindowsPath || remote.includes("://") ? null : /^(?:[^@/:\s]+@)?([^/:\s]+):(?!:)(.+)$/.exec(remote);
  let at;
  if (scp) at = { ssh: true, host: scp[1], path: scp[2] };
  else {
    let url;
    try {
      url = new URL(remote);
    } catch {
      return remote.includes("::") ? undefined : null;
    }
    if (isWindowsPath || url.protocol === "file:") return null;
    if (!["https:", "http:", "ssh:", "git+ssh:", "git:"].includes(url.protocol) || !url.hostname) return undefined;
    if (/^https?:$/.test(url.protocol)) return new URL(`${url.protocol}//${url.host}${url.pathname}`);
    at = { ssh: url.protocol !== "git:", host: url.hostname, path: url.pathname };
  }
  const host = at.ssh ? await sshHost(at.host) : at.host;
  try {
    return host ? new URL(`https://${host}/${at.path.replace(/^\/+/, "").split(/[?#]/)[0]}`) : undefined;
  } catch {
    return undefined;
  }
}

// { public: true | false | null, why? }, why for null alone.
async function askHost(address, fetchImpl) {
  const unknown = (what) => ({ public: null, why: `${address.host} ${what}` });
  let url = new URL(address);
  url.pathname = `${url.pathname.replace(/\/+$/, "")}/info/refs`;
  url.search = "?service=git-upload-pack";
  try {
    for (let i = 0; i <= MAX_REDIRECTS; i++) {
      const res = await fetchImpl(url, { redirect: "manual", credentials: "omit", signal: AbortSignal.timeout(ASK_MS) });
      await res.body?.cancel().catch(() => {});
      if (res.status === 401) return { public: false };
      if (res.status === 200) return (res.headers.get("content-type") ?? "").startsWith(GIT_ANSWER) ? { public: true } : unknown("didn't answer as a git host");
      if (![301, 302, 303, 307, 308].includes(res.status)) return unknown(`answered ${res.status}`);
      const next = new URL(res.headers.get("location") ?? "", url);
      if (next.host !== address.host || !/^https?:$/.test(next.protocol)) return unknown("sent the question to another host");
      url = next;
    }
    return unknown("kept redirecting");
  } catch {
    return unknown("couldn't be reached");
  }
}

async function remotesOf(dir) {
  const out = await run("git", ["-C", dir, "remote", "-v"]);
  return [...new Set([...out.matchAll(/^\S+\t(.+?) \((?:fetch|push)\)/gm)].map((m) => m[1]))].sort();
}

async function look(dir, fetchImpl) {
  let remotes;
  try {
    remotes = await remotesOf(dir);
  } catch {
    return { key: null, public: null, why: "git couldn't list where this repo is kept" };
  }
  const key = createHash("sha256").update(remotes.join("\n")).digest("base64url");
  if (remotes.length > MAX_REMOTES) return { key, public: null, why: "this repo has too many remotes to check" };
  // No remote, or only folders on this computer: there is nothing to clone.
  const answers = await Promise.all(
    remotes.map(async (remote) => {
      const address = await webAddress(remote);
      if (address === null) return { public: false };
      return address ? askHost(address, fetchImpl) : { public: null, why: "one of its remotes has an address Coffeehouse can't check" };
    }),
  );
  const decides = answers.find((a) => a.public === true) ?? answers.find((a) => a.public === null) ?? { public: false };
  return { key, ...decides };
}

// Asks again when it's due, and keeps the answer with the coffeehouse.
export async function checkRepoPublic(house, { fetchImpl = fetch, now = Date.now() } = {}) {
  const was = house.readJson(FILE, null);
  const since = now - (was?.tried ?? 0);
  if (was && since >= 0 && since < (was.missed || was.public === null ? RETRY_MS : AGAIN_MS)) return;
  const found = await look(house.projectDir, fetchImpl);
  const holds = found.public === null && typeof was?.public === "boolean" && was.key === found.key && now - was.at < HOLDS_MS;
  house.writeJson(FILE, holds ? { ...was, tried: now, missed: true } : { ...found, at: now, tried: now });
}

// The answer kept: { public: true | false | null, why? }.
export function repoPublic(house, now = Date.now()) {
  const kept = house.readJson(FILE, null);
  if (!kept) return { public: null, why: "it hasn't been checked yet" };
  if (typeof kept.public === "boolean" && now >= kept.at && now - kept.at < HOLDS_MS) return { public: kept.public };
  return { public: null, why: typeof kept.why === "string" ? kept.why : "it hasn't been checked for a day" };
}
