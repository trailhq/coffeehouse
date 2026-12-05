import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { Ask, RoomView, Seat, Table } from '../types'
import { MAX_ASKS, SEAT_CELLS, SEAT_SIZE, roomView, saidHow, seatCells, seatSvg, someNames } from './room-scene'
import type { Pose, Status } from './room-scene'
import type { Hooks } from './register'
import { moreLine } from './room-scene'

// The Coffeehouse room as a pane beside the chat. Every teammate sits at a
// table, drawn as a picture in the desktop app and as pixel cells in the
// terminal, with the last thing they told the room beside them. A question
// waiting on you is a card at the top with a Reply button, which opens the
// inbox: Claude drafts the answer and nothing is sent without your yes.
// A reply to a question of your own is a card under those, whole, until you
// mark it read. The line above the prompt points here: it says who is active
// and what waits on you, and its one button opens this pane.
// It opens by itself in an app when the session is in a room, and stays shut
// in later sessions once the person closes it, until /coffeehouse:room.
// Pressing a name opens that teammate's table: the last few things they told
// the room, and an Ask button that starts a question to them in the prompt.
// Kept to few words: what a mark can say (a dot for unread, a bubble for a
// wait) is not written out, and each line is one row, the rest a press away.

const PANE = 'room'
const TITLE = 'Coffeehouse'
const POLL_MS = 5000
const INBOX = 'coffeehouse:inbox'
// Kept across sessions: the person closed the pane, so it doesn't open unasked.
const CLOSED = 'roomClosed'

// Change a tag when its value's fields change: it declines what an earlier
// version stored, which outlives a reload.
const room = atom({ plugin: 'coffeehouse', key: 'room' } as const, null, { shape: 'room-4' })
const table = atom({ plugin: 'coffeehouse', key: 'table' } as const, null, { shape: 'table-2' })
// The folder the room was found from. The session's folder moves when Claude
// changes into a subfolder or another checkout; the room stays where it was.
const home = atom({ plugin: 'coffeehouse', key: 'home' } as const, null)

async function projectDir($: EngineInterface): Promise<string> {
  return (await read($, home)) ?? (await $.session.cwd())
}

// Runs check-inbox from the project folder it finds the room from.
async function checkInbox($: EngineInterface, args: string[], dir: string): Promise<unknown> {
  const env = { CLAUDE_PROJECT_DIR: dir }
  const ran = await $.process.run(['node', `${$.plugin.root}/hooks/check-inbox.mjs`, ...args], { env, timeoutMs: 5000 })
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

async function readTable($: EngineInterface, seat: Pick<Seat, 'who' | 'name'>, me: boolean): Promise<Table> {
  const got = (await checkInbox($, ['person', seat.who], await projectDir($))) as Partial<Table>
  return { who: seat.who, name: seat.name, me, online: got.online === true, ...(typeof got.active === 'boolean' ? { active: got.active } : {}), away: got.away ?? null, messages: got.messages ?? [] }
}

// The pane reads the room every few seconds only once it has found one, so
// a session outside a room runs nothing for it. Reset as the module
// registers: a reload starts a new timer, as it re-runs session.start.
let ticking = false

// Writes a value only when it changed, so a quiet room draws nothing new.
async function poll($: EngineInterface): Promise<RoomView> {
  const next = await readRoom($)
  if (next.kind === 'room' && !ticking) {
    ticking = true
    $.clock.every(POLL_MS, () => void poll($).catch(() => undefined))
  }
  if (JSON.stringify(await read($, room)) !== JSON.stringify(next)) await update($, room, () => next)
  const open = await read($, table)
  if (open) {
    const fresh = await readTable($, open, open.me).catch(() => open)
    if (JSON.stringify(fresh) !== JSON.stringify(open)) await update($, table, () => fresh)
  }
  return next
}

async function openTable($: EngineInterface, seat: Seat, me: boolean): Promise<void> {
  try {
    const got = await readTable($, seat, me)
    await update($, table, () => got)
  } catch (err) {
    $.ui.toast(`Coffeehouse couldn't open ${seat.name}'s table: ${err instanceof Error ? err.message : String(err)}`)
  }
}

// Starts a question to a teammate in the prompt box; the person finishes it
// and Claude drafts it for their yes.
async function askPrompt($: EngineInterface, name: string): Promise<void> {
  await $.prompt.fill({ text: `Ask ${name}'s Claude ` })
}

async function openInbox($: EngineInterface): Promise<void> {
  try {
    await $.command.run({ command: INBOX, args: '' })
  } catch {
    await $.prompt.fill({ text: `/${INBOX}` })
  }
}

// The command that opens the pane, as this client registered it (`room`,
// typed as /room), or null where it wasn't taken: the line above the prompt
// offers it by that name, and only where it works.
let command: string | null = null
export function roomCommand(): string | null {
  return command
}

// Opens the pane at the room, as a plain /room does; the line above the
// prompt calls it.
export async function openRoom($: EngineInterface): Promise<void> {
  await $.store.delete(CLOSED)
  await poll($)
  await $.ui.open({ id: PANE, title: TITLE })
}

// The person read the replies shown: they leave the pane and the headline.
// Noted in this project's store; Claude's own reading (pair_inbox) is untouched.
async function markRepliesRead($: EngineInterface, upTo: number): Promise<void> {
  try {
    await checkInbox($, ['replies-read', String(upTo)], await projectDir($))
    await poll($)
  } catch (err) {
    $.ui.toast(`Coffeehouse couldn't mark the replies read: ${err instanceof Error ? err.message : String(err)}`)
  }
}

// The pane's part of the session's start. Opened unasked only in a room,
// only where a pane docks beside the chat (an app), and not once the person
// has closed it; the terminal, and anyone who closed it, open it with
// /coffeehouse:room.
export async function startRoom($: EngineInterface): Promise<void> {
  const registered = await $.command.register({ name: 'room', description: 'Show the Coffeehouse room in a pane beside the chat' })
  command = registered.command
  // The line above the prompt drew before this: let it add its button.
  $.ui.invalidate('ui.render')
  const view = await poll($)
  if (view.kind !== 'room') return
  const inApp = (await $.session.surfaces()).some(s => s !== 'terminal')
  const shut = (await $.store.get(CLOSED)) === true
  if (inApp && !shut) void $.ui.open({ id: PANE, title: TITLE })
}

export const roomHooks: Hooks = on => {
  ticking = false
  command = null

  on('command.run', { command: 'room' }, async $ => {
    await $.store.delete(CLOSED)
    await poll($)
    await $.ui.open({ id: PANE, title: TITLE })
    return { text: 'Coffeehouse room opened.' }
  })

  // The person closing the pane keeps it shut in later sessions.
  on('ui.close', async ($, e, next) => {
    if (e.id === PANE && e.origin.kind === 'person') await $.store.set(CLOSED, true)
    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Markdown } = $.ui.resolve(e)
    const view = await read($, room)
    const open = await read($, table)
    const columns = e.props.bodyColumns
    const graphic = e.surface !== 'terminal'

    if (!view) return <Text dimColor>Reading the room…</Text>
    if (view.kind === 'outside') {
      return (
        <Box flexDirection="column" gap={1}>
          <Text weight="semibold">Not in a coffeehouse</Text>
          <Text dimColor>/coffeehouse:start opens one here.</Text>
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

    // The picture for one seat: a vector drawing where the surface has one,
    // pixel cells in a terminal wide enough to keep words beside it. `scale`
    // draws it larger on a table that was opened.
    const picture = (key: string, pose: Pose, steam: boolean, scale = 1) => {
      if (e.surface === 'terminal') {
        if (columns < 36) return null
        const { Raster } = $.ui.resolve(e)
        return <Raster key={key} columns={SEAT_CELLS.columns} rows={SEAT_CELLS.rows} cells={seatCells(pose, steam)} />
      }
      const elements = $.ui.resolve(e)
      if (!('Svg' in elements)) return null
      const { Svg } = elements
      const alt =
        pose === 'asking' ? 'Waiting on you' : pose === 'waited' ? "You're waiting on their answer" : pose === 'away' ? 'Away' : steam ? 'Spoke in the last hour' : 'Online'
      return <Svg source={seatSvg(pose, steam)} alt={alt} width={SEAT_SIZE.width * scale} height={SEAT_SIZE.height * scale} isInteractive />
    }
    const pose = (seat: Seat): Pose => (seat.away ? 'away' : seat.waited ? 'waited' : 'here')

    // A teammate's table, opened: the picture larger, their state in a few
    // words, an Ask button, then what they last told the room, newest first.
    // Their own words, drawn as markdown so a link opens, never put in a prompt.
    if (open) {
      const steam = open.online && (open.messages[0]?.minutes ?? Infinity) < 60
      const state = open.away ? `Away · ${open.away}` : !open.online ? 'Offline' : open.active === undefined ? 'Online' : open.active ? 'Active' : 'Idle'
      return (
        <Box flexDirection="column" gap={1}>
          <Box flexDirection="row">
            <Button key="back" label="‹ Room" plain dimColor onPress={() => update($, table, () => null)} />
          </Box>
          <Box flexDirection="row" gap={2} alignItems="center">
            {picture(`table-${open.who}`, open.online ? 'here' : 'away', steam, 2)}
            <Box flexDirection="column" flexShrink={1} gap={1}>
              <Text size="heading" weight="semibold">{open.name}</Text>
              <Text dimColor wrap="truncate-end">{state}</Text>
              {!open.me && (
                <Box flexDirection="row">
                  <Button key={`ask-${open.who}`} label={`Ask ${open.name}`} onPress={() => askPrompt($, open.name)} />
                </Box>
              )}
            </Box>
          </Box>
          {open.messages.length === 0 && <Text dimColor>Nothing said this week.</Text>}
          {open.messages.map(m => (
            <Box key={`said-${m.seq}`} flexDirection="column">
              <Box flexDirection="row" justifyContent="space-between" gap={1}>
                <Text dimColor size="footnote" wrap="truncate-end">
                  {saidHow(m.kind, m.to)}
                  {m.answered ? ' ✓' : ''}
                </Text>
                <Text dimColor size="footnote">{m.ago}</Text>
              </Box>
              <Markdown text={m.body} />
            </Box>
          ))}
        </Box>
      )
    }

    // A name is a plain button: pressing it opens that teammate's table. A dot
    // after it: they sent something you haven't read.
    const name = (seat: Seat, me: boolean) => (
      <Button key={`open-${seat.who}`} plain onPress={() => openTable($, seat, me)}>
        <Text weight="semibold">{seat.name}</Text>
        {seat.fresh ? <Text color="suggestion"> ●</Text> : ''}
      </Button>
    )

    // One row per teammate: picture, name, when, and the first line of what
    // they said. In an app, an Ask button shows while the pointer is on the row.
    const row = (seat: Seat, key: string, me = false) => (
      <Box key={key} flexDirection="row" gap={1}>
        {picture(`pic-${key}`, pose(seat), seat.steam)}
        <Box flexDirection="column" flexGrow={1} flexShrink={1}>
          <Box flexDirection="row" justifyContent="space-between" gap={1}>
            {name(seat, me)}
            <Box flexDirection="row" gap={1}>
              {graphic && !me && (
                <Box display="none" hover={{ display: 'flex' }}>
                  <Button key={`quick-${seat.who}`} label="Ask" plain dimColor onPress={() => askPrompt($, seat.name)} />
                </Box>
              )}
              <Text dimColor size="footnote">{seat.ago}</Text>
            </Box>
          </Box>
          <Text dimColor wrap="truncate-end">{seat.said}</Text>
        </Box>
      </Box>
    )

    const card = (ask: Ask) => (
      <Box
        key={`ask-${ask.seq}`}
        flexDirection="row"
        gap={1}
        padding={1}
        {...(graphic ? { backgroundColor: 'rgba(255,107,128,0.12)' } : { borderStyle: 'round', borderColor: 'error' })}
      >
        {picture(`pic-ask-${ask.seq}`, 'asking', false)}
        <Box flexDirection="column" flexGrow={1} flexShrink={1} gap={1}>
          <Box flexDirection="row" justifyContent="space-between" gap={1}>
            <Text color="error" weight="semibold">{ask.from} is waiting on you</Text>
            {ask.ago ? <Text dimColor size="footnote">{ask.ago.replace(/ ago$/, '')}</Text> : null}
          </Box>
          <Text wrap="wrap">{ask.body.split('\n').slice(0, 3).join('\n')}</Text>
          <Box flexDirection="row">
            <Button key={`reply-${ask.seq}`} label="Reply" variant="primary" onPress={() => openInbox($)} />
          </Box>
        </Box>
      </Box>
    )

    // A reply to a question of your own, whole. Their own words, shown to the
    // person and never put in a prompt.
    const answer = (reply: Ask) => (
      <Box key={`reply-to-me-${reply.seq}`} flexDirection="column" padding={1} {...(graphic ? { backgroundColor: 'rgba(120,140,255,0.12)' } : { borderStyle: 'round', borderColor: 'suggestion' })}>
        <Box flexDirection="row" justifyContent="space-between" gap={1}>
          <Text color="suggestion" weight="semibold">{reply.from} replied to you</Text>
          {reply.ago ? <Text dimColor size="footnote">{reply.ago.replace(/ ago$/, '')}</Text> : null}
        </Box>
        <Text wrap="wrap">{reply.body}</Text>
      </Box>
    )

    const asks = view.asks.slice(0, MAX_ASKS)
    const moreAsks = view.asks.length - asks.length
    const empty = !view.asks.length && !view.replies.length && !view.seats.length && !view.away.length && !view.me

    return (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="row" justifyContent="space-between">
          <Text mono>coffeehouse</Text>
          {view.connected ? (
            <Text dimColor>
              <Text color="claude">●</Text> {view.active === null ? `${view.here} here` : `${view.active} active · ${view.here - view.active} idle`}
            </Text>
          ) : (
            <Text dimColor>reconnecting…</Text>
          )}
        </Box>
        {asks.map(card)}
        {moreAsks > 0 && <Text color="error">+{moreAsks} more waiting on you</Text>}
        {view.replies.map(answer)}
        {view.replies.length > 0 && (
          <Box flexDirection="row">
            <Button key="replies-read" label={view.replies.length === 1 ? 'Mark read' : `Mark all ${view.replies.length} read`} onPress={() => markRepliesRead($, Math.max(...view.replies.map(r => r.seq)))} />
          </Box>
        )}
        {view.seats.map(seat => row(seat, `seat-${seat.who}`))}
        {view.quiet.length > 0 && <Text dimColor wrap="truncate-end">Here · {someNames(view.quiet)}</Text>}
        {view.away.length > 0 && <Text dimColor wrap="truncate-end">Away · {someNames(view.away.map(a => a.name))}</Text>}
        {view.more > 0 && <Text dimColor wrap="wrap">{moreLine(view.more, view.moreOffline)}</Text>}
        {empty && <Text dimColor>Quiet this week.</Text>}
        {view.me && row(view.me, 'me', true)}
      </Box>
    )
  })
}
