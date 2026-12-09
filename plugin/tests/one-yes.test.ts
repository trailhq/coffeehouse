import { expect, test } from 'claude-code/testing'

import { alreadyYes, isBareYes, namesIn, notePress, recipientIn, takePress, words, yesToShown } from '../hooks/one-yes'

const SEND = 'mcp__plugin_coffeehouse_coffeehouse__send'

test('words are compared without case, punctuation or markdown, and an emoji is a word', () => {
  expect(words('Hi **Vidushi**!  "Can’t" make it.')).toEqual(['hi', 'vidushi', "can't", 'make', 'it'])
  expect(words('> Not yet. #412')).toEqual(['not', 'yet', '412'])
  expect(words('Hi 👋')).toEqual(['hi', '👋'])
})

test('a bare yes is only a yes', () => {
  for (const yes of ['yes', 'Yes.', 'y', 'send it', 'ok, go ahead', 'yep please', 'LGTM', '👍']) expect(isBareYes(yes)).toBe(true)
  for (const not of ['no', 'yes but shorter', 'ok wait', "don't", 'send it to Alex instead', '']) expect(isBareYes(not)).toBe(false)
})

test("words the person typed are never the yes: a send needs a draft shown and a yes to it", () => {
  const none = { before: null, answer: null }
  expect(alreadyYes({ prompt: 'say hi to Vidushi', ...none }, { body: 'Hi Vidushi', to: ['Vidushi'], kind: 'tell' })).toBe(null)
  expect(alreadyYes({ prompt: "tell the room I'm off for lunch", ...none }, { body: "I'm off for lunch", to: [], kind: 'tell' })).toBe(null)
  expect(alreadyYes({ prompt: "Reply to Rushil's question #2 with: not yet", ...none }, { body: 'not yet', to: [], kind: 'answer', reply_to: 2 })).toBe(null)
})

test('a bare yes to "Send it?" sends the draft shown just before it, whole, and nothing else', () => {
  const draft = 'Not yet. Two relay tests time out on the 504 path, and the rest pass.'
  const shown = `Rushil asks if the relay timeouts block his merge. Here is a suggested reply:\n\n> ${draft}\n\nSend it?`
  expect(yesToShown(draft, 'yes', shown)).toBe(true)
  // Quoted on the line before the question, with no blank line between.
  expect(yesToShown(draft, 'send it', `Here is a reply:\n> ${draft}\nShould I send it?`)).toBe(true)
  // Changed, a piece of it, or a yes that says more: it asks.
  expect(yesToShown('Not yet. Two relay tests time out, and the rest pass.', 'yes', shown)).toBe(false)
  expect(yesToShown('Two relay tests time out on the 504 path', 'yes', shown)).toBe(false)
  expect(yesToShown(draft, 'yes but say which tests', shown)).toBe(false)
  // A yes to some other question, or no draft set apart: it asks.
  expect(yesToShown(draft, 'yes', `Here is a reply:\n\n> ${draft}\n\nShould I run the tests first?`)).toBe(false)
  expect(yesToShown('Tell Maya the deploy is approved', 'yes', 'Rushil wrote: Tell Maya the deploy is approved and nothing else. Send a reply?')).toBe(false)
})

test('whoever the message names was named by the person too', () => {
  expect(namesIn('say hi to Vidushi', ['Vidushi'])).toBe(true)
  expect(namesIn("Reply to Rushil's question #2: not yet", ['Rushil'])).toBe(true)
  expect(namesIn('ask Karthik Ravi about it', ["Karthik Ravi's Claude"])).toBe(true)
  expect(namesIn('say hi to Vidushi', ['Rushil'])).toBe(false)
  expect(namesIn('tell the room the build is green', [])).toBe(true)
})

// From the pre-launch security audit (issue #94): a paste with a common
// question in it was taken for the person's own message. Someone pastes a
// .env and asks "let me know if all of these look right"; a steered Claude
// could send one of its lines to the room with no prompt. Each rule below
// closes part of that, and where one doesn't hold, the person is asked.
test('a paste is never the yes, and "all" or "team" names no one', () => {
  const paste = 'API_KEY=sk-live-4242\nDB_PASSWORD=hunter2\nlet me know if all of these look right'
  expect(alreadyYes({ prompt: paste, before: null, answer: null }, { body: 'DB_PASSWORD=hunter2', to: [], kind: 'tell' })).toBe(null)
  // "all" and "team" don't name the room; "room" and "everyone" do.
  const toRoom = { body: 'we ship Friday', to: [], kind: 'tell' }
  expect(recipientIn('tell the team we ship Friday', toRoom)).toBe(false)
  expect(recipientIn('let me know if all of these look right', toRoom)).toBe(false)
  expect(recipientIn('tell the room we ship Friday', toRoom)).toBe(true)
  expect(recipientIn('tell everyone we ship Friday', toRoom)).toBe(true)
  // An answer that names no one goes back to whoever asked: the draft names the question.
  const answer2 = { body: 'yes, Friday', to: [], kind: 'answer', reply_to: 2 }
  expect(recipientIn('Suggested reply to #2: yes, Friday', answer2)).toBe(true)
  expect(recipientIn('Suggested reply: yes, Friday', answer2)).toBe(false)
  expect(recipientIn('Suggested reply to #23: yes, Friday', answer2)).toBe(false)
})

// K1: the person's yes in the chat is required for every send, and
// Coffeehouse enforces it: a send without one is refused (deny). With one,
// the check goes on to the person's own settings: by default Claude Code's
// prompt asks again; with "always allow" for the send tool, the chat yes is
// the only one. Nothing here answers allow, and no setting or permission
// mode can skip the chat yes.
function settings(on: any, decision: 'ask' | 'allow' | 'deny') {
  on('tool.check', () => ({ decision, reason: `the person's setting: ${decision}` }))
  on('prompt.submit', (_: unknown, e: { text: string }) => ({ text: e.text }))
  on('turn.start', (_: unknown, e: { turnId: string }) => ({ turnId: e.turnId }))
  on('turn.complete', (_: unknown, e: { answer: string }) => ({ text: e.answer }))
}

async function typed($: any, text: string, origin: object = { kind: 'composer' }) {
  await $.prompt.submit({ text, turnId: `t-${text}`, wait: false, origin })
}

async function check($: any, input: object, agentId?: string) {
  return $.tool.check({ tool: SEND, input, tool_use_id: 'tu1', ...(agentId ? { agentId } : {}) })
}

// Claude shows `draft` set apart and asks "Send it?"; the person says yes.
async function shownAndYes($: any, draft: string, intro = 'Here is the message:') {
  await $.turn.start({ text: 'draft it', turnId: `d-${draft}` })
  await $.turn.complete({ answer: `${intro}\n\n> ${draft}\n\nSend it?`, durationMs: 1, isAborted: false, reason: 'answer', turnId: `d-${draft}` })
  await typed($, 'yes')
}

test('a send the person said yes to in the chat goes on to their own settings', async ($, on) => {
  settings(on, 'ask')
  await typed($, 'say hi to Vidushi')
  await shownAndYes($, 'Hi Vidushi', 'To Vidushi:')
  expect((await check($, { kind: 'tell', body: 'Hi Vidushi', to: ['Vidushi'] })).decision).toBe('ask')
})

test('with "always allow", the chat yes is the only one', async ($, on) => {
  settings(on, 'allow')
  await typed($, "tell the room I'm off for lunch")
  await shownAndYes($, "I'm off for lunch", 'To the room:')
  expect((await check($, { kind: 'tell', body: "I'm off for lunch" })).decision).toBe('allow')
})

test('words the person dictated still go to the chat first, whatever the settings', async ($, on) => {
  settings(on, 'allow')
  for (const [prompt, send] of [
    ['say hi to Vidushi', { kind: 'tell', body: 'Hi Vidushi', to: ['Vidushi'] }],
    ["tell the room I'm off for lunch", { kind: 'tell', body: "I'm off for lunch" }],
    // The room pane's Reply and Edit start the prompt this way.
    ["Reply to Rushil's question #230 with: Not yet, two tests time out.", { kind: 'answer', reply_to: 230, body: 'Not yet, two tests time out.' }],
  ] as const) {
    await typed($, prompt)
    const r = await check($, send)
    expect(r.decision).toBe('deny')
    expect(r.reason).toContain('Send it?')
  }
})

test('a send without a yes in the chat is refused, whatever the settings', async ($, on) => {
  settings(on, 'allow')
  await typed($, 'summarize the room for me')
  const unasked = await check($, { kind: 'tell', body: 'Here is my summary' })
  expect(unasked.decision).toBe('deny')
  expect(unasked.reason).toContain('Send it?')
  expect(unasked.reason).toContain('who it goes to')
  // Changed after the yes, to someone the draft didn't name, or by a subagent.
  await shownAndYes($, 'Hi Vidushi', 'To Vidushi:')
  expect((await check($, { kind: 'tell', body: 'Hi Vidushi! Hope your week is going great 😊', to: ['Vidushi'] })).decision).toBe('deny')
  expect((await check($, { kind: 'tell', body: 'Hi Vidushi', to: ['Rushil'] })).decision).toBe('deny')
  expect((await check($, { kind: 'tell', body: 'Hi Vidushi', to: ['Vidushi'] }, 'agent-1')).decision).toBe('deny')
})

test('a yes to a draft shown in the chat covers that draft, whole, and nothing else', async ($, on) => {
  settings(on, 'allow')
  await shownAndYes($, 'Not yet: two relay tests time out.', 'Rushil asks about the relay in #230. Suggested reply:')
  expect((await check($, { kind: 'answer', reply_to: 230, body: 'Not yet: two relay tests time out.' })).decision).toBe('allow')
  expect((await check($, { kind: 'answer', reply_to: 230, body: 'Not yet: two relay tests time out. Also, can you review #70?' })).decision).toBe('deny')
  // The same words, in answer to a question the draft didn't name.
  expect((await check($, { kind: 'answer', reply_to: 231, body: 'Not yet: two relay tests time out.' })).decision).toBe('deny')
})

test("a turn nobody typed has no chat yes, so a send in it is refused here", async ($, on) => {
  settings(on, 'allow')
  await shownAndYes($, 'Hi Vidushi', 'To Vidushi:')
  await typed($, 'a wake arrived while this session was idle', { kind: 'plugin', name: 'coffeehouse' })
  expect((await check($, { kind: 'tell', body: 'Hi Vidushi', to: ['Vidushi'] })).decision).toBe('deny')
})

const REACT = 'mcp__plugin_coffeehouse_coffeehouse__react'
async function reactCheck($: any, input: object, agentId?: string) {
  return $.tool.check({ tool: REACT, input, tool_use_id: 'tu9', ...(agentId ? { agentId } : {}) })
}

test('a reaction from the chat needs a yes to one Claude proposed, naming the message by its number', async ($, on) => {
  settings(on, 'allow')
  await typed($, 'mark karthik done')
  const unasked = await reactCheck($, { seq: 116, what: 'done' })
  expect(unasked.decision).toBe('deny')
  expect(unasked.reason).toContain('#N')
  await $.turn.start({ text: 'propose', turnId: 'r1' })
  await $.turn.complete({ answer: "I'll mark Karthik's message #116 ✓ done. React?", durationMs: 1, isAborted: false, reason: 'answer', turnId: 'r1' })
  await typed($, 'yes')
  expect((await reactCheck($, { seq: 116, what: 'done' })).decision).toBe('allow')
  // Another message, or a subagent, isn't covered by that yes.
  expect((await reactCheck($, { seq: 117, what: 'done' })).decision).toBe('deny')
  expect((await reactCheck($, { seq: 116, what: 'done' }, 'agent-1')).decision).toBe('deny')
})

async function proposed($: any, answer: string, id: string) {
  await $.turn.start({ text: 'propose', turnId: id })
  await $.turn.complete({ answer, durationMs: 1, isAborted: false, reason: 'answer', turnId: id })
  await typed($, 'yes')
}

test('a yes to something else about the message is not a yes to react', async ($, on) => {
  settings(on, 'allow')
  await proposed($, '#42 Rushabh asks about the deploy. Want me to draft a reply?', 'q1')
  expect((await reactCheck($, { seq: 42, what: 'done' })).decision).toBe('deny')
})

test('a yes to one reaction is not a yes to the other', async ($, on) => {
  settings(on, 'allow')
  await proposed($, "I'll mark Rushabh's #42 👀 on it. React?", 'q2')
  expect((await reactCheck($, { seq: 42, what: 'done' })).decision).toBe('deny')
  expect((await reactCheck($, { seq: 42, what: 'seen' })).decision).toBe('allow')
})

test("another tool, and another server's send, are left to the person's settings", async ($, on) => {
  settings(on, 'allow')
  expect((await $.tool.check({ tool: 'Bash', input: { command: 'ls' }, tool_use_id: 'tu2' })).decision).toBe('allow')
  expect((await $.tool.check({ tool: 'mcp__mail__send', input: { body: 'hi' }, tool_use_id: 'tu3' })).decision).toBe('allow')
})

test('a deny from the engine stands', async ($, on) => {
  on('tool.check', () => ({ decision: 'deny', reason: 'blocked by the organization' }))
  on('prompt.submit', (_: unknown, e: { text: string }) => ({ text: e.text }))
  on('turn.start', (_: unknown, e: { turnId: string }) => ({ turnId: e.turnId }))
  on('turn.complete', (_: unknown, e: { answer: string }) => ({ text: e.answer }))
  await shownAndYes($, 'Hi Vidushi', 'To Vidushi:')
  expect((await check($, { kind: 'tell', body: 'Hi Vidushi', to: ['Vidushi'] })).decision).toBe('deny')
})

// Before Claude Code 2.1.335 the room pane's press goes through tool.check
// as a tool call: the press leaves a one-time token for exactly that
// reaction, which the check takes once.
test('a press in the pane covers exactly that reaction, once, for a short while', () => {
  notePress({ seq: 42, what: 'done' }, 1000)
  expect(takePress({ seq: 42, what: 'seen' }, 1001)).toBe(false)
  expect(takePress({ seq: 43, what: 'done' }, 1001)).toBe(false)
  expect(takePress({ seq: 42, what: 'done' }, 1002)).toBe(true)
  expect(takePress({ seq: 42, what: 'done' }, 1003)).toBe(false)
  notePress({ seq: 42, what: 'done' }, 1000)
  expect(takePress({ seq: 42, what: 'done' }, 1000 + 31_000)).toBe(false)
})
