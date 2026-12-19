import { expect, test } from 'claude-code/testing'
import type { RenderNode } from 'claude-code'

import type { Actions, El, HouseData } from '../hooks/house-model'
import { contextOf, homeModel, openedModel, roomModel, roomsModel } from '../hooks/house-model'
import { kitOf } from '../hooks/house-kit'
import { terminalHome, terminalMessage, terminalRoom, terminalRooms } from '../hooks/house-terminal'
import { appHome, appMessage, appRoom, appRooms } from '../hooks/house-app'
import { peopleOf } from '../hooks/house-scene'
import type { InRoom, Screen } from '../hooks/house-scene'
import { roomView } from '../hooks/room-scene'
import type { Status } from '../hooks/room-scene'
import { abilitiesOf } from '../hooks/surface'
import type { Heard } from '../types'

// Whether an action exists is decided once, in a screen's model
// (house-model.ts); each look's renderer only draws it (AGENTS.md,
// principle 7). This draws each split screen's model straight through both
// renderers, with no pane around them, and checks that every action the
// model has is drawn in the terminal (wide, narrow and short) and in the
// app, and that neither renderer draws an action the model doesn't have.
// The only actions one look leaves out are the ones it can't draw, each
// listed below with why (and in plugin/tests/surface-allowlist.ts where the
// pane walk meets them).

const APP_ONLY: { id: RegExp; why: string }[] = [
  { id: /-chat$/, why: "the chat working on an item opens by a claude:// link, which only the desktop app opens" },
]
// Drawn in place of the bar's icons by an app that has none to draw: the
// same three as the bar, so not drawn by one that has them, nor the terminal.
const NO_ICONS_ONLY = /^tl-\d+-reply$/
// Not actions of a model: the reply box's field and its send icon.
const FIELD = /^(input:reply-\d+|reply-\d+-send)$/

const msg = (seq: number, from: string, kind: string, to: string[], body: string, extra: Partial<Heard> = {}): Heard => ({ seq, from, kind, to, ago: `${seq % 60}m ago`, minutes: seq % 60, body, reactions: [], agent: 'Claude', ...extra })
const HISTORY: Heard[] = [
  msg(207, 'Prats', 'tell', [], 'Launch post is up for review'),
  msg(205, "Rushabh's web agent", 'answer', ['Prats'], 'The landing page builds clean', { replyTo: 200 }),
  msg(200, 'Prats', 'ask', ["Rushabh's web agent"], 'Does the landing page build?'),
  msg(194, 'Rushabh', 'ask', ['Shrish'], 'Can you review PR 37 today?'),
  msg(190, 'Shrish', 'ask', ['Prats'], 'Can you try the invite link?'),
]
const PR37 = { url: 'https://github.com/acme/app/pull/37', number: 37, repo: 'app', title: 'Rewrite the README', state: 'open' }
const MOVES = {
  yours: [
    { key: 'github.com/acme/app#37|Rushabh', seq: 194, who: 'Rushabh', from: 'Rushabh', kind: 'review', line: 'Review PR 37 · Rewrite the README', ago: '12m', pr: PR37, body: 'Can you review PR 37 today?', acted: [{ kind: 'started', what: 'review', state: 'working', by: 'You', ago: '2m', chat: 'local_abc-123' }] },
    { key: 'seq:207|Prats', seq: 207, who: 'Prats', from: 'Prats', kind: 'answer', line: 'Launch post is up for review', ago: '2h', body: 'Launch post is up for review', draft: 'Yes, it is up on staging.' },
  ],
  waiting: [{ key: 'seq:190|Prats', seq: 190, who: 'Prats', kind: 'waiting', line: 'Can you try the invite link?', ago: '1d', body: 'Can you try the invite link?' }],
  closed: [{ key: 'github.com/acme/app#12|x', seq: 0, who: 'GitHub', kind: 'closed', line: 'PR 12 · Fix the build', ago: '3h', why: 'merged' }],
  github: 'on',
}
const STATUS = {
  inRoom: true,
  name: 'Shrish',
  connected: true,
  room: 'general',
  rooms: [{ name: 'general', joined: true, here: true }],
  elsewhere: [],
  members: [
    { name: 'Shrish', me: true, state: 'active' },
    { name: 'Rushabh', state: 'idle' },
    { name: 'Prats', state: 'active' },
  ],
  people: [{ name: 'You', me: true, online: true, said: '', ago: '' }],
  needsYou: [
    { seq: 194, from: 'Rushabh', kind: 'ask', to: ['Shrish'], body: 'Can you review PR 37 today?', ago: '12m ago', mine: 'seen', reactions: [] },
    { seq: 207, from: 'Prats', kind: 'answer', to: ['Shrish'], body: 'Launch post is up for review', ago: '2h ago', mine: null, reactions: [], replyTo: { seq: 150, from: 'Shrish', body: 'Is the launch post ready?' } },
  ],
  needsYouCount: 2,
  fresh: [],
  freshSeqs: [207],
  freshCount: 1,
  freshUpTo: 207,
  moves: MOVES,
  sentForYou: [{ seq: 9, to: ['Rushabh'], body: 'Please review PR 193.', ago: '2m' }],
} as unknown as Status

const EL = { Box: 'Box', Text: 'Text', Button: 'Button', Markdown: 'Markdown', Input: 'Input' } as unknown as El
const APP_EL = { ...EL, Svg: 'Svg' } as unknown as El
// Every action a press can run, doing nothing.
const ACT = new Proxy({}, { get: () => () => undefined }) as Actions

type Surface = { name: string; el: El; e: Parameters<typeof abilitiesOf>[0] }
const TERMINALS: Surface[] = [
  { name: 'terminal', el: EL, e: { surface: 'terminal', props: { bodyColumns: 100, scroll: { bodyRows: 40 } } } },
  { name: 'terminal, narrow and short', el: EL, e: { surface: 'terminal', props: { bodyColumns: 40, placement: 'inline', scroll: { bodyRows: 7 } } } },
]
const APP: Surface = { name: 'desktop', el: APP_EL, e: { surface: 'desktop', props: { bodyColumns: 100 } } }

function data(s: Surface, over: Partial<HouseData> = {}): HouseData {
  const view = roomView(STATUS) as InRoom
  return {
    can: abilitiesOf(s.e, s.el),
    nav: [{ kind: 'room' }] as Screen[],
    view,
    heard: HISTORY,
    people: peopleOf(view, HISTORY),
    me: 'Shrish',
    shown: 20,
    offlineOpen: false,
    making: false,
    invite: null,
    copied: false,
    drawnDraft: null,
    hasDraft: false,
    longDraft: false,
    to: null,
    replyTo: null,
    sending: false,
    forYouOnly: false,
    roomOpen: false,
    closedOpen: true,
    faces: 'initials',
    look: null,
    drawnReply: null,
    hasReply: false,
    roomName: '',
    lookOpen: false,
    roomPrivate: false,
    addName: '',
    cafe: false,
    originals: [207],
    ...over,
  }
}

// The ids of a model's actions: anything shaped as one, however deep.
function modelIds(model: unknown): string[] {
  const ids: string[] = []
  const walk = (x: unknown) => {
    if (Array.isArray(x)) return x.forEach(walk)
    if (!x || typeof x !== 'object') return
    const o = x as Record<string, unknown>
    if (typeof o.id === 'string' && typeof o.run === 'function') ids.push(o.id)
    for (const v of Object.values(o)) walk(v)
  }
  walk(model)
  return [...new Set(ids)].sort()
}
// The ids of what a drawing lets a person press or type in, as
// surface-parity.test.tsx counts them.
function drawnIds(node: unknown): string[] {
  const ids: string[] = []
  const walk = (x: unknown) => {
    if (Array.isArray(x)) return x.forEach(walk)
    if (!x || typeof x !== 'object') return
    const n = x as { type?: string; props?: { key?: unknown }; children?: unknown[] }
    if (n.type === 'Button') ids.push(String(n.props?.key).replace(/~\d+$/, ''))
    if (n.type === 'Input') ids.push(`input:${String(n.props?.key)}`)
    walk(n.children)
  }
  walk(node)
  return [...new Set(ids)].sort()
}

type Screen_ = { name: string; over?: Partial<HouseData>; model: (d: HouseData) => unknown; terminal: (d: HouseData, m: never) => unknown; app: (d: HouseData, m: never) => unknown }
// Who's here, drawn by house-screens.tsx: nothing here.
const none = (): RenderNode => ''
const SCREENS: Screen_[] = [
  {
    name: 'activity',
    model: d => homeModel(contextOf(d), ACT),
    terminal: (d, m) => terminalHome(EL, kitOf(EL, contextOf(d), ACT), d.can, m, none),
    app: (d, m) => appHome(APP_EL, kitOf(APP_EL, contextOf(d), ACT), d.can, m, none),
  },
  {
    name: 'activity, replying to an item',
    over: { replyTo: { seq: 190, from: 'Shrish', kind: 'ask' } },
    model: d => homeModel(contextOf(d), ACT),
    terminal: (d, m) => terminalHome(EL, kitOf(EL, contextOf(d), ACT), d.can, m, none),
    app: (d, m) => appHome(APP_EL, kitOf(APP_EL, contextOf(d), ACT), d.can, m, none),
  },
  ...[194, 200, 190, 207].map(seq => ({
    name: `message ${seq}, opened`,
    over: { nav: [{ kind: 'room' }, { kind: 'message', seq }] as Screen[] },
    model: (d: HouseData) => openedModel(contextOf(d), ACT, seq),
    terminal: (d: HouseData, m: never) => terminalMessage(EL, kitOf(EL, contextOf(d), ACT), m),
    app: (d: HouseData, m: never) => appMessage(APP_EL, kitOf(APP_EL, contextOf(d), ACT), m),
  })),
  {
    name: 'rooms',
    over: { nav: [{ kind: 'room' }, { kind: 'rooms' }] as Screen[] },
    model: d => roomsModel(contextOf(d), ACT),
    terminal: (d, m) => terminalRooms(EL, kitOf(EL, contextOf(d), ACT), d.can, m),
    app: (d, m) => appRooms(APP_EL, kitOf(APP_EL, contextOf(d), ACT), m),
  },
  {
    name: 'room timeline',
    over: { roomOpen: true, shown: 3 },
    model: d => roomModel(contextOf(d), ACT),
    terminal: (d, m) => terminalRoom(EL, kitOf(EL, contextOf(d), ACT), d.can, m, none, none),
    app: (d, m) => appRoom(APP_EL, kitOf(APP_EL, contextOf(d), ACT), m, none, none),
  },
  {
    name: 'room timeline, replying',
    over: { roomOpen: true, replyTo: { seq: 194, from: 'Rushabh', kind: 'ask' } },
    model: d => roomModel(contextOf(d), ACT),
    terminal: (d, m) => terminalRoom(EL, kitOf(EL, contextOf(d), ACT), d.can, m, none, none),
    app: (d, m) => appRoom(APP_EL, kitOf(APP_EL, contextOf(d), ACT), m, none, none),
  },
]

for (const screen of SCREENS) {
  for (const s of [...TERMINALS, APP]) {
    test(`each action of the ${screen.name} model is drawn, and only those (${s.name})`, () => {
      const d = data(s, screen.over)
      const m = screen.model(d) as never
      const model = modelIds(m)
      expect(model.length).toBeGreaterThan(0)
      const drawn = drawnIds(s === APP ? screen.app(d, m) : screen.terminal(d, m))
      const leftOut = model.filter(id => !drawn.includes(id) && !NO_ICONS_ONLY.test(id) && !(s !== APP && APP_ONLY.some(a => a.id.test(id))))
      expect(leftOut).toEqual([])
      const added = drawn.filter(id => !model.includes(id) && !FIELD.test(id))
      expect(added).toEqual([])
    })
  }
}

test('the actions one look leaves out are ones a model really has, so the lists only name what exists', () => {
  const home = modelIds(homeModel(contextOf(data(APP)), ACT))
  for (const a of APP_ONLY) expect(home.some(id => a.id.test(id))).toBe(true)
  const room = modelIds(roomModel(contextOf(data(APP, { roomOpen: true })), ACT))
  expect(room.some(id => NO_ICONS_ONLY.test(id))).toBe(true)
})
