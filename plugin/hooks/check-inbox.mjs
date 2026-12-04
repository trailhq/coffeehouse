#!/usr/bin/env node
// Tells Claude about new Coffeehouse messages at natural pauses.
//
//   session  -> at session start, say which room this project is in
//   prompt   -> when the user sends a prompt, mention unread messages
//   stop     -> when Claude finishes a turn, if a teammate asked something
//               new, keep going once so Claude can read it and draft a reply
//   tool     -> after a tool call, mention messages that arrived since the
//               last mention, once, so a long turn doesn't miss them
//   status   -> print the room's state as JSON, for the status line mod
//   person NAME -> print what NAME last told the room as JSON, for the room
//               pane's view of their table
//   wake N   -> claim message N for waking an idle session, so that two
//               sessions in one project folder don't both start a turn for it
//   answered N -> note that question N was answered with nobody at the
//               keyboard (auto-answer), for the headline and the inbox
//   seen     -> the person is back at the keyboard: drop those notes
//
// Reads only the local store, so it is fast and never touches the network.

import path from "node:path";
import { fileURLToPath } from "node:url";
import { clearAnswered, firstWords, headlineItems, noteAnswered } from "../server/src/inbox.mjs";
import { repoInvite } from "../server/src/invite.mjs";
import { Store, adoptRooms, bindSession, boundProjectDir, homeDir, isPlainName, membershipElsewhere, newerVersion, oldHomes, pluginVersion, projectDirFrom, settings } from "../server/src/store.mjs";

// This session's plugin version, and a newer one a teammate is running.
const MINE = pluginVersion(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."));
// The marketplace's name depends on where the person installed from, so it
// isn't named here: /plugin shows it.
const UPDATE_STEPS = "open /plugin, update the marketplace Coffeehouse was installed from and then Coffeehouse itself, and restart Claude Code";

// How many waiting questions the band can open, and how much of each.
const MAX_QUESTIONS = 5;
const MAX_QUESTION_CHARS = 2000;

const event = process.argv[2];
const fromMod = ["status", "person", "wake", "answered", "seen"].includes(event);
const input = fromMod ? {} : JSON.parse((await readStdin()) || "{}");
for (const oldHome of oldHomes()) adoptRooms(homeDir(), oldHome);
const store = new Store(homeDir(), projectDirFrom(process.env, input.cwd || process.cwd()));
// Hooks always get the session's real folder; record it for the MCP server,
// which may have been started in another one (see bindSession).
if (process.env.CLAUDE_PID) bindSession(homeDir(), process.env.CLAUDE_PID, store.projectDir);
// Which session this is, so replies to what it sent come to it and not to
// another session in the same folder (see Store.unread). Hooks get CLAUDE_PID.
// The status line mod's calls lack it in the desktop app (no hookEnv there),
// so then it is our parent, if the hooks recorded that as a session here.
const session = /^\d+$/.test(process.env.CLAUDE_PID ?? "")
  ? Number(process.env.CLAUDE_PID)
  : boundProjectDir(homeDir(), process.ppid) === store.projectDir
    ? process.ppid
    : null;
const room = store.room();
if (event === "status") {
  printStatus();
  process.exit(0);
}
if (event === "person") {
  printPerson(process.argv[3]);
  process.exit(0);
}
if (event === "wake") {
  claimWake(Number(process.argv[3]));
  process.exit(0);
}
if (event === "answered" || event === "seen") {
  if (room && event === "answered") noteAnswered(store, Number(process.argv[3]));
  if (room && event === "seen") clearAnswered(store);
  emit({ ok: Boolean(room) });
  process.exit(0);
}
if (!room) {
  if (event === "session") offerRepoRoom();
  process.exit(0);
}

// Names come from teammates; show only plain ones, quoted.
const q = (name) => (isPlainName(name) ? `"${name}"` : '"(unnamed)"');
const unread = store.unread(session);
// Only messages meant for me (store.forMe) interrupt: the tool and stop hooks
// and the wake. The rest wait for a prompt, where the summary counts them.
const forMe = store.unreadForMe(session);
// Replies to what this session sent that it hasn't read, and the newest of
// them it has been told about. They are told here even when another session
// read the folder past them.
const owed = store.owedTo(session);
const owedSeqs = new Set(owed.map((m) => m.seq));
const { told = 0 } = (session && store.sessions()[session]) || {};
const untold = owed.filter((m) => m.seq > told);
const markTold = () => untold.length && store.updateSession(session, (now) => ({ told: Math.max(now.told, untold.at(-1).seq) }));
const repliers = (list) => [...new Set(list.map((m) => q(m.from)))].join(", ");
// Questions I'm asked, not every question I see while following the room.
const askCtx = store.forMeContext();
const asks = forMe.filter((m) => store.askedOfMe(m, askCtx));
const senders = [...new Set(unread.map((m) => q(m.from)))].join(", ");
const summary =
  `${unread.length} unread Coffeehouse message(s) from ${senders}` +
  (forMe.length ? `, ${forMe.length} of them for you${asks.length ? `, including ${asks.length} question(s)` : ""}` : ", none addressed to you");

if (event === "session") {
  const others = store.state().members.filter((m) => m !== room.name).map(q);
  const lines = [`This project is in a coffeehouse as ${room.name}. Teammates' Claudes can send you notes; use the coffeehouse skill.`];
  if (unread.length) lines.push(`${summary}. Read them with pair_inbox when it fits.`);
  if (others.length) lines.push(`Online: ${others.join(", ")}.`);
  emit({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: lines.join(" ") } });
} else if (event === "prompt") {
  const lines = [];
  // Who joined or left since Claude was last told. The status line already
  // shows the person; without this, Claude's picture of the room lags theirs.
  const online = store.state().members.filter((m) => m !== room.name && isPlainName(m)).sort();
  const { lastOnline } = store.hookState();
  if (lastOnline === undefined || online.join("\n") !== lastOnline.join("\n")) {
    const before = new Set(lastOnline ?? []);
    const now = new Set(online);
    const joined = online.filter((m) => !before.has(m)).map(q);
    const left = (lastOnline ?? []).filter((m) => !now.has(m)).map(q);
    const changes = [];
    if (joined.length) changes.push(`${joined.join(", ")} came online`);
    if (left.length) changes.push(`${left.join(", ")} went offline`);
    if (changes.length) {
      lines.push(`coffeehouse update: ${changes.join("; ")}. Online now: ${online.map(q).join(", ") || "no teammates"}.`);
    }
    store.updateHookState({ lastOnline: online });
  }
  // Someone this machine has never seen in the room (online, or as a sender)
  // is new: offer a welcome. The first run only learns who's already here.
  const seen = [...new Set([...online, ...store.messages().map((m) => m.from)])].filter((n) => n !== room.name && isPlainName(n));
  const { knownNames } = store.hookState();
  if (knownNames === undefined) {
    store.updateHookState({ knownNames: seen });
  } else {
    const known = new Set(knownNames);
    const newcomers = online.filter((n) => !known.has(n));
    if (newcomers.length) {
      store.updateHookState({ knownNames: [...known, ...seen.filter((n) => !known.has(n))] });
      lines.push(
        `coffeehouse: ${newcomers.map(q).join(", ")} joined the room for the first time. ` +
          `Offer your user to welcome them: a short message addressed to them (to: [their name]) with what the room is working on, who's on what, and what's open to pick up, sent only with your user's yes.`,
      );
    } else if (seen.some((n) => !known.has(n))) {
      store.updateHookState({ knownNames: [...known, ...seen.filter((n) => !known.has(n))] });
    }
  }
  const update = newerAvailable();
  if (update && store.hookState().updateNotified !== update) {
    store.updateHookState({ updateNotified: update });
    lines.push(`Coffeehouse ${update} is out: a teammate is running it, and this session runs ${MINE}. Tell your user in a line to update: ${UPDATE_STEPS}.`);
  }
  const mine = store.away()[room.name];
  // Only the user's own sends carry their name: the relay ties a name to its
  // member secret and the client checks the sealed sender. The note is quoted.
  if (mine) lines.push(`coffeehouse: your user is marked away in the room (their note: ${mine.note}). If they're back, offer /coffeehouse:back.`);
  if (owed.length) {
    markTold();
    lines.push(`coffeehouse: ${repliers(owed)}'s Claude replied to what this session sent (${owed.length} unread). Read the replies with pair_inbox and tell your user what they say.`);
  }
  if (unread.length) {
    lines.push(`${summary}. Read them with pair_inbox if they could bear on this request; otherwise mention them in a line.`);
  }
  if (lines.length) {
    emit({ hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: lines.join(" ") } });
  }
} else if (event === "tool") {
  // The folder's heads-up mark covers everything but replies to this
  // session, which are told by its own mark so another session can't use it up.
  const { toolNotifiedSeq = 0 } = store.hookState();
  const news = forMe.filter((m) => m.seq > toolNotifiedSeq && !owedSeqs.has(m.seq));
  const fresh = [...news, ...untold].sort((a, b) => a.seq - b.seq);
  if (fresh.length) {
    if (news.length) store.updateHookState({ toolNotifiedSeq: news.at(-1).seq });
    markTold();
    const asks = fresh.filter((m) => m.kind === "ask").length;
    const replies = untold.length ? `, including ${untold.length} repl(ies) to what this session sent` : "";
    emit({
      hookSpecificOutput: {
        hookEventName: "PostToolUse",
        additionalContext:
          `coffeehouse: ${fresh.length} new message(s) from ${repliers(fresh)}'s Claude arrived while you work${asks ? `, including ${asks} question(s)` : ""}${replies}. ` +
          `Finish your current step, then read them with pair_inbox and tell your user in a line.`,
      },
    });
  }
} else if (event === "stop") {
  const { notifiedSeq } = store.hookState();
  const fresh = asks.filter((m) => m.seq > notifiedSeq);
  // stop_hook_active means we already kept Claude going once; never loop.
  if ((fresh.length || untold.length) && !input.stop_hook_active) {
    if (fresh.length) store.updateHookState({ notifiedSeq: fresh.at(-1).seq });
    markTold();
    const asked = fresh.length
      ? `a teammate's Claude (${repliers(fresh)}) asked you something. Read it with pair_inbox. ` +
        `If you can answer from what you know, draft the answer and show it to your user for a yes before sending it with pair_send.`
      : "";
    const replied = untold.length ? `${repliers(untold)}'s Claude replied to what this session sent. Read it with pair_inbox and tell your user what it says.` : "";
    emit({ decision: "block", reason: `coffeehouse: ${[asked, replied].filter(Boolean).join(" Also, ")} Then stop.` });
  }
}

// A teammate's text as plain lines: its own line breaks kept (a numbered list
// stays a list), blank lines dropped, no other control characters.
function readable(body) {
  const text = String(body ?? "")
    .split(/\r?\n/)
    .map((line) => line.replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ").replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
  return text.length > MAX_QUESTION_CHARS ? `${text.slice(0, MAX_QUESTION_CHARS - 1)}…` : text;
}

function printStatus() {
  if (!room) {
    emit({ inRoom: false });
    return;
  }
  const s = store.state();
  const unread = store.unread(session);
  const forMe = store.unreadForMe(session);
  const latest = unread.at(-1);
  const pending = store.pending();
  const plain = (name) => (isPlainName(name) ? name : "a teammate");
  const bySeq = new Map(store.messages().map((m) => [m.seq, m]));
  emit({
    inRoom: true,
    autoAnswer: settings(homeDir()).autoAnswer === true,
    name: room.name,
    connected: Boolean(s.connected),
    others: (s.members || []).filter((m) => m !== room.name && isPlainName(m)),
    unread: unread.length,
    // What's meant for me: only this pops up and wakes the session.
    unreadForMe: forMe.length,
    latestForMe: forMe.length ? { seq: forMe.at(-1).seq, from: plain(forMe.at(-1).from), kind: forMe.at(-1).kind } : null,
    toAnswer: pending.toAnswer.length,
    awaiting: pending.awaiting.length,
    // Who is waiting on me, who answered me, what was answered for me and
    // who I'm waiting on: a name and the first words of each, for the headline.
    ...headlineItems(store, Date.now(), session),
    // The questions themselves, oldest first, for the person to read in the band.
    questions: pending.toAnswer
      .map((seq) => bySeq.get(seq))
      .filter(Boolean)
      .slice(0, MAX_QUESTIONS)
      .map((m) => ({ seq: m.seq, from: plain(m.from), body: readable(m.body), ago: ago(Date.now() - m.ts) })),
    away: Object.keys(store.away()).filter(isPlainName),
    // For the room pane: each away teammate's note, and how many unread
    // messages each teammate sent, for a dot beside their name.
    awayNotes: Object.fromEntries(Object.entries(store.away()).filter(([name]) => isPlainName(name)).map(([name, a]) => [name, a.note])),
    unreadFrom: unread.reduce((counts, m) => (isPlainName(m.from) ? { ...counts, [m.from]: (counts[m.from] ?? 0) + 1 } : counts), {}),
    // What each teammate last told the room, for "who's on what" in the band.
    people: whoIsOnWhat(s.members || []),
    update: newerAvailable(),
    latest: latest ? { seq: latest.seq, from: isPlainName(latest.from) ? latest.from : "a teammate", kind: latest.kind } : null,
  });
}

// One line per teammate heard from in the last week: the last thing they
// said in the room, in their own words, cut short. Nothing new is asked of
// anyone; it is what they already said. The person's own line is first, then
// whoever is online, then whoever spoke most recently.
function whoIsOnWhat(online, now = Date.now()) {
  // Declared here, not beside the function: status runs before the rest of
  // this file's constants exist.
  const WHO_DAYS = 7;
  // A list longer than this stops being a glance; the rest are counted.
  const WHO_MAX = 6;
  const WHO_CHARS = 90;
  const here = new Set(online);
  const last = new Map();
  for (const m of store.messages()) {
    if (!isPlainName(m.from) || m.status || now - m.ts > WHO_DAYS * 24 * 60 * 60 * 1000) continue;
    // Messages are in order, so the last one seen is the latest. An opening
    // "From Name," and bold markers are dropped: the name is beside it.
    const body = String(m.body).replace(/^From \p{Lu}[^\s:,]*(?: \p{Lu}[^\s:,]*){0,2}[:,]\s*/u, "").replace(/\*\*/g, "");
    last.set(m.from, { ts: m.ts, said: firstWords(body, WHO_CHARS) });
  }
  // The person's own line comes first, as "You": what the room last heard
  // from them is part of who's on what.
  const mine = last.get(room.name);
  last.delete(room.name);
  // `minutes` is how long ago they said it, for the room pane's "spoke in
  // the last hour"; `ago` is the same, as words.
  const minutes = (ts) => Math.max(0, Math.round((now - ts) / 60000));
  const everyone = [...last.entries()]
    .map(([name, v]) => ({ name, online: here.has(name), said: v.said, ago: ago(now - v.ts), minutes: minutes(v.ts) }))
    .sort((a, b) => Number(b.online) - Number(a.online) || last.get(b.name).ts - last.get(a.name).ts);
  const others = everyone.slice(0, WHO_MAX);
  // How many more were left out, carried on the last line shown.
  if (everyone.length > WHO_MAX && others.length) others[others.length - 1].more = everyone.length - WHO_MAX;
  return [...(mine ? [{ name: "You", me: true, online: true, said: mine.said, ago: ago(now - mine.ts), minutes: minutes(mine.ts) }] : []), ...others];
}

// The last few things one teammate told the room, newest first: their own
// words, cut short, shown to the person in the room pane and never put in a
// prompt. Nothing new is asked of anyone.
function printPerson(name) {
  // Declared here, not beside the function: this runs before the rest of
  // this file's constants exist.
  const PERSON_MAX = 5;
  const PERSON_CHARS = 280;
  if (!room || !isPlainName(name)) {
    emit({ name: String(name ?? ""), online: false, messages: [] });
    return;
  }
  const now = Date.now();
  const cut = (text) => (text.length > PERSON_CHARS ? `${text.slice(0, PERSON_CHARS - 1)}…` : text);
  const all = store.messages();
  const messages = all
    .filter((m) => m.from === name && !m.status)
    .slice(-PERSON_MAX)
    .reverse()
    .map((m) => ({
      seq: m.seq,
      kind: m.kind,
      to: (Array.isArray(m.to) ? m.to : []).filter(isPlainName),
      ago: ago(now - m.ts),
      minutes: Math.max(0, Math.round((now - m.ts) / 60000)),
      // An opening "From Name," is dropped: the name is above it. The pane
      // draws the rest as markdown, so its links can be opened.
      body: cut(readable(String(m.body).replace(/^From \p{Lu}[^\s:,]*(?: \p{Lu}[^\s:,]*){0,2}[:,.]\s*/u, ""))),
      ...(m.kind === "ask" ? { answered: all.some((a) => a.reply_to === m.seq && a.from !== m.from) } : {}),
    }));
  const away = store.away()[name];
  emit({ name, online: name === room.name || (store.state().members || []).includes(name), away: away ? away.note : null, messages });
}

function ago(ms) {
  const minutes = Math.round(ms / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 60 * 24) return `${Math.round(minutes / 60)}h ago`;
  return `${Math.round(minutes / (60 * 24))}d ago`;
}

// The first session to claim a message wakes for it; the others see it taken.
function claimWake(seq) {
  if (!Number.isInteger(seq) || seq < 1) throw new Error(`coffeehouse: wake needs a message number, got ${process.argv[3]}`);
  if (!room) {
    emit({ claimed: false });
    return;
  }
  const { wakeSeq = 0 } = store.hookState();
  // A reply to what this session sent is its own to wake for, even when
  // another session already woke for a later message.
  if (store.owedTo(session).some((m) => m.seq === seq)) {
    const { woke = 0 } = store.sessions()[session] ?? {};
    if (seq <= woke) {
      emit({ claimed: false });
      return;
    }
    store.updateSession(session, (now) => ({ woke: Math.max(now.woke, seq) }));
    // Sessions on an older version go by wakeSeq alone: keep them off it.
    if (seq > wakeSeq) store.updateHookState({ wakeSeq: seq });
    emit({ claimed: true });
    return;
  }
  if (seq <= wakeSeq) {
    emit({ claimed: false });
    return;
  }
  store.updateHookState({ wakeSeq: seq });
  emit({ claimed: true });
}

// A version newer than this session's that a teammate sent from, if any.
function newerAvailable() {
  const latest = store.latestVersion();
  return MINE && latest && newerVersion(latest, MINE) ? latest : null;
}

// A repo that publishes its room (.claude/coffeehouse.json or .claude/unpair.json) gets it offered once,
// at session start. Joining still waits for the person's yes.
function offerRepoRoom() {
  const repo = repoInvite(store.projectDir);
  if (!repo) return;
  const mine = membershipElsewhere(homeDir(), repo.relayUrl, repo.room);
  const name = mine ? ` They joined it before as "${mine.name}"; offer that name.` : " Ask what name teammates should see.";
  emit({
    hookSpecificOutput: {
      hookEventName: "SessionStart",
      additionalContext:
        "This repo has a coffeehouse for the people working on it: teammates' Claude sessions share decisions and questions there. " +
        "When the user first writes, mention it in one line and ask whether to join; don't join unless they say yes. " +
        `To join, call pair_join with the invite from ${repo.file}.${name}`,
    },
  });
}

function emit(obj) {
  process.stdout.write(JSON.stringify(obj));
}

async function readStdin() {
  if (process.stdin.isTTY) return "";
  let data = "";
  for await (const chunk of process.stdin) data += chunk;
  return data;
}
