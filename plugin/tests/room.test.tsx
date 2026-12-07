import { moreLine } from '../hooks/room-scene'
import { expect, test } from 'claude-code/testing'

import { CLIP_ROWS, clip, heardHow, roomView, rowsOf, saidHow, seatCells, SEAT_CELLS } from '../hooks/room-scene'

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

test('a message counts the rows it wraps to, not just its lines', () => {
  expect(CLIP_ROWS).toBe(5)
  expect(rowsOf('one line', 48)).toBe(1)
  expect(rowsOf('a\nb\nc\nd\ne', 48)).toBe(5)
  expect(rowsOf('a\n\nb', 48)).toBe(3)
  expect(rowsOf('x'.repeat(900), 48)).toBe(19)
  expect(rowsOf('x'.repeat(48), 48)).toBe(1)
  expect(rowsOf('x', 0)).toBe(1)
})

test('a clipped message keeps whole lines up to five rows, cuts the next at a word, and closes an open fence', () => {
  expect(clip('one\ntwo', 48, 5)).toEqual({ text: 'one\ntwo', hidden: 0 })
  expect(clip('a\nb\nc\nd\ne\nf\ng', 48, 5)).toEqual({ text: 'a\nb\nc\nd\ne…', hidden: 2 })
  // A long paragraph is cut at a word inside the rows left.
  const words = Array.from({ length: 60 }, (_, n) => `w${n}`).join(' ')
  const cut = clip(`**Plan**\n${words}`, 20, 3)
  expect(rowsOf(cut.text, 20)).toBeLessThanOrEqual(3)
  expect(cut.text.startsWith('**Plan**\nw0 w1')).toBe(true)
  expect(cut.text.endsWith('…')).toBe(true)
  expect(cut.hidden).toBe(rowsOf(`**Plan**\n${words}`, 20) - 3)
  // Cut inside a code block: the fence is closed so the rest isn't code.
  expect(clip('intro\n```\nl1\nl2\nl3\nl4\nl5\nl6\n```', 48, 4).text).toBe('intro\n```\nl1\nl2…\n```')
})

test('who said what to whom, as a sentence, with you for me', () => {
  expect(heardHow('Rushabh', 'answer', ['Anay'], 'Anay')).toEqual({ who: 'Rushabh', verb: 'answered', to: 'you', mine: false, forMe: true })
  expect(heardHow('Anay', 'ask', ['Rushabh', 'Prats'], 'Anay')).toEqual({ who: 'You', verb: 'asked', to: 'Rushabh, Prats', mine: true, forMe: false })
  expect(heardHow('Prats', 'tell', [], 'Anay')).toEqual({ who: 'Prats', verb: 'told', to: 'the room', mine: false, forMe: false })
  expect(heardHow('Sam', 'tell', ['Anay', 'Prats'], 'Anay').to).toBe('you, Prats')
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

// The pane in parts: what needs me in red, what I set aside in grey, then
// what's new since I looked with a dot each, a reply to my own question
// first; then who is in the room.
test('the pane puts what needs you apart from what is new, each under its heading', async ($, on) => {
  const ran = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
  const reply = ['It changed, but only partly.', '1. The stream has no cap', '2. The old endpoint still caps', '3. The picker calls the old one', '4. Keep the banner', '5. Ship it'].join('\n')
  const status = {
    ...STATUS,
    fresh: [
      { seq: 201, from: 'Prats', kind: 'answer', to: ['Shrish'], replyToMe: true, body: reply, ago: '3m ago' },
      { seq: 207, from: 'karan', kind: 'tell', to: [], replyToMe: false, body: 'Hi all, launch post is up for review', ago: '1h ago' },
      { seq: 206, from: 'Rushabh', kind: 'ask', to: ['Prats'], replyToMe: false, body: 'are you free for a user test?', ago: '2h ago' },
    ],
    freshCount: 3,
    freshUpTo: 207,
  }
  on('process.run', () => ran(JSON.stringify(status)))
  on('session.cwd', () => ({ value: '/work' }))
  on('session.surfaces', () => ({ value: ['terminal'] }))
  on('command.register', () => ({ value: { command: 'room' } }))
  on('clock.every', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
  const at = (text: string) => texts.indexOf(text)
  expect(at('NEEDS YOU · 1')).toBeGreaterThan(-1)
  expect(at('Rushabh is waiting on you')).toBeGreaterThan(at('NEEDS YOU · 1'))
  expect(at('NEW SINCE YOU LOOKED · 3')).toBeGreaterThan(at('Rushabh is waiting on you'))
  expect(at('IN THE ROOM')).toBeGreaterThan(at('NEW SINCE YOU LOOKED · 3'))
  expect(at('#37 is reviewed and merged')).toBeGreaterThan(at('IN THE ROOM'))
  // Who each new one came from and went to: a reply to me says so, in blue.
  expect(at('Prats replied to you')).toBeGreaterThan(at('NEW SINCE YOU LOOKED · 3'))
  expect(texts).toContain('karan to the room')
  expect(texts).toContain('Rushabh asked Prats')
  // A long one shows its first rows, as History does, and opens whole.
  expect((await ui.find({ type: 'Markdown', text: /only partly/ }))?.text).not.toContain('Ship it')
  await ui.press({ key: 'more-201' })
  expect((await ui.find({ type: 'Markdown', text: /only partly/ }))?.text).toBe(reply)
  // Nothing set aside, so no Open questions.
  expect(texts.some(t => /^OPEN QUESTIONS/.test(t))).toBe(false)
  await ui.unmount()
})

// Mark all read reaches the newest of what's new, shown or not, and takes
// it all off; the question that needs me stays until it is answered.
test('Mark all read takes what is new off the pane, and the question stays', async ($, on) => {
  const ran = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
  const marked: string[] = []
  let status: object = {
    ...STATUS,
    fresh: [{ seq: 205, from: 'karan', kind: 'answer', to: ['Shrish'], replyToMe: true, body: 'yes, go ahead', ago: '1m ago' }],
    freshCount: 12,
    freshUpTo: 230,
    people: STATUS.people.map(p => (p.more ? { ...p, moreOffline: 3 } : p)),
  }
  on('process.run', (_, e) => {
    if (e.argv.includes('looked')) {
      marked.push(e.argv.at(-1) as string)
      status = { ...status, fresh: [], freshCount: 0, freshUpTo: null }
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
  expect((await ui.find({ type: 'Text', text: /^karan replied/ }))?.text).toBe('karan replied to you')
  expect((await ui.find({ type: 'Text', text: /more in History/ }))?.text).toBe('+11 more in History')
  expect((await ui.find({ type: 'Text', text: /spoke this week/ }))?.text).toBe('+3 more spoke this week, all offline now')

  await ui.press({ key: 'looked' })
  expect(marked).toEqual(['230'])
  expect(await ui.find({ type: 'Text', text: /replied to you/ })).toBeFalsy()
  expect(await ui.find({ type: 'Text', text: /^NEW SINCE/ })).toBeFalsy()
  expect(await ui.find({ type: 'Button', key: 'looked' })).toBeFalsy()
  expect(await ui.find({ type: 'Text', text: /^Rushabh is waiting on you$/ })).toBeTruthy()
  await ui.unmount()
})

// Later lets a question go without answering it: it leaves Needs you for
// Open questions, grey, where Reply still answers it and Undo brings it back.
test('a reply Claude drafted waits on the card whole: Send sends it as shown, Edit puts it in the prompt', async ($, on) => {
  const ran = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
  const SEND = 'mcp__plugin_coffeehouse_coffeehouse__pair_send'
  const draft = 'Yes, today after lunch. I want to try the branch first.'
  const asked = { ...STATUS.questions[0]!, draft }
  let status: object = { ...STATUS, questions: [asked] }
  const calls: object[] = []
  const filled: string[] = []
  const toasts: string[] = []
  const logs: string[] = []
  on('process.run', () => ran(JSON.stringify(status)))
  // The op $.tool.list, beneath the plugin (typed as the tool pool's event).
  ;(on as any)('tool.list', () => ({ value: [{ name: 'Read' }, { name: SEND }] }))
  on('mcp.call', (_, e) => {
    calls.push(e)
    // Answered: the question leaves the pane.
    status = STATUS_ANSWERED
    return { value: { content: [{ type: 'text', text: 'Sent as #231 to Rushabh.' }], isError: false } }
  })
  on('prompt.fill', (_, e) => {
    filled.push(e.text)
    return { isFilled: true }
  })
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  on('ui.log', (_, e) => {
    logs.push(e.text)
    return { value: undefined }
  })
  on('session.cwd', () => ({ value: '/work' }))
  on('session.surfaces', () => ({ value: ['desktop'] }))
  on('command.register', () => ({ value: { command: 'room' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('clock.every', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  const STATUS_ANSWERED = { ...STATUS, questions: [] }

  await $.session.start({ cwd: '/work', surface: 'desktop', isInteractive: true })
  for (const surface of ['desktop', 'terminal'] as const) {
    status = { ...STATUS, questions: [asked] }
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /^Suggested reply/ }))?.text).toBe('Suggested reply · from this session')
    expect((await ui.find({ type: 'Text', text: draft }))?.text).toBe(draft)
    // Send and Edit stand in for Reply; Later stays.
    expect(await ui.find({ type: 'Button', key: 'reply-194' })).toBeFalsy()
    expect(await ui.find({ type: 'Button', key: 'later-194' })).toBeTruthy()

    await ui.press({ key: 'edit-194' })
    expect(filled.at(-1)).toBe(`Reply to Rushabh's question #194: ${draft}`)

    await ui.press({ key: 'send-194' })
    // Straight to Coffeehouse's own server, as the tool's name names it.
    expect(calls.at(-1)).toMatchObject({ server: 'plugin_coffeehouse_coffeehouse', tool: 'pair_send', args: { kind: 'answer', reply_to: 194, body: draft } })
    expect(toasts.at(-1)).toBe('Sent to Rushabh')
    expect(logs.at(-1)).toBe(`Sent to Rushabh: ${draft}`)
    expect(await ui.find({ type: 'Text', text: /^NEEDS YOU/ })).toBeFalsy()
    await ui.unmount()
  }
})

test('where the engine refuses a direct call to the server (before 2.1.335), Send goes as a tool call, with the press as consent', async ($, on) => {
  const ran = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
  const SEND = 'mcp__plugin_coffeehouse_coffeehouse__pair_send'
  const draft = 'Yes, today after lunch.'
  const calls: object[] = []
  const toasts: string[] = []
  on('process.run', () => ran(JSON.stringify({ ...STATUS, questions: [{ ...STATUS.questions[0]!, draft }] })))
  ;(on as any)('tool.list', () => ({ value: [{ name: SEND }] }))
  on('mcp.call', () => ({ deny: 'plugins may not call MCP servers here' }))
  on('tool.call', (_, e) => {
    calls.push(e)
    return { result: 'Sent as #231.', text: 'Sent as #231.' }
  })
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  on('ui.log', () => ({ value: undefined }))
  on('session.cwd', () => ({ value: '/work' }))
  on('session.surfaces', () => ({ value: ['desktop'] }))
  on('command.register', () => ({ value: { command: 'room' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('clock.every', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/work', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'send-194' })
  expect(calls).toHaveLength(1)
  expect(calls[0]).toMatchObject({ tool: SEND, kind: 'answer', reply_to: 194, body: draft })
  expect((calls[0] as { consent?: string }).consent).toContain('pressed Send on the suggested reply')
  expect(toasts.at(-1)).toBe('Sent to Rushabh')
  await ui.unmount()
})

test('Later sets a question aside, and Undo puts it back', async ($, on) => {
  const ran = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
  const asked = STATUS.questions[0]!
  const calls: string[] = []
  const commands: string[] = []
  let status: object = STATUS
  on('process.run', (_, e) => {
    const step = e.argv.at(-2)
    if (step === 'later' || step === 'undo-later') {
      calls.push(`${step} ${e.argv.at(-1)}`)
      status = step === 'later' ? { ...STATUS, questions: [], later: [asked] } : STATUS
      return ran(JSON.stringify({ ok: true }))
    }
    return ran(JSON.stringify(status))
  })
  on('command.run', (_, e) => {
    commands.push(e.command)
    return { text: '' }
  })
  on('session.cwd', () => ({ value: '/work' }))
  on('session.surfaces', () => ({ value: ['desktop'] }))
  on('command.register', () => ({ value: { command: 'room' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('clock.every', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/work', surface: 'desktop', isInteractive: true })
  for (const surface of ['desktop', 'terminal'] as const) {
    status = STATUS
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /^NEEDS YOU/ }))?.text).toBe('NEEDS YOU · 1')
    await ui.press({ key: 'later-194' })
    expect(calls.at(-1)).toBe('later 194')
    expect(await ui.find({ type: 'Text', text: /^NEEDS YOU/ })).toBeFalsy()
    expect(await ui.find({ type: 'Text', text: /is waiting on you/ })).toBeFalsy()
    expect((await ui.find({ type: 'Text', text: /^OPEN QUESTIONS/ }))?.text).toBe('OPEN QUESTIONS · 1')
    expect((await ui.find({ type: 'Text', text: /asked you$/ }))?.text).toBe('Rushabh asked you')
    // Reply still answers it, through the inbox as the red card's does.
    await ui.press({ key: 'reply-194' })
    expect(commands.at(-1)).toBe('coffeehouse:inbox')
    await ui.press({ key: 'undo-later-194' })
    expect(calls.at(-1)).toBe('undo-later 194')
    expect((await ui.find({ type: 'Text', text: /^NEEDS YOU/ }))?.text).toBe('NEEDS YOU · 1')
    expect(await ui.find({ type: 'Text', text: /^OPEN QUESTIONS/ })).toBeFalsy()
    await ui.unmount()
  }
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
test('closed by the person, the pane stays shut next session until /room', async ($, on) => {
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

const EIGHT = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', '**LAST** LINE'].join('\n')
const heard = (seq: number, from: string, kind: string, to: string[], body: string, extra: object = {}) => ({ seq, from, kind, to, ago: `${seq}m ago`, minutes: seq, body, ...extra })
// STATUS names me Shrish. Newest first.
const HISTORY = {
  messages: [
    heard(302, 'Shrish', 'answer', ['Prats'], 'my answer'),
    heard(301, 'Rushabh', 'tell', [], 'short note'),
    heard(300, 'Prats', 'ask', ['Shrish'], EIGHT, { answered: true }),
  ],
}

// A desktop session in a room whose check-inbox answers status, person and
// history from what the test holds.
async function inRoom($: Parameters<Parameters<typeof test>[1]>[0], on: Parameters<Parameters<typeof test>[1]>[1], said: { history: { messages: unknown[] }; person: unknown; reads?: string[][] }) {
  const ran = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
  on('process.run', (_, e) => {
    said.reads?.push(e.argv)
    return ran(JSON.stringify(e.argv.includes('history') ? said.history : e.argv.includes('person') ? said.person : STATUS))
  })
  on('session.cwd', () => ({ value: '/work' }))
  on('session.surfaces', () => ({ value: ['desktop'] }))
  on('command.register', () => ({ value: { command: 'room' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('store.get', () => ({ value: undefined }))
  on('store.delete', () => ({ value: undefined }))
  on('clock.every', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/work', surface: 'desktop', isInteractive: true })
}

test('History lists everyone\'s messages newest first, each a sentence, with you for me', async ($, on) => {
  await inRoom($, on, { history: structuredClone(HISTORY), person: PRATS })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'history' })
  expect(await ui.find({ type: 'Text', text: /^History$/ })).toBeTruthy()
  expect((await ui.find({ type: 'Text', text: /You answered/ }))?.text).toBe('You answered Prats')
  expect((await ui.find({ type: 'Text', text: /told the room/ }))?.text).toBe('Rushabh told the room')
  expect((await ui.find({ type: 'Text', text: /Prats asked/ }))?.text).toBe('Prats asked you ✓')
  await ui.unmount()
})

test('a long message is clipped as markdown, says how much is left, and opens whole', async ($, on) => {
  const said = { history: structuredClone(HISTORY), person: PRATS }
  await inRoom($, on, said)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'history' })
  expect((await ui.find({ type: 'Markdown', text: /^one/ }))?.text).toBe('one\ntwo\nthree\nfour\nfive…')
  expect(await ui.find({ type: 'Button', key: 'more-301' })).toBeFalsy()
  expect((await ui.find({ type: 'Button', key: 'more-300' }))?.props.label).toBe('▸ 3 more lines')
  await ui.press({ key: 'more-300' })
  expect((await ui.find({ type: 'Markdown', text: /^one/ }))?.text).toBe(EIGHT)
  expect((await ui.find({ type: 'Button', key: 'more-300' }))?.props.label).toBe('▾ less')
  // A new message arrives: the opened one stays open, the new one is listed.
  said.history.messages.unshift(heard(304, 'Karthik', 'tell', [], 'newest'))
  await $.command.run({ command: 'room', args: 'history' } as unknown as Parameters<typeof $.command.run>[0])
  expect(await ui.find({ type: 'Markdown', text: /newest/ })).toBeTruthy()
  expect((await ui.find({ type: 'Markdown', text: /^one/ }))?.text).toBe(EIGHT)
  await ui.press({ key: 'back' })
  expect((await ui.find({ type: 'Text', text: /^Here/ }))?.text).toBe('Here · karan')
  await ui.unmount()
})

test('/room history opens the pane at History', async ($, on) => {
  await inRoom($, on, { history: HISTORY, person: PRATS })
  await $.command.run({ command: 'room', args: 'history' } as unknown as Parameters<typeof $.command.run>[0])
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /^History$/ }))?.text).toBe('History')
  expect((await ui.find({ type: 'Text', text: /told the room/ }))).toBeTruthy()
  await ui.unmount()
})

test("a teammate's table clips a long message and opens it whole", async ($, on) => {
  const person = { ...PRATS, messages: [{ ...PRATS.messages[0], body: EIGHT }, PRATS.messages[1]] }
  await inRoom($, on, { history: HISTORY, person })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'open-Prats' })
  expect((await ui.find({ type: 'Markdown', text: /^one/ }))?.text).toBe('one\ntwo\nthree\nfour\nfive…')
  await ui.press({ key: 'more-205' })
  expect((await ui.find({ type: 'Markdown', text: /^one/ }))?.text).toBe(EIGHT)
  // The short one has no button.
  expect(await ui.find({ type: 'Button', key: 'more-196' })).toBeFalsy()
  await ui.unmount()
})

// The test kit raises no ui.close, so this checks the reset a plain
// /room does; closing the pane runs the same one.
test('a plain /room opens at the room and stops reading History', async ($, on) => {
  const reads: string[][] = []
  await inRoom($, on, { history: HISTORY, person: PRATS, reads })
  await $.command.run({ command: 'room', args: 'history' } as unknown as Parameters<typeof $.command.run>[0])
  reads.length = 0
  await $.command.run({ command: 'room', args: '' } as unknown as Parameters<typeof $.command.run>[0])
  expect(reads.some(argv => argv.includes('history'))).toBe(false)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /^Here/ }))?.text).toBe('Here · karan')
  await ui.unmount()
})

// The line above the prompt says a reply waits and pressing it is the way to
// it, so the press has to land on the room view, where the reply and Mark all
// read are, whatever the pane was showing: as typing /room does.
test("the bar's button brings the pane back from History or a table to the room, where the reply is", async ($, on) => {
  const ran = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
  const status = {
    ...STATUS,
    replies: [{ who: 'Prats', quote: 'yes, go ahead' }],
    fresh: [{ seq: 205, from: 'Prats', kind: 'answer', to: ['Shrish'], replyToMe: true, body: 'yes, go ahead', ago: '1m ago' }],
    freshCount: 1,
    freshUpTo: 205,
  }
  on('process.run', (_, e) => ran(JSON.stringify(e.argv.includes('history') ? HISTORY : e.argv.includes('person') ? PRATS : status)))
  on('session.cwd', () => ({ value: '/work' }))
  on('session.surfaces', () => ({ value: ['desktop'] }))
  on('command.register', () => ({ value: { command: 'room' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('store.get', () => ({ value: undefined }))
  on('store.delete', () => ({ value: undefined }))
  on('clock.every', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/work', surface: 'desktop', isInteractive: true })

  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const bar = await $.ui.mount({ plugin: 'coffeehouse', surface: 'desktop', component: 'AbovePrompt', props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 5, bodyColumns: 160, scroll: { offset: 0, bodyRows: 4 }, view: {} } })
  const onRoom = async () => Boolean(await pane.find({ type: 'Button', key: 'looked' })) && Boolean(await pane.find({ type: 'Text', text: /^Prats replied to you$/ }))
  expect(await onRoom()).toBe(true)

  await pane.press({ key: 'history' })
  expect(await pane.find({ type: 'Text', text: /^History$/ })).toBeTruthy()
  expect(await onRoom()).toBe(false)
  await bar.press({ key: 'room' })
  expect(await pane.find({ type: 'Text', text: /^History$/ })).toBeFalsy()
  expect(await onRoom()).toBe(true)

  await pane.press({ key: 'open-Prats' })
  expect(await onRoom()).toBe(false)
  await bar.press({ key: 'room' })
  expect(await onRoom()).toBe(true)
  await pane.unmount()
  await bar.unmount()
})
