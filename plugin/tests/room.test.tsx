import { moreLine } from '../hooks/room-scene'
import { expect, test } from 'claude-code/testing'

import { roomView, saidHow, seatCells, SEAT_CELLS } from '../hooks/room-scene'

const PANE = {
  plugin: 'coffeehouse',
  component: 'Pane',
  requestId: 'room',
  props: {
    title: 'Coffeehouse',
    isFocused: false,
    bodyColumns: 48,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

const STATUS = {
  inRoom: true,
  name: 'Shrish',
  connected: true,
  others: ['Rushabh', 'Prats', 'karan'],
  active: ['Prats'],
  people: [
    { name: 'You', me: true, online: true, said: 'Found why I was not getting answers', ago: '10m ago', minutes: 10 },
    { name: 'Rushabh', online: true, said: 'The README should say coffeehouse', ago: '27m ago', minutes: 27 },
    { name: 'Prats', online: true, said: '#37 is reviewed and merged', ago: '39m ago', minutes: 39 },
    { name: 'Aarsh', online: false, said: 'Both gzip changes are deployed', ago: '2d ago', minutes: 2880, more: 3 },
  ],
  questions: [{ seq: 194, from: 'Rushabh', body: 'Can you review PR 37 today?', ago: '12m ago' }],
  waitingOn: [{ who: ['Prats'] }],
  unreadFrom: { Prats: 2 },
}

test('who sits where: the asker as a card, away folded, quiet people named, you last', () => {
  const view = roomView(STATUS)
  if (view.kind !== 'room') throw new Error(`expected a room, got ${view.kind}`)
  expect(view.asks.map(a => a.from)).toEqual(['Rushabh'])
  expect(view.seats.map(s => s.name)).toEqual(['Prats'])
  expect(view.seats[0]).toEqual({ who: 'Prats', name: 'Prats', said: '#37 is reviewed and merged', ago: '39m', away: false, steam: true, fresh: true, waited: true })
  expect(view.away.map(s => s.name)).toEqual(['Aarsh'])
  expect(view.away[0]?.steam).toBe(false)
  expect(view.quiet).toEqual(['karan'])
  expect(view.more).toBe(3)
  expect(view.me?.name).toBe('You')
  expect(view.me?.who).toBe('Shrish')
  expect(view.here).toBe(3)
  expect(view.active).toBe(1)
  // A relay that doesn't tell active from idle: only who is here is known.
  const before = roomView({ ...STATUS, active: undefined })
  expect(before.kind === 'room' && before.active).toBe(null)
})

test('what a message was, in a few words', () => {
  expect(saidHow('ask', ['Karthik Ravi'])).toBe('Asked Karthik Ravi')
  expect(saidHow('answer', ['Shrish', 'Rushabh'])).toBe('Answered Shrish, Rushabh')
  expect(saidHow('tell', [])).toBe('Told the room')
})

test('outside a room there is nothing to seat', () => {
  expect(roomView({ inRoom: false })).toEqual({ kind: 'outside' })
})

test('the people left off the list are counted as who they are: mostly offline', () => {
  expect(moreLine(11, 11)).toBe('+11 more spoke this week, all offline now')
  expect(moreLine(11, 9)).toBe('+11 more spoke this week, 9 offline now')
  // An older store doesn't say who of them is offline.
  expect(moreLine(3, null)).toBe('+3 more spoke this week')
  const view = roomView({ ...STATUS, people: STATUS.people.map(p => (p.more ? { ...p, moreOffline: 3 } : p)) })
  expect(view.kind === 'room' && view.moreOffline).toBe(3)
  const before = roomView(STATUS)
  expect(before.kind === 'room' && before.moreOffline).toBe(null)
})

// What the line above the prompt counts as a reply is read here: a reply to
// a question of mine, whole, until I mark it read.
test('replies to me are whole in the pane, and Mark read takes them off', async ($, on) => {
  const ran = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
  const long = ['Could you test this?', '1. Update the plugin', '2. Check the status', '3. Leave it idle', '4. Send me a question'].join('\n')
  const reply = ['It changed, but only partly.', '1. The stream has no cap', '2. The old endpoint still caps', '3. The picker calls the old one', '4. Keep the banner'].join('\n')
  const marked: string[] = []
  let status: object = {
    ...STATUS,
    questions: [{ seq: 194, from: 'Rushabh', body: long, ago: '12m ago' }],
    answers: [
      { seq: 201, from: 'Prats', body: reply, ago: '3m ago' },
      { seq: 205, from: 'karan', body: 'yes, go ahead', ago: '1m ago' },
    ],
    people: STATUS.people.map(p => (p.more ? { ...p, moreOffline: 3 } : p)),
  }
  on('process.run', (_, e) => {
    if (e.argv.includes('replies-read')) {
      marked.push(e.argv.at(-1) as string)
      status = { ...status, answers: [] }
      return ran(JSON.stringify({ ok: true }))
    }
    return ran(JSON.stringify(status))
  })
  on('session.cwd', () => ({ value: '/work' }))
  on('session.surfaces', () => ({ value: ['terminal'] }))
  on('command.register', () => ({ value: { command: 'room' } }))
  on('clock.every', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /^Could you test this/ }))?.text).toBe(long.split('\n').slice(0, 3).join('\n'))
  expect((await ui.find({ type: 'Text', text: /^Prats replied/ }))?.text).toBe('Prats replied to you')
  expect((await ui.find({ type: 'Text', text: /Keep the banner/ }))?.text).toBe(reply)
  expect((await ui.find({ type: 'Text', text: /^yes, go ahead$/ }))?.text).toBe('yes, go ahead')
  expect((await ui.find({ type: 'Button', key: 'replies-read' }))?.props.label).toBe('Mark all 2 read')
  expect((await ui.find({ type: 'Text', text: /spoke this week/ }))?.text).toBe('+3 more spoke this week, all offline now')

  // Up to the newest reply shown; the question stays until it is answered.
  await ui.press({ key: 'replies-read' })
  expect(marked).toEqual(['205'])
  expect(await ui.find({ type: 'Text', text: /replied to you/ })).toBeFalsy()
  expect(await ui.find({ type: 'Button', key: 'replies-read' })).toBeFalsy()
  expect(await ui.find({ type: 'Text', text: /^Could you test this/ })).toBeTruthy()
  await ui.unmount()
})

test('a seat is 13 by 3 cells of three words each', () => {
  const cells = seatCells('asking', true)
  const bytes = SEAT_CELLS.columns * SEAT_CELLS.rows * 3 * 4
  expect(cells.length).toBe(Math.ceil(bytes / 3) * 4)
})

test('the pane shows the room on every surface', async ($, on) => {
  on('process.run', () => ({ value: { exitCode: 0, stdout: JSON.stringify(STATUS), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('session.cwd', () => ({ value: '/work' }))
  on('session.surfaces', () => ({ value: ['desktop'] }))
  on('command.register', () => ({ value: { command: 'room' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('clock.every', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/work', surface: 'desktop', isInteractive: true })

  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /Rushabh is waiting on you/ }))?.text).toBe('Rushabh is waiting on you')
    expect(await ui.find({ type: 'Button', key: 'reply-194' })).toBeTruthy()
    expect((await ui.find({ type: 'Text', text: /merged/ }))?.text).toBe('#37 is reviewed and merged')
    expect((await ui.find({ type: 'Text', text: /^Here/ }))?.text).toBe('Here · karan')
    expect((await ui.find({ type: 'Text', text: /^Away/ }))?.text).toBe('Away · Aarsh')
    await ui.unmount()
  }
})

test('a room it cannot read says why', async ($, on) => {
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: 'no node', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('session.cwd', () => ({ value: '/work' }))
  on('session.surfaces', () => ({ value: [] }))
  on('command.register', () => ({ value: { command: 'room' } }))
  on('clock.every', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /read the room/ }))?.text).toBe("Can't read the room")
  expect((await ui.find({ type: 'Text', text: /no node/ }))?.text).toBe('no node')
  await ui.unmount()
})

const PRATS = {
  name: 'Prats',
  online: true,
  active: false,
  messages: [
    { seq: 205, kind: 'answer', to: ['Shrish', 'Rushabh'], ago: '1m ago', minutes: 1, body: 'Keep the one-folder case as it is.' },
    { seq: 196, kind: 'ask', to: ['Karthik Ravi'], ago: '1h ago', minutes: 64, body: "How's #22 going?", answered: true },
  ],
}

test('pressing a name opens their table, Ask starts a question, back returns', async ($, on) => {
  const filled: string[] = []
  const ran = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
  on('process.run', (_, e) => ran(JSON.stringify(e.argv.includes('person') ? PRATS : STATUS)))
  on('prompt.fill', (_, e) => {
    filled.push(e.text)
    return { isFilled: true }
  })
  on('session.cwd', () => ({ value: '/work' }))
  on('session.surfaces', () => ({ value: ['desktop'] }))
  on('command.register', () => ({ value: { command: 'room' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('clock.every', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/work', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /active · / }))?.text).toContain('1 active · 2 idle')
  await ui.press({ key: 'open-Prats' })

  expect((await ui.find({ type: 'Text', text: /^Idle/ }))?.text).toBe('Idle')
  expect((await ui.find({ type: 'Text', text: /Asked/ }))?.text).toBe('Asked Karthik Ravi ✓')
  expect((await ui.find({ type: 'Markdown', text: /one-folder/ }))?.text).toBe('Keep the one-folder case as it is.')

  await ui.press({ key: 'ask-Prats' })
  expect(filled).toEqual(["Ask Prats's Claude "])

  await ui.press({ key: 'back' })
  expect((await ui.find({ type: 'Text', text: /^Here/ }))?.text).toBe('Here · karan')
  await ui.unmount()
})

test('the room stays where it was found when the session moves to another folder', async ($, on) => {
  let cwd = '/work'
  const ran = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
  // Only the project folder has a room; a subfolder or another checkout has none.
  on('process.run', (_, e) => ran(JSON.stringify(e.init?.env?.CLAUDE_PROJECT_DIR === '/work' ? STATUS : { inRoom: false })))
  on('session.cwd', () => ({ value: cwd }))
  on('session.surfaces', () => ({ value: ['desktop'] }))
  on('command.register', () => ({ value: { command: 'room' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('store.get', () => ({ value: undefined }))
  on('store.delete', () => ({ value: undefined }))
  on('clock.every', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/work', surface: 'desktop', isInteractive: true })
  cwd = '/work-copy/plugin'
  // The person runs /room, which reads the room again.
  await $.command.run({ command: 'room', args: '' } as unknown as Parameters<typeof $.command.run>[0])

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /^Here/ }))?.text).toBe('Here · karan')
  await ui.unmount()
})

test('marks say what words would: a dot for unread, a bubble for a wait, Ask on hover', async ($, on) => {
  const ran = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
  const filled: string[] = []
  on('process.run', () => ran(JSON.stringify(STATUS)))
  on('prompt.fill', (_, e) => {
    filled.push(e.text)
    return { isFilled: true }
  })
  on('session.cwd', () => ({ value: '/work' }))
  on('session.surfaces', () => ({ value: ['desktop'] }))
  on('command.register', () => ({ value: { command: 'room' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('clock.every', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/work', surface: 'desktop', isInteractive: true })

  const desk = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const alts = (await desk.findAll({ type: 'Svg' })).map(svg => svg.props.alt)
  expect(alts).toContain("You're waiting on their answer")
  expect((await desk.find({ type: 'Text', text: /●/ }))).toBeTruthy()
  await desk.press({ key: 'quick-Prats' })
  expect(filled).toEqual(["Ask Prats's Claude "])
  await desk.unmount()

  // The terminal has no pointer to hover with, so no hidden Ask is drawn.
  const term = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await term.find({ type: 'Button', key: 'quick-Prats' })).toBeFalsy()
  await term.unmount()
})

// The test kit raises no ui.close of a person's, so this starts where the
// person's close leaves the store.
test('closed by the person, the pane stays shut next session until /coffeehouse:room', async ($, on) => {
  const ran = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
  const opened: string[] = []
  const kept = new Map<string, unknown>([['roomClosed', true]])
  on('process.run', () => ran(JSON.stringify(STATUS)))
  on('session.cwd', () => ({ value: '/work' }))
  on('session.surfaces', () => ({ value: ['desktop'] }))
  on('command.register', () => ({ value: { command: 'room' } }))
  on('ui.open', (_, e) => {
    opened.push(e.id)
    return { value: { isPlaced: true } }
  })
  on('store.get', (_, e) => ({ value: kept.get(e.key) }))
  on('store.set', (_, e) => {
    kept.set(e.key, e.value)
    return { value: undefined }
  })
  on('store.delete', (_, e) => {
    kept.delete(e.key)
    return { value: undefined }
  })
  on('clock.every', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/work', surface: 'desktop', isInteractive: true })
  expect(opened).toEqual([])

  await $.command.run({ command: 'room', args: '' } as unknown as Parameters<typeof $.command.run>[0])
  expect(opened).toEqual(['room'])
  expect(kept.has('roomClosed')).toBe(false)

  await $.session.start({ cwd: '/work', surface: 'desktop', isInteractive: true })
  expect(opened).toEqual(['room', 'room'])
})
