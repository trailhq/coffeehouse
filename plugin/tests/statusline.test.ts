import { expect, test } from 'claude-code/testing'

const ME = { inRoom: true, name: 'Prathamesh', connected: true }

// Stands in for the engine: answers each status poll with the next output,
// lets `ticks` timer periods run, then refuses the next (ending the interval),
// and records what the mod showed.
function engine(on: any, outputs: object[], ticks: number, exitCode = 0) {
  const shown = { status: [] as (string | undefined)[], toasts: [] as string[] }
  let poll = 0
  let period = 0
  on('process.hookEnv', () => ({ value: {} }))
  on('process.run', (_: unknown, e: { argv: readonly string[] }) => {
    expect(e.argv.at(-1)).toBe('status')
    const out = outputs[Math.min(poll++, outputs.length - 1)]
    return { value: { exitCode, stdout: exitCode === 0 ? JSON.stringify(out) : '', stderr: '' } }
  })
  on('clock.every', () => (period++ < ticks ? { value: undefined } : { deny: 'test over' }))
  on('ui.status', (_: unknown, e: { text: string | undefined }) => {
    shown.status.push(e.text)
    return { value: undefined }
  })
  on('ui.toast', (_: unknown, e: { text: string }) => {
    shown.toasts.push(e.text)
    return { value: undefined }
  })
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  return shown
}

async function start($: any) {
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  // Timer periods run after session.start resolves; let them finish.
  await new Promise(resolve => setTimeout(resolve, 100))
}

test('shows the room, then toasts a new question once', async ($, on) => {
  const ask = { ...ME, others: ['Shrish'], unread: 1, asks: 1, latest: { seq: 1, from: 'Shrish', kind: 'ask' } }
  const shown = engine(on, [{ ...ME, others: [], unread: 0, latest: null }, ask, ask], 2)
  await start($)

  expect(shown.status[0]).toBe('Prathamesh · no one else online')
  expect(shown.status).toContain('Prathamesh · Shrish online · 1 unread (1 question)')
  expect(shown.toasts).toEqual(["Shrish's Claude asked a question"])
})

test("messages already waiting when the session starts don't pop up", async ($, on) => {
  const waiting = { ...ME, others: [], unread: 2, asks: 0, latest: { seq: 5, from: 'Shrish', kind: 'tell' } }
  const shown = engine(on, [waiting, waiting], 1)
  await start($)

  expect(shown.status[0]).toBe('Prathamesh · no one else online · 2 unread')
  expect(shown.toasts).toEqual([])
})

test('says offline when the room is not connected', async ($, on) => {
  const shown = engine(on, [{ ...ME, connected: false, others: [], unread: 0, latest: null }], 0)
  await start($)

  expect(shown.status[0]).toBe('Prathamesh · offline')
})

test('shows nothing in a folder that is not in a room', async ($, on) => {
  const shown = engine(on, [{ inRoom: false }], 0)
  await start($)

  expect(shown.status[0]).toBe(undefined)
  expect(shown.toasts).toEqual([])
})

test('says so when the status script fails', async ($, on) => {
  const shown = engine(on, [{}], 0, 1)
  await start($)

  expect(shown.status[0]).toBe('status unavailable')
})
