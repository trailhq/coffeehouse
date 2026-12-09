import { atom, read, update } from 'claude-code'
import type { EngineInterface, RenderNode } from 'claude-code'

import type { Ask, Badge, Heard, OpenRoom, Place, RoomView, RoomsHere, SamplePerson, Seat, Work, WorkBoard } from '../types'
import { CARD, FEED_CLIP_ROWS, ON_BADGE, SEAT_CELLS, SEAT_SIZE, agentWord, badgeColour, clip, heardHow, hidesRoomText, historyText, letters, roomText, roomView, seatCells, seatSvg, shortAgo } from './room-scene'
import type { Pose, Status } from './room-scene'
import type { Hooks } from './register'
import { SEND_TOOL } from './one-yes'
import { runNode } from './node'
import { coffeehouseTool } from './tool-names'

// The Coffeehouse room as a pane beside the chat, read top to bottom:
// - The header: the room's name (its own when it has one, else this
//   folder's, so a person in two rooms can tell which this is), with who is
//   active and idle and how many people under it, and New message top
//   right; below, how many messages are new, with Mark all read.
// - The feed: the room's messages, newest first, five at a time with Show
//   more. Nothing in it is a to-do: what was sent to you has a For you tag,
//   as a mention does, and any message has Reply (on hover in an app), which
//   starts the answer in the prompt box ("Reply to Anirudh's question #12
//   with: ") for the person to finish; Claude drafts it and nothing is sent
//   without their yes. New message starts one to the room, or to the people
//   it names. When Claude already drafted a reply (in a turn it started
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
// in later sessions once the person closes it, until /room.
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
// The work board: for now read from a sample file in the session's own
// folder (plugin/dev/sample-work.json in a coffeehouse checkout, kept out of
// git), so only a session opened in that checkout shows it; every other
// folder's pane shows no board.
const work = atom({ plugin: 'coffeehouse', key: 'work' } as const, null, { shape: 'work-1' })
const workTick = atom({ plugin: 'coffeehouse', key: 'workTick' } as const, 0)
// Board items you handed to your Claude with →, for the session; the room's
// messages, opened under the board; the Done fold, opened.
const started = atom({ plugin: 'coffeehouse', key: 'started' } as const, [] as string[])
const feedOpen = atom({ plugin: 'coffeehouse', key: 'feedOpen' } as const, false)
const doneOpen = atom({ plugin: 'coffeehouse', key: 'doneOpen' } as const, false)
// Board cards the person marked done: they leave For you for Done today.
const markedDone = atom({ plugin: 'coffeehouse', key: 'markedDone' } as const, [] as string[])
const WORK_FRAME_MS = 150
const SPIN = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏']
let workTicking = false
async function readWork($: EngineInterface): Promise<WorkBoard | null> {
  try {
    const got = JSON.parse(await $.fs.read(`${await projectDir($)}/plugin/dev/sample-work.json`)) as Partial<WorkBoard>
    return { asked: got.asked ?? [], onIt: got.onIt ?? [], incoming: got.incoming ?? [], ...(got.done ? { done: got.done } : {}), ...(got.people ? { people: got.people } : {}) }
  } catch {
    return null
  }
}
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
    const view = roomView((await checkInbox($, ['status', '--pane'], dir)) as Status)
    if (view.kind === 'room' && (await read($, home)) === null) await update($, home, () => dir)
    return view
  } catch (err) {
    const why = (err instanceof Error ? err.message : String(err)).replace(/\s+/g, ' ').trim()
    return { kind: 'error', why: why.length > 120 ? `${why.slice(0, 119)}…` : why }
  }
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
  const board = await readWork($)
  if (JSON.stringify(await read($, work)) !== JSON.stringify(board)) await update($, work, () => board)
  if (board && !workTicking) {
    workTicking = true
    // Frames only while the pane is open and an agent is working: a closed
    // pane, or a board where everything waits or is done, draws nothing.
    $.clock.every(WORK_FRAME_MS, async () => {
      const now = await read($, work)
      const moving = now ? [...now.onIt, ...now.asked].some(w => !w.byPerson && !w.waiting && !w.delivered && w.result === undefined) : false
      if (paneOpen && moving) await update($, workTick, n => n + 1)
    })
  }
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
export async function followFolder($: EngineInterface): Promise<void> {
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

// New message starts one in the prompt box, to the room or, by naming them,
// to one or more people; Claude drafts it and nothing goes without a yes.
async function newMessage($: EngineInterface): Promise<void> {
  await $.prompt.fill({ text: 'Tell the room: ' })
}

// Open on a room kept in another folder: the session has to move there. In
// an app Claude moves it, so it starts in the prompt box; in a terminal only
// /cd moves a session, so that's what's filled in.
async function openElsewhere($: EngineInterface, place: Place, graphic: boolean): Promise<void> {
  if (!graphic) return void (await moveWithCd($, place, `Send it to move this session to ${place.label}, where its room is.`))
  await $.prompt.fill({ text: `Move this session to ${place.path} and open its Coffeehouse room.` })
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
    if (!graphic) return void (await moveWithCd($, entry, `Send it to move this session to ${entry.label}, then join its room from /room.`))
    await $.prompt.fill({ text: `Move this session to ${entry.path}, then join the Coffeehouse room it publishes in ${entry.file}, as ${name}.` })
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
      $.ui.log(`Joined the Coffeehouse room ${entry.label} publishes, as ${name}. The relay can't be reached yet; Coffeehouse keeps trying.`)
      $.ui.toast(`Joined ${entry.label} as ${name}. Connecting when the relay can be reached.`, { timeoutMs: 8000 })
    } else {
      $.ui.log(`Joined the Coffeehouse room ${entry.label} publishes, as ${name}.`)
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

// Start, in the prompt box: the person sends it, and the invite comes back
// in the chat to send by direct message.
async function startHere($: EngineInterface, name: string | null): Promise<void> {
  await $.prompt.fill({ text: `/coffeehouse:start${name ? ` ${name}` : ''}` })
}

// Share with the repo, pressed: the room's invite goes into the repo's
// .coffeehouse.json, for the person to commit.
async function shareWithRepo($: EngineInterface, label: string): Promise<void> {
  const failed = (why: string) => $.ui.toast(`Coffeehouse couldn't share the room: ${why}`, { timeoutMs: 8000 })
  try {
    const got = (await checkInbox($, ['publish', '--pane'], await projectDir($))) as { ok: boolean; file?: string; why?: string }
    if (!got.ok) return void failed(got.why ?? 'unknown reason')
    $.ui.toast(`Added ${got.file} to ${label}. Commit it, and the room is offered to whoever works there.`, { timeoutMs: 8000 })
    roomsReadFor = null
    await poll($, true)
  } catch (err) {
    failed(err instanceof Error ? err.message : String(err))
  }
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

// The command that opens the pane, as this client registered it (`room`,
// typed as /room), or null where it wasn't taken: the line above the prompt
// offers it by that name, and only where it works.
let command: string | null = null
export function roomCommand(): string | null {
  return command
}

// Opens the pane at the room, with nothing opened whole and the feed at its
// first page. /room (and `/room history`, from when
// History was its own view) and the button on the line above the prompt
// all come through here, so they can't differ.
export async function openRoom($: EngineInterface): Promise<void> {
  await $.store.delete(CLOSED)
  await resetView($)
  await loadKeptPrivate($)
  roomsReadFor = null
  await poll($, true)
  paneOpen = true
  await $.ui.open({ id: PANE, title: TITLE })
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

// The pane's part of the session's start. Opened unasked only in a room,
// only where a pane docks beside the chat (an app), and not once the person
// has closed it; the terminal, and anyone who closed it, open it with
// /room.
export async function startRoom($: EngineInterface): Promise<void> {
  const registered = await $.command.register({ name: 'room', description: 'Show the Coffeehouse room in a pane beside the chat (as text over Remote Control)' })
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

  on('command.run', { command: 'room' }, async ($, e) => {
    // Typed on a phone or the web over Remote Control, where no pane shows:
    // the pane still opens on the computer, and the phone gets the room as
    // text (`/room history`: the newest messages). It is teammates' words, so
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
    if (!fromPhone) return { text: 'Coffeehouse room opened.' }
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
    await poll($, true).catch(() => undefined)
    return done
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
    const view = await read($, room)
    const heard = await read($, history)
    const opened = await read($, expanded)
    const shownCount = await read($, feedShown)
    const onlyNew = await read($, unreadsOnly)
    const offlineShown = await read($, offlineOpen)
    const startedIds = await read($, started)
    const convosShown = await read($, feedOpen)
    const doneShown = await read($, doneOpen)
    const doneIds = await read($, markedDone)
    const found = await read($, rooms)
    const board = await read($, work)
    const tick = await read($, workTick)
    const columns = e.props.bodyColumns
    const graphic = e.surface !== 'terminal'

    // A section's heading, as PEOPLE is drawn.
    const heading = (key: string, label: string) => (
      <Text key={key} dimColor weight="semibold" size="footnote">
        {label}
      </Text>
    )
    // A small tag on a faint grey, as For you is drawn.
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
          <Text dimColor size="footnote" wrap="truncate-middle">{place.roomName ? `${place.label} · ${place.shown}` : place.shown}</Text>
        </Box>
        {action}
      </Box>
    )

    if (!view) return <Text dimColor>Reading the room…</Text>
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
                <Button key="back" label="Back to rooms" plain onPress={() => cancelJoin($)} hover={{ color: 'text' }}>
                  <Text dimColor>‹ Rooms</Text>
                </Button>
              </Box>
              <Box flexDirection="column">
                <Text weight="semibold" wrap="truncate-end">{`Join ${entry.label}`}</Text>
                <Box flexDirection="row" alignItems="center" gap={1}>
                  {tag('repo-room', 'Repo room')}
                  <Text dimColor size="footnote" wrap="truncate-end">{`Published in ${entry.file}`}</Text>
                </Box>
              </Box>
            </Box>
            <Box flexDirection="column" gap="sm">
              {heading('your-name', 'YOUR NAME')}
              <Input
                key="join-name"
                placeholder="The name teammates see"
                value={name}
                submitLabel="join"
                autoFocus
                onInput={value => void update($, joinName, () => value)}
                onSubmit={value => void confirmJoin($, entry, value, graphic)}
              />
              <Text dimColor size="footnote">{found.name ? 'From your last room. Teammates see this.' : 'Teammates see this.'}</Text>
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
      // The rooms instead of an empty pane: the ones you're in (in other
      // folders), the ones your repos publish, an invite, and Start, which a
      // session with no folder can't keep a room in.
      const firstRun = found.joined.length === 0 && found.open.length === 0
      const canStart = !found.here.noFolder && !found.here.published
      const lede = found.here.noFolder
        ? "This session has no folder. Open or Join moves it to the room's folder."
        : firstRun
          ? 'Rooms you join, and rooms your repos publish, show up here.'
          : `No room in ${found.here.label} yet.`
      return (
        <Box flexDirection="column" gap="lg">
          <Box flexDirection="column">
            <Text weight="semibold">{firstRun ? 'No rooms yet' : 'Rooms'}</Text>
            <Text dimColor size="footnote" wrap="wrap">{lede}</Text>
          </Box>
          {found.joined.length > 0 && (
            <Box flexDirection="column" gap="sm">
              {heading('your-rooms', 'YOUR ROOMS')}
              <Box flexDirection="column" gap="xs">
                {found.joined.map(p => placeRow(`joined-${p.path}`, p, null, <Button key={`open-${p.path}`} label="Open" onPress={() => openElsewhere($, p, graphic)} />))}
              </Box>
            </Box>
          )}
          {found.open.length > 0 && (
            <Box flexDirection="column" gap="sm">
              {heading('can-join', 'YOU CAN JOIN')}
              <Box flexDirection="column" gap="xs">
                {found.open.map(r =>
                  placeRow(`published-${r.path}`, r, tag(`tag-${r.path}`, 'Repo room'), <Button key={`join-${r.path}`} label="Join" variant="primary" onPress={() => startJoin($, r)} />),
                )}
              </Box>
              <Text dimColor size="footnote" wrap="wrap">Published by repos you've opened with Claude.</Text>
            </Box>
          )}
          <Box flexDirection="column" gap="sm">
            {heading('have-invite', 'HAVE AN INVITE?')}
            <Input key="invite" placeholder="Paste an invite code" submitLabel="join" onSubmit={value => void joinInvite($, value, found.name)} />
          </Box>
          {canStart ? (
            <Box flexDirection="column" gap="sm">
              {heading('start-here', 'START ONE HERE')}
              {placeRow('start-row', found.here, null, <Button key="start" label="Start" onPress={() => startHere($, found.name)} />)}
            </Box>
          ) : found.here.noFolder ? (
            <Text dimColor size="footnote" wrap="wrap">To start a room, open a project folder first.</Text>
          ) : null}
        </Box>
      )
    }
    if (view.kind === 'error') {
      return (
        <Box flexDirection="column">
          <Text color="error">Can't read the room</Text>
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
      const initials = letters(who.initials)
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
    const badge = (who: Badge) => (
      <Text backgroundColor={badgeColour(who.colour)} color={ON_BADGE} weight="semibold">{` ${letters(who.initials)} `}</Text>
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
      const note = view.awayNotes[seat.who] ?? board?.people?.find(p => p.name === seat.name)?.note
      return note ? `Away · ${note}` : seat.said || 'Nothing said this week'
    }

    // One row per person: their picture, the name with a dot after it for
    // whether they're working now (green when active, or online where the
    // relay doesn't tell; yellow when idle; none when offline), when they last
    // spoke, and the first line of what they said. In an app, Ask shows while the pointer is
    // on a teammate's row.
    const row = (seat: Seat, key: string, me = false) => (
      <Box key={key} flexDirection="row" gap={1}>
        {/* With the sample board on, the board's tinted avatar, so People
            matches it; otherwise the seat picture, as before. */}
        {board ? <Box flexShrink={0}>{avatar(seat)}</Box> : picture(`pic-${key}`, pose(seat), seat.steam, seat)}
        <Box flexDirection="column" flexGrow={1} flexShrink={1}>
          <Box flexDirection="row" justifyContent="space-between" gap={1}>
            <Box flexDirection="row" alignItems="center" gap="xs" flexShrink={1}>
              <Text weight="semibold" wrap="truncate-end">
                {seat.name}
                {onAgent(seat.agent)}
              </Text>
              {seat.away ? null : dot(seat.active !== false)}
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
          <Text dimColor wrap="truncate-end">{subline(seat)}</Text>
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

    // "For you": a small tag on what was sent to you or waits on you, in
    // place of a section of its own. A badge: small, medium weight, on a
    // faint grey that sits on a light or a dark theme alike, in the theme's
    // own text color, so no team's brand is built in. The kit has no corner
    // radius.
    const forYou = (key: string) =>
      graphic ? (
        <Box key={key} backgroundColor="rgba(128,128,128,0.16)" paddingX={1}>
          <Text size="footnote" weight="medium">For you</Text>
        </Box>
      ) : (
        <Text key={key} color="claude" weight="semibold">For you</Text>
      )

    // The feed: the room's messages, newest first, as one list. Nothing in it
    // is a to-do: what was sent to you is marked For you, as a mention is, and
    // any message can be replied to; what you haven't looked at yet is drawn
    // in full, what you have, dimmed.
    const me = view.me?.who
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
    // For you comes first: what was sent to you, your agent's work that
    // stopped on a question only you can answer, and work you asked for that
    // came back. Then what your agent is doing, then what you asked of others.
    // A message For you lists isn't listed again in the feed.
    // Every card For you lists: what was sent to you, with your Claude's
    // session or draft under it once there is one. Your Claude's work sits
    // under the message it came from, not in a section of its own.
    const forYouItems: Work[] = board ? [...board.incoming, ...board.onIt].filter(w => !doneIds.includes(w.id)) : []
    const onBoard = new Set(forYouItems.flatMap(w => (typeof w.seq === 'number' ? [w.seq] : [])))
    const feed = [...bySeq.values()].filter(m => (!onlyNew || fresher.has(m.seq)) && !onBoard.has(m.seq)).sort((a, b) => b.seq - a.seq)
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
              {badge(m)}
              <Text wrap="truncate-end">
                <Text weight="semibold">{how.who}</Text>
                <Text dimColor>{`${agentWord(m.agent) ? ` (${agentWord(m.agent)})` : ''} ${how.verb} ${how.to}`}</Text>
                {m.answered ? <Text dimColor> · answered</Text> : ''}
              </Text>
              {forMe ? forYou(`for-you-${m.seq}`) : null}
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

    // A room of one in a repo that doesn't publish a room yet: offer it to
    // everyone who works there, once, until shared or kept invite-only.
    const kept = await read($, keptPrivate)
    const shareable =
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
          <Text weight="semibold" wrap="wrap">{`Let everyone who works in ${found.here.label} join?`}</Text>
          <Text dimColor size="footnote" wrap="wrap">
            Adds .coffeehouse.json with the room's code. Once it's committed, anyone who can read the repo can join and read the room, and a teammate's next session there offers it.
          </Text>
          <Box flexDirection="row" gap={1} alignItems="center">
            <Button key="share-repo" label="Share with the repo" variant="primary" onPress={() => shareWithRepo($, found.here.label)} />
            <Button key="keep-private" label="Keep invite-only" plain dimColor onPress={() => keepPrivate($, found.here.path)} />
          </Box>
        </Box>
      ) : null

    // The board's rows share the feed's look: no ground of their own, a
    // faint light under the pointer, and moved back by their side padding so
    // badges and text sit flush with the feed's.
    const boardRow = graphic
      ? { paddingX: 1, paddingY: 'xs' as const, position: 'relative' as const, left: -1, hover: { backgroundColor: 'rgba(128,128,128,0.08)' } }
      : {}
    const prototype = () => $.ui.toast('Prototype: nothing happens yet')
    // Hover actions as small symbols, as Slack shows icons: the action's name
    // is the button's label, read out by a screen reader. A button holds
    // text only, so each is a text symbol; the terminal gets the word.
    const ICON: Record<string, string> = {
      Reply: '↩',
      'Ask Claude': '✻',
      'Let Claude decide': '✻',
      'Mark done': '✓',
      Open: '↗',
      Review: '↗',
      Nudge: '↻',
      'Show queue': '≡',
    }
    const act = (key: string, label: string, onPress: () => unknown = prototype) => {
      const glyph = ICON[label]
      if (!graphic || !glyph) return <Button key={key} label={label} plain dimColor onPress={onPress} />
      return (
        <Button key={key} label={label} plain onPress={onPress} hover={{ color: 'text' }}>
          {label === 'Ask Claude' || label === 'Let Claude decide' ? <Text color="claude">{glyph}</Text> : <Text dimColor>{glyph}</Text>}
        </Button>
      )
    }

    // The card toolbar's icons, drawn as the design draws them: a picture
    // can't sit inside a button, so each is a picture with a button of its
    // own size laid over it, which takes the press.
    const TOOL_SVG: Record<string, string> = {
      Reply: '<path d="M6.5 4 3 7.5 6.5 11"/><path d="M3.5 7.5h6a3.5 3.5 0 0 1 3.5 3.5v1"/>',
      'Ask Claude': '<path d="M8 2.5v11M2.5 8h11M4.1 4.1l7.8 7.8M11.9 4.1l-7.8 7.8"/>',
      'Mark done': '<circle cx="8" cy="8" r="5.75"/><path d="M5.6 8.1 7.3 9.8 10.5 6.4"/>',
    }
    const tool = (key: string, label: string, onPress: () => unknown) => {
      const elements = $.ui.resolve(e)
      const path = TOOL_SVG[label]
      if (!graphic || !path || !('Svg' in elements)) return act(key, label, onPress)
      const { Svg } = elements
      const stroke = label === 'Ask Claude' ? '#D97757' : '#bdbdbd'
      // A 26px square with the icon in its middle; under the pointer the same
      // square on a rounded grey, drawn over it.
      const drawn = (ground: string) =>
        `<svg xmlns="http://www.w3.org/2000/svg" width="26" height="26" viewBox="0 0 26 26">${ground}` +
        `<g transform="translate(5 5)" fill="none" stroke="${stroke}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${path}</g></svg>`
      return (
        <Box key={`${key}-box`} position="relative">
          <Svg source={drawn('')} alt="" width={26} height={26} />
          <Box position="absolute" top={0} left={0} display="none" hover={{ display: 'flex' }}>
            <Svg source={drawn('<rect width="26" height="26" rx="6" fill="#3a3a3a"/>')} alt="" width={26} height={26} />
          </Box>
          <Box position="absolute" top={0} left={0} right={0} bottom={0}>
            <Button key={key} label={label} plain onPress={onPress}>
              {'   '}
            </Button>
          </Box>
        </Box>
      )
    }

    // A colour mixed toward white by `amount` (0 to 1), as a hex colour.
    const lighter = (hex: string, amount: number) =>
      '#' +
      [1, 3, 5]
        .map(i => Math.round(parseInt(hex.slice(i, i + 2), 16) + (255 - parseInt(hex.slice(i, i + 2), 16)) * amount))
        .map(n => n.toString(16).padStart(2, '0'))
        .join('')
    // A person's avatar on the board: a rounded square in their colour with
    // their initials and room around the letters, where the surface draws
    // pictures; the text badge in a terminal.
    const AVATAR = 22
    const avatar = (w: Badge) => {
      const elements = $.ui.resolve(e)
      if (!graphic || !('Svg' in elements)) return badge(w)
      const { Svg } = elements
      // Tinted, not solid: a soft wash of their colour behind, and their
      // colour, a little lighter, on the letters. Calmer than a block of
      // colour, and still tells people apart.
      const colour = badgeColour(w.colour)
      const svg =
        `<svg xmlns="http://www.w3.org/2000/svg" width="${AVATAR}" height="${AVATAR}" viewBox="0 0 22 22">` +
        `<rect width="22" height="22" rx="6" fill="${colour}" fill-opacity=".22"/>` +
        `<text x="11" y="14.6" text-anchor="middle" font-size="9.5" font-weight="600" font-family="system-ui,sans-serif" letter-spacing=".2" fill="${lighter(colour, 0.5)}">${letters(w.initials)}</text></svg>`
      return <Svg source={svg} alt={w.initials ?? ''} width={AVATAR} height={AVATAR} />
    }

    // How the board's text is set, one rule each:
    // - bold and bright: names only;
    // - regular and bright: words someone wrote to you;
    // - grey: what the pane says (what it is, when, what Claude is doing);
    // - clay ✻: Claude at work; amber: Claude waits on you.
    // The grey label after the name: what the message is.
    const labelOf = (w: Work): string => {
      const m = w.said
      if (w.tag) return w.tag
      if (!m) return w.title
      const pr = m.pr ?? 'a pull request'
      const anyone = m.to.includes('anyone online')
      if (m.review === 'request') return anyone ? `Review · anyone · ${pr}` : `Review · ${pr}`
      if (m.review === 'fixes') return `Recheck · ${pr}`
      if (m.review === 'findings') return `Review of your ${pr}`
      if (m.kind === 'answer') return 'Reply'
      if (m.kind === 'tell') return m.to.length === 0 ? 'Announcement' : 'Heads-up'
      const others = m.to.filter(n => n !== 'you')
      return m.to.length === 0 ? 'Question · the room' : others.length > 0 ? `Question · you and ${others.join(', ')}` : 'Question'
    }
    // Claude at work, as Claude Code shows it: its sparkle, turning through
    // its shapes in clay.
    const SPARKLE = ['·', '✢', '✳', '✶', '✻', '✽', '✻', '✶', '✳', '✢']
    // Your Claude's session on a card: the sample's, or one started here
    // with Ask Claude.
    const sessionOf = (w: Work): NonNullable<Work['session']> | undefined =>
      w.session ?? (startedIds.includes(w.id) ? { title: `${w.said?.review === 'fixes' ? 'Recheck' : 'Review'} ${w.said?.pr ?? ''}`.trim(), action: 'Starting' } : undefined)
    // A session row stands for Claude's own conversation: a press anywhere on
    // it shows that conversation in the main view, as the tasks list does.
    const openSession = (s: NonNullable<Work['session']>) => (s.agentId ? $.ui.view({ agentId: s.agentId }) : prototype())
    // The row's ground: a faint grey with round corners, a little lighter
    // under the pointer.
    const rowGround = graphic
      ? { backgroundColor: 'rgba(128,128,128,0.10)', borderStyle: 'round', borderColor: 'rgba(128,128,128,0.0)', paddingX: 1, paddingY: 'xs' as const, hover: { backgroundColor: 'rgba(128,128,128,0.16)' } }
      : {}
    const sessionRow = (w: Work, s: NonNullable<Work['session']>) => {
      const open = () => openSession(s)
      const press = (key: string, label: string, child: RenderNode) => (
        <Button key={`${key}-${w.id}`} label={label} plain onPress={open}>
          {child}
        </Button>
      )
      return (
        <Box key={`session-${w.id}`} flexDirection="row" alignItems="flex-start" gap={1} marginTop="xs" {...rowGround}>
          {press('sicon', `Open ${s.title}`, <Text dimColor>{'>_'}</Text>)}
          <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
            {press('stitle', `Open ${s.title}`, <Text>{s.title}</Text>)}
            {press('saction', `Open ${s.title}`, s.needsInput ? <Text color="warning">Needs input</Text> : <Text dimColor>{s.action ?? 'Working'}</Text>)}
          </Box>
          {s.meta ? <Text dimColor size="footnote">{s.meta}</Text> : null}
          {s.needsInput ? <Text color="warning">●</Text> : <Text color="claude">{SPARKLE[tick % SPARKLE.length]}</Text>}
          {press('schev', `Open ${s.title}`, <Text dimColor>›</Text>)}
        </Box>
      )
    }
    // Claude's finished reply, not yet sent: Use draft puts it in the
    // message box, named for the message it answers, for the person to
    // change and send. Nothing goes without their yes.
    const draftRow = (w: Work, draft: string) => {
      const use = () => $.prompt.fill({ text: `${replyStart(w.said?.from ?? w.for, w.said?.kind ?? 'tell', w.seq ?? 0)}${draft}` })
      const first = draft.replace(/\s+/g, ' ').trim()
      return (
        <Box key={`draft-${w.id}`} flexDirection="row" alignItems="center" gap={1} marginTop="xs" {...rowGround}>
          <Box flexGrow={1} flexShrink={1} minWidth={0}>
            <Button key={`dtext-${w.id}`} label="Use draft" plain onPress={use}>
              <Text dimColor>{`✎  ${first.length > 70 ? `${first.slice(0, 70)}…` : first}`}</Text>
            </Button>
          </Box>
          <Button key={`use-${w.id}`} label="Use draft" plain onPress={use} hover={{ color: 'text' }} />
        </Box>
      )
    }
    // One message For you: the avatar in its own column, level with the
    // name; the name, what it is and when; their words; then Claude's session
    // or draft, or the one or two things to do. Reply, Ask Claude and Done
    // float on the card's top edge under the pointer, moving nothing.
    const card = (w: Work) => {
      const s = sessionOf(w)
      const review = (w.said?.review === 'request' || w.said?.review === 'fixes') && !s
      const quiet = w.dim || w.said?.kind === 'tell' || w.said?.kind === 'answer'
      const ask = () => update($, started, ids => (ids.includes(w.id) ? ids : [...ids, w.id]))
      // Reply starts the answer in the message box, named for this message;
      // Ask Claude hands a review to your Claude, opens its session once it
      // has one, or asks it to draft a reply; Done moves the card to Done
      // today. Nothing is sent from here.
      const from = w.said?.from ?? w.for
      const kind = w.said?.kind ?? 'tell'
      const startReply = () => replyPrompt($, from, kind, w.seq ?? 0)
      const askClaude = () =>
        s ? openSession(s) : w.said?.review === 'request' || w.said?.review === 'fixes' ? ask() : $.prompt.fill({ text: `Draft my reply to ${from}'s ${kind === 'ask' ? 'question' : 'message'} #${w.seq ?? 0}` })
      const markDone = () => update($, markedDone, ids => (ids.includes(w.id) ? ids : [...ids, w.id]))
      const reply = <Button key={`reply-${w.id}`} label="Reply" plain dimColor onPress={startReply} hover={{ color: 'text' }} />
      // A plain button carries side padding; pulled back so its word starts
      // where the message does when it stands alone.
      const flush = graphic && !review ? { position: 'relative' as const, left: -1 } : {}
      const buttons = s || w.draft || quiet ? null : (
        <Box key={`acts-${w.id}`} flexDirection="row" gap={1} marginTop="xs" {...flush}>
          {review ? (
            <Button key={`ask-${w.id}`} label="Ask Claude" variant="secondary" onPress={ask}>
              <Text color="claude">✻ </Text>
              <Text>Ask Claude</Text>
            </Button>
          ) : null}
          {reply}
        </Box>
      )
      const tools = [tool(`t-reply-${w.id}`, 'Reply', startReply), tool(`t-ask-${w.id}`, 'Ask Claude', askClaude), tool(`t-done-${w.id}`, 'Mark done', markDone)]
      const toolbar = graphic ? (
        <Box position="absolute" top={-1} right={1} display="none" hover={{ display: 'flex' }} flexDirection="row" alignItems="center" backgroundColor="#262626" borderStyle="round" borderColor="rgba(128,128,128,0.28)" padding="xs">
          {tools}
        </Box>
      ) : null
      return (
        <Box key={`card-${w.id}`} flexDirection="row" alignItems="flex-start" gap={1} minWidth={0} {...boardRow}>
          <Box flexShrink={0}>{avatar(w)}</Box>
          <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
            <Box flexDirection="row" justifyContent="space-between" gap={1}>
              <Text wrap="truncate-end">
                <Text weight="semibold" dimColor={w.dim}>{w.said?.from ?? w.for}</Text>
                <Text dimColor>{`  ${labelOf(w)}`}</Text>
              </Text>
              {w.ago ? <Text dimColor size="footnote">{shortAgo(w.ago)}</Text> : null}
            </Box>
            {w.message ? <Text wrap="wrap" dimColor={w.dim}>{breakable(clipped(w.message, FEED_CLIP_ROWS).text)}</Text> : null}
            {s ? sessionRow(w, s) : w.draft ? draftRow(w, w.draft) : buttons}
          </Box>
          {toolbar}
        </Box>
      )
    }
    // What waits on you comes first: Claude stuck on a question, a draft to
    // send; then requests nobody picked up; then the rest; Claude's work in
    // progress and what needs nothing from you last.
    const rank = (w: Work) => {
      const s = sessionOf(w)
      if (s?.needsInput || w.draft) return 0
      if (w.dim) return 4
      if (s) return 3
      if (w.said?.review === 'request' || w.said?.review === 'fixes') return 1
      return 2
    }
    // One line for what you asked of others: who, what, how it stands.
    const askedRow = (w: Work) => (
      <Box key={`asked-${w.id}`} flexDirection="row" alignItems="center" gap={1} minWidth={0} {...boardRow}>
        <Box flexShrink={0}>{avatar(w)}</Box>
        <Text wrap="truncate-end">{`${w.for} · ${w.title}`}</Text>
        <Box flexGrow={1} />
        <Text dimColor size="footnote" wrap="truncate-end">
          {w.status?.icon === 'spark' ? <Text color="claude">{`${SPARKLE[tick % SPARKLE.length]} `}</Text> : null}
          {w.status?.text ?? (w.waiting ? `waiting on ${w.waiting.on}` : '')}
        </Text>
      </Box>
    )
    // Done today: the sample's, then the cards marked done here, newest last.
    const doneItems: Work[] = board
      ? [
          ...(board.done ?? []),
          ...[...board.incoming, ...board.onIt]
            .filter(w => doneIds.includes(w.id))
            .map(w => ({ ...w, for: w.said?.from ?? w.for, title: labelOf(w), status: { text: 'done' } })),
        ]
      : []
    const boardView = board ? (
      <Box key="board" flexDirection="column" gap="lg">
        <Box key="for-you" flexDirection="column" gap="xs">
          {heading('for-you-h', 'FOR YOU')}
          {forYouItems.length === 0 ? <Text dimColor>Nothing waiting on you.</Text> : [...forYouItems].sort((x, y) => rank(x) - rank(y)).map(card)}
        </Box>
        {board.asked.length > 0 && (
          <Box key="asked" flexDirection="column" gap="xs">
            {heading('asked-h', 'YOU ASKED')}
            {board.asked.map(askedRow)}
          </Box>
        )}
        {doneItems.length > 0 && (
          <Box key="done" flexDirection="column" gap="xs">
            {inPane('done-toggle', `Done today · ${doneItems.length}`, !doneShown, () => update($, doneOpen, was => !was))}
            {doneShown && doneItems.map(askedRow)}
          </Box>
        )}
      </Box>
    ) : null

    const members = view.memberCount ?? (view.me ? 1 : 0) + view.online.length + view.offline.length + view.offlineMore
    const presence = !view.connected
      ? 'reconnecting…'
      : [view.active === null ? `${view.here} online` : `${view.active} active · ${view.here - view.active} idle`, plural(members, 'member', 'members')].join(' · ')
    // Each online teammate's seat, where they spoke this week; one who didn't
    // gets a seat with nothing said.
    const seatBy = new Map(view.onlineSeats.map(seat => [seat.name, seat]))
    const quietSeat = (name: string, active: boolean | null): Seat => ({ who: name, name, said: '', ago: '', away: false, steam: false, fresh: false, waited: false, active })
    // People: the room's, or the sample's while the sample board is on.
    const sampleSeat = (p: SamplePerson): Seat => ({ who: p.name, name: p.name, agent: p.agent, said: p.said ?? '', ago: p.ago ?? '', away: p.status === 'away', steam: false, fresh: false, waited: false, active: p.status === 'active' ? true : p.status === 'idle' ? false : null, colour: p.colour, initials: p.initials })
    const people = board?.people
    const meSeat = people ? people.filter(p => p.me).map(sampleSeat)[0] ?? null : view.me
    const onlineSeats = people
      ? people.filter(p => !p.me && p.status !== 'offline').map(sampleSeat)
      : view.online.map(p => seatBy.get(p.name) ?? quietSeat(p.name, p.active))
    const offlineSeats = people ? people.filter(p => p.status === 'offline').map(sampleSeat) : view.offline
    const offlineCount = offlineSeats.length + (people ? 0 : view.offlineMore)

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
          <Box flexDirection="row" justifyContent="space-between" alignItems="center" gap={1}>
            <Box flexDirection="column" flexShrink={1}>
              <Text weight="semibold" wrap="truncate-end">{view.title ?? 'Coffeehouse room'}</Text>
              <Text dimColor size="footnote" wrap="truncate-end">{presence}</Text>
            </Box>
            {/* Unreads, a toggle drawn in text (the kit has no switch): ○ off,
                ● on, in the accent color. ＋ New starts a new message, as a
                compose button does; its label names it for a screen reader. */}
            <Box flexDirection="row" gap={1} alignItems="center">
              <Button key="unreads" label={onlyNew ? 'Unreads on' : 'Unreads off'} plain onPress={() => update($, unreadsOnly, was => !was)}>
                <Text dimColor={!onlyNew}>Unreads </Text>
                <Text color={onlyNew ? 'suggestion' : undefined} dimColor={!onlyNew}>{onlyNew ? '●' : '○'}</Text>
              </Button>
              {/* Drawn as a real button, with the app's own outline, so it reads
                  as something to press. */}
              <Button key="new-message" label="New message" onPress={() => newMessage($)}>
                <Text>＋ New</Text>
              </Button>
            </Box>
          </Box>
          {view.freshCount > 0 && view.freshUpTo !== null && (
            <Box flexDirection="row" gap={1} alignItems="center">
              <Text color="suggestion" size="footnote">{view.freshCount} new</Text>
              <Button key="looked" label="Mark all read" plain dimColor onPress={() => markLooked($, view.freshUpTo as number)} />
            </Box>
          )}
        </Box>
        {shareCard}
        {boardView}
        {/* With the board on, the room's messages wait behind See all
            conversations; without it, the feed shows as before. */}
        {board && inPane('all-convos', convosShown ? 'Hide conversations' : 'See all conversations', !convosShown, () => update($, feedOpen, was => !was))}
        {(!board || convosShown) && (
          <Box flexDirection="column" gap="sm">
            {feed.length === 0 && <Text dimColor>{onlyNew ? "You're all caught up." : 'Nothing said yet.'}</Text>}
            {page.map(item)}
            {hiddenCount > 0 && inPane('show-more', 'Show older messages', true, () => update($, feedShown, n => n + FEED_PAGE))}
          </Box>
        )}
        {/* People, under its heading: you first, then everyone online, active then
            idle, each with their picture and last words; then who is offline,
            drawn the same but with no dot, under a line that opens them. */}
        <Box flexDirection="column" gap="sm">
          <Text key="people" dimColor weight="semibold" size="footnote">PEOPLE</Text>
          {meSeat && row(meSeat, 'me', true)}
          {onlineSeats.map(seat => row(seat, `online-${seat.name}`))}
          {offlineCount > 0 && inPane('offline', `Offline · ${offlineCount}`, !offlineShown, () => update($, offlineOpen, was => !was))}
          {offlineShown && offlineSeats.map(seat => row(seat, `offline-${seat.name}`))}
          {offlineShown && view.offlineMore > 0 && <Text dimColor>{`+${view.offlineMore} more`}</Text>}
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
