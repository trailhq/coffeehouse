import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { Ask, Heard, RoomView, Said, Seat, Table, Thread } from '../types'
import { CLIP_ROWS, MAX_ASKS, SEAT_CELLS, SEAT_SIZE, clip, heardHow, roomView, saidHow, seatCells, seatSvg, someNames } from './room-scene'
import type { Pose, Status } from './room-scene'
import type { Hooks } from './register'

// The Coffeehouse room as a pane beside the chat. Every teammate sits at a
// table, drawn as a picture in the desktop app and as pixel cells in the
// terminal, with the last thing they told the room beside them. A question
// waiting on you is a card at the top with a Reply button, which opens the
// inbox: Claude drafts the answer and nothing is sent without your yes.
// It opens by itself in an app when the session is in a room, and stays shut
// in later sessions once the person closes it, until /room.
// Pressing a name opens that teammate's table: the last few things they told
// the room, and an Ask button that starts a question to them in the prompt.
// History, from the header (or /room history), lists the room's last
// messages from everyone in threads, the one with the latest reply opened. A
// long message, there or at a table, shows its first few rows, and `more`
// opens it whole in place.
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
const room = atom({ plugin: 'coffeehouse', key: 'room' } as const, null, { shape: 'room-3' })
const table = atom({ plugin: 'coffeehouse', key: 'table' } as const, null, { shape: 'table-2' })
// The room's History while it is open, and which messages are opened whole.
const history = atom({ plugin: 'coffeehouse', key: 'history' } as const, null, { shape: 'history-2' })
const toggled = atom({ plugin: 'coffeehouse', key: 'toggled' } as const, [], { shape: 'toggled-1' })
const expanded = atom({ plugin: 'coffeehouse', key: 'expanded' } as const, [], { shape: 'expanded-1' })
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

async function readHistory($: EngineInterface): Promise<Thread[]> {
  const got = (await checkInbox($, ['history'], await projectDir($))) as { threads?: Thread[] }
  return got.threads ?? []
}

// Every message a thread holds, first message first.
const inThread = (t: Thread): Heard[] => [t.root, ...t.replies]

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
  const heard = await read($, history)
  if (heard) {
    const fresh = await readHistory($).catch(() => heard)
    if (JSON.stringify(fresh) !== JSON.stringify(heard)) await update($, history, () => fresh)
  }
  // Only messages still on view stay opened, so the list can't grow forever.
  const onView = new Set([...((await read($, history)) ?? []).flatMap(inThread), ...((await read($, table))?.messages ?? [])].map(m => m.seq))
  const opened = await read($, expanded)
  if (opened.some(seq => !onView.has(seq))) await update($, expanded, () => opened.filter(seq => onView.has(seq)))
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

async function openHistory($: EngineInterface): Promise<void> {
  try {
    const got = await readHistory($)
    await update($, table, () => null)
    await update($, history, () => got)
  } catch (err) {
    $.ui.toast(`Coffeehouse couldn't read the room's history: ${err instanceof Error ? err.message : String(err)}`)
  }
}

// Back to the room view: no table or History open, nothing opened whole, so
// a pane that isn't showing them doesn't keep reading them.
async function resetView($: EngineInterface): Promise<void> {
  await update($, table, () => null)
  await update($, history, () => null)
  await update($, expanded, () => [])
  await update($, toggled, () => [])
}

// Opens a thread's replies, or shuts them.
async function toggleThread($: EngineInterface, root: number): Promise<void> {
  await update($, toggled, list => (list.includes(root) ? list.filter(s => s !== root) : [...list, root]))
}

// Opens a long message whole, or clips it again.
async function toggleOpen($: EngineInterface, seq: number): Promise<void> {
  await update($, expanded, opened => (opened.includes(seq) ? opened.filter(s => s !== seq) : [...opened, seq]))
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

// The pane's part of the session's start. Opened unasked only in a room,
// only where a pane docks beside the chat (an app), and not once the person
// has closed it; the terminal, and anyone who closed it, open it with
// /room.
export async function startRoom($: EngineInterface): Promise<void> {
  await $.command.register({ name: 'room', description: 'Show the Coffeehouse room in a pane beside the chat' })
  const view = await poll($)
  if (view.kind !== 'room') return
  const inApp = (await $.session.surfaces()).some(s => s !== 'terminal')
  const shut = (await $.store.get(CLOSED)) === true
  if (inApp && !shut) void $.ui.open({ id: PANE, title: TITLE })
}

export const roomHooks: Hooks = on => {
  ticking = false

  on('command.run', { command: 'room' }, async ($, e) => {
    await $.store.delete(CLOSED)
    // `/room history` opens it at the room's History; plain
    // `/room`, at the room.
    if (String((e as { args?: unknown }).args ?? '').trim().toLowerCase() === 'history') await openHistory($)
    else await resetView($)
    await poll($)
    await $.ui.open({ id: PANE, title: TITLE })
    return { text: 'Coffeehouse room opened.' }
  })

  // The person closing the pane keeps it shut in later sessions.
  on('ui.close', async ($, e, next) => {
    if (e.id === PANE && e.origin.kind === 'person') await $.store.set(CLOSED, true)
    if (e.id === PANE) await resetView($)
    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Markdown } = $.ui.resolve(e)
    const view = await read($, room)
    const open = await read($, table)
    const heard = await read($, history)
    const opened = await read($, expanded)
    const flipped = await read($, toggled)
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

    // One message: what it was and when, then its words as markdown, so a
    // link opens. One taller than CLIP_ROWS shows its first rows, still as
    // markdown, and `▸ n more lines`, which opens it whole in place; `▾ less`
    // clips it again. A teammate's own words, never put in a prompt. With
    // `sentence`, its header is a sentence (History); else what it was (a table).
    const said = (m: Said | Heard, sentence = false) => {
      const cut = clip(m.body, columns, CLIP_ROWS)
      const whole = cut.hidden === 0 || opened.includes(m.seq)
      const how = 'from' in m && sentence ? heardHow(m.from, m.kind, m.to, view.me?.who) : null
      return (
        <Box key={`said-${m.seq}`} flexDirection="column">
          <Box flexDirection="row" justifyContent="space-between" gap={1}>
            {how ? (
              <Text dimColor size="footnote" wrap="truncate-end">
                <Text weight="semibold">{how.who}</Text>
                {` ${how.verb} `}
                {how.forMe ? <Text color="claude">{how.to}</Text> : how.to}
                {m.answered ? ' ✓' : ''}
              </Text>
            ) : (
              <Text dimColor size="footnote" wrap="truncate-end">
                {saidHow(m.kind, m.to)}
                {m.answered ? ' ✓' : ''}
              </Text>
            )}
            <Text dimColor size="footnote">{m.ago}</Text>
          </Box>
          <Markdown text={whole ? m.body : cut.text} />
          {cut.hidden > 0 && (
            <Box flexDirection="row">
              <Button
                key={`more-${m.seq}`}
                label={whole ? '▾ less' : `▸ ${cut.hidden} more line${cut.hidden === 1 ? '' : 's'}`}
                plain
                dimColor
                onPress={() => toggleOpen($, m.seq)}
              />
            </Box>
          )}
        </Box>
      )
    }

    // The room's History, in threads, newest activity first: each thread's
    // first message, then its replies a press away, indented beneath it. The
    // thread with the latest reply starts open; a press flips any thread.
    if (heard) {
      const latest = heard.find(t => t.replies.length > 0)?.root.seq
      const thread = (t: Thread) => {
        const seq = t.root.seq
        const open = (seq === latest) !== flipped.includes(seq)
        const last = t.replies.at(-1)
        const count = t.replies.length + t.earlier
        const lastWho = last ? heardHow(last.from, last.kind, last.to, view.me?.who).who : ''
        return (
          <Box key={`thread-${seq}`} flexDirection="column">
            {said(t.root, true)}
            {last && (
              <Box flexDirection="row" paddingLeft={2}>
                <Button
                  key={`thread-${seq}`}
                  label={open ? '▾ hide replies' : `▸ ${count} repl${count === 1 ? 'y' : 'ies'} · latest: ${lastWho}, ${last.ago}`}
                  plain
                  dimColor
                  onPress={() => toggleThread($, seq)}
                />
              </Box>
            )}
            {open && last && (
              <Box flexDirection="column" paddingLeft={2} gap={1}>
                {t.earlier > 0 && <Text dimColor size="footnote">{t.earlier} earlier repl{t.earlier === 1 ? 'y' : 'ies'} not shown</Text>}
                {t.replies.map(r => said(r, true))}
              </Box>
            )}
          </Box>
        )
      }
      return (
        <Box flexDirection="column" gap={1}>
          <Box flexDirection="row" gap={1}>
            <Button key="back" label="‹ Room" plain dimColor onPress={() => update($, history, () => null)} />
            <Text weight="semibold">History</Text>
          </Box>
          {heard.length === 0 && <Text dimColor>Nothing said yet.</Text>}
          {heard.map(thread)}
        </Box>
      )
    }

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
          {open.messages.map(m => said(m))}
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

    const asks = view.asks.slice(0, MAX_ASKS)
    const moreAsks = view.asks.length - asks.length
    const empty = !view.asks.length && !view.seats.length && !view.away.length && !view.me

    return (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="row" justifyContent="space-between">
          <Text mono>coffeehouse</Text>
          <Box flexDirection="row" gap={1}>
            {view.connected ? (
              <Text dimColor>
                <Text color="claude">●</Text> {view.active === null ? `${view.here} here` : `${view.active} active · ${view.here - view.active} idle`}
              </Text>
            ) : (
              <Text dimColor>reconnecting…</Text>
            )}
            <Button key="history" label="History" plain dimColor onPress={() => openHistory($)} />
          </Box>
        </Box>
        {asks.map(card)}
        {moreAsks > 0 && <Text color="error">+{moreAsks} more waiting on you</Text>}
        {view.seats.map(seat => row(seat, `seat-${seat.who}`))}
        {view.quiet.length > 0 && <Text dimColor wrap="truncate-end">Here · {someNames(view.quiet)}</Text>}
        {view.away.length > 0 && <Text dimColor wrap="truncate-end">Away · {someNames(view.away.map(a => a.name))}</Text>}
        {view.more > 0 && <Text dimColor>+{view.more} more</Text>}
        {empty && <Text dimColor>Quiet this week.</Text>}
        {view.me && row(view.me, 'me', true)}
      </Box>
    )
  })
}
