import { atom, read, update } from 'claude-code'
import type { EngineInterface, RenderNode } from 'claude-code'

import type { Ask, Heard, RoomView, Seat } from '../types'
import { FEED_CLIP_ROWS, SEAT_CELLS, SEAT_SIZE, clip, heardHow, roomView, seatCells, seatSvg, shortAgo } from './room-scene'
import type { Pose, Status } from './room-scene'
import type { Hooks } from './register'
import { SEND_TOOL } from './one-yes'

// The Coffeehouse room as a pane beside the chat, read top to bottom:
// - The header: "Coffeehouse room", with who is active and idle and how
//   many people under it, and New message top right; below, how many
//   messages are new, with Mark all read. No room's own name: rooms have
//   none yet.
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
//   picture, the name with a green dot after it for active or a yellow one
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
const room = atom({ plugin: 'coffeehouse', key: 'room' } as const, null, { shape: 'room-6' })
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

// Back to the room view: nothing opened whole, and the feed back to its
// first few messages.
async function resetView($: EngineInterface): Promise<void> {
  await update($, expanded, () => [])
  await update($, feedShown, () => FEED_PAGE)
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

  on('command.run', { command: 'room' }, async $ => {
    await openRoom($)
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
    const heard = await read($, history)
    const opened = await read($, expanded)
    const shownCount = await read($, feedShown)
    const onlyNew = await read($, unreadsOnly)
    const offlineShown = await read($, offlineOpen)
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

    // The picture for one seat: a vector drawing where the surface has one,
    // pixel cells in a terminal wide enough to keep words beside it.
    const picture = (key: string, pose: Pose, steam: boolean) => {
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
      return <Svg source={seatSvg(pose, steam)} alt={alt} width={SEAT_SIZE.width} height={SEAT_SIZE.height} isInteractive />
    }
    const pose = (seat: Seat): Pose => (seat.away ? 'away' : seat.waited ? 'waited' : 'here')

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
    const row = (seat: Seat, key: string, me = false) => (
      <Box key={key} flexDirection="row" gap={1}>
        {picture(`pic-${key}`, pose(seat), seat.steam)}
        <Box flexDirection="column" flexGrow={1} flexShrink={1}>
          <Box flexDirection="row" justifyContent="space-between" gap={1}>
            <Box flexDirection="row" alignItems="center" gap="xs" flexShrink={1}>
              <Text weight="semibold" wrap="truncate-end">{seat.name}</Text>
              {seat.away ? null : dot(seat.active !== false)}
            </Box>
            <Box flexDirection="row" gap={1}>
              {graphic && !me && (
                <Box display="none" hover={{ display: 'flex' }}>
                  <Button key={`quick-${seat.who}`} label="Ask" plain dimColor onPress={() => askPrompt($, seat.name)} />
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
      if (!bySeq.has(a.seq)) bySeq.set(a.seq, { seq: a.seq, from: a.from, kind: 'ask', to: me ? [me] : [], ago: a.ago ?? '', minutes: 0, body: a.body })
    }
    for (const m of view.fresh) {
      if (!bySeq.has(m.seq)) bySeq.set(m.seq, { seq: m.seq, from: m.from, kind: m.kind, to: m.to, ago: m.ago, minutes: 0, body: m.body })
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
              {/* The name first and at full strength, read or not: it's what the
                  eye looks for. What they did and to whom stays quiet. */}
              <Text wrap="truncate-end">
                <Text weight="semibold">{how.who}</Text>
                <Text dimColor>{` ${how.verb} ${how.to}`}</Text>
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

    const members = view.memberCount ?? (view.me ? 1 : 0) + view.online.length + view.offline.length + view.offlineMore
    const presence = !view.connected
      ? 'reconnecting…'
      : [view.active === null ? `${view.here} online` : `${view.active} active · ${view.here - view.active} idle`, plural(members, 'member', 'members')].join(' · ')
    const offlineCount = view.offline.length + view.offlineMore
    // Each online teammate's seat, where they spoke this week; one who didn't
    // gets a seat with nothing said.
    const seatBy = new Map(view.onlineSeats.map(seat => [seat.name, seat]))
    const quietSeat = (name: string, active: boolean | null): Seat => ({ who: name, name, said: '', ago: '', away: false, steam: false, fresh: false, waited: false, active })

    // Grouped by what belongs together: the header; the feed, each message a
    // tight block (who, words, actions) with more room between messages, and
    // Show more right under the last; then People, its footer lines together.
    // The widest gaps are between those three.
    return (
      <Box flexDirection="column" gap="lg">
        {/* A heading that says what this is, who is here under it, and New
            message top right; what's new with Mark all read below. Rooms
            have no name of their own yet, and a folder's differs from
            teammate to teammate, so it names none. */}
        <Box flexDirection="column" gap="sm">
          <Box flexDirection="row" justifyContent="space-between" alignItems="center" gap={1}>
            <Box flexDirection="column" flexShrink={1}>
              <Text weight="semibold" wrap="truncate-end">Coffeehouse room</Text>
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
        <Box flexDirection="column" gap="sm">
          {feed.length === 0 && <Text dimColor>{onlyNew ? "You're all caught up." : 'Nothing said yet.'}</Text>}
          {page.map(item)}
          {hiddenCount > 0 && inPane('show-more', 'Show older messages', true, () => update($, feedShown, n => n + FEED_PAGE))}
        </Box>
        {/* People, under its heading: you first, then everyone online, active then
            idle, each with their picture and last words; then who is offline,
            drawn the same but with no dot, under a line that opens them. */}
        <Box flexDirection="column" gap="sm">
          <Text key="people" dimColor weight="semibold" size="footnote">PEOPLE</Text>
          {view.me && row(view.me, 'me', true)}
          {view.online.map(p => row(seatBy.get(p.name) ?? quietSeat(p.name, p.active), `online-${p.name}`))}
          {offlineCount > 0 && inPane('offline', `Offline · ${offlineCount}`, !offlineShown, () => update($, offlineOpen, was => !was))}
          {offlineShown && view.offline.map(seat => row(seat, `offline-${seat.name}`))}
          {offlineShown && view.offlineMore > 0 && <Text dimColor>{`+${view.offlineMore} more`}</Text>}
        </Box>
      </Box>
    )
  })
}
