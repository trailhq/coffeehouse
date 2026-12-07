#!/usr/bin/env node
// Tells Claude about new Coffeehouse messages at natural pauses.
//
//   session  -> at session start, say which room this project is in
//   prompt   -> when the user sends a prompt, mention unread messages
//   stop     -> when Claude finishes a turn, if a teammate asked something
//               new, keep going once so Claude can read it and draft a reply
//   tool     -> after a tool call, mention messages that arrived since the
//               last mention, once, so a long turn doesn't miss them
//   pretool  -> before a tool call, in an agent the server wakes (Codex):
//               hold a woken turn to Coffeehouse's own tools
//   end      -> the session ended (Codex): stop waking it
//   status   -> print the room's state as JSON, for the status line mod
//   person NAME -> print what NAME last told the room as JSON, for the room
//               pane's view of their table
//   history  -> print the room's last messages from everyone, whole, as
//               JSON, for the room pane's History
//   wake N   -> claim message N for waking an idle session, so that two
//               sessions in one project folder don't both start a turn for it
//   answered N -> note that question N was answered with nobody at the
//               keyboard (auto-answer), for the headline and the inbox
//   seen     -> the person is back at the keyboard: drop those notes
//   inside PATH -> print whether PATH is inside this project's review copies,
//               after following links, for the module's hold on a woken
//               review turn
//   skill NAME -> print whether the skill NAME is instructions alone, so
//               that a woken review turn may load it (server/src/review-skill.mjs)
//
// Each prompt, tool call and stop also notes that this session had a turn
// (at most once a minute), which the server reports to the relay: it is how
// the room tells who is active from who left a session open.
//
// Reads and writes only the local store, so it is fast and never touches the network.
//
// Each agent's hooks file says what that agent can do, as the server's
// COFFEEHOUSE_CLIENT_FEATURES does (see server/src/agent.mjs):
// --features=commands,wake for Claude Code, --features=wake,server-wake for Codex. Notes
// name /coffeehouse:… commands and the skill only where the agent has them.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { agentName, clientFeatures, hint } from "../server/src/agent.mjs";
import { clearAnswered, firstWords, headlineItems, noteAnswered, presenceLine, roomPresence } from "../server/src/inbox.mjs";
import { repoInvite } from "../server/src/invite.mjs";
import { heldReviews, insideDir, reviewAsksWaiting, reviewsRoot } from "../server/src/review.mjs";
import { vetSkill } from "../server/src/review-skill.mjs";
import { STALE_SESSION_MS, WAKE_MARK, WOKEN_TOOLS, allowedInWokenReview, dropSession, isShortWake, liveSessions, wakeRules, wokenReviewRefused, WOKEN_REVIEW_REFUSAL } from "../server/src/wake.mjs";
import { Store, adoptRooms, bindAgentSession, bindSession, forgetAgentSession, homeDir, isPlainName, membershipElsewhere, newerVersion, oldHomes, pluginVersion, projectDirFrom, pruneAgentSessions, settings } from "../server/src/store.mjs";

// The step and its number (wake N, answered N), without the --features flag.
const flag = process.argv.slice(2).find((a) => a.startsWith("--features="));
const args = process.argv.slice(2).filter((a) => a !== flag);
const FEATURES = clientFeatures({ COFFEEHOUSE_CLIENT_FEATURES: flag ? flag.slice("--features=".length) : process.env.COFFEEHOUSE_CLIENT_FEATURES });

// This session's plugin version, and a newer one a teammate is running.
const MINE = pluginVersion(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."));
// The marketplace's name depends on where the person installed from, so it
// isn't named here: /plugin shows it.
const UPDATE_STEPS = FEATURES.commands
  ? "open /plugin, update the marketplace Coffeehouse was installed from and then Coffeehouse itself, and restart Claude Code"
  : "update the Coffeehouse plugin in their coding agent, then restart it";

// How many waiting questions the band can open, and how much of each.
const MAX_QUESTIONS = 5;
const MAX_QUESTION_CHARS = 2000;

const event = args[0];
const fromMod = ["status", "person", "history", "wake", "answered", "seen", "inside", "skill"].includes(event);
const input = fromMod ? {} : JSON.parse((await readStdin()) || "{}");
for (const oldHome of oldHomes()) adoptRooms(homeDir(), oldHome);
const store = new Store(homeDir(), projectDirFrom(process.env, input.cwd || process.cwd()));
// Hooks always get the session's real folder; record it for the MCP server,
// which may have been started in another one (see bindSession).
if (process.env.CLAUDE_PID) bindSession(homeDir(), process.env.CLAUDE_PID, store.projectDir);
// An agent the server wakes (Codex, see server/src/wake.mjs): its hooks name
// its sessions, say when their turns run, and hold a woken turn to
// Coffeehouse's own tools. The hold comes first and fails closed: if it
// can't read what it needs, the tool call is denied.
const session = FEATURES.serverWake && typeof input.session_id === "string" && input.session_id ? input.session_id : null;
if (FEATURES.serverWake && event === "pretool") {
  try {
    gateTool();
  } catch (err) {
    denyTool(`couldn't check whether this turn was started by a teammate's message (${err.message}), so the tool call is held. Tell your user.`);
  }
  process.exit(0);
}
const room = store.room();
if (event === "inside") {
  // Anything that can't be resolved, or that a link leads out of the copies,
  // is not inside.
  const target = args[1];
  emit({ inside: Boolean(room) && typeof target === "string" && path.isAbsolute(target) && insideDir(reviewsRoot(store), target) });
  process.exit(0);
}
if (event === "skill") {
  // Outside a room there is no review, so no skill is loaded for one.
  const projectDir = projectDirFrom(process.env, process.cwd());
  const pluginDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  let own;
  try {
    own = { name: JSON.parse(fs.readFileSync(path.join(pluginDir, ".claude-plugin", "plugin.json"), "utf8")).name, dir: pluginDir };
  } catch {}
  emit(room ? vetSkill(args[1], { projectDir, copiesRoot: reviewsRoot(store), own }) : { ok: false, why: "this folder is in no room" });
  process.exit(0);
}
if (event === "status") {
  printStatus();
  process.exit(0);
}
if (event === "person") {
  printPerson(args[1]);
  process.exit(0);
}
if (event === "history") {
  printHistory();
  process.exit(0);
}
if (event === "wake") {
  claimWake(Number(args[1]));
  process.exit(0);
}
if (event === "answered" || event === "seen") {
  if (room && event === "answered") noteAnswered(store, Number(args[1]));
  if (room && event === "seen") clearAnswered(store);
  emit({ ok: Boolean(room) });
  process.exit(0);
}
if (session && event === "end") {
  forgetSession();
  forgetAgentSession(homeDir(), session);
  process.exit(0);
}
// Which folder this session is in, for the server: Codex starts it from a
// background process in another folder, and names the session in requests.
if (session && (event === "session" || event === "prompt")) bindAgentSession(homeDir(), session, store.projectDir);
if (session && event === "session") startSession();
if (session && event === "prompt") startTurn();
if (session && event === "tool") {
  touchSession();
  noteWokenAnswer();
}
if (!room) {
  if (event === "session") offerRepoRoom();
  if (event === "stop") endTurn();
  process.exit(0);
}

if (event === "prompt" || event === "tool" || event === "stop") {
  try {
    store.noteTurn({ session: typeof input.session_id === "string" ? input.session_id : null, prompt: event === "prompt" ? String(input.prompt ?? "") : null });
  } catch {
    // Presence is never worth failing a hook for.
  }
}

// Names come from teammates; show only plain ones, quoted.
const q = (name) => (isPlainName(name) ? `"${name}"` : '"(unnamed)"');
// Who sent these, with the agent each came from: "Priya"'s Codex.
const labels = (messages) => [...new Set(messages.map((m) => `${q(m.from)}'s ${agentName(m.client)}`))].join(", ");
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
  const { others } = roomPresence(store.state(), room.name);
  const lines = [
    FEATURES.commands
      ? `This project is in a coffeehouse as ${room.name}. Teammates' Claudes can send you notes; use the coffeehouse skill.`
      : `This project is in a coffeehouse as ${room.name}. Teammates' coding agents can send you notes: read them with pair_inbox, and show your user any message word for word, for their yes, before sending it with pair_send.`,
  ];
  if (unread.length) lines.push(`${summary}. Read them with pair_inbox when it fits.`);
  if (others.length) lines.push(presenceLine(store.state(), room.name, { show: q }));
  emit({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: lines.join(" ") } });
} else if (event === "prompt") {
  const lines = [];
  // Claude Code's wake is one line, so that the person isn't shown a
  // paragraph of rules each time. The rules for the turn are given here, and
  // the module is told they were (it sends them itself if this never runs).
  // They are the person's standing words; no message chooses a prompt's text.
  if (isShortWake(input.prompt)) {
    lines.push(wakeRules({ autoAnswer: settings(homeDir()).autoAnswer === true, review: reviewAsksWaiting(store).length > 0 }));
    store.updateHookState({ wakeRulesAt: Date.now() });
  }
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
      lines.push(`coffeehouse update: ${changes.join("; ")}. ${presenceLine(store.state(), room.name, { show: q })}`);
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
  // Reviews this person's agent did while they were away, with decisions
  // only they can make: said once per list, when they next write.
  const waiting = heldReviews(store).filter((e) => !e.seen && isPlainName(e.author));
  const told = store.hookState().reviewsToldAt ?? 0;
  const untold = waiting.filter((e) => e.at > told);
  if (untold.length) {
    store.updateHookState({ reviewsToldAt: Math.max(...untold.map((e) => e.at)) });
    const items = untold.reduce((n, e) => n + e.human.length, 0);
    lines.push(
      `coffeehouse: you reviewed ${untold.map((e) => `${q(e.author)}'s pull request`).join(" and ")} while your user was away. ` +
        (items
          ? `${items} decision(s) only they can make are waiting, and nothing in them is approved until they decide. Tell them in one line now, and show the list (pair_review, action list) when they say so or once their request is done.`
          : `Nothing needs their decision. Tell them in one line; pair_review with action list shows what was found.`),
    );
  }
  const update = newerAvailable();
  if (update && store.hookState().updateNotified !== update) {
    store.updateHookState({ updateNotified: update });
    lines.push(`Coffeehouse ${update} is out: a teammate is running it, and this session runs ${MINE}. Tell your user in a line to update: ${UPDATE_STEPS}.`);
  }
  const mine = store.away()[room.name];
  // Only the user's own sends carry their name: the relay ties a name to its
  // member secret and the client checks the sealed sender. The note is quoted.
  if (mine) lines.push(`coffeehouse: your user is marked away in the room (their note: ${mine.note}). If they're back, offer ${hint(FEATURES, "back", "to mark them back (pair_away with away: false)")}.`);
  if (unread.length) {
    lines.push(`${summary}. Read them with pair_inbox if they could bear on this request; otherwise mention them in a line.`);
  }
  if (lines.length) {
    emit({ hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: lines.join(" ") } });
  }
} else if (event === "tool") {
  const { toolNotifiedSeq = 0 } = store.hookState();
  const fresh = forMe.filter((m) => m.seq > toolNotifiedSeq);
  if (fresh.length) {
    store.updateHookState({ toolNotifiedSeq: fresh.at(-1).seq });
    const asks = fresh.filter((m) => m.kind === "ask").length;
    emit({
      hookSpecificOutput: {
        hookEventName: "PostToolUse",
        additionalContext:
          `coffeehouse: ${fresh.length} new message(s) from ${labels(fresh)} arrived while you work${asks ? `, including ${asks} question(s)` : ""}. ` +
          `Finish your current step, then read them with pair_inbox and tell your user in a line.`,
      },
    });
  }
} else if (event === "stop") {
  const { notifiedSeq } = store.hookState();
  const fresh = asks.filter((m) => m.seq > notifiedSeq);
  // stop_hook_active means we already kept Claude going once; never loop.
  if (fresh.length && !input.stop_hook_active) {
    // Kept going: the turn is still running, and still held if it was woken.
    store.updateHookState({ notifiedSeq: fresh.at(-1).seq });
    emit({
      decision: "block",
      reason:
        `coffeehouse: a teammate (${labels(fresh)}) asked you something. Read it with pair_inbox. ` +
        `If you can answer from what you know, draft the answer and show it to your user for a yes before sending it with pair_send. Then stop.`,
    });
  } else {
    endTurn();
  }
}

// --- An agent the server wakes (see the top of this file and wake.mjs) ---

// A session starts: it can be woken, and has no turn running. Sessions not
// used for a day (closed without saying so) are forgotten, with the folders
// saved for them.
function startSession() {
  const now = Date.now();
  store.updateHookState((h) => {
    const sessions = { ...liveSessions(h.sessions, now), [session]: now };
    const kept = (map) => Object.fromEntries(Object.entries(map ?? {}).filter(([id]) => id in sessions));
    return { sessions, turns: { ...kept(h.turns), [session]: { state: "idle", at: now } }, unattended: kept(h.unattended), reviewing: kept(h.reviewing) };
  });
  pruneAgentSessions(homeDir(), STALE_SESSION_MS, now);
}

// Every hook event marks its session as the one used last, so the wake goes
// to the session the person is working in, and a session dropped after a
// wake couldn't reach it comes back.
function touchSession() {
  store.updateHookState((h) => ({ sessions: { ...h.sessions, [session]: Date.now() } }));
}

// A turn starts. It is the wake's when a wake is on its way to this session
// and the turn's text carries the mark, or has no text at all (fails closed:
// only a turn that plainly started from the person keeps every tool). A turn
// carrying the mark with no wake on its way is held too: a teammate can't
// write a turn's text, so only the person could have typed it. A woken turn
// may send answers only if auto-answer is on now, whatever it was at the wake.
function startTurn() {
  const text = typeof input.prompt === "string" ? input.prompt : "";
  const autoAnswer = settings(homeDir()).autoAnswer === true;
  const now = Date.now();
  store.updateHookState((h) => {
    const pending = h.pendingWake?.session === session ? h.pendingWake : null;
    const woken = pending ? text.trim() === "" || text.includes(WAKE_MARK) : text.includes(WAKE_MARK);
    const answers = pending?.mode === "answer" && autoAnswer;
    return {
      sessions: { ...h.sessions, [session]: now },
      turns: { ...h.turns, [session]: { state: "running", at: now } },
      unattended: { ...h.unattended, [session]: woken ? (answers ? "answer" : "draft") : "person" },
      // Only the turn of a wake that was for a review request may review.
      reviewing: { ...h.reviewing, [session]: Boolean(woken && pending?.review === true) },
      ...(woken && pending && { pendingWake: null }),
    };
  });
}

function endTurn() {
  if (!session) return;
  const now = Date.now();
  store.updateHookState((h) => ({
    sessions: { ...h.sessions, [session]: now },
    turns: { ...h.turns, [session]: { state: "idle", at: now } },
    unattended: { ...h.unattended, [session]: null },
    reviewing: { ...h.reviewing, [session]: false },
  }));
}

function forgetSession() {
  store.updateHookState((h) => dropSession(h, session));
}

// How this turn is held: "person" (the person started it: every tool),
// "draft" or "answer" (woken), or null (no wake involved). A wake on its way
// with no prompt seen since holds the turn as a draft, in case the prompt
// hook didn't run for it. Without a session id nothing can be told apart, so
// any wake in the folder holds it.
function heldAs(h) {
  if (!session) return h.pendingWake || Object.values(h.unattended ?? {}).some((m) => m === "draft" || m === "answer") ? "draft" : null;
  const mode = h.unattended?.[session];
  if (mode) return mode;
  return h.pendingWake?.session === session ? "draft" : null;
}

function denyTool(reason) {
  emit({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: `coffeehouse: ${reason}` } });
}

// In a woken turn, only Coffeehouse's own reading and replying runs; nothing
// is sent unless auto-answer is on, and then only an answer to a question.
function gateTool() {
  const mode = heldAs(store.hookState());
  if (!mode || mode === "person") return;
  const tool = String(input.tool_name ?? "");
  const args = input.tool_input && typeof input.tool_input === "object" ? input.tool_input : {};
  // A turn woken for a review request may also review it: the review tool's
  // reading actions and nothing else. Whether it is such a turn was decided
  // when it started, from the stored messages.
  if (session && store.hookState().reviewing?.[session] === true && allowedInWokenReview(tool, args)) return;
  if (!WOKEN_TOOLS.test(tool)) {
    return denyTool(`this turn started because a teammate's message arrived while nobody was at the keyboard, so only reading and replying through Coffeehouse can run in it (not ${tool || "this tool"}). Tell your user what the message asks and wait for them.`);
  }
  // Opening the grouped inbox clears "answered for you", which only the
  // person reading it should.
  if (tool.endsWith("__pair_inbox") && args.grouped) return denyTool("with nobody at the keyboard, read the plain list: call pair_inbox without grouped.");
  if (!tool.endsWith("__pair_send")) return;
  if (mode !== "answer") return denyTool("nobody is at the keyboard and auto-answer is off, so nothing can be sent in this turn. Draft the reply and show it to your user for a yes.");
  if (args.kind !== "answer" || !Number.isInteger(args.reply_to)) {
    return denyTool("with nobody at the keyboard, only an answer to a question (kind answer, with reply_to) can be sent. Draft this one and show it to your user for a yes.");
  }
  if (wokenReviewRefused(args.review)) return denyTool(WOKEN_REVIEW_REFUSAL);
}

// An answer a woken turn delivered, noted for the inbox's "answered for you".
// One that was only queued (the relay was down) hasn't been answered yet.
function noteWokenAnswer() {
  const args = input.tool_input ?? {};
  if (store.hookState().unattended?.[session] !== "answer") return;
  if (!String(input.tool_name ?? "").endsWith("__pair_send") || args.kind !== "answer" || !Number.isInteger(args.reply_to)) return;
  if (!JSON.stringify(input.tool_response ?? "").includes("Sent as #")) return;
  noteAnswered(store, args.reply_to);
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
  const unread = store.unread();
  const forMe = store.unreadForMe();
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
    // Who of them had a turn in the last ten minutes (the rest are idle);
    // null when the relay doesn't say.
    active: roomPresence(s, room.name).active,
    unread: unread.length,
    // What's meant for me: only this pops up and wakes the session.
    unreadForMe: forMe.length,
    // How many of those ask me to review a pull request (a request or fixes
    // addressed to me): a turn woken for them may review.
    reviewAsks: reviewAsksWaiting(store).length,
    // When the prompt hook last gave a woken turn its rules.
    wakeRulesAt: store.hookState().wakeRulesAt ?? 0,
    // `agent`: which agent sent it ("Codex"), one of agentName's few words.
    latestForMe: forMe.length ? { seq: forMe.at(-1).seq, from: plain(forMe.at(-1).from), kind: forMe.at(-1).kind, agent: agentName(forMe.at(-1).client) } : null,
    toAnswer: pending.toAnswer.length,
    awaiting: pending.awaiting.length,
    // Who is waiting on me, who answered me, what was answered for me and
    // who I'm waiting on: a name and the first words of each, for the headline.
    ...headlineItems(store),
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
    people: whoIsOnWhat(s.members || [], Array.isArray(s.active) ? s.active : null),
    update: newerAvailable(),
    latest: latest ? { seq: latest.seq, from: isPlainName(latest.from) ? latest.from : "a teammate", kind: latest.kind } : null,
  });
}

// One line per teammate heard from in the last week: the last thing they
// said in the room, in their own words, cut short. Nothing new is asked of
// anyone; it is what they already said. The person's own line is first, then
// whoever is active, then whoever else is online, then whoever spoke most
// recently. `active` is null when the relay doesn't tell active from idle.
function whoIsOnWhat(online, active, now = Date.now()) {
  // Declared here, not beside the function: status runs before the rest of
  // this file's constants exist.
  const WHO_DAYS = 7;
  // A list longer than this stops being a glance; the rest are counted.
  const WHO_MAX = 6;
  const WHO_CHARS = 90;
  const here = new Set(online);
  const turned = active && new Set(active);
  // Only someone online is active or idle, and only when the relay says.
  const activity = (name) => (turned && here.has(name) ? { active: turned.has(name) } : {});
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
    .map(([name, v]) => ({ name, online: here.has(name), ...activity(name), said: v.said, ago: ago(now - v.ts), minutes: minutes(v.ts) }))
    .sort((a, b) => Number(b.active === true) - Number(a.active === true) || Number(b.online) - Number(a.online) || last.get(b.name).ts - last.get(a.name).ts);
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
  if (!room || !isPlainName(name)) {
    emit({ name: String(name ?? ""), online: false, messages: [] });
    return;
  }
  const now = Date.now();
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
      // Whole, without its opening "From Name,": the name is above it. The
      // pane draws it as markdown, so its links can be opened.
      body: whole(m.body),
      ...(m.kind === "ask" ? { answered: all.some((a) => a.reply_to === m.seq && a.from !== m.from) } : {}),
    }));
  const away = store.away()[name];
  const s = store.state();
  const online = name === room.name || (s.members || []).includes(name);
  // Active or idle, for someone else who is online, when the relay says.
  const activity = online && name !== room.name && Array.isArray(s.active) ? { active: s.active.includes(name) } : {};
  emit({ name, online, ...activity, away: away ? away.note : null, messages });
}

// The room's last messages from everyone, newest first, each whole: shown to
// the person in the room pane's History and never put in a prompt.
function printHistory() {
  // Declared here, not beside the function: this runs before the rest of
  // this file's constants exist.
  const HISTORY_MAX = 50;
  if (!room) {
    emit({ messages: [] });
    return;
  }
  const now = Date.now();
  const all = store.messages();
  const messages = all
    .filter((m) => !m.status)
    .slice(-HISTORY_MAX)
    .reverse()
    .map((m) => ({
      seq: m.seq,
      from: isPlainName(m.from) ? m.from : "a teammate",
      kind: m.kind,
      to: (Array.isArray(m.to) ? m.to : []).filter(isPlainName),
      ago: ago(now - m.ts),
      minutes: Math.max(0, Math.round((now - m.ts) / 60000)),
      body: whole(m.body),
      ...(m.kind === "ask" ? { answered: all.some((a) => a.reply_to === m.seq && a.from !== m.from) } : {}),
    }));
  emit({ messages });
}

// A teammate's message whole, for the pane to draw as markdown: its blank
// lines and fences kept (unlike readable()), no control characters but tab
// and newline, and its opening "From Name:" dropped, since the pane names who
// wrote it. Only past the relay's own cap is it cut.
function whole(body) {
  const WHOLE_CHARS = 8000;
  const text = String(body ?? "")
    .replace(/\r\n?/g, "\n")
    // Terminal colour and link escapes, whole, so pasted CLI output reads clean.
    .replace(/\u001b\[[0-?]*[ -\/]*[@-~]/g, "")
    .replace(/\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g, "")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]+/g, " ")
    .replace(/^From \p{Lu}[^\s:,]*(?: \p{Lu}[^\s:,]*){0,2}[:,.]\s*/u, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return text.length > WHOLE_CHARS ? `${text.slice(0, WHOLE_CHARS - 1)}…` : text;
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
  if (!Number.isInteger(seq) || seq < 1) throw new Error(`coffeehouse: wake needs a message number, got ${args[1]}`);
  if (!room) {
    emit({ claimed: false });
    return;
  }
  // Under the folder's lock, so two sessions can't both claim it.
  const claimed = store.updateHookState((h) => (seq > (h.wakeSeq ?? 0) ? { wakeSeq: seq } : null));
  emit({ claimed: Boolean(claimed) });
}

// A version newer than this session's that a teammate sent from, if any.
function newerAvailable() {
  const latest = store.latestVersion();
  return MINE && latest && newerVersion(latest, MINE) ? latest : null;
}

// A repo that publishes its room (see REPO_ROOM_FILES in invite.mjs) gets it offered once,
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
        `This repo has a coffeehouse for the people working on it: teammates' ${FEATURES.commands ? "Claude" : "coding-agent"} sessions share decisions and questions there. ` +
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
