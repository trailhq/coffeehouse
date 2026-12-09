import { atom, read, update } from 'claude-code'
import type { EngineInterface, RenderNode } from 'claude-code'

import type { Ask, Badge, Heard, MadeInvite, OpenRoom, Place, RoomView, RoomsHere, Seat } from '../types'
import { CARD, FEED_CLIP_ROWS, ON_BADGE, SEAT_CELLS, SEAT_SIZE, agentWord, badgeColour, clip, initialsOf, heardHow, hidesRoomText, historyText, letters, roomText, roomView, seatCells, seatSvg, shortAgo } from './room-scene'
import type { Pose, Status } from './room-scene'
import type { Hooks } from './register'
import { SEND_TOOL } from './one-yes'
import { noNodeIn } from './node'
import { coffeehouseTool } from './tool-names'

// The Coffeehouse room as a pane beside the chat, read top to bottom:
// - The header: the room's name (its own when it has one, else this
//   folder's, so a person in two rooms can tell which this is), with who is
//   active and idle and how many people under it, and Invite beside
//   them. Above the feed, how many messages are new, with Mark all read,
//   and the Unreads filter.
// - The feed: the room's messages, newest first, five at a time with Show
//   more. Nothing in it is a to-do: what was sent to you says so ("asked you"),
//   as a mention does, and any message has Reply (on hover in an app), which
//   starts the answer in the prompt box ("Reply to Anirudh's question #12
//   with: ") for the person to finish; Claude drafts it and nothing is sent
//   without their yes. A new message is written by telling Claude in the
//   prompt. When Claude already drafted a reply (in a turn it started
//   for the message), the item shows it whole, with Send, which sends it as
//   shown, and Edit, which puts it in the prompt. What you haven't looked at
//   is drawn in full, the rest dimmed: no dots, the header counts them.
// - People, under a PEOPLE heading: you first, then everyone online, each with their
//   badge (initials on their own colour, no agent's mascot), the name and their
//   agent as a word ("Prats · Codex") with a green dot after it for active or a yellow one
//   for idle, and the last thing they told the room; then who is offline, folded
//   into one line that opens.
// The line above the prompt points here: it says who is active and what
// was sent to you, and the whole line is a button that opens this pane.
// It opens by itself in an app when the session is in a room, and stays shut
// in later sessions once the person closes it, until /house.
// In an app, Ask on a teammate's row starts a question to them in the prompt.
// A long message shows its first two rows, and Read more opens it whole.
// A teammate's words are shown to the person and never put in a prompt.

const PANE = 'room'
// The presence dot's colors where it is drawn as a picture, which can't take
// the theme's names: a green and an amber that read on light and dark alike.
const DOT = { active: '#2EA043', idle: '#D29922' }
const TITLE = 'Coffeehouse'
const POLL_MS = 5000
// Kept across sessions: the person closed the pane, so it doesn't open unasked.
const CLOSED = 'roomClosed'

// Change a tag when its value's fields change: it declines what an earlier
// version stored, which outlives a reload.
const room = atom({ plugin: 'coffeehouse', key: 'room' } as const, null, { shape: 'room-8' })
// The room's History while it is open, and which messages are opened whole.
const history = atom({ plugin: 'coffeehouse', key: 'history' } as const, null, { shape: 'history-3' })
const expanded = atom({ plugin: 'coffeehouse', key: 'expanded' } as const, [], { shape: 'expanded-1' })
// How many of the feed's messages show; "Show more" adds a page.
const FEED_PAGE = 5
const feedShown = atom({ plugin: 'coffeehouse', key: 'feedShown' } as const, FEED_PAGE)
// Unreads on: the feed shows only what's new to the person. For the session.
const unreadsOnly = atom({ plugin: 'coffeehouse', key: 'unreadsOnly' } as const, false)
// The Offline line under People, opened to list them.
const offlineOpen = atom({ plugin: 'coffeehouse', key: 'offlineOpen' } as const, false)
// The invite block, opened from the header or the people list once the
// coffeehouse has a second person (with one, it is always shown).
// The Rooms list shows this many rows until it is opened.
const ROOMS_SHOWN = 8
const roomsAll = atom({ plugin: 'coffeehouse', key: 'roomsAll' } as const, false)
// How many times the pane has said that a room's row can be pressed; a
// terminal draws no pointer over a row, so it says so the first few times.
const ROOMS_HINT = 'roomsHint'
const ROOMS_HINT_TIMES = 3
let roomsHintShown = false
const inviteOpen = atom({ plugin: 'coffeehouse', key: 'inviteOpen' } as const, false)
// The folder the room was found from. The session's folder moves when Claude
// changes into a subfolder or another checkout; the room stays where it was.
const home = atom({ plugin: 'coffeehouse', key: 'home' } as const, null)
// Outside a room, the rooms to open or join instead (check-inbox's `rooms`);
// in a room of one, whether its repo could be offered it.
const rooms = atom({ plugin: 'coffeehouse', key: 'rooms' } as const, null, { shape: 'rooms-1' })
// The repo room being joined from the pane, and the name typed for it.
const joining = atom({ plugin: 'coffeehouse', key: 'joining' } as const, null, { shape: 'joining-1' })
const joinName = atom({ plugin: 'coffeehouse', key: 'joinName' } as const, null)
// Folders whose room the person chose to keep invite-only: not offered again.
const keptPrivate = atom({ plugin: 'coffeehouse', key: 'keptPrivate' } as const, [])
const KEPT_PRIVATE = 'keptPrivate'
// A coffeehouse started from this pane in this session: only then is Share
// with the repo offered (once, under Rooms). Not after a New room, and not
// in a coffeehouse joined or started some other time.
const startedHere = atom({ plugin: 'coffeehouse', key: 'startedHere' } as const, false)
// The invite made from the pane in a room of one: the two messages to send a
// teammate, kept while the session lasts so a redraw doesn't make another.
const madeInvite = atom({ plugin: 'coffeehouse', key: 'madeInvite' } as const, null, { shape: 'madeInvite-1' })
// The invite was copied: its hint says so until another code is made.
const inviteCopied = atom({ plugin: 'coffeehouse', key: 'inviteCopied' } as const, false)
// New room, pressed: its form is open, with the name typed so far and what
// was wrong with the last try (said beside the field).
const newRoomOpen = atom({ plugin: 'coffeehouse', key: 'newRoomOpen' } as const, false)
const newRoomName = atom({ plugin: 'coffeehouse', key: 'newRoomName' } as const, '')
const newRoomError = atom({ plugin: 'coffeehouse', key: 'newRoomError' } as const, null)
// The field a form tried to put the keyboard in and couldn't (the prompt box
// held text, or a dialog was up): it then says to click it.
const fieldNoKeys = atom({ plugin: 'coffeehouse', key: 'fieldNoKeys' } as const, null)
// What was wrong with the name typed to start a coffeehouse, beside its field.
const startError = atom({ plugin: 'coffeehouse', key: 'startError' } as const, null)
// A room's name: lowercase letters, digits and hyphens (the server's rule).
const ROOM_NAME = /^[a-z0-9][a-z0-9-]{0,31}$/
// The one line under every form in the pane, so where to type and how to
// leave read the same everywhere.
export const FORM_KEYS = 'Tab moves · Enter confirms · Esc cancels'
// A name start and join take.
const PLAIN_NAME = /^[A-Za-z0-9 .'_-]{1,32}$/

async function projectDir($: EngineInterface): Promise<string> {
  return (await read($, home)) ?? (await sessionRoot($))
}

// The session's project folder, the one Coffeehouse's server and hooks keep
// its room for. That is the hooks' own CLAUDE_PROJECT_DIR: the server follows
// the folder they bind (see bindSession), and a session moved into a worktree
// after it started keeps it at the folder it started in while session.root()
// names the worktree, so the pane would read a folder with no room. A value
// still "${...}" is a placeholder, not a folder. Without hookEnv, the
// session's root (moved by /cd or the app, not by a shell `cd`); before
// Claude Code 2.1.335, the folder the session runs in.
async function sessionRoot($: EngineInterface): Promise<string> {
  try {
    const dir = (await $.process.hookEnv()).CLAUDE_PROJECT_DIR
    if (typeof dir === 'string' && dir && !/^\$\{[^}]+\}/.test(dir)) return dir
  } catch {
    // Older Claude Code.
  }
  try {
    const root = await $.session.root()
    if (typeof root === 'string' && root) return root
  } catch {
    // Older Claude Code.
  }
  return await $.session.cwd()
}

// Runs one of the plugin's scripts through scripts/node.sh (node.ts says
// why). Where there is no `sh` to run it (Windows outside Git Bash), it runs
// `node` as it always did.
async function runNode($: EngineInterface, args: string[], init: Parameters<EngineInterface['process']['run']>[1]) {
  let ran
  try {
    ran = await $.process.run(['sh', `${$.plugin.root}/scripts/node.sh`, ...args], init)
  } catch (err) {
    if (!/ENOENT/.test(err instanceof Error ? err.message : String(err))) throw err
    return await $.process.run(['node', ...args], init)
  }
  const noNode = noNodeIn(ran)
  if (noNode) throw noNode
  return ran
}

// Runs check-inbox from the project folder it finds the room from.
async function checkInbox($: EngineInterface, args: string[], dir: string): Promise<unknown> {
  const env = { CLAUDE_PROJECT_DIR: dir }
  const ran = await runNode($, [`${$.plugin.root}/hooks/check-inbox.mjs`, ...args], { env, timeoutMs: 5000 })
  if (ran.exitCode !== 0) throw new Error(ran.stderr.trim() || `check-inbox exited ${ran.exitCode}`)
  return JSON.parse(ran.stdout)
}

async function readRoom($: EngineInterface): Promise<RoomView> {
  try {
    const dir = await projectDir($)
    // `--pane` changes nothing in the script; it tells the pane's reads apart
    // from the headline's.
    const status = (await checkInbox($, ['status', '--pane'], dir)) as Status
    if (typeof status.archivedFrom === 'string' && status.archivedFrom) await sayArchived($, status.archivedFrom, dir)
    const view = roomView(status)
    if (view.kind === 'room' && (await read($, home)) === null) await update($, home, () => dir)
    return view
  } catch (err) {
    const why = (err instanceof Error ? err.message : String(err)).replace(/\s+/g, ' ').trim()
    return { kind: 'error', why: why.length > 120 ? `${why.slice(0, 119)}…` : why }
  }
}

// The room this folder was in was archived by someone else: the folder is
// in main now. Said once, as a toast and a line in the transcript; then the
// folder is moved to main for good, so it isn't said again. Its agent hears
// it from the prompt hook.
async function sayArchived($: EngineInterface, name: string, dir: string): Promise<void> {
  const line = `#${name} was archived; you're in main now.`
  $.ui.toast(line, { timeoutMs: 8000 })
  $.ui.log(line)
  await checkInbox($, ['switch', 'main'], dir).catch(() => undefined)
}

async function readRooms($: EngineInterface): Promise<RoomsHere | null> {
  try {
    const found = (await checkInbox($, ['rooms', '--pane'], await projectDir($))) as Partial<RoomsHere>
    // An older script answers `rooms` with its status: nothing to list.
    return found.here && Array.isArray(found.joined) && Array.isArray(found.open) ? (found as RoomsHere) : null
  } catch {
    return null
  }
}

async function readHistory($: EngineInterface): Promise<Heard[]> {
  const got = (await checkInbox($, ['history'], await projectDir($))) as { messages?: Heard[] }
  return got.messages ?? []
}

// The pane reads the room every few seconds only once it has found one, so
// a session outside a room runs nothing for it. Reset as the module
// registers: a reload starts a new timer, as it re-runs session.start.
let ticking = false
// The folder whose rooms were last read for a room of one, so its repo is
// looked at once a pane, not on every poll.
let roomsReadFor: string | null = null
// Whether the pane was opened and not closed since.
let paneOpen = false

// Outside a room, the rooms to open or join instead; in a room of one,
// whether its repo could be offered it. Read from this computer (no relay
// asked) as the pane opens, not on the room's own polls.
async function refreshRooms($: EngineInterface, view: RoomView): Promise<void> {
  const dir = await projectDir($)
  const alone = view.kind === 'room' && view.memberCount !== null && view.memberCount <= 1
  if (view.kind !== 'outside' && !(alone && roomsReadFor !== dir)) return
  roomsReadFor = dir
  const found = await readRooms($)
  if (JSON.stringify(await read($, rooms)) !== JSON.stringify(found)) await update($, rooms, () => found)
}

// Writes a value only when it changed, so a quiet room draws nothing new.
// `withRooms`: the pane is opening, or a room was started, joined or left.
async function poll($: EngineInterface, withRooms = false): Promise<RoomView> {
  const next = await readRoom($)
  if (next.kind === 'room' && !ticking) {
    ticking = true
    $.clock.every(POLL_MS, () => void poll($).catch(() => undefined))
  }
  if (JSON.stringify(await read($, room)) !== JSON.stringify(next)) await update($, room, () => next)
  if (withRooms) await refreshRooms($, next)
  // The room's messages are the feed, so they're read on every poll while
  // in a room (a local file, no network).
  const heard = await read($, history)
  if (next.kind === 'room') {
    const fresh = await readHistory($).catch(() => heard)
    if (fresh && JSON.stringify(fresh) !== JSON.stringify(heard)) await update($, history, () => fresh)
  }
  // Only messages still on view stay opened, so the list can't grow forever.
  const onView = new Set([...((await read($, history)) ?? []), ...(next.kind === 'room' ? next.fresh : [])].map(m => m.seq))
  const opened = await read($, expanded)
  if (opened.some(seq => !onView.has(seq))) await update($, expanded, () => opened.filter(seq => onView.has(seq)))
  return next
}

// Outside a room the pane reads nothing on a timer. When the session
// settles in another folder (Claude moved it during a turn, or /cd did), the
// pane reads that folder's room, or the rooms to open or join from there.
// Called as the main turn ends (the headline's turn.complete hook, as a
// plugin may hook an event once without a matcher) and after /cd, not on
// session.state: older Claude Code (2.1.317, for one) has no such event, and
// an event it doesn't know stops this whole hooks module loading, so the
// pane, the headline and wakes would all be gone.
async function followFolder($: EngineInterface): Promise<void> {
  if (paneOpen && (await read($, room))?.kind !== 'room' && (await projectDir($)) !== roomsReadFor) {
    await poll($, true)
  }
}

// Back to the room view: nothing opened whole, and the feed back to its
// first few messages.
async function resetView($: EngineInterface): Promise<void> {
  await update($, expanded, () => [])
  await update($, feedShown, () => FEED_PAGE)
  await update($, joining, () => null)
  await update($, joinName, () => null)
}

// A message's words as drawn: a run of 32 or more characters with no space
// (a long path, say) gets a zero-width break every 24, so it wraps inside the
// pane instead of pushing past its edge. Left whole, so they copy exactly:
// links, so they open; code in backticks; and hashes, such as a commit's.
// Counted in characters, not UTF-16 units, so an emoji is never split.
export function breakable(text: string): string {
  return text
    .split(/(```[\s\S]*?```|`[^`\n]*`)/u)
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part.replace(/\S{32,}/gu, run => (/:\/\/|[0-9a-f]{32,}/iu.test(run) ? run : run.replace(/(.{24})/gu, '$1\u200b'))),
    )
    .join('')
}

// Opens a long message whole, or clips it again.
async function toggleOpen($: EngineInterface, seq: number): Promise<void> {
  await update($, expanded, opened => (opened.includes(seq) ? opened.filter(s => s !== seq) : [...opened, seq]))
}

// Starts a question to a teammate in the prompt box; the person finishes it
// and Claude drafts it for their yes. Their agent by its word when known
// ("Ask Prats's Codex"), else "agent": no agent is assumed.
async function askPrompt($: EngineInterface, name: string, agent?: string): Promise<void> {
  await $.prompt.fill({ text: `Ask ${name}'s ${agentWord(agent) ?? 'agent'} ` })
}

// The room, or its messages, as /room prints it over Remote Control. It
// reuses what opening the pane just read; only messages that failed to load
// there are read again, so the phone doesn't wait on the same reads twice.
async function roomAsText($: EngineInterface, view: RoomView, wantsHistory: boolean): Promise<string> {
  if (!wantsHistory || view.kind !== 'room') return roomText(view)
  const heard = await read($, history)
  if (heard) return historyText(heard, view.me?.who)
  try {
    return historyText(await readHistory($), view.me?.who)
  } catch (err) {
    return `${CARD} · couldn't read the room's history: ${errorText(err)}`
  }
}

function errorText(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).replace(/\s+/g, ' ').trim() || 'unknown error'
}

// send as this session names Coffeehouse's server (mcp__<server>__send),
// found once.
type McpTool = `mcp__${string}__${string}`
let sendTool: McpTool | null = null
async function findSendTool($: EngineInterface): Promise<McpTool | null> {
  sendTool ??= ((await $.tool.list()).map(t => t.name).find(name => SEND_TOOL.test(name)) as McpTool | undefined) ?? null
  return sendTool
}

type Sent = { said: string; isError: boolean }

// Another of Coffeehouse's tools, as this session names it, found once each.
// Not found isn't kept: the server may still be connecting.
const toolNames = new Map<string, McpTool>()
async function findTool($: EngineInterface, name: string): Promise<McpTool | null> {
  if (!toolNames.has(name)) {
    const pattern = coffeehouseTool(name)
    const found = (await $.tool.list()).map(t => t.name).find(n => pattern.test(n)) as McpTool | undefined
    if (found) toolNames.set(name, found)
  }
  return toolNames.get(name) ?? null
}

async function callSend($: EngineInterface, tool: McpTool, args: Record<string, unknown>, consent: string): Promise<Sent> {
  return callServer($, tool, 'send', args, consent)
}

// Straight to Coffeehouse's own server: a plugin's call to an MCP server asks
// nothing more. Claude Code before 2.1.335 refuses that call, so there it goes
// as a tool call instead, which that version asks about once more.
async function callServer($: EngineInterface, tool: McpTool, name: string, args: Record<string, unknown>, consent: string): Promise<Sent> {
  const server = tool.slice('mcp__'.length, -`__${name}`.length)
  let direct: Awaited<ReturnType<EngineInterface['mcp']['call']>> | undefined
  try {
    direct = await $.mcp.call(server, name, args)
  } catch (err) {
    // Only a call the engine refused, which sent nothing, is tried again:
    // the server answers its own failures as a result, not by throwing.
    const why = err instanceof Error ? err.message : String(err)
    if (!/\$\.mcp\.call|not a function/.test(why)) throw err
    direct = undefined
  }
  if (direct) return { said: direct.content.map(c => (c.type === 'text' ? c.text : '')).join(' ').trim(), isError: direct.isError }
  const sent = await $.tool.call({ tool, ...args, consent })
  if (sent.deny !== undefined) return { said: sent.deny, isError: true }
  return { said: sent.text ?? '', isError: sent.isError === true }
}

// Send on a suggested reply: the press is the person's yes, to the words the
// card shows whole, so it goes out as shown with no second question. The
// question leaves Needs you once the answer is in.
async function sendSuggested($: EngineInterface, ask: Ask): Promise<void> {
  const failed = (why: string) => $.ui.toast(`Coffeehouse couldn't send the reply to ${ask.from}: ${why}`, { timeoutMs: 8000 })
  try {
    const tool = await findSendTool($)
    if (!tool || !ask.draft) return void failed("send isn't available in this session")
    const { said, isError } = await callSend(
      $,
      tool,
      { kind: 'answer', reply_to: ask.seq, body: ask.draft },
      `The user pressed Send on the suggested reply to ${ask.from}'s question in the Coffeehouse room pane.`,
    )
    if (isError) return void failed(said || 'the server refused it')
    // The relay was out of reach: it goes when the connection is back.
    const queued = said.startsWith('Queued')
    $.ui.log(`${queued ? 'Queued for' : 'Sent to'} ${ask.from}: ${ask.draft}`)
    $.ui.toast(queued ? `Queued for ${ask.from}: it goes out when Coffeehouse reconnects` : `Sent to ${ask.from}`, { timeoutMs: 4000 })
    await poll($)
  } catch (err) {
    failed(err instanceof Error ? err.message : String(err))
  }
}

// Edit puts the reply in the prompt box, named for the question it answers,
// for the person to change. Claude shows what they wrote and asks before it
// goes, as for every message (one-yes.ts).
async function editSuggested($: EngineInterface, ask: Ask): Promise<void> {
  await $.prompt.fill({ text: `${replyStart(ask.from, 'ask', ask.seq)}${ask.draft ?? ''}` })
}

// Reply starts the answer in the prompt box, naming whose message it is and
// its number, for the person to finish with what to say. Claude reads the
// message itself by its number: the teammate's words are never copied into
// the person's prompt, where they would read as the person's own.
export function replyStart(from: string, kind: string, seq: number, mine = false): string {
  const what = kind === 'ask' ? 'question' : 'message'
  return mine ? `Follow up on my ${what} #${seq} with: ` : `Reply to ${from}'s ${what} #${seq} with: `
}

async function replyPrompt($: EngineInterface, from: string, kind: string, seq: number, mine = false): Promise<void> {
  await $.prompt.fill({ text: replyStart(from, kind, seq, mine) })
}

// Open on a room kept in another folder: the session has to move there. In
// an app Claude moves it, so it starts in the prompt box; in a terminal only
// /cd moves a session, so that's what's filled in.
async function openElsewhere($: EngineInterface, place: Place, graphic: boolean): Promise<void> {
  if (!graphic) return void (await moveWithCd($, place, `Send it to move this session to ${place.label}, where its coffeehouse is.`))
  await $.prompt.fill({ text: `Move this session to ${place.path} and open its coffeehouse.` })
}

async function moveWithCd($: EngineInterface, place: Place, then: string): Promise<void> {
  await $.prompt.fill({ text: `/cd ${place.path}` })
  $.ui.toast(then, { timeoutMs: 8000 })
}

async function startJoin($: EngineInterface, entry: OpenRoom): Promise<void> {
  await update($, joinName, () => null)
  await update($, joining, () => entry)
}

async function cancelJoin($: EngineInterface): Promise<void> {
  await update($, joining, () => null)
  await update($, joinName, () => null)
}

// Join as <name>, pressed: the press is the person's yes. A room this folder
// publishes is joined here and now. One in another folder needs the session
// there first: in an app Claude moves it and joins, so it starts in the
// prompt box; in a terminal /cd moves it, and the pane joins from there.
async function confirmJoin($: EngineInterface, entry: OpenRoom, typed: string, graphic: boolean): Promise<void> {
  const name = typed.trim()
  if (!PLAIN_NAME.test(name)) return void $.ui.toast("A name is 1 to 32 plain letters (A to Z), digits, spaces or . ' _ -", { timeoutMs: 6000 })
  if (!entry.here || !entry.invite) {
    await cancelJoin($)
    if (!graphic) return void (await moveWithCd($, entry, `Send it to move this session to ${entry.label}, then join its coffeehouse from /house.`))
    await $.prompt.fill({ text: `Move this session to ${entry.path}, then join the coffeehouse it publishes in ${entry.file}, as ${name}.` })
    return
  }
  const failed = (why: string) => $.ui.toast(`Coffeehouse couldn't join ${entry.label}: ${why}`, { timeoutMs: 8000 })
  try {
    const tool = await findTool($, 'join')
    if (!tool) return void failed("join isn't available in this session")
    const { said, isError } = await callServer(
      $,
      tool,
      'join',
      { invite: entry.invite, name },
      `The user pressed Join as ${name} on the room ${entry.label} publishes, in the Coffeehouse room pane.`,
    )
    if (isError) return void failed(said || 'the server refused it')
    // What join answers is a brief for Claude; the person gets their
    // own line, and the sign-in code whole when the room asks for one.
    if (/sign in with GitHub/i.test(said)) {
      $.ui.log(said)
      $.ui.toast(`Joined ${entry.label} as ${name}. Sign in with GitHub to read and send: the code is in the chat.`, { timeoutMs: 10000 })
    } else if (/couldn't reach the relay/i.test(said)) {
      $.ui.log(`Joined the coffeehouse ${entry.label} publishes, as ${name}. The relay can't be reached yet; Coffeehouse keeps trying.`)
      $.ui.toast(`Joined ${entry.label} as ${name}. Connecting when the relay can be reached.`, { timeoutMs: 8000 })
    } else {
      $.ui.log(`Joined the coffeehouse ${entry.label} publishes, as ${name}.`)
      $.ui.toast(`Joined ${entry.label} as ${name}`, { timeoutMs: 4000 })
    }
    await resetView($)
    await poll($, true)
  } catch (err) {
    failed(err instanceof Error ? err.message : String(err))
  }
}

// An invite pasted into the pane goes to the join command in the prompt box,
// with the name last used, for the person to send: a code like
// K7QM-4XPA-9RTW-HD3F (a relay may come in front of it, relay.example.com/…),
// or the older up1. text. Only its shape is checked here; join reads it.
// A relay's host names a domain (a dot), a port, or localhost, as join reads it.
const CODE_SHAPE = /^(?:(?:https?:\/\/)?(?:[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+(?::\d{1,5})?|[A-Za-z0-9.-]+:\d{1,5}|localhost)\/)?[0-9A-Za-z]{4}(?:[\s-]*[0-9A-Za-z]{4}){3}$/
async function joinInvite($: EngineInterface, value: string, name: string | null): Promise<void> {
  const pasted = value.trim()
  // Spaces in a code would split the command's arguments: dashes instead.
  const invite = CODE_SHAPE.test(pasted) ? pasted.replace(/\s+/g, '-') : pasted
  if (!CODE_SHAPE.test(pasted) && !/^up1\.[A-Za-z0-9_-]+$/.test(pasted)) {
    return void $.ui.toast('Paste the invite code, like K7QM-4XPA-9RTW-HD3F.', { timeoutMs: 6000 })
  }
  await $.prompt.fill({ text: `/coffeehouse:join ${invite}${name ? ` ${name}` : ''}` })
}

// Start a coffeehouse, pressed: the press is the person's yes. It is made
// here and now, open to whoever they invite (invite-only is a command away),
// and the pane goes straight to the invite to send.
async function startCoffeehouse($: EngineInterface, typed: string): Promise<void> {
  const name = typed.trim()
  if (!PLAIN_NAME.test(name)) {
    // Said beside the field, with the keyboard back in it.
    await update($, startError, () => (name ? "Use 1 to 32 plain letters, digits, spaces or . ' _ -" : 'Type the name teammates should see first.'))
    await focusField($, 'start-name')
    return
  }
  await update($, startError, () => null)
  const failed = (why: string) => $.ui.toast(`Coffeehouse couldn't start: ${why}`, { timeoutMs: 8000 })
  try {
    const tool = await findTool($, 'start')
    if (!tool) return void failed("start isn't available in this session yet; try again in a moment, or /coffeehouse:start")
    const { said, isError } = await callServer($, tool, 'start', { name, visibility: 'public', share_with_repo: false }, `The user pressed Start as ${name} in the Coffeehouse pane.`)
    // The server's own plain sentence, with the pane's way to try again.
    if (isError && /^Coffeehouse couldn't reach its server/.test(said)) return void $.ui.toast(said.trim().replace(/try again\.$/, 'press Start again.'), { timeoutMs: 8000 })
    if (isError) return void failed(said.replace(/\s+/g, ' ').trim().slice(0, 200) || 'the server refused it')
    if (/^No coffeehouse was started/.test(said)) {
      roomsReadFor = null
      await poll($, true)
      return void $.ui.toast('This repo already has a coffeehouse. Join it from the list.', { timeoutMs: 8000 })
    }
    $.ui.log(`Started a coffeehouse here as ${name}. Its first room is main. Next: invite a teammate (/house shows the code).`)
    await update($, startedHere, () => true)
    await resetView($)
    await poll($, true)
    const messages = inviteMessages(said)
    if (messages) await update($, madeInvite, () => ({ ...messages, oneTime: false }))
  } catch (err) {
    failed(err instanceof Error ? err.message : String(err))
  }
}

// A room inside the coffeehouse, pressed in the switcher: this folder moves
// to it (it already follows it), and the pane reads that room.
async function switchRoom($: EngineInterface, name: string): Promise<void> {
  try {
    const got = (await checkInbox($, ['switch', name], await projectDir($))) as { ok: boolean }
    if (!got.ok) return void $.ui.toast(`Coffeehouse couldn't switch to ${name}. Try /room ${name}.`, { timeoutMs: 6000 })
    $.ui.toast(`You're in ${name} now.`, { timeoutMs: 4000 })
    await poll($, true)
  } catch (err) {
    $.ui.toast(`Coffeehouse couldn't switch rooms: ${err instanceof Error ? err.message : String(err)}`)
  }
}

// New room, pressed: its form opens with the keyboard in the name field, so
// typing goes there at once.
async function newRoom($: EngineInterface): Promise<void> {
  await update($, newRoomOpen, () => true)
  await update($, newRoomError, () => null)
  await focusField($, 'new-room-name')
}

// Puts the keyboard in a field of the pane. A pane holds no keys until it is
// given them, so it asks for them first (open with focus, which the surface
// grants while the prompt box is empty), then moves the ring onto the field.
// Refused, the field says to click it.
// `quiet`: a try as the pane opens (which asked for the keys itself);
// refused, the form is left as drawn (the person may be typing in the prompt
// box).
async function focusField($: EngineInterface, key: string, quiet = false): Promise<boolean> {
  if (!quiet) await $.ui.open({ id: PANE, title: TITLE, focus: true }).catch(() => undefined)
  const got = await $.ui.focus({ requestId: PANE, key }).catch((err: unknown) => ({ deny: String(err) }))
  const ok = !(got && typeof got === 'object' && 'deny' in got && got.deny)
  if (!quiet || ok) await update($, fieldNoKeys, () => (ok ? null : key))
  return ok
}

async function closeNewRoom($: EngineInterface): Promise<void> {
  await update($, newRoomOpen, () => false)
  await update($, newRoomName, () => '')
  await update($, newRoomError, () => null)
}

// Create, pressed (or Enter in the name field): the room tool starts it, as
// /room <name> would after the person's yes; the press is the yes. With no
// name, or a name the server won't take, the keyboard goes back to the field
// and the reason is said beside it.
async function createRoom($: EngineInterface, typed: string): Promise<void> {
  const name = typed.trim().replace(/^#/, '').toLowerCase()
  const refuse = async (why: string) => {
    await update($, newRoomError, () => why)
    await focusField($, 'new-room-name')
  }
  if (!name) return refuse('Type a name first.')
  if (!ROOM_NAME.test(name) || name === 'main') return refuse(name === 'main' ? '"main" is taken: every coffeehouse has it.' : 'Use lowercase letters, digits and hyphens.')
  try {
    const tool = await findTool($, 'room')
    if (!tool) return void (await $.prompt.fill({ text: `/room ${name}` }))
    const { said, isError } = await callServer($, tool, 'room', { action: 'create', name }, `The user pressed Create for the room ${name} in the Coffeehouse pane.`)
    // The server's words are the tool's ("Open it with action …"): the
    // pane says where to press instead.
    if (isError || /^There's already a room/.test(said)) return refuse(said.replace(/\s+/g, ' ').trim().replace(/ Open it with action "open"\.$/, ' Pick it under Rooms to join it.').slice(0, 160))
    await closeNewRoom($)
    // Started here, not found already there: the server's note for main
    // goes to the agent on the next prompt (as a switch does), so it offers
    // the note for a yes, as /room's create does.
    const started = /^Started /.test(said)
    const offered = started && ((await checkInbox($, ['note-offer', name], await projectDir($)).catch(() => null)) as { ok?: boolean } | null)?.ok === true
    const done = said.match(/^[^\n]*?now\./)?.[0] ?? `You're in ${name} now.`
    $.ui.toast(offered ? `${done} Claude offers a note for main with your next message.` : done, { timeoutMs: 6000 })
    await poll($, true)
  } catch (err) {
    await refuse(err instanceof Error ? err.message : String(err))
  }
}

// A room this folder isn't in yet, pressed: the server joins it and this
// folder is in it, as /room <name> would. Where the server can't be called,
// the command goes in the prompt box.
async function joinRoom($: EngineInterface, name: string): Promise<void> {
  try {
    const tool = await findTool($, 'room')
    if (!tool) return void (await $.prompt.fill({ text: `/room ${name}` }))
    const { said, isError } = await callServer($, tool, 'room', { action: 'open', name }, `The user pressed the room ${name} in the Coffeehouse pane.`)
    if (isError) return void $.ui.toast(`Coffeehouse couldn't join ${name}: ${said.replace(/\s+/g, ' ').trim().slice(0, 160)}`, { timeoutMs: 8000 })
    $.ui.toast(`You're in ${name} now.`, { timeoutMs: 4000 })
    await poll($, true)
  } catch (err) {
    $.ui.toast(`Coffeehouse couldn't join ${name}: ${err instanceof Error ? err.message : String(err)}`)
  }
}

// Share with the repo, pressed: the room's invite goes into the repo's
// .coffeehouse.json, for the person to commit.
async function shareWithRepo($: EngineInterface, label: string): Promise<void> {
  const failed = (why: string) => $.ui.toast(`Coffeehouse couldn't share the coffeehouse: ${why}`, { timeoutMs: 8000 })
  try {
    const got = (await checkInbox($, ['publish', '--pane'], await projectDir($))) as { ok: boolean; file?: string; why?: string }
    if (!got.ok) return void failed(got.why ?? 'unknown reason')
    $.ui.toast(`Added ${got.file} to ${label}. Commit it, and the coffeehouse is offered to whoever works there.`, { timeoutMs: 8000 })
    roomsReadFor = null
    await poll($, true)
  } catch (err) {
    failed(err instanceof Error ? err.message : String(err))
  }
}

// The two commands in what the start and invite tools answer, each in a
// code block of its own (see inviteReply in server/src/agent.mjs): the join
// command, then the install command. Null when no invite was made, and the
// answer says why.
export function inviteMessages(said: string): { install: string; join: string } | null {
  const blocks = [...said.matchAll(/```text\n([\s\S]*?)\n```/g)].map(m => (m[1] ?? '').trim())
  const [join, install] = blocks
  return blocks.length === 2 && install && join ? { install, join } : null
}

// The code in a join command, to show on a line of its own; null for an
// older, long invite, which is copied and not read.
export function inviteCode(join: string): string | null {
  return join.match(/[0-9A-HJKMNP-TV-Z]{4}(?:-[0-9A-HJKMNP-TV-Z]{4}){3}/)?.[0] ?? null
}

// The one message Copy invite copies, ready to paste to a teammate: how to
// join, then the install command for someone who doesn't have Coffeehouse.
export function inviteToPaste(made: { install: string; join: string }): string {
  return `Join my coffeehouse in Claude Code: Coffeehouse lets our Claude Code sessions share what they're doing and ask each other questions.\n\nNo Coffeehouse yet? Run this first, then restart Claude Code:\n${made.install}\n\nThen join with:\n${made.join}`
}

// Copy invite, pressed: the code with how to join, on the clipboard; the
// hint under it then says it was copied.
async function copyInvite($: EngineInterface, made: { install: string; join: string }, surface: Parameters<EngineInterface['ui']['copy']>[0]['surface']): Promise<void> {
  try {
    const copied = await $.ui.copy({ text: inviteToPaste(made), surface })
    if (copied.isCopied) return void (await update($, inviteCopied, () => true))
  } catch {
    // Said below.
  }
  $.ui.toast("Couldn't copy the invite: select the code in the pane instead", { timeoutMs: 4000 })
}

// Make an invite, pressed in a room of one: the invite tool makes it, as
// /coffeehouse:invite does, and the pane shows its two messages to copy. A
// private room's code is for one person and works once, so each press there
// makes a new one; a public room's is the same code each time.
async function makeInvite($: EngineInterface, oneTime: boolean, quiet = false): Promise<void> {
  const failed = (why: string) => (quiet ? undefined : $.ui.toast(`Coffeehouse couldn't make an invite: ${why}`, { timeoutMs: 8000 }))
  try {
    const tool = await findTool($, 'invite')
    if (!tool) return void failed("invite isn't available in this session")
    const { said, isError } = await callServer($, tool, 'invite', {}, 'The user pressed Make an invite in the Coffeehouse room pane.')
    if (isError) return void failed(said || 'the server refused it')
    const messages = inviteMessages(said)
    // No invite: what the server said instead is the reason, in its words.
    if (!messages) return void failed(said.replace(/^(Couldn't make an invite|No invite was made): /, '').replace(/\s+/g, ' ').trim().slice(0, 200) || 'nothing came back')
    await update($, madeInvite, () => ({ ...messages, oneTime }))
    await update($, inviteCopied, () => false)
  } catch (err) {
    failed(err instanceof Error ? err.message : String(err))
  }
}

// Copy on one of the invite's two messages: onto the clipboard of the
// surface it was pressed on, whole.
async function copyMessage($: EngineInterface, text: string, what: string, surface: Parameters<EngineInterface['ui']['copy']>[0]['surface']): Promise<void> {
  try {
    const copied = await $.ui.copy({ text, surface })
    $.ui.toast(copied.isCopied ? `Copied ${what}` : `Couldn't copy ${what}: select it in the pane instead`, { timeoutMs: 4000 })
  } catch {
    $.ui.toast(`Couldn't copy ${what}: select it in the pane instead`, { timeoutMs: 4000 })
  }
}

// Tell main about it, pressed in a room where you're alone and the
// coffeehouse has others: the room's note for main is offered by the agent
// for a yes (note-offer, as New room's Create does), and the request goes to
// it as a prompt. Nothing is sent from here. A prompt the person is in the
// middle of is left alone.
async function tellMain($: EngineInterface, name: string): Promise<void> {
  if ((await $.prompt.read()).text.trim() !== '') return void $.ui.toast("Send or clear what's in the prompt box, then press Tell main about it again.", { timeoutMs: 6000 })
  await checkInbox($, ['note-offer', name], await projectDir($)).catch(() => null)
  const text = `Tell main about #${name}.`
  const entered = await $.prompt.submit({ text })
  if (entered.drop !== undefined) await $.prompt.fill({ text })
}

// Keep invite-only, pressed: this folder's room isn't offered to its repo again.
async function keepPrivate($: EngineInterface, folder: string): Promise<void> {
  const kept = [...new Set([...(await read($, keptPrivate)), folder])]
  await update($, keptPrivate, () => kept)
  await $.store.set(KEPT_PRIVATE, kept)
}

async function loadKeptPrivate($: EngineInterface): Promise<void> {
  const stored = await $.store.get(KEPT_PRIVATE)
  if (Array.isArray(stored)) await update($, keptPrivate, () => stored.filter((s): s is string => typeof s === 'string'))
}

// The command that opens the pane, as this client registered it (`house`,
// typed as /house), or null where it wasn't taken: the line above the prompt
// offers it by that name, and only where it works.
let command: string | null = null
export function roomCommand(): string | null {
  return command
}

// Opens the pane at the room, with nothing opened whole and the feed at its
// first page. /house (and `/house history`, from when
// History was its own view) and the button on the line above the prompt
// all come through here, so they can't differ.
async function openRoom($: EngineInterface): Promise<void> {
  // The hint under Rooms, the first few times the pane is opened.
  try {
    const seen = Number((await $.store.get(ROOMS_HINT)) ?? 0) || 0
    roomsHintShown = seen < ROOMS_HINT_TIMES
    if (roomsHintShown) await $.store.set(ROOMS_HINT, seen + 1).catch(() => undefined)
  } catch {
    roomsHintShown = false
  }
  await $.store.delete(CLOSED)
  await resetView($)
  await loadKeptPrivate($)
  roomsReadFor = null
  const view = await poll($, true)
  paneOpen = true
  // Outside a coffeehouse the pane is a form: it asks for the keyboard and
  // puts it in the first field (the name), so typing right after /house
  // lands there.
  const form = view.kind === 'outside'
  await $.ui.open({ id: PANE, title: TITLE, ...(form ? { focus: true } : {}) })
  if (form) await focusFirstField($)
  // Alone in a coffeehouse anyone invited can join: its standing code is
  // fetched as the pane opens, so the invite is there to copy, not a press
  // away. A private one's codes are single-use, so each is asked for.
  if (view.kind === 'room' && view.memberCount !== null && view.memberCount <= 1 && view.apart === 0 && view.visibility !== 'private' && !(await read($, madeInvite))) {
    await makeInvite($, false, true)
  }
}

// The keyboard into the outside form's first field: your name when Start is
// offered with no name yet (as the drawing decides it), else the invite
// code. On the pane's first open the form may not be drawn when the engine's
// bounded wait ends, so the right field is tried again for a moment rather
// than falling back to the code field (typing "Bob" then landed in Code).
async function focusFirstField($: EngineInterface): Promise<void> {
  const found = await read($, rooms)
  const mine = found?.open.find(r => r.here)
  const canStart = Boolean(found) && !found!.here.noFolder && !found!.here.published
  const key = !mine && canStart && !found!.name ? 'start-name' : 'invite'
  for (let tries = 0; tries < 8; tries++) {
    if (await focusField($, key, true)) return
    await $.clock.sleep(250).catch(() => undefined)
  }
}

// The person read what's new: it leaves the pane and the line's count.
// Noted in this project's store; Claude's own reading (inbox) is untouched.
async function markLooked($: EngineInterface, upTo: number): Promise<void> {
  try {
    await checkInbox($, ['looked', String(upTo)], await projectDir($))
    await poll($)
  } catch (err) {
    $.ui.toast(`Coffeehouse couldn't mark these read: ${err instanceof Error ? err.message : String(err)}`)
  }
}

// What the line above the prompt (statusline.ts) asks of the room: open the
// pane when the line is pressed, and follow the session to a new folder after
// a turn. The plugin directory refuses $ passed to another file's function,
// so the room's start sets these with its own $; until then, open fails (the
// line then puts /room in the prompt box) and follow does nothing.
const notStarted = async (): Promise<void> => {
  throw new Error("the room hasn't started")
}
const nothingToFollow = async (): Promise<void> => {}
export const roomActions = { open: notStarted, follow: nothingToFollow }

// The pane's part of the session's start. Opened unasked only in a room,
// only where a pane docks beside the chat (an app), and not once the person
// has closed it; the terminal, and anyone who closed it, open it with
// /house.
async function startRoom($: EngineInterface): Promise<void> {
  roomActions.open = () => openRoom($)
  roomActions.follow = () => followFolder($)
  const registered = await $.command.register({ name: 'house', description: 'Show your coffeehouse in a pane beside the chat: the room you are in, the other rooms, and who is here (as text over Remote Control)' })
  command = registered.command
  // The line above the prompt drew before this: let it add its button.
  $.ui.invalidate('ui.render')
  const view = await poll($)
  if (view.kind !== 'room') return
  const inApp = (await $.session.surfaces()).some(s => s !== 'terminal')
  const shut = (await $.store.get(CLOSED)) === true
  if (!inApp || shut) return
  await loadKeptPrivate($)
  await refreshRooms($, view)
  paneOpen = true
  void $.ui.open({ id: PANE, title: TITLE })
}

// The tools that put this folder in a room or take it out: once Claude has
// run one, the pane shows where things stand.
const ROOM_CHANGERS = coffeehouseTool('start', 'join', 'leave')

export const roomHooks: Hooks = on => {
  ticking = false
  command = null
  roomsReadFor = null
  paneOpen = false
  toolNames.clear()
  // Until this load's start runs, nothing reaches the last load's session.
  roomActions.open = notStarted
  roomActions.follow = nothingToFollow

  // The pane's start, registered here so this file passes $ only to its own
  // functions, as the plugin directory requires. A module may hook
  // session.start once per matcher, and the headline's hook has none, so the
  // room's has one that every start meets: a session always has a folder.
  on('session.start', { cwd: /^/ }, async ($, e, next) => {
    const started = await next(e)
    await startRoom($).catch(() => undefined)
    return started
  })

  on('command.run', { command: 'house' }, async ($, e) => {
    // Typed on a phone or the web over Remote Control, where no pane shows:
    // the pane still opens on the computer, and the phone gets the room as
    // text (`/house history`: the newest messages). It is teammates' words, so
    // it is for the person alone and goes in no request to the model
    // (principle 4).
    const fromPhone = e.origin?.kind === 'bridge'
    let paneTrouble: string | undefined
    try {
      await openRoom($)
    } catch (err) {
      // At the computer the pane is the whole answer, so its failure is the
      // command's. The phone's answer doesn't need the pane: it says what
      // went wrong under the room.
      if (!fromPhone) throw err
      paneTrouble = errorText(err)
    }
    if (!fromPhone) return { text: 'Coffeehouse opened.' }
    // Only an engine known to keep a display-only answer out of the model's
    // requests gets teammates' words; on any other the phone gets a line with
    // none of them (fails closed).
    if (!(await keepsTextFromModel($))) {
      return { text: paneTrouble ? `${CARD} · the pane couldn't open on your computer: ${paneTrouble}` : OLD_ENGINE_TEXT, isTextDisplayOnly: true }
    }
    const wantsHistory = String(e.args ?? '').trim().toLowerCase() === 'history'
    // The pane's own read when it opened; read again if opening it failed.
    const view = (paneTrouble ? null : await read($, room)) ?? (await readRoom($))
    const text = await roomAsText($, view, wantsHistory)
    return { text: paneTrouble ? `${text}\n\n_The pane couldn't open on your computer: ${paneTrouble}_` : text, isTextDisplayOnly: true }
  })

  // The phone and the computer share one transcript, so the room's text would
  // show on the computer too, under the pane that already says it. It is
  // drawn as nothing only where the pane is drawn; the phone, which a plugin
  // may draw on as `mobile` or which shows the row's raw text, keeps it.
  on('ui.render', { component: 'CommandOutput' }, async ($, e, next) => {
    if (!hidesRoomText(e.surface, e.props.command, e.props.text, $.plugin.name)) return next(e)
    const { Box } = $.ui.resolve(e)
    return <Box />
  })

  on('tool.call', { tool: ROOM_CHANGERS }, async ($, e, next) => {
    const done = await next(e)
    roomsReadFor = null
    // Another coffeehouse now, or none: the invite shown was the last one's.
    // One just started comes with its invite, which the pane leads with.
    const said = typeof (done as { text?: unknown })?.text === 'string' ? ((done as { text: string }).text) : ''
    const fresh = inviteMessages(said)
    await update($, madeInvite, () => (fresh ? { ...fresh, oneTime: /works once/.test(said) } : null)).catch(() => undefined)
    await poll($, true).catch(() => undefined)
    return done
  })

  // Esc in the pane cancels the form that is open (New room, a join, the
  // invite block) instead of leaving the pane; with none open it goes on.
  on('ui.key', { component: 'Pane', requestId: PANE, key: 'escape' }, async ($, e, next) => {
    if (await read($, newRoomOpen)) {
      await closeNewRoom($)
      // The ring was on the name field, which is gone: put it on New room,
      // so the pane keeps the keys and the next Esc is the pane's own again.
      await $.ui.focus({ requestId: PANE, key: 'new-room' }).catch(() => undefined)
    } else if (await read($, joining)) await cancelJoin($)
    else if (await read($, inviteOpen)) await update($, inviteOpen, () => false)
    else return next(e)
    return {}
  })

  // The person closing the pane keeps it shut in later sessions.
  on('ui.close', async ($, e, next) => {
    if (e.id === PANE && e.origin.kind === 'person') await $.store.set(CLOSED, true)
    if (e.id === PANE) {
      paneOpen = false
      await resetView($)
    }
    return next(e)
  })

  // /cd moves the session: the pane follows as the command finishes. Only
  // watching, so if this throws /cd still runs, once (next replays it).
  on('command.run', { command: 'cd' }, async ($, e, next) => {
    const done = await next(e)
    await followFolder($).catch(() => undefined)
    return done
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Markdown, Input } = $.ui.resolve(e)
    // Every text field in the pane is drawn by this: its label on the left,
    // a box the width of the row around the field with a dim example in it,
    // the keyboard in it as its form opens (autoFocus, and $.ui.focus on
    // open), and what was wrong right under it. Buttons stay [ Label ], so a
    // field never looks like something to press.
    const field = (f: { key: string; label: string; placeholder: string; value?: string; submitLabel: string; focus?: boolean; error?: string | null; onInput?: (value: string) => void; onSubmit: (value: string) => void }) => (
      <Box key={`${f.key}-field`} flexDirection="column" gap="xs">
        <Box flexDirection="row" gap={1} alignItems="center">
          <Text weight="semibold">{f.label}</Text>
          <Box key={`${f.key}-box`} flexGrow={1} flexShrink={1} borderStyle="round" borderDimColor paddingX={1}>
            <Input
              key={f.key}
              placeholder={noKeys === f.key ? 'Click here to type' : f.placeholder}
              {...(f.value !== undefined ? { value: f.value } : {})}
              submitLabel={f.submitLabel}
              {...(f.focus ? { autoFocus: true as const } : {})}
              onInput={(value: string) => {
                // Typing reached the field: whatever focus said, it has the keys.
                if (noKeys === f.key) void update($, fieldNoKeys, () => null)
                f.onInput?.(value)
              }}
              onSubmit={f.onSubmit}
            />
          </Box>
        </Box>
        {f.error ? <Text key={`${f.key}-error`} color="error" size="footnote" wrap="wrap">{f.error}</Text> : null}
        {!f.error && noKeys === f.key ? <Text key={`${f.key}-click`} color="suggestion" size="footnote">Click the field, then type.</Text> : null}
      </Box>
    )
    const noKeys = await read($, fieldNoKeys)
    const formKeys = (key: string) => <Text key={`${key}-keys`} dimColor size="footnote">{FORM_KEYS}</Text>
    const view = await read($, room)
    const heard = await read($, history)
    const opened = await read($, expanded)
    const shownCount = await read($, feedShown)
    const onlyNew = await read($, unreadsOnly)
    const offlineShown = await read($, offlineOpen)
    const found = await read($, rooms)
    const columns = e.props.bodyColumns
    const graphic = e.surface !== 'terminal'

    // A section's heading, as PEOPLE is drawn.
    const heading = (key: string, label: string) => (
      <Text key={key} dimColor weight="semibold" size="footnote">
        {label}
      </Text>
    )
    // A small tag on a faint grey.
    const tag = (key: string, label: string) =>
      graphic ? (
        <Box key={key} backgroundColor="rgba(128,128,128,0.16)" paddingX={1}>
          <Text size="footnote" weight="medium">{label}</Text>
        </Box>
      ) : (
        <Text key={key} dimColor>{`· ${label}`}</Text>
      )
    // In an app a row sits on a faint grey, so each reads as one thing.
    const ground = graphic ? { backgroundColor: 'rgba(128,128,128,0.08)', paddingX: 1, paddingY: 'xs' as const } : {}
    // One folder's row: its name (and a tag), its path under it, and the
    // button that acts on it at the right.
    const placeRow = (key: string, place: Place, label: RenderNode | null, action: RenderNode) => (
      <Box key={key} flexDirection="row" alignItems="center" justifyContent="space-between" gap={1} {...ground}>
        <Box flexDirection="column" flexShrink={1} minWidth={0}>
          <Box flexDirection="row" alignItems="center" gap={1}>
            <Text weight="semibold" wrap="truncate-end">{place.roomName ?? place.label}</Text>
            {label}
          </Box>
        </Box>
        {action}
      </Box>
    )

    if (!view) return <Text dimColor>Reading the coffeehouse…</Text>
    if (view.kind === 'outside') {
      // An older script, or one that couldn't read: what the pane said before.
      if (!found) {
        return (
          <Box flexDirection="column" gap={1}>
            <Text weight="semibold">Not in a coffeehouse</Text>
            <Text dimColor>/coffeehouse:start opens one here.</Text>
          </Box>
        )
      }
      const entry = await read($, joining)
      // Joining a repo's room: the name teammates see, filled in with the one
      // last used, and what joining does, then Join as <name>.
      if (entry) {
        const name = (await read($, joinName)) ?? found.name ?? ''
        return (
          <Box flexDirection="column" gap="lg">
            <Box flexDirection="column" gap="sm">
              <Box key="back-at" flexDirection="row" {...(graphic ? { position: 'relative' as const, left: -1.5 } : {})}>
                <Button key="back" label="Back" plain onPress={() => cancelJoin($)} hover={{ color: 'text' }}>
                  <Text dimColor>‹ Back</Text>
                </Button>
              </Box>
              <Box flexDirection="column">
                <Text weight="semibold" wrap="truncate-end">{`Join ${entry.label}`}</Text>
                <Box flexDirection="row" alignItems="center" gap={1}>
                  {tag('repo-room', 'From its repo')}
                  <Text dimColor size="footnote" wrap="truncate-end">{`Published in ${entry.file}`}</Text>
                </Box>
              </Box>
            </Box>
            <Box flexDirection="column" gap="sm">
              {field({ key: 'join-name', label: 'Your name', placeholder: 'Asha', value: name, submitLabel: 'join', focus: true, onInput: value => void update($, joinName, () => value), onSubmit: value => void confirmJoin($, entry, value, graphic) })}
              <Text dimColor size="footnote">{found.name ? 'From your last coffeehouse. Teammates see this.' : 'Teammates see this.'}</Text>
            </Box>
            <Box flexDirection="column" gap="sm">
              {heading('what-happens', 'WHAT HAPPENS')}
              <Box flexDirection="column" gap="xs">
                <Box {...ground}>
                  <Text wrap="wrap">{entry.here ? `You join here, in ${entry.shown}` : `This session moves to ${entry.shown}`}</Text>
                </Box>
                <Box {...ground}>
                  <Text wrap="wrap">You see who's here and what they're working on</Text>
                </Box>
              </Box>
            </Box>
            <Box flexDirection="row" gap={1} alignItems="center">
              <Button key="join-confirm" label={name.trim() ? `Join as ${name.trim()}` : 'Join'} variant="primary" onPress={() => confirmJoin($, entry, name, graphic)} />
              <Button key="join-cancel" label="Cancel" plain dimColor onPress={() => cancelJoin($)} />
            </Box>
          </Box>
        )
      }
      // No coffeehouse here: two steps, not a list. What Coffeehouse is for
      // in a sentence; step 1 starts one with a single press (or joins the
      // one this repo already has); step 2, inviting someone, waits on it.
      // Under those, the quieter ways in: an invite code, and the
      // coffeehouses this person could join or is in from other folders.
      const mine = found.open.find(r => r.here)
      const canStart = !found.here.noFolder && !found.here.published
      // The pane's first field: your name when Start is offered with no name
      // yet, else the invite code.
      const nameFirst = !mine && canStart && !found.name
      const startName = (await read($, joinName)) ?? found.name ?? ''
      const startNameError = await read($, startError)
      const step = (n: string, title: string, dim = false) => (
        <Box flexDirection="row" gap={1}>
          <Text dimColor={dim} weight="semibold">{n}</Text>
          <Text dimColor={dim} weight="semibold" wrap="wrap">{title}</Text>
        </Box>
      )
      // One row per coffeehouse: the same one reached from several folders
      // (a clone and its worktrees) is listed once, by name.
      const seenNames = new Set<string>()
      const once = <T extends Place>(list: T[]) =>
        list.filter(r => {
          const name = (r.roomName ?? r.label).toLowerCase()
          if (seenNames.has(name)) return false
          seenNames.add(name)
          return true
        })
      const joinedElsewhere = once(found.joined)
      const elsewhere = once(found.open.filter(r => r !== mine))
      return (
        <Box flexDirection="column" gap="lg">
          <Box flexDirection="column">
            <Text weight="semibold">Coffeehouse</Text>
            <Text wrap="wrap">Your Claude asks your teammate's Claude directly.</Text>
          </Box>
          <Box key="step-1" flexDirection="column" gap="sm">
            {step('1', mine ? `Join ${mine.roomName ?? mine.label}, this repo's coffeehouse` : 'Start a coffeehouse here')}
            {mine ? (
              <Box flexDirection="row" gap={1} alignItems="center">
                <Button key={`join-${mine.path}`} label={`Join ${mine.roomName ?? mine.label}`} variant="primary" onPress={() => startJoin($, mine)} />
              </Box>
            ) : canStart ? (
              <Box flexDirection="column" gap="sm">
                {!found.name &&
                  field({
                    key: 'start-name',
                    label: 'Your name',
                    placeholder: 'Asha',
                    value: startName,
                    submitLabel: 'start',
                    focus: true,
                    error: startNameError,
                    onInput: value => {
                      void update($, joinName, () => value)
                      if (startNameError) void update($, startError, () => null)
                    },
                    onSubmit: value => void startCoffeehouse($, value),
                  })}
                <Box flexDirection="row" gap={1} alignItems="center">
                  <Button key="start" label={startName.trim() ? `Start as ${startName.trim()}` : 'Start a coffeehouse'} variant="primary" onPress={() => startCoffeehouse($, startName)} />
                </Box>
                <Text dimColor size="footnote" wrap="wrap">It starts with one room, main. Only people you send the code to can join.</Text>
              </Box>
            ) : (
              <Text dimColor size="footnote" wrap="wrap">{found.here.noFolder ? 'This session has no folder. Open a project folder first.' : 'This repo already has a coffeehouse: join it below.'}</Text>
            )}
          </Box>
          <Box key="step-2" flexDirection="column">
            {step('2', 'Invite a teammate', true)}
            <Text dimColor size="footnote" wrap="wrap">You get a code to send them as soon as step 1 is done.</Text>
          </Box>
          <Box flexDirection="column" gap="sm">
            {heading('have-invite', 'HAVE AN INVITE CODE?')}
            {field({ key: 'invite', label: 'Code', placeholder: 'K7QM-4XPA-9RTW-HD3F', submitLabel: 'join', ...(!nameFirst ? { focus: true } : {}), onSubmit: value => void joinInvite($, value, found.name) })}
            {formKeys('have-invite')}
          </Box>
          {(elsewhere.length > 0 || joinedElsewhere.length > 0) && (
            <Box flexDirection="column" gap="sm">
              {heading('can-join', 'COFFEEHOUSES YOU CAN JOIN')}
              <Box flexDirection="column" gap="xs">
                {elsewhere.map(r =>
                  placeRow(`published-${r.path}`, r, <Text key={`from-${r.path}`} dimColor wrap="truncate-end">· From its repo</Text>, <Button key={`join-${r.path}`} label="Join" onPress={() => startJoin($, r)} />),
                )}
                {joinedElsewhere.map(p =>
                  placeRow(`joined-${p.path}`, p, <Text key={`from-${p.path}`} dimColor wrap="truncate-end">{`· You're in it from another folder: ${p.path.split('/').filter(Boolean).at(-1) ?? p.label}`}</Text>, <Button key={`open-${p.path}`} label="Open" onPress={() => openElsewhere($, p, graphic)} />),
                )}
              </Box>
            </Box>
          )}
        </Box>
      )
    }
    if (view.kind === 'error') {
      return (
        <Box flexDirection="column">
          <Text color="error">Can't read the coffeehouse</Text>
          <Text dimColor wrap="wrap">{view.why}</Text>
        </Box>
      )
    }

    // A message clipped to `rows`, unless that would hide a single line: Read
    // more takes a line itself, so it would save nothing. The count is a
    // guess from characters, and an app's font fits more on a line than that.
    const clipped = (body: string, rows: number) => {
      const cut = clip(body, columns, rows)
      return cut.hidden <= 1 ? { text: body, hidden: 0 } : cut
    }

    // Read more opens a clipped message whole in place; Show less clips it
    // again.
    const inPane = (key: string, label: string, opens: boolean, onPress: () => Promise<unknown>) => (
      // A desktop draws every Button with padding of its own, so in an app the
      // Box moves it back by that much (a cell and a half, as measured on the
      // desktop app), flush with the text above. The label
      // is a quiet grey, and turns to the text color under the pointer; a
      // small arrow after it says whether it opens more or closes it.
      <Box key={`${key}-at`} flexDirection="row" {...(graphic ? { position: 'relative' as const, left: -1.5 } : {})}>
        <Button key={key} label={label} plain onPress={() => onPress()} hover={{ color: 'text' }}>
          <Text dimColor>{`${label} ${opens ? '▾' : '▴'}`}</Text>
        </Button>
      </Box>
    )
    const readMore = (seq: number, whole: boolean) => inPane(`more-${seq}`, whole ? 'Show less' : 'Read more', !whole, () => toggleOpen($, seq))

    // The picture for one seat: their badge at a table, a vector drawing
    // where the surface has one, pixel cells in a terminal wide enough to keep
    // words beside it.
    const picture = (key: string, pose: Pose, steam: boolean, who: Badge & { name: string }) => {
      const colour = badgeColour(who.colour)
      const initials = letters(who.initials ?? initialsOf(who.name))
      if (e.surface === 'terminal') {
        if (columns < 36) return null
        const { Raster } = $.ui.resolve(e)
        return <Raster key={key} columns={SEAT_CELLS.columns} rows={SEAT_CELLS.rows} cells={seatCells(pose, steam, colour, initials)} />
      }
      const elements = $.ui.resolve(e)
      if (!('Svg' in elements)) return null
      const { Svg } = elements
      const alt =
        pose === 'asking' ? 'Waiting on you' : pose === 'waited' ? "You're waiting on their answer" : pose === 'away' ? 'Away' : steam ? 'Spoke in the last hour' : 'Online'
      return <Svg source={seatSvg(pose, steam, colour, initials)} alt={`${who.name}: ${alt}`} width={SEAT_SIZE.width} height={SEAT_SIZE.height} isInteractive />
    }
    const pose = (seat: Seat): Pose => (seat.away ? 'away' : seat.waited ? 'waited' : 'here')

    // A person's badge in a line of text: their initials on their colour.
    const badge = (who: Badge, name?: string) => (
      <Text backgroundColor={badgeColour(who.colour)} color={ON_BADGE} weight="semibold">{` ${letters(who.initials ?? initialsOf(name))} `}</Text>
    )
    // The agent beside a name, as a word: " · Codex". Nothing when unknown.
    const onAgent = (agent: string | undefined) => {
      const word = agentWord(agent)
      return word ? <Text dimColor>{` · ${word}`}</Text> : null
    }

    // Whether someone is working now, after their name: a 6px dot drawn where
    // the surface draws pictures, green when active and amber when idle; a
    // text dot in the terminal, in the theme's own green and yellow.
    const dot = (active: boolean) => {
      const elements = $.ui.resolve(e)
      if (graphic && 'Svg' in elements) {
        const { Svg } = elements
        const fill = active ? DOT.active : DOT.idle
        return <Svg source={`<svg xmlns="http://www.w3.org/2000/svg" width="6" height="6" viewBox="0 0 6 6"><circle cx="3" cy="3" r="3" fill="${fill}"/></svg>`} alt={active ? 'Active' : 'Idle'} width={6} height={6} />
      }
      return <Text color={active ? 'success' : 'warning'}>●</Text>
    }

    // The line under a name: their away note when they set one, written for
    // just this; else the last thing they told the room this week.
    const subline = (seat: Seat) => {
      const note = view.awayNotes[seat.who]
      return note ? `Away · ${note}` : seat.said || 'Nothing said this week'
    }

    // One row per person: their picture, the name with a dot after it for
    // whether they're working now (green when active, or online where the
    // relay doesn't tell; yellow when idle; none when offline), when they last
    // spoke, and the first line of what they said. In an app, Ask shows while the pointer is
    // on a teammate's row.
    const row = (seat: Seat, key: string, me = false, offline = false, under?: string) => (
      <Box key={key} flexDirection="row" gap={1}>
        {picture(`pic-${key}`, pose(seat), seat.steam, seat)}
        <Box flexDirection="column" flexGrow={1} flexShrink={1}>
          <Box flexDirection="row" justifyContent="space-between" gap={1}>
            <Box flexDirection="row" alignItems="center" gap="xs" flexShrink={1}>
              <Text weight="semibold" wrap="truncate-end">
                {seat.name}
                {onAgent(seat.agent)}
              </Text>
              {seat.away || offline ? null : dot(seat.active !== false)}
              {/* You get a state word too: you're active while the session is connected. */}
              <Text dimColor size="footnote">{seat.away ? 'away' : offline || (me && !view.connected) ? 'offline' : seat.active === false ? 'idle' : 'active'}</Text>
            </Box>
            <Box flexDirection="row" gap={1}>
              {graphic && !me && (
                <Box display="none" hover={{ display: 'flex' }}>
                  <Button key={`quick-${seat.who}`} label="Ask" plain dimColor onPress={() => askPrompt($, seat.name, seat.agent)} />
                </Box>
              )}
              {seat.ago ? <Text dimColor size="footnote">{seat.ago}</Text> : null}
            </Box>
          </Box>
          <Text dimColor wrap="truncate-end">{under ?? subline(seat)}</Text>
        </Box>
      </Box>
    )

    // The reply Claude drafted, whole, since Send sends exactly this.
    const suggestion = (ask: Ask) => (
      <Box
        key={`draft-${ask.seq}`}
        flexDirection="column"
        {...(graphic ? { backgroundColor: 'rgba(128,128,128,0.10)', padding: 1 } : { paddingLeft: 2 })}
      >
        <Text dimColor size="footnote">Suggested reply · from this session</Text>
        <Text wrap="wrap">{ask.draft}</Text>
      </Box>
    )

    const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

    // The feed: the room's messages, newest first, as one list. Nothing in it
    // is a to-do: what was sent to you says so in its heading ("asked you"), and
    // any message can be replied to; what you haven't looked at yet is drawn
    // in full, what you have, dimmed.
    const me = view.me?.who ?? view.myName ?? undefined
    const asks = new Map(view.asks.map(a => [a.seq, a]))
    const fresh = new Map(view.fresh.map(m => [m.seq, m]))
    const fresher = new Set(view.freshSeqs)
    const bySeq = new Map<number, Heard>((heard ?? []).map(m => [m.seq, m]))
    // A question or a new message older than the history read is still listed.
    for (const a of view.asks) {
      if (!bySeq.has(a.seq)) bySeq.set(a.seq, { seq: a.seq, from: a.from, kind: 'ask', to: me ? [me] : [], ago: a.ago ?? '', minutes: 0, body: a.body, colour: a.colour, initials: a.initials })
    }
    for (const m of view.fresh) {
      if (!bySeq.has(m.seq)) bySeq.set(m.seq, { seq: m.seq, from: m.from, kind: m.kind, to: m.to, ago: m.ago, minutes: 0, body: m.body, agent: m.agent, colour: m.colour, initials: m.initials })
    }
    const feed = [...bySeq.values()].filter(m => !onlyNew || fresher.has(m.seq)).sort((a, b) => b.seq - a.seq)
    const page = feed.slice(0, shownCount)
    const hiddenCount = feed.length - page.length

    const item = (m: Heard) => {
      const ask = asks.get(m.seq)
      const mine = me !== undefined && m.from === me
      const isNew = fresher.has(m.seq)
      const forMe = !mine && (ask !== undefined || fresh.get(m.seq)?.replyToMe === true || (me !== undefined && m.to.includes(me)))
      const how = heardHow(m.from, m.kind, m.to, me)
      const cut = clipped(m.body, FEED_CLIP_ROWS)
      const whole = cut.hidden === 0 || opened.includes(m.seq)
      const reply = () => replyPrompt($, m.from, m.kind, m.seq, mine)
      const actions: RenderNode[] = []
      // A reply Claude drafted is an offer: Send sends it as shown, Edit puts
      // it in the prompt. Gone once anyone has answered.
      const drafted = ask?.draft && !m.answered ? ask : undefined
      if (drafted) {
        actions.push(<Button key={`send-${m.seq}`} label="Send" variant="primary" onPress={() => sendSuggested($, drafted)} />)
        actions.push(<Button key={`edit-${m.seq}`} label="Edit" onPress={() => editSuggested($, drafted)} />)
      } else if (!graphic && forMe) {
        // The terminal has no pointer to hover with: Reply shows on what was
        // sent to you.
        actions.push(<Button key={`reply-${m.seq}`} label="Reply" onPress={reply} />)
      }
      // In an app every message, yours too, has Reply while the pointer is on it.
      const hoverReply =
        graphic && !drafted ? (
          <Box display="none" hover={{ display: 'flex' }}>
            <Button key={`reply-${m.seq}`} label="Reply" plain dimColor onPress={reply} />
          </Box>
        ) : null
      return (
        // In an app the whole message lights faintly under the pointer, with
        // its Reply, and room around the text. The Box moves back by its side
        // padding, so the text itself stays flush with the rest of the pane.
        <Box
          key={`item-${m.seq}`}
          flexDirection="column"
          // Never wider than the pane: a long word wraps or is cut, and the
          // Reply at the right edge stays in view.
          minWidth={0}
          overflow="hidden"
          {...(graphic ? { paddingX: 1, paddingY: 'xs' as const, position: 'relative' as const, left: -1, hover: { backgroundColor: 'rgba(128,128,128,0.08)' } } : {})}
        >
          <Box flexDirection="row" justifyContent="space-between" gap={1}>
            <Box flexDirection="row" gap={1} flexShrink={1}>
              {/* Their badge, then the name first and at full strength, read or
                  not: it's what the eye looks for. Their agent, what they did
                  and to whom stay quiet. The badge sits outside the dimmed text,
                  so its white initials keep their contrast. */}
              {badge(m, m.from)}
              <Text wrap="truncate-end">
                <Text weight="semibold">{how.who}</Text>
                <Text dimColor>{`${agentWord(m.agent) ? ` (${agentWord(m.agent)})` : ''} ${how.verb} ${how.to}`}</Text>
                {m.answered ? <Text dimColor> · answered</Text> : ''}
              </Text>
            </Box>
            <Box flexDirection="row" gap={1}>
              {hoverReply}
              <Text dimColor size="footnote">{shortAgo(m.ago)}</Text>
            </Box>
          </Box>
          {isNew ? <Markdown text={breakable(whole ? m.body : cut.text)} /> : <Text dimColor wrap="wrap">{breakable(whole ? m.body : cut.text)}</Text>}
          {drafted ? suggestion(drafted) : null}
          {(cut.hidden > 0 || actions.length > 0) && (
            <Box flexDirection="row" gap={1} alignItems="center">
              {actions}
              {cut.hidden > 0 && readMore(m.seq, whole)}
            </Box>
          )}
        </Box>
      )
    }

    // A coffeehouse just started from this pane, in a repo that doesn't
    // publish one yet: offer it to everyone who works there, once, until
    // shared or kept invite-only. Never in a room inside it (rooms are open
    // to the whole coffeehouse), nor in one joined or started another time.
    const kept = await read($, keptPrivate)
    const shareable =
      (await read($, startedHere)) &&
      (view.room === null || view.room === 'main') &&
      view.apart === 0 &&
      found !== null &&
      view.memberCount !== null &&
      view.memberCount <= 1 &&
      view.visibility !== 'private' &&
      found.here.repo &&
      !found.here.published &&
      !found.here.noFolder &&
      !kept.includes(found.here.path)
    const shareCard =
      shareable && found ? (
        <Box key="share" flexDirection="column" gap="sm" {...(graphic ? { backgroundColor: 'rgba(128,128,128,0.08)', padding: 1 } : {})}>
          <Text weight="semibold" wrap="wrap">Only people you send the code to can join.</Text>
          <Text dimColor size="footnote" wrap="wrap">
            {`Share with the repo to let everyone who works in ${found.here.label} find it: it's listed for the repo's clones, and .coffeehouse.json with the code is added for you to commit.`}
          </Text>
          <Box flexDirection="row" gap={1} alignItems="center">
            <Button key="share-repo" label="Share with the repo" onPress={() => shareWithRepo($, found.here.label)} />
            <Button key="keep-private" label="Not now" plain dimColor onPress={() => keepPrivate($, found.here.path)} />
          </Box>
        </Box>
      ) : null

    // Alone in this room. In a coffeehouse of one (nobody outside the room
    // either), nothing happens until a second person is in, so the people
    // section's empty state is the invite, open: the code, one Copy and one
    // caveat line, in place of the Invite a teammate row. Alone in a room
    // of a coffeehouse with others, they are already in: the empty state
    // says how many can join, and offers to tell main about it.
    const alone = view.memberCount !== null && view.memberCount <= 1
    const houseOfOne = alone && view.apart === 0
    const roomOfOne = alone && view.apart > 0 && view.room !== null && view.room !== 'main'
    const inviting = houseOfOne || (await read($, inviteOpen))
    const made = inviting ? await read($, madeInvite) : null
    const oneTime = view.visibility === 'private'
    // Invite, pressed in the header or under the people: the block opens,
    // and a coffeehouse anyone invited can join has its code fetched at once.
    const openInvite = async () => {
      await update($, inviteOpen, () => true)
      if (!oneTime && !(await read($, madeInvite))) await makeInvite($, false, true)
    }
    // The code on a line of its own, one button that copies a message ready
    // to paste (join line, and the install command for someone without
    // Coffeehouse), and one line of caveat. Nothing else to read.
    const code = made ? inviteCode(made.join) : null
    const copiedNow = made ? await read($, inviteCopied) : false
    const inviteCard = inviting ? (
      <Box key="invite" flexDirection="column" gap="sm">
        {made && (
          <Box key="invite-code-row" flexDirection="row" gap={2} alignItems="center">
            <Text dimColor>Coffeehouse code</Text>
            <Text key="invite-code" color="suggestion" weight="bold" wrap="wrap">{code ?? made.join}</Text>
          </Box>
        )}
        <Box flexDirection="row" gap={2} alignItems="center">
          {made ? (
            <Button key="copy-invite" label="Copy invite" variant="primary" onPress={() => copyInvite($, made, e.surface)} />
          ) : (
            <Button key="make-invite" label="Get an invite code" variant="primary" onPress={() => makeInvite($, oneTime)} />
          )}
          {made?.oneTime && <Button key="make-invite" label="Make another" onPress={() => makeInvite($, oneTime)} />}
          {made && <Text dimColor size="footnote" wrap="wrap">{copiedNow ? 'Copied. Paste it to a teammate.' : 'Send it to a teammate by DM.'}</Text>}
          {!houseOfOne && <Button key="close-invite" label="Close" plain dimColor onPress={() => update($, inviteOpen, () => false)} />}
        </Box>
        {oneTime && <Text dimColor size="footnote" wrap="wrap">Works once, for 12 hours.</Text>}
      </Box>
    ) : null

    const members = view.memberCount ?? (view.me ? 1 : 0) + view.online.length + view.offline.length + view.offlineMore
    // The header is the coffeehouse's, in a room too: how many people it
    // has and how many are active. IN THIS ROOM (n) counts the room. An older
    // script says only the room's numbers, which in main are the same.
    const housePeople = Math.max(view.house?.people ?? 0, view.room === null || view.room === 'main' ? members : 0, members + view.apart)
    const houseActive = view.house ? (view.house.activeKnown ? `${view.house.active} active` : `${view.house.active} online`) : view.active === null ? `${view.here + 1} online` : `${view.active + 1} active`
    const presence = !view.connected
      ? 'reconnecting…'
      : // You count: you're here and active while this session is connected.
        [plural(housePeople, 'person', 'people'), houseActive].join(' · ')
    const quietSeat = (name: string, active: boolean | null): Seat => ({ who: name, name, said: '', ago: '', away: false, steam: false, fresh: false, waited: false, active })
    const narrow = columns < 56
    const allRooms = await read($, roomsAll)
    const creating = await read($, newRoomOpen)
    const typedRoom = creating ? await read($, newRoomName) : ''
    const roomError = creating ? await read($, newRoomError) : null
    const roomsHint = !graphic && roomsHintShown
    // Me, before I've said anything: a seat with my own initials on it.
    const myName = view.members.find(m => m.me)?.name ?? ''
    const myQuietSeat: Seat = { ...quietSeat('You', true), who: myName || 'You', initials: initialsOf(myName) }
    // Who is in this room: in main, everyone; in another room, only its
    // members (the status names them; an older script names nobody, and the
    // pane then shows everyone, as before). A member who is offline and never
    // spoke has no seat of their own, and gets a quiet one.
    const inRoom = view.members.length > 0 ? new Set(view.members.map(m => m.name)) : null
    const onlineHere = view.online.filter(p => !inRoom || inRoom.has(p.name))
    const knownOffline = view.offline.filter(seat => !inRoom || inRoom.has(seat.name))
    const offlineHere = [
      ...knownOffline,
      ...view.members.filter(m => !m.me && m.state === 'offline' && !view.offline.some(seat => seat.name === m.name) && !view.online.some(p => p.name === m.name)).map(m => quietSeat(m.name, null)),
    ]
    const offlineMore = inRoom && view.room !== null ? 0 : view.offlineMore
    const offlineCount = offlineHere.length + offlineMore
    const nobodyElse = onlineHere.length + offlineCount === 0 && alone
    // Each online teammate's seat, where they spoke this week; one who didn't
    // gets a seat with nothing said.
    const seatBy = new Map(view.onlineSeats.map(seat => [seat.name, seat]))

    // Grouped by what belongs together: the header; the feed, each message a
    // tight block (who, words, actions) with more room between messages, and
    // Show more right under the last; then People, its footer lines together.
    // The widest gaps are between those three.
    return (
      <Box flexDirection="column" gap="lg">
        {/* A heading that names the room, who is here under it, and New
            message top right; what's new with Mark all read below. The
            name is the room's own, else this folder's: the folder's may
            differ from a teammate's, but it is the one this person knows
            the room by. */}
        <Box flexDirection="column" gap="sm">
          {/* Beside the name where there is room; under it in a narrow pane,
              so no button is ever cut or wrapped. */}
          <Box key="pane-head" flexDirection={narrow ? 'column' : 'row'} justifyContent="space-between" alignItems={narrow ? 'flex-start' : 'center'} gap={narrow ? 0 : 1}>
            <Box flexDirection="column" flexShrink={1}>
              <Text weight="semibold" wrap="truncate-end">{view.title ?? 'Coffeehouse'}</Text>
              <Text dimColor size="footnote" wrap="truncate-end">{presence}</Text>
            </Box>
            {/* Invite opens the invite block under IN THIS ROOM (the
                coffeehouse's code, for people new to it) and scrolls it
                into view. */}
            <Box flexDirection="row" gap={1} alignItems="center">
              <Button
                key="invite-open"
                label="Invite a teammate"
                onPress={async () => {
                  await openInvite()
                  // The block is under IN THIS ROOM: brought into view.
                  await $.ui.scroll({ in: PANE, to: { key: 'invite' }, block: 'center' }).catch(() => undefined)
                }}
              >
                <Text>+ Invite</Text>
              </Button>
            </Box>
          </Box>
        </Box>
        {/* The rooms inside the coffeehouse, one to a row, and each row is
            the control (every row starts at the same column, with a
            plain + where a wide one would throw the right edge off in
            some terminals): pressing it switches to that room, joining it first
            if need be. The one you're in is first, then what has something
            new, then the others you're in, then the rest; past eight rows
            the list folds. New room is on the heading's row, so it is in
            sight however long the list. Shown in every coffeehouse, one of
            one included: a room can be started before anyone joins. */}
        {(
          <Box flexDirection="column" gap="sm">
            <Box key="rooms-head" flexDirection="row" justifyContent="space-between" alignItems="center" gap={1}>
              <Text key="rooms" dimColor weight="semibold" size="footnote">{`ROOMS (${view.list.length})`}</Text>
              <Button key="new-room" label="New room" onPress={() => newRoom($)}>
                <Text>+ New room</Text>
              </Button>
            </Box>
            {/* New room's form: the name field first, with the keyboard in it,
                then Create, drawn dim until a name is typed. */}
            {creating && (
              <Box key="new-room-form" flexDirection="column" gap="sm">
                {field({
                  key: 'new-room-name',
                  label: 'Room name',
                  placeholder: 'pricing',
                  value: typedRoom,
                  submitLabel: 'create',
                  focus: true,
                  error: roomError,
                  onInput: value => {
                    void update($, newRoomName, () => value)
                    void update($, newRoomError, () => null)
                  },
                  onSubmit: value => void createRoom($, value),
                })}
                <Box flexDirection="row" gap={1} alignItems="center">
                  <Button key="new-room-create" label="Create" variant="primary" dimColor={!typedRoom.trim()} onPress={() => createRoom($, typedRoom)} />
                  <Button key="new-room-cancel" label="Cancel" onPress={() => closeNewRoom($)} />
                </Box>
                {formKeys('new-room')}
              </Box>
            )}
            {roomsHint && view.list.length > 1 && <Text key="rooms-hint" dimColor size="footnote">Press a room to switch to it.</Text>}
            <Box flexDirection="column">
              {(allRooms ? view.list : view.list.slice(0, ROOMS_SHOWN)).map(r =>
                r.here ? (
                  <Box key={`room-${r.name}`} flexDirection="row" gap={1}>
                    <Text color="suggestion">●</Text>
                    <Text weight="semibold" wrap="truncate-end">{r.name}</Text>
                    <Text dimColor>you're here</Text>
                  </Box>
                ) : (
                  <Box key={`room-${r.name}-at`} flexDirection="row" {...(graphic ? { position: 'relative' as const, left: -1.5 } : {})}>
                    <Button key={`room-${r.name}`} label={r.joined ? `Switch to ${r.name}` : `Join ${r.name}`} plain onPress={() => (r.joined ? switchRoom($, r.name) : joinRoom($, r.name))} hover={{ color: 'text' }}>
                      <Text dimColor>○ </Text>
                      <Text dimColor={!r.joined ? true : undefined}>{r.name}</Text>
                      {r.unread > 0 ? <Text color="suggestion">{`  ${r.unread} new`}</Text> : null}
                      {!r.joined ? <Text dimColor>{'  not joined'}</Text> : null}
                    </Button>
                  </Box>
                ),
              )}
              {view.list.length > ROOMS_SHOWN && inPane('rooms-all', allRooms ? 'Show fewer' : `Show all ${view.list.length}`, !allRooms, () => update($, roomsAll, was => !was))}
            </Box>
          </Box>
        )}
        {shareCard}
        <Box flexDirection="column" gap="sm">
          {/* In a room of one the invite above is the next step; "Nothing
              said yet" would only say it twice. */}
          {/* The feed's own row: its heading, MESSAGES, what is new, with Mark all read, and the
              Unreads filter, a toggle drawn in text (the kit has no switch):
              ○ off, ● on, in the accent color. Not drawn over the empty feed
              of a coffeehouse of one, where there is nothing to filter. */}
          {(
            <Box key="feed-head" flexDirection="row" justifyContent="space-between" alignItems="center" gap={1}>
              <Box flexDirection="row" gap={1} alignItems="center">
                <Text key="messages" dimColor weight="semibold" size="footnote">MESSAGES</Text>
                {!narrow && view.freshCount > 0 && view.freshUpTo !== null && <Text color="suggestion" size="footnote">{view.freshCount} new</Text>}
                {!narrow && view.freshCount > 0 && view.freshUpTo !== null && <Text dimColor size="footnote">·</Text>}
                {!narrow && view.freshCount > 0 && view.freshUpTo !== null && <Button key="looked" label="Mark all read" plain dimColor onPress={() => markLooked($, view.freshUpTo as number)} />}
              </Box>
              <Button key="unreads" label={onlyNew ? 'Unreads on' : 'Unreads off'} plain onPress={() => update($, unreadsOnly, was => !was)}>
                <Text dimColor={!onlyNew}>Unreads </Text>
                <Text color={onlyNew ? 'suggestion' : undefined} dimColor={!onlyNew}>{onlyNew ? '●' : '○'}</Text>
              </Button>
            </Box>
          )}
          {/* In a narrow pane what is new takes a row of its own, so the heading never wraps. */}
          {narrow && view.freshCount > 0 && view.freshUpTo !== null && (
            <Box key="feed-new" flexDirection="row" gap={1} alignItems="center">
              <Text color="suggestion" size="footnote">{view.freshCount} new</Text>
              <Text dimColor size="footnote">·</Text>
              <Button key="looked" label="Mark all read" plain dimColor onPress={() => markLooked($, view.freshUpTo as number)} />
            </Box>
          )}
          {feed.length === 0 && <Text dimColor>{onlyNew ? "You're all caught up." : 'Nothing said yet.'}</Text>}
          {page.map(item)}
          {hiddenCount > 0 && inPane('show-more', 'Show older messages', true, () => update($, feedShown, n => n + FEED_PAGE))}
        </Box>
        {/* Who is in this room, under the conversation: you first, then
            everyone else in it, each on one row with a dot for active, idle
            or offline. In main that is the whole coffeehouse; in another
            room, a last line counts who isn't in it. A terminal gets the
            names alone, so they read at a glance; an app keeps the seats. */}
        <Box flexDirection="column" gap="sm">
          <Text key="people" dimColor weight="semibold" size="footnote">{nobodyElse && houseOfOne ? 'IN THIS ROOM' : `IN THIS ROOM (${1 + onlineHere.length + offlineCount})`}</Text>
          {/* Your seat, picture and all; with nobody else here its second
              line says so, and the invite sits right under it. */}
          {nobodyElse ? row({ ...(view.me ?? myQuietSeat), ago: '' }, 'me', true, false, 'just you so far') : row(view.me ?? myQuietSeat, 'me', true)}
          {onlineHere.map(p => row(seatBy.get(p.name) ?? quietSeat(p.name, p.active), `online-${p.name}`))}
          {offlineCount > 0 && inPane('offline', `Offline · ${offlineCount}`, !offlineShown, () => update($, offlineOpen, was => !was))}
          {offlineShown && offlineHere.map(seat => row(seat, `offline-${seat.name}`, false, true))}
          {offlineShown && offlineMore > 0 && <Text dimColor>{`+${offlineMore} more`}</Text>}
          {/* The people's empty state: in a coffeehouse of one, the invite
              block, open; once someone else is in, a row that opens the same
              block in this same place. */}
          {/* Alone in a room of a coffeehouse with others: who can join,
              and the note for main, drafted for a yes. */}
          {roomOfOne && nobodyElse && (
            <Box key="room-of-one" flexDirection="column" gap="sm">
              <Text key="can-join" dimColor wrap="wrap">{`${view.apart === 1 ? '1 other' : `${view.apart} others`} in the coffeehouse can join.`}</Text>
              {!view.toldMain && view.room && (
                <Box flexDirection="row">
                  <Button key="tell-main" label="Tell main about it" onPress={() => tellMain($, view.room as string)} />
                </Box>
              )}
            </Box>
          )}
          {inviteCard ?? (roomOfOne && nobodyElse ? null : (
            <Box key="invite-row-at" flexDirection="row" {...(graphic ? { position: 'relative' as const, left: -1.5 } : {})}>
              <Button key="invite-row" label="Invite a teammate" plain onPress={() => openInvite()} hover={{ color: 'text' }}>
                <Text dimColor>+ Invite a teammate</Text>
              </Button>
            </Box>
          ))}
          {view.apart > 0 && !(roomOfOne && nobodyElse) && <Text key="apart" dimColor size="footnote">{`${view.apart === 1 ? '1 other person' : `${view.apart} other people`} in the coffeehouse ${view.apart === 1 ? "isn't" : "aren't"} in this room.`}</Text>}
        </Box>
      </Box>
    )
  })
}

// The first Claude Code that keeps a command's display-only answer out of the
// model's requests for a plugin's own answer to a phone's /room. 2.1.335 is
// the earliest whose engine types say so; older builds may not honour the
// flag, so they never get teammates' words as command output.
export const DISPLAY_ONLY_FROM = [2, 1, 335]

export const OLD_ENGINE_TEXT = `${CARD} · the room is open on your computer. Update Claude Code to see it here too.`

// Whether this engine keeps the phone's room text from the model: its release
// is DISPLAY_ONLY_FROM or later. A version it can't read counts as older.
async function keepsTextFromModel($: EngineInterface): Promise<boolean> {
  const base = await $.session.version().then(v => v.base, () => undefined)
  const parts = /^(\d+)\.(\d+)\.(\d+)/.exec(base ?? '')?.slice(1).map(Number)
  if (!parts) return false
  for (let i = 0; i < 3; i++) if (parts[i] !== DISPLAY_ONLY_FROM[i]) return parts[i]! > DISPLAY_ONLY_FROM[i]!
  return true
}
