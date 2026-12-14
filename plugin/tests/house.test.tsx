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
async function house($: Kit[0], on: Kit[1], surface: 'desktop' | 'terminal' = 'desktop', isInteractive = true) {
  const ran = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
  const filled: string[] = []
  const switched: string[] = []
  on('process.run', (_, e) => {
    if (e.argv.includes('history')) return ran(JSON.stringify({ messages: HISTORY }))
    if (e.argv.includes('switch')) {
      switched.push(String(e.argv[e.argv.length - 1]))
      return ran(JSON.stringify({ ok: true }))
    }
    return ran(JSON.stringify(STATUS))
  })
  on('prompt.fill', (_, e) => {
    filled.push(e.text)
    return { isFilled: true }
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
  on('ui.toast', () => ({ value: undefined }))
  on('store.get', () => ({ value: undefined }))
  on('store.delete', () => ({ value: undefined }))
  on('clock.every', () => ({ value: undefined }))
  on('clock.sleep', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/work', surface: isInteractive ? surface : null, isInteractive })
  await $.command.run({ command: 'house-next', args: '' } as unknown as Parameters<typeof $.command.run>[0])
  return { filled, switched, registered }
}

const texts = async (ui: { findAll: (q: { type: string }) => Promise<{ text?: unknown }[]> }) => (await ui.findAll({ type: 'Text' })).map(t => String(t.text ?? ''))

test('the desktop app gets /house-next too, though it starts sessions with nobody at a terminal', async ($, on) => {
  const { registered } = await house($, on, 'desktop', false)
  expect(registered).toContain('house-next')
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await texts(ui)).toContain('#general')
})

test('every screen opens from the room in one press and Back returns to the room', async ($, on) => {
  await house($, on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  // The room: its name (with what's new in the other rooms), For you, then
  // the messages, the question that needs you not repeated there.
  let t = await texts(ui)
  expect(t).toContain('#general')
  expect(t).toContain('▾ 2')
  expect(t.indexOf('FOR YOU')).toBeLessThan(t.indexOf('MESSAGES'))
  expect(t.filter(x => x === 'Can you review PR 37 today?')).toHaveLength(1)
  // A reply sits inside its message, counted under it.
  expect(t).toContain('1 reply')
  expect(t.some(x => x === 'The landing page builds clean')).toBe(false)

  for (const [open, title] of [
    ['to-rooms', 'Rooms'],
    ['to-people', "Who's here"],
    ['fy-194', 'Question'],
    ['tl-207', 'Message'],
  ] as const) {
    await ui.press({ key: open })
    t = await texts(ui)
    expect(t).toContain(title)
    expect(await ui.find({ type: 'Button', key: 'back' })).toBeTruthy()
    await ui.press({ key: 'back' })
    expect(await texts(ui)).toContain('MESSAGES')
  }
  await ui.unmount()
})

test("Who's here nests agents under their owner, and New agent starts the sentence in the chat", async ($, on) => {
  const { filled } = await house($, on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'to-people' })
  const t = await texts(ui)
  const at = (s: string) => t.indexOf(s)
  expect(at('Rushabh')).toBeLessThan(at('Web agent'))
  expect(at('Web agent')).toBeLessThan(at('QA agent'))
  expect(at('QA agent')).toBeLessThan(at('Vidushi'))
  expect(at('YOU')).toBeLessThan(at('Review agent'))
  expect(at('Review agent')).toBeLessThan(at('New agent'))
  await ui.press({ key: 'new-agent' })
  expect(filled).toEqual(['Make me a coffeehouse agent in #general that '])
  // An agent opens to its own screen, with its owner one press away.
  await ui.press({ key: 'p-Rushabh_s_web_agent' })
  expect(await texts(ui)).toContain('Rushabh’s agent ›')
  await ui.press({ key: 'owner' })
  expect(await texts(ui)).toContain('Rushabh')
  // Back walks the way it came: the agent, then Who's here, then the room.
  await ui.press({ key: 'back' })
  await ui.press({ key: 'back' })
  expect(await texts(ui)).toContain("Who's here")
  await ui.press({ key: 'back' })
  expect(await texts(ui)).toContain('MESSAGES')
  await ui.unmount()
})

test('a message opens whole with its reply; Reply starts the answer in the chat', async ($, on) => {
  const { filled } = await house($, on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'tl-200' })
  expect(await ui.find({ type: 'Markdown', text: /Does the landing page build/ })).toBeTruthy()
  expect(await texts(ui)).toContain('REPLIES')
  await ui.press({ key: 're-205' })
  // The reply links back up to its question.
  expect((await texts(ui)).some(x => x.startsWith('↑ Prats: Does the landing page build?'))).toBe(true)
  await ui.press({ key: 'reply' })
  expect(filled[0]).toBe("Reply to Rushabh's web agent's message #205 with: ")
  await ui.unmount()
})

test('rooms switch from the Rooms screen, and the terminal draws every screen too', async ($, on) => {
  const { switched } = await house($, on, 'terminal')
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'to-rooms' })
  expect(await texts(ui)).toContain('2 new')
  await ui.press({ key: 'room-solo-demo' })
  expect(switched).toEqual(['solo-demo'])
  expect(await texts(ui)).toContain('MESSAGES')
  for (const open of ['to-people', 'fy-194']) {
    await ui.press({ key: open })
    expect(await ui.find({ type: 'Button', key: 'back' })).toBeTruthy()
    await ui.press({ key: 'back' })
  }
  await ui.unmount()
})
