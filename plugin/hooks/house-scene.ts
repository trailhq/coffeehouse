// What the new room pane (house.tsx) shows, worked out from what check-inbox
// prints: which screen is open and where Back goes, who is in the room with
// their agents under them, and a message with its replies. Plain functions,
// so the tests and the pane draw from the same rules.

import type { Badge, Heard, HouseScreen, RoomView } from '../types'
import { preview, shortAgo } from './room-scene'

export type Screen = HouseScreen
export type InRoom = Extract<RoomView, { kind: 'room' }>

export const HOME: Screen = { kind: 'room' }
// Deep enough for room → people → person → message → its reply.
const MAX_DEPTH = 8

const same = (a: Screen, b: Screen) => JSON.stringify(a) === JSON.stringify(b)

// The screen on top of the stack: the one the pane draws.
export function current(nav: readonly Screen[]): Screen {
  return nav[nav.length - 1] ?? HOME
}

// Opening a screen. The room is always the bottom, so Back from anywhere
// reaches it. A screen already on the way here is gone back to rather than
// stacked again, so Back never walks a loop.
export function go(nav: readonly Screen[], to: Screen): Screen[] {
  if (to.kind === 'room') return [HOME]
  const at = nav.findIndex(s => same(s, to))
  if (at >= 0) return nav.slice(0, at + 1)
  const next = [...(nav.length ? nav : [HOME]), to]
  return next.length > MAX_DEPTH ? [HOME, ...next.slice(-(MAX_DEPTH - 1))] : next
}

// Back: the screen under this one; from the room, the room.
export function back(nav: readonly Screen[]): Screen[] {
  return nav.length > 1 ? nav.slice(0, -1) : [HOME]
}

// A screen's title, as its header shows it under Back.
export function titleOf(s: Screen): string {
  switch (s.kind) {
    case 'room':
      return 'Room'
    case 'rooms':
      return 'Rooms'
    case 'people':
      return "Who's here"
    case 'person':
      return s.name
    case 'message':
      return 'Message'
    case 'invite':
      return 'Add people'
    case 'settings':
      return 'Settings'
    case 'peek':
      return `#${s.name}`
    case 'newroom':
      return 'New room'
    case 'houses':
      return 'Your coffeehouses'
    case 'house':
      return s.name
  }
}

// ---------------------------------------------------------------- people

export type State = 'active' | 'idle' | 'offline' | 'online'
export type Member = { name: string; me: boolean; state: State }
// One row of Who's here: a person, or an agent someone made, with what they
// last said. `agents`: the agents under a person. `ghost`: an owner who isn't
// in the room, kept as a heading so their agents still sit under them.
export type Seat = Badge & {
  name: string
  me: boolean
  state: State
  isAgent: boolean
  owner?: string
  role?: string
  said?: string
  ago?: string
  ghost?: boolean
  agents: Seat[]
}
export type People = { others: Seat[]; offline: Seat[]; me: Seat | null; count: number }

const OWNED = /^(.{1,32}?)['’]s (.+)$/

// A member named "<Owner>'s <role>" is Owner's agent when Owner is another
// member, as Rushabh's are named; when Owner isn't in the room, only a role
// that says agent or bot makes it one, so a person named "Bob's" stays a
// person.
export function ownerOf(name: string, names: readonly string[]): { owner: string; role: string } | null {
  const m = OWNED.exec(name)
  if (!m) return null
  const [, said, rest] = m as unknown as [string, string, string]
  const owner = names.find(n => n !== name && n.toLowerCase() === said.toLowerCase())
  const role = rest.charAt(0).toUpperCase() + rest.slice(1)
  if (owner) return { owner, role }
  return /\b(agent|bot)$/i.test(rest) ? { owner: said, role } : null
}

const RANK: Record<State, number> = { active: 0, online: 1, idle: 2, offline: 3 }

// Initials from a name, by server/src/badge.mjs's initialsOf: "Karthik
// Ravi" → "KR", "Prats" → "PR". For a member no badge came with, as from an
// older check-inbox.
export function initialsOf(name: string): string {
  const words = name.split(/[\s.'’_-]+/).filter(Boolean)
  const two = words.length >= 2 ? `${words[0]![0]}${words[1]![0]}` : (words[0] ?? '').slice(0, 2)
  return two.toUpperCase().replace(/[^A-Z0-9]/g, '') || '?'
}

// Who's here: the others first, active before idle, each with their agents
// under them; the offline folded apart; you last, with your agents, where
// New agent sits. Each with what they last said, from the room's messages.
export function peopleOf(view: InRoom, heard: readonly Heard[]): People {
  const members: Member[] = view.members.length
    ? view.members
    : [...(view.me ? [{ name: view.me.who, me: true, state: 'active' as State }] : []), ...view.online.map(o => ({ name: o.name, me: false, state: (o.active === false ? 'idle' : 'active') as State }))]
  const names = members.map(m => m.name)
  // A badge from the first place that has one: the member list, the seats,
  // the person's messages; else their initials from their name, so a face
  // never shows "?".
  const badges = new Map<string, Badge>()
  const give = (name: string, b: Badge) => {
    if (!badges.has(name) && (b.colour || b.initials)) badges.set(name, { ...(b.colour ? { colour: b.colour } : {}), ...(b.initials ? { initials: b.initials } : {}) })
  }
  for (const m of members) give(m.name, m as Badge)
  for (const s of [...view.onlineSeats, ...view.away, ...view.offline, ...(view.me ? [view.me] : [])]) give(s.who, s)
  const last = new Map<string, Heard>()
  for (const h of heard) {
    if (!last.has(h.from)) last.set(h.from, h)
    give(h.from, h)
  }
  const seat = (m: Member, ghost = false): Seat => {
    const said = view.awayNotes[m.name] ?? (last.get(m.name) ? preview(last.get(m.name)!.body) : undefined)
    const when = last.get(m.name)?.ago
    const own = ownerOf(m.name, names)
    return {
      name: m.name,
      me: m.me,
      state: m.state,
      isAgent: Boolean(own),
      ...(own ? { owner: own.owner, role: own.role } : {}),
      ...(said ? { said } : {}),
      ...(when ? { ago: shortAgo(when) } : {}),
      ...(ghost ? { ghost: true } : {}),
      initials: initialsOf(m.name),
      ...(badges.get(m.name) ?? {}),
      agents: [],
    }
  }
  const humans = new Map<string, Seat>()
  for (const m of members) if (!ownerOf(m.name, names)) humans.set(m.name, seat(m))
  for (const m of members) {
    const own = ownerOf(m.name, names)
    if (!own) continue
    let owner = humans.get(own.owner)
    if (!owner) {
      owner = seat({ name: own.owner, me: false, state: 'offline' }, true)
      humans.set(own.owner, owner)
    }
    owner.agents.push(seat(m))
  }
  for (const h of humans.values()) h.agents.sort((a, b) => RANK[a.state] - RANK[b.state] || a.name.localeCompare(b.name))
  const all = [...humans.values()]
  const me = all.find(s => s.me) ?? null
  const rest = all.filter(s => !s.me).sort((a, b) => RANK[a.state] - RANK[b.state] || a.name.localeCompare(b.name))
  // An offline person with an agent still on stays in view: the agent works.
  const here = (s: Seat) => s.state !== 'offline' || s.agents.some(a => a.state !== 'offline')
  return { others: rest.filter(here), offline: rest.filter(s => !here(s)), me, count: members.length }
}

// The faces in the room's header: who is here now (not you, not agents),
// active first, and how many more there are.
export function facesOf(people: People, max = 4): { shown: Seat[]; more: number } {
  const here = people.others.filter(s => !s.ghost && s.state !== 'offline')
  return { shown: here.slice(0, max), more: Math.max(0, here.length - max) }
}

// A seat by name, person or agent.
export function seatOf(people: People, name: string): Seat | null {
  for (const s of [...people.others, ...people.offline, ...(people.me ? [people.me] : [])]) {
    if (s.name === name) return s
    const a = s.agents.find(x => x.name === name)
    if (a) return a
  }
  return null
}

// What a seat is called on screen: You, an agent by its role ("Your review
// agent" under you), anyone else by name.
export function seatLabel(s: Seat): string {
  if (s.me) return 'You'
  if (s.isAgent && s.role) return s.role
  return s.name
}

// ---------------------------------------------------------------- messages

// Who wrote it and who it went to, as a message's name line says it.
export function whoTo(m: { from: string; to: readonly string[] }, me: string | null): { from: string; to: string } {
  // Your own agent is "Your review agent", as Who's here shows it under you.
  const mine = (n: string) => (me ? new RegExp(`^${me.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['’]s (.+)$`).exec(n)?.[1] : undefined)
  const name = (n: string) => (n === me ? 'You' : mine(n) ? `Your ${mine(n)}` : n)
  return { from: name(m.from), to: m.to.length ? m.to.map(name).join(', ') : 'room' }
}

// Which agent sent it, for the message's own screen: "Rushabh's Claude", or
// the agent member itself.
export function sentBy(m: { from: string; agent?: string }, me: string | null): string | null {
  if (OWNED.test(m.from) && /\b(agent|bot)$/i.test(m.from)) return null
  const word = m.agent && m.agent !== 'agent' ? m.agent : null
  if (!word) return null
  return m.from === me ? `Your ${word}` : `${m.from}’s ${word}`
}

export type Thread = { message: Heard | null; parent: Heard | null; replies: Heard[] }

// A message, the one it answers, and its replies oldest first: what opening
// a message shows.
export function threadOf(seq: number, heard: readonly Heard[]): Thread {
  const message = heard.find(h => h.seq === seq) ?? null
  const parent = message?.replyTo !== undefined ? (heard.find(h => h.seq === message.replyTo) ?? null) : null
  const replies = heard.filter(h => h.replyTo === seq).sort((a, b) => a.seq - b.seq)
  return { message, parent, replies }
}

export function replyCount(seq: number, heard: readonly Heard[]): number {
  return heard.filter(h => h.replyTo === seq).length
}

// A message's reactions said plainly: "✓ Done by Prats · 👀 Anay is on it".
export function reactionLine(m: { reactions?: { who: string; what: 'done' | 'seen' }[] }, me: string | null): string {
  const rs = m.reactions ?? []
  const who = (what: 'done' | 'seen') => [...new Set(rs.filter(r => r.what === what).map(r => (r.who === me ? 'you' : r.who)))]
  const list = (ns: string[]) => (ns.length <= 2 ? ns.join(' and ') : `${ns.slice(0, 2).join(', ')} and ${ns.length - 2} more`)
  const done = who('done')
  const seen = who('seen')
  const parts: string[] = []
  if (done.length) parts.push(`✓ Done by ${list(done)}`)
  if (seen.length) {
    const names = list(seen)
    parts.push(`👀 ${names === 'you' ? 'You’re' : `${names[0]!.toUpperCase()}${names.slice(1)} ${seen.length === 1 ? 'is' : 'are'}`} on it`)
  }
  return parts.join(' · ')
}

// What sits under a message in a list: its replies and reactions, or nothing.
export function metaLine(m: Heard, heard: readonly Heard[], me: string | null): string {
  const n = replyCount(m.seq, heard)
  return [n ? `${n} ${n === 1 ? 'reply' : 'replies'}` : '', reactionLine(m, me)].filter(Boolean).join(' · ')
}

// The room's messages for the timeline: replies sit inside their message,
// so only messages that start something are listed.
export function timelineOf(heard: readonly Heard[]): Heard[] {
  const seqs = new Set(heard.map(h => h.seq))
  return heard.filter(h => h.replyTo === undefined || !seqs.has(h.replyTo))
}

// ---------------------------------------------------------------- prompts

// New agent: Claude makes it, from what the person says it does. The pane
// only starts the sentence.
export function makeAgentPrompt(room: string | null): string {
  return `Make me a coffeehouse agent${room ? ` in #${room}` : ''} that `
}

export function stopAgentPrompt(s: Seat): string {
  return `Stop my coffeehouse agent "${s.name}"`
}

// Ask, on a person: their agent by its word when known; an agent by name.
export function askPromptFor(s: Seat, agentWord: string | null): string {
  if (s.isAgent) return `Ask ${s.name} `
  return `Ask ${s.name}'s ${agentWord ?? 'agent'} `
}
