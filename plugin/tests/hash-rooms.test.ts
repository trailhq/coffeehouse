import { expect, test } from 'claude-code/testing'
import { leadingRoom, roomMentions, roomSuggestions } from '../hooks/hash-rooms'

// "#room" in the prompt box: which words are rooms, which prompt moves the
// folder, and what the typeahead offers.

const ROOMS = [
  { name: 'main', here: true, joined: true, unread: 0 },
  { name: 'distribution', here: false, joined: true, unread: 2 },
  { name: 'design', here: false, joined: true, unread: 0 },
  { name: 'analytics', here: false, joined: false, unread: 0 },
  { name: 'bug', here: false, joined: true, unread: 0 },
]
const names = (text: string) => roomMentions(text, ROOMS).map(m => m.name)

test('a room is found wherever it is named, with where it stands', () => {
  expect(roomMentions('tell #distribution the fix is in', ROOMS)).toEqual([{ start: 5, end: 18, name: 'distribution' }])
  expect(names('#design and #distribution, then #main.')).toEqual(['design', 'distribution', 'main'])
  expect(names('#Design')).toEqual(['design'])
})

test('a # that is not one of the rooms is left alone', () => {
  expect(names('fix #123 and #define FOO')).toEqual([])
  expect(names('# A heading')).toEqual([])
  expect(names('written in C#design')).toEqual([])
  expect(names('see https://example.com/page#design')).toEqual([])
  expect(names('#designs and #design-system and #design_v2')).toEqual([])
  expect(names('#nosuchroom')).toEqual([])
})

test('a room named inside backticks is code, not a room', () => {
  expect(names('run `git log #design` first')).toEqual([])
  expect(names('```\n#design\n```\nthen #distribution')).toEqual(['distribution'])
  expect(names('```\nstill typing #design')).toEqual([])
})

test('only a prompt that starts with a room is addressed to it', () => {
  expect(leadingRoom('#distribution tell Rushabh the fix is in', ROOMS)).toEqual({ room: ROOMS[1], bare: false, rest: 'tell Rushabh the fix is in' })
  expect(leadingRoom('  #design\nwhat is open here?', ROOMS)?.room.name).toBe('design')
  expect(leadingRoom('tell #distribution the fix is in', ROOMS)).toBe(null)
  expect(leadingRoom('#123 is flaky, ask #design', ROOMS)).toBe(null)
  expect(leadingRoom('nothing here', ROOMS)).toBe(null)
})

test('a room name alone is a switch with nothing to ask', () => {
  expect(leadingRoom('#distribution', ROOMS)?.bare).toBe(true)
  expect(leadingRoom(' #distribution \n', ROOMS)?.bare).toBe(true)
  expect(leadingRoom('#distribution hi', ROOMS)?.bare).toBe(false)
})

test('the typeahead offers rooms for the word being typed, the ones you are in first', () => {
  expect(roomSuggestions('#', ROOMS).map(s => s.label)).toEqual(['#main', '#distribution', '#design', '#bug', '#analytics'])
  expect(roomSuggestions('#d', ROOMS).map(s => s.label)).toEqual(['#distribution', '#design'])
  expect(roomSuggestions('#a', ROOMS).map(s => s.label)).toEqual(['#analytics', '#main'])
  expect(roomSuggestions('#DES', ROOMS).map(s => s.label)).toEqual(['#design'])
})

test('taking a row writes the name and a space, and each row says what the room is to you', () => {
  expect(roomSuggestions('#', ROOMS)).toEqual([
    { text: '#main ', label: '#main', description: "you're here" },
    { text: '#distribution ', label: '#distribution', description: '2 new' },
    { text: '#design ', label: '#design', description: 'a room you follow' },
    { text: '#bug ', label: '#bug', description: 'a room you follow' },
    { text: '#analytics ', label: '#analytics', description: 'a room you can join' },
  ])
})

test('nothing is offered for a word that cannot be a room, or outside a coffeehouse', () => {
  expect(roomSuggestions('#123x!', ROOMS)).toEqual([])
  expect(roomSuggestions('#zzz', ROOMS)).toEqual([])
  expect(roomSuggestions('design', ROOMS)).toEqual([])
  expect(roomSuggestions('#d', [])).toEqual([])
  expect(roomMentions('#design', [])).toEqual([])
})
