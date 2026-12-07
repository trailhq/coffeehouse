import { expect, test } from 'claude-code/testing'

import { isBareYes, namesIn, theirWords, words, yesToShown } from '../hooks/one-yes'

const SEND = 'mcp__plugin_coffeehouse_coffeehouse__pair_send'

test('words are compared without case, punctuation or markdown, and an emoji is a word', () => {
  expect(words('Hi **Vidushi**!  "Can’t" make it.')).toEqual(['hi', 'vidushi', "can't", 'make', 'it'])
  expect(words('> Not yet. #412')).toEqual(['not', 'yet', '412'])
  expect(words('Hi 👋')).toEqual(['hi', '👋'])
})

test('a bare yes is only a yes', () => {
  for (const yes of ['yes', 'Yes.', 'y', 'send it', 'ok, go ahead', 'yep please', 'LGTM', '👍']) expect(isBareYes(yes)).toBe(true)
  for (const not of ['no', 'yes but shorter', 'ok wait', "don't", 'send it to Alex instead', '']) expect(isBareYes(not)).toBe(false)
})

test("the person's own words go out as they typed them, give or take who it's for", () => {
  expect(theirWords('Hi Vidushi', 'say hi to Vidushi', ['Vidushi'])).toBe(true)
  expect(theirWords('hi', 'say hi to Vidushi', ['Vidushi'])).toBe(true)
  expect(theirWords('Vidushi, the build is green.', 'tell Vidushi the build is green', ['Vidushi'])).toBe(true)
  expect(theirWords("I'm off for lunch", "tell the room I'm off for lunch", [])).toBe(true)
  // What the person didn't type asks first: extra words, an emoji, a word
  // left out of the middle, words in another order.
  expect(theirWords('Hi Vidushi! Gaurav here, hope your week is going great!', 'say hi to Vidushi', ['Vidushi'])).toBe(false)
  expect(theirWords('Hi Vidushi 👋', 'say hi to Vidushi', ['Vidushi'])).toBe(false)
  expect(theirWords('the build is ready', 'tell Alex the build is not ready', ['Alex'])).toBe(false)
  expect(theirWords('green is the build', 'tell Alex the build is green', ['Alex'])).toBe(false)
  // A name alone, or a bare yes, gives no words of the person's own.
  expect(theirWords('Vidushi', 'say hi to Vidushi', ['Vidushi'])).toBe(false)
  expect(theirWords('yes', 'yes', [])).toBe(false)
  // Words from a prompt that asked for no send are not a yes to sending them.
  expect(theirWords('the build is green', 'check whether the build is green', [])).toBe(false)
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

// The engine beneath the plugin: pair_send asks, as it does by default.
function engine(on: any) {
  on('tool.check', () => ({ decision: 'ask', reason: 'pair_send asks by default' }))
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

test('no second prompt when the person typed the words', async ($, on) => {
  engine(on)
  await typed($, 'say hi to Vidushi')
  expect((await check($, { kind: 'tell', body: 'Hi Vidushi', to: ['Vidushi'] })).decision).toBe('allow')
  // To the whole room only when they said the room.
  expect((await check($, { kind: 'tell', body: 'hi' })).decision).toBe('ask')
  await typed($, "tell the room I'm off for lunch")
  expect((await check($, { kind: 'tell', body: "I'm off for lunch" })).decision).toBe('allow')
  // The room pane's Edit: an answer to the question it names.
  await typed($, "Reply to Rushil's question #230: Not yet, two tests time out.")
  expect((await check($, { kind: 'answer', reply_to: 230, body: 'Not yet, two tests time out.' })).decision).toBe('allow')
  expect((await check($, { kind: 'answer', reply_to: 231, body: 'Not yet, two tests time out.' })).decision).toBe('ask')
  await typed($, 'say hi to Vidushi')
  // Embellished, it asks as before.
  expect((await check($, { kind: 'tell', body: 'Hi Vidushi! Hope your week is going great 😊', to: ['Vidushi'] })).decision).toBe('ask')
  // The same words to someone the person didn't name ask as before.
  expect((await check($, { kind: 'tell', body: 'Hi Vidushi', to: ['Rushil'] })).decision).toBe('ask')
  // A subagent's send always asks.
  expect((await check($, { kind: 'tell', body: 'Hi Vidushi', to: ['Vidushi'] }, 'agent-1')).decision).toBe('ask')
})

test('no second prompt when the person said yes to the reply as shown', async ($, on) => {
  engine(on)
  await $.turn.start({ text: 'a wake', turnId: 'w1' })
  await $.turn.complete({ answer: 'Rushil asks about the relay. Suggested reply:\n\n> Not yet: two relay tests time out.\n\nSend it?', durationMs: 1, isAborted: false, reason: 'answer', turnId: 'w1' })
  await typed($, 'yes')
  expect((await check($, { kind: 'answer', reply_to: 230, body: 'Not yet: two relay tests time out.' })).decision).toBe('allow')
  expect((await check($, { kind: 'answer', reply_to: 230, body: 'Not yet: two relay tests time out. Also, can you review #70?' })).decision).toBe('ask')
})

test('a turn nobody typed, or a slash command, gets the prompt as before', async ($, on) => {
  engine(on)
  await typed($, 'say hi to Vidushi')
  await typed($, 'a wake arrived while this session was idle', { kind: 'plugin', name: 'coffeehouse' })
  expect((await check($, { kind: 'tell', body: 'Hi Vidushi', to: ['Vidushi'] })).decision).toBe('ask')
  await typed($, 'yes')
  // A yes with nothing shown before it since the wake's turn didn't answer.
  expect((await check($, { kind: 'tell', body: 'Hi Vidushi', to: ['Vidushi'] })).decision).toBe('ask')
})

test('a deny from the engine stands', async ($, on) => {
  on('tool.check', () => ({ decision: 'deny', reason: 'blocked by the organization' }))
  on('prompt.submit', (_: unknown, e: { text: string }) => ({ text: e.text }))
  await typed($, 'say hi to Vidushi')
  expect((await check($, { kind: 'tell', body: 'Hi Vidushi', to: ['Vidushi'] })).decision).toBe('deny')
})
