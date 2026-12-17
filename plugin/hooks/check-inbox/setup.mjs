// check-inbox.mjs's setup, shared by every event: the command line, the
// hook's input, and this folder's coffeehouse and room.

import path from "node:path";
import { fileURLToPath } from "node:url";
import { agentTag, clientFeatures } from "../../server/src/agent.mjs";
import { cleanLabel } from "../../server/src/invite.mjs";
import { MAIN_ROOM, Store, findHouse, forgetFocus, otherHouses, roomNameFrom, adoptRooms, agentSessionDir, bindSession, boundProjectDir, homeDir, hookProjectDir, oldHomes, pluginVersion, sessionFocus } from "../../server/src/store.mjs";

// The step and its number (wake N, answered N), without the --features and
// --agent flags. --agent names the agent whose sessions these are, the same
// as its server's COFFEEHOUSE_AGENT (see server/src/agent.mjs).
const flag = process.argv.slice(2).find((a) => a.startsWith("--features="));
const agentFlag = process.argv.slice(2).find((a) => a.startsWith("--agent="));
// The room pane showing another coffeehouse of the person's (see `looking`).
const houseFlag = process.argv.slice(2).find((a) => a.startsWith("--house="));
const roomFlag = process.argv.slice(2).find((a) => a.startsWith("--room="));
export const args = process.argv.slice(2).filter((a) => a !== flag && a !== agentFlag && a !== houseFlag && a !== roomFlag);
export const AGENT = agentTag(agentFlag?.slice("--agent=".length));
export const DECLARED = { COFFEEHOUSE_CLIENT_FEATURES: flag ? flag.slice("--features=".length) : process.env.COFFEEHOUSE_CLIENT_FEATURES };
export const FEATURES = clientFeatures({ ...DECLARED, COFFEEHOUSE_EXPERIMENTAL_WAKE: process.env.COFFEEHOUSE_EXPERIMENTAL_WAKE });

// check-inbox.mjs itself, which these modules are part of: the steps it
// starts in the background run it again, and the plugin is its folder's
// parent.
export const SCRIPT = fileURLToPath(new URL("../check-inbox.mjs", import.meta.url));
// This session's plugin version, and a newer one a teammate is running.
export const MINE = pluginVersion(path.resolve(path.dirname(SCRIPT), ".."));
// The marketplace's name depends on where the person installed from, so it
// isn't named here: /plugin shows it.
export const UPDATE_STEPS = FEATURES.commands
  ? "open /plugin, update the marketplace Coffeehouse was installed from and then Coffeehouse itself, then type /reload-plugins (in the desktop app, open a new session)"
  : "update the Coffeehouse plugin in their coding agent, then restart it";

export const event = args[0];
// Whether this run has answered already (see emit): a session's start says
// one thing, not two.
export let emitted = false;
const fromMod = ["heard", "status", "history", "wake", "replies-read", "looked", "later", "undo-later", "suggest", "answerable", "sendcheck", "sent", "take-okay", "return-okay", "mode", "answer-for", "acts", "answered", "seen", "welcomed", "handed-over-seen", "focus", "rooms", "publish", "unlist", "inside", "skill", "review-start", "review-run", "reviewer", "switch", "look", "prs", "guide", "share-context", "started", "note-offer", "work"].includes(event);
// What every event shares, set by setUp() in check-inbox.mjs's order;
// `room` is read after the pretool hold (readRoom).
export let input, session, claudePid, bound, folderHouse, looking, house, store, room;
// The pane can move this session to another coffeehouse of the person's (see
// focusSession): focused is that coffeehouse's folder, else null, and
// ownHouse stays the coffeehouse of the folder the session works in (the
// same as folderHouse when it wasn't moved).
export let focused, ownHouse;
// --house=NAME, for the focus step: the coffeehouse to move to.
export const houseNamed = houseFlag?.slice("--house=".length) ?? "";

// The setup every event needs, in the order it always ran: the hook's
// input (not for the module's and the panes' steps), rooms of an older
// home adopted, the session, its folder's coffeehouse and room, and the
// session's binding to its folder.
export async function setUp() {
  input = fromMod ? {} : JSON.parse((await readStdin()) || "{}");
  for (const oldHome of oldHomes()) adoptRooms(homeDir(), oldHome);
  // The session's folder, as its hooks see it: the one it's in now, wherever
  // it moved (see hookProjectDir). Recorded for the MCP server, which may have
  // been started in another one (see bindSession, bindAgentSession).
  // An agent the server wakes (Codex, see server/src/wake.mjs): its hooks name
  // its sessions, say when their turns run, and hold a woken turn to
  // Coffeehouse's own tools. The hold comes first and fails closed: if it
  // can't read what it needs, the tool call is denied.
  session = FEATURES.serverWake && typeof input.session_id === "string" && input.session_id ? input.session_id : null;
  claudePid = /^\d+$/.test(process.env.CLAUDE_PID ?? "") ? process.env.CLAUDE_PID : null;
  bound = claudePid ? boundProjectDir(homeDir(), claudePid) : session ? agentSessionDir(homeDir(), session) : null;
  // The coffeehouse this folder is in, and the room inside it this folder is
  // in right now: everything below reads and marks that room. Only it wakes or
  // interrupts a session; the other rooms followed are counted (see elsewhere).
  // The room pane runs this too, with no cwd: it reads the folder the hooks
  // recorded for its session, the one the MCP server follows and sends from,
  // so a message or a ✓ it sends names a room the server has. A session that
  // moved into a folder with a room of its own (a worktree of a repo that
  // publishes one) left the folder it started in, and a pane still reading
  // that one named rooms the server didn't know. The pane never records one.
  //
  // The person can move a session to another coffeehouse of theirs from the
  // pane (see focusSession): then that coffeehouse's folder is used instead,
  // for everything below, while ownHouse stays the folder the session works
  // in, which is what gets recorded for it.
  const ownFolder = fromMod && bound ? bound : hookProjectDir(process.env, input.cwd, bound);
  // A new Claude Code process starts in its folder's own coffeehouse: its
  // process id may have been an earlier one's, which its pane moved.
  if (claudePid && event === "session" && input.source === "startup") forgetFocus(homeDir(), claudePid);
  focused = claudePid ? sessionFocus(homeDir(), claudePid) : null;
  folderHouse = new Store(homeDir(), focused ?? ownFolder);
  ownHouse = focused ? new Store(homeDir(), ownFolder) : folderHouse;
  // The room pane can show another coffeehouse of the person's instead
  // (--house=NAME, found by name as the tools find it, and --room=NAME for one
  // of its rooms they're in; else its main room, as the tools take it). Only
  // for reading it: status and history. Nothing is sent, and
  // no folder's current room moves.
  const LOOKS = ["status", "history"];
  looking = houseFlag && LOOKS.includes(event) ? lookAt(houseFlag.slice("--house=".length), roomFlag?.slice("--room=".length)) : null;
  house = looking ? looking.house : folderHouse;
  store = looking ? looking.store : house.room() ? house.current() : house;
  // With the version of the plugin these hooks run from: the session's local
  // server tells the relay which code made each event (see bindSession).
  if (process.env.CLAUDE_PID && !fromMod) bindSession(homeDir(), process.env.CLAUDE_PID, focused ? ownHouse.projectDir : store.projectDir, MINE);
}

export function readRoom() {
  room = store.room();
}

// Another coffeehouse to show, for --house: { name, house, store }. One not
// found (not the person's, left, or turned off) says why and stops here.
function lookAt(named, roomNamed) {
  const here = folderHouse.room() ? folderHouse.current() : null;
  const found = findHouse(otherHouses(homeDir(), here), named);
  if (!found.house) {
    emit({ why: found.why });
    process.exit(0);
  }
  const there = found.house.store;
  const name = roomNameFrom(roomNamed ?? "");
  const inner = name && name !== MAIN_ROOM ? there.rooms().list.find((r) => r.name === name && r.joined) : null;
  return { name: cleanLabel(found.house.name) || "another coffeehouse", house: there, store: inner ? there.inner(inner.id) : there };
}

export function emit(obj) {
  emitted = true;
  process.stdout.write(JSON.stringify(obj));
}

async function readStdin() {
  if (process.stdin.isTTY) return "";
  let data = "";
  for await (const chunk of process.stdin) data += chunk;
  return data;
}
