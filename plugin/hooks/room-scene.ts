import type { Ask, Fresh, Heard, NeedsYou, RoomView, Seat } from '../types'

// The room pane's pictures and seating, apart from the engine so they can be
// tested alone. Each teammate sits at a table as their badge, initials on
// their own colour (no agent's mascot: the room is for every agent). The
// laptop is lit while they're online, a cup steams if they spoke in the last
// hour, a pink "?" floats over whoever is waiting on you, a grey "…" over
// whoever you're waiting on, and an away teammate's seat is an outline with
// a "z". The words beside each picture are the teammate's own, shown to the
// person and never put in a prompt.

// The room as check-inbox.mjs's `status` prints it; only what the pane reads.
// `agent`: the agent their latest message came from, one of agentName's few
// words; `colour` and `initials`: their badge.
export type Person = {
  name: string
  online: boolean
  active?: boolean
  said: string
  ago: string
  minutes?: number
  me?: boolean
  more?: number
  moreOffline?: number
  agent?: string
  colour?: string
  initials?: string
}
export type Status = {
  inRoom: boolean
  name?: string
  // The room's own name, and this session's folder's (absent from older
  // scripts): the pane's header shows the first it has.
  roomName?: string | null
  // The rooms inside the coffeehouse (absent from older scripts): the one
  // this folder is in, what is new in the others it follows, and all of them.
  room?: string
  elsewhere?: { name: string; unread: number; forMe?: number; needsYou?: number }[]
  rooms?: { name: string; joined: boolean; here?: boolean; people?: number; by?: string; at?: number }[]
  // The room this folder was in when someone archived it (it is in main
  // now), until the pane has said so. Absent from an older script.
  archivedFrom?: string | null
  // Everyone in the room this session is in, me first, and how many members
  // of the coffeehouse aren't in it.
  members?: { name: string; me?: boolean; state?: string }[]
  apart?: number
  folder?: string | null
  connected?: boolean
  others?: string[]
  // Who of `others` had a turn in the last ten minutes; null or absent when
  // the relay doesn't tell active from idle.
  active?: string[] | null
  people?: Person[]
  // Questions waiting on me: the ones that need me, and the ones I set aside.
  questions?: Ask[]
  later?: Ask[]
  needsYou?: NeedsYou[]
  needsYouCount?: number
  // What came in since I last pressed Mark all read.
  fresh?: Fresh[]
  freshCount?: number
  freshUpTo?: number | null
  // Every new message's number (absent from older versions of the script).
  freshSeqs?: number[]
  // Each away teammate's note, by name.
  awayNotes?: Record<string, string>
  // Who spoke this week and is offline now, with their last words (absent
  // from older scripts).
  offline?: { name: string; said: string; ago: string; minutes?: number; agent?: string; colour?: string; initials?: string }[]
  // How many people the room has, online or not (absent from older scripts).
  memberCount?: number
  // How many questions are waiting on me in all, set aside ones included;
  // `questions` and `later` hold the first few.
  toAnswer?: number
  // How many need me, set-aside ones left out (absent from older scripts).
  needCount?: number
  // Public or private, as the relay says (absent from older scripts: public).
  visibility?: 'public' | 'private'
  // My questions nobody has answered yet, and who each is addressed to.
  waitingOn?: { who: string[] }[]
  // How many messages new to me each teammate sent.
  unreadFrom?: Record<string, number>
  // A hand-over of the coffeehouse (absent from older scripts): an offer to
  // me, my own offer waiting on someone, and the last one made, until this
  // folder's pane has said it.
  handOverToYou?: { from?: unknown; at?: unknown } | null
  handOverPending?: { to?: unknown; at?: unknown } | null
  handedOver?: { from?: unknown; to?: unknown; at?: unknown } | null
}

// A name the pane may show from a hand-over: plain only, as check-inbox and
// the relay client already keep them.
const HAND_NAME = /^[A-Za-z0-9 .'_-]{1,32}$/
const handName = (v: unknown): v is string => typeof v === 'string' && HAND_NAME.test(v)
const handAt = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

// How many waiting questions get a card of their own; the rest are counted.
export const MAX_ASKS = 2

// The people left off the list, in words. They spoke this week and are
// mostly not here, so the count says so: a bare "+11 more" reads as eleven
// people present.
export function moreLine(more: number, offline: number | null): string {
  if (offline === null) return `+${more} more spoke this week`
  if (offline === more) return `+${more} more spoke this week, all offline now`
  return `+${more} more spoke this week, ${offline} offline now`
}

// "39m ago" → "39m", "just now" → "now".
export function shortAgo(ago: string): string {
  return ago === 'just now' ? 'now' : ago.replace(/ ago$/, '')
}

// `active`: who had a turn in the last ten minutes, or null where the relay
// doesn't tell active from idle.
type Marks = { fresh: Set<string>; waited: Set<string>; active: Set<string> | null }

function seat(p: Person, marks: Marks, who = p.name): Seat {
  return {
    who,
    name: p.name,
    ...(p.agent ? { agent: p.agent } : {}),
    ...(p.colour ? { colour: p.colour } : {}),
    ...(p.initials ? { initials: p.initials } : {}),
    said: p.said,
    ago: shortAgo(p.ago),
    away: !p.online,
    steam: p.online && p.minutes !== undefined && p.minutes < 60,
    fresh: marks.fresh.has(p.name),
    waited: marks.waited.has(p.name),
    // Online and had a turn lately (true), online but idle (false), or not
    // known: offline, or a relay that doesn't say.
    active: p.online && marks.active ? marks.active.has(p.name) : null,
  }
}

// A few names, then how many more: "karan, vinay, Anirudh +2".
export function someNames(names: string[], max = 3): string {
  return names.length <= max ? names.join(', ') : `${names.slice(0, max).join(', ')} +${names.length - max}`
}

// How many rows a message may take in the pane before it is clipped, with a
// press to read the rest.
export const CLIP_ROWS = 5

// The feed clips tighter, so a few long messages can't push People off the
// pane: two rows each, and `▸ n more lines` for the rest.
export const FEED_CLIP_ROWS = 2

// How many rows a message takes at `width` columns: each of its lines, wrapped,
// so one long paragraph counts as the rows it fills, not as one line.
export function rowsOf(body: string, width: number): number {
  const w = Math.max(1, width)
  return body.split('\n').reduce((rows, line) => rows + Math.max(1, Math.ceil([...line].length / w)), 0)
}

// A message cut to fit `rows` rows at `width` columns: whole lines while they
// fit, the next one cut at a word and ended with "…", and a code fence left
// open at the cut closed, so the rest doesn't draw as code. `hidden`: how many
// rows were left out.
export function clip(body: string, width: number, rows: number): { text: string; hidden: number } {
  const total = rowsOf(body, width)
  if (total <= rows) return { text: body, hidden: 0 }
  const w = Math.max(1, width)
  const out: string[] = []
  let used = 0
  for (const line of body.split('\n')) {
    const need = rowsOf(line, w)
    if (used + need <= rows) {
      out.push(line)
      used += need
      continue
    }
    const left = rows - used
    if (left > 0) {
      const room = [...line].slice(0, left * w - 1).join('')
      const space = room.lastIndexOf(' ')
      out.push(`${(space > room.length / 2 ? room.slice(0, space) : room).replace(/[\s.,;:!?-]+$/, '')}…`)
    } else if (out.length) {
      out[out.length - 1] = `${out[out.length - 1]}…`
    }
    break
  }
  if (out.filter(l => l.trimStart().startsWith('```')).length % 2) out.push('```')
  return { text: out.join('\n'), hidden: total - rows }
}

// Who said what to whom, as a sentence's parts: "You" for me as the sender
// and "you" among those it went to; `forMe`, it was addressed to me.
export function heardHow(
  from: string,
  kind: string,
  to: string[],
  me: string | undefined,
): { who: string; verb: string; to: string; mine: boolean; forMe: boolean } {
  const mine = me !== undefined && from === me
  const verb = kind === 'ask' ? 'asked' : kind === 'answer' ? 'answered' : 'told'
  const names = to.map(n => (n === me ? 'you' : n))
  return { who: mine ? 'You' : from, verb, to: names.length ? names.join(', ') : 'the room', mine, forMe: !mine && me !== undefined && to.includes(me) }
}

// Who a new message came from and went to, as the pane heads it: "Aarsh
// replied to you" for an answer to my question, else "Shubhra to the room",
// "Vidushi asked Rushil", "Prats answered you".
export function freshHow(m: Pick<Fresh, 'from' | 'kind' | 'to' | 'replyToMe'>, me: string | undefined): { who: string; rest: string; replyToMe: boolean } {
  if (m.replyToMe) return { who: m.from, rest: ' replied to you', replyToMe: true }
  const to = m.to.map(n => (n === me ? 'you' : n))
  const verb = m.kind === 'ask' ? 'asked' : m.kind === 'answer' ? 'answered' : 'to'
  return { who: m.from, rest: ` ${verb} ${to.length ? to.join(', ') : 'the room'}`, replyToMe: false }
}

// What a teammate's message was, as a few words: "Asked Karthik Ravi",
// "Told the room", "Answered Shrish, Rushabh".
export function saidHow(kind: string, to: string[]): string {
  const verb = kind === 'ask' ? 'Asked' : kind === 'answer' ? 'Answered' : 'Told'
  return `${verb} ${to.length ? to.join(', ') : 'the room'}`
}

// Who sits where: questions that need you first, as cards, then the ones you
// set aside, then what is new since you looked; then each online
// teammate in the order the store gives (latest first), less those already
// shown asking; then who is online but quiet this week, and who is away, each
// folded into a line; you last.
// A name the header can show: trimmed, and null when there's none.
function named(text: unknown): string | null {
  return typeof text === 'string' && text.trim() !== '' ? text.trim() : null
}

// The rooms inside the coffeehouse, for the pane: the one this folder is in
// (null while the coffeehouse has only main), the ones it follows, to switch
// between, each with what is new there, and the ones it could join.
const ROOM_NAME = /^[a-z0-9][a-z0-9-]{0,31}$/
// needsYou: what needs the person in that room (Needs you there), shown as a
// count on its row; the room's own items show only once it's the one you're in.
export type RoomRow = { name: string; here: boolean; joined: boolean; unread: number; needsYou: number }
export type InnerRooms = { room: string | null; mine: { name: string; here: boolean; unread: number }[]; joinable: { name: string; people: number; by: string | null }[]; list: RoomRow[] }

// The rooms in the order the list shows them: the one you're in, then the
// ones where something needs you, then the ones with something new, then the
// others you're in, then the rest; in each group the most recently active
// first, main ahead of a tie.
export function orderRooms<T extends { name: string; here: boolean; joined: boolean; unread: number; needsYou?: number; at?: number }>(rooms: T[]): T[] {
  const rank = (r: T) => (r.here ? 0 : (r.needsYou ?? 0) > 0 ? 1 : r.unread > 0 ? 2 : r.joined ? 3 : 4)
  return [...rooms].sort((a, b) => rank(a) - rank(b) || (b.at ?? 0) - (a.at ?? 0) || Number(b.name === 'main') - Number(a.name === 'main') || a.name.localeCompare(b.name))
}
export function innerRooms(s: Pick<Status, 'room' | 'elsewhere' | 'rooms'>): InnerRooms {
  const rooms = (s.rooms ?? []).filter(r => ROOM_NAME.test(r.name) && r.name !== 'main')
  if (!rooms.length) return { room: null, mine: [], joinable: [], list: [{ name: 'main', here: true, joined: true, unread: 0, needsYou: 0 }] }
  const room = typeof s.room === 'string' && (s.room === 'main' || ROOM_NAME.test(s.room)) ? s.room : 'main'
  const news = new Map((s.elsewhere ?? []).map(e => [e.name, e.unread]))
  const needs = new Map((s.elsewhere ?? []).map(e => [e.name, e.needsYou ?? 0]))
  return {
    room,
    mine: [{ name: 'main', here: room === 'main', unread: news.get('main') ?? 0 }, ...rooms.filter(r => r.joined).map(r => ({ name: r.name, here: r.name === room, unread: news.get(r.name) ?? 0 }))],
    joinable: rooms.filter(r => !r.joined).map(r => ({ name: r.name, people: r.people ?? 0, by: r.by && r.by !== 'a teammate' ? r.by : null })),
    list: orderRooms([
      { name: 'main', here: room === 'main', joined: true, unread: news.get('main') ?? 0, needsYou: needs.get('main') ?? 0, at: 0 },
      ...rooms.map(r => ({ name: r.name, here: r.name === room, joined: Boolean(r.joined), unread: r.joined ? (news.get(r.name) ?? 0) : 0, needsYou: r.joined ? (needs.get(r.name) ?? 0) : 0, at: r.at ?? 0 })),
    ]).map(({ name, here, joined, unread, needsYou }) => ({ name, here, joined, unread, needsYou })),
  }
}

export function roomView(s: Status): RoomView {
  if (!s.inRoom) return { kind: 'outside' }
  const people = s.people ?? []
  const asks = s.questions ?? []
  const asking = new Set(asks.map(a => a.from))
  const others = people.filter(p => !p.me)
  const heard = new Set(others.map(p => p.name))
  const me = people.find(p => p.me)
  const marks: Marks = {
    fresh: new Set(Object.entries(s.unreadFrom ?? {}).filter(([, n]) => n > 0).map(([name]) => name)),
    waited: new Set((s.waitingOn ?? []).flatMap(w => w.who)),
    active: Array.isArray(s.active) ? new Set(s.active) : null,
  }
  const seated = others.filter(p => !asking.has(p.name))
  return {
    kind: 'room',
    title: named(s.roomName) ?? named(s.folder),
    ...innerRooms(s),
    members: (s.members ?? []).filter(m => typeof m?.name === 'string').map(m => ({ name: m.name, me: m.me === true, state: (['active', 'idle', 'offline', 'online'] as const).find(k => k === m.state) ?? 'online' })),
    apart: typeof s.apart === 'number' && s.apart > 0 ? s.apart : 0,
    connected: s.connected === true,
    here: (s.others ?? []).length,
    active: Array.isArray(s.active) ? s.active.length : null,
    asks,
    later: s.later ?? [],
    // An older script sends no needCount: count what it carries, which is
    // short when more than a few questions are set aside.
    waiting: Math.max(s.needCount ?? (s.toAnswer ?? 0) - (s.later ?? []).length, asks.length),
    fresh: s.fresh ?? [],
    freshCount: s.freshCount ?? (s.fresh ?? []).length,
    freshUpTo: s.freshUpTo ?? ((s.fresh ?? []).length ? Math.max(...(s.fresh ?? []).map(m => m.seq)) : null),
    freshSeqs: s.freshSeqs ?? (s.fresh ?? []).map(m => m.seq),
    // From a script before Needs you, its questions stand in.
    needsYou: s.needsYou ?? asks.map(a => ({ ...a, kind: 'ask', to: s.name ? [s.name] : [], ago: a.ago ?? '', mine: null, reactions: [] })),
    needsYouCount: s.needsYouCount ?? s.needsYou?.length ?? Math.max(s.needCount ?? (s.toAnswer ?? 0) - (s.later ?? []).length, asks.length),
    seats: seated.filter(p => p.online).map(p => seat(p, marks)),
    // Every online teammate's seat, those asking me included, for People.
    onlineSeats: others.filter(p => p.online).map(p => seat(p, marks)),
    away: seated.filter(p => !p.online).map(p => seat(p, marks)),
    quiet: (s.others ?? []).filter(n => !heard.has(n) && !asking.has(n)),
    more: others.at(-1)?.more ?? 0,
    moreOffline: others.at(-1)?.moreOffline ?? null,
    // You're in a session now, so active.
    // Before you've said anything this week you aren't among `people`: you
    // are still you, online in this session.
    me: me
      ? { ...seat(me, marks, s.name ?? me.name), active: me.online ? true : null }
      : s.name
        ? { ...seat({ name: 'You', online: true, said: '', ago: '', minutes: 0 } as Person, marks, s.name), active: true }
        : null,
    // People, as a plain list: everyone online, active first, then idle, each
    // by name; then who is offline. An older script names only the offline
    // people it listed, and counts the rest.
    online: (s.others ?? [])
      .map(name => ({ name, active: Array.isArray(s.active) ? s.active.includes(name) : null }))
      .sort((a, b) => Number(b.active === true) - Number(a.active === true) || a.name.localeCompare(b.name)),
    offline: s.offline
      ? s.offline.map(p => seat({ name: p.name, online: false, said: p.said, ago: p.ago, minutes: p.minutes, agent: p.agent, colour: p.colour, initials: p.initials }, marks))
      : others.filter(p => !p.online).map(p => seat(p, marks)),
    offlineMore: s.offline ? 0 : (others.at(-1)?.moreOffline ?? 0),
    memberCount: typeof s.memberCount === 'number' ? s.memberCount : null,
    visibility: s.visibility === 'private' ? ('private' as const) : ('public' as const),
    awayNotes: Object.fromEntries(Object.entries(s.awayNotes ?? {}).filter(([, note]) => typeof note === 'string' && note.trim() !== '')),
    handOverToYou: s.handOverToYou && handName(s.handOverToYou.from) && handAt(s.handOverToYou.at) ? { from: s.handOverToYou.from, at: s.handOverToYou.at } : null,
    handOverPending: s.handOverPending && handName(s.handOverPending.to) && handAt(s.handOverPending.at) ? { to: s.handOverPending.to, at: s.handOverPending.at } : null,
    handedOver: s.handedOver && handName(s.handedOver.from) && handName(s.handedOver.to) && handAt(s.handedOver.at) ? { from: s.handedOver.from, to: s.handedOver.to, at: s.handedOver.at } : null,
  }
}

export type Pose = 'here' | 'asking' | 'waited' | 'away'

// A person's badge is worked out by check-inbox (server/src/badge.mjs), so
// every row of one person is one colour; the pane only draws it. Initials
// are drawn white, and each palette colour is dark enough to carry them.
export const ON_BADGE = '#FFFFFF'
// Before check-inbox says (an older store, a row with no sender), a neutral grey.
export const NO_BADGE = '#5A6B7D'

// The agent beside a name, as check-inbox gives it (one of agentName's
// words, such as "Grok Build"); "agent", for an agent the room doesn't
// know, shows nothing.
export function agentWord(agent: string | undefined): string | null {
  return agent && /^[A-Za-z]{1,12}(?: [A-Za-z]{1,12})?$/.test(agent) && agent !== 'agent' ? agent : null
}

// A badge colour to draw: a hex colour from check-inbox, else the neutral grey.
export function badgeColour(colour: string | undefined): string {
  return colour && /^#[0-9A-Fa-f]{6}$/.test(colour) ? colour : NO_BADGE
}

// Two letters to draw, from what check-inbox gave.
export function letters(initials: string | undefined): string {
  return (initials ?? '').replace(/[^A-Z0-9?]/g, '').slice(0, 2) || '?'
}

// The vector picture for the desktop app, VS Code and the phone: 60 by 44.
const PINK = '#FF6B80'
const AWAY = '#8a8a90'
export const SEAT_SIZE = { width: 60, height: 44 }

export function seatSvg(pose: Pose, steam: boolean, colour: string, initials: string): string {
  const away = pose === 'away'
  const label = `<text x="30" y="26" text-anchor="middle" font-size="8" font-weight="600" font-family="system-ui,sans-serif" fill="${away ? AWAY : ON_BADGE}">${letters(initials)}</text>`
  const figure = away
    ? `<rect x="19.5" y="16.5" width="21" height="13" rx="4" fill="none" stroke="${AWAY}"/>${label}` +
      `<text x="44" y="14" font-size="9" font-family="ui-monospace,monospace" fill="${AWAY}">z</text>`
    : `<rect x="19" y="16" width="22" height="14" rx="4" fill="${badgeColour(colour)}"/>${label}`
  const laptop = `<rect x="43" y="22" width="11" height="8" rx="1" fill="#3a3a40"/>` + (away ? '' : `<rect x="45" y="24" width="7" height="1" fill="#cfd6e6"/>`)
  const cup = steam
    ? `<rect x="8" y="26" width="5" height="4" rx="1" fill="#e6e6e6"/>` +
      `<path d="M9.5 24 q1.5 -2 0 -4 M11.5 24 q1.5 -2 0 -4" stroke="#9a9aa0" stroke-width=".8" fill="none">` +
      `<animate attributeName="opacity" values=".2;1;.2" dur="2.4s" repeatCount="indefinite"/></path>`
    : ''
  const bubble =
    pose === 'asking'
      ? `<rect x="19" y="0" width="22" height="13" rx="6.5" fill="${PINK}"/><path d="M28 13 l2 3 l2 -3z" fill="${PINK}"/>` +
        `<text x="30" y="10" text-anchor="middle" font-size="10" font-weight="600" font-family="system-ui,sans-serif" fill="#2a0a10">?</text>`
      : pose === 'waited'
        ? `<rect x="19" y="0" width="22" height="13" rx="6.5" fill="#5f5e66"/><path d="M28 13 l2 3 l2 -3z" fill="#5f5e66"/>` +
          `<circle cx="25" cy="6.5" r="1.3" fill="#e6e6e6"/><circle cx="30" cy="6.5" r="1.3" fill="#e6e6e6"/><circle cx="35" cy="6.5" r="1.3" fill="#e6e6e6"/>`
        : ''
  const table = `<rect x="4" y="30" width="52" height="3" rx="1" fill="#6b6b72"/><rect x="8" y="33" width="2" height="11" fill="#55555b"/><rect x="50" y="33" width="2" height="11" fill="#55555b"/>`
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 44" width="60" height="44">${bubble}${figure}${laptop}${cup}${table}</svg>`
}

// The same picture in terminal cells: 13 columns by 3 rows, each cell two
// square pixels stacked (an upper half block, its top in the foreground color
// and its bottom in the background).
export const SEAT_CELLS = { columns: 13, rows: 3 }
const DEFAULT = 0x01000000
const OUT = 0x5f5e66
const TABLE = 0x6b6b72
const LEG = 0x55555b
const LID = 0xcfd6e6
const BASE = 0x3a3a40
const CUP = 0xe6e6e6
const STEAM = 0x8a8a90
const PINK_CELL = 0xff6b80
const ON_PINK = 0x2a0a10
const WHITE = 0xffffff

// Rows of 13 pixels: the badge (x 3-9, B in the person's colour), laptop
// (x 11-12), cup (x 0), table. The initials go in the badge's lower cells.
// An away seat's "z", drawn in cells as in the picture: top right of the badge.
const Z_AT = { row: 0, column: 10 }
const SITTING = ['...BBBBBBB...', '...BBBBBBB...', '...BBBBBBB...', '...BBBBBBB...', 'TTTTTTTTTTTTT', '.L.........L.']
const EMPTY = ['...OOOOOOO...', '...O.....O...', '...O.....O...', '...OOOOOOO...', 'TTTTTTTTTTTTT', '.L.........L.']
// Where the initials sit: the cell row and first column.
const INITIALS_AT = { row: 1, column: 5 }

function rgb(colour: string): number {
  const n = Number.parseInt(colour.replace(/^#/, ''), 16)
  return Number.isFinite(n) ? n & 0xffffff : OUT
}

export function seatPixels(pose: Pose, steam: boolean, colour: string): number[][] {
  const away = pose === 'away'
  const paint: Record<string, number> = { B: rgb(badgeColour(colour)), O: OUT, T: TABLE, L: LEG }
  const px = (away ? EMPTY : SITTING).map(row => [...row].map(ch => paint[ch] ?? DEFAULT))
  px[2]![11] = away ? BASE : LID
  px[2]![12] = away ? BASE : LID
  px[3]![11] = BASE
  px[3]![12] = BASE
  if (steam && !away) {
    px[3]![0] = CUP
    px[2]![0] = STEAM
    px[1]![1] = STEAM
  }
  return px
}

// Packs pixels into the Raster's cells; a pose of `asking` puts a pink "?" in
// the top right cell, where a speech bubble would float, and `waited` a grey
// "…". The initials are two letters on the badge's colour.
export function seatCells(pose: Pose, steam: boolean, colour: string, initials: string): string {
  const px = seatPixels(pose, steam, colour)
  const { columns, rows } = SEAT_CELLS
  const words = new Uint32Array(columns * rows * 3)
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) {
      const top = px[r * 2]![c]!
      const bottom = px[r * 2 + 1]![c]!
      const at = (r * columns + c) * 3
      // An upper half block draws the top pixel; a lower one draws a bottom
      // pixel alone, so an empty top keeps the pane's own background.
      if (top === DEFAULT && bottom === DEFAULT) words.set([0x20, DEFAULT, DEFAULT], at)
      else if (top === DEFAULT) words.set([0x2584, bottom, DEFAULT], at)
      else words.set([0x2580, top, bottom], at)
    }
  }
  const away = pose === 'away'
  for (const [i, ch] of [...letters(initials)].entries()) {
    const at = (INITIALS_AT.row * columns + INITIALS_AT.column + i) * 3
    words.set([ch.codePointAt(0)!, away ? STEAM : WHITE, away ? DEFAULT : rgb(badgeColour(colour))], at)
  }
  if (away) words.set([0x7a, STEAM, DEFAULT], (Z_AT.row * columns + Z_AT.column) * 3)
  if (pose === 'asking') {
    words.set([0x3f, ON_PINK, PINK_CELL], (columns - 2) * 3)
    words.set([0x20, DEFAULT, PINK_CELL], (columns - 3) * 3)
  }
  if (pose === 'waited') words.set([0x2026, CUP, OUT], (columns - 2) * 3)
  return base64(new Uint8Array(words.buffer))
}

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

// Standard padded base64; the module has no Buffer or btoa to lean on.
export function base64(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!
    const b = bytes[i + 1]
    const c = bytes[i + 2]
    const n = (a << 16) | ((b ?? 0) << 8) | (c ?? 0)
    out += ALPHABET[(n >> 18) & 63]! + ALPHABET[(n >> 12) & 63]!
    out += b === undefined ? '=' : ALPHABET[(n >> 6) & 63]!
    out += c === undefined ? '=' : ALPHABET[n & 63]!
  }
  return out
}

// How every text /house prints for a phone starts, so the computer, which
// shares the transcript, can tell those rows apart and not draw them.
export const CARD = '☕ **Coffeehouse**'

// The surfaces that draw the pane, where the room's text would only repeat
// it. Any other, the phone's `mobile` and a client this code doesn't know,
// keeps the text: better shown twice than not at all.
const DRAWS_PANE = new Set(['terminal', 'desktop', 'vscode'])

// Whether a command's output row on `surface` is /house's text for the phone,
// to be drawn as nothing there. The row's text comes with the plugin's name in
// front ("coffeehouse: ☕ …"), or bare.
export function hidesRoomText(surface: string, command: string, text: string, plugin: string): boolean {
  const bare = text.startsWith(`${plugin}: `) ? text.slice(plugin.length + 2) : text
  return DRAWS_PANE.has(surface) && /(^|:)house$/.test(command) && bare.startsWith(CARD)
}

// The room as markdown, for /house typed on a phone over Remote Control, where
// no pane is drawn. It says what the pane says, top to bottom: who is active
// and idle, the questions waiting on you (each whole, as the inbox shows it,
// with a reply Claude drafted), the newest of what came in since you looked,
// then People: you, everyone online with what they last said (or their away
// note), and who is offline. Names are bold and what each said is quoted, as
// markdown, the way the pane draws messages. Each item is its own paragraph:
// markdown joins lines a single break separates. Shown to the person only:
// the words are teammates' own, so the command keeps them out of the model's
// requests.
export function roomText(view: RoomView): string {
  if (view.kind === 'outside') return `${CARD} · this folder isn't in a room. /coffeehouse:join joins one.`
  if (view.kind === 'error') return `${CARD} · can't read the room: ${view.why}`
  const status = !view.connected
    ? 'reconnecting…'
    : view.active === null
      ? `${view.here} here`
      : `${view.active} active · ${view.here - view.active} idle`
  const blocks = [`${CARD} · ${status}`]
  const me = view.me?.who
  const GLYPH = { done: '✓', seen: '👀' } as const
  const reacted = (rs: { who: string; what: 'done' | 'seen' }[] | undefined) => (rs?.length ? [rs.map(r => `${GLYPH[r.what]} ${r.who === me ? 'You' : r.who}`).join(' · ')] : [])
  const towards = (to: string[]) => (to.length ? to.map(n => (n === me ? 'you' : n)).join(', ') : 'the room')
  // What needs the person first, each whole enough to act on, as the pane
  // lists it; then what else is new in the room.
  blocks.push(view.needsYou.length ? `**Needs you (${view.needsYouCount})**` : '**Needs you** · nothing')
  for (const n of view.needsYou.slice(0, MAX_ASKS)) {
    const marks = [`→ ${towards(n.to)}`, ...(n.ago ? [shortAgo(n.ago)] : []), `#${n.seq}`, ...(n.mine === 'seen' ? ["you're on it"] : [])]
    blocks.push(`**${n.from}** ${marks.join(' · ')}`, quote(clip(n.body, TEXT_WIDTH, CLIP_ROWS).text))
    if (n.draft) blocks.push('_Claude drafted a reply:_', quote(n.draft))
    blocks.push(...reacted(n.reactions.filter(r => r.who !== me)))
  }
  if (view.needsYouCount > MAX_ASKS) blocks.push(`_+${view.needsYouCount - Math.min(view.needsYou.length, MAX_ASKS)} more need you: open /house on your computer_`)
  const needed = new Set(view.needsYou.map(n => n.seq))
  const fresh = view.fresh.filter(m => !needed.has(m.seq)).slice(0, FRESH_TEXT_MAX)
  if (fresh.length) {
    blocks.push('**Room**')
    for (const m of fresh) {
      const cut = clip(m.body, TEXT_WIDTH, CLIP_ROWS)
      blocks.push(`**${m.from === me ? 'You' : m.from}** → ${towards(m.to)} · ${shortAgo(m.ago)} · #${m.seq}`, quote(cut.text))
    }
  }
  const state = (active: boolean | null) => (active === true ? 'active' : active === false ? 'idle' : null)
  const person = (s: Seat, name = s.name) => {
    const note = view.awayNotes[s.who]
    // The agent as a word, as the pane shows it ("Prats · Codex").
    const marks = [agentWord(s.agent), state(s.active), s.ago, ...(s.waited ? ["_you're waiting on them_"] : [])].filter(Boolean)
    return [`**${name}** · ${marks.join(' · ')}`, ...(note ? [`_Away: ${note}_`] : s.said ? [quote(clip(s.said, TEXT_WIDTH, 2).text)] : [])]
  }
  // As the pane lists People: you, then everyone online, active first, each
  // with their last words this week (or just their name if they said
  // nothing), then how many are offline and who.
  blocks.push('**People**')
  if (view.me) blocks.push(...person(view.me, 'You'))
  const seatBy = new Map(view.onlineSeats.map(seat => [seat.name, seat]))
  // A busy room lists the first few online, active first, and names the
  // rest, so /house on a phone stays a screen or two.
  for (const p of view.online.slice(0, PEOPLE_TEXT_MAX)) {
    const seat = seatBy.get(p.name)
    blocks.push(...(seat ? person(seat) : [`**${p.name}**${state(p.active) ? ` · ${state(p.active)}` : ''}`]))
  }
  const more = view.online.slice(PEOPLE_TEXT_MAX).map(p => p.name)
  if (more.length) blocks.push(`Also online (${more.length}) · ${someNames(more)}`)
  const offline = view.offline.map(s => s.name)
  const offlineCount = offline.length + view.offlineMore
  if (offlineCount) blocks.push(offline.length ? `Offline (${offlineCount}) · ${someNames(offline)}` : `Offline (${offlineCount})`)
  if (!view.me && !view.online.length && !offlineCount) blocks.push('Nobody else here yet.')
  blocks.push(view.needsYou.length ? '_Reply: /coffeehouse:inbox · Everyone: /house history_' : '_Everyone: /house history_')
  return blocks.join('\n\n')
}

// How many online teammates /house lists as text, each with their last words.
export const PEOPLE_TEXT_MAX = 8

// How many of the newest messages /house shows as text under what's new.
const FRESH_TEXT_MAX = 5

// How many messages /house history lists as text, and how each is clipped: a
// phone shows them one after another, so fewer than the pane, each short.
export const HISTORY_TEXT_MAX = 15
const TEXT_WIDTH = 60

// The room's History as markdown, newest first, for /house history typed over
// Remote Control: who said what to whom, how long ago, and the message quoted
// and cut to a few rows, with what is left out counted.
export function historyText(messages: Heard[], me: string | undefined): string {
  if (!messages.length) return `${CARD} History · nothing said yet.`
  const shown = messages.slice(0, HISTORY_TEXT_MAX)
  const blocks = [`${CARD} History · newest first${messages.length > shown.length ? ` · ${shown.length} of ${messages.length}` : ''}`]
  for (const m of shown) {
    const how = heardHow(m.from, m.kind, m.to, me)
    const answered = m.kind === 'ask' && m.answered ? ' ✓' : ''
    const cut = clip(m.body, TEXT_WIDTH, CLIP_ROWS)
    blocks.push(`**${how.who}** ${how.verb} ${how.to}${answered} · ${shortAgo(m.ago)} · #${m.seq}`, quote(cut.text))
    if (cut.hidden) blocks.push(`_${cut.hidden} more line${cut.hidden === 1 ? '' : 's'}: ask Claude for #${m.seq} whole_`)
  }
  return blocks.join('\n\n')
}

// A message as a markdown quote, every line of it, blank ones included, so
// its own paragraphs stay inside the quote.
function quote(text: string): string {
  return text.split('\n').map(l => (l.trim() ? `> ${l}` : '>')).join('\n')
}

// How many people's cells fit across the pane, each `cell` columns wide with
// a column between: one to four.
export function gridColumns(columns: number, cell: number): number {
  return Math.max(1, Math.min(4, Math.floor((columns + 1) / (cell + 1))))
}
