// Whose move: what is the person's to do and what they wait on, worked out
// from the room's messages and, for a request about a pull request, from
// what GitHub says about it.
//
// Plain functions over plain data: the messages, the person's own name and
// GitHub login, and pull request state read elsewhere (pr-state.mjs). No
// file, network or clock of its own, so tests and the status share them.
//
// The rule: an item is one subject between the person and one other
// person, a pull request when the messages name one, else the single ask.
// The turn belongs to whoever didn't make the latest move. A move is a room
// message between the two about the subject, or a review on GitHub.

import { reviewOf } from "./review.mjs";

const DAY = 24 * 60 * 60 * 1000;
// How long an item with a pull request stays without a move.
export const PR_DAYS = 14;
// How long an ask without one, addressed to the person by name, stays.
export const ASK_DAYS = 7;
// A message to the whole room stays in For you this long: it is everyone's
// to read, and nobody's to answer.
export const ROOM_DAYS = 1;

// A pull request's page on a host: github.com or a GitHub Enterprise host.
const LINK = /https?:\/\/([A-Za-z0-9.-]+)\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/(\d{1,7})\b/;
const LINKS = new RegExp(LINK.source, "g");
// "PR 36", "PR #36", "pull request 36". A bare "#36" is a room message's
// number in Coffeehouse, never a pull request.
const PR_WORD = /\b(?:PR|pull request)\s*#?(\d{1,7})\b/i;
// What makes a message about a pull request a request to review it.
const REVIEW_WORDS = /\b(?:review|approve|look at|merge)\b/i;

const short = (s, n) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

// The words a row shows for a message: its first sentence, less the "From
// Sam." or "**Sam:**" its agent put in front, on one line.
export function firstLine(body, max = 90) {
  let s = String(body ?? "")
    .replace(/\s+/g, " ")
    .trim();
  s = s.replace(/^(?:\*\*[^*]{1,40}\*\*[:,.]?\s*)+/, "").replace(/^From [A-Za-z0-9 .'_-]{1,32}?[.:,]\s*/i, "");
  s = s.replace(/\*\*/g, "").replace(/`/g, "");
  const end = s.search(/[.?!](\s|$)/);
  if (end > 10) s = s.slice(0, end + 1);
  return short(s, max);
}

// The repo most of the room's recent pull request links point to, as
// "host/owner/repo", when it holds at least 60% of them; else null.
export function roomRepo(messages, last = 200) {
  const count = new Map();
  let all = 0;
  for (const m of messages.slice(-last)) {
    for (const x of String(m.body ?? "").matchAll(LINKS)) {
      const k = `${x[1]}/${x[2]}/${x[3]}`.toLowerCase();
      count.set(k, (count.get(k) ?? 0) + 1);
      all++;
    }
  }
  let best = null;
  for (const [k, n] of count) if (!best || n > best[1]) best = [k, n];
  return best && best[1] >= 0.6 * all ? best[0] : null;
}

const refFrom = (host, owner, repo, number) => {
  const n = Number(number);
  return { host: host.toLowerCase(), owner, repo, number: n, key: `${host}/${owner}/${repo}#${n}`.toLowerCase(), url: `https://${host}/${owner}/${repo}/pull/${n}` };
};

// The pull request a message is about, or null: its review link, else the
// first link in it, else "PR 36" in the room's repo. Only on hosts the
// person's own GitHub sign-in covers (`hosts`), so a teammate's message
// can't make this machine call a host it didn't choose.
export function prRefOf(m, { repo = null, hosts = ["github.com"] } = {}) {
  const ok = (host) => hosts.includes(host.toLowerCase());
  for (const text of [m.review?.pr, m.body]) {
    const x = typeof text === "string" ? LINK.exec(text) : null;
    if (x && ok(x[1])) return refFrom(x[1], x[2], x[3], x[4]);
  }
  const w = PR_WORD.exec(String(m.body ?? ""));
  if (w && repo) {
    const [host, owner, name] = repo.split("/");
    if (ok(host)) return refFrom(host, owner, name, w[1]);
  }
  return null;
}

// A room name for a GitHub login: the room's sign-in record, else the one
// name the login starts with ("samacme" is Sam); else the login.
export function nameOfLogin(login, { names = [], signedIn = {} } = {}) {
  if (!login) return "someone";
  for (const [name, l] of Object.entries(signedIn)) if (typeof l === "string" && l.toLowerCase() === login.toLowerCase()) return name;
  const plain = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const hits = names.filter((n) => plain(n).length >= 3 && plain(login).startsWith(plain(n)));
  return hits.length === 1 ? hits[0] : login;
}

const ago = (ms) => {
  const min = Math.max(0, Math.round(ms / 60000));
  if (min < 60) return `${min}m`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h}h`;
  return `${Math.round(h / 24)}d`;
};

// What a pull request is called on a row: "PR 132" in the room's repo,
// "api PR 4375" in another.
const prName = (ref, repo) => (repo && ref.key.startsWith(`${repo}#`) ? `PR ${ref.number}` : `${ref.repo} PR ${ref.number}`);

const isBot = (r) => r?.bot === true || /\[bot\]$/i.test(r?.login ?? "");

// The items, from everything the person can see in the room.
//   messages: the room's messages, oldest first (store.messages())
//   me: the person's room name; myLogin: their GitHub login, or null
//   prs: pull request state by ref key (pr-state.mjs), or {} when unread
//   done: message numbers the person marked ✓ Done
//   doneBy: Map of message number to who marked it ✓ (any member)
//   cleared: Set of message numbers of messages to the whole room that I
//     cleared from For you on this machine (nothing was sent)
//   drafts: Map of message number to a reply Claude drafted
//   names, signedIn: for logins (nameOfLogin)
//   hosts: GitHub hosts the person is signed in to
// Returns { yours, waiting, closed }, newest move first in each.
export function movesOf({ messages, me, myLogin = null, prs = {}, done = new Set(), doneBy = new Map(), cleared = new Set(), drafts = new Map(), names = [], signedIn = {}, hosts = ["github.com"], now = Date.now() }) {
  // A review asked for in words counts as the review it was read as when it
  // arrived (reviewOf in review.mjs), a reply that names nobody included.
  const live = messages
    .filter((m) => !m.status && typeof m.body === "string")
    .map((m) => {
      const asked = m.review ? null : reviewOf(m, me);
      return asked ? { ...m, review: asked, to: m.to?.length ? m.to : [me] } : m;
    });
  const repo = roomRepo(live);
  const bySeq = new Map(live.map((m) => [m.seq, m]));
  const mineLogin = (login) => Boolean(myLogin && login && login.toLowerCase() === myLogin.toLowerCase());
  const asksReview = (m) => Boolean(m.review) || REVIEW_WORDS.test(m.body);
  const named = (m) => (Array.isArray(m.to) ? m.to : []);

  // Each subject between me and one other person: its messages.
  const items = new Map();
  const add = (subject, other, m, ref) => {
    const key = `${subject}|${other}`;
    if (!items.has(key)) items.set(key, { subject, other, ref, msgs: [] });
    items.get(key).msgs.push(m);
  };
  for (const m of live) {
    const ref = prRefOf(m, { repo, hosts });
    const toMe = named(m).includes(me);
    const fromMe = m.from === me;
    // A message to the whole room: it names nobody and starts its own
    // thread (a reply is its thread's business). Everyone else's to read,
    // whatever it links to.
    const toRoom = !fromMe && !named(m).length && !m.reply_to && !m.passed;
    if (ref) {
      const pr = prs[ref.key];
      const theirsToMe = !fromMe && toMe && (asksReview(m) || (pr && mineLogin(pr.author)) || m.kind === "ask");
      const mineAbout = fromMe && (asksReview(m) || m.kind === "ask");
      if (theirsToMe) add(ref.key, m.from, m, ref);
      else if (mineAbout) {
        for (const who of named(m).length ? named(m) : ["@room"]) if (who !== me) add(ref.key, who, m, ref);
      } else if (toRoom) add(`room:${m.seq}`, m.from, m, null);
      continue;
    }
    // No pull request: an ask is its own subject; an answer to it is a move
    // on it.
    if (m.kind === "ask" && !fromMe && toMe) add(`seq:${m.seq}`, m.from, m, null);
    else if (m.kind === "ask" && fromMe && named(m).length) {
      for (const who of named(m)) if (who !== me) add(`seq:${m.seq}`, who, m, null);
    }
    // Any other message addressed to me is mine to read and maybe answer,
    // unless it replies to a question (it is a move on that one) or only
    // says it was passed to me.
    else if (m.kind !== "ask" && !fromMe && toMe && !m.passed && bySeq.get(m.reply_to)?.kind !== "ask") add(`seq:${m.seq}`, m.from, m, null);
    else if (toRoom) add(`room:${m.seq}`, m.from, m, null);
  }
  // Replies count as moves on the item of the message they answer. One that
  // only says it was passed to the person isn't a move: it is still theirs.
  for (const m of live) {
    if (m.passed) continue;
    const to = bySeq.get(m.reply_to);
    if (!to) continue;
    for (const it of items.values()) {
      if (!it.msgs.includes(to) || it.msgs.includes(m)) continue;
      // A message to the whole room takes only my own replies (it is read
      // once I've written in it). What its sender says back to me stays out,
      // so it gets a row of its own below, as any reply in my thread does:
      // folded in here it went with the row I had already answered.
      if (it.subject.startsWith("room:")) {
        if (m.from === me) it.msgs.push(m);
        continue;
      }
      if (m.from === me || m.from === it.other) it.msgs.push(m);
    }
  }

  // A reply in a thread I'm part of is mine to read too, whoever it names,
  // unless it already counts above. Part of it: I started it, wrote in it,
  // or was named or @mentioned in it, at or before that reply. One item a
  // person a thread, so three replies from Rushabh are one row.
  const rootOf = (m) => {
    const seen = new Set();
    let at = m;
    while (at.reply_to && bySeq.has(at.reply_to) && !seen.has(at.seq)) (seen.add(at.seq), (at = bySeq.get(at.reply_to)));
    return at;
  };
  const counted = new Set([...items.values()].flatMap((it) => it.msgs));
  const mention = new RegExp(`@${me.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![A-Za-z0-9_])`, "i");
  const touches = (x) => x.from === me || named(x).includes(me) || mention.test(x.body);
  // Since when I'm part of each thread: the first message of it that
  // touches me.
  const joined = new Map();
  for (const x of live) {
    if (!touches(x)) continue;
    const r = rootOf(x).seq;
    if (!joined.has(r)) joined.set(r, x.seq);
  }
  for (const m of live) {
    if (m.from === me || m.passed || !m.reply_to || counted.has(m)) continue;
    const root = rootOf(m);
    if (root !== m && joined.has(root.seq) && joined.get(root.seq) <= m.seq) add(`thread:${root.seq}`, m.from, m, null);
  }
  // Writing in the thread after them means I've caught up with it.
  for (const m of live) {
    if (m.from !== me || !m.reply_to) continue;
    const subject = `thread:${rootOf(m).seq}`;
    for (const it of items.values()) if (it.subject === subject && !it.msgs.includes(m)) it.msgs.push(m);
  }

  const doneThreads = new Set([...done].map((seq) => bySeq.get(seq)).filter(Boolean).map((m) => rootOf(m).seq));

  const yours = [];
  const waiting = [];
  const closed = [];
  for (const it of items.values()) {
    it.msgs.sort((a, b) => a.seq - b.seq);
    const latest = it.msgs.at(-1);
    if (it.msgs.some((m) => done.has(m.seq))) continue;
    // Done on any message of a thread clears the thread: a reply row, or a
    // note to me that sits in one. A question to me stays until it's
    // answered or itself marked done.
    if (!it.ref && it.msgs[0].kind !== "ask" && doneThreads.has(rootOf(it.msgs[0]).seq)) continue;
    const theirs = it.msgs.filter((m) => m.from !== me);
    const base = {
      key: `${it.subject}|${it.other}`,
      seq: (theirs.at(-1) ?? latest).seq,
      ...(theirs.length > 1 ? { times: theirs.length } : {}),
    };
    if (!it.ref) {
      // A message to the whole room: mine to read until I reply to it, clear
      // it (`cleared`: my own tidying, which nobody is told of), or a day
      // passes. A question to the room leaves once anyone
      // answers it, or someone other than its asker marks it ✓. Marked
      // `toRoom`, and `asks` for a question, so nothing takes it for one
      // put to me by name.
      if (it.subject.startsWith("room:")) {
        const first = it.msgs[0];
        if (now - first.ts > ROOM_DAYS * DAY || cleared.has(first.seq) || it.msgs.some((m) => m.from === me)) continue;
        // A thread I'm part of has rows of its own (the replies to me).
        if ([...items.values()].some((o) => o.subject === `thread:${first.seq}`)) continue;
        const asks = first.kind === "ask";
        if (asks && (live.some((a) => a.reply_to === first.seq && a.from !== first.from) || (doneBy.get(first.seq) ?? []).some((w) => w !== first.from))) continue;
        yours.push({ key: base.key, seq: first.seq, who: it.other, kind: "note", toRoom: true, ...(asks ? { asks: true } : {}), line: firstLine(first.body), ago: ago(now - first.ts), at: first.ts });
        continue;
      }
      // An ask without a pull request: theirs is mine to answer until I
      // reply; mine waits until they do.
      if (now - latest.ts > ASK_DAYS * DAY) continue;
      // A reply in my thread: mine until I reply after it.
      if (it.subject.startsWith("thread:")) {
        const last = theirs.at(-1);
        if (latest.from !== me) yours.push({ ...base, who: it.other, kind: "note", line: firstLine(last.body), ago: ago(now - last.ts), at: last.ts });
        continue;
      }
      const ask = it.msgs[0];
      const item = { ...base, who: it.other, line: firstLine(ask.body), ago: ago(now - ask.ts), at: ask.ts };
      // A message to me that isn't a question: mine until I reply.
      if (ask.kind !== "ask") {
        if (!it.msgs.some((m) => m.from === me)) yours.push({ ...item, kind: "note" });
        continue;
      }
      // A reply from the other side, or a ✓ from someone it was asked of.
      const answered = it.msgs.some((m) => m !== ask && m.from !== ask.from) || (doneBy.get(ask.seq) ?? []).some((w) => w !== ask.from && (named(ask).includes(w) || w === it.other));
      if (answered) {
        // Their answer to my question is mine to read, until I reply or mark
        // it done.
        if (ask.from === me && latest.from !== me) yours.push({ ...base, who: it.other, kind: "answered", line: firstLine(latest.body), ago: ago(now - latest.ts), at: latest.ts });
        continue;
      }
      if (ask.from === me) waiting.push({ ...item, kind: "waiting" });
      else yours.push({ ...item, kind: "answer", ...(drafts.has(ask.seq) ? { draft: drafts.get(ask.seq) } : {}) });
      continue;
    }

    const pr = prs[it.ref.key];
    const name = prName(it.ref, repo);
    const prOut = pr ? { url: it.ref.url, number: it.ref.number, repo: it.ref.repo, ...(pr.title ? { title: pr.title } : {}), state: pr.state === "MERGED" ? "merged" : pr.state === "CLOSED" ? "closed" : "open" } : { url: it.ref.url, number: it.ref.number, repo: it.ref.repo, state: "open" };
    if (!pr) {
      // Not read from GitHub (no sign-in, or not yet): the room alone, for
      // as long as an ask would stay.
      if (now - latest.ts > ASK_DAYS * DAY) continue;
      const item = { ...base, who: it.other === "@room" ? "the room" : it.other, pr: prOut, line: firstLine(latest.body), ago: ago(now - latest.ts), at: latest.ts };
      if (latest.from === me) waiting.push({ ...item, kind: "waiting" });
      else yours.push({ ...item, kind: it.msgs.some((m) => m.review || REVIEW_WORDS.test(m.body)) ? "review" : "answer" });
      continue;
    }
    const mine = mineLogin(pr.author);
    const reviews = (pr.reviews ?? []).filter((r) => !isBot(r) && r.state !== "DISMISSED" && r.state !== "PENDING");
    const lastTs = latest.ts;
    if (pr.state === "MERGED" || pr.state === "CLOSED") {
      const at = Date.parse(pr.closedAt ?? "") || lastTs;
      if (now - at <= PR_DAYS * DAY) closed.push({ ...base, who: it.other === "@room" ? "the room" : it.other, kind: "closed", pr: prOut, line: `${name} · ${pr.title ?? ""}`.trim(), why: pr.state === "MERGED" ? "merged on GitHub" : "closed on GitHub", ago: ago(now - at), at });
      continue;
    }
    if (!mine) {
      // Their pull request: my move until I review it, or someone else's
      // review makes it approved.
      const myReview = reviews.filter((r) => mineLogin(r.login) && Date.parse(r.at) > lastTs - 60000).at(-1);
      if (myReview) {
        closed.push({ ...base, who: it.other, kind: "closed", pr: prOut, line: `${name} · ${pr.title ?? ""}`.trim(), why: "you reviewed it", ago: ago(now - Date.parse(myReview.at)), at: Date.parse(myReview.at) });
        continue;
      }
      if (pr.decision === "APPROVED" && it.msgs.every((m) => m.from !== me)) {
        const by = reviews.filter((r) => r.state === "APPROVED").at(-1);
        closed.push({ ...base, who: it.other, kind: "closed", pr: prOut, line: `${name} · ${pr.title ?? ""}`.trim(), why: `approved by ${nameOfLogin(by?.login, { names, signedIn })}`, ago: ago(now - lastTs), at: lastTs });
        continue;
      }
      if (now - lastTs > PR_DAYS * DAY) continue;
      if (latest.from === me) continue; // I answered in the room; it's theirs now.
      yours.push({ ...base, who: it.other, kind: "review", pr: prOut, line: `Review ${name}${pr.title ? ` · ${pr.title}` : ""}`, ago: ago(now - lastTs), at: lastTs });
      continue;
    }
    // My pull request: reviews after my latest message pass the turn back.
    const myLast = it.msgs.filter((m) => m.from === me).at(-1)?.ts ?? 0;
    const after = reviews.filter((r) => !mineLogin(r.login) && Date.parse(r.at) > myLast);
    if (it.other === "@room") {
      // A request to the whole room: each reviewer who answered it on GitHub
      // becomes the other person; with none, no one has it.
      const byWho = new Map();
      for (const r of after) byWho.set(r.login, r);
      for (const r of byWho.values()) yours.push(reviewed(base, r, pr, prOut, name, { names, signedIn, now }));
      if (!byWho.size && now - lastTs <= PR_DAYS * DAY) waiting.push({ ...base, who: "No one", kind: "waiting", pr: prOut, line: `${name} · no review yet`, ago: ago(now - lastTs), at: lastTs });
      continue;
    }
    // Their review; when no reviewer's login matches anyone in the room, the
    // newest review still passes the turn back.
    const anyMatch = after.some((r) => names.includes(nameOfLogin(r.login, { names, signedIn })));
    const theirReview = after.filter((r) => nameOfLogin(r.login, { names, signedIn }) === it.other).at(-1) ?? (anyMatch ? undefined : after.at(-1));
    const theirMsg = latest.from !== me ? latest : null;
    if (theirReview && (!theirMsg || Date.parse(theirReview.at) > theirMsg.ts)) {
      yours.push(reviewed(base, theirReview, pr, prOut, name, { names, signedIn, now }));
      continue;
    }
    if (now - lastTs > PR_DAYS * DAY) continue;
    if (theirMsg) yours.push({ ...base, who: it.other, kind: /\bapprov/i.test(theirMsg.body) ? "approved" : "fix", pr: prOut, line: firstLine(theirMsg.body), ago: ago(now - theirMsg.ts), at: theirMsg.ts });
    else {
      // What GitHub says of them on it: still asked to review, and a review
      // they left before your latest message.
      const theirs = (l) => nameOfLogin(l, { names, signedIn }) === it.other;
      const earlier = reviews.filter((r) => theirs(r.login)).at(-1);
      const github = {
        ...(Array.isArray(pr?.requested) ? { requested: pr.requested.some(theirs) } : {}),
        ...(earlier ? { earlier: { state: String(earlier.state).toLowerCase(), ago: ago(now - Date.parse(earlier.at)) } } : {}),
      };
      waiting.push({ ...base, who: it.other, kind: "waiting", pr: prOut, line: `${name} · no review yet`, ago: ago(now - lastTs), at: lastTs, ...(Object.keys(github).length ? { github } : {}) });
    }
  }
  const newest = (a, b) => b.at - a.at;
  // Only one item per pull request in For you: the newest.
  const seen = new Set();
  const once = (list) => list.sort(newest).filter((x) => (x.pr ? !seen.has(x.pr.url + x.who) && seen.add(x.pr.url + x.who) : true));
  // Closed once per pull request, with everyone it was asked of.
  const shut = new Map();
  for (const c of closed.sort(newest)) {
    const k = c.pr?.url ?? c.key;
    if (shut.has(k)) shut.get(k).others.push(c.who);
    else shut.set(k, { ...c, others: [] });
  }
  // Each item carries its message, so a pane whose history no longer holds
  // it can still open it, and for a reply whose message it answers
  // (`repliedTo`), so the pane can say "replied to" in any room, and the
  // thread's first message (`thread`), so a reply from the pane goes to the
  // thread even when the pane's history starts after it.
  // A review on GitHub of my pull request opens my own message, which can't
  // be marked done (`clear`): what the pane's Done keeps to take the item off
  // my list. It names the review, so a newer one shows.
  const whole = (x) => {
    const m = bySeq.get(x.seq);
    const to = m?.reply_to ? bySeq.get(m.reply_to)?.from : undefined;
    const root = m?.reply_to ? rootOf(m) : null;
    return {
      ...x,
      from: m?.from ?? x.who,
      body: String(m?.body ?? "").slice(0, 2000),
      ...(m?.from === me && x.pr ? { clear: `${x.pr.url}|${x.who}@${x.at}` } : {}),
      ...(to ? { repliedTo: to } : {}),
      ...(root && root !== m ? { thread: { seq: root.seq, from: root.from, kind: root.kind } } : {}),
    };
  };
  return { yours: once(yours).map(whole), waiting: once(waiting).map(whole).map(({ clear, ...x }) => x), closed: [...shut.values()] };
}

function reviewed(base, r, pr, prOut, name, { names, signedIn, now }) {
  const who = nameOfLogin(r.login, { names, signedIn });
  const at = Date.parse(r.at);
  const kind = r.state === "APPROVED" ? "approved" : r.state === "CHANGES_REQUESTED" ? "changes" : "comments";
  const line = kind === "approved" ? `Approved your ${name}` : kind === "changes" ? `Asked for changes on ${name}` : `Left comments on ${name}`;
  return { ...base, who, kind, pr: prOut, line, ago: ago(now - at), at };
}
