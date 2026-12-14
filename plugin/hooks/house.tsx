// The new room pane, opened with /house-next beside the one /house opens, so
// it can be tried before it replaces it. It reads the same room the same way
// (check-inbox status and history) and acts through the same tools; what it
// changes is how the room is laid out (house-screens.tsx): screens a press
// apart, each with Back, agents under the person who made them, and New
// agent, which hands making one to Claude in the chat.
//
// The plugin directory refuses $ passed to another file's function, so the
// reading and acting below are this file's own, as room.tsx has its own.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, UiPressArgument } from 'claude-code'

import type { Heard, RoomView } from '../types'
import type { Status } from './room-scene'
import { agentWord, roomView } from './room-scene'
import type { Hooks } from './register'
import { inviteMessages, inviteToPaste, replyStart } from './room'
import { notePress } from './one-yes'
import { noNodeIn } from './node'
import { coffeehouseTool } from './tool-names'
import type { Screen, Seat } from './house-scene'
import { HOME, askPromptFor, back, go, makeAgentPrompt, peopleOf, stopAgentPrompt } from './house-scene'
import { drawHouse } from './house-screens'

const PANE = 'house-next'
const TITLE = 'Coffeehouse · new'
const COMMAND = 'house-next'
const POLL_MS = 5000
const PAGE = 8
// How long New agent says "In your chat" after it is pressed.
const MAKING_MS = 8000

const nav = atom({ plugin: 'coffeehouse', key: 'houseNav' } as const, [HOME] as Screen[], { shape: 'house-nav-1' })
const view = atom({ plugin: 'coffeehouse', key: 'houseView' } as const, null, { shape: 'house-view-1' })
const heard = atom({ plugin: 'coffeehouse', key: 'houseHeard' } as const, null, { shape: 'house-heard-1' })
const shown = atom({ plugin: 'coffeehouse', key: 'houseShown' } as const, PAGE)
const offlineOpen = atom({ plugin: 'coffeehouse', key: 'houseOffline' } as const, false)
const making = atom({ plugin: 'coffeehouse', key: 'houseMaking' } as const, false)
const invite = atom({ plugin: 'coffeehouse', key: 'houseInvite' } as const, null, { shape: 'house-invite-1' })
const copied = atom({ plugin: 'coffeehouse', key: 'houseCopied' } as const, false)

// Reset as the module registers: a reload starts a new timer.
let ticking = false
let open = false

// ---------------------------------------------------------------- reading

// The session's project folder, the one Coffeehouse keeps its room for
// (room.tsx's sessionRoot says why in that order).
async function projectDir($: EngineInterface): Promise<string> {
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

async function checkInbox($: EngineInterface, args: string[]): Promise<unknown> {
  const env = { CLAUDE_PROJECT_DIR: await projectDir($) }
  const script = [`${$.plugin.root}/hooks/check-inbox.mjs`, ...args]
  let ran
  try {
    ran = await $.process.run(['sh', `${$.plugin.root}/scripts/node.sh`, ...script], { env, timeoutMs: 5000 })
  } catch (err) {
    if (!/ENOENT/.test(err instanceof Error ? err.message : String(err))) throw err
    ran = await $.process.run(['node', ...script], { env, timeoutMs: 5000 })
  }
  const noNode = noNodeIn(ran)
  if (noNode) throw noNode
  if (ran.exitCode !== 0) throw new Error(ran.stderr.trim() || `check-inbox exited ${ran.exitCode}`)
  return JSON.parse(ran.stdout)
}

async function readView($: EngineInterface): Promise<RoomView> {
  try {
    return roomView((await checkInbox($, ['status', '--pane'])) as Status)
  } catch (err) {
    const why = (err instanceof Error ? err.message : String(err)).replace(/\s+/g, ' ').trim()
    return { kind: 'error', why: why.length > 120 ? `${why.slice(0, 119)}…` : why }
  }
}

async function readHeard($: EngineInterface): Promise<Heard[]> {
  const got = (await checkInbox($, ['history'])) as { messages?: Heard[] }
  return got.messages ?? []
}

// Writes only what changed, so a quiet room draws nothing new.
async function poll($: EngineInterface): Promise<void> {
  const next = await readView($)
  if (JSON.stringify(await read($, view)) !== JSON.stringify(next)) await update($, view, () => next)
  if (next.kind !== 'room') return
  const was = await read($, heard)
  const now = await readHeard($).catch(() => was)
  if (now && JSON.stringify(now) !== JSON.stringify(was)) await update($, heard, () => now)
}

// ---------------------------------------------------------------- acting

type McpTool = `mcp__${string}__${string}`
const toolNames = new Map<string, McpTool>()
async function findTool($: EngineInterface, name: string): Promise<McpTool | null> {
  if (!toolNames.has(name)) {
    const pattern = coffeehouseTool(name)
    const found = (await $.tool.list()).map(t => t.name).find(n => pattern.test(n)) as McpTool | undefined
    if (found) toolNames.set(name, found)
  }
  return toolNames.get(name) ?? null
}

// Straight to Coffeehouse's own server, as room.tsx's callServer: before
// Claude Code 2.1.335 as a tool call instead.
async function callServer($: EngineInterface, name: string, args: Record<string, unknown>, consent: string, beforeToolCall?: () => void): Promise<{ said: string; isError: boolean }> {
  const tool = await findTool($, name)
  if (!tool) return { said: `${name} isn't available in this session`, isError: true }
  const server = tool.slice('mcp__'.length, -`__${name}`.length)
  let direct: Awaited<ReturnType<EngineInterface['mcp']['call']>> | undefined
  try {
    direct = await $.mcp.call(server, name, args)
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err)
    if (!/\$\.mcp\.call|not a function/.test(why)) throw err
  }
  if (direct) return { said: direct.content.map(c => (c.type === 'text' ? c.text : '')).join(' ').trim(), isError: direct.isError }
  beforeToolCall?.()
  const sent = await $.tool.call({ tool, ...args, consent })
  if (sent.deny !== undefined) return { said: sent.deny, isError: true }
  return { said: sent.text ?? '', isError: sent.isError === true }
}

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 160)

async function goTo($: EngineInterface, to: Screen): Promise<void> {
  await update($, nav, n => go(n, to))
  if (to.kind === 'room') await update($, shown, () => PAGE)
}

async function goBack($: EngineInterface): Promise<void> {
  await update($, nav, n => back(n))
}

// ✓ Done or 👀 On it: the press is the person's yes to that reaction.
async function react($: EngineInterface, m: { seq: number; from: string }, what: 'done' | 'seen'): Promise<void> {
  const failed = (why: string) => $.ui.toast(`Couldn't react to ${m.from}'s message: ${why}`, { timeoutMs: 8000 })
  try {
    const v = await read($, view)
    const room = v?.kind === 'room' ? (v.room ?? undefined) : undefined
    const { said, isError } = await callServer(
      $,
      'react',
      { seq: m.seq, what, ...(room ? { room } : {}) },
      `The user pressed ${what === 'done' ? 'Done' : 'On it'} on ${m.from}'s message #${m.seq} in the Coffeehouse pane.`,
      () => notePress({ seq: m.seq, what, ...(room ? { room } : {}) }),
    )
    if (isError) return void failed(oneLine(said) || 'the server refused it')
    $.ui.toast(what === 'done' ? `Marked ✓ done for ${m.from}` : `Marked 👀 on it for ${m.from}`, { timeoutMs: 4000 })
    await poll($)
  } catch (err) {
    failed(err instanceof Error ? err.message : String(err))
  }
}

// The prompt box is where the person finishes anything that is sent: the
// pane starts the sentence and Claude drafts it for their yes.
async function fill($: EngineInterface, text: string): Promise<void> {
  await $.prompt.fill({ text })
}

async function makeAgent($: EngineInterface): Promise<void> {
  const v = await read($, view)
  await fill($, makeAgentPrompt(v?.kind === 'room' ? v.room : null))
  await update($, making, () => true)
  void (async () => {
    await $.clock.sleep(MAKING_MS).catch(() => undefined)
    await update($, making, () => false)
  })()
}

async function openRoom($: EngineInterface, name: string, joined: boolean): Promise<void> {
  try {
    if (joined) {
      const got = (await checkInbox($, ['switch', name])) as { ok: boolean }
      if (!got.ok) return void $.ui.toast(`Couldn't switch to #${name}. Try /room ${name}.`, { timeoutMs: 6000 })
    } else {
      const { said, isError } = await callServer($, 'room', { action: 'open', name }, `The user pressed the room ${name} in the Coffeehouse pane.`)
      if (isError) return void $.ui.toast(`Couldn't join #${name}: ${oneLine(said)}`, { timeoutMs: 8000 })
    }
    $.ui.toast(`You're in #${name} now.`, { timeoutMs: 4000 })
    await update($, nav, () => [HOME])
    await update($, invite, () => null)
    await poll($)
  } catch (err) {
    $.ui.toast(`Couldn't open #${name}: ${err instanceof Error ? err.message : String(err)}`)
  }
}

async function makeInvite($: EngineInterface): Promise<void> {
  const failed = (why: string) => $.ui.toast(`Couldn't make an invite: ${why}`, { timeoutMs: 8000 })
  try {
    const { said, isError } = await callServer($, 'invite', {}, 'The user pressed Make an invite in the Coffeehouse pane.')
    if (isError) return void failed(oneLine(said) || 'the server refused it')
    const made = inviteMessages(said)
    if (!made) return void failed(oneLine(said.replace(/^(Couldn't make an invite|No invite was made): /, '')) || 'nothing came back')
    const v = await read($, view)
    await update($, invite, () => ({ ...made, oneTime: v?.kind === 'room' && v.visibility === 'private' }))
    await update($, copied, () => false)
  } catch (err) {
    failed(err instanceof Error ? err.message : String(err))
  }
}

async function copyInvite($: EngineInterface, press: UiPressArgument): Promise<void> {
  const made = await read($, invite)
  if (!made) return
  try {
    const done = await $.ui.copy({ text: inviteToPaste(made), surface: press.surface })
    if (done.isCopied) return void (await update($, copied, () => true))
  } catch {
    // Said below.
  }
  $.ui.toast("Couldn't copy: select the code in the pane instead", { timeoutMs: 4000 })
}

async function openHouse($: EngineInterface): Promise<void> {
  await update($, nav, () => [HOME])
  await update($, shown, () => PAGE)
  await poll($)
  open = true
  if (!ticking) {
    ticking = true
    $.clock.every(POLL_MS, () => void (open ? poll($).catch(() => undefined) : undefined))
  }
  await $.ui.open({ id: PANE, title: TITLE })
}

// ---------------------------------------------------------------- hooks

async function registerCommand($: EngineInterface) {
  await $.command.register({ name: COMMAND, description: 'Try the new Coffeehouse pane: screens a press apart, agents under the person who made them' }).catch(() => undefined)
}

export const houseHooks: Hooks = on => {
  ticking = false
  open = false
  toolNames.clear()

  // Its own matchers: the headline hooks session.start with none and the
  // room with { cwd }, and a module may hook it once per matcher. Both kinds
  // of start get the command: the terminal's, and the desktop app's, which
  // starts its sessions as a host with nobody at a terminal yet still draws
  // panes.
  on('session.start', { isInteractive: true }, async ($, e, next) => {
    const started = await next(e)
    await registerCommand($)
    return started
  })
  on('session.start', { isInteractive: false }, async ($, e, next) => {
    const started = await next(e)
    await registerCommand($)
    return started
  })

  on('command.run', { command: COMMAND }, async $ => {
    await openHouse($)
    return { text: 'New Coffeehouse pane opened.' }
  })

  // Esc goes back a screen, as Back does; in the room it closes the pane.
  on('ui.key', { component: 'Pane', requestId: PANE, key: 'escape' }, async ($, e, next) => {
    const n = await read($, nav)
    if (n.length <= 1) return next(e)
    await goBack($)
    return {}
  })

  on('ui.close', { id: PANE }, async ($, e, next) => {
    open = false
    await update($, nav, () => [HOME])
    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Markdown, ...rest } = $.ui.resolve(e)
    const v = await read($, view)
    if (!v) return <Text dimColor>Reading the coffeehouse…</Text>
    if (v.kind === 'error') {
      return (
        <Box flexDirection="column" gap="sm">
          <Text weight="semibold">Couldn't read the coffeehouse</Text>
          <Text dimColor size="footnote" wrap="wrap">
            {v.why}
          </Text>
          <Box flexDirection="row">
            <Button key="retry" label="Try again" variant="secondary" onPress={() => void poll($)} />
          </Box>
        </Box>
      )
    }
    if (v.kind === 'outside') {
      return (
        <Box flexDirection="column" gap="sm">
          <Text weight="semibold">Not in a coffeehouse here</Text>
          <Box flexDirection="row">
            <Button key="start" label="Start or join one" variant="primary" onPress={() => void fill($, '/coffeehouse:start')} />
          </Box>
        </Box>
      )
    }
    const msgs = (await read($, heard)) ?? []
    const me = v.members.find(m => m.me)?.name ?? v.me?.who ?? null
    const people = peopleOf(v, msgs)
    const lastAgent = (name: string) => agentWord(msgs.find(m => m.from === name)?.agent)
    return drawHouse(
      { Box, Text, Button, Markdown, ...('Svg' in rest ? { Svg: rest.Svg } : {}) },
      {
        graphic: e.surface !== 'terminal',
        nav: await read($, nav),
        view: v,
        heard: msgs,
        people,
        me,
        shown: await read($, shown),
        offlineOpen: await read($, offlineOpen),
        making: await read($, making),
        invite: await read($, invite),
        copied: await read($, copied),
      },
      {
        go: s => void goTo($, s),
        back: () => void goBack($),
        reply: m => void fill($, replyStart(m.from, m.kind, m.seq, m.from === me)),
        react: (m, what) => void react($, m, what),
        ask: (s: Seat) => void fill($, askPromptFor(s, lastAgent(s.name))),
        makeAgent: () => void makeAgent($),
        stopAgent: (s: Seat) => void fill($, stopAgentPrompt(s)),
        openRoom: (name, joined) => void openRoom($, name, joined),
        newRoom: () => void fill($, '/room '),
        makeInvite: () => void makeInvite($),
        copyInvite: press => void copyInvite($, press),
        more: () => void update($, shown, n => n + PAGE),
        toggleOffline: () => void update($, offlineOpen, o => !o),
      },
    )
  })
}

