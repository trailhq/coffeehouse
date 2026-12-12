// "@name" in the prompt box: the room's people as typeahead rows, a
// person's name painted where it is typed, and a prompt that starts with
// one goes to that person as written, with no agent in between.
//
// A prompt that starts with "@Name" and then says something is the person's
// own words to a teammate: Enter is their yes to exactly those words
// (principle 3), so nothing is drafted and no turn runs. The box says so
// before they press it (sendHint). Anywhere else in a prompt a name is only
// painted, and the prompt goes to the agent as ever.
//
// An "@" is other things too (a file, an email, a package's scope), so only
// the exact name of someone in this room counts, with the start of the text
// or a space before the "@", and never inside backticks.
//
// This file works on text alone. The hooks that call it are in room.tsx,
// which has the room, and statusline.ts, which has the submit hook.

import { codeSpans } from './hash-rooms'

// Someone in the room as the pane has them (RoomView's `members`).
export type Person = { name: string; me: boolean; state: 'active' | 'idle' | 'offline' | 'online' }

// A person's name where it stands in a text: `start` at the "@", `end` past
// the name's last character.
export type PersonMention = { start: number; end: number; name: string }

// What may not follow a name for it to be that name: more of a word.
const MORE = /[A-Za-z0-9_-]/

// The teammate named at `at` (just past an "@"), longest name first, so
// "Karthik Ravi" is not cut to a "Karthik" who is also here. Names are
// matched whatever their case, as typed by hand.
function nameAt(text: string, at: number, people: readonly Person[]): Person | null {
  const rest = text.slice(at).toLowerCase()
  const byLength = people.filter(p => !p.me && p.name).sort((a, b) => b.name.length - a.name.length)
  for (const p of byLength) {
    if (!rest.startsWith(p.name.toLowerCase())) continue
    const after = text[at + p.name.length]
    if (after !== undefined && MORE.test(after)) continue
    return p
  }
  return null
}

// Every teammate named in `text`, in order.
export function personMentions(text: string, people: readonly Person[]): PersonMention[] {
  if (!text.includes('@') || people.length === 0) return []
  const code = codeSpans(text)
  const found: PersonMention[] = []
  for (let at = text.indexOf('@'); at !== -1; at = text.indexOf('@', at + 1)) {
    const before = text[at - 1]
    if (before !== undefined && !/\s/.test(before)) continue
    if (code.some(([from, to]) => at >= from && at < to)) continue
    const p = nameAt(text, at + 1, people)
    if (p) found.push({ start: at, end: at + 1 + p.name.length, name: p.name })
  }
  return found
}

// A prompt written to teammates: who it starts with, and what it says to
// them. Null unless it starts with a name (or several, "@A @B"), a space or
// a colon follows the last, and there is something to say. So "@Anay's PR
// is red, fix it" and a name alone stay prompts for the agent.
// kind: a message that ends in a question mark is an ask, any other a tell.
export function leadingPeople(text: string, people: readonly Person[]): { to: string[]; body: string; kind: 'ask' | 'tell' } | null {
  const mentions = personMentions(text, people)
  const to: string[] = []
  let at = text.length - text.trimStart().length
  for (const m of mentions) {
    if (m.start !== at) break
    if (!to.includes(m.name)) to.push(m.name)
    at = m.end
    // Between two names: spaces, with a comma if they like.
    const gap = /^\s*,?\s+(?=@)/.exec(text.slice(at))
    if (!gap) break
    at += gap[0].length
  }
  if (to.length === 0) return null
  const after = /^(?::\s*|\s+)/.exec(text.slice(at))
  if (!after) return null
  const body = text.slice(at + after[0].length).trim()
  if (!body) return null
  return { to, body, kind: body.endsWith('?') ? 'ask' : 'tell' }
}

// What the box says, dimly, after a prompt that Enter will send to people:
// drawn by the engine, never part of the text.
export function sendHint(to: readonly string[]): string {
  return `  ⏎ Claude sends this to ${listed(to)} as written, without asking again`
}

export function listed(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? ''
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

// The typeahead's rows for the word being typed, `token` ("@", "@kar"):
// teammates with a name, or a word of it, that starts with what follows the
// "@"; whoever is around first. Taking a row writes the name and a space.
export function personSuggestions(token: string, people: readonly Person[], limit = 8): { text: string; label: string; description: string }[] {
  if (!token.startsWith('@')) return []
  const typed = token.slice(1).toLowerCase()
  const around = (p: Person) => (p.state === 'active' ? 0 : p.state === 'offline' ? 2 : 1)
  return people
    .filter(p => !p.me && p.name)
    .filter(p => p.name.toLowerCase().startsWith(typed) || p.name.toLowerCase().split(/\s+/).some(word => word.startsWith(typed)))
    .map((p, at) => ({ p, at }))
    .sort((a, b) => around(a.p) - around(b.p) || a.at - b.at)
    .slice(0, limit)
    .map(({ p }) => ({ text: `@${p.name} `, label: `@${p.name}`, description: p.state === 'online' ? 'here' : p.state }))
}
