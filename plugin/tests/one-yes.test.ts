import { expect, test } from 'claude-code/testing'

const SEND = 'mcp__plugin_coffeehouse_coffeehouse__send'

// A send is the person's when it is made in a turn they typed: it goes on to
// their own settings, which show the message and ask by default, or not once
// they chose "always allow" for the send tool. A send with nobody there (a
// subagent's, or one in a turn nobody typed) is refused, whatever the
// settings. Nothing here answers allow.
function settings(on: any, decision: 'ask' | 'allow' | 'deny') {
  on('tool.check', () => ({ decision, reason: `the person's setting: ${decision}` }))
  on('prompt.submit', (_: unknown, e: { text: string }) => ({ text: e.text }))
  on('turn.start', (_: unknown, e: { turnId: string }) => ({ turnId: e.turnId }))
  on('turn.complete', (_: unknown, e: { answer: string }) => ({ text: e.answer }))
}

async function typed($: any, text: string, origin: object = { kind: 'composer' }, extra: object = {}) {
  await $.prompt.submit({ text, turnId: `t-${text}`, wait: false, origin, ...extra })
}

async function check($: any, input: object, agentId?: string) {
  return $.tool.check({ tool: SEND, input, tool_use_id: 'tu1', ...(agentId ? { agentId } : {}) })
}

const HI = { kind: 'tell', body: 'Hi Vidushi', to: ['Vidushi'] }

test("a send in a turn the person typed goes on to their own settings, which ask by default", async ($, on) => {
  settings(on, 'ask')
  await typed($, 'say hi to Vidushi')
  expect((await check($, HI)).decision).toBe('ask')
})

test('with "always allow", a message the person asked for goes out with no prompt', async ($, on) => {
  settings(on, 'allow')
  for (const [prompt, send] of [
    ['say hi to Vidushi', HI],
    ["tell the room I'm off for lunch", { kind: 'tell', body: "I'm off for lunch" }],
    // The room pane's Reply and Edit start the prompt this way.
    ["Reply to Rushil's question #230 with: Not yet, two tests time out.", { kind: 'answer', reply_to: 230, body: 'Not yet, two tests time out.' }],
  ] as const) {
    await typed($, prompt)
    expect((await check($, send)).decision).toBe('allow')
  }
})

test("the person's yes to a draft needs no set words, and what they change still goes", async ($, on) => {
  settings(on, 'allow')
  for (const yes of ['yes', 'yeah post it', 'sure, and add that the build is green', 'go ahead but send it to Rushil too']) {
    await typed($, yes)
    expect((await check($, { kind: 'tell', body: 'Hi Vidushi. The build is green.', to: ['Vidushi', 'Rushil'] })).decision).toBe('allow')
  }
})

test('typed over Remote Control, or as a slash command, is still the person', async ($, on) => {
  settings(on, 'allow')
  await typed($, 'say hi to Vidushi', { kind: 'bridge' })
  expect((await check($, HI)).decision).toBe('allow')
  await typed($, '/coffeehouse:invite Vidushi', { kind: 'composer' }, { command: 'coffeehouse:invite' })
  expect((await check($, HI)).decision).toBe('allow')
})

test("a subagent's send is refused, whatever the settings", async ($, on) => {
  settings(on, 'allow')
  await typed($, 'say hi to Vidushi')
  const r = await check($, HI, 'agent-1')
  expect(r.decision).toBe('deny')
  expect(r.reason).toContain("wasn't made in a turn your user typed")
})

test('a send in a turn nobody typed is refused, whatever the settings', async ($, on) => {
  settings(on, 'allow')
  // Nothing typed yet in this session.
  expect((await check($, HI)).decision).toBe('deny')
  // The person typed, then a turn began that they didn't.
  await typed($, 'say hi to Vidushi')
  await typed($, 'a wake arrived while this session was idle', { kind: 'plugin', name: 'coffeehouse' })
  expect((await check($, HI)).decision).toBe('deny')
  await typed($, 'say hi to Vidushi')
  await typed($, 'a note the session was fed', { kind: 'composer' }, { isMeta: true })
  expect((await check($, HI)).decision).toBe('deny')
})

test("another tool, and another server's send, are left to the person's settings", async ($, on) => {
  settings(on, 'allow')
  expect((await $.tool.check({ tool: 'Bash', input: { command: 'ls' }, tool_use_id: 'tu2' })).decision).toBe('allow')
  expect((await $.tool.check({ tool: 'mcp__mail__send', input: { body: 'hi' }, tool_use_id: 'tu3' })).decision).toBe('allow')
})

test("the person's own deny, or their organization's, stands", async ($, on) => {
  settings(on, 'deny')
  await typed($, 'say hi to Vidushi')
  expect((await check($, HI)).decision).toBe('deny')
})
