import { expect, test } from 'claude-code/testing'

import { HOME, back, go, ownerOf, peopleOf, threadOf, timelineOf, makeAgentPrompt, whoTo, sentBy } from '../hooks/house-scene'
import type { Screen } from '../hooks/house-scene'
import { roomView } from '../hooks/room-scene'
import type { Status } from '../hooks/room-scene'
import type { Heard } from '../types'

const PANE = {
  plugin: 'coffeehouse',
  component: 'Pane',
  requestId: 'house-next',
  props: { title: 'Coffeehouse · new', isFocused: false, bodyColumns: 48, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} },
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
  expect(threadOf(205, HISTORY).parent?.seq).toBe(200)
  expect(timelineOf(HISTORY).map(m => m.seq)).toEqual([207, 200, 194, 190])
  expect(whoTo(HISTORY[4]!, 'Shrish')).toEqual({ from: 'You', to: 'room' })
  expect(whoTo(msg(1, 'Prats', 'ask', ["Shrish's review agent"], 'x'), 'Shrish')).toEqual({ from: 'Prats', to: 'Your review agent' })
  expect(sentBy(HISTORY[0]!, 'Shrish')).toBe('Prats’s Claude')
  expect(sentBy(HISTORY[1]!, 'Shrish')).toBe(null)
  expect(makeAgentPrompt('general')).toBe('Make me a coffeehouse agent in #general that ')
})

type Kit = Parameters<Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>>
type Call = { tool: string; args: Record<string, unknown> }
async function house($: Kit[0], on: Kit[1], surface: 'desktop' | 'terminal' = 'desktop', isInteractive = true, status: Status = STATUS, kept: Record<string, unknown> = {}) {
  const ran = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
  const filled: string[] = []
  const switched: string[] = []
  const calls: Call[] = []
  const toasts: string[] = []
  const looks: string[] = []
  on('process.run', (_, e) => {
    if (e.argv.includes('history')) return ran(JSON.stringify({ messages: HISTORY }))
    if (e.argv.includes('look')) {
      looks.push(String(e.argv[e.argv.length - 1]))
      return ran(JSON.stringify({ ok: true }))
    }
    if (e.argv.includes('switch')) {
      switched.push(String(e.argv[e.argv.length - 1]))
      return ran(JSON.stringify({ ok: true }))
    }
    return ran(JSON.stringify(status))
  })
  on('prompt.fill', (_, e) => {
    filled.push(e.text)
    return { isFilled: true }
  })
  ;(on as any)('tool.list', () => ({ value: ['send', 'room', 'react', 'invite'].map(n => ({ name: `mcp__plugin_coffeehouse_coffeehouse__${n}` })) }))
  on('mcp.call', (_, e) => {
    calls.push(e as unknown as Call)
    return { value: { content: [{ type: 'text', text: 'Sent.' }], isError: false } }
  })
  on('session.cwd', () => ({ value: '/work' }))
  on('session.root', () => ({ value: '/work' }))
  on('session.surfaces', () => ({ value: [surface] }))
  const registered: string[] = []
  on('command.register', (_, e) => {
    registered.push(e.name)
    return { value: { command: e.name } }
  })
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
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
  on('clock.every', () => ({ value: undefined }))
  on('clock.sleep', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/work', surface: isInteractive ? surface : null, isInteractive })
  await $.command.run({ command: 'house-next', args: '' } as unknown as Parameters<typeof $.command.run>[0])
  return { filled, switched, registered, calls, toasts, kept, looks }
}

const texts = async (ui: { findAll: (q: { type: string }) => Promise<{ text?: unknown }[]> }) => (await ui.findAll({ type: 'Text' })).map(t => String(t.text ?? ''))
const LAUNCH = 'Launch post is up for review'

test('the desktop app gets /house-next too, though it starts sessions with nobody at a terminal', async ($, on) => {
  const { registered } = await house($, on, 'desktop', false)
  expect(registered).toContain('house-next')
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await texts(ui)).toContain('#general')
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
  // What needs you carries what you can do about it: answer it here, or
  // from the hover bar have Claude draft it, say you're on it, or done.
  expect(await ui.find({ type: 'Button', key: 'tl-194-reply' })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'tl-194-draft' })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'tl-194-seen' })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'tl-194-done' })).toBeTruthy()
  expect(await ui.find({ type: 'Input', key: 'say' })).toBeTruthy()
  // For you shows only what needs you, and back.
  await ui.press({ key: 'for-you' })
  expect(await texts(ui)).not.toContain(LAUNCH)
  await ui.press({ key: 'for-you' })
  expect(await texts(ui)).toContain(LAUNCH)
  await ui.unmount()
})

test('every screen opens from the room in one press and goes back to it', async ($, on) => {
  await house($, on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  // A message opens whole under ‹ Back.
  await ui.press({ key: 'tl-200' })
  expect(await ui.find({ type: 'Markdown', text: /Does the landing page build/ })).toBeTruthy()
  expect(await texts(ui)).toContain('‹ Back')
  expect(await texts(ui)).toContain('The landing page builds clean')
  await ui.press({ key: 'back' })
  expect(await texts(ui)).toContain(LAUNCH)
  // The faces open Who's here in place, and close it again.
  await ui.press({ key: 'to-people' })
  expect(await texts(ui)).toContain('New agent')
  await ui.press({ key: 'to-people' })
  expect(await texts(ui)).toContain(LAUNCH)
  // Add people and New room are sheets with ✕.
  await ui.press({ key: 'add-people' })
  expect(await texts(ui)).toContain('Add people to #general')
  expect(await texts(ui)).toContain(LAUNCH)
  await ui.press({ key: 'close' })
  expect(await texts(ui)).not.toContain('Add people to #general')
  // ▾ lists every room; one not joined is looked into before joining.
  await ui.press({ key: 'to-rooms' })
  let t = await texts(ui)
  expect(t).toContain('3 people · not joined')
  await ui.press({ key: 'room-assign' })
  expect(await ui.find({ type: 'Button', key: 'peek-join' })).toBeTruthy()
  await ui.press({ key: 'peek-back' })
  await ui.press({ key: 'new-room' })
  expect(await ui.find({ type: 'Input', key: 'room-name' })).toBeTruthy()
  await ui.press({ key: 'close' })
  await ui.press({ key: 'to-rooms' })
  t = await texts(ui)
  expect(t).toContain(LAUNCH)
  await ui.unmount()
})

test("Who's here nests agents under their owner, and New agent starts the sentence in the chat", async ($, on) => {
  const { filled } = await house($, on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  // ✻ on what needs you hands it to Claude in the chat, to draft.
  await ui.press({ key: 'tl-194-draft' })
  expect(filled.splice(0)).toEqual(["Draft my reply to Rushabh's question #194"])
  await ui.press({ key: 'to-people' })
  const t = await texts(ui)
  const at = (s: string) => t.indexOf(s)
  expect(at('Rushabh')).toBeLessThan(at('Web agent'))
  expect(at('Web agent')).toBeLessThan(at('QA agent'))
  expect(at('QA agent')).toBeLessThan(at('Vidushi'))
  expect(at('You')).toBeLessThan(at('Review agent'))
  expect(at('Review agent')).toBeLessThan(at('New agent'))
  await ui.press({ key: 'new-agent' })
  expect(filled).toEqual(['Make me a coffeehouse agent in #general that '])
  // An agent opens to its own screen, with its owner one press away.
  await ui.press({ key: 'p-Rushabh_s_web_agent' })
  expect(await texts(ui)).toContain('Rushabh made it ›')
  await ui.press({ key: 'owner' })
  expect(await texts(ui)).toContain('Rushabh')
  await ui.press({ key: 'back' })
  await ui.press({ key: 'back' })
  expect(await texts(ui)).toContain('New agent')
  await ui.unmount()
})

test('the message box sends what was typed: to the room, as a reply, and as an ask', async ($, on) => {
  const { calls } = await house($, on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.input({ key: 'say', text: '  Pane timeline is in  ' })
  expect(calls.at(-1)).toMatchObject({ tool: 'send', args: { kind: 'tell', body: 'Pane timeline is in', room: 'general' } })
  // Answer on a question opens a box right under it; what is sent there
  // answers it, and the box goes.
  await ui.press({ key: 'tl-194-reply' })
  expect(await ui.find({ type: 'Input', key: 'reply-194' })).toBeTruthy()
  await ui.input({ key: 'reply-194', text: 'Yes, after lunch' })
  expect(calls.at(-1)).toMatchObject({ tool: 'send', args: { kind: 'answer', reply_to: 194, body: 'Yes, after lunch' } })
  expect(await ui.find({ type: 'Input', key: 'reply-194' })).toBeFalsy()
  // ↩ Reply on any other message does the same, and ✕ puts it away.
  await ui.press({ key: 'tl-207-re' })
  expect(await ui.find({ type: 'Input', key: 'reply-207' })).toBeTruthy()
  await ui.press({ key: 'stop-reply' })
  expect(await ui.find({ type: 'Input', key: 'reply-207' })).toBeFalsy()
  await ui.press({ key: 'tl-207-re' })
  await ui.input({ key: 'reply-207', text: 'Reading it now' })
  expect(calls.at(-1)).toMatchObject({ tool: 'send', args: { kind: 'tell', reply_to: 207, body: 'Reading it now' } })
  // Ask on a person aims the box at them, back in the room.
  await ui.press({ key: 'to-people' })
  await ui.press({ key: 'p-Prats-ask' })
  expect(await texts(ui)).toContain('Asking Prats')
  await ui.input({ key: 'say', text: 'Is the post final?' })
  expect(calls.at(-1)).toMatchObject({ tool: 'send', args: { kind: 'ask', to: ['Prats'], body: 'Is the post final?' } })
  // Inside a message, the box replies to it.
  await ui.press({ key: 'tl-200' })
  await ui.input({ key: 'say', text: 'It does now' })
  expect(calls.at(-1)).toMatchObject({ tool: 'send', args: { kind: 'answer', reply_to: 200, body: 'It does now' } })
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
  await ui.press({ key: 'tl-194-send' })
  expect(calls.at(-1)).toMatchObject({ tool: 'send', args: { kind: 'answer', reply_to: 194, body: 'Yes, after lunch' } })
  await ui.unmount()
})

test('a new room is made from its sheet; a bad name is refused before the server', async ($, on) => {
  const { calls, toasts } = await house($, on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'to-rooms' })
  await ui.press({ key: 'new-room' })
  await ui.input({ key: 'room-name', text: 'Not OK!' })
  expect(calls).toHaveLength(0)
  expect(toasts.at(-1)).toBe('Use lowercase letters, digits and hyphens.')
  await ui.input({ key: 'room-name', text: '#launch' })
  expect(calls.at(-1)).toMatchObject({ tool: 'room', args: { action: 'create', name: 'launch' } })
  expect((calls.at(-1) as any).args.private).toBeUndefined()
  // Private: only the people added see it.
  await ui.press({ key: 'to-rooms' })
  await ui.press({ key: 'new-room' })
  await ui.press({ key: 'private' })
  await ui.input({ key: 'room-name', text: 'secret' })
  expect(calls.at(-1)).toMatchObject({ tool: 'room', args: { action: 'create', name: 'secret', private: true } })
  await ui.unmount()
})

test('Add people adds a teammate by name, and main only invites', async ($, on) => {
  const { calls } = await house($, on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'add-people' })
  await ui.input({ key: 'add-name', text: 'Prats, Anay' })
  expect(calls.at(-1)).toMatchObject({ tool: 'room', args: { action: 'add', name: 'general', people: ['Prats', 'Anay'] } })
  await ui.unmount()
})

test('rooms switch from the pills and the list, and the terminal draws every screen too', async ($, on) => {
  const { switched } = await house($, on, 'terminal')
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'tab-solo-demo' })
  expect(switched).toEqual(['solo-demo'])
  await ui.press({ key: 'to-rooms' })
  expect(await texts(ui)).toContain('3 people · not joined')
  await ui.press({ key: 'room-solo-demo' })
  expect(switched).toEqual(['solo-demo', 'solo-demo'])
  expect(await texts(ui)).toContain(LAUNCH)
  expect(await ui.find({ type: 'Input', key: 'say' })).toBeTruthy()
  await ui.press({ key: 'tl-207' })
  expect(await ui.find({ type: 'Button', key: 'back' })).toBeTruthy()
  await ui.press({ key: 'back' })
  await ui.press({ key: 'to-people' })
  expect(await ui.find({ type: 'Button', key: 'p-Prats-ask' })).toBeTruthy()
  await ui.unmount()
})

test('Settings picks how faces look, initials or the café characters, and keeps it', async ($, on) => {
  const { kept } = await house($, on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  // Every face drawn, as its picture's source.
  const faces = async () => (await ui.findAll({ type: 'Svg' })).map(f => String((f as { props?: { source?: string } }).props?.source ?? ''))
  // Initials first: a face is letters on a colour, never a "?".
  expect((await faces()).some(f => f.includes('>RU<'))).toBe(true)
  expect((await faces()).some(f => f.includes('>?<'))).toBe(false)
  await ui.press({ key: 'settings' })
  expect(await texts(ui)).toContain('Faces')
  expect(await ui.find({ type: 'Button', key: 'faces-characters' })).toBeTruthy()
  await ui.press({ key: 'faces-characters' })
  expect(kept.houseFaces).toBe('characters')
  // Settings is a page: ‹ goes back to the room.
  await ui.press({ key: 'back' })
  // Characters: pixel art, no letters.
  const drawn = (await faces()).filter(f => f.includes('<rect'))
  expect(drawn.length).toBeGreaterThan(0)
  expect(drawn.every(f => f.includes('crispEdges'))).toBe(true)
  expect((await faces()).some(f => f.includes('>RU<'))).toBe(false)
  await ui.press({ key: 'settings' })
  await ui.press({ key: 'faces-initials' })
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
  await ui.press({ key: 'settings' })
  // Initials: no picker, so the sheet stays short.
  expect(await ui.find({ type: 'Button', key: 'look-style-spiky' })).toBeFalsy()
  await ui.press({ key: 'faces-characters' })
  expect(await texts(ui)).toContain('Your character')
  // Folded until opened, so Settings stays short.
  expect(await ui.find({ type: 'Button', key: 'look-style-spiky' })).toBeFalsy()
  await ui.press({ key: 'look-toggle' })
  await ui.press({ key: 'look-style-spiky' })
  expect(kept.houseLook).toMatchObject({ style: 'spiky' })
  await ui.press({ key: 'look-skin-2' })
  expect(kept.houseLook).toMatchObject({ style: 'spiky', skin: 2 })
  // Teammates see it: each pick goes to Coffeehouse's settings.
  expect(JSON.parse(looks.at(-1)!)).toMatchObject({ style: 'spiky', skin: 2 })
  await ui.press({ key: 'look-reset' })
  expect(kept.houseLook).toBeUndefined()
  expect(looks.at(-1)).toBe('null')
  expect(await ui.find({ type: 'Button', key: 'look-reset' })).toBeFalsy()
})
