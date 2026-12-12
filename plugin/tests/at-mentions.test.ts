import { expect, test } from 'claude-code/testing'
import { leadingPeople, personMentions, personSuggestions, sendHint } from '../hooks/at-mentions'
import { leadingRoom } from '../hooks/hash-rooms'

// "@name" in the prompt box: which words are teammates, which prompt is
// written to them and sent as it is, and what the typeahead offers.

const PEOPLE = [
  { name: 'Prats', me: true, state: 'active' as const },
  { name: 'Anay', me: false, state: 'idle' as const },
  { name: 'Karthik', me: false, state: 'offline' as const },
  { name: 'Karthik Ravi', me: false, state: 'active' as const },
  { name: 'Rishabh S', me: false, state: 'online' as const },
  { name: 'karan-onbu5', me: false, state: 'offline' as const },
]
const names = (text: string) => personMentions(text, PEOPLE).map(m => m.name)

test('a teammate is found wherever they are named, with where the name stands', () => {
  expect(personMentions('ask @Anay about it', PEOPLE)).toEqual([{ start: 4, end: 9, name: 'Anay' }])
  expect(names('@anay and @KARAN-ONBU5, then @Rishabh S.')).toEqual(['Anay', 'karan-onbu5', 'Rishabh S'])
})

test('the longest name wins, so a full name is not cut to a shorter one', () => {
  expect(names('@Karthik Ravi and @Karthik')).toEqual(['Karthik Ravi', 'Karthik'])
  expect(personMentions('@Karthik Ravi', PEOPLE)[0]?.end).toBe(13)
})

test('an @ that is not a teammate is left alone, and so is your own name', () => {
  expect(names('open @src/index.ts and @types/node')).toEqual([])
  expect(names('mail anay@example.com')).toEqual([])
  expect(names('@Anayx and @Anay_2 and @Anay-test')).toEqual([])
  expect(names('@Prats')).toEqual([])
  expect(names('@nobody')).toEqual([])
})

test('a name inside backticks is code, not a teammate', () => {
  expect(names('run `git blame @Anay` first')).toEqual([])
  expect(names('```\n@Anay\n```\nthen @Karthik')).toEqual(['Karthik'])
})

test('a prompt that starts with a name and says something is written to them', () => {
  expect(leadingPeople('@Anay the fix is in', PEOPLE)).toEqual({ to: ['Anay'], body: 'the fix is in', kind: 'tell' })
  expect(leadingPeople('  @Karthik Ravi: can you look at #162?', PEOPLE)).toEqual({ to: ['Karthik Ravi'], body: 'can you look at #162?', kind: 'ask' })
  expect(leadingPeople('@Anay @Karthik Ravi both done', PEOPLE)).toEqual({ to: ['Anay', 'Karthik Ravi'], body: 'both done', kind: 'tell' })
  expect(leadingPeople('@Anay, @Rishabh S ship it', PEOPLE)?.to).toEqual(['Anay', 'Rishabh S'])
  expect(leadingPeople('@Anay @Anay twice', PEOPLE)?.to).toEqual(['Anay'])
})

test('anything else stays a prompt for the agent', () => {
  // A name in the middle of a sentence.
  expect(leadingPeople('tell @Anay the fix is in', PEOPLE)).toBe(null)
  // A name alone, or with nothing said.
  expect(leadingPeople('@Anay', PEOPLE)).toBe(null)
  expect(leadingPeople('@Anay   ', PEOPLE)).toBe(null)
  // About them, not to them.
  expect(leadingPeople("@Anay's PR is red, fix it", PEOPLE)).toBe(null)
  expect(leadingPeople('@Anay/@Karthik pairing notes', PEOPLE)).toBe(null)
  // Not a teammate, or yourself.
  expect(leadingPeople('@src/index.ts explain this', PEOPLE)).toBe(null)
  expect(leadingPeople('@Prats note to self', PEOPLE)).toBe(null)
  expect(leadingPeople('@Anay hello', [])).toBe(null)
})

test('after a room, what follows its name is what is written to them', () => {
  const rooms = [{ name: 'design', here: false, joined: true, unread: 0 }]
  const lead = leadingRoom('#design @Anay the mock is up', rooms)
  expect(lead?.rest).toBe('@Anay the mock is up')
  expect(leadingPeople(lead!.rest, PEOPLE)).toEqual({ to: ['Anay'], body: 'the mock is up', kind: 'tell' })
})

test('the box says who Enter sends to', () => {
  expect(sendHint(['Anay'])).toBe('  ⏎ Claude sends this to Anay as written, without asking again')
  expect(sendHint(['Anay', 'Karthik Ravi', 'Rishabh S'])).toBe('  ⏎ Claude sends this to Anay, Karthik Ravi and Rishabh S as written, without asking again')
})

test('the typeahead offers teammates for the word being typed, whoever is around first, never you', () => {
  expect(personSuggestions('@', PEOPLE).map(s => s.label)).toEqual(['@Karthik Ravi', '@Anay', '@Rishabh S', '@Karthik', '@karan-onbu5'])
  expect(personSuggestions('@k', PEOPLE).map(s => s.label)).toEqual(['@Karthik Ravi', '@Karthik', '@karan-onbu5'])
  // A later word of the name finds it too.
  expect(personSuggestions('@rav', PEOPLE).map(s => s.label)).toEqual(['@Karthik Ravi'])
  expect(personSuggestions('@p', PEOPLE)).toEqual([])
  expect(personSuggestions('@src/', PEOPLE)).toEqual([])
})

test('taking a row writes the name and a space, and each row says whether they are around', () => {
  expect(personSuggestions('@an', PEOPLE)).toEqual([{ text: '@Anay ', label: '@Anay', description: 'idle' }])
  expect(personSuggestions('@ris', PEOPLE)).toEqual([{ text: '@Rishabh S ', label: '@Rishabh S', description: 'here' }])
})

// The send that carries a prompt written to teammates is not asked about
// again (one-yes.ts): only that send, and only until the next prompt.
import { addressedByPerson, forgetSaid, heardPrompt, noteAddressed } from '../hooks/one-yes'

test('only the send that carries the written words to the people named skips the question', () => {
  forgetSaid()
  expect(addressedByPerson({ kind: 'tell', to: ['Anay'], body: 'the fix is in' })).toBe(false)
  noteAddressed({ to: ['Anay', 'Karthik Ravi'], body: 'The fix is in, see #170.' })
  expect(addressedByPerson({ kind: 'tell', to: ['karthik ravi', 'Anay'], body: 'the fix is in, see #170' })).toBe(true)
  // Reworded, added to, or cut short.
  expect(addressedByPerson({ to: ['Anay', 'Karthik Ravi'], body: 'The fix is in, see #170. Thanks!' })).toBe(false)
  expect(addressedByPerson({ to: ['Anay', 'Karthik Ravi'], body: 'The fix is in' })).toBe(false)
  // Someone else, someone more, someone fewer, or nobody named.
  expect(addressedByPerson({ to: ['Rushabh'], body: 'The fix is in, see #170.' })).toBe(false)
  expect(addressedByPerson({ to: ['Anay', 'Karthik Ravi', 'Rushabh'], body: 'The fix is in, see #170.' })).toBe(false)
  expect(addressedByPerson({ to: ['Anay'], body: 'The fix is in, see #170.' })).toBe(false)
  expect(addressedByPerson({ body: 'The fix is in, see #170.' })).toBe(false)
  // As a reply to a question, or into another room.
  expect(addressedByPerson({ to: ['Anay', 'Karthik Ravi'], body: 'The fix is in, see #170.', reply_to: 12 })).toBe(false)
  expect(addressedByPerson({ to: ['Anay', 'Karthik Ravi'], body: 'The fix is in, see #170.', room: 'design' })).toBe(false)
})

test('the next prompt, of any kind, forgets it', () => {
  forgetSaid()
  noteAddressed({ to: ['Anay'], body: 'the fix is in' })
  heardPrompt({ origin: { kind: 'composer' }, text: 'now refactor the parser' })
  expect(addressedByPerson({ to: ['Anay'], body: 'the fix is in' })).toBe(false)
  noteAddressed({ to: ['Anay'], body: 'the fix is in' })
  heardPrompt({ origin: { kind: 'task' }, text: 'a background task finished' })
  expect(addressedByPerson({ to: ['Anay'], body: 'the fix is in' })).toBe(false)
  forgetSaid()
})
