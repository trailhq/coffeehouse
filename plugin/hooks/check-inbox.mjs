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
//   wake N   -> claim message N for waking an idle session, so that two
//               sessions in one project folder don't both start a turn for it
//   answered N -> note that question N was answered with nobody at the
//               keyboard (auto-answer), for the headline and the inbox
//   seen     -> the person is back at the keyboard: drop those notes
//   read N,N -> the person read questions N in the band: they stop leading
//               the headline, and are only counted until answered
//
// Reads only the local store, so it is fast and never touches the network.

import path from "node:path";
import { fileURLToPath } from "node:url";
import { asksRead, clearAnswered, headlineItems, noteAnswered, noteAsksRead, withoutSpeaker } from "../server/src/inbox.mjs";
import { isTopic, repoInvite } from "../server/src/invite.mjs";
import { Store, adoptRooms, bindSession, homeDir, isPlainName, membershipElsewhere, newerVersion, oldHomes, pluginVersion, projectDirFrom, settings } from "../server/src/store.mjs";

// This session's plugin version, and a newer one a teammate is running.
const MINE = pluginVersion(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."));
const UPDATE_STEPS = "/plugin marketplace update claudeai-organization-library, update Coffeehouse in /plugin, then restart Claude Code";

// How many waiting questions the band can open, and how much of each.
const MAX_QUESTIONS = 5;
const MAX_QUESTION_CHARS = 2000;

const event = process.argv[2];
const fromMod = ["status", "wake", "answered", "seen", "read"].includes(event);
const input = fromMod ? {} : JSON.parse((await readStdin()) || "{}");
for (const oldHome of oldHomes()) adoptRooms(homeDir(), oldHome);
const store = new Store(homeDir(), projectDirFrom(process.env, input.cwd || process.cwd()));
// Hooks always get the session's real folder; record it for the MCP server,
// which may have been started in another one (see bindSession).
if (process.env.CLAUDE_PID) bindSession(homeDir(), process.env.CLAUDE_PID, store.projectDir);
const room = store.room();
if (event === "status") {
  printStatus();
  process.exit(0);
}
if (event === "wake") {
  claimWake(Number(process.argv[3]));
  process.exit(0);
}
if (event === "read") {
  if (room) noteAsksRead(store, String(process.argv[3] ?? "").split(",").map(Number));
  emit({ ok: Boolean(room) });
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
const unread = store.unread();
// Only messages meant for me (store.forMe) interrupt: the tool and stop hooks
// and the wake. The rest wait for a prompt, where the summary counts them.
const forMe = store.unreadForMe();
// Questions I'm asked, not every question I see while following the room.
const askCtx = store.forMeContext();
const asks = forMe.filter((m) => store.askedOfMe(m, askCtx));
const senders = [...new Set(unread.map((m) => q(m.from)))].join(", ");
const summary =
  `${unread.length} unread Coffeehouse message(s) from ${senders}` +
  (forMe.length ? `, ${forMe.length} of them for you${asks.length ? `, including ${asks.length} question(s)` : ""}` : ", none addressed to you");

if (event === "session") {
  const others = store.state().members.filter((m) => m !== room.name).map(q);
  const about = isTopic(room.topic) ? `, on the topic "${room.topic}"` : "";
  const called = isTopic(store.roomName()) ? ` "${store.roomName()}"` : "";
  const lines = [`This project is in a coffeehouse${called}${about} as ${room.name}. Teammates' Claudes can send you notes; use the Coffeehouse skill.`];
  if (unread.length) lines.push(`${summary}. Read them with pair_inbox when it fits.`);
  if (others.length) lines.push(`Online: ${others.join(", ")}.`);
  // A room with a topic names the session after it, so a list of sessions
  // shows which is on which work stream. Only a new session is named: one
  // that is resumed or compacted keeps the name it has, which the person may
  // have chosen with /rename. An engine from before session titles ignores it.
  const fresh = input.source !== "resume" && input.source !== "compact";
  const sessionTitle = fresh && isTopic(room.topic) ? `${room.topic} · Coffeehouse` : undefined;
  // Remembered so the prompt hook renames only when the topic changes.
  if (isTopic(room.topic)) store.updateHookState({ titledTopic: room.topic });
  emit({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: lines.join(" "), ...(sessionTitle && { sessionTitle }) } });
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
  if (unread.length) {
    lines.push(`${summary}. Read them with pair_inbox if they could bear on this request; otherwise mention them in a line.`);
  }
  // A folder that has moved to another topic since its sessions were named
  // takes the new topic's name at the next prompt, once: the name on screen
  // would otherwise keep saying the old topic. A name set with /rename after
  // that stays, since nothing renames again until the topic changes.
  const { titledTopic } = store.hookState();
  const sessionTitle = isTopic(room.topic) && titledTopic !== room.topic ? `${room.topic} · Coffeehouse` : undefined;
  if (sessionTitle) store.updateHookState({ titledTopic: room.topic });
  if (lines.length || sessionTitle) {
    emit({ hookSpecificOutput: { hookEventName: "UserPromptSubmit", ...(lines.length && { additionalContext: lines.join(" ") }), ...(sessionTitle && { sessionTitle }) } });
  }
} else if (event === "tool") {
  const { toolNotifiedSeq = 0 } = store.hookState();
  const fresh = forMe.filter((m) => m.seq > toolNotifiedSeq);
  if (fresh.length) {
    store.updateHookState({ toolNotifiedSeq: fresh.at(-1).seq });
    const who = [...new Set(fresh.map((m) => q(m.from)))].join(", ");
    const asks = fresh.filter((m) => m.kind === "ask").length;
    emit({
      hookSpecificOutput: {
        hookEventName: "PostToolUse",
        additionalContext:
          `coffeehouse: ${fresh.length} new message(s) from ${who}'s Claude arrived while you work${asks ? `, including ${asks} question(s)` : ""}. ` +
          `Finish your current step, then read them with pair_inbox and tell your user in a line.`,
      },
    });
  }
} else if (event === "stop") {
  const { notifiedSeq } = store.hookState();
  const fresh = asks.filter((m) => m.seq > notifiedSeq);
  // stop_hook_active means we already kept Claude going once; never loop.
  if (fresh.length && !input.stop_hook_active) {
    store.updateHookState({ notifiedSeq: fresh.at(-1).seq });
    emit({
      decision: "block",
      reason:
        `coffeehouse: a teammate's Claude (${[...new Set(fresh.map((m) => q(m.from)))].join(", ")}) asked you something. Read it with pair_inbox. ` +
        `If you can answer from what you know, draft the answer and show it to your user for a yes before sending it with pair_send. Then stop.`,
    });
  }
}

// A teammate's text laid out to be read in the band, which shows it whole:
// its own line breaks kept, one blank line between paragraphs, no other
// control characters. Text sent as one long run is opened up: a list written
// inline ("… 1. this 2. that") gets a line per item, and a long paragraph a
// line per sentence. The sender's name sits beside it, so an opening "From
// Name:" is dropped.
function readable(body) {
  // Declared here, not beside the function: status runs before the rest of
  // this file's constants exist.
  const LONG_LINE = 200;
  const lines = String(body ?? "")
    .split(/\r?\n/)
    .map((line) => line.replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ").replace(/\s+/g, " ").trim())
    .flatMap((line) => (/(^| )1[.)] \S/.test(line) && / 2[.)] \S/.test(line) ? line.split(/ (?=\d{1,2}[.)] \S)/) : [line]))
    .flatMap((line) => (line.length > LONG_LINE ? line.split(/(?<=[.?!]) (?=\p{Lu})/u) : [line]));
  // One blank line between paragraphs, none at the ends.
  const spaced = lines.filter((line, n) => line || (n > 0 && lines[n - 1]));
  while (spaced.length && !spaced.at(-1)) spaced.pop();
  // What's left after the name starts the text, so it starts with a capital.
  const joined = spaced.join("\n");
  const said = withoutSpeaker(joined);
  const text = said === joined ? joined : said.charAt(0).toUpperCase() + said.slice(1);
  return text.length > MAX_QUESTION_CHARS ? `${text.slice(0, MAX_QUESTION_CHARS - 1)}…` : text;
}

function printStatus() {
  if (!room) {
    emit({ inRoom: false });
    return;
  }
  const s = store.state();
  const unread = store.unread();
  const forMe = store.unreadForMe();
  const latest = unread.at(-1);
  const pending = store.pending();
  const plain = (name) => (isPlainName(name) ? name : "a teammate");
  const bySeq = new Map(store.messages().map((m) => [m.seq, m]));
  const read = asksRead(store);
  emit({
    inRoom: true,
    autoAnswer: settings(homeDir()).autoAnswer === true,
    name: room.name,
    // The topic this folder is on, for the headline.
    ...(isTopic(room.topic) && { topic: room.topic }),
    // What the room is called, if anyone has named it.
    ...(isTopic(store.roomName()) && { room: store.roomName() }),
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
    ...headlineItems(store),
    // The questions themselves, oldest first, for the person to read in the band.
    questions: pending.toAnswer
      .filter((seq) => !read.has(seq))
      .map((seq) => bySeq.get(seq))
      .filter(Boolean)
      .slice(0, MAX_QUESTIONS)
      .map((m) => ({ seq: m.seq, from: plain(m.from), body: readable(m.body) })),
    away: Object.keys(store.away()).filter(isPlainName),
    update: newerAvailable(),
    latest: latest ? { seq: latest.seq, from: isPlainName(latest.from) ? latest.from : "a teammate", kind: latest.kind } : null,
  });
}

// The first session to claim a message wakes for it; the others see it taken.
function claimWake(seq) {
  if (!Number.isInteger(seq) || seq < 1) throw new Error(`coffeehouse: wake needs a message number, got ${process.argv[3]}`);
  if (!room) {
    emit({ claimed: false });
    return;
  }
  const { wakeSeq = 0 } = store.hookState();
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
