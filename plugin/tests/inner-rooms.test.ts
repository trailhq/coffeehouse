import { expect, test } from 'claude-code/testing'
import { innerRooms, roomView } from '../hooks/room-scene'
import { elsewhereToasts, headline, layout, lineText } from '../hooks/statusline'

// Rooms inside a coffeehouse: what the line above the prompt and the room
// pane say of the room this folder is in and of the others it follows.

const ME = { inRoom: true, name: 'Prathamesh', connected: true, others: ['Alex'], active: ['Alex'] }
const line = (s: object) => lineText(layout(headline(s as never)!))

test('in a coffeehouse with only main, the line says nothing of rooms', () => {
  expect(line({ ...ME, room: 'main', elsewhere: [] })).toBe('● Active: Alex · all caught up')
  expect(line(ME)).toBe('● Active: Alex · all caught up')
})

test('the line names the room this folder is in and counts what is new in the others', () => {
  expect(line({ ...ME, room: 'main', elsewhere: [{ name: 'pricing', unread: 3, forMe: 0 }] })).toBe('● #main · Active: Alex · all caught up · 3 new in pricing')
  expect(line({ ...ME, room: 'pricing', freshCount: 2, elsewhere: [{ name: 'main', unread: 0, forMe: 0 }] })).toBe('✉ #pricing · 2 new · Active: Alex')
  expect(
    line({ ...ME, room: 'pricing', elsewhere: [{ name: 'main', unread: 1, forMe: 0 }, { name: 'design', unread: 4, forMe: 0 }, { name: 'ops', unread: 2, forMe: 0 }] }),
  ).toBe('● #pricing · Active: Alex · all caught up · 1 new in main · 4 new in design · +1 rooms')
})

test('a question put to you in another room leads the line, and says how to get there', () => {
  const s = { ...ME, room: 'main', elsewhere: [{ name: 'pricing', unread: 2, forMe: 1, ask: { from: 'Alex', quote: 'Is 20% right?' } }] }
  expect(line(s)).toBe('↩ #main · Alex asked you in pricing: "Is 20% right?" · /room pricing · 2 new in pricing · Active: Alex')
  // A question in the room you are in still comes first.
  expect(line({ ...s, waitingOnMe: [{ who: 'Shrish', quote: 'Which branch?' }] })).toMatch(/^↩ #main · Shrish asked you: "Which branch\?"/)
})

test('the count for the other rooms stays when the line is cut to fit', () => {
  const s = { ...ME, room: 'pricing', elsewhere: [{ name: 'main', unread: 3, forMe: 0 }], waitingOn: [{ who: ['Alex'], quote: 'long question that takes room', seen: false }] }
  expect(lineText(layout(headline(s as never)!, 44))).toContain('3 new in main')
})

test('something new for you in another room is a toast once, never on the first poll', () => {
  const seen = { lastToastSeq: 0, lastWakeSeq: 0, lastJoinAt: 0, isFirstPoll: true }
  const there = (forMe: number, ask = false) => ({ ...ME, elsewhere: [{ name: 'pricing', unread: forMe, forMe, ask: ask ? { from: 'Alex', quote: 'Is 20% right?' } : null }] })
  expect(elsewhereToasts(there(1) as never, seen, 'site')).toEqual([])
  seen.isFirstPoll = false
  expect(elsewhereToasts(there(1) as never, seen, 'site')).toEqual([])
  expect(elsewhereToasts(there(2) as never, seen, 'site')).toEqual(['2 new for you in pricing · site'])
  expect(elsewhereToasts(there(2) as never, seen, 'site')).toEqual([])
  expect(elsewhereToasts(there(3, true) as never, seen)).toEqual(['Alex asked you in pricing: "Is 20% right?"'])
})

test('the pane lists the rooms you follow, to switch between, and the ones you can join', () => {
  const s = {
    room: 'pricing',
    elsewhere: [{ name: 'main', unread: 2 }],
    rooms: [
      { name: 'pricing', joined: true, here: true, people: 2, by: 'Alex' },
      { name: 'design', joined: false, people: 1, by: 'a teammate' },
      { name: 'Bad Name', joined: false, people: 9, by: 'Alex' },
    ],
  }
  expect(innerRooms(s)).toEqual({
    room: 'pricing',
    mine: [{ name: 'main', here: false, unread: 2 }, { name: 'pricing', here: true, unread: 0 }],
    joinable: [{ name: 'design', people: 1, by: null }],
    // As the list shows them: where you are, what's new, then the rest.
    list: [
      { name: 'pricing', here: true, joined: true, unread: 0 },
      { name: 'main', here: false, joined: true, unread: 2 },
      { name: 'design', here: false, joined: false, unread: 0 },
    ],
  })
  const view = roomView({ inRoom: true, ...s })
  expect(view.kind === 'room' && view.room).toBe('pricing')
})

test('with only main, or from an older script, the pane shows no Rooms section', () => {
  const onlyMain = { room: null, mine: [], joinable: [], list: [{ name: 'main', here: true, joined: true, unread: 0 }] }
  expect(innerRooms({})).toEqual(onlyMain)
  expect(innerRooms({ room: 'main', rooms: [], elsewhere: [] })).toEqual(onlyMain)
  const view = roomView({ inRoom: true })
  expect(view.kind === 'room' && view.room).toBe(null)
})
