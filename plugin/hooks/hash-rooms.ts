// "#room" in the prompt box: the coffeehouse's rooms as typeahead rows, a
// room's name painted where it is typed, and a prompt that starts with one
// moves this folder to that room before the turn begins.
//
// A "#" is many things besides a room (#123, a heading, C#, #define), so
// everything here answers only to the exact name of a room this coffeehouse
// has, with the start of the text or a space before the "#". Inside
// backticks nothing counts: that is code.
//
// This file works on text alone. The hooks that call it are in room.tsx,
// which has the room, and statusline.ts, which has the submit hook.

// A room as the pane's list has it (RoomView's `list`).
export type HashRoom = { name: string; here: boolean; joined: boolean; unread: number }

// A room's name where it stands in a text: `start` at the "#", `end` past
// the name's last character.
export type RoomMention = { start: number; end: number; name: string }

// The same shape as a room's name (store.mjs's ROOM_NAME), which "main"
// also fits. Case is the person's: "#Design" is the room "design".
const MENTION = /(^|\s)#([A-Za-z0-9][A-Za-z0-9-]{0,31})(?![A-Za-z0-9_-])/g

// Code in a draft: a fenced block (open to the end while it is being typed)
// or an inline span.
const CODE = /```[\s\S]*?(?:```|$)|`[^`\n]*`/g

export function codeSpans(text: string): [number, number][] {
  const spans: [number, number][] = []
  for (const m of text.matchAll(CODE)) spans.push([m.index, m.index + m[0].length])
  return spans
}

// Every room named in `text`, in order.
export function roomMentions(text: string, rooms: readonly HashRoom[]): RoomMention[] {
  if (!text.includes('#') || rooms.length === 0) return []
  const names = new Set(rooms.map(r => r.name))
  const code = codeSpans(text)
  const found: RoomMention[] = []
  for (const m of text.matchAll(MENTION)) {
    const before = m[1] ?? ''
    const typed = m[2] ?? ''
    const name = typed.toLowerCase()
    if (!names.has(name)) continue
    const start = m.index + before.length
    if (code.some(([from, to]) => start >= from && start < to)) continue
    found.push({ start, end: start + 1 + typed.length, name })
  }
  return found
}

// The room a prompt is addressed to: the one it starts with, and whether
// the room's name is all there is to it (`bare`: a switch and nothing to
// ask the model), with what follows the name (`rest`). Null when it starts with anything else, so a room named
// in the middle of a sentence never moves anyone.
export function leadingRoom(text: string, rooms: readonly HashRoom[]): { room: HashRoom; bare: boolean; rest: string } | null {
  const lead = text.length - text.trimStart().length
  const first = roomMentions(text, rooms)[0]
  if (!first || first.start !== lead) return null
  const room = rooms.find(r => r.name === first.name)
  if (!room) return null
  const rest = text.slice(first.end).trim()
  return { room, bare: rest === '', rest }
}

// The typeahead's rows for the word being typed, `token` ("#", "#des"):
// rooms whose name starts with what follows the "#", then those that hold
// it; within each, the rooms the person is in before the ones they could
// join. Taking a row writes the name and a space, which ends the word.
export function roomSuggestions(token: string, rooms: readonly HashRoom[], limit = 8): { text: string; label: string; description: string }[] {
  if (!token.startsWith('#')) return []
  const typed = token.slice(1).toLowerCase()
  if (!/^[a-z0-9-]*$/.test(typed)) return []
  const rank = (r: HashRoom) => (r.name.startsWith(typed) ? 0 : 2) + (r.joined ? 0 : 1)
  return rooms
    .filter(r => r.name.includes(typed))
    .map((r, at) => ({ r, at }))
    .sort((a, b) => rank(a.r) - rank(b.r) || a.at - b.at)
    .slice(0, limit)
    .map(({ r }) => ({ text: `#${r.name} `, label: `#${r.name}`, description: describe(r) }))
}

function describe(r: HashRoom): string {
  if (r.here) return "you're here"
  if (!r.joined) return 'a room you can join'
  return r.unread > 0 ? `${r.unread} new` : 'a room you follow'
}
