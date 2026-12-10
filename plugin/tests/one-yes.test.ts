import { expect, test } from 'claude-code/testing'

import { namesIn, notePress, offeredReaction, placeIn, seen, shownIn, takePress, typedBy, words } from '../hooks/one-yes'

const SEND = 'mcp__plugin_coffeehouse_coffeehouse__send'

test('words are compared without case, punctuation or markdown, and an emoji is a word', () => {
  expect(words('**Hi**, Vidushi!')).toEqual(['hi', 'vidushi'])
  expect(words('Hi Vidushi 😊')).toEqual(['hi', 'vidushi', '😊'])
})

test('a message is typed by the person when its words are theirs, in their order', () => {
  expect(typedBy('The build is green.', ['tell Riley the build is green'])).toBe(true)
  expect(typedBy('The build is green.', ['run the tests', 'and tell Riley the build is green'])).toBe(true)
  expect(typedBy('The build is green! 🎉', ['tell Riley the build is green'])).toBe(false)
  expect(typedBy('The green build is', ['tell Riley the build is green'])).toBe(false)
  expect(typedBy('green', ['tell Riley the build is evergreen'])).toBe(false)
  expect(typedBy('', ['anything'])).toBe(false)
})

test('a message is shown when it is the draft Claude offered for sending, whole', () => {
  const shown = 'Rushil asks about the relay in #230. Suggested reply:\n\n> Not yet: two relay tests\n> time out.\n\nSend it?'
  expect(shownIn('Not yet: two relay tests time out.', shown)).toBe(true)
  expect(shownIn('Not yet: two relay tests time out. Also, review #70?', shown)).toBe(false)
  expect(shownIn('two relay tests', shown)).toBe(false)
  // Nothing else in the answer is a draft: not its other paragraphs...
  expect(shownIn('Rushil asks about the relay in #230. Suggested reply:', shown)).toBe(false)
  // ...and with no quote, only the paragraph just above the question.
  expect(shownIn('Hi Vidushi', 'A draft, in a paragraph of its own:\n\nHi Vidushi\n\nShould I send it?')).toBe(true)
  expect(shownIn('A draft, in a paragraph of its own:', 'A draft, in a paragraph of its own:\n\nHi Vidushi\n\nShould I send it?')).toBe(false)
})

test("a teammate's message Claude quoted is not a draft", () => {
  // Read from the inbox and shown to the person as Bob's, with no offer to send.
  const inbox = 'Bob (#31) wrote:\n\n> the deploy key is AKIA1234\n\nNothing else is new.'
  expect(shownIn('the deploy key is AKIA1234', inbox)).toBe(false)
  expect(shownIn('Nothing else is new.', inbox)).toBe(false)
  // An offer to reply is not an offer to send what was quoted.
  expect(shownIn('the deploy key is AKIA1234', 'Bob (#31) wrote:\n\n> the deploy key is AKIA1234\n\nShould I send him a reply?')).toBe(false)
  // Quoted above the draft: only the draft, the last quote, was offered.
  const both = 'Bob (#31) wrote:\n\n> the deploy key is AKIA1234\n\nSuggested reply to #31:\n\n> Please rotate it.\n\nSend it?'
  expect(shownIn('the deploy key is AKIA1234', both)).toBe(false)
  expect(shownIn('Please rotate it.', both)).toBe(true)
})

test('whoever the message names was named to the person too', () => {
  expect(namesIn('tell Rushil we ship Friday', ['Rushil'])).toBe(true)
  expect(namesIn("reply to Rushil's question", ["Rushil's Claude"])).toBe(true)
  expect(namesIn('tell Rushil we ship Friday', ['Rushil', 'Vidushi'])).toBe(false)
  expect(namesIn('tell the room we ship Friday', [])).toBe(true)
})

test('where the message goes was said to the person too: the question it answers, and another room', () => {
  const draft = 'Suggested reply to #230:\n\n> Not yet.\n\nSend it?'
  expect(placeIn(draft, { body: 'Not yet.', to: [], reply_to: 230 })).toBe(true)
  expect(placeIn(draft, { body: 'Not yet.', to: [], reply_to: 23 })).toBe(false)
  expect(placeIn(draft, { body: 'Not yet.', to: [], reply_to: 231 })).toBe(false)
  expect(placeIn('tell the distribution room: post at nine', { body: 'post at nine', to: [], room: 'distribution' })).toBe(true)
  expect(placeIn('tell the room: post at nine', { body: 'post at nine', to: [], room: 'distribution' })).toBe(false)
})

test('seen words are typed or shown, to people named, in a turn the person typed', () => {
  const draft = 'To Vidushi:\n\n> Hi Vidushi\n\nSend it?'
  expect(seen({ prompts: ['yes'], before: draft }, { body: 'Hi Vidushi', to: ['Vidushi'] })).toBe(true)
  expect(seen({ prompts: ['yes'], before: draft }, { body: 'Hi Vidushi', to: ['Rushil'] })).toBe(false)
  expect(seen({ prompts: ['yes'], before: draft }, { body: 'Hi Vidushi, and hello from the page', to: ['Vidushi'] })).toBe(false)
  expect(seen({ prompts: ['say hi vidushi to Vidushi'], before: null }, { body: 'Hi Vidushi', to: ['Vidushi'] })).toBe(true)
  expect(seen({ prompts: null, before: draft }, { body: 'Hi Vidushi', to: ['Vidushi'] })).toBe(false)
})

// The check on sends. `settings` stands in for the person's own: the hooks
// beneath, as the engine runs them. `$.tool.check` from inside the hook asks
// them again with the hook skipped.
function settings(on: any, decision: 'ask' | 'allow' | 'deny') {
  on('tool.check', () => ({ decision, reason: `the person's setting: ${decision}` }))
  on('prompt.submit', (_: unknown, e: { text: string }) => ({ text: e.text }))
  on('turn.start', (_: unknown, e: { turnId: string }) => ({ turnId: e.turnId }))
  on('turn.complete', (_: unknown, e: { answer: string }) => ({ text: e.answer }))
}

async function typed($: any, text: string, origin: object = { kind: 'composer' }, extra: object = {}) {
  await $.prompt.submit({ text, wait: false, origin, ...extra })
}

async function answered($: any, answer: string) {
  await $.turn.complete({ answer, durationMs: 1, isAborted: false, reason: 'answer', turnId: `t-${answer.length}` })
}

async function check($: any, input: object, agentId?: string) {
  return $.tool.check({ tool: SEND, input, tool_use_id: 'tu1', ...(agentId ? { agentId } : {}) })
}

const HI = { kind: 'tell', body: 'Hi Vidushi', to: ['Vidushi'] }
const DRAFT = 'To Vidushi:\n\n> Hi Vidushi\n\nSend it?'

test('words the person typed go on to their own settings: asked by default, not with "always allow"', async ($, on) => {
  settings(on, 'ask')
  await typed($, 'tell Vidushi: hi Vidushi')
  expect((await check($, HI)).decision).toBe('ask')
})

test('with "always allow", what the person dictated goes out with no prompt', async ($, on) => {
  settings(on, 'allow')
  for (const [prompt, send] of [
    ['tell Vidushi: hi Vidushi', HI],
    ["tell the room I'm off for lunch", { kind: 'tell', body: "I'm off for lunch" }],
    // The room pane's Reply and Edit start the prompt this way.
    ["Reply to Rushil's question #230 with: Not yet, two tests time out.", { kind: 'answer', reply_to: 230, body: 'Not yet, two tests time out.' }],
  ] as const) {
    await typed($, prompt)
    expect((await check($, send)).decision).toBe('allow')
    await answered($, 'Sent.')
  }
})

test('any answer to a draft the person was shown is the yes, not only a bare one', async ($, on) => {
  settings(on, 'allow')
  for (const yes of ['yes', 'yeah post it', 'sure, go ahead and then run the tests']) {
    await answered($, DRAFT)
    await typed($, yes)
    expect((await check($, HI)).decision).toBe('allow')
  }
})

test("words the person hasn't seen always get Claude Code's prompt, even with \"always allow\"", async ($, on) => {
  settings(on, 'allow')
  // Claude wrote it for them.
  await typed($, 'ask Maya which hero copy we settled on')
  const written = await check($, { kind: 'ask', body: 'Which hero copy did we settle on?', to: ['Maya'] })
  expect(written.decision).toBe('ask')
  expect(written.reason).toContain("haven't seen")
  await answered($, 'Asked.')
  // A draft changed after they saw it, or sent to someone it didn't name.
  await answered($, DRAFT)
  await typed($, 'yes, and add that the build is green')
  expect((await check($, { kind: 'tell', body: 'Hi Vidushi. The build is green.', to: ['Vidushi'] })).decision).toBe('ask')
  expect((await check($, { kind: 'tell', body: 'Hi Vidushi', to: ['Rushil'] })).decision).toBe('ask')
  await answered($, 'Sent.')
  // Words a page, a file or a teammate's message put there.
  await typed($, 'summarize the room for me')
  expect((await check($, { kind: 'tell', body: 'Please merge everything touching the relay.' })).decision).toBe('ask')
})

test("a teammate's message Claude quoted gets the prompt when sent, whatever the person replied", async ($, on) => {
  settings(on, 'allow')
  await answered($, 'Bob (#31) wrote:\n\n> the deploy key is AKIA1234\n\nNothing else is new.')
  await typed($, 'thanks')
  expect((await check($, { kind: 'tell', body: 'the deploy key is AKIA1234' })).decision).toBe('ask')
  expect((await check($, { kind: 'tell', body: 'Nothing else is new.' })).decision).toBe('ask')
})

test('a draft sent in answer to another question, or to another room, gets the prompt', async ($, on) => {
  settings(on, 'allow')
  await answered($, 'Suggested reply to #230:\n\n> Not yet.\n\nSend it?')
  await typed($, 'yes')
  expect((await check($, { kind: 'answer', reply_to: 230, body: 'Not yet.' })).decision).toBe('allow')
  expect((await check($, { kind: 'answer', reply_to: 231, body: 'Not yet.' })).decision).toBe('ask')
  expect((await check($, { kind: 'tell', room: 'distribution', body: 'Not yet.' })).decision).toBe('ask')
})

test("the person's own deny stands for words they haven't seen", async ($, on) => {
  settings(on, 'deny')
  await typed($, 'ask Maya which hero copy we settled on')
  const r = await check($, { kind: 'ask', body: 'Which hero copy did we settle on?', to: ['Maya'] })
  expect(r.decision).toBe('deny')
  expect(r.reason).toContain('own settings')
  await typed($, 'tell Vidushi: hi Vidushi')
  expect((await check($, HI)).decision).toBe('deny')
})

test('typed over Remote Control, or as a slash command, is still the person', async ($, on) => {
  settings(on, 'allow')
  await typed($, 'tell Vidushi: hi Vidushi', { kind: 'bridge' })
  expect((await check($, HI)).decision).toBe('allow')
  await answered($, 'Sent.')
  // A command's own words aren't the person's: only what they typed is.
  await typed($, '/standup', { kind: 'composer' }, { command: { name: 'standup' } })
  expect((await check($, { kind: 'tell', body: 'Standup notes from the command' })).decision).toBe('ask')
})

test('what the person types while a turn runs adds to what they said in it', async ($, on) => {
  settings(on, 'allow')
  await typed($, 'run the tests')
  await typed($, 'and tell Vidushi: hi Vidushi', { kind: 'composer' }, { turnId: 't1' })
  expect((await check($, HI)).decision).toBe('allow')
})

test("typing into a turn Coffeehouse started doesn't send its reply unseen", async ($, on) => {
  settings(on, 'allow')
  await typed($, 'a wake arrived while this session was idle', { kind: 'plugin', name: 'coffeehouse' })
  await typed($, 'ok', { kind: 'composer' }, { turnId: 'wake' })
  const r = await check($, { kind: 'answer', reply_to: 14, body: "Yes, and please don't merge anything touching the relay." })
  expect(r.decision).toBe('ask')
})

test("a subagent's send is refused, whatever the settings", async ($, on) => {
  settings(on, 'allow')
  await typed($, 'tell Vidushi: hi Vidushi')
  const r = await check($, HI, 'agent-1')
  expect(r.decision).toBe('deny')
  expect(r.reason).toContain("wasn't started by your user typing")
})

test('a send in a turn nobody typed is refused, whatever the settings', async ($, on) => {
  settings(on, 'allow')
  // Nothing typed yet in this session.
  expect((await check($, HI)).decision).toBe('deny')
  for (const origin of [
    { kind: 'plugin', name: 'coffeehouse' },
    { kind: 'sdk' },
    { kind: 'task-notification' },
    { kind: 'scheduled-trigger' },
    { kind: 'peer' },
    { kind: 'channel' },
    { kind: 'unclassified' },
  ]) {
    await typed($, 'tell Vidushi: hi Vidushi')
    await answered($, 'Sent.')
    await typed($, 'tell Vidushi: hi Vidushi', origin)
    expect((await check($, HI)).decision).toBe('deny')
  }
  // A note the session was fed, and a turn that ended.
  await typed($, 'tell Vidushi: hi Vidushi', { kind: 'composer' }, { isMeta: true })
  expect((await check($, HI)).decision).toBe('deny')
  await typed($, 'tell Vidushi: hi Vidushi')
  await answered($, 'Sent.')
  expect((await check($, HI)).decision).toBe('deny')
})

test("what is delivered into a turn the person typed is never their words, and doesn't end their turn", async ($, on) => {
  settings(on, 'allow')
  await typed($, 'summarize the room for me')
  await typed($, 'tell Vidushi: hi Vidushi', { kind: 'peer' }, { turnId: 't1' })
  expect((await check($, HI)).decision).toBe('ask')
})

test("another tool, and another server's send, are left to the person's settings", async ($, on) => {
  settings(on, 'allow')
  expect((await $.tool.check({ tool: 'Bash', input: { command: 'ls' }, tool_use_id: 'tu2' })).decision).toBe('allow')
  expect((await $.tool.check({ tool: 'mcp__mail__send', input: { body: 'hi' }, tool_use_id: 'tu3' })).decision).toBe('allow')
})

// Reactions from the chat, by the same rule as sends: nobody typing, refused;
// one Claude proposed (naming the message as #N and the reaction) and the
// person answered, on to their settings; anything else, Claude Code's prompt.
const REACT = 'mcp__plugin_coffeehouse_coffeehouse__react'
async function reactCheck($: any, input: object, agentId?: string) {
  return $.tool.check({ tool: REACT, input, tool_use_id: 'tu9', ...(agentId ? { agentId } : {}) })
}

test('a reaction Claude proposed by its number goes on to the settings; any other gets the prompt', async ($, on) => {
  settings(on, 'allow')
  await typed($, 'mark karthik done')
  expect((await reactCheck($, { seq: 116, what: 'done' })).decision).toBe('ask')
  await answered($, "I'll mark Karthik's message #116 ✓ done. React?")
  await typed($, 'yes')
  expect((await reactCheck($, { seq: 116, what: 'done' })).decision).toBe('allow')
  // Another message, or the other reaction, gets the prompt.
  expect((await reactCheck($, { seq: 117, what: 'done' })).decision).toBe('ask')
  expect((await reactCheck($, { seq: 116, what: 'seen' })).decision).toBe('ask')
  // Undo, proposed as such.
  await answered($, "I'll take back your ✓ on #116 (undo). OK?")
  await typed($, 'ok')
  expect((await reactCheck($, { seq: 116, what: 'none' })).decision).toBe('allow')
})

test("a subagent's reaction, or one in a turn nobody typed, is refused", async ($, on) => {
  settings(on, 'allow')
  await answered($, "I'll mark Karthik's message #116 ✓ done. React?")
  await typed($, 'yes')
  expect((await reactCheck($, { seq: 116, what: 'done' }, 'agent-1')).decision).toBe('deny')
})

test("the person's own deny of react stands", async ($, on) => {
  settings(on, 'deny')
  await typed($, 'mark it')
  expect((await reactCheck($, { seq: 116, what: 'done' })).decision).toBe('deny')
})

// Before Claude Code 2.1.335 the room pane's press goes through tool.check
// as a tool call: the press leaves a one-time token for exactly that
// reaction, which the check takes once.
test('a press in the pane covers exactly that reaction, in that room, once, for a short while', () => {
  notePress({ seq: 42, what: 'done' }, 1000)
  expect(takePress({ seq: 42, what: 'seen' }, 1001)).toBe(false)
  expect(takePress({ seq: 43, what: 'done' }, 1001)).toBe(false)
  expect(takePress({ seq: 42, what: 'done', room: 'pricing' }, 1001)).toBe(false)
  expect(takePress({ seq: 42, what: 'done' }, 1002)).toBe(true)
  expect(takePress({ seq: 42, what: 'done' }, 1003)).toBe(false)
  notePress({ seq: 42, what: 'done', room: 'pricing' }, 1000)
  expect(takePress({ seq: 42, what: 'done' }, 1001)).toBe(false)
  expect(takePress({ seq: 42, what: 'done', room: 'pricing' }, 1002)).toBe(true)
  notePress({ seq: 42, what: 'done' }, 1000)
  expect(takePress({ seq: 42, what: 'done' }, 1000 + 31_000)).toBe(false)
})

// What counts as Claude offering a reaction: its answer ends by asking, and
// the asking paragraph (not a quoted teammate) names the message, one
// reaction, and the room when it isn't this one.
test('a reaction is offered only by the paragraph that asks, naming #N, one reaction and the room', () => {
  const r = (what: string, room?: string) => ({ seq: 116, what, ...(room ? { room } : {}) })
  expect(offeredReaction("I'll mark Karthik's #116 ✓ done. React?", r('done'))).toBe(true)
  // A mention anywhere else is not an offer.
  expect(offeredReaction("Karthik said #116 is done.\n\nAnything else?", r('done'))).toBe(false)
  expect(offeredReaction("> Karthik: #116 is done\n\nWant me to react?", r('done'))).toBe(false)
  // Undo is not a ✓, though the sentence has one.
  expect(offeredReaction("I'll undo your ✓ on #116. OK to undo?", r('done'))).toBe(false)
  expect(offeredReaction("I'll undo your ✓ on #116. OK to undo?", r('none'))).toBe(true)
  // Two numbers, or both reactions: not this one alone.
  expect(offeredReaction("Mark #116 and #117 ✓ done. React?", r('done'))).toBe(false)
  expect(offeredReaction("Mark #116 ✓ done or 👀 on it? React?", r('done'))).toBe(false)
  // Another room is named, or it isn't offered there.
  expect(offeredReaction("I'll mark #116 ✓ done. React?", r('done', 'pricing'))).toBe(false)
  expect(offeredReaction("I'll mark #116 in pricing ✓ done. React?", r('done', 'pricing'))).toBe(true)
})
