import { expect, test } from 'claude-code/testing'
declare function setTimeout(callback: (value?: unknown) => void, ms: number): unknown

import { HOME, HOW_TO_HELLO, HOW_TO_PROMISES, HOW_TO_USE, back, go, ownerOf, peopleOf, threadOf, timelineOf, titleOf, makeAgentPrompt, whoTo, sentBy, repliedToOf } from '../hooks/house-scene'
import type { Screen } from '../hooks/house-scene'
import { arrivalOf, joinedOf } from '../hooks/house-model'
import { cafeSeatsAlt, cafeSvg } from '../hooks/cafe-scene'
import { PLAN_COLUMNS, planNames, planRows, planText } from '../hooks/plan-scene'
import { START_SUGGESTION, inviteSuggestion } from '../hooks/house'
import { roomView } from '../hooks/room-scene'
import type { Status } from '../hooks/room-scene'
import type { Heard } from '../types'

// A control the pane draws under a new key after each press (pressedKey in
// room.tsx): found by its first key, whatever press it's on.
type Mounted = { findAll: (q: { type: string }) => Promise<{ key?: unknown }[]>; press: (q: { key: string }) => Promise<unknown> }
// What the app keeps in the header's menu (⋯): the terminal draws these in
// the header itself.
const TUCKED = ['visit-top', 'howto', 'settings']
async function pressKeyed(ui: Mounted, base: string): Promise<void> {
  const at = new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')}(~\\d+)?$`)
  const find = async () => (await ui.findAll({ type: 'Button' })).find(x => at.test(String(x.key)))
  let b = await find()
  // As a person does in the app: open the menu, then press the row.
  if (!b && TUCKED.includes(base)) {
    const more = (await ui.findAll({ type: 'Button' })).find(x => /^more-top(~\d+)?$/.test(String(x.key)))
    if (more) {
      await ui.press({ key: String(more.key) })
      b = await find()
    }
  }
  await ui.press({ key: String(b?.key ?? base) })
}

const PANE = {
  plugin: 'coffeehouse',
  component: 'Pane',
  requestId: 'house-next',
  props: { title: 'Coffeehouse', isFocused: false, bodyColumns: 48, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} },
} as const

// A room like the team's: Rushabh with two agents, an agent whose owner
// left, you with one agent, and someone offline.
const STATUS = {
  inRoom: true,
  name: 'Shrish',
  connected: true,
  room: 'general',
  rooms: [
    { name: 'general', joined: true, here: true },
    { name: 'solo-demo', joined: true },
    { name: 'assign', joined: false, people: 3 },
  ],
  elsewhere: [{ name: 'solo-demo', unread: 2, needsYou: 0 }],
  members: [
    { name: 'Shrish', me: true, state: 'active' },
    { name: 'Rushabh', state: 'idle' },
    { name: 'Prats', state: 'active' },
    { name: 'Anay', state: 'offline' },
    { name: "Rushabh's web agent", state: 'active' },
    { name: "Rushabh's QA agent", state: 'idle' },
    { name: "Shrish's review agent", state: 'active' },
    { name: "Vidushi's notes agent", state: 'idle' },
  ],
  people: [{ name: 'You', me: true, online: true, said: '', ago: '' }],
  needsYou: [{ seq: 194, from: 'Rushabh', kind: 'ask', to: ['Shrish'], body: 'Can you review PR 37 today?', ago: '12m ago', mine: null, reactions: [] }],
  needsYouCount: 1,
  fresh: [],
  freshSeqs: [207],
  freshCount: 1,
  freshUpTo: 207,
} as unknown as Status

const msg = (seq: number, from: string, kind: string, to: string[], body: string, extra: Partial<Heard> = {}): Heard => ({ seq, from, kind, to, ago: `${seq % 60}m ago`, minutes: seq % 60, body, reactions: [], agent: 'Claude', ...extra })
const HISTORY: Heard[] = [
  msg(207, 'Prats', 'tell', [], 'Launch post is up for review'),
  msg(205, "Rushabh's web agent", 'answer', ['Prats'], 'The landing page builds clean', { replyTo: 200 }),
  msg(200, 'Prats', 'ask', ["Rushabh's web agent"], 'Does the landing page build?'),
  msg(194, 'Rushabh', 'ask', ['Shrish'], 'Can you review PR 37 today?'),
  msg(190, 'Shrish', 'tell', [], 'Pane screens are in', { reactions: [{ who: 'Prats', what: 'done' }] }),
]

test('a thread is flat, as in Slack: a reply to a reply is the first message\'s, and opening any message opens the whole thread', () => {
  const deep = [...HISTORY, msg(209, 'Prats', 'tell', ["Rushabh's web agent"], 'Thanks, shipping it', { replyTo: 205 }), msg(211, 'Shrish', 'tell', [], 'Nice', { replyTo: 209 })]
  for (const seq of [200, 205, 209, 211]) {
    const t = threadOf(seq, deep)
    expect(t.message?.seq).toBe(200)
    expect(t.parent).toBe(null)
    expect(t.replies.map(r => r.seq)).toEqual([205, 209, 211])
  }
  expect(timelineOf(deep).map(m => m.seq)).toEqual([207, 200, 194, 190])
  // A reply to a message no longer kept starts its own thread.
  expect(threadOf(5, [msg(5, 'Prats', 'tell', [], 'x', { replyTo: 1 })]).message?.seq).toBe(5)
})

test('an agent is the member whose name says whose it is', () => {
  const names = ['Shrish', 'Rushabh', "Rushabh's web agent", "Bob's"]
  expect(ownerOf("Rushabh's web agent", names)).toEqual({ owner: 'Rushabh', role: 'Web agent' })
  expect(ownerOf('Rushabh’s QA agent', names)).toEqual({ owner: 'Rushabh', role: 'QA agent' })
  // An owner who isn't in the room still owns an agent named as one.
  expect(ownerOf("Vidushi's notes agent", names)).toEqual({ owner: 'Vidushi', role: 'Notes agent' })
  // A person whose name merely has an apostrophe stays a person.
  expect(ownerOf("O'Neil's laptop", names)).toBe(null)
  expect(ownerOf('Rushabh', names)).toBe(null)
})

test("Who's here puts each agent under its owner, the offline apart, and you last", () => {
  const view = roomView(STATUS)
  if (view.kind !== 'room') throw new Error('not a room')
  const people = peopleOf(view, HISTORY)
  expect(people.others.map(s => s.name)).toEqual(['Prats', 'Rushabh', 'Vidushi'])
  const rushabh = people.others.find(s => s.name === 'Rushabh')!
  expect(rushabh.agents.map(a => a.role)).toEqual(['Web agent', 'QA agent'])
  expect(rushabh.agents[0]!.said).toBe('The landing page builds clean')
  // Vidushi isn't in the room: she is kept as a heading for her agent.
  expect(people.others.find(s => s.name === 'Vidushi')).toMatchObject({ ghost: true, state: 'offline' })
  expect(people.offline.map(s => s.name)).toEqual(['Anay'])
  expect(people.me?.name).toBe('Shrish')
  expect(people.me?.agents.map(a => a.name)).toEqual(["Shrish's review agent"])
})

test('Back goes down the screens it came through, never round a loop', () => {
  const person: Screen = { kind: 'person', name: 'Rushabh' }
  const message: Screen = { kind: 'message', seq: 200 }
  let nav: Screen[] = [HOME]
  nav = go(nav, { kind: 'people' })
  nav = go(nav, person)
  nav = go(nav, message)
  expect(nav).toHaveLength(4)
  // Opening a screen already on the way back goes back to it.
  expect(go(nav, person)).toEqual([HOME, { kind: 'people' }, person])
  expect(go(nav, HOME)).toEqual([HOME])
  expect(back(back(back(nav)))).toEqual([HOME])
  expect(back([HOME])).toEqual([HOME])
  // Deep chains are kept bounded, with the room still at the bottom.
  let deep: Screen[] = [HOME]
  for (let i = 1; i < 20; i++) deep = go(deep, { kind: 'message', seq: i })
  expect(deep[0]).toEqual(HOME)
  expect(deep.length).toBeLessThan(10)
})

test('a message shows its replies, and the timeline lists only what starts something', () => {
  const t = threadOf(200, HISTORY)
  expect(t.message?.body).toBe('Does the landing page build?')
  expect(t.replies.map(r => r.seq)).toEqual([205])
  expect(threadOf(205, HISTORY).message?.seq).toBe(200)
  expect(timelineOf(HISTORY).map(m => m.seq)).toEqual([207, 200, 194, 190])
  expect(whoTo(HISTORY[4]!, 'Shrish')).toEqual({ from: 'You', to: 'room' })
  expect(whoTo(msg(1, 'Prats', 'ask', ["Shrish's review agent"], 'x'), 'Shrish')).toEqual({ from: 'Prats', to: 'Your review agent' })
  expect(sentBy(HISTORY[0]!, 'Shrish')).toBe('Prats’s Claude')
  expect(sentBy(HISTORY[1]!, 'Shrish')).toBe(null)
  expect(makeAgentPrompt('general')).toBe('Make me a coffeehouse agent in #general that ')
})

// This folder's coffeehouse ("work"), with three others: one with a
// question for you, one quiet, and one this computer no longer has.
const WITH_HOUSES = {
  ...STATUS,
  roomName: 'work',
  houses: [
    { house: 'old', forMe: 0, ask: null },
    { house: 'pricing', forMe: 2, ask: { from: 'Rushabh', room: 'main', quote: 'Is the export job still on the old queue?' } },
    { house: 'site', forMe: 0, ask: null },
  ],
} as unknown as Status
// "pricing" as check-inbox reads it with --house=pricing: its own rooms,
// people and For you, and this folder's coffeehouse among the others.
const PRICING = {
  inRoom: true,
  name: 'Shrish',
  connected: true,
  roomName: 'pricing',
  lookingAt: 'pricing',
  room: 'main',
  rooms: [
    { name: 'main', joined: true, here: true },
    { name: 'billing', joined: true },
    { name: 'exports', joined: false, people: 2 },
  ],
  elsewhere: [],
  members: [
    { name: 'Shrish', me: true, state: 'active' },
    { name: 'Rushabh', state: 'active' },
    { name: 'Karthik', state: 'idle' },
  ],
  people: [],
  needsYou: [{ seq: 12, from: 'Rushabh', kind: 'ask', to: ['Shrish'], body: 'Is the export job still on the old queue?', ago: '2m ago', mine: null, reactions: [] }],
  needsYouCount: 1,
  fresh: [],
  freshSeqs: [],
  houses: [
    { house: 'work', forMe: 1, ask: null, home: true },
    { house: 'site', forMe: 0, ask: null },
  ],
} as unknown as Status
// "pricing" once the switcher moved this session there: the status of the
// session's own coffeehouse now, naming the folder's own to go back to.
const MOVED_TO_PRICING = { ...PRICING, lookingAt: undefined, moved: true, ownHouse: 'work' } as unknown as Status
// A folder of repos in no coffeehouse of its own: one of its repos has one,
// and one is elsewhere. Once moved, nothing in the list is this folder's.
const OUTSIDE = {
  inRoom: false,
  dir: '/work',
  houses: [
    { house: 'pricing', forMe: 2, ask: null, here: true },
    { house: 'site', forMe: 0, ask: null },
  ],
} as unknown as Status
const MOVED_FROM_OUTSIDE = { ...PRICING, lookingAt: undefined, moved: true, houses: [{ house: 'site', forMe: 0, ask: null }] } as unknown as Status
const PRICING_HISTORY: Heard[] = [msg(12, 'Rushabh', 'ask', ['Shrish'], 'Is the export job still on the old queue?'), msg(11, 'Karthik', 'tell', [], 'Moved the nightly sync to 02:00')]

type Kit = Parameters<Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>>
type Call = { tool: string; args: Record<string, unknown> }
// `opts.surfaces`: every surface the session draws on, when more than the one
// it starts on (a phone attached by Remote Control). `opts.server`: what the
// server answers a call, when not "Sent.".
// `opts.viaToolCall`: a Claude Code that refuses a plugin's own MCP calls
// (before 2.1.335), so each press goes as a tool call, with its consent.
// `opts.steps`: what check-inbox answers other steps (rooms, publish, unlist), when it should.
// `opts.measure`: what the terminal's first drawing after the start says of
// its window (the line above the prompt), which is when a terminal learns
// whether a pane docks beside the chat. `opts.heldBack`: the engine places
// no pane opened unasked (a terminal it finds too narrow for one).
type HouseOpts = { surfaces?: ('terminal' | 'desktop' | 'vscode' | 'mobile')[]; server?: (c: Call) => { text: string; isError?: boolean }; viaToolCall?: boolean; steps?: (argv: readonly string[]) => object | undefined; measure?: { columns: number; rows: number; isFullscreen: boolean }; heldBack?: boolean }
async function house($: Kit[0], on: Kit[1], surface: 'desktop' | 'terminal' = 'desktop', isInteractive = true, status: Status = STATUS, kept: Record<string, unknown> = {}, history: Heard[] = HISTORY, pricing: Record<string, unknown> = {}, opts: HouseOpts = {}) {
  const ran = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
  const filled: string[] = []
  const switched: string[] = []
  const calls: Call[] = []
  const toasts: string[] = []
  const looks: string[] = []
  // Every read, by what it asked check-inbox for.
  const reads: string[][] = []
  // The guide's moments, as the pane handed them to check-inbox's guide step.
  const guides: string[][] = []
  // Where the switcher moved this session (check-inbox focus): '' is back.
  const focuses: string[] = []
  let movedTo: string | null = null
  on('process.run', (_, e) => {
    const stepped = opts.steps?.(e.argv)
    if (stepped) return ran(JSON.stringify(stepped))
    if (e.argv.includes('guide')) {
      guides.push(e.argv.slice(e.argv.indexOf('guide') + 1))
      return ran(JSON.stringify({ ok: true }))
    }
    if (e.argv.includes('focus')) {
      const to = e.argv.find(a => a.startsWith('--house='))?.slice('--house='.length) ?? ''
      focuses.push(to)
      if (to && to !== 'pricing' && to !== 'work') return ran(JSON.stringify({ why: `you aren't in a coffeehouse called "${to}" on this computer` }))
      movedTo = to === 'pricing' ? 'pricing' : null
      return ran(JSON.stringify({ focused: movedTo }))
    }
    const there = e.argv.find(a => a.startsWith('--house='))?.slice('--house='.length)
    if (there) {
      reads.push(e.argv.filter(a => a.startsWith('--') && a !== '--pane'))
      if (there !== 'pricing') return ran(JSON.stringify({ why: `you aren't in a coffeehouse called "${there}" on this computer` }))
      const inRoom = e.argv.find(a => a.startsWith('--room='))?.slice('--room='.length) ?? 'main'
      if (e.argv.includes('history')) return ran(JSON.stringify({ messages: PRICING_HISTORY }))
      return ran(JSON.stringify({ ...PRICING, ...pricing, room: inRoom, rooms: (PRICING as unknown as { rooms: { name: string }[] }).rooms.map(r => ({ ...r, here: r.name === inRoom })) }))
    }
    if (e.argv.includes('history')) return ran(JSON.stringify({ messages: movedTo ? PRICING_HISTORY : history }))
    if (e.argv.includes('look')) {
      looks.push(String(e.argv[e.argv.length - 1]))
      return ran(JSON.stringify({ ok: true }))
    }
    if (e.argv.includes('switch')) {
      switched.push(String(e.argv[e.argv.length - 1]))
      return ran(JSON.stringify({ ok: true }))
    }
    return ran(JSON.stringify(movedTo ? ((status as { inRoom?: unknown }).inRoom === false ? MOVED_FROM_OUTSIDE : { ...MOVED_TO_PRICING, ...pricing }) : status))
  })
  on('prompt.fill', (_, e) => {
    filled.push(e.text)
    return { isFilled: true }
  })
  ;(on as any)('tool.list', () => ({ value: ['send', 'room', 'react', 'invite', 'close_share', 'hand_over', 'hand_over_answer', 'start', 'join'].map(n => ({ name: `mcp__plugin_coffeehouse_coffeehouse__${n}` })) }))
  // What went as a tool call, with the consent it carried.
  const toolCalls: Record<string, unknown>[] = []
  on('tool.call', (_, e) => {
    toolCalls.push(e as unknown as Record<string, unknown>)
    return { result: 'ok', text: 'Sent.' }
  })
  on('mcp.call', (_, e) => {
    if (opts.viaToolCall) return { deny: 'plugins may not call MCP servers here' }
    calls.push(e as unknown as Call)
    const said = opts.server?.(e as unknown as Call) ?? { text: 'Sent.' }
    return { value: { content: [{ type: 'text', text: said.text }], isError: said.isError === true } }
  })
  on('session.cwd', () => ({ value: '/work' }))
  on('session.root', () => ({ value: '/work' }))
  on('session.surfaces', () => ({ value: opts.surfaces ?? [surface] }))
  const registered: string[] = []
  on('command.register', (_, e) => {
    registered.push(e.name)
    return { value: { command: e.name } }
  })
  const opened: string[] = []
  const opens: { id: string; focus?: true; rows?: number }[] = []
  // The panes up now, and every one closed by the plugin.
  const up: string[] = []
  const closed: string[] = []
  on('ui.open', (_, e) => {
    const id = (e as unknown as { id: string }).id
    opened.push(id)
    opens.push(e as unknown as { id: string; focus?: true; rows?: number })
    if (!up.includes(id)) up.push(id)
    if (opts.heldBack && !(e as unknown as { focus?: true }).focus) return { value: { isPlaced: false, reason: 'under 144 columns' } }
    return { value: { isPlaced: true } }
  })
  on('ui.close', (_, e) => {
    const id = (e as unknown as { id: string }).id
    closed.push(id)
    if (up.includes(id)) up.splice(up.indexOf(id), 1)
    return { value: undefined }
  })
  on('ui.panes', () => ({ value: up.map(id => ({ id, title: 'Coffeehouse', isShown: true, isFocused: false, isPlaced: true })) }))
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  // What the pane wrote in the transcript.
  const logs: string[] = []
  on('ui.log', (_, e) => {
    logs.push((e as unknown as { text: string }).text)
    return { value: undefined }
  })
  on('store.get', (_, e) => ({ value: kept[(e as unknown as { key: string }).key] }))
  on('store.set', (_, e) => {
    const { key, value } = e as unknown as { key: string; value: unknown }
    kept[key] = value
    return { value: undefined }
  })
  on('store.delete', (_, e) => {
    delete kept[(e as unknown as { key: string }).key]
    return { value: undefined }
  })
  // Every timer started, by its period.
  const timers: number[] = []
  on('clock.every', (_, e) => {
    timers.push(Number((e as unknown as { ms?: number; periodMs?: number; intervalMs?: number }).ms ?? 0))
    return { value: undefined }
  })
  on('clock.sleep', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/work', surface: isInteractive ? surface : null, isInteractive })
  if (opts.measure) {
    const band = await $.ui.mount({ plugin: 'coffeehouse', surface: 'terminal', component: 'AbovePrompt', props: { isShortcutsShown: false, hasSurvey: false, hasAsk: false, queueCount: 0, bodyColumns: opts.measure.columns }, viewport: opts.measure } as unknown as Parameters<typeof $.ui.mount>[0])
    await band.unmount()
    // What waited for the measure runs by itself: given a moment.
    for (let i = 0; i < 20 && opened.length === 0; i++) await new Promise(r => setTimeout(r, 5))
  }
  const auto = [...opened]
  const timersAtStart = timers.length
  await $.command.run({ command: 'house', args: '' } as unknown as Parameters<typeof $.command.run>[0])
  return { filled, switched, registered, calls, toolCalls, toasts, logs, kept, looks, opened, opens, auto, reads, guides, up, closed, timers, timersAtStart, focuses }
}

const texts = async (ui: { findAll: (q: { type: string }) => Promise<{ text?: unknown }[]> }) => (await ui.findAll({ type: 'Text' })).map(t => String(t.text ?? ''))
const LAUNCH = 'Launch post is up for review'

test('/house opens this pane, the only command that does, and the app opens it by itself in a room', async ($, on) => {
  // The desktop app starts its sessions with nobody at a terminal.
  const { registered, opened, auto } = await house($, on, 'desktop', false)
  expect(registered).toContain('house')
  // The earlier pane's /house-classic is gone: /house is the one way in.
  expect(registered).not.toContain('house-classic')
  expect(auto).toEqual(['house-next'])
  expect(opened).toEqual(['house-next', 'house-next'])
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await texts(ui)).toContain('#general')
})

test('the terminal, and anyone who closed the pane, open it with /house', async ($, on) => {
  const term = await house($, on, 'terminal')
  expect(term.auto).toEqual([])
  expect(term.opened).toEqual(['house-next'])
})

// One Coffeehouse pane at a time: the earlier pane is gone, and one left up
// from before an update closes when /house opens, so there are never two
// tabs called Coffeehouse.
for (const surface of ['desktop', 'terminal'] as const) {
  test(`/house opens this pane, the only one, with the keyboard in a terminal (${surface})`, async ($, on) => {
    const { opens, up, opened } = await house($, on, surface)
    opened.length = 0
    await $.command.run({ command: 'house', args: '' } as unknown as Parameters<typeof $.command.run>[0])
    expect(opened).toEqual(['house-next'])
    expect(up).toEqual(['house-next'])
    expect(opens.at(-1)?.focus).toBe(surface === 'terminal' ? true : undefined)
  })

  test(`an earlier pane still up (from before an update) is closed when /house opens (${surface})`, async ($, on) => {
    const { up, closed } = await house($, on, surface)
    up.unshift('room')
    await $.command.run({ command: 'house', args: '' } as unknown as Parameters<typeof $.command.run>[0])
    expect(closed).toContain('room')
    expect(up).toEqual(['house-next'])
  })
}

// Only the line above the prompt reads the room on a timer until a pane
// opens: a session in a room with no pane runs nothing more for it.
test('in a room with no pane open, only the line above the prompt reads the room on a timer', async ($, on) => {
  const { timersAtStart } = await house($, on, 'terminal')
  expect(timersAtStart).toBe(1)
})

test('a pane the person closed stays shut at the next start', async ($, on) => {
  const shut = await house($, on, 'desktop', true, STATUS, { roomClosed: true })
  expect(shut.auto).toEqual([])
  // /house opens it again, and it is no longer kept shut.
  expect(shut.opened).toEqual(['house-next'])
  expect(shut.kept.roomClosed).toBe(undefined)
})

test('the room is a timeline: rooms as pills, oldest message first, what needs you on it once', async ($, on) => {
  await house($, on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const t = await texts(ui)
  // The rooms you're in as pills, with what's new in the others.
  expect(t).toContain('#general')
  expect(t).toContain('#solo-demo')
  expect(t).not.toContain('#assign')
  expect(t).toContain('For you')
  // Oldest at the top, newest at the foot, a line where the new ones start.
  const at = (s: string) => t.indexOf(s)
  expect(at('Pane screens are in')).toBeLessThan(at('Can you review PR 37 today?'))
  expect(at('Does the landing page build?')).toBeLessThan(at('New'))
  expect(at('New')).toBeLessThan(at(LAUNCH))
  expect(t.filter(x => x === 'Can you review PR 37 today?')).toHaveLength(1)
  // A reply sits under its message as a count, not on the line.
  expect(t).toContain('1 reply')
  expect(t).not.toContain('The landing page builds clean')
  // What needs you carries what you can do about it, all on the hover bar:
  // reply, have Claude draft it, say you're on it, or done.
  expect(await ui.find({ type: 'Button', key: 'tl-194-re' })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'tl-194-draft' })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'tl-194-seen' })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'tl-194-done' })).toBeTruthy()
  expect(await ui.find({ type: 'Input', key: 'say' })).toBeTruthy()
  // For you shows only what needs you, and back.
  await pressKeyed(ui, 'for-you')
  expect(await texts(ui)).not.toContain(LAUNCH)
  await pressKeyed(ui, 'for-you')
  expect(await texts(ui)).toContain(LAUNCH)
  await ui.unmount()
})

// Whose move, as check-inbox gives it: a review and an ask for me, an ask
// of mine waiting, and a pull request GitHub merged.
const PR37 = { url: 'https://github.com/acme/app/pull/37', number: 37, repo: 'app', title: 'Rewrite the README', state: 'open' }
const MOVES = {
  yours: [
    { key: 'github.com/acme/app#37|Rushabh', seq: 194, who: 'Rushabh', from: 'Rushabh', kind: 'review', line: 'Review PR 37 · Rewrite the README', ago: '12m', pr: PR37, body: 'Can you review PR 37 today?' },
    { key: 'seq:150|Prats', seq: 150, who: 'Prats', from: 'Prats', kind: 'answer', line: 'Which relay do we deploy first?', ago: '2h', body: 'Which relay do we deploy first?' },
  ],
  waiting: [{ key: 'seq:120|Anay', seq: 120, who: 'Anay', kind: 'waiting', line: 'Can you try the invite link?', ago: '1d', body: 'Can you try the invite link?' }],
  closed: [{ key: 'github.com/acme/app#36|Rushabh', seq: 100, who: 'Rushabh', kind: 'closed', line: 'PR 36 · Get the repo ready', why: 'merged on GitHub', ago: '2d', pr: { ...PR37, number: 36, state: 'merged' }, others: [] }],
  github: 'on',
}

// A message to the whole room is listed in For you as said to everyone, not
// to you, and replying to a question among them answers it.
for (const surface of ['desktop', 'terminal'] as const) {
  test(`For you lists a message to the whole room as said to everyone (${surface})`, async ($, on) => {
    const moves = {
      ...MOVES,
      yours: [
        { key: 'room:201|Linda', seq: 201, who: 'Linda', from: 'Linda', kind: 'note', toRoom: true, line: "hey guys, what's happening", ago: '1m', body: "hey guys, what's happening" },
        MOVES.yours[1]!,
      ],
      waiting: [],
    }
    await house($, on, surface, true, { ...STATUS, moves } as unknown as Status)
    const ui = await $.ui.mount({ ...PANE, surface })
    const said = await texts(ui)
    expect(said.join('\n')).toContain("hey guys, what's happening")
    // Linda's is to everyone; Prats's question is to you.
    expect(said.filter(t => t === 'Everyone').length).toBe(1)
    const to = said.indexOf('Everyone')
    expect(said.lastIndexOf('Linda', to)).toBeGreaterThan(-1)
    expect(said.findIndex(t => t.includes("hey guys, what's happening"))).toBeGreaterThan(to)
    await ui.unmount()
  })

  test(`Done on a message to the whole room clears it for you alone: nothing is sent (${surface})`, async ($, on) => {
    const moves = {
      ...MOVES,
      yours: [{ key: 'room:201|Linda', seq: 201, who: 'Linda', from: 'Linda', kind: 'note', toRoom: true, asks: true, line: 'Where should signups go?', ago: '1m', body: 'Where should signups go?' }],
      waiting: [],
    }
    const cleared: string[][] = []
    const { calls } = await house($, on, surface, true, { ...STATUS, moves } as unknown as Status, {}, HISTORY, {}, {
      steps: argv => {
        if (!argv.includes('cleared')) return undefined
        cleared.push(argv.slice(argv.indexOf('cleared') + 1))
        return { ok: true }
      },
    })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'mv-room_201_Linda-t-done')
    // Noted on this machine, by its room and number. No ✓ goes to Linda,
    // which would also close her question for everyone else.
    expect(cleared).toEqual([['main', '201']])
    expect(calls.filter(c => c.tool === 'react')).toHaveLength(0)
    await ui.unmount()
  })
}

for (const surface of ['desktop', 'terminal'] as const) {
  test(`what went out without asking is listed at home under Sent for you, a line each, with how many there are (${surface})`, async ($, on) => {
    await house($, on, surface, true, { ...STATUS, moves: MOVES, sentForYouCount: 8, sentForYou: [{ seq: 9, to: ['Anay'], body: 'Please review PR 193.\n\nWorth a look:\n1. the relay', ago: '2m' }] } as unknown as Status)
    const t = await texts(await $.ui.mount({ ...PANE, surface }))
    expect(t).toContain('Sent for you')
    expect(t).toContain('1 of 8')
    expect(t).toContain('You → Anay in #general: Please review PR 193. Worth a look: 1. the relay')
  })
  test(`with nothing sent, there is no Sent for you (${surface})`, async ($, on) => {
    await house($, on, surface, true, { ...STATUS, moves: MOVES } as unknown as Status)
    expect(await texts(await $.ui.mount({ ...PANE, surface }))).not.toContain('Sent for you')
  })
  test(`Clear takes one message off Sent for you and Clear all the rest, and nothing is sent (${surface})`, async ($, on) => {
    const status = { ...STATUS, moves: MOVES, sentForYou: [{ seq: 9, to: ['Anay'], body: 'Newest.', ago: '2m' }, { seq: 7, to: ['Prats'], body: 'Older.', ago: '1h' }] }
    const ran: string[][] = []
    const steps = (argv: readonly string[]) => {
      const at = argv.indexOf('clear-sent')
      if (at < 0) return undefined
      const [seq, older] = [Number(argv[at + 1]), argv[at + 2] === 'older']
      ran.push(argv.slice(at))
      status.sentForYou = status.sentForYou.filter(m => (older ? m.seq > seq : m.seq !== seq))
      return { ok: true }
    }
    const { calls } = await house($, on, surface, true, status as unknown as Status, {}, HISTORY, {}, { steps })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'mv-s-7-clear')
    expect(ran).toEqual([['clear-sent', '7']])
    expect((await texts(ui)).some(x => x.includes('Older.'))).toBe(false)
    expect((await texts(ui)).some(x => x.includes('Newest.'))).toBe(true)
    await pressKeyed(ui, 'mv-sent-clear')
    expect(ran[1]).toEqual(['clear-sent', '9', 'older'])
    expect(await texts(ui)).not.toContain('Sent for you')
    expect(calls).toEqual([])
  })
  test(`Rooms says the same of each room: what's new, its newest message and when, or Join (${surface})`, async ($, on) => {
    const rooms = [
      { name: 'general', joined: true, here: true, last: { from: 'Prats', quote: 'done', ago: '3h ago' } },
      { name: 'launch', joined: true, last: { from: 'Anay', quote: 'ship it', ago: '1d ago' } },
      { name: 'assign', joined: false, people: 3 },
    ]
    await house($, on, surface, true, { ...STATUS, moves: MOVES, rooms, elsewhere: [{ name: 'launch', unread: 2, needsYou: 2 }] } as unknown as Status)
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'tab-rooms')
    const t = await texts(ui)
    for (const said of ['Prats: “done”', '3h', 'Anay: “ship it”', '1d', '2 for you', 'Join ›', '3 people · not joined']) expect(t).toContain(said)
  })
}

test('with Whose move, the coffeehouse is home: what is happening, your moves, what waits, what closed, then the rooms', async ($, on) => {
  const { filled } = await house($, on, 'desktop', true, { ...STATUS, moves: MOVES } as unknown as Status)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const t = await texts(ui)
  expect(t).toContain('For you')
  expect(t).toContain('Review PR 37 · Rewrite the README')
  expect(t).toContain('Which relay do we deploy first?')
  expect(t).toContain('Waiting on')
  expect(t).toContain('Can you try the invite link?')
  expect(t.some(x => x.includes('1 closed on GitHub'))).toBe(true)
  expect(t).toContain("Here's what's up")
  expect(t).toContain('Rooms')
  // Here's what's up is a grid of people; each opens that person, with
  // what they last said and Ask.
  await pressKeyed(ui, 'pc-Prats')
  expect(await texts(ui)).toContain(LAUNCH)
  await pressKeyed(ui, 'back')
  // Rooms is a tab: each room a card with its newest message, and a room's
  // conversation opens from it; Back goes to Rooms, Activity to home.
  await pressKeyed(ui, 'tab-rooms')
  expect(await texts(ui)).not.toContain("Here's what's up")
  expect(await ui.find({ type: 'Button', key: 'room-main' })).toBeTruthy()
  await pressKeyed(ui, 'room-general')
  expect(await texts(ui)).toContain(LAUNCH)
  await pressKeyed(ui, 'to-house')
  expect(await ui.find({ type: 'Button', key: 'room-main' })).toBeTruthy()
  await pressKeyed(ui, 'tab-activity')
  expect(await texts(ui)).toContain("Here's what's up")
  // A review opens with its one action, which starts the sentence in
  // Claude's prompt; the person presses Enter there.
  await pressKeyed(ui, 'mv-github_com_acme_app_37_Rushabh')
  await pressKeyed(ui, 'mv-main')
  expect(filled.at(-1)).toBe('Review https://github.com/acme/app/pull/37 (Rushabh asked in #194)')
  await ui.unmount()
})

test("For you says what's been done about an ask, and your Claude's chat for it opens with a press", async ($, on) => {
  const acted = [
    { kind: 'started', what: 'review', state: 'working', by: 'You', ago: '2m', chat: 'local_abc-123' },
    { kind: 'seen', by: 'You', ago: '' },
  ]
  const moves = { ...MOVES, yours: [{ ...MOVES.yours[0]!, acted }, MOVES.yours[1]!] }
  await house($, on, 'desktop', true, { ...STATUS, moves } as unknown as Status)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const t = await texts(ui)
  expect(t).toContain('Your Claude · Review PR 37')
  expect(t).toContain('Reviewing')
  expect(t.some(x => x.includes('👀 On it'))).toBe(true)
  expect(await ui.find({ type: 'Button', key: 'mv-github_com_acme_app_37_Rushabh-chat' })).toBeTruthy()
  await ui.unmount()
})

test('in a terminal, who is here is one line on top, then For you', async ($, on) => {
  await house($, on, 'terminal', true, { ...STATUS, moves: MOVES } as unknown as Status)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const t = await texts(ui)
  const at = (s: string) => t.findIndex(x => x.includes(s))
  expect(at('For you')).toBeGreaterThan(-1)
  // A pull request's line is its number alone: its title is what would be cut.
  expect(at('Review PR 37')).toBeGreaterThan(-1)
  expect(t.some(x => x.includes('Rewrite the README'))).toBe(false)
  // Who's here is one line of names, above For you.
  expect(at('Here')).toBeGreaterThan(-1)
  expect(at('Here')).toBeLessThan(at('For you'))
  // Activity and Rooms are tabs on top, where no scroll is needed.
  expect(at('Activity')).toBeGreaterThan(-1)
  expect(at('Rooms')).toBeLessThan(at('Here'))
  expect(t).not.toContain("Here's what's up")
  expect(t.some(x => x.includes('Prats'))).toBe(true)
  await ui.unmount()
})

test('every screen opens from the room in one press and goes back to it', async ($, on) => {
  await house($, on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  // A message opens whole under ‹ Back.
  await pressKeyed(ui, 'tl-200')
  expect(await ui.find({ type: 'Markdown', text: /Does the landing page build/ })).toBeTruthy()
  expect(await texts(ui)).toContain('‹ Back')
  expect(await ui.find({ type: 'Markdown', text: /The landing page builds clean/ })).toBeTruthy()
  // The opened message has the room's hover bar, less Reply (the box is the reply).
  expect(await ui.find({ type: 'Button', key: 'msg-bar-done' })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'msg-bar-draft' })).toBeTruthy()
  await pressKeyed(ui, 'back')
  expect(await texts(ui)).toContain(LAUNCH)
  // The faces open Who's here in place, and close it again.
  await pressKeyed(ui, 'to-people')
  expect(await texts(ui)).toContain('New agent')
  await pressKeyed(ui, 'to-people')
  expect(await texts(ui)).toContain(LAUNCH)
  // Add people and New room are sheets with no ✕: Esc closes them, and so
  // does their own button pressed again.
  await pressKeyed(ui, 'invite-top')
  expect(await texts(ui)).toContain('Add people to #general')
  expect(await texts(ui)).toContain(LAUNCH)
  expect(await ui.find({ type: 'Button', key: 'close' })).toBeFalsy()
  await pressKeyed(ui, 'invite-top')
  expect(await texts(ui)).not.toContain('Add people to #general')
  // ▾ lists every room in a small menu over the room; one not joined is
  // looked into before joining.
  await pressKeyed(ui, 'to-rooms')
  let t = await texts(ui)
  expect(t).toContain('3 people · not joined')
  await pressKeyed(ui, 'room-assign')
  expect(await ui.find({ type: 'Button', key: 'peek-join' })).toBeTruthy()
  await pressKeyed(ui, 'peek-back')
  await pressKeyed(ui, 'new-room')
  expect(await ui.find({ type: 'Input', key: 'room-name' })).toBeTruthy()
  await pressKeyed(ui, 'new-room')
  expect(await ui.find({ type: 'Input', key: 'room-name' })).toBeFalsy()
  await pressKeyed(ui, 'to-rooms')
  t = await texts(ui)
  expect(t).toContain(LAUNCH)
  await ui.unmount()
})

test("Who's here nests agents under their owner, and New agent starts the sentence in the chat", async ($, on) => {
  const { filled } = await house($, on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  // ✻ on what needs you hands it to Claude in the chat, to draft.
  await pressKeyed(ui, 'tl-194-draft')
  expect(filled.splice(0)).toEqual(["Draft my reply to Rushabh's question #194"])
  await pressKeyed(ui, 'to-people')
  const t = await texts(ui)
  const at = (s: string) => t.indexOf(s)
  expect(at('Rushabh')).toBeLessThan(at('Web agent'))
  expect(at('Web agent')).toBeLessThan(at('QA agent'))
  expect(at('QA agent')).toBeLessThan(at('Vidushi'))
  expect(at('You')).toBeLessThan(at('Review agent'))
  expect(at('Review agent')).toBeLessThan(at('New agent'))
  await pressKeyed(ui, 'new-agent')
  expect(filled).toEqual(['Make me a coffeehouse agent in #general that '])
  // An agent opens to its own screen, with its owner one press away.
  await pressKeyed(ui, 'p-Rushabh_s_web_agent')
  expect(await texts(ui)).toContain('Rushabh made it ›')
  await pressKeyed(ui, 'owner')
  expect(await texts(ui)).toContain('Rushabh')
  await pressKeyed(ui, 'back')
  await pressKeyed(ui, 'back')
  expect(await texts(ui)).toContain('New agent')
  await ui.unmount()
})

test('a For you item you reply to stays, marked replied, until you leave home', async ($, on) => {
  // Once the reply goes, the item counts as answered and the next read leaves it out.
  const status = { ...STATUS } as Record<string, unknown>
  const { calls } = await house($, on, 'desktop', true, status as unknown as Status)
  Object.defineProperty(status, 'moves', { enumerable: true, get: () => (calls.length ? { ...MOVES, yours: [MOVES.yours[0]!] } : MOVES) })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  // Reply opens a box right under the item.
  await pressKeyed(ui, 'mv-seq_150_Prats-t-re')
  expect(await ui.find({ type: 'Input', key: 'reply-150' })).toBeTruthy()
  await ui.input({ key: 'reply-150', text: 'Staging first' })
  expect(calls.at(-1)).toMatchObject({ tool: 'send', args: { kind: 'answer', reply_to: 150, body: 'Staging first' } })
  const t = await texts(ui)
  expect(t).toContain('Which relay do we deploy first?')
  expect(t.some(x => x.includes('↩ Replied just now'))).toBe(true)
  // The box goes once it's sent, and the item is still there to add to.
  expect(await ui.find({ type: 'Input', key: 'reply-150' })).toBeFalsy()
  await pressKeyed(ui, 'mv-seq_150_Prats-t-re')
  expect(await ui.find({ type: 'Input', key: 'reply-150' })).toBeTruthy()
  // Leaving home lets it go, and closes the box.
  await pressKeyed(ui, 'pc-Prats')
  await pressKeyed(ui, 'back')
  expect(await texts(ui)).not.toContain('Which relay do we deploy first?')
  expect(await ui.find({ type: 'Input', key: 'reply-150' })).toBeFalsy()
  await ui.unmount()
})

test('a reply box left open closes when the pane opens again', async ($, on) => {
  await house($, on, 'desktop', true, { ...STATUS, moves: MOVES } as unknown as Status)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await pressKeyed(ui, 'mv-seq_150_Prats-t-re')
  expect(await ui.find({ type: 'Input', key: 'reply-150' })).toBeTruthy()
  await $.command.run({ command: 'house', args: '' } as unknown as Parameters<typeof $.command.run>[0])
  expect(await ui.find({ type: 'Input', key: 'reply-150' })).toBeFalsy()
  await ui.unmount()
})

for (const surface of ['desktop', 'terminal'] as const) {
  test(`Done on a Waiting on item hides it on this computer, sends nothing, and holds next time (${surface})`, async ($, on) => {
    const store: Record<string, unknown> = {}
    const { calls } = await house($, on, surface, true, { ...STATUS, moves: MOVES } as unknown as Status, store)
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await texts(ui)).toContain('Can you try the invite link?')
    await pressKeyed(ui, 'mv-seq_120_Anay-t-done')
    expect(calls).toHaveLength(0)
    expect(await texts(ui)).not.toContain('Can you try the invite link?')
    expect(store.houseStopped).toEqual(['||seq:120|Anay|120'])
    await ui.unmount()
  })
}

// A review on GitHub of a pull request you asked about opens your own
// message, which can't take a ✓: Done takes it off this computer's list.
for (const surface of ['desktop', 'terminal'] as const) {
  for (const where of ['its row', 'the opened message'] as const) {
    test(`Done on a For you item that is your own message clears it and sends nothing, from ${where} (${surface})`, async ($, on) => {
      const own = { key: 'github.com/acme/app#37|Prats', seq: 190, who: 'prats-gh', from: 'Shrish', kind: 'approved', line: 'Approved your PR 37', ago: '1d', pr: PR37, body: 'Could you merge PR 37?', clear: 'pr37|prats-gh@1' }
      const status = { ...STATUS, moves: { ...MOVES, yours: [...MOVES.yours, own] } }
      const ran: string[][] = []
      const steps = (argv: readonly string[]) => {
        const at = argv.indexOf('clear-move')
        if (at < 0) return undefined
        ran.push(argv.slice(at))
        status.moves = MOVES
        return { ok: true }
      }
      const { calls } = await house($, on, surface, true, status as unknown as Status, {}, HISTORY, {}, { steps })
      const ui = await $.ui.mount({ ...PANE, surface })
      const row = 'mv-github_com_acme_app_37_Prats'
      expect(await texts(ui)).toContain('Approved your PR 37')
      // On it would be a reaction to your own message, which is refused.
      expect(await ui.find({ type: 'Button', key: `${row}-t-seen` })).toBeFalsy()
      if (where === 'its row') await pressKeyed(ui, `${row}-t-done`)
      else {
        await pressKeyed(ui, row)
        await pressKeyed(ui, 'msg-bar-clear')
        await pressKeyed(ui, 'back')
      }
      expect(ran).toEqual([['clear-move', 'pr37|prats-gh@1']])
      expect(calls).toEqual([])
      expect(await texts(ui)).not.toContain('Approved your PR 37')
      await ui.unmount()
    })
  }
}

test('a Waiting on item stopped before stays hidden as the pane opens', async ($, on) => {
  await house($, on, 'desktop', true, { ...STATUS, moves: MOVES } as unknown as Status, { houseStopped: ['||seq:120|Anay|120'] })
  const t = await texts(await $.ui.mount({ ...PANE, surface: 'desktop' }))
  expect(t).not.toContain('Can you try the invite link?')
  expect(t).toContain('Which relay do we deploy first?')
})

test('the message box sends what was typed: to the room, as a reply, and as an ask', async ($, on) => {
  const { calls } = await house($, on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.input({ key: 'say', text: '  Pane timeline is in  ' })
  expect(calls.at(-1)).toMatchObject({ tool: 'send', args: { kind: 'tell', body: 'Pane timeline is in', room: 'general' } })
  // Answer on a question opens a box right under it; what is sent there
  // answers it, and the box goes.
  await pressKeyed(ui, 'tl-194-re')
  expect(await ui.find({ type: 'Input', key: 'reply-194' })).toBeTruthy()
  await ui.input({ key: 'reply-194', text: 'Yes, after lunch' })
  expect(calls.at(-1)).toMatchObject({ tool: 'send', args: { kind: 'answer', reply_to: 194, body: 'Yes, after lunch' } })
  expect(await ui.find({ type: 'Input', key: 'reply-194' })).toBeFalsy()
  // ↩ Reply on any other message does the same. It has no ✕: Esc puts it
  // away, and so does pressing elsewhere, such as opening a message.
  await pressKeyed(ui, 'tl-207-re')
  expect(await ui.find({ type: 'Input', key: 'reply-207' })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'stop-reply' })).toBeFalsy()
  await pressKeyed(ui, 'tl-200')
  await pressKeyed(ui, 'back')
  expect(await ui.find({ type: 'Input', key: 'reply-207' })).toBeFalsy()
  await pressKeyed(ui, 'tl-207-re')
  await ui.input({ key: 'reply-207', text: 'Reading it now' })
  expect(calls.at(-1)).toMatchObject({ tool: 'send', args: { kind: 'tell', reply_to: 207, body: 'Reading it now' } })
  // Ask on a person aims the box at them, back in the room.
  await pressKeyed(ui, 'to-people')
  await pressKeyed(ui, 'p-Prats-ask')
  expect(await texts(ui)).toContain('Asking Prats')
  await ui.input({ key: 'say', text: 'Is the post final?' })
  expect(calls.at(-1)).toMatchObject({ tool: 'send', args: { kind: 'ask', to: ['Prats'], body: 'Is the post final?' } })
  // Inside a message, the box replies to it, and empties once it has gone.
  await pressKeyed(ui, 'tl-200')
  // Typing leaves the words to the box, which isn't drawn with them, so the
  // pane isn't redrawn on each key; the send icon sends what it holds.
  await ui.input({ key: 'say', text: 'It', kind: 'change' })
  await ui.input({ key: 'say', text: 'It does now', kind: 'change' })
  expect((await ui.find({ type: 'Input', key: 'say' }))?.props.value).toBeUndefined()
  await pressKeyed(ui, 'say-send')
  expect(calls.at(-1)).toMatchObject({ tool: 'send', args: { kind: 'answer', reply_to: 200, body: 'It does now' } })
  expect((await ui.find({ type: 'Input', key: 'say' }))?.props.value).toBe('')
  // Nothing typed, nothing sent.
  const before = calls.length
  await ui.input({ key: 'say', text: '   ' })
  expect(calls).toHaveLength(before)
  await ui.unmount()
})

test("a reply Claude already drafted shows whole and goes on Send", async ($, on) => {
  const drafted = { ...STATUS, needsYou: [{ ...(STATUS as any).needsYou[0], draft: 'Yes, after lunch' }] } as unknown as Status
  const { calls } = await house($, on, 'desktop', true, drafted)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await texts(ui)).toContain('Yes, after lunch')
  expect(await ui.find({ type: 'Button', key: 'tl-194-draft' })).toBeFalsy()
  await pressKeyed(ui, 'tl-194-send')
  expect(calls.at(-1)).toMatchObject({ tool: 'send', args: { kind: 'answer', reply_to: 194, body: 'Yes, after lunch' } })
  await ui.unmount()
})

test('a new room is made from its sheet; a bad name is refused before the server', async ($, on) => {
  const { calls, toasts } = await house($, on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await pressKeyed(ui, 'to-rooms')
  await pressKeyed(ui, 'new-room')
  await ui.input({ key: 'room-name', text: 'Not OK!' })
  expect(calls).toHaveLength(0)
  expect(toasts.at(-1)).toBe('Use lowercase letters, digits and hyphens.')
  await ui.input({ key: 'room-name', text: '#launch' })
  expect(calls.at(-1)).toMatchObject({ tool: 'room', args: { action: 'create', name: 'launch' } })
  expect((calls.at(-1) as any).args.private).toBeUndefined()
  // Private: only the people added see it.
  await pressKeyed(ui, 'to-rooms')
  await pressKeyed(ui, 'new-room')
  await pressKeyed(ui, 'private')
  await ui.input({ key: 'room-name', text: 'secret' })
  expect(calls.at(-1)).toMatchObject({ tool: 'room', args: { action: 'create', name: 'secret', private: true } })
  await ui.unmount()
})

// + Invite is one press: Add people opens with an invite made and copied.
for (const surface of ['desktop', 'terminal'] as const)
test(`+ Invite makes an invite and copies it in one press (${surface})`, async ($, on) => {
  on('ui.copy', () => ({ value: { isCopied: true as const } }))
  // A private coffeehouse, whose invites work once.
  // In main, where Add people only invites.
  const { calls } = await house($, on, surface, true, { ...STATUS, room: 'main', visibility: 'private' } as unknown as Status, {}, HISTORY, {}, { server: c => (c.tool === 'invite' ? { text: INVITE_SAID } : { text: 'Sent.' }) })
  const ui = await $.ui.mount({ ...PANE, surface })
  await pressKeyed(ui, 'invite-top')
  expect(calls.filter(c => c.tool === 'invite')).toHaveLength(1)
  const t = await texts(ui)
  expect(t).toContain('Add people to #main')
  expect(String((await ui.find({ type: 'Button', key: 'copy' }))?.props.label)).toBe('✓ Copied')
  // A one-time invite is for one person: the next is a press away, made and
  // copied without closing the sheet.
  await ui.press({ key: 'another-invite' })
  expect(calls.filter(c => c.tool === 'invite')).toHaveLength(2)
  expect(String((await ui.find({ type: 'Button', key: 'copy' }))?.props.label)).toBe('✓ Copied')
  await ui.unmount()
})
test('Add people adds a teammate by name, and main only invites', async ($, on) => {
  const { calls } = await house($, on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await pressKeyed(ui, 'invite-top')
  // In a side room it leads with adding by name: no invite is made.
  expect(calls.filter(c => c.tool === 'invite')).toHaveLength(0)
  await ui.input({ key: 'add-name', text: 'Prats, Anay' })
  expect(calls.at(-1)).toMatchObject({ tool: 'room', args: { action: 'add', name: 'general', people: ['Prats', 'Anay'] } })
  await ui.unmount()
})

test('rooms switch from the pills and the list, and the terminal draws every screen too', async ($, on) => {
  const { switched } = await house($, on, 'terminal')
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await pressKeyed(ui, 'tab-solo-demo')
  expect(switched).toEqual(['solo-demo'])
  await pressKeyed(ui, 'to-rooms')
  expect(await texts(ui)).toContain('3 people · not joined')
  await pressKeyed(ui, 'room-solo-demo')
  expect(switched).toEqual(['solo-demo', 'solo-demo'])
  expect(await texts(ui)).toContain(LAUNCH)
  expect(await ui.find({ type: 'Input', key: 'say' })).toBeTruthy()
  await pressKeyed(ui, 'tl-207')
  expect(await ui.find({ type: 'Button', key: 'back' })).toBeTruthy()
  await pressKeyed(ui, 'back')
  await pressKeyed(ui, 'to-people')
  // In a terminal each person is a row that opens them; Ask is on their
  // page, not a button on every row.
  expect(await ui.find({ type: 'Button', key: 'p-Prats-ask' })).toBeFalsy()
  await pressKeyed(ui, 'p-Prats')
  expect(await ui.find({ type: 'Button', key: 'ask' })).toBeTruthy()
  await ui.unmount()
})

test('Settings picks how faces look, initials or the café characters, and keeps it', async ($, on) => {
  const { kept } = await house($, on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  // Every face drawn, as its picture's source: every picture but the
  // coffeehouse mark.
  const faces = async () =>
    (await ui.findAll({ type: 'Svg' }))
      .map(f => (f as { props?: { source?: string; alt?: string } }).props ?? {})
      .filter(p => p.alt !== 'Coffeehouse')
      .map(p => String(p.source ?? ''))
  // Initials first: a face is letters on a colour, never a "?".
  expect((await faces()).some(f => f.includes('>RU<'))).toBe(true)
  expect((await faces()).some(f => f.includes('>?<'))).toBe(false)
  await pressKeyed(ui, 'settings')
  expect(await texts(ui)).toContain('Faces')
  expect(await ui.find({ type: 'Button', key: 'faces-characters' })).toBeTruthy()
  await pressKeyed(ui, 'faces-characters')
  expect(kept.houseFaces).toBe('characters')
  // Settings is a page: ‹ goes back to the room.
  await pressKeyed(ui, 'back')
  // Characters: pixel art, no letters.
  const drawn = (await faces()).filter(f => f.includes('<rect'))
  expect(drawn.length).toBeGreaterThan(0)
  expect(drawn.every(f => f.includes('crispEdges'))).toBe(true)
  expect((await faces()).some(f => f.includes('>RU<'))).toBe(false)
  await pressKeyed(ui, 'settings')
  await pressKeyed(ui, 'faces-initials')
  expect(kept.houseFaces).toBe('initials')
})

test('a face style kept from before is used as the pane opens', async ($, on) => {
  await house($, on, 'desktop', true, STATUS, { houseFaces: 'characters' })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const faces = (await ui.findAll({ type: 'Svg' })).map(f => String((f as { props?: { source?: string } }).props?.source ?? ''))
  expect(faces.some(f => f.includes('crispEdges'))).toBe(true)
  expect(faces.some(f => f.includes('>RU<'))).toBe(false)
})

test('with Characters on, Settings lets you pick your own character, kept and undone with Reset', async ($, on) => {
  const { kept, looks } = await house($, on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await pressKeyed(ui, 'settings')
  // Initials: no picker, so the sheet stays short.
  expect(await ui.find({ type: 'Button', key: 'look-style-spiky' })).toBeFalsy()
  await pressKeyed(ui, 'faces-characters')
  expect(await texts(ui)).toContain('Your character')
  // Folded until opened, so Settings stays short.
  expect(await ui.find({ type: 'Button', key: 'look-style-spiky' })).toBeFalsy()
  await pressKeyed(ui, 'look-toggle')
  await pressKeyed(ui, 'look-style-spiky')
  expect(kept.houseLook).toMatchObject({ style: 'spiky' })
  await pressKeyed(ui, 'look-skin-2')
  expect(kept.houseLook).toMatchObject({ style: 'spiky', skin: 2 })
  // Teammates see it: each pick goes to Coffeehouse's settings.
  expect(JSON.parse(looks.at(-1)!)).toMatchObject({ style: 'spiky', skin: 2 })
  await pressKeyed(ui, 'look-reset')
  expect(kept.houseLook).toBeUndefined()
  expect(looks.at(-1)).toBe('null')
  expect(await ui.find({ type: 'Button', key: 'look-reset' })).toBeFalsy()
})

test('the name in the top row switches coffeehouse, with a dot when something is for you in the others; ▾ stays rooms', async ($, on) => {
  await house($, on, 'desktop', true, WITH_HOUSES)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  // Beside the name, a dot and not the count: a count there reads as this
  // coffeehouse's, while it is the others'. The name's label still says it.
  expect((await texts(ui)).slice(0, 3)).toEqual(['work', '●', 'Visit your coffeehouse'])
  expect((await texts(ui)).filter(t => t === '●')).toHaveLength(1)
  const name = (await ui.findAll({ type: 'Button' })).find(b => /^to-houses(~\d+)?$/.test(String(b.key))) as { props?: { label?: string } } | undefined
  expect(name?.props?.label).toBe('Your coffeehouses, 2 for you in the others')
  // Nothing beside the name either: no banner under the top row.
  expect(await texts(ui)).not.toContain('2 for you in pricing')
  // ▾ lists this coffeehouse's rooms and nothing else.
  await pressKeyed(ui, 'to-rooms')
  expect((await ui.findAll({ type: 'Button' })).some(b => /^house-/.test(String(b.key)))).toBe(false)
  await pressKeyed(ui, 'to-rooms')
  // The name opens your coffeehouses as a small menu: this one, then the
  // others, a line each with its count, over the screen it opened from.
  await pressKeyed(ui, 'to-houses')
  expect(await ui.find({ type: 'Box', key: 'houses-menu' })).toBeTruthy()
  const listed = await texts(ui)
  expect(listed).toContain('pricing')
  expect(listed).toContain('✓')
  expect(listed).not.toContain('Quiet')
  expect(await ui.find({ type: 'Button', key: 'house-pricing' })).toBeTruthy()
  // The menu gives each its own count, so the dot goes while it's open.
  expect(await texts(ui)).not.toContain('●')
  // The name again closes it.
  await pressKeyed(ui, 'to-houses')
  expect(await ui.find({ type: 'Box', key: 'houses-menu' })).toBeFalsy()
  await ui.unmount()
})

test('no dot beside the name when nothing is for you in the other coffeehouses', async ($, on) => {
  const others = (WITH_HOUSES as unknown as { houses: Record<string, unknown>[] }).houses
  await house($, on, 'desktop', true, { ...WITH_HOUSES, houses: others.map(o => ({ ...o, forMe: 0, ask: null })) } as unknown as Status)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await texts(ui)).not.toContain('●')
  const name = (await ui.findAll({ type: 'Button' })).find(b => /^to-houses(~\d+)?$/.test(String(b.key))) as { props?: { label?: string } } | undefined
  expect(name).toBeTruthy()
  expect(name?.props?.label).toBe('Your coffeehouses')
  await ui.unmount()
})

for (const surface of ['desktop', 'terminal'] as const) {
  test(`picking another coffeehouse moves this session there, Claude too, and picking this folder's brings it back (${surface})`, async ($, on) => {
    const { calls, reads, focuses } = await house($, on, surface, true, WITH_HOUSES)
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'to-houses')
    await pressKeyed(ui, 'house-pricing')
    expect(focuses).toEqual(['pricing'])
    // The top row, the rooms, the faces, For you and the timeline are pricing's.
    const shown = await texts(ui)
    expect(shown).toContain('pricing')
    expect(shown).toContain('#main')
    expect(shown).toContain('#billing')
    expect(shown).not.toContain('#general')
    expect(shown).toContain('Is the export job still on the old queue?')
    expect(shown).toContain('Moved the nightly sync to 02:00')
    // Read as this session's own coffeehouse now: no --house, nothing marked "elsewhere".
    expect(reads).toEqual([])
    expect(shown.some(t => t.startsWith('Goes out in'))).toBe(false)
    // The box sends from this session, which is in pricing now.
    await ui.input({ key: 'say', text: 'Yes, until Friday' })
    expect(calls.at(-1)).toMatchObject({ tool: 'send', args: { kind: 'tell', body: 'Yes, until Friday', room: 'main' } })
    expect(calls.at(-1)!.args.house).toBeUndefined()
    // The menu says how to go back: this folder's own is in it.
    await pressKeyed(ui, 'to-houses')
    expect(await ui.find({ type: 'Button', key: 'house-work' })).toBeTruthy()
    await pressKeyed(ui, 'house-work')
    expect(focuses).toEqual(['pricing', ''])
    expect(await texts(ui)).toContain('#general')
    await ui.input({ key: 'say', text: 'Here again' })
    expect(calls.at(-1)).toMatchObject({ tool: 'send', args: { kind: 'tell', body: 'Here again', room: 'general' } })
    expect(calls.at(-1)!.args.house).toBeUndefined()
    await ui.unmount()
  })
}

// This folder's coffeehouse ("work") holds two repos with coffeehouses of
// their own; a third is elsewhere on this computer.
const GROUPED = {
  ...STATUS,
  roomName: 'work',
  houses: [
    { house: 'api', forMe: 0, ask: null, here: true },
    { house: 'web', forMe: 1, ask: null, here: true },
    { house: 'docs', forMe: 0, ask: null },
  ],
} as unknown as Status

for (const surface of ['desktop', 'terminal'] as const) {
  test(`the switcher lists the repos in this folder first, then the others under Elsewhere (${surface})`, async ($, on) => {
    await house($, on, surface, true, GROUPED)
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'to-houses')
    const listed = await texts(ui)
    expect(listed.indexOf('Elsewhere')).toBeGreaterThan(listed.indexOf('web'))
    expect(listed.indexOf('docs')).toBeGreaterThan(listed.indexOf('Elsewhere'))
    await ui.unmount()
  })
}

test('in the terminal the grouped list is a screen, with a line on what picking does', async ($, on) => {
  await house($, on, 'terminal', true, GROUPED)
  const term = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await pressKeyed(term, 'to-houses')
  const said = await texts(term)
  expect(said.indexOf('docs')).toBeGreaterThan(said.indexOf('Elsewhere'))
  expect(said).toContain('Claude talks in the coffeehouse you pick.')
  await term.unmount()
})

for (const surface of ['desktop', 'terminal'] as const) {
  test(`with no coffeehouse of this folder's repos, or none elsewhere, there is no Elsewhere (${surface})`, async ($, on) => {
    await house($, on, surface, true, WITH_HOUSES)
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'to-houses')
    expect(await texts(ui)).not.toContain('Elsewhere')
    await ui.unmount()
  })
}

test('moved to another coffeehouse, the list says how to go back', async ($, on) => {
  await house($, on, 'terminal', true, WITH_HOUSES)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await pressKeyed(ui, 'to-houses')
  await pressKeyed(ui, 'house-pricing')
  await pressKeyed(ui, 'to-houses')
  expect(await texts(ui)).toContain('Claude talks in the coffeehouse you pick. Pick work to go back to this folder\'s.')
  await ui.unmount()
})

// What check-inbox's rooms step reads in a folder of repos with no
// coffeehouse of its own: a repo in it publishes one to join.
const FOLDER_OF_REPOS = { here: { label: 'work', path: '/work', shown: '~/work', noFolder: false, repo: false, published: false }, name: 'Shrish', joined: [{ label: 'pricing', path: '/work/pricing', shown: '~/work/pricing' }], open: [{ label: 'docs', path: '/work/docs', shown: '~/work/docs', file: '.coffeehouse.json', here: false }] }
const roomsOf = (argv: readonly string[]) => (argv.includes('rooms') ? FOLDER_OF_REPOS : undefined)

for (const surface of ['desktop', 'terminal'] as const) {
  test(`in a folder in no coffeehouse, your coffeehouses are listed to move to, beside the ways in (${surface})`, async ($, on) => {
    const { focuses, filled } = await house($, on, surface, true, OUTSIDE, {}, HISTORY, {}, { steps: roomsOf })
    const ui = await $.ui.mount({ ...PANE, surface })
    const said = await texts(ui)
    // On the start screen, under Your other coffeehouses: this folder's
    // repos' coffeehouses first, each to move this session to.
    expect(said).toContain('Your other coffeehouses')
    expect(said.indexOf('site')).toBeGreaterThan(said.indexOf('pricing'))
    expect(said).toContain('in this folder')
    expect(said).toContain('Claude talks in the coffeehouse you open.')
    // The ways in are all still there: Start a coffeehouse, a code (which
    // opens the seat it saves), and a repo's coffeehouse to join.
    expect(said).toContain('Have an invite code?')
    expect(await ui.find({ type: 'Button', key: 'join-/work/docs' })).toBeTruthy()
    // Joined from another folder, it is listed once, to move to, not to /cd to.
    expect(await ui.find({ type: 'Button', key: 'open-/work/pricing' })).toBeFalsy()
    expect(filled).toEqual([])
    await pressKeyed(ui, 'house-pricing')
    expect(focuses).toEqual(['pricing'])
    expect(await texts(ui)).toContain('Is the export job still on the old queue?')
    await ui.unmount()
  })
}

test('moved from a folder in no coffeehouse, the list has this folder to go back to', async ($, on) => {
  const { focuses } = await house($, on, 'terminal', true, OUTSIDE, {}, HISTORY, {}, { steps: roomsOf })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await pressKeyed(ui, 'house-pricing')
  await pressKeyed(ui, 'to-houses')
  expect(await texts(ui)).toContain('Claude talks in the coffeehouse you pick. Pick This folder to go back to no coffeehouse.')
  await pressKeyed(ui, 'house-this-folder')
  expect(focuses).toEqual(['pricing', ''])
  expect(await texts(ui)).toContain('Have an invite code?')
  await ui.unmount()
})

test('a coffeehouse that can no longer be shown says why, and the pane stays on this folder', async ($, on) => {
  const { toasts } = await house($, on, 'desktop', true, WITH_HOUSES)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await pressKeyed(ui, 'to-houses')
  await pressKeyed(ui, 'house-old')
  expect(toasts.at(-1)).toBe(`Couldn't open old: you aren't in a coffeehouse called "old" on this computer`)
  expect(await texts(ui)).toContain('#general')
  await ui.unmount()
})

test('with no other coffeehouse, or an older script, the top row is as it was: no switcher and no banner', async ($, on) => {
  await house($, on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Button', key: 'to-houses' })).toBeFalsy()
  expect((await ui.findAll({ type: 'Button' })).some(b => /^away-banner/.test(String(b.key)))).toBe(false)
  await ui.unmount()
})

const WELCOME = 'Hello there! Welcome to Coffeehouse!'

test('How to use is a page of its own, and each Try it only starts a draft, with nothing from the room in it', () => {
  expect(titleOf({ kind: 'howto' })).toBe('How to use')
  // Back from it is the room.
  expect(back(go([HOME], { kind: 'howto' }))).toEqual([HOME])
  // The ways teams use Coffeehouse, in the order a new user meets them.
  expect(HOW_TO_USE.map(u => u.title)).toEqual(['Onboarding', 'Pull Request Reviews', 'Quick Incident Resolutions', 'Asking for Help', 'General Discussions, and many more'])
  for (const u of HOW_TO_USE) {
    expect(u.line.length).toBeGreaterThan(0)
    // Try it asks the person's own Claude for a draft, or opens the command
    // that makes one: the person sees it before anything goes.
    expect(/^Draft |^\/coffeehouse:/.test(u.tryIt)).toBe(true)
  }
  // People are at the core: you ask teammates and their agents, and in a
  // review the person makes the calls while their agent does the reading.
  const line = (key: string) => HOW_TO_USE.find(u => u.key === key)!.line
  expect(line('onboarding')).toContain('ask teammates and their agents')
  expect(line('help')).toContain('Ask the teammate who knows, or their agent, by name')
  expect(line('reviews')).toContain('and they make the calls')
  // An incident goes to the person who can help, as an ask, not to everyone.
  expect(line('incident')).toContain('Ask the teammate who can help')
  expect(HOW_TO_USE.find(u => u.key === 'incident')!.tryIt).toMatch(/^Draft an ask from me to the teammate best placed to help/)
  // Privacy and control says only what is true: a review request asks a
  // short question rather than showing a message, and the relay sees names,
  // presence and read marks, though never what is said.
  const promise = (name: string) => HOW_TO_PROMISES.find(p => p.name === name)!.line
  expect(promise('Nothing is sent without your yes.')).toContain('Your agent asks before anything goes')
  expect(promise('Nothing is sent without your yes.')).not.toContain('every message')
  expect(promise('End-to-end encrypted.')).toContain("so the relay can't read them")
  expect(promise('End-to-end encrypted.')).toContain('It does see names')
  // For anyone unsure where to start: a casual hello, drafted for them to see first.
  expect(HOW_TO_HELLO.title).toBe('Say hello')
  expect(HOW_TO_HELLO.line).toMatch(/^Quite often, the best way to start is to say hello and greet everyone/)
  expect(HOW_TO_HELLO.tryIt).toMatch(/^Draft a short, casual hello from me to the room/)
  expect(HOW_TO_HELLO.tryIt).toContain('Send it?')
  // Each Try it is counted by its key, so the keys are exactly the uses the
  // counts take: server/src/guide-events.mjs keeps its own copy, and its test
  // checks it against this same list.
  expect([HOW_TO_HELLO.key, ...HOW_TO_USE.map(u => u.key)]).toEqual(['hello', 'onboarding', 'reviews', 'incident', 'help', 'general'])
  // Keys are unique: each Try it is its own button.
  expect(new Set(HOW_TO_USE.map(u => u.key)).size).toBe(HOW_TO_USE.length)
})

test('How to use opens from the top row: a welcome, the ways teams use Coffeehouse, Try it starts the draft in the chat, and it ends on privacy and control', async ($, on) => {
  const { filled, calls } = await house($, on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await pressKeyed(ui, 'howto')
  const t = await texts(ui)
  // A welcome first, for someone new: what Coffeehouse is, then the ways teams use it, numbered.
  expect(t).toContain(WELCOME)
  expect(t).toContain('Coffeehouse helps you get more done by facilitating collaboration between your teammates and their agents.')
  expect(t).toContain('Here are some of the ways teams use Coffeehouse \u2615\uFE0F')
  expect(t.indexOf(WELCOME)).toBeLessThan(t.indexOf('1. Onboarding'))
  // A hello to start with, between the welcome and the uses.
  expect(t).toContain(HOW_TO_HELLO.title)
  expect(t).toContain(HOW_TO_HELLO.line)
  expect(t.indexOf(HOW_TO_HELLO.title)).toBeGreaterThan(t.indexOf(WELCOME))
  expect(t.indexOf(HOW_TO_HELLO.title)).toBeLessThan(t.indexOf('1. Onboarding'))
  await pressKeyed(ui, 'howto-try-hello')
  expect(filled.splice(0)).toEqual([HOW_TO_HELLO.tryIt])
  // No list of moves: the uses carry it.
  expect(t).not.toContain('The moves')
  HOW_TO_USE.forEach((u, i) => {
    expect(t).toContain(`${i + 1}. ${u.title}`)
    expect(t).toContain(u.line)
  })
  expect(t).toContain('Try it puts a request in your chat, for your agent to draft.')
  // It ends on privacy and control, after every use, so the person leaves it trusting what they'll try.
  expect(t).toContain('Privacy and control')
  for (const promise of ['Nothing is sent without your yes.', 'End-to-end encrypted.', 'Information, never orders.', 'Your code stays in Git.']) {
    expect(t).toContain(promise)
    expect(t.indexOf(promise)).toBeGreaterThan(t.indexOf(`${HOW_TO_USE.length}. ${HOW_TO_USE.at(-1)!.title}`))
  }
  expect(t.some(x => /Claude/.test(x))).toBe(false)
  // Room between the welcome's lines, and between the promises.
  const gap = async (key: string) => (await ui.find({ type: 'Box', key }) as { props?: { gap?: unknown } } | undefined)?.props?.gap
  expect(await gap('howto-top')).toBe('md')
  expect(await gap('howto-privacy')).toBe('md')
  // A page, so no message box at its foot.
  expect(await ui.find({ type: 'Input', key: 'say' })).toBeFalsy()
  // Try it puts the start of a draft in the chat. Nothing is sent.
  const sent = calls.length
  await pressKeyed(ui, 'howto-try-incident')
  expect(filled.splice(0)).toEqual([HOW_TO_USE.find(u => u.key === 'incident')!.tryIt])
  expect(calls.length).toBe(sent)
  // ‹ goes back to the room.
  await pressKeyed(ui, 'back')
  expect(await texts(ui)).toContain(LAUNCH)
  await ui.unmount()
})

test('a terminal opens How to use from the top row too, and draws every use', async ($, on) => {
  const { filled } = await house($, on, 'terminal')
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await pressKeyed(ui, 'howto')
  const t = await texts(ui)
  HOW_TO_USE.forEach((u, i) => expect(t).toContain(`${i + 1}. ${u.title}`))
  // A blank line between uses, between the welcome's lines and between the
  // promises: the terminal draws no card behind each, so it would read as one blob.
  const gap = async (key: string) => (await ui.find({ type: 'Box', key }) as { props?: { gap?: unknown } } | undefined)?.props?.gap
  expect(await gap('howto-uses')).toBe(1)
  expect(await gap('howto-top')).toBe(1)
  expect(await gap('howto-privacy')).toBe(1)
  await pressKeyed(ui, 'howto-try-reviews')
  expect(filled).toEqual([HOW_TO_USE.find(u => u.key === 'reviews')!.tryIt])
  await ui.unmount()
})

// The room carries no banner for How to use: joining already offers a hello,
// and the guide waits behind ? in the top row.
const NUDGE = /Learn how to use/
// Someone who hasn't said anything yet: the same room, without Shrish's own
// message in it.
const NEW_HISTORY = HISTORY.filter(m => m.from !== 'Shrish')

for (const surface of ['desktop', 'terminal'] as const) {
  test(`the room has no banner for How to use: the guide is behind ? in the top row (${surface})`, async ($, on) => {
    const { kept } = await house($, on, surface, true, STATUS, {}, NEW_HISTORY)
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await texts(ui)).toContain(LAUNCH)
    expect((await texts(ui)).some(t => NUDGE.test(t))).toBe(false)
    expect((await ui.findAll({ type: 'Button' })).some(b => /^howto-nudge/.test(String(b.key)))).toBe(false)
    await pressKeyed(ui, 'howto')
    expect((await texts(ui)).some(t => t.includes(WELCOME))).toBe(true)
    expect(kept.houseHowToClosed).toBeUndefined()
    await ui.unmount()
  })
}

test("the guide's moments go to the counts: the guide opened from ?, and a Try it", async ($, on) => {
  const { guides } = await house($, on, 'desktop', true, STATUS, {}, NEW_HISTORY)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(guides).toEqual([])
  await pressKeyed(ui, 'howto')
  await pressKeyed(ui, 'howto-try-incident')
  await pressKeyed(ui, 'back')
  await pressKeyed(ui, 'howto')
  await pressKeyed(ui, 'howto-try-hello')
  expect(guides).toEqual([
    ['guide_open', 'button'],
    ['guide_nudge_click', 'incident'],
    ['guide_open', 'button'],
    ['guide_nudge_click', 'hello'],
  ])
  await ui.unmount()
})

for (const surface of ['desktop', 'terminal'] as const) {
  test(`the app's header keeps the café, the guide and Settings in one menu, and the terminal draws them in the header (${surface})`, async ($, on) => {
    await house($, on, surface, true, { ...STATUS, moves: MOVES } as unknown as Status)
    const ui = await $.ui.mount({ ...PANE, surface })
    const keys = async () => (await ui.findAll({ type: 'Button' })).map(b => String(b.key).replace(/~\d+$/, ''))
    if (surface === 'terminal') {
      // Nothing is tucked in a terminal: each is a short word in the header.
      expect(await keys()).toEqual(expect.arrayContaining(['invite-top', 'howto', 'settings']))
      expect(await keys()).not.toContain('more-top')
    } else {
      // The header is the name, + Invite and the menu.
      expect(await keys()).toEqual(expect.arrayContaining(['invite-top', 'more-top']))
      expect(await keys()).not.toContain('settings')
      expect(await keys()).not.toContain('howto')
      await pressKeyed(ui, 'more-top')
      expect(await keys()).toEqual(expect.arrayContaining(['howto', 'settings']))
      expect(await texts(ui)).toContain('Settings')
      // Pressed again, it closes; a row closes it and goes there.
      await pressKeyed(ui, 'more-top')
      expect(await keys()).not.toContain('settings')
      await pressKeyed(ui, 'settings')
      expect(await keys()).not.toContain('howto')
    }
    await ui.unmount()
  })
}

// A pick moves the session, Claude included, so the guide's Try it drafts in
// the coffeehouse on screen. Only a look at another one (lookingAt) hides ?.
for (const surface of ['desktop', 'terminal'] as const) {
  test(`the guide is for the coffeehouse Claude talks in: after a pick moves the session, ? is still there (${surface})`, async ($, on) => {
    const { focuses } = await house($, on, surface, true, WITH_HOUSES, {}, NEW_HISTORY)
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.findAll({ type: 'Button' })).some(b => String(b.key) === 'howto')).toBe(true)
    await pressKeyed(ui, 'to-houses')
    await pressKeyed(ui, 'house-pricing')
    expect(focuses).toEqual(['pricing'])
    expect(await texts(ui)).toContain('#billing')
    expect((await ui.findAll({ type: 'Button' })).some(b => String(b.key) === 'howto')).toBe(true)
    await ui.unmount()
  })
}

test("a shared session's coffeehouse can be closed from the pane, and the pane goes back to this folder's", async ($, on) => {
  const { calls, toasts } = await house($, on, 'desktop', true, WITH_HOUSES, {}, HISTORY, { shared: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Button', key: 'close-share' })).toBeFalsy()
  await pressKeyed(ui, 'to-houses')
  await pressKeyed(ui, 'house-pricing')
  await pressKeyed(ui, 'close-share')
  expect(calls.at(-1)).toMatchObject({ tool: 'close_share', args: { share: 'pricing' } })
  expect(toasts.at(-1)).toBe('Sent.')
  expect(await texts(ui)).toContain('#general')
  await ui.unmount()
})

test('a coffeehouse that is no shared session offers no Close shared session', async ($, on) => {
  await house($, on, 'desktop', true, WITH_HOUSES)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await pressKeyed(ui, 'to-houses')
  await pressKeyed(ui, 'house-pricing')
  expect(await ui.find({ type: 'Button', key: 'close-share' })).toBeFalsy()
  await ui.unmount()
})

test('a reply away from its thread knows whose message it answers', () => {
  const heard = [
    { seq: 1, from: 'Rushabh' },
    { seq: 2, from: 'Prats', replyTo: 1 },
    { seq: 3, from: 'Shubhra', replyTo: 99 },
  ]
  expect(repliedToOf(2, heard)).toBe('Rushabh')
  expect(repliedToOf(1, heard)).toBe(null)
  // The message it answers isn't held here: what needs-you kept of it.
  expect(repliedToOf(3, heard, { from: 'Vidushi' })).toBe('Vidushi')
  expect(repliedToOf(3, heard)).toBe(null)
})

// On desktop on its hover bar; in the terminal as words under it.
for (const surface of ['desktop', 'terminal'] as const) {
  test(`your own message you wait on someone for gets Nudge and Done (${surface})`, async ($, on) => {
    const waiting = { ...MOVES, waiting: [{ key: 'seq:190|Prats', seq: 190, who: 'Prats', kind: 'waiting', line: 'Pane screens are in', ago: '1d', body: 'Pane screens are in' }] }
    const store: Record<string, unknown> = {}
    const { filled, calls } = await house($, on, surface, true, { ...STATUS, moves: waiting } as unknown as Status, store)
    const ui = await $.ui.mount({ ...PANE, surface })
    // Opened from its row under Waiting on.
    await pressKeyed(ui, 'mv-seq_190_Prats')
    expect(await ui.find({ type: 'Button', key: 'msg-bar-nudge' })).toBeTruthy()
    expect(await ui.find({ type: 'Button', key: 'msg-bar-stop' })).toBeTruthy()
    await pressKeyed(ui, 'msg-bar-nudge')
    expect(filled.at(-1)).toBe('Draft a follow-up to my message #190, for Prats')
    await pressKeyed(ui, 'msg-bar-stop')
    expect(calls).toHaveLength(0)
    expect(store.houseStopped).toEqual(['||seq:190|Prats|190'])
    await ui.unmount()
  })
}

// Every action the app's hover bars offer is a key in the terminal too, and
// pressing it there does what it does on desktop: the same tool, the same
// words for Claude (AGENTS.md, principle 7). Each test runs on both, with
// the same expectations.
for (const surface of ['desktop', 'terminal'] as const) {
  test(`For you and Waiting on rows: Reply, On it, Done and Nudge by key (${surface})`, async ($, on) => {
    const { calls, filled } = await house($, on, surface, true, { ...STATUS, moves: MOVES } as unknown as Status)
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'mv-seq_150_Prats-t-seen')
    expect(calls.at(-1)).toMatchObject({ tool: 'react', args: { seq: 150, what: 'seen', room: 'general' } })
    await pressKeyed(ui, 'mv-seq_150_Prats-t-done')
    expect(calls.at(-1)).toMatchObject({ tool: 'react', args: { seq: 150, what: 'done', room: 'general' } })
    await pressKeyed(ui, 'mv-seq_150_Prats-t-re')
    await ui.input({ key: 'reply-150', text: 'Staging first' })
    expect(calls.at(-1)).toMatchObject({ tool: 'send', args: { kind: 'answer', reply_to: 150, body: 'Staging first' } })
    // Waiting on: Nudge starts the follow-up in the chat; Reply adds to it.
    await pressKeyed(ui, 'mv-seq_120_Anay-t-nudge')
    expect(filled.at(-1)).toBe('Draft a follow-up to my question #120, for Anay')
    await pressKeyed(ui, 'mv-seq_120_Anay-t-re')
    expect(await ui.find({ type: 'Input', key: 'reply-120' })).toBeTruthy()
    await ui.unmount()
  })

  test(`an opened item, its replies and the room's messages: Draft, On it and Done by key (${surface})`, async ($, on) => {
    const { calls, filled } = await house($, on, surface)
    const ui = await $.ui.mount({ ...PANE, surface })
    // On the timeline: a question for you.
    await pressKeyed(ui, 'tl-194-seen')
    expect(calls.at(-1)).toMatchObject({ tool: 'react', args: { seq: 194, what: 'seen' } })
    await pressKeyed(ui, 'tl-194-draft')
    expect(filled.at(-1)).toBe("Draft my reply to Rushabh's question #194")
    await pressKeyed(ui, 'tl-194-re')
    expect(await ui.find({ type: 'Input', key: 'reply-194' })).toBeTruthy()
    // A message not for you, opened: the same three, and On it and Done on its reply.
    await pressKeyed(ui, 'tl-200')
    await pressKeyed(ui, 'msg-bar-seen')
    expect(calls.at(-1)).toMatchObject({ tool: 'react', args: { seq: 200, what: 'seen' } })
    await pressKeyed(ui, 'msg-bar-done')
    expect(calls.at(-1)).toMatchObject({ tool: 'react', args: { seq: 200, what: 'done' } })
    await pressKeyed(ui, 'msg-bar-draft')
    expect(filled.at(-1)).toBe("Draft my reply to Prats's question #200")
    await pressKeyed(ui, 're-205-bar-done')
    expect(calls.at(-1)).toMatchObject({ tool: 'react', args: { seq: 205, what: 'done' } })
    // A person's page: their messages carry the same.
    await pressKeyed(ui, 'back')
    await pressKeyed(ui, 'to-people')
    await pressKeyed(ui, 'p-Prats')
    await pressKeyed(ui, 'pr-207-seen')
    expect(calls.at(-1)).toMatchObject({ tool: 'react', args: { seq: 207, what: 'seen' } })
    await ui.unmount()
  })
}

test('in a terminal, + Invite is in the top row, and you are in the line of names', async ($, on) => {
  await house($, on, 'terminal', true, { ...STATUS, moves: MOVES } as unknown as Status)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await pressKeyed(ui, 'pl-Shrish')
  expect(await texts(ui)).toContain('You')
  expect(await ui.find({ type: 'Button', key: 'back' })).toBeTruthy()
  await pressKeyed(ui, 'back')
  await pressKeyed(ui, 'invite-top')
  expect(await texts(ui)).toContain('Add people to #general')
  await ui.unmount()
})

// A toast is gone in a few seconds and a terminal keeps no list of them:
// what was sent, or why it wasn't, stays in the transcript.
test('a send and a reaction from the pane leave a line in the transcript, in a terminal too', async ($, on) => {
  const { logs, toasts } = await house($, on, 'terminal')
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.input({ key: 'say', text: 'Pane timeline is in' })
  expect(logs.at(-1)).toBe('Sent to #general: Pane timeline is in')
  expect(toasts.at(-1)).toBe('Sent to #general')
  await pressKeyed(ui, 'tl-194-done')
  expect(logs.at(-1)).toBe('Marked ✓ done for Rushabh')
  await ui.unmount()
})

test("a send the server refuses says the server's reason, in the toast and the transcript", async ($, on) => {
  const { logs, toasts } = await house($, on, 'terminal', true, STATUS, {}, HISTORY, {}, { server: () => ({ text: 'Not sent: not connected to the relay (connection refused).', isError: true }) })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.input({ key: 'say', text: 'Pane timeline is in' })
  expect(toasts.at(-1)).toBe("Couldn't send to #general: Not sent: not connected to the relay (connection refused).")
  expect(logs.at(-1)).toBe("Couldn't send to #general: Not sent: not connected to the relay (connection refused).")
  expect(logs.some(l => l.startsWith('Sent to'))).toBe(false)
  await ui.unmount()
})

// A server from before "Not sent" answered "Queued … it will go out when the
// connection is back", but only held it in memory: the pane, newer than it
// during an update, says it isn't sent and promises nothing.
test("an older server's Queued reads as not sent yet, with no promise that it goes later", async ($, on) => {
  const queued = 'Queued but not delivered yet (relay not reachable). It will go out when the connection is back.'
  const { logs, toasts } = await house($, on, 'terminal', true, STATUS, {}, HISTORY, {}, { server: () => ({ text: queued }) })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.input({ key: 'say', text: 'Pane timeline is in' })
  for (const said of [toasts.at(-1)!, logs.at(-1)!]) {
    expect(said).toContain("Your message to #general isn't sent yet")
    expect(said).not.toMatch(/Sent to|Queued|reconnect|will go/)
  }
  await pressKeyed(ui, 'tl-194-done')
  expect(toasts.at(-1)).toContain("Your reaction to Rushabh's message isn't sent yet")
  expect(toasts.some(t => t.startsWith('Marked'))).toBe(false)
  expect(logs.at(-1)).toContain("Your reaction to Rushabh's message isn't sent yet")
  await ui.unmount()
})

// claude:// opens a chat in the desktop app alone: VS Code is graphic too,
// but the link does nothing there.
test("Your Claude's chat for an ask opens with a press in the desktop app only", async ($, on) => {
  const acted = [{ kind: 'started', what: 'review', state: 'working', by: 'You', ago: '2m', chat: 'local_abc-123' }]
  const moves = { ...MOVES, yours: [{ ...MOVES.yours[0]!, acted }, MOVES.yours[1]!] }
  await house($, on, 'desktop', true, { ...STATUS, moves } as unknown as Status)
  for (const surface of ['vscode', 'terminal'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await texts(ui)).toContain('Your Claude · Review PR 37')
    expect(await ui.find({ type: 'Button', key: 'mv-github_com_acme_app_37_Rushabh-chat' })).toBeFalsy()
    await ui.unmount()
  }
})

// A phone attached by Remote Control draws no pane: a terminal with one
// still waits for /house, and the apps that dock it beside the chat open it.
test('a terminal with a phone attached opens the pane only with /house', async ($, on) => {
  const phone = await house($, on, 'terminal', true, STATUS, {}, HISTORY, {}, { surfaces: ['terminal', 'mobile'] })
  expect(phone.auto).toEqual([])
  expect(phone.opened).toEqual(['house-next'])
})
// A terminal's fullscreen layout docks a pane beside the chat from 110
// columns: there the pane opens by itself as it does in an app, and never
// takes the keyboard. Narrower, or off that layout, it would sit over the
// chat, so only /house opens it.
const WIDE = { columns: 160, rows: 50, isFullscreen: true }
test('a wide terminal opens the pane by itself in a room, beside the chat, without the keyboard', async ($, on) => {
  const wide = await house($, on, 'terminal', true, STATUS, {}, HISTORY, {}, { measure: WIDE })
  expect(wide.auto).toEqual(['house-next'])
  expect(wide.opens[0]?.focus).toBeUndefined()
})
for (const [why, measure] of [
  ['narrow', { ...WIDE, columns: 100 }],
  ['off the fullscreen layout', { ...WIDE, isFullscreen: false }],
] as const) {
  test(`a terminal where the pane would sit over the chat opens it only with /house (${why})`, async ($, on) => {
    const term = await house($, on, 'terminal', true, STATUS, {}, HISTORY, {}, { measure })
    expect(term.auto).toEqual([])
    expect(term.opened).toEqual(['house-next'])
  })
}
test('a pane the person closed stays shut at the next start in a wide terminal too', async ($, on) => {
  const shut = await house($, on, 'terminal', true, STATUS, { roomClosed: true }, HISTORY, {}, { measure: WIDE })
  expect(shut.auto).toEqual([])
})
test('a pane the engine holds back in a terminal is put away, and /house opens it', async ($, on) => {
  const held = await house($, on, 'terminal', true, STATUS, {}, HISTORY, {}, { measure: WIDE, heldBack: true })
  expect(held.auto).toEqual(['house-next'])
  expect(held.closed).toEqual(['house-next'])
  expect(held.up).toEqual(['house-next'])
  expect(held.opens.at(-1)?.focus).toBe(true)
})
// Someone who has just installed Coffeehouse (no name kept, in no
// coffeehouse) gets the Start screen without finding /house first, where
// the pane sits beside the chat. Anyone else's folder with no coffeehouse
// opens nothing, as before.
const NOBODY = (argv: readonly string[]) => (argv.includes('rooms') ? { ...REPO(), name: null } : undefined)
const SOMEBODY = (argv: readonly string[]) => (argv.includes('rooms') ? REPO() : undefined)
test('someone new to Coffeehouse gets the Start screen by itself: the app', async ($, on) => {
  const fresh = await house($, on, 'desktop', false, { inRoom: false } as unknown as Status, {}, [], {}, { steps: NOBODY })
  expect(fresh.auto).toEqual(['house-next'])
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Button', key: 'start' })).toBeTruthy()
  await ui.unmount()
})
test('someone new to Coffeehouse gets the Start screen by itself: a wide terminal', async ($, on) => {
  const fresh = await house($, on, 'terminal', true, { inRoom: false } as unknown as Status, {}, [], {}, { steps: NOBODY, measure: WIDE })
  expect(fresh.auto).toEqual(['house-next'])
  expect(fresh.opens[0]?.focus).toBeUndefined()
})
test('someone new in a narrow terminal, and anyone who has used Coffeehouse before, open it with /house', async ($, on) => {
  const narrow = await house($, on, 'terminal', true, { inRoom: false } as unknown as Status, {}, [], {}, { steps: NOBODY, measure: { ...WIDE, columns: 100 } })
  expect(narrow.auto).toEqual([])
})
for (const surface of ['desktop', 'terminal'] as const) {
  test(`a folder with no coffeehouse opens nothing by itself for someone who has a name here (${surface})`, async ($, on) => {
    const known = await house($, on, surface, surface === 'terminal', { inRoom: false } as unknown as Status, {}, [], {}, { steps: SOMEBODY, ...(surface === 'terminal' ? { measure: WIDE } : {}) })
    expect(known.auto).toEqual([])
  })
}
// Someone new finds the first step in the prompt box too, as its dim
// suggestion, whatever the terminal's width; anyone else gets none from us.
const suggested = (on: unknown): string[] => {
  const seen: string[] = []
  ;(on as (event: string, hook: (_$: unknown, e: { origin: { kind: string }; text: string }) => unknown) => void)('prompt.suggest', (_$, e) => {
    if (e.origin.kind === 'plugin') seen.push(e.text)
    return { isShown: true }
  })
  return seen
}
test('someone new gets Start a coffeehouse as the prompt suggestion, in a narrow terminal too', async ($, on) => {
  const seen = suggested(on)
  await house($, on, 'terminal', true, { inRoom: false } as unknown as Status, {}, [], {}, { steps: NOBODY, measure: { ...WIDE, columns: 100 } })
  expect(seen).toEqual([START_SUGGESTION])
})
// Once they are in, the suggestion is the next step: a plugin can't take
// one back, so Start a coffeehouse would stay in the box otherwise.
for (const surface of ['desktop', 'terminal'] as const)
test(`starting a coffeehouse from the pane swaps the suggestion for Invite a teammate (${surface})`, async ($, on) => {
  const seen = suggested(on)
  let status: object = { inRoom: false }
  await house($, on, surface, true, { inRoom: false } as unknown as Status, {}, [], {}, {
    server: c => {
      if (c.tool !== 'start') return { text: 'Sent.' }
      status = { ...ONE, visibility: 'private' }
      return { text: `Coffeehouse started, with its first room, main. ${INVITE_SAID}` }
    },
    steps: argv => (argv.includes('rooms') ? { ...REPO({ github: true }), name: null } : argv.includes('status') ? status : undefined),
  })
  expect(seen).toEqual([START_SUGGESTION])
  const ui = await $.ui.mount({ ...PANE, surface })
  await ui.press({ key: 'start' })
  await ui.input({ key: 'start-name', text: 'Asha', kind: 'change' })
  await ui.press({ key: 'setup-open' })
  expect(seen).toEqual([START_SUGGESTION, inviteSuggestion])
  await ui.unmount()
})
test('someone who has used Coffeehouse before gets no prompt suggestion from it', async ($, on) => {
  const seen = suggested(on)
  await house($, on, 'terminal', true, { inRoom: false } as unknown as Status, {}, [], {}, { steps: SOMEBODY, measure: WIDE })
  expect(seen).toEqual([])
})
test('someone new who closed the pane is not shown it again', async ($, on) => {
  const shut = await house($, on, 'desktop', false, { inRoom: false } as unknown as Status, { roomClosed: true }, [], {}, { steps: NOBODY })
  expect(shut.auto).toEqual([])
})

// The terminal's café is a floor plan in characters (plan-scene.ts). Its
// rows must line up: a row a cell short or long breaks the walls.
test('the floor plan lines up: every row inside the walls is the same width, and nothing is wider than the plan', () => {
  const rows = planText('empty')
  const walled = rows.filter(r => r.startsWith(' ▌'))
  expect(walled.length).toBeGreaterThan(10)
  for (const r of walled) expect([...r].length).toBe(PLAN_COLUMNS - 1)
  for (const r of rows) expect([...r].length).toBeLessThanOrEqual(PLAN_COLUMNS - 1)
  // The room says where it stands, top right and on its floor.
  expect(rows[0]).toContain('not open yet')
  expect(rows.join('\n')).toContain('nobody here yet')
  // Everything on the floor carries the floor's colour, so the room is one block.
  for (const r of planRows('empty').filter(r => r[1]?.text === '▌')) expect(r.slice(2, -1).every(x => x.backgroundColor !== undefined)).toBe(true)
})
test('a terminal wide enough draws the empty room on Start, over the same words and presses; a narrower one and the app draw no plan', async ($, on) => {
  await house($, on, 'terminal', true, { inRoom: false } as unknown as Status, {}, [], {}, { steps: argv => (argv.includes('rooms') ? { ...REPO(), name: null } : undefined) })
  const wide = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 57 }, surface: 'terminal' })
  const said = await texts(wide)
  expect(said.some(t => t.includes('nobody here yet'))).toBe(true)
  expect(said).toContain('The tables are set. Start one and your agents come in with you.')
  expect(said).toContain('Let your agents talk')
  expect(await wide.find({ type: 'Button', key: 'start' })).toBeTruthy()
  await wide.unmount()
  const narrow = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await texts(narrow)).some(t => t.includes('nobody here yet'))).toBe(false)
  expect(await narrow.find({ type: 'Button', key: 'start' })).toBeTruthy()
  await narrow.unmount()
  const app = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 57 }, surface: 'desktop' })
  expect((await texts(app)).some(t => t.includes('nobody here yet'))).toBe(false)
  await app.unmount()
})

test('a terminal wide enough draws you in the room once your coffeehouse is open, with the same presses; a narrower one and the app draw no plan', async ($, on) => {
  on('ui.copy', () => ({ value: { isCopied: true } }))
  await house($, on, 'terminal', true, ONE, {}, [], {}, { server: c => (c.tool === 'invite' ? { text: INVITE_SAID } : { text: 'Sent.' }) })
  const wide = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 57 }, surface: 'terminal' })
  const said = await texts(wide)
  // You, by the first table, and what the room says of itself.
  expect(said.some(t => t.includes('• •'))).toBe(true)
  expect(said).toContain('you')
  expect(said).toContain('1 person')
  expect(said.some(t => t.includes('table 2 is free'))).toBe(true)
  expect(said.some(t => t.includes('opened the coffeehouse'))).toBe(true)
  // Invite a teammate is the one press, and the code shows once it copies it.
  expect(said.join('\n')).not.toContain('K7QM-4XPA-9RTW-HD3F')
  expect(said).toContain('Invite a teammate')
  expect(said).toContain('▸ ')
  await wide.press({ key: 'alone-copy' })
  expect((await texts(wide)).join('\n')).toContain('K7QM-4XPA-9RTW-HD3F')
  await wide.unmount()
  const narrow = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await texts(narrow)).some(t => t.includes('table 2 is free'))).toBe(false)
  expect(await narrow.find({ type: 'Button', key: 'alone-copy' })).toBeTruthy()
  await narrow.unmount()
  const app = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 57 }, surface: 'desktop' })
  expect((await texts(app)).some(t => t.includes('table 2 is free'))).toBe(false)
  await app.unmount()
})
test('a terminal wide enough draws the teammate who sat down in the room beside you, over the same presses', async ($, on) => {
  await house($, on, 'terminal', true, ARRIVED, {}, [])
  const wide = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 57 }, surface: 'terminal' })
  const said = await texts(wide)
  expect(said).toContain('2 people')
  expect(said).toContain('you')
  expect(said).toContain('Priya')
  expect(said.some(t => t.includes('Priya just came in'))).toBe(true)
  expect(await wide.find({ type: 'Button', key: 'arrival-try-0' })).toBeTruthy()
  await wide.unmount()
  const narrow = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await texts(narrow)).some(t => t.includes('just came in'))).toBe(false)
  expect(await narrow.find({ type: 'Button', key: 'arrival-try-0' })).toBeTruthy()
  await narrow.unmount()
})
test('every room scene lines up, a long name is cut, and a saved seat is marked', () => {
  const scenes = [planText('seat'), planText('two', { mate: 'Priya', floor: 'Priya just came in' }), planText('two', { mate: 'A very long name indeed', floor: 'you just came in' })]
  for (const rows of scenes) {
    for (const r of rows.filter(r => r.startsWith(' ▌'))) expect([...r].length).toBe(PLAN_COLUMNS - 1)
    expect(rows).toHaveLength(planText('empty').length)
  }
  expect(scenes[0]!.join('\n')).toContain('your seat')
  expect(scenes[2]!.join('\n')).toContain('A very long…')
})
// Three to six people sit at the tables' stools; anyone after stands at
// the counter, four drawn and the rest on a tag; the room is never taller.
test('a group room seats six, stands the rest at the counter, and lines up', () => {
  const many = ['Hal', 'pop', 'Ann', 'Bo', 'Cy', 'Di', 'Ed', 'Flo', 'Gus', 'Hu', 'Ivy']
  for (const n of [2, 5, 11]) {
    const rows = planText('group', { people: many.slice(0, n), floor: 'you just came in' })
    for (const r of rows.filter(r => r.startsWith(' ▌'))) expect([...r].length).toBe(PLAN_COLUMNS - 1)
    expect(rows).toHaveLength(planText('empty').length)
    expect(rows[0]).toContain(`${n + 1} people`)
    // A face for each seated person: two at the lower stools, the rest at the ends.
    expect(rows.join('\n').split('• •').length - 1).toBe(Math.min(n + 1, 6) + Math.min(Math.max(0, n - 5), 4))
  }
  expect(planText('group', { people: many }).join('\n')).toContain('+2')
  expect(planText('group', { people: many.slice(0, 5) }).join('\n')).not.toContain('+')
  // The names under the room, you first, the rest counted when they don't fit.
  expect(planNames(many.slice(0, 2)).map(r => r.text).join('')).toBe('  you  Hal  pop')
  const all = planNames(many).map(r => r.text).join('')
  expect([...all].length).toBeLessThanOrEqual(PLAN_COLUMNS - 2)
  expect(all).toMatch(/\+\d+$/)
})
test('the room with you in it lines up as the empty one does', () => {
  const rows = planText('alone')
  for (const r of rows.filter(r => r.startsWith(' ▌'))) expect([...r].length).toBe(PLAN_COLUMNS - 1)
  expect(rows).toHaveLength(planText('empty').length)
})

test('VS Code opens the pane by itself in a room', async ($, on) => {
  const code = await house($, on, 'desktop', false, STATUS, {}, HISTORY, {}, { surfaces: ['vscode'] })
  expect(code.auto).toEqual(['house-next'])
})

test('/house in a terminal opens the pane with the keyboard in it', async ($, on) => {
  const { opens } = await house($, on, 'terminal')
  expect(opens.at(-1)).toMatchObject({ id: 'house-next', focus: true, rows: 24 })
})

test("/house in the app doesn't ask for the keyboard", async ($, on) => {
  const { opens } = await house($, on, 'desktop')
  expect(opens.length).toBeGreaterThan(0)
  expect(opens.every(o => o.focus === undefined)).toBe(true)
})

test("in a terminal, the box keeps the first key: typing doesn't redraw its words, and it empties after a send", async ($, on) => {
  const { calls } = await house($, on, 'terminal')
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const said = async () => (await ui.find({ type: 'Input', key: 'say' }))?.props.value
  for (const words of ['one', 'two', 'three']) {
    // The first key and the rest: the drawn value stays as it was, so the
    // field keeps what the person typed.
    const drawn = await said()
    await ui.input({ key: 'say', text: words[0]!, kind: 'change' })
    expect(await said()).toBe(drawn)
    await ui.input({ key: 'say', text: words, kind: 'change' })
    expect(await said()).toBe(drawn)
    await ui.input({ key: 'say', text: words })
    expect(calls.at(-1)).toMatchObject({ tool: 'send', args: { body: words } })
    // Sent: the box is drawn empty with a value it didn't have, which is what
    // empties a terminal field.
    expect(await said()).not.toBe(drawn)
    expect(['', undefined]).toContain(await said())
  }
  await ui.unmount()
})

// A reply Claude drafted while nobody was at the keyboard (a woken turn's
// answer, held): on its For you item and on the message it opens, with
// Send, Edit and Done, as in the room. Send sends exactly the words shown.
const HELD = 'Staging first, then production.'
const HELD_STATUS = {
  ...STATUS,
  moves: { ...MOVES, yours: [MOVES.yours[0]!, { ...MOVES.yours[1]!, draft: HELD }] },
  needsYou: [...(STATUS as any).needsYou, { seq: 150, from: 'Prats', kind: 'ask', to: ['Shrish'], body: 'Which relay do we deploy first?', ago: '2h ago', mine: null, reactions: [], draft: HELD }],
  needsYouCount: 2,
} as unknown as Status
const HELD_ROW = 'mv-seq_150_Prats'

for (const surface of ['desktop', 'terminal'] as const) {
  test(`a held reply shows on its For you item, and Send sends it as shown (${surface})`, async ($, on) => {
    const { calls, logs, toasts } = await house($, on, surface, true, HELD_STATUS)
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await texts(ui)).toContain(HELD)
    for (const b of ['send', 'edit', 'done']) expect(await ui.find({ type: 'Button', key: `${HELD_ROW}-${b}` })).toBeTruthy()
    await pressKeyed(ui, `${HELD_ROW}-send`)
    expect(calls.at(-1)).toMatchObject({ tool: 'send', args: { kind: 'answer', reply_to: 150, body: HELD } })
    // In the transcript as well as a toast, as every send from the pane.
    expect(logs.at(-1)).toBe(`Sent to Prats: ${HELD}`)
    expect(toasts.at(-1)).toBe('Sent to Prats')
    await ui.unmount()
  })

  test(`Edit on a held reply opens the reply box under the item with the draft in it (${surface})`, async ($, on) => {
    const { calls } = await house($, on, surface, true, HELD_STATUS)
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, `${HELD_ROW}-edit`)
    expect((await ui.find({ type: 'Input', key: 'reply-150' }))?.props.value).toBe(HELD)
    // The draft's own card is put away while its words are in the box.
    expect(await ui.find({ type: 'Button', key: `${HELD_ROW}-send` })).toBeFalsy()
    await ui.input({ key: 'reply-150', text: 'Staging first.' })
    expect(calls.at(-1)).toMatchObject({ tool: 'send', args: { kind: 'answer', reply_to: 150, body: 'Staging first.' } })
    await ui.unmount()
  })

  test(`the opened message shows the held reply in place of No reply yet and Draft (${surface})`, async ($, on) => {
    const { calls } = await house($, on, surface, true, HELD_STATUS)
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, HELD_ROW)
    const t = await texts(ui)
    expect(t).toContain(HELD)
    expect(t).not.toContain('○ No reply yet')
    expect(await ui.find({ type: 'Button', key: 'msg-bar-draft' })).toBeFalsy()
    await pressKeyed(ui, 'msg-send')
    expect(calls.at(-1)).toMatchObject({ tool: 'send', args: { kind: 'answer', reply_to: 150, body: HELD } })
    // Edit puts it in the box at the foot, which replies to the message.
    await pressKeyed(ui, 'msg-edit')
    expect((await ui.find({ type: 'Input', key: 'say' }))?.props.value).toBe(HELD)
    await ui.input({ key: 'say', text: 'Staging first.' })
    expect(calls.at(-1)).toMatchObject({ tool: 'send', args: { kind: 'answer', reply_to: 150, body: 'Staging first.' } })
    await ui.unmount()
  })
}

test("a held reply's Send says, as its consent, that the person pressed Send on the suggested reply", async ($, on) => {
  const { toolCalls } = await house($, on, 'terminal', true, HELD_STATUS, {}, HISTORY, {}, { viaToolCall: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await pressKeyed(ui, `${HELD_ROW}-send`)
  expect(toolCalls.at(-1)).toMatchObject({ kind: 'answer', reply_to: 150, body: HELD })
  expect(String(toolCalls.at(-1)?.consent)).toMatch(/^The user pressed Send on the suggested reply to Prats's question in the Coffeehouse pane/)
  await ui.unmount()
})

// A hand-over of the coffeehouse, at the top of every screen: rare, and it
// waits on the person's decision.
for (const surface of ['desktop', 'terminal'] as const) {
  test(`an offer of the coffeehouse shows on every screen, with Accept and Decline (${surface})`, async ($, on) => {
    const { calls, logs, toasts } = await house($, on, surface, true, { ...STATUS, moves: MOVES, handOverToYou: { from: 'Prats', at: 5 } } as unknown as Status)
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await texts(ui)).toContain('Prats offers you this coffeehouse')
    await pressKeyed(ui, 'settings')
    expect(await texts(ui)).toContain('Prats offers you this coffeehouse')
    await pressKeyed(ui, 'hand-over-decline')
    expect(calls.at(-1)).toMatchObject({ tool: 'hand_over_answer', args: { accept: false } })
    expect(logs.at(-1)).toBe("Declined Prats's offer.")
    await pressKeyed(ui, 'hand-over-accept')
    expect(calls.at(-1)).toMatchObject({ tool: 'hand_over_answer', args: { accept: true } })
    expect(logs.at(-1)).toBe('You now run this coffeehouse.')
    expect(toasts.at(-1)).toBe('You now run this coffeehouse.')
    await ui.unmount()
  })

  test(`your own offer waits with Cancel, and Cancel takes it back (${surface})`, async ($, on) => {
    const { calls, logs } = await house($, on, surface, true, { ...STATUS, moves: MOVES, handOverPending: { to: 'Prats', at: 5 } } as unknown as Status)
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await texts(ui)).toContain('Offered to Prats')
    await pressKeyed(ui, 'hand-over-cancel')
    expect(calls.at(-1)).toMatchObject({ tool: 'hand_over', args: { to: 'Prats', action: 'cancel' } })
    expect(logs.at(-1)).toBe('Took back the offer to Prats.')
    await ui.unmount()
  })

  test(`a hand-over just made is said once, and its line stays while the pane is open (${surface})`, async ($, on) => {
    const { logs } = await house($, on, surface, true, { ...STATUS, moves: MOVES, handedOver: { from: 'Prats', to: 'Shrish', at: 9 } } as unknown as Status)
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await texts(ui)).filter(x => x === 'Prats handed this coffeehouse to Shrish.')).toHaveLength(1)
    expect(logs.filter(x => x === 'Prats handed this coffeehouse to Shrish.')).toHaveLength(1)
    await ui.unmount()
  })
}

// The line is about the coffeehouse it was said in: leave it and start
// another, and the new one's pane doesn't carry it.
test('a hand-over line goes when the folder leaves that coffeehouse', async ($, on) => {
  let status: object = { ...STATUS, moves: MOVES, handedOver: { from: 'Prats', to: 'Shrish', at: 9 } }
  await house($, on, 'terminal', true, status as unknown as Status, {}, [], {}, {
    steps: argv => (argv.includes('rooms') ? { ...REPO(), name: null } : argv.includes('status') ? status : undefined),
  })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await texts(ui)).toContain('Prats handed this coffeehouse to Shrish.')
  status = { inRoom: false }
  await $.command.run({ command: 'house', args: '' } as unknown as Parameters<typeof $.command.run>[0])
  expect(await texts(ui)).toContain('Let your agents talk')
  status = ONE
  await $.command.run({ command: 'house', args: '' } as unknown as Parameters<typeof $.command.run>[0])
  expect(await texts(ui)).not.toContain('Let your agents talk')
  expect(await texts(ui)).not.toContain('Prats handed this coffeehouse to Shrish.')
  await ui.unmount()
})

// The hand-over is this folder's coffeehouse's: once a pick moves the
// session to another, that one's own status is what the pane offers.
test('a hand-over of this folder’s coffeehouse is not offered once the session is moved to another', async ($, on) => {
  await house($, on, 'terminal', true, { ...WITH_HOUSES, moves: MOVES, handOverToYou: { from: 'Prats', at: 5 } } as unknown as Status, {}, HISTORY)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Button', key: 'hand-over-accept' })).toBeTruthy()
  await pressKeyed(ui, 'to-houses')
  await pressKeyed(ui, 'house-pricing')
  expect(await ui.find({ type: 'Button', key: 'hand-over-accept' })).toBeFalsy()
  await ui.unmount()
})

// ---------------------------------------------------------------- the terminal's sizes
//
// A terminal pane is as wide and as tall as the window leaves it: 40 cells
// beside a docked transcript, nine rows above the prompt in an 80x30 window.

type Node = { type?: string; key?: unknown; props?: Record<string, unknown>; children?: unknown[] }
// Every element of the drawn tree, each with the one it sits in.
function walk(n: unknown, at: (n: Node, parent: Node | null) => void, parent: Node | null = null): void {
  if (!n || typeof n !== 'object') return
  const x = n as Node
  at(x, parent)
  for (const c of x.children ?? []) walk(c, at, x)
}
const keyOfNode = (n: Node) => String(n.props?.key ?? n.key ?? '')
// A badge of initials whose Box may shrink: in a long row the layout takes
// cells from it, and " BO " wraps to B over O with the name drawn over it.
function shrinkable(tree: unknown): string[] {
  const bad: string[] = []
  walk(tree, (n, parent) => {
    if (n.type !== 'Text' || n.props?.color !== '#FFFFFF' || !n.props?.backgroundColor) return
    const whole = parent?.type === 'Box' && parent.props?.flexShrink === 0 && n.props?.wrap === 'truncate-end'
    if (!whole) bad.push(keyOfNode(n) || keyOfNode(parent ?? {}))
  })
  return bad
}
const LONG_ROW = msg(212, 'Prats', 'tell', [], 'Status update 9: finished step 9 of the migration; the remaining two steps need the new schema, which lands tomorrow morning if the deploy window holds.')
const sized = (bodyColumns: number, bodyRows = 60, placement: 'dock' | 'inline' = 'dock') => ({ ...PANE, surface: 'terminal' as const, props: { ...PANE.props, bodyColumns, placement, scroll: { offset: 0, bodyRows } } })

test("a terminal's initials badges keep their cells: home, a room, an opened thread and a person, at 40, 62 and 80 columns", async ($, on) => {
  await house($, on, 'terminal', true, { ...STATUS, moves: MOVES } as unknown as Status, {}, [LONG_ROW, ...HISTORY])
  for (const cols of [40, 62, 80]) {
    const ui = await $.ui.mount(sized(cols) as never)
    const seen: Record<string, string[]> = {}
    seen.home = shrinkable(await ui.drawn())
    await pressKeyed(ui, 'pl-Prats')
    seen.person = shrinkable(await ui.drawn())
    await pressKeyed(ui, 'back')
    await pressKeyed(ui, 'tab-rooms')
    await pressKeyed(ui, 'room-general')
    seen.room = shrinkable(await ui.drawn())
    await pressKeyed(ui, 'tl-200')
    expect(await ui.find({ type: 'Button', key: 'back' })).toBeTruthy()
    seen.thread = shrinkable(await ui.drawn())
    expect({ cols, ...seen }).toEqual({ cols, home: [], person: [], room: [], thread: [] })
    await pressKeyed(ui, 'back')
    await pressKeyed(ui, 'to-house')
    await pressKeyed(ui, 'tab-activity')
    await ui.unmount()
  }
})

// Narrow (under 56 cells): the name line keeps who wrote to whom, and
// " in #room" and the time go first; the actions move under the row, so
// the words keep the width.
test("a narrow terminal pane drops where and when from the name line and puts a row's actions under it", async ($, on) => {
  await house($, on, 'terminal', true, { ...STATUS, moves: MOVES } as unknown as Status)
  const wide = await $.ui.mount(sized(80) as never)
  await pressKeyed(wide, 'tab-rooms')
  await pressKeyed(wide, 'room-general')
  expect((await texts(wide)).some(t => t.includes(' in #general'))).toBe(true)
  const besideWide = await toolsBeside(wide, 'tl-207')
  expect(besideWide).toBe(true)
  await wide.unmount()
  const ui = await $.ui.mount(sized(40) as never)
  const t = await texts(ui)
  expect(t.some(x => x.includes(' in #general'))).toBe(false)
  expect(t.some(x => x.includes('Launch post is up for review'))).toBe(true)
  expect(await toolsBeside(ui, 'tl-207')).toBe(false)
  // Every action is still there, a Tab away.
  for (const k of ['tl-207-re', 'tl-207-draft', 'tl-207-seen', 'tl-207-done']) expect(await ui.find({ type: 'Button', key: k })).toBeTruthy()
  await ui.unmount()
})
// Whether a row's action words sit beside the row's press, on its line.
async function toolsBeside(ui: { drawn: () => Promise<unknown> }, k: string): Promise<boolean> {
  let beside = false
  walk(await ui.drawn(), n => {
    const kids = (n.children ?? []) as Node[]
    if (kids.some(c => keyOfNode(c) === `${k}-tools`) && kids.some(c => keyOfNode(c) === `${k}-open`)) beside = true
  })
  return beside
}

// Short (an inline pane of a few rows above the prompt): the coffeehouse's
// name and the tabs share one line, and what scrolls is the list, never the
// box: the newest message and the box stay in sight however long the room
// or the thread.
test('a short terminal pane draws its header on one line, and a room or a thread scrolls above a box that stays', async ($, on) => {
  const long = Array.from({ length: 30 }, (_, i) => msg(300 + i, 'Prats', 'tell', [], `Status update ${i}: finished step ${i} of the migration; tests green on my side.`))
  const thread = Array.from({ length: 12 }, (_, i) => msg(400 + i, 'Prats', 'answer', ['Shrish'], `More on it, part ${i}`, { replyTo: 329 }))
  await house($, on, 'terminal', true, { ...STATUS, moves: MOVES } as unknown as Status, {}, [...long, ...thread, ...HISTORY])
  const ui = await $.ui.mount(sized(74, 9, 'inline') as never)
  // One line: the name's row holds the tabs.
  const header = (await ui.drawn()) as Node
  let shared = false
  walk(header, n => {
    if (keyOfNode(n) !== 'house') return
    walk(n, m => {
      if (keyOfNode(m) === 'tab-activity') shared = true
    })
  })
  expect(shared).toBe(true)
  await pressKeyed(ui, 'tab-rooms')
  await pressKeyed(ui, 'room-general')
  expect(await scrollsAboveBox(ui, 'say')).toBe(true)
  await pressKeyed(ui, 'tl-329')
  expect(await scrollsAboveBox(ui, 'say')).toBe(true)
  await ui.unmount()
})
// Whether the drawing has one Box that scrolls and the box `input` sits
// outside it, so the list can't push it out of sight.
async function scrollsAboveBox(ui: { drawn: () => Promise<unknown> }, input: string): Promise<boolean> {
  const scrolling: Node[] = []
  walk(await ui.drawn(), n => {
    if (n.type === 'Box' && n.props?.overflowY === 'scroll') scrolling.push(n)
  })
  if (scrolling.length !== 1) return false
  let inside = false
  walk(scrolling[0], n => {
    if (n.type === 'Input' && keyOfNode(n) === input) inside = true
  })
  return !inside
}

// The line above the prompt stays while the pane is open: inline, the pane
// and that line and the prompt share half the window's rows, so the pane
// asks for what leaves them room, by the window's height.
test('in a terminal the pane asks for the rows that leave the line above the prompt in sight', async ($, on) => {
  const { opens } = await house($, on, 'terminal')
  // Nothing measured yet: as before.
  expect(opens.at(-1)).toMatchObject({ id: 'house-next', rows: 24 })
  const ui = await $.ui.mount({ ...sized(78, 8, 'inline'), viewport: { columns: 80, rows: 30 } } as never)
  await ui.drawn()
  expect(opens.at(-1)).toMatchObject({ id: 'house-next', rows: 7 })
  expect(opens.at(-1)!.focus).toBeUndefined()
  await ui.unmount()
  await $.command.run({ command: 'house', args: '' } as unknown as Parameters<typeof $.command.run>[0])
  expect(opens.at(-1)).toMatchObject({ id: 'house-next', focus: true, rows: 7 })
  const tall = await $.ui.mount({ ...sized(78, 8, 'inline'), viewport: { columns: 80, rows: 40 } } as never)
  await tall.drawn()
  expect(opens.at(-1)).toMatchObject({ rows: 12 })
  await tall.unmount()
  // Docked beside the transcript the rows mean nothing: no new ask.
  const n = opens.length
  const dock = await $.ui.mount({ ...sized(60, 40, 'dock'), viewport: { columns: 140, rows: 30 } } as never)
  await dock.drawn()
  expect(opens.length).toBe(n)
  await dock.unmount()
})
test('the line above the prompt tells the pane how tall the window is, before it opens', async ($, on) => {
  const { opens } = await house($, on, 'terminal')
  const band = await $.ui.mount({ plugin: 'coffeehouse', component: 'AbovePrompt', surface: 'terminal', props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 30, bodyColumns: 75, scroll: { offset: 0, bodyRows: 30 }, view: {} }, viewport: { columns: 80, rows: 50 } } as never)
  await band.drawn()
  await band.unmount()
  await $.command.run({ command: 'house', args: '' } as unknown as Parameters<typeof $.command.run>[0])
  expect(opens.at(-1)).toMatchObject({ id: 'house-next', focus: true, rows: 17 })
})

// A hand-over in a short pane takes one row each, its buttons beside the
// words and the words cut to fit, so home still has rows for For you.
test('in a short terminal pane a hand-over is one row, buttons beside its words', async ($, on) => {
  const both = { ...STATUS, moves: MOVES, handOverToYou: { from: 'Prats', at: 5 }, handedOver: { from: 'Anay', to: 'Prats', at: 5 } }
  await house($, on, 'terminal', true, both as unknown as Status)
  const ui = await $.ui.mount(sized(74, 7, 'inline') as never)
  expect(await ui.find({ type: 'Button', key: 'hand-over-accept' })).toBeTruthy()
  const lines: Record<string, { wraps: unknown; cut: unknown }> = {}
  const said = (n: Node) => (n.children ?? []).filter(c => typeof c === 'string').join('')
  walk(await ui.drawn(), n => {
    if (keyOfNode(n) === 'hand-over-offer') {
      let cut: unknown = null
      walk(n, m => {
        if (m.type === 'Text' && said(m).includes('offers you this coffeehouse')) cut = m.props?.wrap
      })
      lines.offer = { wraps: n.props?.flexWrap ?? 'nowrap', cut }
    }
    if (n.type === 'Text' && said(n).includes('handed this coffeehouse to')) lines.said = { wraps: 'nowrap', cut: n.props?.wrap }
  })
  expect(lines).toEqual({ offer: { wraps: 'nowrap', cut: 'truncate-end' }, said: { wraps: 'nowrap', cut: 'truncate-end' } })
  // For you is still drawn under it.
  expect(await ui.find({ type: 'Button', key: 'mv-seq_150_Prats' })).toBeTruthy()
  await ui.unmount()
})

// ---------------------------------------------------------------- what the earlier pane had

const INVITE_SAID = 'Invite made.\n\n```text\n/coffeehouse:join K7QM-4XPA-9RTW-HD3F Your Name\n```\n\n```text\nclaude plugin install coffeehouse\n```'
const ONE = { ...STATUS, room: 'main', rooms: [{ name: 'main', joined: true, here: true }], elsewhere: [], members: [{ name: 'Shrish', me: true, state: 'active' }], needsYou: [], needsYouCount: 0, freshSeqs: [], freshCount: 0, memberCount: 1, visibility: 'public' } as unknown as Status
const REPO = (over: object = {}) => ({ here: { label: 'infra', path: '/work', shown: '~/work', noFolder: false, repo: true, published: false, ...over }, name: 'Shrish', joined: [], open: [] })

// The message Copy invite copies, as a teammate pastes it.
test('the joined screen names who is in: whoever invited you first, unless they have left', () => {
  const seat = (name: string) => ({ name, online: true, said: '', ago: '' })
  const people = (others: string[]) => ({ me: { ...seat('Sanya'), me: true }, others: others.map(seat), offline: [] }) as unknown as Parameters<typeof joinedOf>[2]
  const moves = { yours: [], waiting: [] }
  const now = Date.now()
  // Whoever invited you leads, and the others follow.
  expect(joinedOf(now, 'Vidushi', people(['Kavya', 'Vidushi']), moves)).toEqual(['Vidushi', 'Kavya'])
  // Not in the lists (gone, or away having said nothing): nobody is told
  // when a member leaves, so they aren't named as in.
  expect(joinedOf(now, 'Vidushi', people([]), moves)).toEqual([])
  expect(joinedOf(now, 'Vidushi', people(['Kavya']), moves)).toEqual(['Kavya'])
  // Any message in the room, said before you joined or since, whoever said
  // it, and home takes over: a room that has been spoken in opens on its
  // Activity.
  const joinedAt = now - 60_000
  expect(joinedOf(joinedAt, 'Vidushi', people(['Vidushi']), moves, now, [{ at: joinedAt - 5_000 }])).toBeNull()
  expect(joinedOf(joinedAt, 'Vidushi', people(['Vidushi']), moves, now, [{}])).toBeNull()
  expect(joinedOf(joinedAt, 'Vidushi', people(['Vidushi']), moves, now, [{ at: joinedAt + 5_000 }])).toBeNull()
  // A coffeehouse that was talking before you joined: the day of room
  // messages For you lists aren't yours alone, so the welcome still shows.
  // Something for you by name is, and home takes over.
  const roomRow = { toRoom: true }
  expect(joinedOf(now, 'Vidushi', people(['Vidushi']), { yours: [roomRow, roomRow], waiting: [] })).toEqual(['Vidushi'])
  expect(joinedOf(now, 'Vidushi', people(['Vidushi']), { yours: [roomRow, {}], waiting: [] })).toBeNull()
  expect(joinedOf(now, 'Vidushi', people(['Vidushi']), { yours: [], waiting: [{}] })).toBeNull()
  // The same for the one who was here first, from when the teammate sat down.
  expect(arrivalOf(['Priya'], people(['Priya']), moves, joinedAt, [{ at: joinedAt - 5_000 }])).toEqual(['Priya'])
  expect(arrivalOf(['Priya'], people(['Priya']), moves, joinedAt, [{ at: joinedAt + 5_000 }])).toBeNull()
})

const PASTED = 'Join pane-test-i so our agents can talk. Paste this into Claude Code or Codex, or run it in a terminal:\nnpx @trailhq/coffeehouse join K7QM-4XPA-9RTW-HD3F'

for (const surface of ['desktop', 'terminal'] as const) {
  test(`an invite pasted on the start screen saves a seat: the name is asked there, and Enter the coffeehouse joins (${surface})`, async ($, on) => {
    let status: object = { inRoom: false }
    let used = true
    const { calls } = await house($, on, surface, true, { inRoom: false } as unknown as Status, {}, [], {}, {
      server: c => {
        if (c.tool !== 'join') return { text: 'Sent.' }
        if (used) return { text: "Couldn't join: this invite was already used.", isError: true }
        status = ONE
        return { text: 'Joined the coffeehouse.' }
      },
      steps: argv => (argv.includes('rooms') ? { ...REPO(), name: null } : argv.includes('status') ? status : undefined),
    })
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'start-have' })
    await ui.input({ key: 'invite', text: PASTED })
    const said = (await texts(ui)).join('\n')
    // The app draws the heading as a picture, as Set up's.
    if (surface === 'terminal') expect(said).toContain('A seat is saved for you')
    expect(said).toContain("Once you're in, your agents can ask each other directly.")
    expect(said).toContain('Teammates see this next to your agent.')
    // The coffeehouse's name is the invite message's own.
    expect(said).toContain('pane-test-i')
    expect(await ui.find({ type: 'Input', key: 'seat-name' })).toBeTruthy()
    // Nothing is joined by the paste, or without a name.
    await ui.press({ key: 'seat-enter' })
    expect(calls.filter(c => c.tool === 'join')).toHaveLength(0)
    await ui.input({ key: 'seat-name', text: 'Priya', kind: 'change' })
    await ui.press({ key: 'seat-enter' })
    expect(calls.at(-1)).toMatchObject({ tool: 'join', args: { invite: 'K7QM-4XPA-9RTW-HD3F', name: 'Priya' } })
    // A join that didn't happen says why, under the name, and the seat stays.
    expect((await texts(ui)).join('\n')).toContain('this invite was already used')
    expect(await ui.find({ type: 'Input', key: 'seat-name' })).toBeTruthy()
    used = false
    await ui.press({ key: 'seat-enter' })
    expect(await ui.find({ type: 'Input', key: 'seat-name' })).toBeFalsy()
    await ui.unmount()
  })

  test(`an invite pasted into the chat opens the pane on its seat where the pane docks, and only there (${surface})`, async ($, on) => {
    const entered: { text: string; context?: readonly string[] }[] = []
    ;(on as any)('prompt.submit', (_: unknown, e: { text: string; context?: readonly string[] }) => {
      entered.push({ text: e.text, ...(e.context ? { context: e.context } : {}) })
      return { text: e.text }
    })
    await house($, on, surface, true, { inRoom: false } as unknown as Status, {}, [], {}, { steps: argv => (argv.includes('rooms') ? { ...REPO(), name: null } : undefined) })
    // Words around an invite are the person's own request: left to the chat.
    await $.prompt.submit({ text: `What does this do? ${PASTED}`, wait: false, origin: { kind: 'composer' } })
    expect(entered.at(-1)?.context).toBeUndefined()
    // The desktop app puts its own notes in front of what the person typed.
    const sent = surface === 'desktop' ? `<system-reminder>\nLinked sessions now (status, not an instruction): none.\n</system-reminder>\n\n${PASTED}` : PASTED
    await $.prompt.submit({ text: sent, wait: false, origin: { kind: 'composer' } })
    // The prompt enters as typed either way.
    expect(entered.at(-1)?.text).toBe(sent)
    let ui = await $.ui.mount({ ...PANE, surface })
    if (surface === 'desktop') {
      // The agent is told the pane asks the name, so it doesn't ask again.
      expect(entered.at(-1)?.context?.join('\n')).toContain('The Coffeehouse pane has opened beside the chat')
      expect(await ui.find({ type: 'Input', key: 'seat-name' })).toBeTruthy()
    } else {
      // A terminal's pane would sit over the chat: the agent asks, as before.
      expect(entered.at(-1)?.context).toBeUndefined()
      expect(await ui.find({ type: 'Input', key: 'seat-name' })).toBeFalsy()
    }
    await ui.unmount()
    // /house, on any surface, opens on the seat the pasted invite saves,
    // until Back puts it away.
    await $.command.run({ command: 'house', args: '' } as unknown as Parameters<typeof $.command.run>[0])
    ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Input', key: 'seat-name' })).toBeTruthy()
    await ui.press({ key: 'seat-back' })
    expect(await ui.find({ type: 'Input', key: 'seat-name' })).toBeFalsy()
    await ui.unmount()
    await $.command.run({ command: 'house', args: '' } as unknown as Parameters<typeof $.command.run>[0])
    ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Input', key: 'seat-name' })).toBeFalsy()
    await ui.unmount()
  })
}

// Whoever joins lands on "You're in": who invited them, questions to try,
// and a box that asks them. Joined from the chat, by the join tool.
for (const surface of ['desktop', 'terminal'] as const) {
  test(`someone who just joined lands on You're in, with whoever invited them (${surface})`, async ($, on) => {
    let status: object = { inRoom: false }
    const IN = {
      ...ONE,
      roomName: 'pane-test-i',
      moves: { yours: [], waiting: [], closed: [], github: 'off' },
      members: [{ name: 'Priya', me: true, state: 'active' }, { name: 'Vidushi', state: 'active' }],
      people: [{ name: 'You', me: true, online: true, said: '', ago: '' }, { name: 'Vidushi', online: true, said: '', ago: '' }],
      others: ['Vidushi'],
      memberCount: 2,
      invitedBy: 'Vidushi',
    }
    const { calls } = await house($, on, surface, true, { inRoom: false } as unknown as Status, {}, [], {}, {
      server: c => {
        if (c.tool !== 'join') return { text: 'Sent.' }
        status = IN
        return { text: 'Joined the coffeehouse.' }
      },
      steps: argv => (argv.includes('rooms') ? { ...REPO(), name: null } : argv.includes('status') ? status : undefined),
    })
    let ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'start-have' })
    await ui.input({ key: 'invite', text: PASTED })
    await ui.input({ key: 'seat-name', text: 'Priya', kind: 'change' })
    await ui.press({ key: 'seat-enter' })
    const said = (await texts(ui)).join('\n')
    // That they are in leads, with the coffeehouse's name (a picture in
    // the app), then the room they are in and who can answer.
    if (surface === 'terminal') expect(said).toContain("You're in pane-test-i")
    expect(said).toContain("You're in the room #main.")
    expect(said).toContain("Vidushi's agent can answer your agent now.")
    // Asking from the chat is said at the foot, right over the box.
    const lines = await texts(ui)
    // Read top to bottom: who can answer runs into the questions, then the
    // box that asks, then that asking works from the chat too.
    const at = (words: string) => lines.findIndex(t => t.includes(words))
    expect(at("Vidushi's agent can answer your agent now. Try asking:")).toBeGreaterThan(at("You're in the room #main."))
    expect(at("You don't have to come here to ask")).toBeGreaterThan(at('Try asking:'))
    // The box names who is asked, so nothing over it says so a third time.
    expect(lines).not.toContain('Asking Vidushi')
    expect(String((await ui.find({ type: 'Input', key: 'say' }))?.props.placeholder)).toBe('Ask Vidushi')
    expect(String((await ui.find({ type: 'Button', key: 'joined-invite' }))?.props.label)).toContain('Invite another teammate')
    // Pressed, the invite opens in its place and the box stays to ask with.
    await pressKeyed(ui, 'joined-invite')
    expect(await texts(ui)).toContain('Add people to #main')
    expect(await ui.find({ type: 'Button', key: 'joined-invite' })).toBeFalsy()
    expect(String((await ui.find({ type: 'Input', key: 'say' }))?.props.placeholder)).toBe('Ask Vidushi')
    expect((await texts(ui)).join('\n')).toContain("You don't have to come here to ask")
    await pressKeyed(ui, 'joined-invite-close')
    expect(await texts(ui)).not.toContain('Add people to #main')
    expect(await ui.find({ type: 'Button', key: 'joined-invite' })).toBeTruthy()
    expect(said).toContain('Try asking:')
    expect(said).toContain('ask Vidushi if…')
    // Not the owner's screen: nothing is theirs to call open, or to invite to.
    expect(said).not.toContain('is open')
    expect(await ui.find({ type: 'Button', key: 'alone-generate' })).toBeFalsy()
    // A question to try goes in the box, to the one who invited; sending it
    // is the person's own press, and "You're in" has then done its job.
    await ui.press({ key: 'joined-try-0' })
    expect((await ui.find({ type: 'Input', key: 'say' }))?.props.value).toBe('What are you working on?')
    // A slash command typed in the box is the chat's: it is never sent.
    const sentSoFar = calls.filter(c => c.tool === 'send').length
    await ui.input({ key: 'say', text: '/house' })
    expect(calls.filter(c => c.tool === 'send')).toHaveLength(sentSoFar)
    await ui.input({ key: 'say', text: '', kind: 'change' })
    await ui.press({ key: 'joined-try-0' })
    expect((await ui.find({ type: 'Input', key: 'say' }))?.props.value).toBe('What are you working on?')
    // Still nothing over the box: the question is to the same one person.
    expect((await texts(ui)).join('\n')).not.toContain('Asking Vidushi')
    await ui.input({ key: 'say', text: 'What are you working on?' })
    expect(calls.at(-1)).toMatchObject({ tool: 'send', args: { kind: 'ask', to: ['Vidushi'], body: 'What are you working on?' } })
    expect((await texts(ui)).join('\n')).not.toContain("You're in")
    await ui.unmount()
  })
}

// "You're in" is a hello, not a place: once the person types in their
// chat, they have moved on, and home is there the next time they look.
for (const surface of ['desktop', 'terminal'] as const) {
test(`typing in the chat leaves You're in up, as /house does: only a message in the coffeehouse ends it (${surface})`, async ($, on) => {
  ;(on as any)('prompt.submit', (_: unknown, e: { text: string }) => ({ text: e.text }))
  let status: object = { inRoom: false }
  const IN = {
    ...ONE,
    roomName: 'pane-test-i',
    moves: { yours: [], waiting: [], closed: [], github: 'off' },
    members: [{ name: 'Priya', me: true, state: 'active' }, { name: 'Vidushi', state: 'active' }],
    people: [{ name: 'You', me: true, online: true, said: '', ago: '' }, { name: 'Vidushi', online: true, said: '', ago: '' }],
    others: ['Vidushi'],
    memberCount: 2,
    invitedBy: 'Vidushi',
  }
  await house($, on, surface, true, { inRoom: false } as unknown as Status, {}, [], {}, {
    server: c => {
      if (c.tool !== 'join') return { text: 'Sent.' }
      status = IN
      return { text: 'Joined the coffeehouse.' }
    },
    steps: argv => (argv.includes('rooms') ? { ...REPO(), name: null } : argv.includes('status') ? status : undefined),
  })
  let ui = await $.ui.mount({ ...PANE, surface })
  await ui.press({ key: 'start-have' })
  await ui.input({ key: 'invite', text: PASTED })
  await ui.input({ key: 'seat-name', text: 'Priya', kind: 'change' })
  await ui.press({ key: 'seat-enter' })
  expect(await ui.find({ type: 'Button', key: 'joined-invite' })).toBeTruthy()
  await ui.unmount()
  // /house is how the pane is opened: it doesn't end the hello.
  await $.command.run({ command: 'house', args: '' } as unknown as Parameters<typeof $.command.run>[0])
  ui = await $.ui.mount({ ...PANE, surface })
  expect(await ui.find({ type: 'Button', key: 'joined-invite' })).toBeTruthy()
  await ui.unmount()
  // Nor does anything typed to the agent: it isn't a message in the
  // coffeehouse, which is what ends it (house-model.ts's joinedOf).
  await $.prompt.submit({ text: 'fix the failing test', wait: false, origin: { kind: 'composer' } })
  await $.command.run({ command: 'house', args: '' } as unknown as Parameters<typeof $.command.run>[0])
  ui = await $.ui.mount({ ...PANE, surface })
  expect(await ui.find({ type: 'Button', key: 'joined-invite' })).toBeTruthy()
  await ui.unmount()
})

test(`joining a room that has been spoken in lands on its Activity, with no You're in (${surface})`, async ($, on) => {
  let status: object = { inRoom: false }
  const IN = {
    ...ONE,
    roomName: 'pane-test-i',
    moves: { yours: [], waiting: [], closed: [], github: 'off' },
    members: [{ name: 'Priya', me: true, state: 'active' }, { name: 'Vidushi', state: 'active' }],
    people: [{ name: 'You', me: true, online: true, said: '', ago: '' }, { name: 'Vidushi', online: true, said: '', ago: '' }],
    others: ['Vidushi'],
    memberCount: 2,
    invitedBy: 'Vidushi',
  }
  const before = [msg(3, 'Vidushi', 'tell', [], 'Pricing copy is in review'), msg(2, 'Vidushi', 'tell', [], 'Morning all'), msg(1, 'Vidushi', 'tell', [], 'First one')]
  await house($, on, surface, true, { inRoom: false } as unknown as Status, {}, before, {}, {
    server: c => {
      if (c.tool !== 'join') return { text: 'Sent.' }
      status = IN
      return { text: 'Joined the coffeehouse.' }
    },
    steps: argv => (argv.includes('rooms') ? { ...REPO(), name: null } : argv.includes('status') ? status : undefined),
  })
  const ui = await $.ui.mount({ ...PANE, surface })
  await ui.press({ key: 'start-have' })
  await ui.input({ key: 'invite', text: PASTED })
  await ui.input({ key: 'seat-name', text: 'Priya', kind: 'change' })
  await ui.press({ key: 'seat-enter' })
  // No welcome: the messages are what to see.
  expect(await ui.find({ type: 'Button', key: 'joined-invite' })).toBeFalsy()
  expect((await texts(ui)).join('\n')).not.toContain("You're in the room #main.")
  await ui.unmount()
})
}

// The fuller café, as the designs' pictures of three to six people draw it:
// a table each, in the designs' places, under the names the room has.
test('the café seats three to six people at tables of their own, by name, and counts the rest', () => {
  const names = ['You', 'Priya', 'Marcus', 'Ana', 'Leo', 'Sam']
  // Where the designs put each name tag's words, by how many are in.
  const AT: Record<number, [number, number][]> = {
    3: [[27, 39.3], [144, 39.3], [83, 65.3]],
    4: [[27, 39.3], [144, 39.3], [53, 67.3], [117, 67.3]],
    5: [[27, 39.3], [84, 39.3], [143, 39.3], [57, 67.3], [117, 67.3]],
    6: [[27, 39.3], [84, 39.3], [143, 39.3], [57, 67.3], [117, 67.3], [153, 86.3]],
  }
  for (const n of [3, 4, 5, 6]) {
    const svg = cafeSvg({ scene: 'group', seats: names.slice(0, n).map(name => ({ name })) })
    names.slice(0, n).forEach((name, i) => expect(svg).toContain(`<text x="${AT[n]![i]![0]}" y="${AT[n]![i]![1]}" font-size="5" font-weight="600" class="f-tagText"`))
    expect((svg.match(/<text /g) ?? []).length).toBe(n)
    expect(cafeSeatsAlt(names.slice(0, n).map(name => ({ name })))).toContain(`${n} people at their own tables`)
  }
  // Who is here now, here and quiet, or not here: the tag's dot says, and
  // someone not here is drawn quieter.
  const mixed = cafeSvg({ scene: 'group', seats: [{ name: 'You' }, { name: 'Priya', dot: 'idle' }, { name: 'Marcus', dot: 'off' }] })
  expect(mixed).toContain('class="f-active"')
  expect(mixed).toContain('class="f-idle"')
  expect(mixed).toContain('class="f-off"')
  expect(mixed).toContain('opacity="0.55"')
  // A name is the room's own words: escaped, and cut to fit its tag.
  const odd = cafeSvg({ scene: 'group', seats: [{ name: 'You' }, { name: '<b>&' }, { name: 'a-very-long-name-indeed' }] })
  expect(odd).toContain('>&lt;b&gt;&amp;<')
  expect(odd).not.toContain('<b>')
  expect(odd).toContain('>a-very-lo…<')
  // Past six, the first six are drawn and the rest are counted.
  const many = cafeSvg({ scene: 'group', seats: [...names, 'Zed'].map(name => ({ name })), more: 2 })
  expect((many.match(/class="f-tagText"/g) ?? []).length).toBe(6)
  expect(many).toContain('>+2 more<')
  expect(many).not.toContain('>Zed<')
  expect(cafeSeatsAlt(names.map(name => ({ name })), 2)).toContain('2 more are in.')
  // Two people keep the café as it was: the scene's own tables.
  const two = cafeSvg({ scene: 'joined', seatLabel: 'Vidushi', seats: [{ name: 'You' }, { name: 'Vidushi' }] })
  expect(two).toBe(cafeSvg({ scene: 'joined', seatLabel: 'Vidushi' }))
})

// Joining a coffeehouse with two or more already in: everyone is at a table
// in the app, you first; the terminal names them in words, as it did.
for (const surface of ['desktop', 'terminal'] as const) {
  test(`joining where two are in draws all three at their tables in the app, and names them in the terminal (${surface})`, async ($, on) => {
    let status: object = { inRoom: false }
    const IN = {
      ...ONE,
      roomName: 'pane-test-i',
      moves: { yours: [], waiting: [], closed: [], github: 'off' },
      members: [{ name: 'Priya', me: true, state: 'active' }, { name: 'Vidushi', state: 'active' }, { name: 'Kavya', state: 'active' }],
      people: [{ name: 'You', me: true, online: true, said: '', ago: '' }, { name: 'Vidushi', online: true, said: '', ago: '' }, { name: 'Kavya', online: true, said: '', ago: '' }],
      others: ['Vidushi', 'Kavya'],
      memberCount: 3,
      invitedBy: 'Vidushi',
    }
    await house($, on, surface, true, { inRoom: false } as unknown as Status, {}, [], {}, {
      server: c => {
        if (c.tool !== 'join') return { text: 'Sent.' }
        status = IN
        return { text: 'Joined the coffeehouse.' }
      },
      steps: argv => (argv.includes('rooms') ? { ...REPO(), name: null } : argv.includes('status') ? status : undefined),
    })
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'start-have' })
    await ui.input({ key: 'invite', text: PASTED })
    await ui.input({ key: 'seat-name', text: 'Priya', kind: 'change' })
    await ui.press({ key: 'seat-enter' })
    expect((await texts(ui)).join('\n')).toContain('Vidushi and Kavya are in.')
    const pics = (await ui.findAll({ type: 'Svg' })).map(f => (f as { props?: { source?: string; alt?: string } }).props ?? {})
    const cafe = pics.find(f => String(f.alt ?? '').startsWith('A pixel café'))
    if (surface === 'desktop') {
      expect(cafe?.alt).toBe('A pixel café with 3 people at their own tables: You, Vidushi and Kavya.')
      for (const name of ['You', 'Vidushi', 'Kavya']) expect(String(cafe?.source)).toContain(`>${name}<`)
    } else expect(cafe).toBeUndefined()
    await ui.unmount()
  })
}

// The first teammate just sat down, and nothing is said yet.
const ARRIVED = {
  ...ONE,
  moves: { yours: [], waiting: [], closed: [], github: 'off' },
  members: [{ name: 'Shrish', me: true, state: 'active' }, { name: 'Priya', state: 'active' }],
  people: [{ name: 'You', me: true, online: true, said: '', ago: '' }, { name: 'Priya', online: true, said: '', ago: '', agent: 'Codex' }],
  others: ['Priya'],
  memberCount: 2,
  joined: [{ name: 'Priya', at: Date.now() }],
} as unknown as Status

for (const surface of ['desktop', 'terminal'] as const) {
  test(`the first teammate to sit down gets an arrival: who, questions to try, and a box that asks them (${surface})`, async ($, on) => {
    const { calls } = await house($, on, surface, true, ARRIVED, {}, [])
    const ui = await $.ui.mount({ ...PANE, surface })
    const said = (await texts(ui)).join('\n')
    // That she sat down leads (a picture in the app), and until the first
    // message a wide Invite is under the questions, as + Invite is above.
    if (surface === 'terminal') expect(said).toContain('Priya sat down')
    expect(String((await ui.find({ type: 'Button', key: 'arrival-invite' }))?.props.label)).toContain('Invite another teammate')
    // Asking from the chat is said at the foot, under the questions.
    const order = await texts(ui)
    const at = (words: string) => order.findIndex(t => t.includes(words))
    expect(at("You don't have to come here to ask")).toBeGreaterThan(at("Priya's Codex can answer your agent now. Try asking:"))
    // The box names who is asked, so nothing over it says so a third time.
    expect(order).not.toContain('Asking Priya')
    expect(String((await ui.find({ type: 'Input', key: 'say' }))?.props.placeholder)).toBe('Ask Priya')
    expect(said).toContain("Priya's Codex can answer your agent now.")
    expect(said).toContain('Try asking:')
    expect(said).toContain("You don't have to come here to ask. In your chat, just tell your agent:")
    // Not the coffeehouse of one, and no empty For you over it.
    expect(said).not.toContain('is open')
    expect(await ui.find({ type: 'Button', key: 'alone-generate' })).toBeFalsy()
    // The café is the app's alone; the words and presses are everywhere.
    expect(Boolean(await ui.find({ type: 'Svg' })) || surface === 'terminal').toBe(true)
    expect(await ui.find({ type: 'Button', key: 'arrival-try-0' })).toBeTruthy()
    expect(await ui.find({ type: 'Button', key: 'arrival-try-1' })).toBeTruthy()
    // A question to try goes in the box, for the person to send: nothing is
    // sent by the press.
    await ui.press({ key: 'arrival-try-0' })
    expect(calls.filter(c => c.tool === 'send')).toHaveLength(0)
    expect((await ui.find({ type: 'Input', key: 'say' }))?.props.value).toBe('What are you working on?')
    // The box asks the one who sat down.
    await ui.input({ key: 'say', text: 'What are you working on?' })
    expect(calls.at(-1)).toMatchObject({ tool: 'send', args: { kind: 'ask', to: ['Priya'], body: 'What are you working on?' } })
    await ui.unmount()
  })

  test(`an arrival gives way once something is for you, and a busy coffeehouse has none (${surface})`, async ($, on) => {
    // Rushabh was here before: Priya joining is the line above the prompt's
    // to say, not a screen.
    const busy = { ...ARRIVED, members: [...(ARRIVED as unknown as { members: object[] }).members, { name: 'Rushabh', state: 'idle' }] } as unknown as Status
    await house($, on, surface, true, busy, {}, [])
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await texts(ui)).join('\n')).not.toContain('sat down')
    expect(await ui.find({ type: 'Button', key: 'arrival-try-0' })).toBeFalsy()
    await ui.unmount()
  })
}

for (const surface of ['desktop', 'terminal'] as const) {
  test(`alone in a coffeehouse anyone invited can join, Invite a teammate copies its code and shows it (${surface})`, async ($, on) => {
  on('ui.copy', () => ({ value: { isCopied: true } }))
    const { calls } = await house($, on, surface, true, ONE, {}, [], {}, { server: c => (c.tool === 'invite' ? { text: INVITE_SAID } : { text: 'Sent.' }) })
    expect(calls.filter(c => c.tool === 'invite')).toHaveLength(1)
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await texts(ui)).join('\n')).not.toContain('K7QM-4XPA-9RTW-HD3F')
    await ui.press({ key: 'alone-copy' })
    expect((await texts(ui)).join('\n')).toContain('K7QM-4XPA-9RTW-HD3F')
    // Nothing more is made: it copies the invite the coffeehouse opened with.
    expect(calls.filter(c => c.tool === 'invite')).toHaveLength(1)
    await ui.unmount()
  })

  test(`a private coffeehouse of one makes no invite until asked (${surface})`, async ($, on) => {
    const { calls } = await house($, on, surface, true, { ...ONE, visibility: 'private' } as unknown as Status)
    expect(calls.filter(c => c.tool === 'invite')).toHaveLength(0)
  })

  test(`a coffeehouse of one in a repo that lists none is offered to it: Share with the repo, or Not now for good (${surface})`, async ($, on) => {
    const ran: string[][] = []
    let rooms: object = REPO()
    const { kept, toasts } = await house($, on, surface, true, ONE, {}, [], {}, {
      server: c => (c.tool === 'invite' ? { text: INVITE_SAID } : { text: 'Sent.' }),
      steps: argv => {
        if (argv.includes('rooms')) return rooms
        if (argv.includes('publish')) {
          ran.push([...argv])
          rooms = REPO({ published: true })
          return { ok: true, file: '.coffeehouse.json' }
        }
        return undefined
      },
    })
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await texts(ui)).toContain('Only people you send the code to can join.')
    expect(await ui.find({ type: 'Button', key: 'unlist-repo' })).toBeFalsy()
    await ui.press({ key: 'share-repo' })
    expect(ran.at(-1)).toContain('publish')
    expect(toasts.at(-1)).toBe('Added .coffeehouse.json to infra. Commit it, and the coffeehouse is offered to whoever works there.')
    expect(await ui.find({ type: 'Button', key: 'share-repo' })).toBeFalsy()
    await ui.unmount()
    // Not now: kept for this folder, under the key the earlier pane kept.
    rooms = REPO()
    await $.command.run({ command: 'house', args: '' } as unknown as Parameters<typeof $.command.run>[0])
    const again = await $.ui.mount({ ...PANE, surface })
    await again.press({ key: 'keep-private' })
    expect(kept.keptPrivate).toEqual(['/work'])
    expect(await again.find({ type: 'Button', key: 'share-repo' })).toBeFalsy()
    await again.unmount()
  })

  test(`listed for its repo with whom to ask, it can be taken off the list (${surface})`, async ($, on) => {
    let rooms: object = REPO({ asked: true })
    const unlisted: string[][] = []
    await house($, on, surface, true, { ...STATUS, moves: MOVES } as unknown as Status, {}, HISTORY, {}, {
      steps: argv => {
        if (argv.includes('rooms')) return rooms
        if (argv.includes('unlist')) {
          unlisted.push([...argv])
          rooms = REPO()
          return { ok: true }
        }
        return undefined
      },
    })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'invite-top')
    expect(await texts(ui)).toContain('Teammates who start Coffeehouse in infra are told to ask you.')
    await ui.press({ key: 'unlist-repo' })
    expect(unlisted).toHaveLength(1)
    expect(await ui.find({ type: 'Button', key: 'unlist-repo' })).toBeFalsy()
    await ui.unmount()
  })

  test(`✓ Done on For you leaves a line with Undo, which takes it back (${surface})`, async ($, on) => {
    const { calls } = await house($, on, surface, true, { ...STATUS, moves: MOVES } as unknown as Status)
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'mv-seq_150_Prats-t-done')
    expect(calls.at(-1)).toMatchObject({ tool: 'react', args: { seq: 150, what: 'done' } })
    expect(await texts(ui)).toContain("✓ Done for Prats's #150")
    await ui.press({ key: 'undo-done' })
    expect(calls.at(-1)).toMatchObject({ tool: 'react', args: { seq: 150, what: 'none', from: 'Prats' } })
    expect(await ui.find({ type: 'Button', key: 'undo-done' })).toBeFalsy()
    await ui.unmount()
  })

  test(`✓ Done on a For you item you replied to takes it off, though it was kept as replied, and Undo puts it back (${surface})`, async ($, on) => {
    // The reply makes it answered, so the next read leaves it out; only the
    // pane's kept copy still draws it, and ✓ Done has to let that go too.
    const status = { ...STATUS } as Record<string, unknown>
    const { calls } = await house($, on, surface, true, status as unknown as Status)
    Object.defineProperty(status, 'moves', { enumerable: true, get: () => (calls.length ? { ...MOVES, yours: [MOVES.yours[0]!] } : MOVES) })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'mv-seq_150_Prats-t-re')
    await ui.input({ key: 'reply-150', text: 'Staging first' })
    expect(await texts(ui)).toContain('Which relay do we deploy first?')
    await pressKeyed(ui, 'mv-seq_150_Prats-t-done')
    expect(calls.at(-1)).toMatchObject({ tool: 'react', args: { seq: 150, what: 'done' } })
    expect(await texts(ui)).not.toContain('Which relay do we deploy first?')
    // Undo puts the replied item back where it was, as it was before ✓ Done.
    await ui.press({ key: 'undo-done' })
    expect(calls.at(-1)).toMatchObject({ tool: 'react', args: { seq: 150, what: 'none', from: 'Prats' } })
    const t = await texts(ui)
    expect(t).toContain('Which relay do we deploy first?')
    expect(t.some(x => x.includes('↩ Replied just now'))).toBe(true)
    await ui.unmount()
  })

  test(`a reply on For you says what it answers, and Show original opens it whole (${surface})`, async ($, on) => {
    const original = 'Which relay do we deploy first?\nStaging or production?'
    const status = { ...STATUS, moves: MOVES, needsYou: [{ seq: 150, from: 'Prats', kind: 'answer', to: ['Shrish'], body: 'Staging first.', ago: '2h ago', mine: null, reactions: [], replyTo: { seq: 140, from: 'Shrish', body: original } }] } as unknown as Status
    await house($, on, surface, true, status)
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await texts(ui)).toContain('Which relay do we deploy first?')
    expect(await texts(ui)).not.toContain(original)
    await ui.press({ key: 'original-150' })
    expect(await texts(ui)).toContain(original)
    expect((await ui.find({ type: 'Button', key: 'original-150' }))?.props.label).toBe('Hide original')
    await ui.unmount()
  })

  test(`outside a coffeehouse /house is the setup: Start puts the folder in one, in the same pane (${surface})`, async ($, on) => {
    let status: object = { inRoom: false }
    // The clipboard takes what Copy invite gives it.
    on('ui.copy', () => ({ value: { isCopied: true as const } }))
    const { calls, up, logs, toasts } = await house($, on, surface, true, { inRoom: false } as unknown as Status, {}, [], {}, {
      server: c => {
        if (c.tool === 'invite') return { text: INVITE_SAID.replace('K7QM-4XPA-9RTW-HD3F', 'P3MD-8NWC-2JHV-6QYT') }
        if (c.tool !== 'start') return { text: 'Sent.' }
        status = { ...ONE, visibility: 'private' }
        return { text: `Coffeehouse started, with its first room, main. ${INVITE_SAID}` }
      },
      steps: argv => (argv.includes('rooms') ? { ...REPO({ github: true }), name: null } : argv.includes('status') ? status : undefined),
    })
    expect(up).toEqual(['house-next'])
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await texts(ui)).toContain('So nobody waits on you, and you only make the calls.')
    // The app draws the designs' pictures (the café, the wordmark, the serif
    // heading, the cup); a terminal draws none, and the same controls.
    expect((await ui.findAll({ type: 'Svg' })).length).toBe(surface === 'desktop' ? 4 : 0)
    await ui.press({ key: 'start' })
    // The coffeehouse's name is its GitHub repo's, and the line under it
    // says so, until the person types a name of their own. (A name taken
    // from the folder has no line: room.test.tsx.)
    expect(await texts(ui)).toContain('Fetched from GitHub.')
    await ui.input({ key: 'start-name', text: 'Asha', kind: 'change' })
    await ui.input({ key: 'house-name', text: 'Infra team', kind: 'change' })
    expect(await texts(ui)).not.toContain('Fetched from GitHub.')
    await ui.press({ key: 'setup-open' })
    expect(calls.at(-1)).toMatchObject({ tool: 'start', args: { name: 'Asha', visibility: 'private', house_name: 'Infra team' } })
    expect(logs.at(-1)).toBe('Started a coffeehouse here as Asha. Its first room is main. Next: invite a teammate (its code is in the pane).')
    // A private coffeehouse opens with Invite a teammate as its one press:
    // its first invite is made, but not shown or copied until it is pressed.
    const opened = await texts(ui)
    expect(opened.join('\n')).not.toContain('K7QM-4XPA-9RTW-HD3F')
    expect(opened).toContain("You're in the room #main.")
    expect(opened).not.toContain('Invite 1')
    expect(opened).toContain('Pressing copies an invite for you to send. It works once, for one person, for 12 hours.')
    expect(opened).not.toContain('✓ Copied')
    expect(opened).not.toContain('Teammates see this next to your agent.')
    expect(up).toEqual(['house-next'])
    expect(await ui.find({ type: 'Button', key: 'alone-generate' })).toBeFalsy()
    const generate = async () => String((await ui.find({ type: 'Button', key: 'alone-generate' }))?.props.label)
    // Invite a teammate copies that one; no second one is made, the code
    // shows, and the press under it is then Invite another.
    await ui.press({ key: 'alone-copy' })
    const first = await texts(ui)
    expect(first.join('\n')).toContain('K7QM-4XPA-9RTW-HD3F')
    expect(first).toContain('Invite 1')
    expect(first).toContain('✓ Copied')
    expect(calls.filter(c => c.tool === 'invite')).toHaveLength(0)
    // Every invite keeps a Copy: the card's own, now the wide press makes the next.
    expect(String((await ui.find({ type: 'Button', key: 'alone-copy' }))?.props.label)).toBe('Copy invite 1 again')
    expect(await generate()).toContain('Invite another')
    // What the press did is said under the card, and the first time, that
    // each invite has its own code.
    expect(first).toContain('Copied. Paste it to them in Slack or an email.')
    expect(first).toContain('Each one has its own code. Earlier ones keep working.')
    // Invite another: Invite 2 takes the card, copied, and the line under
    // it says Invite 1 still works, and for how long.
    await ui.press({ key: 'alone-generate' })
    const again = await texts(ui)
    expect(again.join('\n')).toContain('P3MD-8NWC-2JHV-6QYT')
    expect(again).toContain('Invite 2')
    expect(again).toContain('✓ Copied')
    expect(calls.filter(c => c.tool === 'invite')).toHaveLength(1)
    expect(again.some(t => /^Invite 2 copied\. Invite 1 still works for \d+h \d+m\.$/.test(t))).toBe(true)
    expect(again).not.toContain('Each one has its own code. Earlier ones keep working.')
    // The earlier one is a line, until Show lists it: its code, its time
    // left and Copy.
    expect(again).toContain('1 earlier invite still open')
    expect(again.join('\n')).not.toContain('K7QM-4XPA-9RTW-HD3F')
    await ui.press({ key: 'alone-sent-toggle' })
    const listed = await texts(ui)
    expect(listed).toContain('Invite 1')
    expect(listed).toContain('K7QM-4XPA-9RTW-HD3F')
    expect(listed.some(t => /^\d+h \d+m left$/.test(t))).toBe(true)
    await ui.press({ key: 'alone-sent-1-copy' })
    expect(toasts).toContain('Invite 1 copied')
    await ui.press({ key: 'alone-sent-toggle' })
    expect((await texts(ui)).join('\n')).not.toContain('K7QM-4XPA-9RTW-HD3F')
    await ui.unmount()
  })

  test(`outside a coffeehouse, a code joins by the command and one in another folder opens there (${surface})`, async ($, on) => {
    const rooms = { ...REPO({ published: true }), name: 'Ani', joined: [{ label: 'coffeehouse', path: '/code/coffeehouse', shown: '~/code/coffeehouse' }], open: [{ label: 'docs', path: '/code/docs', shown: '~/code/docs', file: '.coffeehouse.json', here: false }] }
    const { filled } = await house($, on, surface, true, { inRoom: false } as unknown as Status, {}, [], {}, { steps: argv => (argv.includes('rooms') ? rooms : undefined) })
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.input({ key: 'invite', text: 'K7QM 4XPA 9RTW HD3F' })
    expect(filled.at(-1)).toBe('/coffeehouse:join K7QM-4XPA-9RTW-HD3F Ani')
    await ui.press({ key: 'open-/code/coffeehouse' })
    expect(filled.at(-1)).toBe(surface === 'terminal' ? '/cd /code/coffeehouse' : 'Move this session to /code/coffeehouse and open its coffeehouse.')
    // Joining one in another folder: the name, then the session moves.
    await ui.press({ key: 'join-/code/docs' })
    expect(await texts(ui)).toContain('This session moves to ~/code/docs')
    await ui.press({ key: 'join-confirm' })
    expect(filled.at(-1)).toBe(surface === 'terminal' ? '/cd /code/docs' : 'Move this session to /code/docs, then join the coffeehouse it publishes in .coffeehouse.json, as Ani.')
    await ui.unmount()
  })

  test(`outside a coffeehouse, See more opens the other coffeehouses as a layer of their own, and Close puts it away (${surface})`, async ($, on) => {
    const names = ['alpha', 'bravo', 'charlie', 'delta', 'echo']
    const rooms = { ...REPO(), name: 'Ani', joined: names.map(n => ({ label: n, path: `/code/${n}`, shown: `~/code/${n}` })) }
    const { filled } = await house($, on, surface, true, { inRoom: false } as unknown as Status, {}, [], {}, { steps: argv => (argv.includes('rooms') ? rooms : undefined) })
    const ui = await $.ui.mount({ ...PANE, surface })
    const START = 'So nobody waits on you, and you only make the calls.'
    // How many of the five are listed, by their Open.
    const listed = async () => (await Promise.all(names.map(n => ui.find({ type: 'Button', key: `open-/code/${n}` })))).filter(Boolean).length
    // The start screen: three of them, and the link to the rest.
    expect(await texts(ui)).toContain(START)
    expect(await listed()).toBe(3)
    expect((await ui.find({ type: 'Button', key: 'start-others-more' }))?.props.label).toBe('See 2 more')
    expect(await ui.find({ type: 'Button', key: 'start-others-close' })).toBeFalsy()
    // See more: the whole list with Close, and nothing of the start screen.
    await ui.press({ key: 'start-others-more' })
    expect(await listed()).toBe(5)
    expect((await ui.find({ type: 'Button', key: 'start-others-close' }))?.props.label).toBe('Close')
    expect(await texts(ui)).toContain('Your other coffeehouses')
    expect(await texts(ui)).not.toContain(START)
    expect(await ui.find({ type: 'Button', key: 'start' })).toBeFalsy()
    expect(await ui.find({ type: 'Button', key: 'start-others-more' })).toBeFalsy()
    expect((await ui.findAll({ type: 'Svg' })).length).toBe(0)
    // Close: the start screen again, with its three.
    await ui.press({ key: 'start-others-close' })
    expect(await texts(ui)).toContain(START)
    expect(await listed()).toBe(3)
    expect(await ui.find({ type: 'Button', key: 'start-others-close' })).toBeFalsy()
    // Open, pressed in the list, does what it does on the start screen, and
    // the list is shut after it.
    await ui.press({ key: 'start-others-more' })
    await ui.press({ key: 'open-/code/echo' })
    expect(filled.at(-1)).toBe(surface === 'terminal' ? '/cd /code/echo' : 'Move this session to /code/echo and open its coffeehouse.')
    expect(await texts(ui)).toContain(START)
    expect(await listed()).toBe(3)
    await ui.unmount()
  })
}

// The clipboard can refuse: then the code is on show to select, as the
// toast says, and one press still makes and copies an invite where none
// is on hand (the quiet one at the start failed).
for (const surface of ['desktop', 'terminal'] as const) {
  test(`a refused copy shows the invite's code to select, and with none on hand Invite a teammate makes and copies one in a press (${surface})`, async ($, on) => {
    let copies = 0
    on('ui.copy', () => ({ value: copies++ > 0 ? { isCopied: true as const } : { isCopied: false as const, reason: 'refused' as const } }))
    let made = 0
    const { calls } = await house($, on, surface, true, ONE, {}, [], {}, { server: c => (c.tool === 'invite' ? (made++ === 0 ? { text: 'The relay is busy.', isError: true } : { text: INVITE_SAID }) : { text: 'Sent.' }) })
    const ui = await $.ui.mount({ ...PANE, surface })
    // No invite on hand (the app tries again as its pane opens, so it has
    // one): one press makes it, and the clipboard refuses it.
    const none = (await ui.findAll({ type: 'Button' })).some(x => String(x.key) === 'alone-invite')
    expect(none).toBe(surface === 'terminal')
    await ui.press({ key: none ? 'alone-invite' : 'alone-copy' })
    expect(calls.filter(c => c.tool === 'invite')).toHaveLength(2)
    expect((await texts(ui)).join('\n')).toContain('K7QM-4XPA-9RTW-HD3F')
    await ui.unmount()
  })
}

// In a short terminal pane, alone with nothing for you, the invite code is
// what to see first, and an empty For you isn't drawn under it.
test('a short terminal pane of one shows the invite, and no empty For you', async ($, on) => {
  on('ui.copy', () => ({ value: { isCopied: true } }))
  await house($, on, 'terminal', true, { ...ONE, moves: { yours: [], waiting: [], closed: [], github: 'on' } } as unknown as Status, {}, [], {}, { server: c => (c.tool === 'invite' ? { text: INVITE_SAID } : { text: 'Sent.' }) })
  const ui = await $.ui.mount(sized(74, 7, 'inline') as never)
  // Invite a teammate is the first thing, and the code once it is copied.
  await ui.press({ key: 'alone-copy' })
  const t = await texts(ui)
  expect(t.indexOf('K7QM-4XPA-9RTW-HD3F')).toBeGreaterThan(-1)
  expect(t).not.toContain('For you')
  // Seven rows: the code is the first thing under the tabs, with no heading
  // or seat drawing above it.
  expect(t).not.toContain("Here's what's up")
  expect(t).not.toContain(' SH ')
  await ui.unmount()
})

test('/house outside a coffeehouse, in a terminal, opens with the keyboard on Start a coffeehouse', async ($, on) => {
  const { opens } = await house($, on, 'terminal', true, { inRoom: false } as unknown as Status, {}, [], {}, { steps: argv => (argv.includes('rooms') ? { ...REPO(), name: null } : undefined) })
  expect(opens.at(-1)).toMatchObject({ id: 'house-next', focus: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Button', key: 'start' }))?.props.autoFocus).toBe(true)
  await ui.unmount()
})

// ---------------------------------------------------------------- shared sessions

// What check-inbox says of one session this person shared and one they visit.
const SHARED = { house: 'the-crash-abc123', topic: 'the crash', expiresAt: Date.now() + 23.5 * 3_600_000, open: 2, link: 'https://coffee.example/s#K7QM-4XPA-9RTW-HD3F' }
const VISITED = { house: 'exports-def456', host: 'Anay', topic: 'the exports bug', expiresAt: Date.now() + 5.5 * 3_600_000, hostOpen: true }
const SESSIONS = { shared: [SHARED], visiting: [VISITED] }
const WITH_SESSIONS = { ...WITH_HOUSES, houses: [...(WITH_HOUSES as any).houses, { house: SHARED.house, forMe: 2, ask: null, kind: 'share' }], sessions: SESSIONS } as unknown as Status
const VISIT_HISTORY: Heard[] = [msg(3, 'Anay', 'answer', ['Shrish'], 'The retries needed it.', { replyTo: 2 }), msg(2, 'Shrish', 'ask', ['Anay'], 'Why a queue?'), msg(1, 'Anay', 'tell', [], 'This is my session about the exports bug.')]
// The steps about those two, as check-inbox answers them with --house.
const sessionSteps = (visit: object = VISITED, home = true) => (argv: readonly string[]) => {
  const there = argv.find(a => a.startsWith('--house='))?.slice('--house='.length)
  if (there !== VISITED.house && there !== SHARED.house) return undefined
  if (argv.includes('history')) return { messages: VISIT_HISTORY }
  const of = there === VISITED.house ? { visit } : { shared: true, share: SHARED }
  return { ...PRICING, room: null, rooms: [], needsYou: [], needsYouCount: 0, lookingAt: there, houses: home ? [{ house: 'work', forMe: 0, ask: null, home: true }] : [], sessions: SESSIONS, members: [{ name: 'Shrish', me: true, state: 'active' }, { name: 'Anay', state: 'active' }], ...of }
}
const keysOf = async (ui: Mounted) => (await ui.findAll({ type: 'Button' })).map(b => String(b.key).replace(/~\d+$/, ''))

for (const surface of ['desktop', 'terminal'] as const) {
  const withSessions = ($: Kit[0], on: Kit[1], opts: HouseOpts = {}) => house($, on, surface, true, WITH_SESSIONS, {}, HISTORY, {}, { steps: sessionSteps(), ...opts })

  test(`a visit is a conversation with that session: its title, its time, its messages and the box, and nothing of a team's (${surface})`, async ($, on) => {
    await withSessions($, on)
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'to-sessions')
    await pressKeyed(ui, 'visit-open-exports-def456')
    const said = (await texts(ui)).join('\n')
    expect(said).toContain("Anay's session")
    expect(said).toContain('the exports bug')
    expect(said).toContain('Closes in 5h')
    expect(said).toMatch(/\bopen\b/)
    const bodies = (await ui.findAll({ type: 'Markdown' })).map((m: any) => String(m.props?.text ?? m.text ?? ''))
    expect(bodies).toEqual(['This is my session about the exports bug.', 'Why a queue?', 'The retries needed it.'])
    expect((await ui.findAll({ type: 'Input' })).map(i => String(i.key))).toEqual(['say'])
    const keys = await keysOf(ui)
    for (const gone of ['invite-top', 'visit-top', 'to-people', 'to-rooms', 'to-houses', 'tab-activity', 'tab-rooms', 'new-room', 'howto', 'settings', 'close-share', 'invite-row', 'alone-invite']) expect(keys).not.toContain(gone)
    await pressKeyed(ui, 'leave-session')
    expect(await keysOf(ui)).toContain('to-houses')
    await ui.unmount()
  })

  test(`what is typed there goes to that session word for word, as a question to whoever shared it (${surface})`, async ($, on) => {
    const { calls, toasts } = await withSessions($, on)
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'to-sessions')
    await pressKeyed(ui, 'visit-open-exports-def456')
    await ui.input({ key: 'say', text: 'and why not a lock?' })
    const { room: _room, ...args } = calls.at(-1)!.args
    expect(calls.at(-1)!.tool).toBe('send')
    expect(args).toEqual({ kind: 'ask', to: ['Anay'], body: 'and why not a lock?', house: VISITED.house })
    expect(toasts.at(-1)).toBe("Sent to Anay's session")
    await ui.unmount()
  })

  test(`a visit's page opens in the browser, where there is one to open (${surface})`, async ($, on) => {
    const opened: string[] = []
    const link = 'https://coffee.example/s#K7QM-4XPA-9RTW-HD3F'
    const steps = sessionSteps({ ...VISITED, link })
    await withSessions($, on, {
      steps: argv => {
        if (!/^(open|xdg-open|wslview)$/.test(String(argv[0]))) return steps(argv)
        opened.push(String(argv[1]))
        return {}
      },
    })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'to-sessions')
    await pressKeyed(ui, 'visit-open-exports-def456')
    await pressKeyed(ui, 'visit-page')
    expect(opened).toEqual([link])
    expect((await texts(ui)).join('\n')).not.toContain('K7QM')
    await ui.unmount()
  })

  test(`a visit made before its link was kept, or with a strange one, has no page to open (${surface})`, async ($, on) => {
    await withSessions($, on, { steps: sessionSteps({ ...VISITED, link: 'file:///etc/passwd' }) })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'to-sessions')
    await pressKeyed(ui, 'visit-open-exports-def456')
    expect(await keysOf(ui)).not.toContain('visit-page')
    await ui.unmount()
  })

  test(`a closed session says so, and the box still takes a question (${surface})`, async ($, on) => {
    await withSessions($, on, { steps: sessionSteps({ ...VISITED, hostOpen: false }) })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'to-sessions')
    await pressKeyed(ui, 'visit-open-exports-def456')
    expect((await texts(ui)).join('\n')).toContain('closed right now')
    expect((await ui.findAll({ type: 'Input' })).map(i => String(i.key))).toEqual(['say'])
    await ui.unmount()
  })

  // A visit belongs to no folder: opening one and going back only looks, so
  // a session the switcher moved stays where it was moved.
  test(`a moved session opens a visit and comes back still moved (${surface})`, async ($, on) => {
    const { focuses } = await house($, on, surface, true, { ...WITH_SESSIONS, moved: true } as unknown as Status, {}, HISTORY, {}, { steps: sessionSteps() })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'to-sessions')
    await pressKeyed(ui, 'visit-open-exports-def456')
    expect((await texts(ui)).join('\n')).toContain("Anay's session")
    await pressKeyed(ui, 'leave-session')
    expect(await keysOf(ui)).toContain('to-houses')
    expect(focuses).toEqual([])
    await ui.unmount()
  })

  test(`shares and visits have a list of their own, and aren't among the coffeehouses (${surface})`, async ($, on) => {
    await withSessions($, on)
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'to-houses')
    expect(await keysOf(ui)).toContain('house-pricing')
    expect((await keysOf(ui)).filter(k => /^house-.*(abc123|def456)/.test(k))).toEqual([])
    await pressKeyed(ui, 'to-houses')
    await pressKeyed(ui, 'to-sessions')
    const said = (await texts(ui)).join('\n')
    expect(said).toContain('the crash')
    expect(said).toContain('Closes in 23h · 2 open questions')
    expect((await keysOf(ui)).filter(k => /^(share|visit)-(open|copy|close)/.test(k)).sort()).toEqual(['share-close-the-crash-abc123', 'share-copy-the-crash-abc123', 'share-open-the-crash-abc123', 'visit-open-exports-def456'])
    await ui.unmount()
  })

  test(`Copy link copies a share's link, and Close closes that share and no other (${surface})`, async ($, on) => {
    const copies: string[] = []
    on('ui.copy', (_, e) => {
      copies.push((e as unknown as { text: string }).text)
      return { value: { isCopied: true } } as never
    })
    const { calls, toasts } = await withSessions($, on)
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'to-sessions')
    await pressKeyed(ui, 'share-copy-the-crash-abc123')
    expect(copies).toEqual([SHARED.link])
    expect(toasts.at(-1)).toBe('Copied the link to "the crash".')
    await pressKeyed(ui, 'share-close-the-crash-abc123')
    expect(calls.at(-1)).toMatchObject({ tool: 'close_share', args: { share: SHARED.house } })
    await ui.unmount()
  })

  test(`a visitor who wrote in a share can be let use the session, or kept to talking; an older plugin only to talking (${surface})`, async ($, on) => {
    const asking = { ...SHARED, asking: [{ name: 'Maint', canDrive: true }, { name: 'Bea', canDrive: false }] }
    const ran: string[][] = []
    const steps = (argv: readonly string[]) => {
      const at = argv.indexOf('share-allow')
      if (at >= 0) {
        ran.push(argv.slice(at, at + 4) as string[])
        return { ok: true }
      }
      const r = sessionSteps()(argv) as object | undefined
      return r && { ...r, sessions: { shared: [asking], visiting: [VISITED] } }
    }
    await house($, on, surface, true, { ...WITH_SESSIONS, sessions: { shared: [asking], visiting: [VISITED] } } as unknown as Status, {}, HISTORY, {}, { steps })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'to-sessions')
    const said = (await texts(ui)).join('\n')
    expect(said).toContain('Maint wants to use it')
    expect(said).toContain("Bea can only talk: their Coffeehouse is too old to use it")
    const keys = (await keysOf(ui)).filter(k => /^share-(allow|talk)-/.test(k)).sort()
    expect(keys).toEqual(['share-allow-the-crash-abc123-Maint', 'share-talk-the-crash-abc123-Bea', 'share-talk-the-crash-abc123-Maint'])
    await pressKeyed(ui, 'share-allow-the-crash-abc123-Maint')
    await pressKeyed(ui, 'share-talk-the-crash-abc123-Bea')
    expect(ran).toEqual([['share-allow', SHARED.house, 'Maint', 'drive'], ['share-allow', SHARED.house, 'Bea', 'talk']])
    await ui.unmount()
  })

  test(`with no coffeehouse in this folder, a visit still opens, and its way back leads to the setup (${surface})`, async ($, on) => {
    await house($, on, surface, true, { inRoom: false, sessions: { shared: [], visiting: [VISITED] } } as unknown as Status, {}, [], {}, { steps: sessionSteps(VISITED, false) })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'visit-open-exports-def456')
    expect((await texts(ui)).join('\n')).toContain("Anay's session")
    await pressKeyed(ui, 'leave-session')
    expect(await keysOf(ui)).toContain('visit-open-exports-def456')
    expect((await ui.findAll({ type: 'Input' })).map(i => String(i.key))).not.toContain('say')
    await ui.unmount()
  })
}

// The session was joined just now: the links step says so, once.
const justJoined = (inner: (argv: readonly string[]) => object | undefined) => {
  let told = false
  return (argv: readonly string[]) => {
    if (argv.includes('links')) {
      const isNew = !told
      told = true
      return { links: [{ room: 'r-exports', house: VISITED.house, role: 'visitor', host: 'Anay', topic: VISITED.topic, expiresAt: null, wake: 0, wakeRulesAt: 0, ...(isNew ? { isNew } : {}) }], replaced: [], ended: [] }
    }
    return inner(argv)
  }
}
const NEWCOMER = { inRoom: false, hasLinks: true, sessions: { shared: [], visiting: [VISITED] } } as unknown as Status

test('a session just joined opens on its own in the app, also where this folder has no coffeehouse, and makes no invite', async ($, on) => {
  on('session.id', () => ({ value: 's1' }) as never)
  const { auto, calls } = await house($, on, 'desktop', true, NEWCOMER, {}, [], {}, { steps: justJoined(argv => {
    const s = sessionSteps(VISITED, false)(argv)
    return s && !('messages' in s) ? { ...s, memberCount: 1 } : s
  }) })
  expect(auto).toEqual(['house-next'])
  expect(calls).toEqual([])
})

test('in a terminal it waits for /house, which opens on it once', async ($, on) => {
  on('session.id', () => ({ value: 's1' }) as never)
  // The harness types /house after the start.
  const { auto } = await house($, on, 'terminal', true, NEWCOMER, {}, [], {}, { steps: justJoined(sessionSteps(VISITED, false)) })
  expect(auto).toEqual([])
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await keysOf(ui)).toEqual(['leave-session'])
  await $.command.run({ command: 'house', args: '' } as unknown as Parameters<typeof $.command.run>[0])
  expect(await keysOf(ui)).toContain('visit-open-exports-def456')
  await ui.unmount()
})

for (const surface of ['desktop', 'terminal'] as const) {
  test(`a visit that ends while it is on screen goes back home without an error of its own (${surface})`, async ($, on) => {
    let over = false
    const { toasts } = await house($, on, surface, true, WITH_SESSIONS, {}, HISTORY, {}, { steps: argv => (over && argv.some(a => a.startsWith('--house=')) ? { why: "you aren't in a coffeehouse called that" } : sessionSteps()(argv)) })
    const ui = await $.ui.mount({ ...PANE, surface })
    await pressKeyed(ui, 'to-sessions')
    await pressKeyed(ui, 'visit-open-exports-def456')
    over = true
    await ui.input({ key: 'say', text: 'still there?' })
    expect(await keysOf(ui)).toContain('to-houses')
    expect(toasts.filter(t => /Couldn't open/.test(t))).toEqual([])
    await ui.unmount()
  })
}
