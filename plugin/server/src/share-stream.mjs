// A live shared session's work, sent to its room as it happens: everyone in
// the share sees the session work, the host's own turns and a visitor's
// alike (decided by Anay, 2026-12-21: "that's what we call collaborate").
//
// The local server reads the shared session's transcript, the one it was
// shared from and no other, makes it fit to share exactly as the page is
// (snapshot.mjs: reminders, secrets, invites and Coffeehouse's own steps
// out; commands and outputs cut short), and sends the entries that are new
// as a message of its own kind, work ({ entries, end?, stop? }), which an
// older plugin drops. At most one every five seconds, and one at each turn's
// end, when the page is brought up to date too. What was sent is kept in the
// share's record (stream), so nothing goes twice across restarts.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { keepPublishes } from "./artifact-keep.mjs";
import { PAGE_FILE, noteAnswered, withoutEmails } from "./live-share.mjs";
import { looksSecret } from "./mode.mjs";
import { sealSnapshot } from "./share.mjs";
import { buildSnapshot } from "./snapshot.mjs";
import { WORK, updateShare } from "./store.mjs";

export const WORK_EVERY_MS = 5000;
// A room holds 10,000 messages (relay protocol.js): the stream stops short of
// that, so answers and the closing line still fit.
export const WORK_STOP_AT = 8000;
// The relay takes 64 KB of sealed payload a message; a body this size in
// bytes stays under it once sealed.
export const WORK_MAX_CHARS = 40_000;
// The relay keeps a page of 1.9 MB, sealed (relay index.js, MAX_SNAPSHOT).
const PAGE_TRIES = 8;

const bytes = (s) => Buffer.byteLength(s, "utf8");
const CUT = "\n… (cut: too long to send)";

// One entry small enough to send on its own.
function fit(entry) {
  if (bytes(JSON.stringify({ entries: [entry] })) <= WORK_MAX_CHARS) return entry;
  const out = { ...entry };
  for (const k of ["text", "result"]) if (typeof out[k] === "string") out[k] = out[k].slice(0, WORK_MAX_CHARS / 8) + CUT;
  if (out.input) out.input = Object.fromEntries(Object.entries(out.input).map(([k, v]) => [k, typeof v === "string" ? v.slice(0, 2000) : v]));
  return out;
}

// Entries in bodies each under the relay's size.
function chunk(entries) {
  const out = [];
  let now = [];
  for (const e of entries) {
    if (now.length && bytes(JSON.stringify({ entries: [...now, e], end: true })) > WORK_MAX_CHARS) {
      out.push(now);
      now = [];
    }
    now.push(e);
  }
  if (now.length || !out.length) out.push(now);
  return out;
}

// What to send now, from the whole session's entries: { bodies, stream,
// upload }. `stream`: { sent, sentAt, turns, stopped? } as kept; `turns`:
// how many turns the session has ended so far; `roomSeq`: the room's latest
// message number. Pure.
export function nextWork({ entries, stream, now, turns, roomSeq }) {
  const s = { sent: 0, sentAt: 0, turns: 0, ...stream };
  const none = { bodies: [], stream: s, upload: false };
  if (s.stopped) return none;
  if (roomSeq >= WORK_STOP_AT) return { bodies: [JSON.stringify({ entries: [], stop: "full" })], stream: { ...s, stopped: true, turns }, upload: false };
  const ended = turns > s.turns;
  let ready = entries.slice(s.sent);
  // A step whose output hasn't come yet waits for it, unless the turn is
  // over. One that published something has had its answer.
  if (!ended) {
    let k = ready.length;
    while (k > 0 && ready[k - 1].kind === "tool" && ready[k - 1].result === undefined && ready[k - 1].error !== true && !ready[k - 1].artifact) k--;
    ready = ready.slice(0, k);
  }
  if (!ended && (!ready.length || now - s.sentAt < WORK_EVERY_MS)) return none;
  const parts = chunk(ready.map(fit));
  const bodies = parts.map((p, i) => JSON.stringify({ entries: p, ...(ended && i === parts.length - 1 && { end: true }) }));
  return { bodies, stream: { ...s, sent: s.sent + ready.length, sentAt: now, turns }, upload: ended };
}

// How many turns a transcript has ended: Claude Code writes a turn_duration
// line at the end of each.
const TURN_END = /"subtype"\s*:\s*"turn_duration"/;
const turnsIn = (lines) => lines.filter((l) => TURN_END.test(l) && /"type"\s*:\s*"system"/.test(l)).length;
export const countTurns = (text) => turnsIn(String(text).split("\n"));

// The page as it was shared, with what the session did since, sealed with
// the link's key. Past the relay's cap, the newest whole turns that fit, after
// a line saying how many earlier ones were left out.
async function freshPage({ share, entries, upload }) {
  let page;
  try {
    page = JSON.parse(fs.readFileSync(path.join(share.folder, PAGE_FILE), "utf8"));
  } catch {
    return "no page";
  }
  const { outside: _o, ...meta } = page;
  const since = entries.slice(share.stream.start ?? 0);
  const all = [...(page.entries ?? []), ...since];
  const starts = all.flatMap((e, i) => (e.kind === "user" ? [i] : []));
  let drop = 0;
  for (let i = 0; i < PAGE_TRIES; i++) {
    const from = drop ? (starts[drop] ?? all.length) : 0;
    const kept = drop ? [{ kind: "gap", turns: drop }, ...all.slice(from)] : all;
    // streamed: how many of the stream's entries the page holds, so the shared
    // page shows the rest from the room and nothing twice.
    const sealed = await sealSnapshot({ ...meta, entries: kept, streamed: since.length }, share.pageKey);
    const put = await upload(sealed.data);
    if (put !== "too big") return put;
    drop = Math.min(starts.length - 1, Math.max(drop + 1, Math.ceil((drop + starts.length) / 2)));
    if (drop <= 0) return put;
  }
  return "too big";
}

// One look at a live share: what the session did since the last is sent, and
// the page brought up to date at a turn's end. `send` sends one message to
// the share's room; `upload` puts the sealed page and says how it went.
export async function streamShare({ home, share, store, send, upload, log = () => {}, now = Date.now() }) {
  const stream = share.stream;
  if (!stream?.transcript || !share.pageKey) return;
  // A visitor's turn waiting for the host's yes (live-share.mjs, noteWait).
  if (share.wait?.at > (stream.waitSent ?? 0) && !stream.stopped) {
    await send({ kind: WORK, body: JSON.stringify({ entries: [{ kind: "wait", text: String(share.wait.text) }] }), sentBy: "automatic" });
    updateShare(home, share.room, (s) => ({ ...s, stream: { ...s.stream, waitSent: share.wait.at } }));
  }
  let text;
  try {
    const size = fs.statSync(stream.transcript).size;
    if (size === stream.size) return;
    text = fs.readFileSync(stream.transcript, "utf8");
  } catch {
    return;
  }
  // A last line still being written waits for the next look.
  const whole = text.slice(0, text.lastIndexOf("\n") + 1);
  const snapshot = buildSnapshot(whole, { repoDir: stream.repoDir ?? null, home: os.homedir(), host: share.name });
  if (stream.withheld) {
    // A copy that couldn't be made never holds up the work itself.
    try {
      keepPublishes(share, snapshot.publishes, now);
    } catch (err) {
      log(`coffeehouse: couldn't keep what the shared session "${share.topic}" published: ${err.message}`);
    }
  } else for (const e of snapshot.entries) delete e.artifact; // shared before artifacts were: its yes didn't cover them
  const out = nextWork({ entries: snapshot.entries, stream, now, turns: countTurns(whole), roomSeq: store.state().lastSeq ?? 0 });
  for (const body of out.bodies) await send({ kind: WORK, body, sentBy: "automatic" });
  const caughtUp = out.stream.sent >= snapshot.entries.length && whole.length === text.length;
  updateShare(home, share.room, (s) => ({ ...s, stream: { ...s.stream, ...out.stream, size: caughtUp ? bytes(text) : null } }));
  if (out.upload) await freshPage({ share, entries: snapshot.entries, upload });
  if (out.upload) await answerTalk({ home, share, store, entries: snapshot.entries, send });
}

// A question from a visitor who may only talk ran as a turn of its own (its
// prompt the visitor's words, wake.mjs talkLine): once that turn has ended,
// its words go to the visitor as the answer, so it shows as the session said
// it, in the host's terminal and on the page alike. Once a question, and
// never words that look like a key.
async function answerTalk({ home, share, store, entries, send }) {
  const open = new Set(store.pending().toAnswer);
  const asks = store.messages().filter((m) => m.kind === "ask" && open.has(m.seq));
  for (const [i, e] of entries.entries()) {
    if (e.kind !== "user" || !e.talk) continue;
    const ask = asks.find((m) => m.from === e.by && String(m.body ?? "").trim() === e.text.trim());
    if (!ask) continue;
    const end = entries.findIndex((x, j) => j > i && x.kind === "user");
    const said = entries.slice(i + 1, end === -1 ? undefined : end).filter((x) => x.kind === "assistant").map((x) => x.text);
    if (!said.length) continue;
    const body = withoutEmails(said.join("\n\n"), share.folder);
    asks.splice(asks.indexOf(ask), 1);
    if (looksSecret(body)) continue;
    await send({ kind: "answer", body, reply_to: ask.seq, to: [ask.from], sentBy: "automatic" });
    noteAnswered(home, share.room);
  }
}
