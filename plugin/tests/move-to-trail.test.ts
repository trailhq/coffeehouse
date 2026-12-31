import { expect, test } from 'claude-code/testing'

import { MOVE, MOVE_QUESTION, OFF_HERE, STAY } from '../hooks/move-to-trail'

const MOVED = "You're on Trail now, with your rooms, names and settings."

// The engine beneath the plugin. `check`: what the script says after the first
// turn; `answer`: what the person picks, or why nothing was picked.
function engine(on: any, opts: { check?: object; answer?: string; closed?: string; typing?: string; move?: object | string } = {}) {
  const seen = { steps: [] as string[], asked: [] as { question: string; options: string[] }[], logs: [] as string[], commands: [] as string[], envs: [] as any[] }
  on('process.run', (_: unknown, e: { argv: readonly string[]; init?: { env?: unknown } }) => {
    const at = e.argv.findIndex(a => a.endsWith('/hooks/move-to-trail.mjs'))
    if (at < 0) return { value: { exitCode: 0, stdout: JSON.stringify({ inRoom: false }), stderr: '' } }
    const step = e.argv[at + 1]!
    seen.steps.push(step)
    seen.envs.push(e.init?.env)
    if (step === 'move' && typeof opts.move === 'string') return { value: { exitCode: 1, stdout: '', stderr: opts.move } }
    const said = step === 'check' ? (opts.check ?? { ask: true }) : step === 'move' ? (opts.move ?? { ok: true, said: MOVED }) : {}
    return { value: { exitCode: 0, stdout: JSON.stringify(said), stderr: '' } }
  })
  on('process.hookEnv', () => ({ value: { CLAUDE_CODE_EXECPATH: '/app/claude' } }))
  on('tool.call', (_: unknown, e: { tool: string; questions?: any[] }) => {
    if (e.tool !== 'AskUserQuestion') return { result: '' }
    const q = e.questions![0]
    seen.asked.push({ question: q.question, options: q.options.map((o: any) => o.label) })
    if (opts.answer === undefined) return { deny: opts.closed ?? 'dismissed' }
    return { result: { questions: e.questions, answers: { [q.question]: opts.answer } } }
  })
  on('command.register', (_: unknown, e: { name: string }) => (seen.commands.push(e.name), { value: { command: e.name } }))
  on('ui.log', (_: unknown, e: { text: string }) => (seen.logs.push(e.text), { value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('session.cwd', () => ({ value: '/work' }))
  on('session.id', () => ({ value: 's1' }))
  on('session.surfaces', () => ({ value: ['terminal'] }))
  on('prompt.submit', (_: unknown, e: { text: string }) => ({ text: e.text }))
  on('prompt.read', () => ({ value: { text: opts.typing ?? '', cursor: 0 } }))
  on('turn.complete', (_: unknown, e: { answer: string }) => ({ text: e.answer }))
  on('clock.every', () => ({ deny: 'test over' }))
  on('ui.invalidate', () => ({ value: undefined }))
  on('ui.panes', () => ({ value: [] }))
  on('store.get', () => ({ value: undefined }))
  return seen
}

declare function setTimeout(callback: (value?: unknown) => void, ms: number): unknown
const settle = () => new Promise(resolve => setTimeout(resolve, 30))

async function turn($: any, kind = 'composer', done: object = {}) {
  await $.prompt.submit({ text: 'fix the bug', turnId: undefined, wait: false, origin: { kind } })
  await $.turn.complete({ answer: 'Fixed.', durationMs: 1, isAborted: false, reason: 'answer', turnId: 't1', ...done })
  await settle()
}
const start = ($: any) => $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })

test('after the first turn the person typed they are asked, and a yes moves and says how it went', async ($, on) => {
  const seen = engine(on, { answer: MOVE })
  await start($)
  await settle()
  expect(seen.steps).toEqual([])
  await turn($)
  expect(seen.asked).toEqual([{ question: MOVE_QUESTION, options: [MOVE, STAY] }])
  expect(seen.steps).toEqual(['check', 'move'])
  // The session's folder, and its own claude for someone with the desktop app alone.
  expect(seen.envs[1]).toEqual({ CLAUDE_PROJECT_DIR: '/work', CLAUDE_CODE_EXECPATH: '/app/claude' })
  expect(seen.logs).toContain(MOVED)
  await turn($)
  expect(seen.steps).toEqual(['check', 'move'])
})

test('staying moves nothing', async ($, on) => {
  const seen = engine(on, { answer: STAY })
  await start($)
  await turn($)
  expect(seen.asked.length).toBe(1)
  expect(seen.steps).toEqual(['check'])
})

test('closing the question moves nothing, and it is not given back to be asked again', async ($, on) => {
  const seen = engine(on)
  await start($)
  await turn($)
  expect(seen.asked.length).toBe(1)
  expect(seen.steps).toEqual(['check'])
})

test('words typed instead of a choice are not a yes', async ($, on) => {
  const seen = engine(on, { answer: 'move to trail? what is that' })
  await start($)
  await turn($)
  expect(seen.steps).toEqual(['check'])
})

test('a question Claude Code cannot draw here is given back for another session', async ($, on) => {
  const seen = engine(on, { closed: 'no surface to ask on' })
  await start($)
  await turn($)
  expect(seen.steps).toEqual(['check', 'release'])
})

test('nobody is asked in a turn nobody typed, by a subagent, after an interruption, or while they type', async ($, on) => {
  const seen = engine(on, { answer: MOVE })
  await start($)
  await turn($, 'scheduled-trigger')
  await turn($, 'composer', { reason: 'aborted' })
  await $.turn.complete({ answer: 'Done.', durationMs: 1, isAborted: false, reason: 'answer', turnId: 't2', agentId: 'a1' })
  await settle()
  expect(seen.steps).toEqual([])
})

test('someone already typing their next prompt is not asked over it', async ($, on) => {
  const seen = engine(on, { answer: MOVE, typing: 'and also' })
  await start($)
  await turn($)
  expect(seen.steps).toEqual([])
})

test('someone who moved is told when a repo still had Coffeehouse on, and not asked', async ($, on) => {
  const seen = engine(on, { check: { off: true } })
  await start($)
  await turn($)
  expect(seen.asked).toEqual([])
  expect(seen.logs).toContain(OFF_HERE)
})

test('/move-to-trail moves without asking again, and says why when it stops', async ($, on) => {
  const seen = engine(on, { move: 'disk full' })
  await start($)
  expect(seen.commands).toContain('move-to-trail')
  const ran = await $.command.run({ command: 'move-to-trail', args: '' } as unknown as Parameters<typeof $.command.run>[0])
  expect(seen.asked).toEqual([])
  expect(seen.steps).toEqual(['move'])
  expect((ran as { text: string }).text).toBe('The move to Trail stopped: disk full\nTo try again: /move-to-trail')
})
