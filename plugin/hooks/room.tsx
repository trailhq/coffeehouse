import { atom, read, update } from 'claude-code'
import type { EngineInterface, RenderNode } from 'claude-code'

import type { Ask, Fresh, Heard, RoomView, Said, Seat, Table } from '../types'
import { CLIP_ROWS, MAX_ASKS, SEAT_CELLS, SEAT_SIZE, clip, freshHow, heardHow, roomView, saidHow, seatCells, seatSvg, shortAgo, someNames } from './room-scene'
import type { Pose, Status } from './room-scene'
import type { Hooks } from './register'
import { moreLine } from './room-scene'
import { SEND_TOOL } from './one-yes'

// The Coffeehouse room as a pane beside the chat, in four parts, each only
// when it has something:
// - Needs you: a question waiting on you, a red card with Reply, which opens
//   the inbox (Claude drafts the answer and nothing is sent without your
//   yes), and Later, which sets it aside. When Claude already drafted a
//   reply (in a turn it started for the message), the card shows it whole,
//   with Send, which sends it as shown, and Edit, which puts it in the prompt.
// - Open questions: the ones you set aside, grey, with Reply and Undo. They
//   stay until someone answers them; nothing is sent to whoever asked.
// - New since you looked: everything else that came in, a blue dot each, a
//   reply to your own question first, until you press Mark all read.
// - In the room: every teammate at a table, drawn as a picture in the desktop
//   app and as pixel cells in the terminal, with the last thing they told the
//   room beside them.
// The line above the prompt points here: it says who is active and what
// waits on you, and the whole line is a button that opens this pane.
// It opens by itself in an app when the session is in a room, and stays shut
// in later sessions once the person closes it, until /room.
// Pressing a name opens that teammate's table: the last few things they told
// the room, and an Ask button that starts a question to them in the prompt.
// History, from the header (or /room history), lists the room's last
// messages from everyone, newest first. A long message, there or at a table, shows its first few rows, and `more`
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
const room = atom({ plugin: 'coffeehouse', key: 'room' } as const, null, { shape: 'room-6' })
const table = atom({ plugin: 'coffeehouse', key: 'table' } as const, null, { shape: 'table-2' })
// The room's History while it is open, and which messages are opened whole.
const history = atom({ plugin: 'coffeehouse', key: 'history' } as const, null, { shape: 'history-3' })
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

async function readHistory($: EngineInterface): Promise<Heard[]> {
  const got = (await checkInbox($, ['history'], await projectDir($))) as { messages?: Heard[] }
  return got.messages ?? []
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
  const heard = await read($, history)
  if (heard) {
    const fresh = await readHistory($).catch(() => heard)
    if (JSON.stringify(fresh) !== JSON.stringify(heard)) await update($, history, () => fresh)
  }
  // Only messages still on view stay opened, so the list can't grow forever.
  const onView = new Set([...((await read($, history)) ?? []), ...((await read($, table))?.messages ?? []), ...(next.kind === 'room' ? next.fresh : [])].map(m => m.seq))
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

// pair_send as this session names Coffeehouse's server (mcp__<server>__pair_send),
// found once.
type McpTool = `mcp__${string}__${string}`
let sendTool: McpTool | null = null
async function findSendTool($: EngineInterface): Promise<McpTool | null> {
  sendTool ??= ((await $.tool.list()).map(t => t.name).find(name => SEND_TOOL.test(name)) as McpTool | undefined) ?? null
  return sendTool
}

type Sent = { said: string; isError: boolean }

// Straight to Coffeehouse's own server: a plugin's call to an MCP server asks
// nothing more. Claude Code before 2.1.335 refuses that call, so there it goes
// as a tool call instead, which that version asks about once more.
async function callSend($: EngineInterface, tool: McpTool, args: Record<string, unknown>, consent: string): Promise<Sent> {
  const server = tool.slice('mcp__'.length, -'__pair_send'.length)
  let direct: Awaited<ReturnType<EngineInterface['mcp']['call']>> | undefined
  try {
    direct = await $.mcp.call(server, 'pair_send', args)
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
    if (!tool || !ask.draft) return void failed("pair_send isn't available in this session")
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
// for the person to change and send. What they send is their own words, so
// it goes out with no second question either (one-yes.ts).
async function editSuggested($: EngineInterface, ask: Ask): Promise<void> {
  await $.prompt.fill({ text: `Reply to ${ask.from}'s question #${ask.seq}: ${ask.draft ?? ''}` })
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

// Opens the pane: at the room's History for `/room history`, else at the
// room, leaving any table or History that was open, since the room view is
// where what waits on you is. /room and the button on the line above the
// prompt both come through here, so they can't differ.
export async function openRoom($: EngineInterface, at: 'room' | 'history' = 'room'): Promise<void> {
  await $.store.delete(CLOSED)
  if (at === 'history') await openHistory($)
  else await resetView($)
  await poll($)
  await $.ui.open({ id: PANE, title: TITLE })
}

// The person read what's new: it leaves the pane and the line's count.
// Noted in this project's store; Claude's own reading (pair_inbox) is untouched.
async function markLooked($: EngineInterface, upTo: number): Promise<void> {
  try {
    await checkInbox($, ['looked', String(upTo)], await projectDir($))
    await poll($)
  } catch (err) {
    $.ui.toast(`Coffeehouse couldn't mark these read: ${err instanceof Error ? err.message : String(err)}`)
  }
}

// Later sets a question aside: it stops being red, here and on the line above
// the prompt, and nothing is sent to whoever asked. Undo puts it back.
async function setAside($: EngineInterface, seq: number, aside: boolean): Promise<void> {
  try {
    await checkInbox($, [aside ? 'later' : 'undo-later', String(seq)], await projectDir($))
    await poll($)
  } catch (err) {
    $.ui.toast(`Coffeehouse couldn't ${aside ? 'set the question aside' : 'bring the question back'}: ${err instanceof Error ? err.message : String(err)}`)
  }
}

// The pane's part of the session's start. Opened unasked only in a room,
// only where a pane docks beside the chat (an app), and not once the person
// has closed it; the terminal, and anyone who closed it, open it with
// /room.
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

  on('command.run', { command: 'room' }, async ($, e) => {
    // `/room history` opens it at the room's History; plain
    // `/room`, at the room.
    await openRoom($, String((e as { args?: unknown }).args ?? '').trim().toLowerCase() === 'history' ? 'history' : 'room')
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

    // The room's History: its last messages from everyone, newest first.
    if (heard) {
      return (
        <Box flexDirection="column" gap={1}>
          <Box flexDirection="row" gap={1}>
            <Button key="back" label="‹ Room" plain dimColor onPress={() => update($, history, () => null)} />
            <Text weight="semibold">History</Text>
          </Box>
          {heard.length === 0 && <Text dimColor>Nothing said yet.</Text>}
          {heard.map(m => said(m, true))}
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
          {ask.draft ? suggestion(ask) : null}
          <Box flexDirection="row" gap={1}>
            {ask.draft
              ? [
                  <Button key={`send-${ask.seq}`} label="Send" variant="primary" onPress={() => sendSuggested($, ask)} />,
                  <Button key={`edit-${ask.seq}`} label="Edit" onPress={() => editSuggested($, ask)} />,
                ]
              : <Button key={`reply-${ask.seq}`} label="Reply" variant="primary" onPress={() => openInbox($)} />}
            <Button key={`later-${ask.seq}`} label="Later" onPress={() => setAside($, ask.seq, true)} />
          </Box>
        </Box>
      </Box>
    )

    // A question set aside: grey, one line, still open. Reply answers it as
    // the red card's does; Undo makes it red again.
    const aside = (ask: Ask) => (
      <Box
        key={`aside-${ask.seq}`}
        flexDirection="column"
        gap={1}
        padding={1}
        {...(graphic ? { backgroundColor: 'rgba(128,128,128,0.10)' } : { borderStyle: 'round', borderColor: 'inactive' })}
      >
        <Box flexDirection="row" justifyContent="space-between" gap={1}>
          <Text wrap="truncate-end">
            <Text weight="semibold">{ask.from}</Text>
            <Text dimColor> asked you</Text>
          </Text>
          {ask.ago ? <Text dimColor size="footnote">{shortAgo(ask.ago)}</Text> : null}
        </Box>
        <Text dimColor wrap="truncate-end">{ask.body.split('\n')[0]}</Text>
        <Box flexDirection="row" gap={1}>
          <Button key={`reply-${ask.seq}`} label="Reply" onPress={() => openInbox($)} />
          <Button key={`undo-later-${ask.seq}`} label="Undo" plain dimColor onPress={() => setAside($, ask.seq, false)} />
        </Box>
      </Box>
    )

    // One thing that came in since you looked: a dot, who to whom, and its
    // words as markdown, clipped as History clips them. A teammate's own words,
    // never put in a prompt.
    const fresh = (m: Fresh) => {
      const cut = clip(m.body, Math.max(1, columns - 2), CLIP_ROWS)
      const whole = cut.hidden === 0 || opened.includes(m.seq)
      const how = freshHow(m, view.me?.who)
      return (
        <Box key={`new-${m.seq}`} flexDirection="row" gap={1}>
          <Text color="suggestion">●</Text>
          <Box flexDirection="column" flexGrow={1} flexShrink={1}>
            <Box flexDirection="row" justifyContent="space-between" gap={1}>
              {how.replyToMe ? (
                <Text color="suggestion" weight="semibold" wrap="truncate-end">
                  {how.who}
                  {how.rest}
                </Text>
              ) : (
                <Text wrap="truncate-end">
                  <Text weight="semibold">{how.who}</Text>
                  <Text dimColor>{how.rest}</Text>
                </Text>
              )}
              <Text dimColor size="footnote">{shortAgo(m.ago)}</Text>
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
        </Box>
      )
    }

    // A part's heading, in capitals, with what can be done to all of it.
    const heading = (key: string, text: string, color: string | null, action?: RenderNode) => (
      <Box key={key} flexDirection="row" justifyContent="space-between" alignItems="center" gap={1}>
        <Text {...(color ? { color } : { dimColor: true })} weight="semibold" size="footnote">
          {text}
        </Text>
        {action ?? null}
      </Box>
    )

    const asks = view.asks.slice(0, MAX_ASKS)
    const moreAsks = view.asks.length - asks.length
    const above = view.asks.length > 0 || view.later.length > 0 || view.freshCount > 0
    const seated = view.seats.length > 0 || view.quiet.length > 0 || view.away.length > 0 || view.more > 0 || view.me !== null
    const empty = !above && !seated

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
        {view.asks.length > 0 && heading('needs-you', `NEEDS YOU · ${view.asks.length}`, 'error')}
        {asks.map(card)}
        {moreAsks > 0 && <Text color="error">+{moreAsks} more waiting on you</Text>}
        {view.later.length > 0 && heading('open-questions', `OPEN QUESTIONS · ${view.later.length}`, null)}
        {view.later.map(aside)}
        {view.freshCount > 0 &&
          heading(
            'new-since',
            `NEW SINCE YOU LOOKED · ${view.freshCount}`,
            'suggestion',
            view.freshUpTo !== null ? <Button key="looked" label="Mark all read" onPress={() => markLooked($, view.freshUpTo as number)} /> : undefined,
          )}
        {view.fresh.map(fresh)}
        {view.freshCount > view.fresh.length && <Text dimColor>+{view.freshCount - view.fresh.length} more in History</Text>}
        {above && seated && heading('in-the-room', 'IN THE ROOM', null)}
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
