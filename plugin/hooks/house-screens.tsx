// How the new room pane (house.tsx) draws, after the "Coffeehouse first
// look" canvas, sections 7 to 10: the room as a timeline. It gets the
// surface's elements, what the pane read, and the actions its buttons run;
// it never gets $, which only house.tsx's own functions take.
//
// The same frame on every screen: the rooms you're in, with ▾ for all of
// them; then the screen; then the message box or a sheet at the foot. Kept
// quiet on purpose (Laws of UX): two rows of chrome, three choices on what
// needs you, orange only for what is for you, tone and space instead of
// frames, and the rest a press or a hover away. Screens (section 8's map):
//   Room            faces, + and For you, then the timeline, oldest at the top
//   Who's here      the faces open into people, each with their agents
//   Inside a message  ‹ #room, the message whole, who it went to, its replies
//   All rooms       ▾, every room; one not joined opens Looking in
//   Looking in      a room you're not in, with ‹ back and Join
//   Settings        faces, initials or characters, and your character
//   New room, Add people  sheets at the foot, over the room
// Every screen goes back with its ‹ and with Esc; nothing has a ✕.

import type { Elements, RenderElement, RenderNode, UiPressArgument } from 'claude-code'
import type { Acted, CharacterLook, FaceStyle, Heard, HouseReply, MadeInvite, Move, NeedsYou } from '../types'
import { LOOK_CHOICES, agentBlob, characterSvg, lookOf } from './face-art'
import { BADGE_SIZE, ON_BADGE, badgeColour, letters, preview, shortAgo } from './room-scene'
import { pressedKey as rekeyed, pressing } from './pressed'
import { inviteCode } from './room'
import type { HowToUse, InRoom, People, Route, Screen, Seat } from './house-scene'
import { HOME, HOW_TO_HELLO, HOW_TO_PROMISES, HOW_TO_USE, facesOf, initialsOf, reactionLine, repliedToOf, rootOf, routeOf, routeText, seatLabel, seatOf, threadOf, timelineOf, whoTo } from './house-scene'

export type El = Pick<Elements['terminal'], 'Box' | 'Text' | 'Button' | 'Markdown'> & {
  Input?: Elements['terminal']['Input']
  Svg?: Elements['desktop']['Svg']
}

export type Target = { reply?: HouseReply; to?: string }
// Which field the words were typed in: the box at the foot, or the one under a message.
export type SendBox = 'foot' | 'reply'

export type Actions = {
  go: (s: Screen) => void
  back: () => void
  // How to use opened from the ? in the top row.
  openGuide: () => void
  // A Try it in How to use: the start of a draft in the chat.
  tryIt: (use: string, text: string) => void
  replyTo: (m: HouseReply | null) => void
  react: (m: { seq: number; from: string; room?: string }, what: 'done' | 'seen') => void
  // Done on a Waiting on item: hides it on this computer; nothing is sent.
  stopWaiting: (x: Move) => void
  // ↗: work it in the chat; ✻ Draft: ask Claude there for a draft.
  chat: (m: HouseReply) => void
  draft: (m: HouseReply) => void
  // A draft Claude already made: sent as it is, or put in the box to change.
  // `after`: in a terminal, the control the ring goes to once it is sent
  // (the Send it was pressed on goes with the draft). `foot`: the draft goes
  // in the box at the foot, the reply box on an opened message.
  sendDraft: (m: HouseReply, text: string, after?: string) => void
  editDraft: (m: HouseReply, text: string, after?: string, foot?: boolean) => void
  // An offer of this coffeehouse: Accept or Decline it; Cancel your own.
  answerHandOver: (from: string, accept: boolean) => void
  cancelHandOver: (to: string) => void
  ask: (s: Seat | null) => void
  makeAgent: () => void
  stopAgent: (s: Seat) => void
  openRoom: (name: string, joined: boolean) => void
  createRoom: (name: string) => void
  makeInvite: () => void
  closeShare: () => void
  copyInvite: (press: UiPressArgument) => void
  more: () => void
  toggleOffline: () => void
  toggleForYou: () => void
  toggleRoom: () => void
  // The two tabs at the top, and the room you're in opened from Rooms.
  tab: (to: 'activity' | 'rooms' | 'room') => void
  toggleClosed: () => void
  fill: (text: string, about?: { room?: string; seq: number; what: string }) => void
  setFaces: (style: FaceStyle) => void
  // Your own character, or null for the one picked from your name.
  setLook: (chosen: CharacterLook | null) => void
  type: (text: string) => void
  typeReply: (text: string) => void
  typeRoom: (text: string) => void
  toggleLook: () => void
  togglePrivate: () => void
  typeAdd: (text: string) => void
  addPeople: (room: string, typed: string) => void
  // The room as a café, in the browser.
  openCafe: () => void
  openChat: (id: string) => void
  // Open an item of For you or Waiting on: in another room, the pane moves
  // to that room first.
  openMove: (x: Move) => void
  // Show another coffeehouse of the person's, by name (and one of its
  // rooms), or this folder's own again (null).
  house: (name: string | null, room?: string) => void
  send: (text: string, target: Target, box?: SendBox) => void
  sendTyped: (target: Target, box: SendBox) => void
  // A coffeehouse of one in a repo: list it for the repo (its invite goes
  // in the repo's .coffeehouse.json), take it off the repo's list, or keep
  // it invite-only and stop offering.
  shareWithRepo: () => void
  unlistFromRepo: () => void
  keepPrivate: () => void
  // Undo on the line ✓ Done leaves: takes the reaction back.
  undoDone: () => void
  // Show original on a reply: the message it answers, whole, or folded.
  toggleOriginal: (seq: number) => void
}

export type HouseData = {
  graphic: boolean
  // The desktop app, whose chats a claude:// link opens.
  linkable: boolean
  // In a terminal, whether the pane holds the keyboard ('in') or the prompt
  // does ('out'), for the hint at the foot; null elsewhere.
  keys?: 'in' | 'out' | null
  // The pane's body as the surface gave it: cells across, the rows it may
  // take, and where it sits (beside the transcript, or above the prompt).
  // Absent where nothing measured.
  columns?: number
  rows?: number
  placement?: string
  nav: Screen[]
  view: InRoom
  heard: Heard[]
  people: People
  me: string | null
  shown: number
  offlineOpen: boolean
  making: boolean
  invite: MadeInvite | null
  copied: boolean
  drawnDraft: string | null
  hasDraft: boolean
  longDraft: boolean
  to: string | null
  replyTo: HouseReply | null
  sending: boolean
  forYouOnly: boolean
  roomOpen: boolean
  closedOpen: boolean
  faces: FaceStyle
  look: CharacterLook | null
  drawnReply: string | null
  hasReply: boolean
  roomName: string
  lookOpen: boolean
  roomPrivate: boolean
  addName: string
  // The café can open here: the session runs on this machine.
  cafe: boolean
  // The coffeehouse was just handed over: the line that says so, kept while
  // the pane is open. Null when there's none.
  handedOver?: string | null
  // This folder's repo, for a coffeehouse that could be offered to it:
  // `shareable` while it's a coffeehouse of one not listed yet (and not kept
  // invite-only), `asked` while it is listed with only whom to ask.
  repo?: { label: string; asked: boolean; shareable: boolean } | null
  // The message last marked ✓ done here, for its Undo, until undone or left.
  undo?: { seq: number; from: string } | null
  // Replies whose original is opened whole.
  originals?: number[]
}

const DOT: Record<string, string> = { active: '#2EA043', online: '#2EA043', idle: '#D29922' }
// A terminal pane narrower than this many cells keeps a row's words to who
// wrote to whom, and puts its actions under it: beside a docked transcript
// at 110 columns it has about 48.
export const NARROW_COLUMNS = 56
// One with fewer body rows than this is short: an 80x30 window leaves an
// inline pane seven. The header takes one line there, not three.
export const SHORT_ROWS = 14
// Greys that read on a light pane and a dark one alike.
const CARD = 'rgba(128,128,128,0.10)'
const CHIP = 'rgba(128,128,128,0.20)'
const RULE = 'rgba(128,128,128,0.30)'
// The timeline's line and the tree's: a quarter of a character wide (about
// two pixels), down the middle of a column as wide as a face. A Box border
// can't draw it: on desktop a border is a whole frame, padded.
const RAIL = RULE
const RAIL_W = 0.25
// Who's here as a tree: each row's left padding and the face column, wide
// enough that a 28px face never shrinks (about 6px a ch), and where the
// line runs. The pane leaves 8px (0.4 of a line) between rows; a piece
// beside each row that goes on fills it.
const TREE_IN = 1.25
const TREE_COL = 5
const TREE_X = TREE_IN + TREE_COL / 2 - RAIL_W / 2
const ROW_GAP = 0.4
// The timeline: a row's left padding, its face column (wide enough that a
// 32px face never shrinks, at about 6px a ch), and where the line runs from
// the row's edge. The line stops a hair short of each face, as a ring would.
const ROW_IN = 1
const TL_COL = 6
// An edge with no colour: the only way to round a Box's corners is a round
// border, so a tinted or hovered Box gets one nobody sees.
const CLEAR = 'rgba(0,0,0,0)'

// look: the character a teammate picked, as the relay last showed it.
type Faceable = { name: string; colour?: string; initials?: string; isAgent?: boolean; role?: string; owner?: string; look?: CharacterLook | null }

// Never a "?": with no initials sent, they come from the name.
function mark(f: Faceable): string {
  return f.isAgent ? letters((f.role ?? f.name).replace(/[^A-Za-z]/g, '').slice(0, 1).toUpperCase()) : letters(f.initials ?? initialsOf(f.name))
}

// A face: initials on a circle for a person; for an agent, a coloured body
// with the Nano face's eyes (face-art.ts); a dot in the corner when they're
// here or idle.
export function faceSvg(f: Faceable, state?: string): string {
  const s = BADGE_SIZE
  const c = badgeColour(f.colour)
  const dot = state && DOT[state] ? `<circle cx="${s - 3}" cy="${s - 3}" r="3" fill="${DOT[state]}" stroke="rgba(0,0,0,0.45)" stroke-width="1"/>` : ''
  if (f.isAgent) return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${s} ${s}" width="${s}" height="${s}">${agentBlob(f.name)}${dot}</svg>`
  const m = mark(f)
  const shape = `<circle cx="${s / 2}" cy="${s / 2}" r="${s / 2}" fill="${c}"/>`
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${s} ${s}" width="${s}" height="${s}">${shape}` +
    `<text x="${s / 2}" y="${s / 2}" dy=".35em" text-anchor="middle" font-size="${m.length > 1 ? 7 : 8}" font-weight="600" font-family="system-ui,sans-serif" fill="${ON_BADGE}">${m}</text>${dot}</svg>`
  )
}

// The two icons at the top right, drawn so they're crisp at a readable
// size: a chevron for All rooms and a cog for Settings, in a grey that
// reads on a light pane and a dark one; the lit one goes lighter.
const ICON = 16
const chevronSvg = (lit: boolean, up: boolean, accent = false) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16"><path d="${up ? 'M4 10l4-4 4 4' : 'M4 6l4 4 4-4'}" fill="none" stroke="${lit && accent ? '#d97757' : '#8a877f'}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`
// A message's tools, drawn as the current pane draws them (room.tsx): a
// 16px stroke on a 16 by 16 frame, the Claude one in the accent colour.
const TOOL_PATHS = {
  reply: '<path d="M6.5 4 3 7.5 6.5 11"/><path d="M3.5 7.5h6a3.5 3.5 0 0 1 3.5 3.5v1"/>',
  claude: '<path d="M8 2.5v11M2.5 8h11M4.1 4.1l7.8 7.8M11.9 4.1l-7.8 7.8"/>',
  seen: '<path d="M1.75 8S4 3.75 8 3.75 14.25 8 14.25 8 12 12.25 8 12.25 1.75 8 1.75 8Z"/><circle cx="8" cy="8" r="2"/>',
  done: '<circle cx="8" cy="8" r="5.75"/><path d="M5.6 8.1 7.3 9.8 10.5 6.4"/>',
  nudge: '<path d="M4 11.5V7.5a4 4 0 0 1 8 0v4l1 1.25H3Z"/><path d="M6.75 14a1.4 1.4 0 0 0 2.5 0"/>',
  github: '<path d="M6 13.5c-3 1-3-1.5-4.25-1.75M10 15v-2.4a2 2 0 0 0-.6-1.6c2-.25 4.1-1 4.1-4.5a3.5 3.5 0 0 0-1-2.4 3.2 3.2 0 0 0-.05-2.4s-.8-.25-2.6 1a9 9 0 0 0-4.7 0C3.35 2.45 2.55 2.7 2.55 2.7a3.2 3.2 0 0 0-.05 2.4 3.5 3.5 0 0 0-1 2.4c0 3.5 2.1 4.25 4.1 4.5a2 2 0 0 0-.6 1.6V15"/>',
} as const
const toolSvg = (path: keyof typeof TOOL_PATHS) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16"><g fill="none" stroke="${path === 'claude' ? '#d97757' : '#8a877f'}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${TOOL_PATHS[path]}</g></svg>`

// Send: a round button, orange once there's something to send.
const SEND = 28
const sendSvg = (ready: boolean) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SEND} ${SEND}" width="${SEND}" height="${SEND}"><circle cx="14" cy="14" r="14" fill="${ready ? '#d97757' : 'rgba(128,128,128,0.30)'}"/><path d="M14 19.5V8.5M9 13.5l5-5 5 5" fill="none" stroke="${ready ? '#ffffff' : '#8a877f'}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`
// A checkbox: a rounded square, filled in the accent colour with a tick
// when it's on.
const checkSvg = (on: boolean) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16">${on ? '<rect x="1.5" y="1.5" width="13" height="13" rx="3.5" fill="#d97757"/><path d="M4.8 8.2 7 10.4 11.2 5.8" fill="none" stroke="#ffffff" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>' : '<rect x="2" y="2" width="12" height="12" rx="3" fill="none" stroke="#8a877f" stroke-width="1.5"/>'}</svg>`

// A radio: a ring, filled in the accent colour when it's the one picked.
const radioSvg = (on: boolean) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16"><circle cx="8" cy="8" r="6.5" fill="none" stroke="${on ? '#d97757' : '#8a877f'}" stroke-width="1.5"/>${on ? '<circle cx="8" cy="8" r="3.5" fill="#d97757"/>' : ''}</svg>`
const COG = (() => {
  // Eight teeth round a ring, as one path, with the middle cut out.
  const pts: string[] = []
  for (let i = 0; i < 16; i++) {
    const a0 = (i * Math.PI) / 8 - Math.PI / 16
    const a1 = a0 + Math.PI / 8
    const r = i % 2 ? 5.2 : 7
    pts.push(`${(8 + r * Math.cos(a0)).toFixed(2)},${(8 + r * Math.sin(a0)).toFixed(2)}`, `${(8 + r * Math.cos(a1)).toFixed(2)},${(8 + r * Math.sin(a1)).toFixed(2)}`)
  }
  return `M${pts.join('L')}Z M8,5.6a2.4,2.4 0 1,0 0.001,0Z`
})()
// The coffeehouse mark, as assets/coffeehouse-icon.svg draws it: a cup
// with steam, in dots on a dark tile. o is steam, # is the cup, . is an
// unlit dot.
const LOGO_DOTS = [
  '................',
  '.....o...o......',
  '......o...o.....',
  '.....o...o......',
  '......o...o.....',
  '................',
  '..##########....',
  '..##########....',
  '..##########.##.',
  '..##########..#.',
  '..##########..#.',
  '..##########.##.',
  '...########.....',
  '....######......',
  '.#############..',
  '................',
]
const LOGO = 22
// The steam moves: its dots swap sides every 0.8 s, as pixel steam rises,
// fainter as it goes up. Drawn as an image, the SVG's own CSS runs it; it
// stays still for anyone who asks for less motion.
const LOGO_SVG = (() => {
  const dot = (x: number, y: number, lit: boolean, colour: string, extra = '') =>
    `<circle cx="${(2.7 + x).toFixed(1)}" cy="${(2.7 + y).toFixed(1)}" r="${lit ? 0.42 : 0.3}" fill="${colour}"${extra}/>`
  const fade = [1, 0.45, 0.7, 0.9, 1]
  const still = LOGO_DOTS.flatMap((row, y) => [...row].map((c, x) => (c === '#' ? dot(x, y, true, '#efede8') : dot(x, y, false, '#1f1f23'))))
  // The other frame: each steam dot one step to the other side.
  const steam = (shift: number) =>
    LOGO_DOTS.flatMap((row, y) => [...row].flatMap((c, x) => (c === 'o' ? [dot(x + shift * (y % 2 ? 1 : -1), y, true, '#d9a872', ` fill-opacity="${fade[y]}"`)] : [])))
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20.4 20.4" width="${LOGO}" height="${LOGO}">` +
    '<style>.a,.b{animation:cs 1.6s steps(1) infinite}.b{animation-delay:-.8s}@keyframes cs{50%{opacity:0}}' +
    '@media (prefers-reduced-motion:reduce){.a,.b{animation:none}.b{opacity:0}}</style>' +
    `<rect x=".1" y=".1" width="20.2" height="20.2" rx="4.08" fill="#0b0b0c" stroke="#ffffff14" stroke-width=".2"/>${still.join('')}` +
    `<g class="a">${steam(0).join('')}</g><g class="b">${steam(1).join('')}</g></svg>`
  )
})()
// The page it opens is open: the cog in the accent colour, no fill behind.
const cogSvg = (open: boolean) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16"><path d="${COG}" fill="${open ? '#d97757' : '#8a877f'}" fill-rule="evenodd"/></svg>`
// How to use: a question mark in a ring, in the cog's colours.
const helpSvg = (open: boolean) => {
  const c = open ? '#d97757' : '#8a877f'
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16"><circle cx="8" cy="8" r="6.6" fill="none" stroke="${c}" stroke-width="1.4"/><path d="M6.1 6.3a1.95 1.95 0 1 1 2.7 1.8c-.5.2-.8.6-.8 1.1v.5" fill="none" stroke="${c}" stroke-width="1.4" stroke-linecap="round"/><circle cx="8" cy="11.5" r=".85" fill="${c}"/></svg>`
}

// Where the tree's line turns from the owner's line to an agent: the
// stroke in the middle, as the line is, rounded on the last one.
const JOINT = 24
const jointSvg = (last: boolean) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${JOINT} 12" width="${JOINT}" height="12"><path d="${last ? 'M12 0V2.5Q12 6 15.5 6H24' : 'M12 0V12M12 6H24'}" fill="none" stroke="${RULE}" stroke-width="2"/></svg>`

// An empty seat: a dashed circle with a plus, where a teammate would sit.
const seatSvg = (n: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" width="${n}" height="${n}"><circle cx="${n / 2}" cy="${n / 2}" r="${n / 2 - 0.75}" fill="none" stroke="#6b6962" stroke-width="1.5" stroke-dasharray="3 2.5"/>` +
  `<path d="M${n / 2} ${n / 2 - n / 7}v${(2 * n) / 7}M${n / 2 - n / 7} ${n / 2}h${(2 * n) / 7}" stroke="#8a877f" stroke-width="1.5" stroke-linecap="round"/></svg>`

// New agent's face: an empty dashed square with a plus.
const NEW_SVG =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${BADGE_SIZE} ${BADGE_SIZE}" width="${BADGE_SIZE}" height="${BADGE_SIZE}">` +
  `<rect x="0.75" y="0.75" width="${BADGE_SIZE - 1.5}" height="${BADGE_SIZE - 1.5}" rx="5" fill="none" stroke="#8a877f" stroke-dasharray="2.5 2"/>` +
  `<path d="M9 5.5v7M5.5 9h7" stroke="#8a877f" stroke-width="1.4" stroke-linecap="round"/></svg>`

// A message as the timeline needs it, from the room's messages or, for one
// past them, from For you.
type Msg = Heard & { needs?: NeedsYou }

export function drawHouse(el: El, d: HouseData, act: Actions): RenderElement {
  const { Box, Text, Button, Markdown, Input, Svg } = el
  const { graphic, view, heard, people, me } = d
  const Pic = graphic && Svg ? Svg : null
  // The terminal's own sizes (NARROW_COLUMNS, SHORT_ROWS); desktop lays out
  // by its own measure.
  const narrow = !graphic && d.columns !== undefined && d.columns < NARROW_COLUMNS
  const short = !graphic && d.rows !== undefined && d.rows < SHORT_ROWS
  const screen = d.nav[d.nav.length - 1] ?? HOME
  const under = d.nav[d.nav.length - 2] ?? HOME
  const room = view.room ?? 'main'
  const needs = new Map(view.needsYou.map(n => [n.seq, n]))
  const fresh = new Set(view.freshSeqs)
  const keyOf = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, '_')
  const keep = (xs: (RenderNode | null | false)[]) => xs.filter((c): c is RenderNode => Boolean(c))
  // A pressed control is drawn under a new key on desktop (pressed.ts says
  // why). The terminal keeps its key: there the focus ring is the person's
  // only pointer, and a control drawn under a new key loses it, sending the
  // keyboard back to the prompt after every press.
  const pressedKey = (key: string) => (graphic ? rekeyed(key) : key)

  // Whose move: the person's moves and waits by the message each opens.
  const moves = view.moves
  const moveAt = (seq: number): Move | null => (moves ? ([...moves.yours, ...moves.waiting].find(x => x.seq === seq) ?? null) : null)
  const find = (seq: number): Msg | null => {
    const h = heard.find(x => x.seq === seq)
    const n = needs.get(seq)
    if (h) return n ? { ...h, needs: n } : h
    if (!n) {
      const mv = moveAt(seq)
      return mv ? { seq: mv.seq, from: mv.from ?? mv.who, kind: 'ask', to: me ? [me] : [], ago: mv.ago, minutes: 0, body: mv.body ?? mv.line, reactions: [] } : null
    }
    return { seq: n.seq, from: n.from, kind: n.kind, to: n.to, ago: n.ago, minutes: 0, body: n.body, reactions: n.reactions, agent: n.agent, colour: n.colour, initials: n.initials, needs: n }
  }
  const forMe = (m: Msg) => Boolean(m.needs && m.needs.mine !== 'done')

  // ------------------------------------------------------------ pieces

  // A message's first line, the same everywhere: "From → To in #room", then
  // the time smaller, as runs of one line so all sit on the name's baseline.
  // You, when it's for you, in Claude's colour.
  // A reply in a thread keeps only who wrote it and when, as in Slack: the
  // thread already says where it is.
  // Away from its thread, a reply says it is one, in place of who it went
  // to: "Prats replied to a thread in #room". A reply is to the thread,
  // never to a person.
  // In a narrow terminal the line keeps who to whom: where and when go
  // first, before the names are cut.
  const head = (key: string, r: Route, ago: string, size?: 'footnote', reply = false, repliedTo: string | null = null) => (
    <Text key={key} wrap="truncate-end" {...(size ? { size } : {})}>
      <Text weight="semibold">{r.from}</Text>
      {reply ? null : <Text dimColor>{repliedTo ? ' replied to a thread' : ' → '}</Text>}
      {reply || repliedTo ? null : <Text weight="semibold" {...(r.toMe ? { color: 'claude' } : {})}>{r.to}</Text>}
      {reply || narrow ? null : <Text dimColor>{` in #${r.room}`}</Text>}
      {ago && !narrow ? <Text size="caption" dimColor>{`\u2002${ago}`}</Text> : null}
    </Text>
  )
  // The hover toolbar, the same on every row: floating on the row's top
  // edge, solid, an icon and its name per action, the word brighter under
  // the pointer. Its ground is the page's own (inverseText is the theme's
  // ground: white in light, black in dark) inside a thin grey line, so it
  // reads in both.
  const barItem = (key: string, label: string, name: string, icon: keyof typeof TOOL_PATHS, onPress: () => void) => (
    <Button key={pressedKey(key)} label={label} plain onPress={pressing(key, onPress)}>
      <Box key={`${key}-ground`} flexDirection="row" alignItems="center" gap="xs" paddingX={1}>
        {Pic ? <Pic source={toolSvg(icon)} alt="" width={13} height={13} /> : null}
        <Text dimColor size="footnote" hover={{ color: 'text' }}>{name}</Text>
      </Box>
    </Button>
  )
  const floatBar = (_key: string, items: readonly (RenderElement | null)[], lead?: RenderNode | null) => (
    <Box position="absolute" top={-0.5} right={1} display="none" hover={{ display: 'flex' }} flexDirection="row" alignItems="center" backgroundColor="inverseText" borderStyle="single" borderColor={RULE} paddingX="xs" height={1.6}>
      {lead ?? null}
      {items.filter((x): x is RenderElement => x !== null)}
    </Box>
  )
  // An action on a message or an item: on desktop an icon and its name on
  // the hover bar; in the terminal, which has no hover, its name as a word
  // in a row beside or under what it acts on, a Tab away. The same actions
  // under the same keys on both: whether one exists is decided here once,
  // and the surface decides only how it looks (AGENTS.md, principle 7).
  type Tool = { key: string; label: string; name: string; icon: keyof typeof TOOL_PATHS; run: () => void }
  const tool = (key: string, label: string, name: string, icon: keyof typeof TOOL_PATHS, run: () => void): Tool => ({ key, label, name, icon, run })
  const toolBar = (key: string, items: readonly (Tool | null)[], lead?: RenderNode | null) =>
    floatBar(key, items.map(t => (t ? barItem(t.key, t.label, t.name, t.icon, t.run) : null)), lead)
  // The terminal's row of them: dim words that light under the focus, two
  // cells apart, kept whole while what they sit beside is cut short.
  const toolWords = (key: string, items: readonly (Tool | null)[]) => {
    const xs = items.filter((t): t is Tool => t !== null)
    if (!xs.length) return null
    return (
      <Box key={key} flexDirection="row" columnGap={2} flexShrink={0}>
        {xs.map(t => <Button key={pressedKey(t.key)} label={t.name} plain dimColor onPress={pressing(t.key, t.run)} />)}
      </Box>
    )
  }
  const small = (key: string, text: string, color?: string) => (
    <Text key={key} dimColor={!color} {...(color ? { color } : {})} size="footnote" wrap="truncate-end">
      {text}
    </Text>
  )

  // In the face style the person picked; the terminal draws initials.
  // Your own face wears the character you picked; anyone else's, theirs.
  const face = (key: string, f: Faceable, px: number, state?: string, style: FaceStyle = d.faces, chosen?: CharacterLook | null) => {
    // Yours as you pick it here; a teammate's as they picked it.
    const own = f.isAgent ? undefined : f.name === me ? (chosen ?? d.look) : (f.look ?? undefined)
    if (Pic)
      return (
        <Box key={key} flexShrink={0} alignItems="flex-start">
          <Pic source={style === 'characters' ? characterSvg(f, state, own) : faceSvg(f, state)} alt={f.name} width={px} height={px} />
        </Box>
      )
    // The initials keep their cells, as the picture does: in a row the
    // layout would take cells from them, and " BO " would wrap to B over O
    // with the name drawn across it. Cut, never wrapped.
    const m = mark(f)
    return (
      <Box key={key} flexShrink={0}>
        <Text backgroundColor={badgeColour(f.colour)} color={ON_BADGE} weight="semibold" wrap="truncate-end">
          {f.isAgent ? `[${m}]` : ` ${m} `}
        </Text>
      </Box>
    )
  }

  // A chip: filled when it's on, plain text when it's not. No frames: tone
  // and space group things, so the eye isn't sent round a dozen borders.
  // Rounded corners for anything tinted or lit on hover, on surfaces that
  // draw them; the terminal would draw the border as a frame, so none there.
  const round = graphic ? { borderStyle: 'round', borderColor: CLEAR } : {}
  // One left edge for everything: text and faces start where a row's own
  // padding puts them, so a Box with no tint of its own takes the same.
  const edge = graphic ? { paddingX: 'sm' as const } : {}

  // A Button inside its own keyed Box, so each lights alone under the pointer.
  // On desktop its highlight reaches a little past what it holds, which
  // stays where it was: padding inside, the same taken back outside. A
  // press that can be selected (`on` given) is a rounded pill, filled while
  // selected; its clear frame is there either way, so selecting moves
  // nothing.
  // In a terminal a Button holding a Box is a card, which the focus marks
  // only with a bar at its left, hard to see on one line; one holding words
  // is drawn inverted under the focus. So a press whose child is one line of
  // words in a Box (a tab, ?, ⚙) holds those words alone, a space apart.
  const wordsOf = (n: RenderNode): RenderNode[] | null => {
    if (!n || typeof n !== 'object' || !('type' in n) || n.type !== 'Box') return null
    const kids = (n.children ?? []).filter(c => c !== null && c !== undefined && (c as unknown) !== false)
    const line = n.props?.flexDirection === 'row' || kids.length === 1
    if (!line || !kids.length || !kids.every(c => typeof c === 'string' || (typeof c === 'object' && 'type' in c && c.type === 'Text'))) return null
    return kids.flatMap((c, i) => (i ? [' ', c] : [c]))
  }
  const bleed = (x: number, y: number) => (graphic ? { out: { marginX: -x, marginY: -y }, in: { paddingX: x, paddingY: y } } : { out: {}, in: {} })
  const PRESS = bleed(0.8, 0.5)
  const ROOMY = bleed(1.3, 0.8)
  const press = (key: string, label: string, onPress: () => void, child: RenderNode, on?: boolean) => (
    <Box key={`${key}-at`} flexDirection="row" {...PRESS.out}>
      <Button key={pressedKey(key)} label={label} plain onPress={pressing(key, onPress)} hover={{ color: 'text' }}>
        {graphic ? (
          <Box {...PRESS.in} {...(on === undefined ? {} : round)} {...(on ? { backgroundColor: CHIP } : {})}>
            {child}
          </Box>
        ) : (
          (wordsOf(child) ?? child)
        )}
      </Button>
    </Box>
  )

  // A count beside a name: grey, so orange is kept for what is for you.
  const count = (key: string, n: number) => <Text key={key} size="footnote" dimColor weight="semibold">{String(n)}</Text>

  // ‹ and where it goes back to: the room's name, or the screen under it.
  const backTo = (s: Screen) => (s.kind === 'room' ? `#${room}` : s.kind === 'people' ? "Who's here" : s.kind === 'person' ? s.name : s.kind === 'rooms' ? 'All rooms' : s.kind === 'houses' ? 'Your coffeehouses' : 'Back')
  const backRow = () => press('back', `Back to ${backTo(under)}`, act.back, <Text dimColor size="footnote">‹ Back</Text>)

  // ------------------------------------------------------------ the frame

  // The coffeehouse mark and its name, which switches coffeehouse when you're
  // in others from other folders; on the right, Visit your coffeehouse (the
  // café, in the browser) and Invite, always in reach.
  // Pressed again, a sheet's own button closes it, as Esc does.
  const invite = () => (screen.kind === 'invite' ? act.back() : act.go({ kind: 'invite' }))
  // The person's other coffeehouses, and what is for them there in all.
  // While another one is on screen (`looking`), this folder's own is among
  // them (`home`), and what acts on this folder's coffeehouse alone is
  // hidden: + Invite, + New room, New agent, Add people and the café.
  const houses = view.houses ?? []
  const forYouAway = houses.reduce((n, o) => n + o.forMe, 0)
  const switching = screen.kind === 'houses'
  const looking = view.lookingAt ?? null
  const homeName = houses.find(o => o.home)?.name ?? "this folder's coffeehouse"
  // `tabs`: Activity and Rooms on this line too, in a short terminal pane.
  const houseRow = (tabs: RenderNode | null = null) => {
    const brand = (
      <Box flexDirection="row" alignItems="center" gap="sm" minWidth={0}>
        {Pic ? <Box key="logo" flexShrink={0}><Pic source={LOGO_SVG} alt="Coffeehouse" width={LOGO} height={LOGO} /></Box> : null}
        <Box flexShrink={1} minWidth={0}>
          <Text size="footnote" dimColor wrap="truncate-end">{view.title ?? ''}</Text>
        </Box>
      </Box>
    )
    // With other coffeehouses, the name is where you change coffeehouse:
    // ▾ beside it, and an orange dot when anything is for you in the others.
    // A dot and not a number: a number beside this coffeehouse's name reads
    // as this one's, while it counts the others'. The menu gives each its
    // count. The café is Visit your coffeehouse, beside Invite.
    const open = screen.kind === 'houses'
    const switcher = (
      <Box flexDirection="row" alignItems="center" gap="xs" minWidth={0}>
        {brand}
        {Pic ? <Pic key="houses-icon" source={chevronSvg(open, open, true)} alt="" width={ICON} height={ICON} /> : <Text {...(open ? { color: 'claude' } : { dimColor: true })}>{open ? '▴' : '▾'}</Text>}
        {forYouAway && !open ? <Text key="houses-dot" size="footnote" color="claude">●</Text> : null}
      </Box>
    )
    return (
    <Box key="house" flexDirection="row" alignItems="center" justifyContent="space-between" gap={1} {...edge}>
      <Box flexShrink={1} minWidth={0}>
        {houses.length
          ? press('to-houses', open ? 'Close your coffeehouses' : `Your coffeehouses${forYouAway ? `, ${forYouAway} for you in the others` : ''}`, () => (open ? act.back() : act.go({ kind: 'houses' })), switcher)
          : brand}
      </Box>
      {/* The name gives way first: the tabs keep their words. */}
      {tabs ? <Box key="house-tabs" flexDirection="row" flexShrink={0} flexGrow={1} paddingLeft={1}>{tabs}</Box> : null}
      {/* The café and Invite act on this folder's coffeehouse alone. */}
      <Box flexDirection="row" alignItems="center" gap="sm" flexShrink={0}>
        {/* In a terminal, as short dim words, so the name keeps the row. */}
        {d.cafe && !looking ? (
          graphic ? (
            <Button key="visit-top" label="Visit your coffeehouse in your browser" variant="secondary" onPress={act.openCafe}>
              <Text size="footnote">Visit your coffeehouse</Text>
            </Button>
          ) : (
            <Button key="visit-top" label="Visit ↗" plain dimColor onPress={act.openCafe} />
          )
        ) : null}
        {looking ? null : graphic ? (
          <Button key="invite-top" label={`Invite a teammate to #${room}`} variant="secondary" onPress={invite}>
            <Text size="footnote">+ Invite</Text>
          </Button>
        ) : (
          <Button key="invite-top" label="+ Invite" plain dimColor onPress={invite} />
        )}
        {looking && view.shared ? <Button key="close-share" label={`Close the shared session ${looking}: its page stops showing it and nobody can ask there again`} variant="secondary" onPress={act.closeShare}><Text size="footnote">Close shared session</Text></Button> : null}
        {moves && !looking ? howToPress() : null}
        {moves ? settingsPress() : null}
      </Box>
    </Box>
    )
  }
  // Nobody else here: you, two empty seats and Invite, in the middle. With
  // the invite already made (it is, as the pane opens in a coffeehouse
  // anyone invited can join), its code and Copy invite instead, so it is
  // there to send, not a press away. Under it, in a repo that lists no
  // coffeehouse yet, the offer to share it with the repo.
  const alone = people.others.length === 0 && people.offline.length === 0
  // In a short terminal pane the code is the first thing: no seats above it.
  const aloneBlock = () => (
    <Box key="alone" flexDirection="column" alignItems="center" gap={short ? 'sm' : 'md'} {...(short ? {} : { paddingY: 'lg' as const })}>
      {short ? null : (
        <Box flexDirection="row" alignItems="center" gap="sm">
          {people.me ? face('alone-me', people.me, 44, people.me.state) : null}
          {Pic ? <Box key="alone-seat-1" flexShrink={0}><Pic source={seatSvg(44)} alt="" width={44} height={44} /></Box> : null}
          {Pic ? <Box key="alone-seat-2" flexShrink={0}><Pic source={seatSvg(44)} alt="" width={44} height={44} /></Box> : null}
        </Box>
      )}
      {looking ? null : d.invite ? (
        <Box key="alone-code" flexDirection="column" alignItems="center" gap="xs">
          {small('alone-code-h', 'Just you so far. Send a teammate this:')}
          <Text key="alone-code-t" color="suggestion" weight="bold" wrap="wrap">{inviteCode(d.invite.join) ?? d.invite.join}</Text>
          <Box flexDirection="row" alignItems="center" gap={1}>
            <Button key="alone-copy" label={d.copied ? '✓ Copied' : 'Copy invite'} variant="primary" onPress={act.copyInvite} />
            {small('alone-copy-how', d.copied ? 'Copied. Paste it to a teammate.' : d.invite.oneTime ? 'Works once, for one person' : 'Send it to a teammate by DM.')}
          </Box>
        </Box>
      ) : (
        <Button key="alone-invite" label="Invite" variant="primary" onPress={invite} />
      )}
      {looking ? null : shareCard()}
    </Box>
  )
  // A coffeehouse of one in a repo that lists none yet: offered to everyone
  // who works there, once, until shared or kept invite-only.
  const shareCard = () => {
    const r = d.repo
    if (!r?.shareable) return null
    return (
      <Box key="share" flexDirection="column" gap="sm" {...(graphic ? { backgroundColor: CARD, paddingX: 'sm' as const, paddingY: 'sm' as const, ...round } : {})}>
        <Text weight="semibold" wrap="wrap">Only people you send the code to can join.</Text>
        <Text dimColor size="footnote" wrap="wrap">
          {r.asked
            ? `Teammates who start Coffeehouse in ${r.label} are told to ask you for it. Share with the repo to let them join from their clones without asking: .coffeehouse.json with the code is added for you to commit.`
            : `Share with the repo to let everyone who works in ${r.label} find it: it's listed for the repo's clones, and .coffeehouse.json with the code is added for you to commit.`}
        </Text>
        <Box flexDirection="row" gap={1} alignItems="center" flexWrap="wrap">
          <Button key="share-repo" label="Share with the repo" variant="secondary" onPress={act.shareWithRepo} />
          {r.asked ? <Button key="unlist-repo" label="Take it off the list" plain dimColor onPress={act.unlistFromRepo} /> : null}
          <Button key="keep-private" label="Not now" plain dimColor onPress={act.keepPrivate} />
        </Box>
      </Box>
    )
  }
  // Listed for its repo with whom to ask, and no share card on screen: one
  // line saying so, and the way to take it off, in Add people.
  const unlistLine = () =>
    d.repo?.asked && !d.repo.shareable ? (
      <Box key="unlist" flexDirection="row" gap={1} alignItems="center" flexWrap="wrap" minWidth={0}>
        <Text dimColor size="footnote" wrap="wrap">{`Teammates who start Coffeehouse in ${d.repo.label} are told to ask you.`}</Text>
        <Button key="unlist-repo" label="Take it off the list" plain dimColor onPress={act.unlistFromRepo} />
      </Box>
    ) : null
  // In Who's here: an empty seat to fill, first, where the faces line up.
  const inviteRow = () =>
    press('invite-row', `Invite a teammate to #${room}`, invite, (
      <Box flexDirection="row" alignItems="center" gap={1} {...(graphic ? { paddingLeft: TREE_IN, paddingRight: 'sm' as const, paddingY: 'xs' as const } : { paddingLeft: 'sm' as const })}>
        {Pic ? (
          <Box width={TREE_COL} flexShrink={0} alignItems="center">
            <Pic source={seatSvg(28)} alt="" width={28} height={28} />
          </Box>
        ) : (
          <Text dimColor>[+]</Text>
        )}
        <Text weight="semibold">Invite a teammate</Text>
      </Box>
    ))

  // `tools`: ▾ All rooms and Settings at the row's end, where the room is
  // home; inside a room under the coffeehouse they live elsewhere.
  const tabs = (tools = true) => {
    // A fixed order, main first and the rest by name: picking a room lights
    // its pill where it is, and never moves it to the front.
    const joined = view.list.filter(r => r.joined || r.here).sort((a, b) => Number(b.name === 'main') - Number(a.name === 'main') || a.name.localeCompare(b.name))
    const open = screen.kind === 'rooms'
    const elsewhere = view.list.filter(r => !r.here).reduce((n, r) => n + r.needsYou + r.unread, 0)
    return (
      <Box key="tabs" flexDirection="row" alignItems="center" gap="sm" {...edge}>
        {/* A label, not a press: it says the pills beside it are rooms. */}
        <Box key="tabs-label" flexShrink={0}>
          <Text size="footnote" dimColor>Rooms</Text>
        </Box>
        {/* Room enough between pills that one's hover never meets the next. */}
        <Box key="tabs-list" flexDirection="row" alignItems="center" gap={graphic ? 2 : 1} flexGrow={1} flexShrink={1} minWidth={0} overflow="hidden" {...PRESS.in} {...PRESS.out}>
          {joined.map(r => {
            const n = r.needsYou + r.unread
            const k = `tab-${keyOf(r.name)}`
            return press(
              k,
              r.here ? `#${r.name}, the room you're in` : `Open #${r.name}`,
              () => (r.here ? act.go(HOME) : act.openRoom(r.name, true)),
              <Box flexDirection="row" alignItems="center" gap="xs">
                <Text size="footnote" weight={r.here && !open ? 'semibold' : 'regular'} dimColor={!r.here || open}>{`#${r.name}`}</Text>
                {!r.here && n ? count(`${k}-n`, n) : null}
              </Box>,
              r.here && !open,
            )
          })}
        </Box>
        {tools ? press('to-rooms', open ? 'Close all rooms' : `All rooms${elsewhere ? `, ${elsewhere} new elsewhere` : ''}`, () => (open ? act.back() : act.go({ kind: 'rooms' })), (
          <Box flexDirection="row" alignItems="center" gap="xs">
            {Pic ? <Pic key="to-rooms-icon" source={chevronSvg(open, open, true)} alt="" width={ICON} height={ICON} /> : <Text {...(open ? { color: 'claude' } : { dimColor: true })}>{open ? '▴' : '▾'}</Text>}
          </Box>
        )) : null}
        {tools && !looking ? howToPress() : null}
        {tools ? settingsPress() : null}
      </Box>
    )
  }
  // The guide is this folder's coffeehouse's: while another is on screen, its
  // ? is not offered, so no Try it drafts for the wrong one.
  const howToPress = () =>
    press('howto', 'How to use Coffeehouse', () => (screen.kind === 'howto' ? act.back() : act.openGuide()), (
      <Box>
        {Pic ? <Pic key="howto-icon" source={helpSvg(screen.kind === 'howto')} alt="" width={ICON} height={ICON} /> : <Text {...(screen.kind === 'howto' ? { color: 'claude' } : { dimColor: true })}>?</Text>}
      </Box>
    ))
  // Activity and Rooms, the two tabs under the coffeehouse's name: what
  // needs you, and every room with a glimpse of it. ⚙ at the right.
  // `inline`: drawn in the name's row (a short terminal pane).
  const topTabs = (inline = false) => {
    const onRooms = screen.kind === 'rooms' || (screen.kind === 'room' && d.roomOpen)
    const onActivity = screen.kind === 'room' && !d.roomOpen
    const forYou = moves?.yours.length ?? 0
    const roomNews = view.list.reduce((n, r) => n + r.needsYou + r.unread, 0)
    const tab = (k: string, name: string, n: number, on: boolean, go: () => void) =>
      press(k, `${name}${n ? `, ${n}` : ''}`, go, (
        <Box flexDirection="row" alignItems="center" gap="xs">
          <Text weight={on ? 'semibold' : 'regular'} dimColor={!on}>{name}</Text>
          {n ? count(`${k}-n`, n) : null}
        </Box>
      ), on)
    return (
      <Box key="tabs" flexDirection="row" alignItems="center" gap="sm" {...(inline ? {} : edge)}>
        {/* Room enough between tabs that one's highlight never meets the next. */}
        <Box key="tabs-list" flexDirection="row" alignItems="center" gap={2} {...(inline ? { flexShrink: 0 } : { flexGrow: 1, flexShrink: 1, minWidth: 0 })} {...PRESS.in} {...PRESS.out}>
          {tab('tab-activity', 'Activity', forYou, onActivity, () => act.tab('activity'))}
          {tab('tab-rooms', 'Rooms', roomNews, onRooms, () => act.tab('rooms'))}
        </Box>
      </Box>
    )
  }
  const settingsPress = () =>
    press('settings', 'Settings', () => (screen.kind === 'settings' ? act.back() : act.go({ kind: 'settings' })), (
      <Box>
        {Pic ? <Pic key="settings-icon" source={cogSvg(screen.kind === 'settings')} alt="" width={ICON} height={ICON} /> : <Text {...(screen.kind === 'settings' ? { color: 'claude' } : { dimColor: true })}>⚙</Text>}
      </Box>
    ))

  // Who's here as faces (a press opens them), + beside them to add people,
  // and For you on the right, which shows only what needs you.
  const facesRow = () => {
    const faces = facesOf(people, 4)
    const open = screen.kind === 'people'
    const n = view.needsYouCount
    return (
      <Box key="faces" flexDirection="row" alignItems="center" justifyContent="space-between" gap={1} {...edge}>
        <Box key="faces-left" flexDirection="row" alignItems="center" gap="xs">
          {press('to-people', open ? "Hide who's here" : "Who's here", () => (open ? act.back() : act.go({ kind: 'people' })), (
            <Box flexDirection="row" alignItems="center" gap="xs">
              {faces.shown.length ? faces.shown.map(s => face(`hf-${keyOf(s.name)}`, s, 22, s.state)) : <Text dimColor size="footnote">Just you</Text>}
              {faces.more ? small('hf-more', `+${faces.more}`) : null}
              {Pic ? <Pic key="hf-caret" source={chevronSvg(open, open)} alt="" width={ICON} height={ICON} /> : small('hf-caret', open ? '▴' : '▾')}
            </Box>
          ))}
        </Box>
        {/* With Whose move, the coffeehouse is home and the room is a page
            of its own: For you lives there, not here. */}
        {moves ? null : n && !open
          ? press('for-you', d.forYouOnly ? 'Show every message' : `Show only the ${n} for you`, act.toggleForYou, (
              <Box flexDirection="row" alignItems="center" gap="xs">
                <Text size="footnote" weight={d.forYouOnly ? 'semibold' : 'regular'} dimColor={!d.forYouOnly}>For you</Text>
                <Text size="footnote" color="claude" weight="semibold">{String(n)}</Text>
              </Box>
            ), d.forYouOnly)
          : null}
      </Box>
    )
  }

  // ------------------------------------------------------------ the timeline

  // A message on the line: its face, who and when, its words, what came of
  // it. Pressing it opens it, where who it went to and the rest are; the
  // line keeps only what you read it for. Tools show on hover.
  const messageRow = (m: Msg, prefix = 'tl', first = false, _last = false) => {
    const k = `${prefix}-${m.seq}`
    const seat = seatOf(people, m.from)
    const w = whoTo(m, me)
    const replies = threadOf(m.seq, heard).replies
    const mine = forMe(m)
    const reacted = reactionLine(m, me)
    const faces = [...new Set(replies.map(r => r.from))].slice(0, 3)
    // Who replied, two names and +N for the rest: "Anay, Rushabh +2".
    const who_ = [...new Set(replies.map(r => whoTo(r, me).from))]
    const repliers = `${who_.slice(0, 2).join(', ')}${who_.length > 2 ? ` +${who_.length - 2}` : ''}`
    const r: HouseReply = { seq: m.seq, from: m.from, kind: m.kind }
    const replying = d.replyTo?.seq === m.seq
    const open = () => act.go({ kind: 'message', seq: m.seq })
    const card = { paddingY: 'xs' as const }
    // On hover, a row of icons at the top right: reply, ask your Claude,
    // on it, done. The name's line leaves room for them, so they cover
    // nothing and nothing moves. Yours get reply alone; On it goes once
    // you've said it, ✻ once Claude drafted.
    const others = m.from !== me
    const onIt = mine ? m.needs!.mine === 'seen' : (m.reactions ?? []).some(x => x.who === me && x.what === 'seen')
    const tools = [
      replying ? null : tool(`${k}-re`, m.kind === 'ask' ? `Answer ${w.from}` : `Reply to ${w.from}`, m.kind === 'ask' ? 'Answer' : 'Reply', 'reply', () => act.replyTo(r)),
      others && !m.needs?.draft ? tool(`${k}-draft`, 'Ask your Claude for a draft', 'Draft', 'claude', () => act.draft(r)) : null,
      others && !onIt ? tool(`${k}-seen`, `On it: tell ${w.from} you're on it`, 'On it', 'seen', () => act.react(m, 'seen')) : null,
      others ? tool(`${k}-done`, `Done: tell ${w.from} it's done`, 'Done', 'done', () => act.react(m, 'done')) : null,
    ]
    const who = { name: m.from, colour: m.colour ?? seat?.colour, initials: m.initials ?? seat?.initials, isAgent: seat?.isAgent, role: seat?.role, look: m.look ?? seat?.look }
    // The words, the replies and what came of them: one press opens it.
    const words = (
      <Box flexDirection="column" gap="xs" flexGrow={1} flexShrink={1} minWidth={0} {...(graphic ? { paddingTop: 1, paddingBottom: 1 } : {})}>
        <Box flexDirection="row" alignItems="center" minWidth={0} height={graphic ? 1 : undefined}>
          {head(`${k}-head`, routeOf(m, me, room), shortAgo(m.ago), undefined, false, repliedToOf(m.seq, heard, m.needs?.replyTo))}
        </Box>
        <Text maxLines={3} wrap="wrap">
          {preview(m.body)}
        </Text>
        {replies.length ? (
          <Box key={`${k}-sum`} flexDirection="row" alignItems="center" gap="xs">
            {faces.map(f => face(`${k}-sum-${keyOf(f)}`, { name: f, ...(seatOf(people, f) ?? replies.find(x => x.from === f) ?? {}) }, 16))}
            <Text size="footnote" wrap="truncate-end">
              <Text weight="semibold">{replies.length === 1 ? '1 reply' : `${replies.length} replies`}</Text>
              <Text dimColor>{` from ${repliers}`}</Text>
            </Text>
            {small(`${k}-sum-ago`, shortAgo(replies[replies.length - 1]!.ago))}
          </Box>
        ) : null}
        {reacted ? small(`${k}-react`, reacted) : null}
      </Box>
    )
    const under = [mine && !replying ? forYouActs(k, m, m.needs!) : null, replying ? replyBox(m, w.from) : null].filter(Boolean)
    if (!graphic) {
      // Its actions at the right of its first line, so a message takes no
      // more rows for them; in a narrow pane under its words, so the words
      // keep the width.
      return (
        <Box key={`${k}-at`} flexDirection="column" gap="sm" paddingX="sm" {...card}>
          <Box flexDirection="row" alignItems="flex-start" gap={1} minWidth={0}>
            {face(`${k}-face`, who, 30)}
            <Box key={`${k}-open`} flexGrow={1} flexShrink={1} minWidth={0}>
              <Button key={pressedKey(k)} label={`Open ${w.from}'s message`} plain onPress={pressing(k, open)}>
                {words}
              </Button>
            </Box>
            {narrow ? null : toolWords(`${k}-tools`, tools)}
          </Box>
          {narrow ? <Box key={`${k}-under`} paddingLeft={4}>{toolWords(`${k}-tools`, tools)}</Box> : null}
          {under}
        </Box>
      )
    }
    // The face, the name and the words are one press, so the whole message
    // lights under the pointer; the tools float at its top right, in room
    // the name keeps clear of.
    return (
      <Box key={`${k}-at`} flexDirection="column">
        <Button key={pressedKey(k)} label={`Open ${w.from}'s message`} plain onPress={pressing(k, open)}>
          <Box flexDirection="row" gap={1} minWidth={0} paddingX={ROW_IN}>
            <Box flexDirection="column" alignItems="center" width={TL_COL} flexShrink={0} paddingTop={1}>
              {face(`${k}-face`, who, 32)}
            </Box>
            {words}
          </Box>
        </Button>
        {under.length ? (
          <Box flexDirection="row" gap={1} minWidth={0} paddingLeft={ROW_IN}>
            <Box width={TL_COL} flexShrink={0} />
            <Box flexDirection="column" gap="sm" flexGrow={1} minWidth={0} paddingBottom={1} paddingRight="sm">
              {under}
            </Box>
          </Box>
        ) : null}
        {toolBar(`${k}-bar`, tools, <Box key={`${k}-num`} paddingX={1}><Text size="caption" dimColor>{`#${m.seq}`}</Text></Box>)}
      </Box>
    )
  }

  // A reply typed right under the message it answers, so what you reply to
  // stays in sight; Esc, Back or pressing elsewhere puts it away. The box at the foot stays for
  // the room.
  // Beside a field on desktop: the round send icon, in place of a worded
  // button, so the field takes the rest of the row. Enter sends too.
  const sendIcon = (key: string, ready: boolean, onPress: () => void) => (
    <Box key={`${key}-at`} flexShrink={0} paddingBottom="xs">
      <Button key={pressedKey(key)} label={d.sending ? 'Sending' : 'Send'} plain onPress={pressing(key, onPress)}>
        <Box flexShrink={0}>
          {Pic ? <Pic source={sendSvg(ready && !d.sending)} alt="" width={SEND} height={SEND} /> : null}
        </Box>
      </Button>
    </Box>
  )
  // A reply's box, the same under a message in the room and under a For you
  // item: the field across the whole width, send at its foot, and the face
  // of whoever it goes to at its left. Esc puts it away, as everywhere.
  const replyBox = (m: Msg, from: string) => {
    const r: HouseReply = { seq: m.seq, from: m.from, kind: m.kind }
    const answering = m.kind === 'ask'
    return (
      <Box key={`reply-${m.seq}-at`} flexDirection="row" alignItems={graphic ? 'flex-end' : 'flex-start'} gap="sm" width="100%" minWidth={0} {...(graphic ? {} : { paddingLeft: 4 })}>
        {/* Whose reply it is stays in sight once the placeholder is gone. */}
        {graphic && Pic ? <Box key={`reply-${m.seq}-to`} flexShrink={0} paddingBottom="xs">{face(`reply-${m.seq}-face`, seatOf(people, from) ?? { name: from }, 24)}</Box> : null}
        {Input ? (
          <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
            <Input key={`reply-${m.seq}`} placeholder={answering ? `Answer ${from}` : `Reply to ${from}`} {...(d.drawnReply === null ? {} : { value: d.drawnReply })} autoFocus rows={graphic ? 2 : 1} {...(Pic ? {} : { submitLabel: d.sending ? 'Sending' : 'Send' })} onInput={value => act.typeReply(value)} onSubmit={value => act.send(value, { reply: r }, 'reply')} />
          </Box>
        ) : null}
        <Box key={`reply-${m.seq}-btns`} flexDirection="row" alignItems="flex-end" gap="xs" flexShrink={0}>
          {Input && Pic ? sendIcon(`reply-${m.seq}-send`, d.hasReply, () => act.sendTyped({ reply: r }, 'reply')) : null}
        </Box>
      </Box>
    )
  }

  // A reply Claude drafted while nobody was at the keyboard, held for the
  // person: shown whole, since Send sends exactly these words, with Send,
  // Edit (the words in the reply box, to change) and Done. The same under a
  // message in the room, on a For you item and on the opened message.
  // `after`: where the ring goes once it is sent. `done`: absent where Done
  // is already beside it (an opened message's bar). `foot`: Edit fills the
  // box at the foot, which is the reply box on an opened message.
  const draftBlock = (k: string, r: HouseReply, text: string, o: { after: string; done?: () => void; onIt?: RenderNode | null; indent?: boolean; foot?: boolean }) => (
    <Box key={`${k}-drafted`} flexDirection="column" gap="sm" {...(o.indent ? { paddingLeft: 4 } : {})}>
      <Box flexDirection="column" gap="xs" {...(graphic ? { backgroundColor: CHIP, paddingX: 'sm' as const, paddingY: 'sm' as const, ...round } : {})}>
        {small(`${k}-draft-h`, '✻ Your Claude’s draft', 'claude')}
        <Text wrap="wrap">{text}</Text>
      </Box>
      <Box flexDirection="row" alignItems="center" gap="sm" flexWrap="wrap">
        <Button key={pressedKey(`${k}-send`)} label="Send" variant="primary" onPress={pressing(`${k}-send`, () => act.sendDraft(r, text, o.after))} />
        <Button key={pressedKey(`${k}-edit`)} label="Edit the draft in the box" variant="secondary" onPress={pressing(`${k}-edit`, () => act.editDraft(r, text, o.after, o.foot))}>
          <Text size="footnote">Edit</Text>
        </Button>
        {o.done ? (
          <Button key={pressedKey(`${k}-done`)} label={`Done: tell ${r.from} it's done`} variant="secondary" onPress={pressing(`${k}-done`, o.done)}>
            <Text size="footnote">✓ Done</Text>
          </Button>
        ) : null}
        {o.onIt ?? null}
      </Box>
    </Box>
  )

  // What a row that needs you offers: Reply in the box below, ✻ Draft for
  // Claude to draft it in the chat, ✓ Done. Three, so the choice is quick;
  // On it and ↗ wait on hover. A draft Claude already made shows whole, to
  // send as it is or change in the box.
  const forYouActs = (k: string, m: Msg, n: NeedsYou) => {
    const r: HouseReply = { seq: m.seq, from: m.from, kind: m.kind }
    // Under the words: on desktop the row it sits in already starts there;
    // in the terminal, past the face (3 cells) and the gap.
    const indent = graphic ? {} : { paddingLeft: 4 }
    const quiet = (key: string, label: string, shown: RenderNode, onPress: () => void) => (
      <Button key={pressedKey(key)} label={label} variant="secondary" onPress={pressing(key, onPress)}>
        {shown}
      </Button>
    )
    const done = quiet(`${k}-done`, `Done: tell ${m.from} it's done`, <Text size="footnote">✓ Done</Text>, () => act.react(m, 'done'))
    const onIt = n.mine === 'seen' ? small(`${k}-onit`, '👀 On it') : null
    if (n.draft) return draftBlock(k, r, n.draft, { done: () => act.react(m, 'done'), onIt, after: k, indent: !graphic })
    // Reply, ✻ and Done live on the hover bar where one is drawn, and on the
    // row's own words in the terminal.
    if (Pic || !graphic) return onIt ? <Box key={`${k}-acts`} flexDirection="row" {...indent}>{onIt}</Box> : null
    return (
      <Box key={`${k}-acts`} flexDirection="row" alignItems="center" gap="sm" flexWrap="wrap" {...indent}>
        <Button key={`${k}-reply`} label={m.kind === 'ask' ? `Answer ${m.from}` : `Reply to ${m.from}`} variant="secondary" onPress={() => act.replyTo(r)}>
          <Text size="footnote">{m.kind === 'ask' ? 'Answer' : 'Reply'}</Text>
        </Button>
        {Pic ? null : quiet(`${k}-draft`, 'Ask your Claude for a draft', <Box flexDirection="row" gap="xs"><Text color="claude" size="footnote">✻</Text><Text size="footnote">Draft</Text></Box>, () => act.draft(r))}
        {Pic ? null : done}
        {onIt}
      </Box>
    )
  }

  // ------------------------------------------------------------ whose move

  // A move as a row: the other person's face, their name and how long it
  // has waited, then one line. The whole row opens it; nothing else on it.
  const rowPress = (key: string, label: string, onPress: () => void, child: RenderNode, first = false) => (
    <Box key={`${key}-at`} flexDirection="column" {...PRESS.out}>
      <Button key={pressedKey(key)} label={label} plain onPress={pressing(key, onPress)} hover={{ color: 'text' }} {...(first ? { autoFocus: true as const } : {})}>
        {graphic ? <Box {...PRESS.in}>{child}</Box> : child}
      </Button>
    </Box>
  )
  const nobody = (who: string) => who === 'No one' || who === 'the room'
  // What they asked, in their words, under the one-line summary.
  const quoteOf = (x: Move) => {
    // Their words, cleaned for one glance: no links, no table, no markdown,
    // the first sentence or two.
    let said = (x.body ?? '')
      .split(/\n\s*\|/)[0]!
      .replace(/https?:\/\/\S+/g, '')
      .replace(/[*_`#>]+/g, '')
      .replace(/\(\s*\)/g, '')
      .replace(/\s+([,.;:)])/g, '$1')
      .replace(/\s+/g, ' ')
      .trim()
    // The first sentence, at most a short line.
    const first = said.match(/^.+?[.?!](?=\s|$)/)?.[0] ?? said
    said = first.length <= 90 ? first : `${first.slice(0, 89).replace(/\s\S*$/, '')}…`
    const plain = (t: string) => t.replace(/[^\p{L}\p{N}]+/gu, ' ').trim().toLowerCase()
    return said && !plain(x.line).startsWith(plain(said).slice(0, 40)) ? `“${said}”` : null
  }
  // Who did something: you, your agent, a teammate's agent, or a teammate.
  const actorOf = (name: string) => {
    if (name === me) return 'You'
    const seat = seatOf(people, name)
    if (seat?.isAgent && seat.owner) {
      const owner = seatOf(people, seat.owner)
      return owner?.me ? `Your ${seatLabel(seat).toLowerCase()}` : `${seat.owner}’s ${seatLabel(seat).toLowerCase()}`
    }
    return name
  }
  const WORKING: Record<string, string> = { review: 'reviewing', fix: 'fixing', merge: 'merging', draft: 'drafting', answer: 'answering' }
  const FINISHED: Record<string, string> = { review: 'reviewed it', fix: 'fixed it', merge: 'merged it', draft: 'drafted a reply', answer: 'answered' }
  // On hover, the room's own tools for a message: reply, On it, Done. Only for what's in the room you're in, since they
  // act on that room.
  // The terminal draws them as words at the right of the row.
  const moveTools = (x: Move, k: string, waiting = false) => {
    if (graphic && !Pic) return null
    // An item from another room: Reply opens it there, where the message box
    // answers in that room; On it and Done react in that room.
    const away = Boolean(x.room && x.room !== room)
    const reply = (m: HouseReply) => (away ? act.openMove(x) : act.replyTo(m))
    const m = { seq: x.seq, from: waiting ? (me ?? x.who) : (x.from ?? x.who), kind: x.kind === 'answer' || x.kind === 'waiting' ? 'ask' : 'tell' } as HouseReply
    const t = tool
    const drawn = (items: Tool[]) => (graphic ? toolBar(`${k}-bar`, items) : toolWords(`${k}-tools`, items))
    // On your own ask (Waiting on): add to it, have your Claude draft a
    // nudge, or stop waiting.
    return drawn(waiting
          ? [
              t(`${k}-t-re`, `Add to your message to ${x.who}`, 'Reply', 'reply', () => reply(m)),
              t(`${k}-t-nudge`, `Nudge ${x.who}: your Claude drafts a follow-up`, 'Nudge', 'nudge', () => act.fill(`Draft a follow-up to my ${x.kind === 'waiting' ? 'question' : 'message'} #${x.seq}${x.room ? ` in #${x.room}` : ''}, for ${x.who}`)),
              t(`${k}-t-done`, `Done: you're not waiting on ${x.who} any more`, 'Done', 'done', () => act.stopWaiting(x)),
            ]
          : [
              t(`${k}-t-re`, `Reply to ${m.from}`, 'Reply', 'reply', () => reply(m)),
              t(`${k}-t-seen`, `On it: tell ${m.from} you're on it`, 'On it', 'seen', () => act.react({ ...m, ...(x.room ? { room: x.room } : {}) }, 'seen')),
              t(`${k}-t-done`, `Done: tell ${m.from} it's done`, 'Done', 'done', () => act.react({ ...m, ...(x.room ? { room: x.room } : {}) }, 'done')),
            ])
  }
  // Your Claude's chat for an ask, as the room's session card (#183): a
  // faint grey card with >_, what it's about and what it's doing, and ›
  // when it opens the chat.
  const sessionCard = (k: string, x: Move, a: Acted) => {
    const working = a.state === 'working'
    const waits = a.state === 'input'
    const doing = waits ? 'Needs input' : a.state === 'prompt' ? 'In your prompt, not sent yet' : (working ? `${WORKING[a.what ?? ''] ?? 'Working on it'}` : `${FINISHED[a.what ?? ''] ?? 'Worked on it'}`).replace(/^./, c => c.toUpperCase())
    const open = a.chat && d.linkable ? () => act.openChat(a.chat!) : null
    // One press for the whole card, which lightens under the pointer.
    const card = (
      <Box key={`${k}-card`} flexDirection="row" alignItems="flex-start" gap={1} {...(graphic ? { backgroundColor: 'rgba(128,128,128,0.10)', borderStyle: 'single' as const, borderColor: 'rgba(128,128,128,0.0)', paddingX: 1, paddingY: 'xs' as const, ...(open ? { hover: { backgroundColor: 'rgba(128,128,128,0.16)', scope: `${k}-h` } } : {}) } : {})}>
        <Text dimColor>{'>_'}</Text>
        <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
          <Text wrap="truncate-end">{`Your Claude · ${x.line.split(' · ')[0]}`}</Text>
          {waits ? <Text color="warning" size="footnote">{doing}</Text> : <Text dimColor size="footnote">{doing}</Text>}
        </Box>
        {a.ago ? <Text dimColor size="footnote">{a.ago}</Text> : null}
        {working || waits ? <Box width={2} flexShrink={0} alignItems="center">{waits ? <Text color="warning">●</Text> : <Text color="claude">✻</Text>}</Box> : null}
        {open ? <Text dimColor>›</Text> : null}
      </Box>
    )
    return open ? (
      <Button key={pressedKey(k)} label="Open the chat working on it" plain onPress={pressing(k, open)}>
        {card}
      </Button>
    ) : (
      card
    )
  }
  // `first`: in a terminal, the item the keyboard starts on as the pane takes it.
  const moveRow = (x: Move, quietRow: boolean, first = false) => {
    const k = `mv-${keyOf(x.key)}`
    const seat = nobody(x.who) ? null : seatOf(people, x.who)
    const f = { name: x.who, colour: seat?.colour, initials: nobody(x.who) ? '?' : (seat?.initials ?? initialsOf(x.who)), isAgent: seat?.isAgent, role: seat?.role, look: seat?.look }
    const mine = (x.acted ?? []).find(a => a.kind === 'started')
    // On it, Done and replies sit on the name's line, in a word or two; yours
    // need no name.
    const said = (x.acted ?? []).filter(a => a.kind !== 'started').map(a => {
      const who = a.by === me || actorOf(a.by) === 'You' ? '' : `${actorOf(a.by)} `
      return a.kind === 'seen' ? `👀 ${who}on it` : a.kind === 'done' ? `✓ ${who}done` : `↩ ${who}replied ${a.ago}`.trim()
    }).map(t => t.replace(/^(\S+) (\S)/, (_, i: string, c: string) => `${i} ${c.toUpperCase()}`))
    // Waiting on someone: whether they're around, and what GitHub says of
    // them on it.
    const REVIEWED: Record<string, string> = { approved: 'approved', changes_requested: 'asked for changes', commented: 'commented' }
    const gh = quietRow && x.github
      ? x.github.earlier
        ? `${REVIEWED[x.github.earlier.state] ? `${REVIEWED[x.github.earlier.state]![0]!.toUpperCase()}${REVIEWED[x.github.earlier.state]!.slice(1)}` : 'Reviewed'} ${x.github.earlier.ago}, before your last message`
        : x.github.requested === true
          ? 'Asked on GitHub, no review yet'
          : x.github.requested === false
            ? 'Not asked on GitHub'
            : ''
      : ''
    // A teammate's message reads From → To in #room, as everywhere: For you
    // is theirs to you, Waiting on yours to them. What GitHub said has no
    // sender in the room, so it keeps the name alone.
    const said_ = x.seq > 0 && !nobody(x.who) && !['approved', 'changes', 'comments', 'closed'].includes(x.kind)
    const route = said_ ? (quietRow ? routeOf({ from: me ?? 'You', to: [x.who] }, me, x.room ?? room) : routeOf({ from: x.from ?? x.who, to: me ? [me] : [] }, me, x.room ?? room)) : null
    // A reply, away from its thread, says so: "Prats replied to a thread".
    // The item says, in any room; from an older script, only this
    // room's history can, since another room's numbers are its own.
    const repliedTo = !route || quietRow || x.kind === 'answered' ? null : (x.repliedTo ?? (!x.room || x.room === room ? repliedToOf(x.seq, heard, needs.get(x.seq)?.replyTo) : null))
    const meta = [x.kind === 'answered' ? 'answered you' : '', route ? '' : x.room ? `#${x.room}` : '', narrow ? '' : x.ago, x.times ? `asked ${x.times} times` : '', ...(quietRow ? [] : said)].filter(Boolean).join(' · ')
    // Waiting on: one line under it, the newest thing on their side.
    const theirSide = (() => {
      if (!quietRow) return ''
      const acts = (x.acted ?? []).filter(a => a.kind !== 'started')
      const pick = acts.find(a => a.kind === 'replied') ?? acts.find(a => a.kind === 'done') ?? acts.find(a => a.kind === 'seen')
      if (pick) {
        const who = actorOf(pick.by)
        return pick.kind === 'replied'
          ? { icon: 'reply' as const, text: `${who} replied${pick.ago ? ` ${pick.ago.replace(/ ago$/, '')} ago` : ''}` }
          : pick.kind === 'done'
            ? { icon: 'done' as const, text: `${who} marked it done` }
            : { icon: 'seen' as const, text: `${who} is on it` }
      }
      return gh ? { icon: 'github' as const, text: gh } : null
    })()
    const tools = moveTools(x, x.room ? `${k}-${keyOf(x.room)}` : k, quietRow)
    const pressRow = rowPress(x.room ? `${k}-${keyOf(x.room)}` : k, `Open: ${x.who}, ${x.line}${x.room ? `, in #${x.room}` : ''}`, () => act.openMove(x), (
      <Box flexDirection="row" alignItems="flex-start" gap={1} minWidth={0}>
        <Box flexShrink={0} alignItems="flex-start">{face(`${k}-face`, f, 28, seat?.state)}</Box>
        <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
          <Text wrap="truncate-end">
            {route ? [
              <Text key="f" weight="semibold" dimColor={quietRow}>{route.from}</Text>,
              <Text key="a" dimColor>{repliedTo ? ' replied to a thread' : ' → '}</Text>,
              repliedTo ? null : <Text key="t" weight="semibold" dimColor={quietRow} {...(route.toMe && !quietRow ? { color: 'claude' } : {})}>{route.to}</Text>,
              narrow ? null : <Text key="r" dimColor>{` in #${route.room}`}</Text>,
            ] : (
              <Text weight="semibold" dimColor={quietRow}>{x.who}</Text>
            )}
            <Text size="caption" dimColor>{`\u2002${meta}`}</Text>
          </Text>
          {/* In a terminal a pull request's line is its number alone
              (Review assign PR 4339): its title is what would be cut. */}
          <Text wrap="truncate-end" dimColor={quietRow}>{!graphic && /\bPR \d+$/.test(x.line.split(' · ')[0]!) ? x.line.split(' · ')[0] : x.line}</Text>
          {/* The terminal's ten rows keep to the line: their words open with it. */}
          {graphic && quoteOf(x) ? <Text size="footnote" dimColor wrap="truncate-end">{quoteOf(x)}</Text> : null}
          {theirSide ? (
            <Box flexDirection="row" paddingTop="xs">
              <Box flexDirection="row" alignItems="center" gap="xs" paddingX="xs" backgroundColor="rgba(128,128,128,0.16)" minWidth={0} flexShrink={1}>
                {Pic ? <Pic source={toolSvg(theirSide.icon)} alt="" width={12} height={12} /> : null}
                <Text size="caption" dimColor wrap="truncate-end">{theirSide.text}</Text>
              </Box>
            </Box>
          ) : null}
          {/* Room for the tags, drawn over it below. */}
          {mine && graphic ? <Box height={3.7} /> : null}
        </Box>
      </Box>
    ), first && !graphic)
    // In the terminal its actions sit at the right of its first line, or
    // under it in a narrow pane.
    const row = graphic ? pressRow : narrow ? (
      <Box key={`${k}-line`} flexDirection="column" minWidth={0}>
        <Box key={`${k}-open`} minWidth={0}>{pressRow}</Box>
        <Box key={`${k}-under`} paddingLeft={5}>{tools}</Box>
      </Box>
    ) : (
      <Box key={`${k}-line`} flexDirection="row" alignItems="flex-start" gap={1} minWidth={0}>
        <Box key={`${k}-open`} flexGrow={1} flexShrink={1} minWidth={0}>{pressRow}</Box>
        {tools}
      </Box>
    )
    // What's been done about it, under the row and outside its button: a
    // chat's card is a button of its own, and a button can't hold one.
    const done = mine ? (
      <Box key={`${k}-acted`} flexDirection="column" gap="xs" {...(graphic ? { position: 'absolute' as const, bottom: 0, left: 4.2, right: 1 } : { paddingLeft: 3 })}>
        {mine ? sessionCard(`${k}-chat`, x, mine) : null}
      </Box>
    ) : null
    // Reply opens its box right under the item, as under a message in the
    // room; what is sent there answers it.
    const replying = d.replyTo?.seq === x.seq && !(x.room && x.room !== room)
    const from = quietRow ? (me ?? x.who) : (x.from ?? x.who)
    // A reply Claude drafted for it, held for the person: under the row and
    // outside its button, as the chat's card is. Only for this room's items,
    // since Send and Edit answer in the room on screen (another room's
    // shows once its message is opened there); put away while its words are
    // in the reply box.
    const here = !x.room || x.room === room
    const draft = !quietRow && here && !replying ? (x.draft ?? needs.get(x.seq)?.draft) : undefined
    const rowKey = x.room ? `${k}-${keyOf(x.room)}` : k
    const held = draft ? (
      <Box key={`${k}-held`} flexDirection="column" width="100%" minWidth={0} paddingTop="xs" {...(graphic ? { paddingLeft: 4.2, paddingRight: 1, paddingBottom: 'xs' as const } : { paddingLeft: 3 })}>
        {draftBlock(k, { seq: x.seq, from, kind: 'ask' }, draft, { after: rowKey, done: () => act.react({ seq: x.seq, from, ...(x.room ? { room: x.room } : {}) }, 'done') })}
      </Box>
    ) : null
    const box = replying ? (
      <Box key={`${k}-replying`} flexDirection="column" width="100%" minWidth={0} paddingTop="sm" paddingBottom="xs" {...(graphic ? { paddingLeft: 4.2, paddingRight: 1 } : {})}>
        {replyBox({ seq: x.seq, from, kind: x.kind === 'answer' || x.kind === 'waiting' ? 'ask' : 'tell' } as Msg, quietRow ? x.who : from)}
      </Box>
    ) : null
    // A reply to you: what it answers, on a line under it, with Show
    // original, which opens that message whole under the line. This room's
    // items only: another room's opens there, with its thread.
    const orig = !quietRow && here ? needs.get(x.seq)?.replyTo : undefined
    const origOpen = Boolean(orig && d.originals?.includes(x.seq))
    const original = orig ? (
      <Box key={`${k}-original`} flexDirection="column" minWidth={0} {...(graphic ? { paddingLeft: 4.2, paddingRight: 1 } : { paddingLeft: 3 })}>
        <Box flexDirection="row" gap={1} alignItems="center" minWidth={0}>
          <Box flexShrink={1} minWidth={0}>
            <Text wrap="truncate-end">
              <Text color="suggestion">{'↳ '}</Text>
              <Text dimColor>{`${orig.from === me ? 'You' : orig.from}: `}</Text>
              <Text italic>{origOpen ? `#${orig.seq}` : (orig.body.split('\n').find(l => l.trim()) ?? '')}</Text>
            </Text>
          </Box>
          <Box flexShrink={0}>
            <Button key={`original-${x.seq}`} label={origOpen ? 'Hide original' : 'Show original'} plain dimColor onPress={() => act.toggleOriginal(x.seq)} />
          </Box>
        </Box>
        {origOpen ? (
          <Box key={`${k}-original-whole`} flexDirection="column" paddingLeft={2} {...(graphic ? { backgroundColor: CARD, paddingY: 'xs' as const } : {})}>
            <Text dimColor wrap="wrap">{orig.body}</Text>
          </Box>
        ) : null}
      </Box>
    ) : null
    // Padded by as much as the row's hover reaches past it, so the gap
    // between items shows.
    return (
      <Box key={`${k}-hov-${keyOf(x.room ?? '')}`} position="relative" flexDirection="column" {...(graphic ? { paddingY: 0.5 } : {})}>
        {row}
        {original}
        {done}
        {graphic ? tools : null}
        {held}
        {box}
      </Box>
    )
  }
  const sectionHead = (key: string, title: string, n: number, lit: boolean) => (
    <Box key={key} flexDirection="row" alignItems="center" gap="xs" {...edge}>
      <Text size="footnote" weight="semibold">{title}</Text>
      {n ? <Text size="footnote" weight="semibold" {...(lit ? { color: 'claude' } : { dimColor: true })}>{String(n)}</Text> : null}
    </Box>
  )
  // What's happening: everyone online with their agents under them, each
  // with what they last said; a hover on anyone else offers Ask. Who's
  // offline folds into one line; you and your agents come last.
  // What's happening on desktop: everyone online as a grid of their
  // characters, four across, each with their name, their agents and what
  // they last said on one line. Pressing one opens them, with Ask.
  // One person as a compact row: face, then their name (and agents) over
  // what they last said. Two to a line; each fills its half, so every
  // hover is the same size.
  // One person: their face on top, their name and what they're good for
  // under it, four to a line. Hovering shows a card over the grid: what
  // they're on now, their agents and which are on, and Ask. Pressing opens
  // them.
  // The café's table, drawn under each person and their agents: a wooden
  // top on two legs, and a cup that steams while they're active.
  const tableW = (agents: number) => 32 + Math.min(2, agents) * 20 + 12
  const tableSvg = (w: number, active: boolean) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="14" viewBox="0 0 ${w} 14" shape-rendering="crispEdges">` +
    (active ? `<style>.s{animation:s 1.6s steps(2) infinite}@keyframes s{50%{opacity:.25}}@media (prefers-reduced-motion:reduce){.s{animation:none}}</style>` : '') +
    `<rect x="0" y="4" width="${w}" height="4" rx="1" fill="#7a5638"/><rect x="0" y="7" width="${w}" height="1" fill="#5e412a"/>` +
    `<rect x="3" y="8" width="3" height="6" fill="#5e412a"/><rect x="${w - 6}" y="8" width="3" height="6" fill="#5e412a"/>` +
    `<rect x="${w - 15}" y="0" width="6" height="4" fill="#efede8"/>` +
    (active ? `<rect class="s" x="${w - 13}" y="-1" width="1" height="1" fill="#d9a872"/>` : '') +
    `</svg>`
  const card = (s: Seat, i: number) => {
    const k = `pc-${keyOf(s.name)}`
    const agents = s.agents.filter(a => !a.ghost)
    const on = agents.filter(a => a.state !== 'offline')
    const w = view.work[s.name]
    const good = w?.tags.length ? w.tags.join(' · ') : s.state === 'idle' ? 'Idle' : s.state === 'offline' ? 'Offline' : 'Active'
    // On hover, one small button in the top right corner: ping them.
    const pop = !s.me ? (
      <Box position="absolute" top={0.4} right={1} {...(graphic ? { display: 'none' as const, hover: { display: 'flex' as const, scope: `${k}-h` } } : {})}>
        <Button key={`${k}-ping`} label={`Ping ${s.name}`} plain onPress={() => act.ask(s)}>
          {Pic ? (
            <Box flexShrink={0} padding="xs">
              <Pic source={toolSvg('reply')} alt="" width={16} height={16} />
            </Box>
          ) : (
            <Text dimColor>↩</Text>
          )}
        </Button>
      </Box>
    ) : null
    return (
      <Box key={`${k}-cell`} width="25%" flexShrink={0} minWidth={0} flexDirection="column" paddingRight={2}>
        {/* The button's own highlight is the only one, so it never doubles
            up. The card still joins the Ping icon's hover group, so the
            icon shows while the pointer is anywhere on the person. */}
        <Box key={`${k}-lit`} flexDirection="column" minWidth={0} position="relative" >

        <Button key={pressedKey(k)} label={`Open ${s.me ? 'you' : s.name}${s.state === 'idle' ? ', idle' : ''}`} plain onPress={pressing(k, () => act.go({ kind: 'person', name: s.name }))} hover={{ color: 'text' }}>
          <Box flexDirection="column" alignItems="flex-start" gap="xs" minWidth={0} padding="sm" {...(graphic ? { borderStyle: 'round', borderColor: CLEAR, hover: { scope: `${k}-h` } } : {})}>
            <Box flexDirection="column" alignItems="flex-start">
              <Box flexDirection="row" alignItems="flex-end" gap="xs" paddingX="xs">
                {face(`${k}-face`, s, 32, s.state, 'characters')}
                {on.slice(0, 2).map(a => face(`${k}-a-${keyOf(a.name)}`, a, 16, a.state, 'characters'))}
              </Box>
              {Pic ? <Pic source={tableSvg(tableW(on.length), s.state === 'active' || s.state === 'online')} alt="" width={tableW(on.length)} height={14} /> : null}
            </Box>
            <Box flexDirection="column" width="100%" minWidth={0}>
              <Box flexDirection="row" alignItems="center" gap="xs" minWidth={0}>
                <Box flexShrink={1} minWidth={0}>
                  <Text weight="semibold" color="text" wrap="truncate-end">{s.me ? (me ?? 'You') : s.name}</Text>
                </Box>
                {s.me ? (
                  <Box flexShrink={0} backgroundColor="rgba(128,128,128,0.22)" paddingX="xs">
                    <Text size="caption">You</Text>
                  </Box>
                ) : null}
              </Box>
              <Text size="footnote" dimColor wrap="truncate-end">{good}</Text>
            </Box>
          </Box>
        </Button>
        {pop}
        </Box>
      </Box>
    )
  }
  // Four to a row. Drawn in reverse, bottom row first and each row right to
  // left, while column-reverse and row-reverse put them back where they
  // read: the pane draws later boxes on top, so a hover card reaching down
  // or right lands over its neighbours, not under them.
  const grid = (key: string, list: Seat[], last?: RenderNode) => {
    const cells: RenderNode[] = [...list.map((p, i) => card(p, i)), ...(last ? [last] : [])]
    const rows: RenderNode[][] = []
    for (let i = 0; i < cells.length; i += 4) rows.push(cells.slice(i, i + 4))
    return (
      <Box key={key} flexDirection="column-reverse" rowGap="xs" {...edge}>
        {rows
          .map((row, r) => (
            <Box key={`${key}-r${r}`} flexDirection="row-reverse" justifyContent="flex-end">
              {[...row].reverse()}
            </Box>
          ))
          .reverse()}
      </Box>
    )
  }
  // Everyone online, most relevant first: you, then whoever has something
  // open with you (your moves and what you wait on), then whoever you've
  // heard from lately, then the active, then the idle.
  const SHOWN = 8
  const ranked = () => {
    const here = people.others.filter(s => !s.ghost && s.state !== 'offline')
    const open = new Set([...(moves?.yours ?? []), ...(moves?.waiting ?? [])].map(x => x.who))
    const heardAt = new Map<string, number>()
    heard.forEach((h, i) => { if (!heardAt.has(h.from)) heardAt.set(h.from, i) })
    const score = (s: Seat) => (open.has(s.name) ? 0 : heardAt.has(s.name) ? 1 : s.state === 'idle' ? 3 : 2)
    const rest = [...here].sort((x, y) => score(x) - score(y) || (heardAt.get(x.name) ?? 1e9) - (heardAt.get(y.name) ?? 1e9) || x.name.localeCompare(y.name))
    return [...(people.me ? [people.me] : []), ...rest]
  }
  const offlineToggle = (k: string) =>
    people.offline.length
      ? press(k, d.offlineOpen ? 'Hide who is offline' : 'Show who is offline', act.toggleOffline, <Box paddingY="xs" {...edge}>{small(`${k}-t`, `${d.offlineOpen ? '▾' : '▸'} Offline · ${people.offline.length}`)}</Box>)
      : null
  // Two rows at most, so the home screen is the same size for ten people or
  // a thousand; the rest are a press away.
  // The last spot in the grid: how many more are online and how many are
  // offline, opening the page with everyone.
  const summaryCard = (hidden: Seat[], off: number) => {
    const more = hidden.length
    return (
    <Box key="pc-sum-cell" width="25%" flexShrink={0} minWidth={0} flexDirection="column" paddingRight={2}>
      <Button key={pressedKey('pc-sum')} label={`Everyone: ${more ? `${more} more online, ` : ''}${off} offline`} plain onPress={pressing('pc-sum', () => act.go({ kind: 'people' }))} hover={{ color: 'text' }}>
        <Box flexDirection="column" alignItems="flex-start" gap="xs" minWidth={0} padding="sm" {...(graphic ? { borderStyle: 'round', borderColor: CLEAR } : {})}>
          {/* The same shape as a person's card, so the rows line up: the
              people it hides at one table. */}
          <Box flexDirection="column" alignItems="flex-start">
            <Box flexDirection="row" alignItems="flex-end" gap="xs" paddingX="xs">
              {hidden.slice(0, 3).map(p => face(`pc-sum-${keyOf(p.name)}`, p, 32, p.state, 'characters'))}
            </Box>
            {Pic ? <Pic source={tableSvg(Math.min(3, Math.max(1, hidden.length)) * 36 + 8, false)} alt="" width={Math.min(3, Math.max(1, hidden.length)) * 36 + 8} height={14} /> : null}
          </Box>
          <Text weight="semibold" color="text" wrap="truncate-end">{more ? `+${more} more online` : `${off} offline`}</Text>
          <Text size="footnote" dimColor wrap="truncate-end">{more ? `${off} offline · See all ›` : 'See all ›'}</Text>
        </Box>
      </Button>
    </Box>
    )
  }
  // Two rows at most, so the home screen is the same size for ten people or
  // a thousand: seven people, then the summary, when there is more to see.
  const peopleGrid = () => {
    const order = ranked()
    const off = people.offline.length
    const fits = order.length <= SHOWN && !off
    const shown = fits ? order : order.slice(0, SHOWN - 1)
    return (
      <Box key="happening" flexDirection="column" gap="xs">
        {sectionHead('happening-h', "Here's what's up", 0, false)}
        {grid('pc-grid', shown, fits ? undefined : summaryCard(order.slice(shown.length), off))}
      </Box>
    )
  }
  // The page Show all opens: everyone, the same cards, then who's offline.
  const everyoneScreen = () => {
    const order = ranked()
    return (
      <Box key="people" flexDirection="column" gap="sm" flexGrow={1} minHeight={0}>
        <Box key="people-back" {...edge}>{backRow()}</Box>
        {sectionHead('everyone-h', `Online · ${order.length}`, 0, false)}
        {grid('pc-all', order)}
        {offlineToggle('all-offline')}
        {d.offlineOpen ? grid('pc-all-off', people.offline) : null}
      </Box>
    )
  }
  // In a terminal the pane is about ten rows, so who's here is one line:
  // the active by name, a dot for each, then how many more. A name opens
  // that person; the count opens everyone.
  const peopleLine = () => {
    const on = people.others.filter(s => !s.ghost && !s.isAgent && s.state !== 'offline')
    const active = on.filter(s => s.state === 'active' || s.state === 'online')
    // Up to six, active first, by first name; each stays whole, and the
    // line wraps between names where the pane is narrow.
    const shown = [...active, ...on.filter(s => !active.includes(s))].slice(0, 6)
    // Then who isn't named, as "2 idle · 5 away": it opens the list.
    const unnamed = on.filter(s => !shown.includes(s))
    const more = unnamed.filter(s => active.includes(s)).length
    const idle = unnamed.length - more
    const away = people.others.filter(s => !s.ghost && !s.isAgent && s.state === 'offline').length
    const rest = [more ? `${more} active` : '', idle ? `${idle} idle` : '', away ? `${away} away` : ''].filter(Boolean).join(' · ')
    return (
      <Box key="people-line" flexDirection="row" flexWrap="wrap" alignItems="center" columnGap={1} minWidth={0} {...edge}>
        <Text dimColor size="footnote">Here</Text>
        {shown.map(s => (
          <Box key={`pl-${keyOf(s.name)}-at`} flexShrink={0}>
            {press(`pl-${keyOf(s.name)}`, `Open ${s.name}`, () => act.go({ kind: 'person', name: s.name }), (
              <Text wrap="truncate-end"><Text color={s.state === 'idle' ? 'warning' : 'success'}>●</Text>{` ${s.name.split(/[\s-]/)[0]}`}</Text>
            ))}
          </Box>
        ))}
        {/* You, last, as your face is first on desktop: your own page. */}
        {people.me ? (
          <Box key={`pl-${keyOf(people.me.name)}-at`} flexShrink={0}>
            {press(`pl-${keyOf(people.me.name)}`, 'Open you', () => act.go({ kind: 'person', name: people.me!.name }), <Text dimColor>You</Text>)}
          </Box>
        ) : null}
        {press('pl-all', "Who's here", () => act.go({ kind: 'people' }), <Text dimColor>{rest ? `${rest} ›` : '›'}</Text>)}
      </Box>
    )
  }
  const happening = () => !graphic && !alone ? peopleLine() : Pic && !alone ? peopleGrid() : (
    <Box key="happening" flexDirection="column" gap="xs">
      {alone && short ? null : sectionHead('happening-h', "Here's what's up", 0, false)}
      {alone ? (
        aloneBlock()
      ) : (
        <Box key="happening-list" flexDirection="column">
          {people.others.flatMap(s => withAgents('h', s))}
          {people.me ? withAgents('hme', people.me) : null}
          {people.offline.length
            ? press('h-offline', d.offlineOpen ? 'Hide who is offline' : 'Show who is offline', act.toggleOffline, <Box paddingY="xs" {...edge}>{small('h-offline-t', `${d.offlineOpen ? '▾' : '▸'} Offline · ${people.offline.length}`)}</Box>)
            : null}
          {d.offlineOpen ? people.offline.flatMap(s => withAgents('ho', s)) : null}
        </Box>
      )}
    </Box>
  )
  // The rooms, below what's for you: each opens its conversation. A fixed
  // order, main first, so a room never jumps; All rooms lists the ones you
  // could join too.
  // In auto, what went out today without asking first: who it went to and its
  // first line. A press opens the whole message.
  const sentSection = () =>
    (view.sentForYou ?? []).length ? (
      <Box key="mv-sent" flexDirection="column" gap="xs">
        {sectionHead('mv-sent-h', 'Sent for you', view.sentForYou.length, false)}
        {view.sentForYou.map(x =>
          press(`mv-s-${x.seq}`, `Open the message sent to ${x.to.join(', ') || 'the room'}`, () => act.go({ kind: 'message', seq: x.seq }), (
            <Box flexDirection="column" {...edge}>
              <Text size="footnote" wrap="truncate-end">{`${routeText(routeOf({ from: me ?? 'You', to: x.to }, me, room))}: ${preview(x.body)}`}</Text>
              {small(`mv-s-${x.seq}-ago`, x.ago)}
            </Box>
          )),
        )}
      </Box>
    ) : null

  const movesScreen = () => {
    const mv = moves!
    const youFirst = short && !(alone && !mv.yours.length)
    return (
      // In a terminal the pane is as tall as the window, so home is the part
      // that scrolls (the header above and the message box below stay put):
      // otherwise the terminal shows its foot and cuts the top, For you
      // included. Desktop scrolls the whole pane.
      <Box key="moves" flexDirection="column" gap={short ? 'sm' : 'md'} {...(graphic ? { flexGrow: 1 } : { overflowY: 'scroll' as const, paddingRight: 3 })}>
        {view.connected ? null : <Box key="offline-at" {...edge}>{small('offline', 'Reconnecting…')}</Box>}
        {/* In a short terminal pane For you comes first, so its first item
            shows in the rows a hand-over leaves; who's here follows it.
            Alone with nothing for you, the invite comes first instead. */}
        {youFirst ? null : happening()}
        <Box key="mv-yours" flexDirection="column" gap="sm">
          {sectionHead('mv-yours-h', 'For you', mv.yours.length, true)}
          {mv.yours.length ? mv.yours.map((x, i) => moveRow(x, false, i === 0)) : <Box key="mv-none" {...edge}>{small('mv-none-t', 'Nothing for you right now.')}</Box>}
        </Box>
        {youFirst ? happening() : null}
        {mv.waiting.length ? (
          <Box key="mv-waiting" flexDirection="column" gap="sm">
            {sectionHead('mv-waiting-h', 'Waiting on', mv.waiting.length, false)}
            {mv.waiting.map(x => moveRow(x, true))}
          </Box>
        ) : null}
        {sentSection()}
        <Box key="mv-foot" flexDirection="column" gap="xs">
          {mv.closed.length
            ? press('mv-closed', d.closedOpen ? 'Hide what closed' : 'Show what closed on GitHub', act.toggleClosed, (
                <Text size="footnote" dimColor>{`✓ ${mv.closed.length} closed on GitHub ${d.closedOpen ? '▴' : '▾'}`}</Text>
              ))
            : null}
          {d.closedOpen
            ? mv.closed.map(x => (
                <Box key={`mv-c-${keyOf(x.key)}`} flexDirection="column" {...edge}>
                  <Text size="footnote" wrap="truncate-end">{x.line}</Text>
                  {small(`mv-c-${keyOf(x.key)}-why`, `${x.why ?? 'closed'} · ${x.ago}`)}
                </Box>
              ))
            : null}
        </Box>
      </Box>
    )
  }

  // On an opened move: its one main action, which starts the sentence in
  // Claude's prompt (the person presses Enter there), and Done.
  const moveActs = (m: Msg) => {
    const x = moveAt(m.seq)
    if (!x || !moves?.yours.includes(x)) return null
    const pr = x.pr
    const where = pr ? `${pr.url}` : ''
    const main =
      x.kind === 'review' && pr
        ? { label: 'Review it', text: `Review ${where} (${x.who} asked in #${x.seq})` }
        : (x.kind === 'changes' || x.kind === 'comments') && pr
          ? { label: 'Fix it', text: `Apply ${x.who}'s review on ${where}` }
          : x.kind === 'fix' && pr
            ? { label: 'Fix it', text: `Apply ${x.who}'s notes in #${x.seq} on ${where}` }
            : x.kind === 'approved' && pr
              ? { label: 'Merge it', text: `Merge ${where}` }
              : null
    const prLine = pr ? `${pr.title ? pr.title : `PR ${pr.number}`} · ${pr.state}` : null
    // Nothing left to draw: the bar (the terminal's words) holds the rest.
    if (!main && !prLine) return graphic ? <Box key="mv-acts" /> : null
    return (
      <Box key="mv-acts" flexDirection="column" gap="xs">
        {prLine ? small('mv-acts-pr', prLine) : null}
        <Box flexDirection="row" alignItems="center" gap="sm" flexWrap="wrap">
          {/* No Reply here: the box under the message is the reply. */}
          {main ? <Button key="mv-main" label={main.label} variant="primary" onPress={() => act.fill(main.text, { room: x.room, seq: x.seq, what: main.label.split(' ')[0]!.toLowerCase() })} /> : null}
          {/* Draft, On it and Done are on the bar, the terminal's words. */}
        </Box>
      </Box>
    )
  }

  const roomScreen = () => {
    if (moves && !d.roomOpen) return movesScreen()
    // With Whose move, its list is For you, so the room shows every message.
    const onlyForYou = d.forYouOnly && !moves
    const forYou = view.needsYou.map(n => find(n.seq)).filter((m): m is Msg => m !== null && forMe(m))
    const seqs = new Set(heard.map(h => h.seq))
    const all = onlyForYou
      ? forYou
      : [...timelineOf(heard).map(h => find(h.seq) ?? h), ...forYou.filter(m => !seqs.has(m.seq))].sort((a, b) => b.seq - a.seq)
    const shown = all.slice(0, d.shown).reverse()
    const earlier = all.length - shown.length
    const firstNew = shown.findIndex(m => fresh.has(m.seq))
    // Where the new messages start: a line either side of New on desktop
    // (a Box can't be one pixel tall, so a bordered Box with no height);
    // a short drawn line in the terminal.
    const rule = (key: string) => <Box key={key} flexGrow={1} height={0.06} backgroundColor={RULE} />
    const rows: RenderNode[] = []
    if (earlier) rows.push(press('older', `Show ${earlier} earlier`, act.more, <Box flexDirection="row" {...edge}><Text dimColor size="footnote">{`↑ ${earlier} earlier`}</Text></Box>))
    shown.forEach((m, i) => {
      if (i === firstNew && i > 0) {
        rows.push(
          graphic ? (
            <Box key="new-sep" flexDirection="row" alignItems="center" gap={1} paddingY="xs">
              {rule('new-sep-l')}
              <Box flexShrink={0}>{small('new-sep-t', 'New')}</Box>
              {rule('new-sep-r')}
            </Box>
          ) : (
            small('new-sep', '── New ──')
          ),
        )
      }
      rows.push(messageRow(m, 'tl', i === 0 || i === firstNew, i === shown.length - 1 || i + 1 === firstNew))
    })
    // In a short terminal pane the way back, the room's name and who's here
    // share a line.
    const roomHead = moves ? (
      <Box key="room-head" flexDirection="row" alignItems="center" gap="sm" {...edge}>
        {press('to-house', 'Back to Rooms', () => act.tab('rooms'), <Text dimColor size="footnote">‹ Rooms</Text>)}
        <Text weight="semibold">{`#${room}`}</Text>
        {short ? <Box key="room-head-faces" flexGrow={1} minWidth={0}>{facesRow()}</Box> : null}
      </Box>
    ) : null
    return (
      <Box key="room" flexDirection="column" gap="sm" flexGrow={1} {...(graphic ? {} : { minHeight: 0 })}>
        {roomHead}
        {roomHead && short ? null : facesRow()}
        {view.connected ? null : <Box key="offline-at" {...edge}>{small('offline', 'Reconnecting…')}</Box>}
        {/* In a terminal the messages are what scrolls: the header above
            and the box below stay in sight, so the newest message and the
            box show at any height. */}
        <Box key="timeline" flexDirection="column" flexGrow={1} {...(graphic ? { justifyContent: 'flex-end' as const } : { gap: 'sm' as const, minHeight: 0, overflowY: 'scroll' as const })}>
          {rows.length ? rows : alone && !onlyForYou ? aloneBlock() : <Box key="empty-at" {...edge}>{small('empty', onlyForYou ? 'Nothing waits on you.' : 'Nothing here yet. Say what you’re on below.')}</Box>}
        </Box>
      </Box>
    )
  }

  // ------------------------------------------------------------ inside a message

  // Opening any message opens its whole thread, as in Slack: the first
  // message on top, every reply under it in order.
  // The hover bar on an opened message and on each reply: the same as in
  // the room, minus Reply, which is the box at the foot.
  // The terminal draws the same as words under the message.
  const openedBar = (key: string, x: Msg, draft: boolean) => {
    const num = <Box key={`${key}-num`} paddingX={1}><Text size="caption" dimColor>{`#${x.seq}`}</Text></Box>
    const drawn = (items: (Tool | null)[]) => (graphic ? toolBar(key, items, num) : toolWords(`${key}-tools`, items))
    // Yours: only while you wait on someone for it, the same two as Waiting
    // on: Nudge, or Done to stop waiting.
    if (x.from === me) {
      const w = moves?.waiting.find(v => (!v.room || v.room === room) && (v.seq === x.seq || v.key.startsWith(`seq:${x.seq}|`)))
      if (!w) return null
      return drawn([
        tool(`${key}-nudge`, `Nudge ${w.who}: your Claude drafts a follow-up`, 'Nudge', 'nudge', () => act.fill(`Draft a follow-up to my ${x.kind === 'ask' ? 'question' : 'message'} #${x.seq}${w.room ? ` in #${w.room}` : ''}, for ${w.who}`)),
        tool(`${key}-stop`, `Done: you're not waiting on ${w.who} any more`, 'Done', 'done', () => act.stopWaiting(w)),
      ])
    }
    const r: HouseReply = { seq: x.seq, from: x.from, kind: x.kind }
    const onIt = x.needs ? x.needs.mine === 'seen' : (x.reactions ?? []).some(a => a.who === me && a.what === 'seen')
    return drawn([
      draft && !x.needs?.draft ? tool(`${key}-draft`, 'Ask your Claude for a draft', 'Draft', 'claude', () => act.draft(r)) : null,
      onIt ? null : tool(`${key}-seen`, `On it: tell ${x.from} you're on it`, 'On it', 'seen', () => act.react(x, 'seen')),
      tool(`${key}-done`, `Done: tell ${x.from} it's done`, 'Done', 'done', () => act.react(x, 'done')),
    ])
  }
  // A message here you can act on greys under the pointer, as a room row
  // does, so the bar sits on the edge of what it acts on.
  // Every message keeps the same room around it, so lit or not they line up.
  const waitingOn = (seq: number) => Boolean(moves?.waiting.some(v => (!v.room || v.room === room) && (v.seq === seq || v.key.startsWith(`seq:${seq}|`))))
  const lit = (x: { from: string; seq: number }) => (graphic ? { paddingRight: 'sm' as const, paddingY: 'xs' as const, ...round, ...(x.from !== me || waitingOn(x.seq) ? { hover: { backgroundColor: CARD } } : {}) } : {})
  const messageScreen = (opened: number) => {
    const seq = rootOf(opened, heard)
    const m = find(seq)
    if (!m) return <Box key="message" flexDirection="column" gap="sm" {...edge}>{[backRow(), small('gone', 'This message is no longer kept here.')]}</Box>
    const t = threadOf(seq, heard)
    const seat = seatOf(people, m.from)
    const reacted = reactionLine(m, me)
    const mine = forMe(m)
    // A reply Claude drafted for it, held for the person: in place of "No
    // reply yet" and of asking for a draft.
    const held = m.from === me ? undefined : (m.needs?.draft ?? moves?.yours.find(x => x.seq === seq && (!x.room || x.room === room))?.draft)
    const waiting = !held && m.kind === 'ask' && !t.replies.length && !(m.reactions ?? []).some(r => r.what === 'done')
    return (
      <Box key="message" flexDirection="column" gap="sm" flexGrow={1} minHeight={0} {...edge} {...(graphic ? { overflowY: 'scroll' as const } : {})}>
        {backRow()}
        {/* In a terminal the thread is what scrolls, under ‹ Back: a long
            one never pushes the box below out of sight. */}
        <Box key="thread" flexDirection="column" gap="sm" flexGrow={1} minHeight={0} {...(graphic ? {} : { overflowY: 'scroll' as const })}>
        <Box key="msg" flexDirection="row" alignItems="flex-start" gap={1} {...lit(m)}>
          {face('msg-face', { name: m.from, colour: m.colour ?? seat?.colour, initials: m.initials ?? seat?.initials, isAgent: seat?.isAgent, role: seat?.role, look: m.look ?? seat?.look }, 30)}
          <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0} gap="xs">
            {head('msg-head', routeOf(m, me, room), shortAgo(m.ago))}
            <Markdown key="msg-body" text={m.body} />
            {waiting ? small('msg-wait', '○ No reply yet') : null}
            {reacted ? small('msg-react', reacted) : null}
            {held ? draftBlock('msg', { seq: m.seq, from: m.from, kind: m.kind }, held, { after: 'back', foot: true }) : null}
            {moveActs(m)}
            {graphic ? null : openedBar('msg-bar', m, !held)}
          </Box>
          {graphic ? openedBar('msg-bar', m, !held) : null}
        </Box>
        {t.replies.map(r => {
          const rs = seatOf(people, r.from)
          return (
            <Box key={`re-${r.seq}`} flexDirection="row" alignItems="flex-start" gap={1} paddingLeft={graphic ? 4 : 2} minWidth={0} {...lit(r)}>
              {face(`re-${r.seq}-face`, { name: r.from, colour: r.colour ?? rs?.colour, initials: r.initials ?? rs?.initials, isAgent: rs?.isAgent, role: rs?.role }, 22)}
              <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
                {head(`re-${r.seq}-head`, routeOf(r, me, room), shortAgo(r.ago), 'footnote', true)}
                <Markdown key={`re-${r.seq}-body`} text={r.body} />
                {reactionLine(r, me) ? small(`re-${r.seq}-react`, reactionLine(r, me)) : null}
                {graphic ? null : openedBar(`re-${r.seq}-bar`, find(r.seq) ?? r, false)}
              </Box>
              {graphic ? openedBar(`re-${r.seq}-bar`, find(r.seq) ?? r, false) : null}
            </Box>
          )
        })}
        </Box>
      </Box>
    )
  }

  // ------------------------------------------------------------ who's here

  // The line from an owner's face down past their agents: a column as wide
  // as a face, the line down its middle, the joint turning right to each
  // agent, rounded on the last.
  const line = (key: string, on: boolean) => <Box key={key} width={RAIL_W} flexGrow={1} {...(on ? { backgroundColor: RAIL } : {})} />
  const treeRail = (k: string, last: boolean) =>
    Pic ? (
      <Box key={`${k}-rail`} flexDirection="column" alignItems="center" width={TREE_COL} flexShrink={0}>
        {line(`${k}-rail-up`, true)}
        <Pic key={`${k}-joint`} source={jointSvg(last)} alt="" width={JOINT} height={12} />
        {line(`${k}-rail-down`, !last)}
        {last ? null : <Box key={`${k}-rail-gap`} position="absolute" bottom={-ROW_GAP} height={ROW_GAP} left={(TREE_COL - RAIL_W) / 2} width={RAIL_W} backgroundColor={RAIL} />}
      </Box>
    ) : null
  // A row of the tree: the line's column at the row's own left edge.
  const treeRow = { paddingLeft: TREE_IN, paddingRight: 'sm' as const }

  // `tree` false: an agent listed on its own, as on its owner's page.
  // `trunk`: the owner's face has agents under it, so the line starts there.
  const seatRow = (prefix: string, s: Seat, depth: number, last: boolean, tree = true, trunk = false) => {
    const k = `${prefix}-${keyOf(s.name)}`
    // The dot on the face says here or idle; words only where they add to
    // it: what an agent is on, when someone offline last spoke.
    // The terminal draws no dot, so there idle is said in words.
    // What they're working on is the last thing they said in the room, as
    // nothing else about their work is shared; idle is said in words too, so
    // it doesn't rest on a dot's colour alone.
    // Beside the name: Idle, or when someone offline last spoke. Under it:
    // what they said, as one line however long or many-lined it was.
    const state = s.state === 'offline' ? (s.ago && !s.ghost ? `last said ${s.ago}` : '') : s.state === 'idle' ? 'Idle' : ''
    // In a terminal, what they said only while they're active: an idle
    // person's last words read as news.
    const working = s.state === 'offline' || (!graphic && s.state === 'idle') ? '' : (s.said ?? '').replace(/\s+/g, ' ').trim()
    // Ask is on their page; in a terminal a button on every row is noise.
    const canAsk = graphic && !s.me && !(s.isAgent && s.owner === me)
    const rail = Boolean(Pic) && depth > 0 && tree
    // An owner in the tree: the face in a column as wide as the line's, so
    // the line runs on from under it to the agents.
    const owner = Boolean(Pic) && depth === 0 && tree
    const faceAt = owner ? (
      <Box key={`${k}-face-at`} flexDirection="column" alignItems="center" width={TREE_COL} flexShrink={0}>
        <Box paddingTop="xs" />
        {face(`${k}-face`, s, 28, s.state)}
        <Box width={RAIL_W} paddingTop="xs" flexGrow={1} {...(trunk ? { backgroundColor: RAIL } : {})} />
      </Box>
    ) : graphic ? (
      face(`${k}-face`, s, 28, s.state)
    ) : (
      // In a terminal a dot says active or idle: two people's initials can
      // be the same, and a dot is what the eye looks for.
      <Text key={`${k}-dot`} {...(s.state === 'offline' || s.ghost ? { dimColor: true } : { color: s.state === 'idle' ? 'warning' : 'success' })}>{s.state === 'offline' || s.ghost ? '○' : '●'}</Text>
    )
    const row = (
      <Box key={`${k}-at`} flexDirection="row" alignItems="center" gap="sm" paddingRight="sm" minWidth={0} {...(graphic ? {} : { paddingLeft: 'sm' as const, paddingY: 'xs' as const })} {...(rail ? { flexGrow: 1 } : {})}>
        <Box flexGrow={1} flexShrink={1} minWidth={0}>
          <Button key={pressedKey(k)} label={`Open ${s.name}`} plain onPress={pressing(k, () => act.go({ kind: 'person', name: s.name }))}>
            <Box flexDirection="row" alignItems={owner ? 'stretch' : 'center'} gap={1} minWidth={0} {...(graphic ? { ...(owner ? { paddingLeft: TREE_IN, paddingRight: 'sm' as const } : { paddingX: 'sm' as const }), paddingY: owner ? 0 : ('xs' as const) } : depth ? { paddingLeft: 1 } : {})}>
              {depth && !graphic ? <Text dimColor>{last ? '└' : '├'}</Text> : null}
              {faceAt}
              <Box flexDirection="column" flexShrink={1} minWidth={0} alignSelf="center">
                <Text wrap="truncate-end">
                  <Text weight={depth ? 'regular' : 'semibold'} dimColor={s.state === 'offline' || s.ghost}>
                    {s.me ? 'You' : depth ? seatLabel(s) : s.name}
                  </Text>
                  {state ? <Text size="footnote" dimColor>{` ${state}`}</Text> : null}
                </Text>
                {working ? small(`${k}-working`, working) : null}
              </Box>
            </Box>
          </Button>
        </Box>
        {owner && trunk ? <Box key={`${k}-trunk-gap`} position="absolute" bottom={-ROW_GAP} height={ROW_GAP} left={TREE_X} width={RAIL_W} backgroundColor={RAIL} /> : null}
        {canAsk ? (
          <Box {...(graphic ? { display: 'none' as const, hover: { display: 'flex' as const } } : {})}>
            <Button key={`${k}-ask`} label={`Ask ${s.isAgent ? seatLabel(s) : s.name}`} variant="secondary" onPress={() => act.ask(s)}>
              <Text size="footnote">Ask</Text>
            </Button>
          </Box>
        ) : null}
      </Box>
    )
    return rail ? (
      <Box key={`${k}-tree`} flexDirection="row" {...treeRow}>
        {treeRail(k, last)}
        {row}
      </Box>
    ) : (
      row
    )
  }

  const withAgents = (prefix: string, s: Seat, newAgent = false) => [
    seatRow(prefix, s, 0, false, true, s.agents.length > 0 || newAgent),
    ...s.agents.map((a, i) => seatRow(prefix, a, 1, i === s.agents.length - 1 && !newAgent)),
  ]

  const peopleScreen = () => moves && Pic && !alone ? everyoneScreen() : (
    <Box key="people" flexDirection="column" gap="sm" flexGrow={1} minHeight={0}>
      {moves && !graphic ? (
        // In a terminal, a title and the way back, not a strip of initials.
        <Box key="people-top" flexDirection="row" alignItems="center" gap={1} {...edge}>
          {backRow()}
          <Text weight="semibold">{`Who's here · ${people.others.filter(o => !o.ghost && !o.isAgent && o.state !== 'offline').length + 1} online`}</Text>
        </Box>
      ) : facesRow()}
      {alone ? aloneBlock() : null}
      <Box key="here" flexDirection="column" {...(graphic ? { overflowY: 'scroll' as const } : {})}>
        {alone || looking ? null : inviteRow()}
        {people.others.flatMap(s => withAgents('p', s))}
        {people.offline.length
          ? press('offline', d.offlineOpen ? 'Hide who is offline' : 'Show who is offline', act.toggleOffline, <Box paddingY="xs" {...edge}>{small('offline-t', `${d.offlineOpen ? '▾' : '▸'} Offline · ${people.offline.length}`)}</Box>)
          : null}
        {d.offlineOpen ? people.offline.flatMap(s => withAgents('o', s)) : null}
        {people.me ? withAgents('me', people.me, true) : null}
        {people.me && !looking
          ? (() => {
              const add = press('new-agent', 'New agent: ask your Claude in the chat', act.makeAgent, (
                <Box flexDirection="row" alignItems="center" gap={1} paddingLeft={Pic ? 'sm' : 1} paddingRight="sm" paddingY="xs">
                  {Pic ? null : <Text dimColor>└</Text>}
                  {Pic ? <Pic key="new-agent-face" source={NEW_SVG} alt="+" width={28} height={28} /> : <Text dimColor>[+]</Text>}
                  <Text dimColor={!d.making}>{d.making ? 'Ask in your chat' : 'New agent'}</Text>
                  <Text dimColor>↗</Text>
                </Box>
              ))
              return Pic ? (
                <Box key="new-agent-tree" flexDirection="row" {...treeRow}>
                  {treeRail('new-agent', true)}
                  {add}
                </Box>
              ) : (
                add
              )
            })()
          : null}
      </Box>
    </Box>
  )

  const personScreen = (name: string) => {
    const s = seatOf(people, name)
    if (!s) return <Box key="person" flexDirection="column" gap="sm" {...edge}>{[backRow(), small('left', `${name} isn't in this room now.`)]}</Box>
    const owner = s.isAgent && s.owner ? seatOf(people, s.owner) : null
    const mineAgent = Boolean(s.isAgent && owner?.me)
    const theirs = heard.filter(h => h.from === s.name).slice(0, 5)
    const state = s.state === 'offline' ? 'Offline' : s.state === 'idle' ? 'Idle' : 'Here now'
    return (
      <Box key="person" flexDirection="column" gap="sm" flexGrow={1} minHeight={0} {...(graphic ? { overflowY: 'scroll' as const } : {})}>
        <Box key="person-back" {...edge}>{backRow()}</Box>
        <Box key="who" flexDirection="row" alignItems="center" gap={1} {...edge}>
          {face('who-face', s, 36, s.state)}
          <Box flexDirection="column" flexShrink={1} minWidth={0}>
            <Text weight="semibold" wrap="truncate-end">{s.me ? 'You' : mineAgent ? `Your ${seatLabel(s).toLowerCase()}` : s.name}</Text>
            {small('who-state', s.isAgent && owner ? `${owner.me ? 'Your' : `${owner.name}’s`} agent · ${state}` : state)}
          </Box>
        </Box>
        {view.work[s.name]?.tags.length ? <Box key="who-good" {...edge}>{small('who-good-t', view.work[s.name]!.tags.join(' · '))}</Box> : null}
        {view.work[s.name]?.now ? (
          <Box key="who-now" flexDirection="column" {...edge}>
            <Text size="footnote" dimColor>Now</Text>
            <Text wrap="wrap">{view.work[s.name]!.now}</Text>
          </Box>
        ) : null}
        {s.isAgent && owner && !owner.me ? press('owner', `Open ${owner.name}`, () => act.go({ kind: 'person', name: owner.name }), <Box {...edge}>{small('owner-t', `${owner.name} made it ›`)}</Box>) : null}
        {s.said ? <Box key="said-at" {...edge}><Text key="said" maxLines={3} wrap="wrap">{s.said}</Text></Box> : null}
        {s.me ? null : (
          <Box key="person-acts" flexDirection="row" gap="sm" {...edge}>
            {mineAgent ? (
              <Button key="stop" label="Stop it" variant="secondary" onPress={() => act.stopAgent(s)} />
            ) : (
              <Button key="ask" label={`Ask ${s.isAgent ? seatLabel(s) : s.name}`} variant="primary" onPress={() => act.ask(s)} />
            )}
          </Box>
        )}
        {s.agents.map((a, i) => seatRow('pa', a, 1, i === s.agents.length - 1, false))}
        {theirs.length ? <Box key="recent" flexDirection="column" gap="xs">{[<Box key="recent-h-at" {...edge}>{small('recent-h', 'Recent')}</Box>, ...theirs.map(m => messageRow(m, 'pr'))]}</Box> : null}
      </Box>
    )
  }

  // ------------------------------------------------------------ rooms

  // Every room as a card, the one you're in darker: its name, what's new
  // or how many are in it, and a press to open it (or look in, if not
  // joined).
  // The Rooms tab: every room as a card, with its newest message as a
  // glimpse, the ones you're in first. A press opens the room (Back comes
  // here); one you're not in is looked into before joining.
  const roomsScreen = () => {
    const people_ = people
    const order = (r: { joined: boolean; here: boolean }) => (r.here || r.joined ? 0 : 1)
    const rooms = view.list.map((r, i) => ({ r, i })).sort((a, b) => order(a.r) - order(b.r) || a.i - b.i).map(x => x.r)
    return (
      <Box key="rooms" flexDirection="column" gap={graphic ? 'sm' : 'xs'} flexGrow={1} minHeight={0} {...(graphic ? {} : { overflowY: 'scroll' as const })}>
        {rooms.map(r => {
          const k = `room-${keyOf(r.name)}`
          const n = r.needsYou + r.unread
          const extra = view.joinable.find(j => j.name === r.name)
          const people = extra?.people ?? r.people ?? 0
          const count_ = r.needsYou ? <Text size="footnote" color="claude" weight="semibold">{`${r.needsYou} for you`}</Text> : n ? <Text size="footnote" dimColor>{`${n} new`}</Text> : null
          const said = r.last ? `${r.last.from === me ? 'You' : r.last.from}: “${r.last.quote}”` : null
          const label = r.here ? `Open #${r.name}, the room you're in` : r.joined ? `Open #${r.name}` : `Look in #${r.name}`
          const open = () => (r.here ? act.tab('room') : r.joined ? act.openRoom(r.name, true) : act.go({ kind: 'peek', name: r.name }))
          if (!graphic) {
            // A line each in a terminal: name, count, the glimpse cut short.
            return (
              <Box key={`${k}-at`} flexShrink={0}>
                {press(k, label, open, (
                  <Text wrap="truncate-end">
                    <Text dimColor>#</Text>
                    <Text weight={r.here ? 'semibold' : 'regular'} dimColor={!r.joined && !r.here}>{r.name}</Text>
                    {r.needsYou ? <Text color="claude" weight="semibold">{` ${r.needsYou}`}</Text> : n ? <Text dimColor>{` ${n}`}</Text> : null}
                    {said ? <Text dimColor>{`  ${said}`}</Text> : !r.joined && !r.here ? <Text dimColor>{'  '}<Text dimColor>{`${people} ${people === 1 ? 'person' : 'people'} · not joined`}</Text></Text> : null}
                  </Text>
                ))}
              </Box>
            )
          }
          return (
            <Box key={`${k}-at`} flexDirection="column">
              <Button key={pressedKey(k)} label={label} plain onPress={pressing(k, open)}>
                <Box flexDirection="column" gap="xs" minWidth={0} paddingX="sm" paddingY="sm" {...round} backgroundColor="rgba(128,128,128,0.06)">
                  <Box flexDirection="row" alignItems="center" gap={1} minWidth={0}>
                    <Text dimColor>#</Text>
                    <Box flexGrow={1} flexShrink={1} minWidth={0}>
                      <Text weight="semibold" dimColor={!r.here && !r.joined} wrap="truncate-end">{r.name}</Text>
                    </Box>
                    {r.joined || r.here ? count_ : <Text size="footnote" dimColor>Join ›</Text>}
                  </Box>
                  {said ? (
                    <Box flexDirection="row" alignItems="center" gap={1} minWidth={0}>
                      {/* Who said it, as their face. */}
                      {Pic ? <Box flexShrink={0}>{face(`${k}-face`, seatOf(people_, r.last!.from) ?? { name: r.last!.from }, 20)}</Box> : null}
                      <Box flexGrow={1} flexShrink={1} minWidth={0}>
                        <Text size="footnote" dimColor={!r.unread && !r.needsYou} maxLines={2} wrap="wrap">{said}</Text>
                      </Box>
                      {small(`${k}-ago`, shortAgo(r.last!.ago))}
                    </Box>
                  ) : small(`${k}-sub`, r.joined || r.here ? 'Nothing said yet' : `${people} ${people === 1 ? 'person' : 'people'} · not joined`)}
                </Box>
              </Button>
            </Box>
          )
        })}
        {looking ? null : (
          <Box key="new-room-at" flexDirection="row" paddingTop="xs" {...edge}>
            <Button key="new-room" label="+ New room" variant="secondary" onPress={() => (screen.kind === 'newroom' ? act.back() : act.go({ kind: 'newroom' }))} />
          </Box>
        )}
      </Box>
    )
  }

  // ------------------------------------------------------------ coffeehouses

  // Your coffeehouses on this computer, from the name in the top row: the
  // one on screen first, then the others, each with what is for you there.
  // Picking one switches the whole pane to it; this folder's own is marked.
  const housesScreen = () => {
    const shownName = looking ?? view.title ?? 'This coffeehouse'
    return (
      <Box key="houses" flexDirection="column" gap="xs" flexGrow={1} minHeight={0} {...(graphic ? { overflowY: 'scroll' as const } : {})}>
        {press('house-here', `${shownName}, the one on screen`, act.back, (
          <Box flexDirection="row" alignItems="center" gap={1} minWidth={0} {...(graphic ? { paddingX: 'sm' as const, paddingY: 'xs' as const } : {})}>
            <Box flexGrow={1} flexShrink={1} minWidth={0}>
              <Text weight="semibold" wrap="truncate-end">{shownName}</Text>
            </Box>
            {small('house-here-n', looking ? '✓ open' : '✓ this folder')}
          </Box>
        ), true)}
        {houses.map(other => {
          const k = `house-${keyOf(other.name)}`
          const said = other.ask ? `${other.ask.from} asked you${other.ask.room !== 'main' ? ` in #${other.ask.room}` : ''}: “${other.ask.quote}”` : other.forMe ? null : 'Quiet'
          return press(k, `Open ${other.name}${other.home ? ", this folder's" : ''}${other.forMe ? `, ${other.forMe} for you` : ''}`, () => act.house(other.home ? null : other.name), (
            <Box flexDirection="column" gap="xs" minWidth={0} {...(graphic ? { paddingX: 'sm' as const, paddingY: 'xs' as const } : {})}>
              <Box flexDirection="row" alignItems="center" gap={1} minWidth={0}>
                <Box flexGrow={1} flexShrink={1} minWidth={0}>
                  <Text wrap="truncate-end">{other.name}</Text>
                </Box>
                {other.forMe ? <Text size="footnote" color="claude" weight="semibold">{`${other.forMe} for you`}</Text> : other.home ? small(`${k}-home`, 'this folder') : null}
              </Box>
              {said ? <Text size="footnote" dimColor maxLines={2} wrap="wrap">{said}</Text> : null}
            </Box>
          ))
        })}
        <Box key="houses-how" paddingTop="xs" {...edge}>
          <Text size="footnote" dimColor wrap="wrap">{`Each keeps its own rooms and relay. Opening one changes the pane only: Claude in this folder stays in ${looking ? homeName : (view.title ?? 'this coffeehouse')}.`}</Text>
        </Box>
      </Box>
    )
  }

  // On desktop the same list is a small menu under the name, over whatever
  // was on screen: a line each, the count in orange, ✓ on the one shown.
  // Picking one, the name again or Esc closes it.
  const housesMenu = () => {
    const shownName = looking ?? view.title ?? 'This coffeehouse'
    // Full-width rows that sit flush, so one's hover never spills onto the
    // next: a plain button each, with no pill of its own.
    const row = (key: string, label: string, name: string, onPress: () => void, right: RenderNode | null) => (
      <Box key={`${key}-at`} flexDirection="column" width="100%">
        <Button key={pressedKey(key)} label={label} plain onPress={pressing(key, onPress)}>
          <Box flexDirection="row" alignItems="center" gap={1} minWidth={0} width="100%" paddingX="sm" paddingY="xs">
            <Box flexGrow={1} flexShrink={1} minWidth={0}>
              <Text size="footnote" wrap="truncate-end">{name}</Text>
            </Box>
            {right}
          </Box>
        </Button>
      </Box>
    )
    return (
      <Box key="houses-menu" position="absolute" top={2.4} left={0.5} width={34} flexDirection="column" backgroundColor="inverseText" borderStyle="round" borderColor={RULE} padding="xs">
        {row('house-here', `${shownName}, the one on screen`, shownName, act.back, <Text size="footnote" dimColor>✓</Text>)}
        {houses.map(other =>
          row(`house-${keyOf(other.name)}`, `Open ${other.name}${other.home ? ", this folder's" : ''}${other.forMe ? `, ${other.forMe} for you` : ''}`, other.name, () => act.house(other.home ? null : other.name), other.forMe ? <Text size="footnote" color="claude" weight="semibold">{String(other.forMe)}</Text> : null),
        )}
      </Box>
    )
  }

  const peekScreen = (name: string) => {
    const r = view.joinable.find(j => j.name === name)
    return (
      <Box key="peek" flexDirection="column" gap="sm" flexGrow={1} minHeight={0} {...edge}>
        <Box key="peek-head" flexDirection="row" alignItems="center" gap={1}>
          <Text dimColor>#</Text>
          <Text weight="semibold" wrap="truncate-end">{name}</Text>
        </Box>
        {small('peek-who', r ? `${r.people} ${r.people === 1 ? 'person' : 'people'} in it${r.by ? `, made by ${r.by}` : ''}` : 'A room in this coffeehouse')}
        <Text key="peek-note" dimColor wrap="wrap">You'll see what's said here once you join.</Text>
      </Box>
    )
  }

  // ------------------------------------------------------------ the foot

  const composer = (target: Target) => {
    const asking = target.to ? seatOf(people, target.to) : null
    const toLabel = asking ? (asking.isAgent && asking.owner === me ? `your ${seatLabel(asking).toLowerCase()}` : asking.isAgent ? seatLabel(asking) : asking.name) : target.to
    const placeholder = target.to ? `Ask ${toLabel}` : target.reply ? `Reply to ${target.reply.from}` : `Message #${room}`
    const long = d.longDraft
    return (
      <Box key="composer" flexDirection="column" gap="xs" {...edge}>
        {target.to ? (
          <Box key="asking" flexDirection="row" alignItems="center" gap={1}>
            {asking ? face('asking-face', asking, 18) : null}
            <Box flexGrow={1} flexShrink={1} minWidth={0}>{small('asking-t', `Asking ${toLabel}`)}</Box>
          </Box>
        ) : null}
        {Input ? (
          // The field is the box: on desktop it takes two lines (one line
          // keeps a fixed width there) and fills the row, with the round
          // send icon at its foot. The terminal keeps a worded Send.
          <Box key="say-at" flexDirection="row" alignItems="flex-end" gap="sm" minWidth={0}>
            <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
              <Input key="say" placeholder={placeholder} {...(d.drawnDraft === null ? {} : { value: d.drawnDraft })} rows={long ? 3 : graphic ? 2 : 1} {...(Pic ? {} : { submitLabel: d.sending ? 'Sending' : 'Send' })} onInput={value => act.type(value)} onSubmit={value => act.send(value, target)} />
            </Box>
            {Pic ? sendIcon('say-send', d.hasDraft, () => act.sendTyped(target, 'foot')) : null}
          </Box>
        ) : null}
        {looking ? small('looking-how', `Goes out in ${looking}. Claude in this folder stays in ${homeName}.`) : null}
      </Box>
    )
  }

  // A sheet at the foot, over the room: its title, then what it holds. Esc
  // or Back closes it, as everything else.
  const sheet = (key: string, title: string, children: (RenderNode | null)[]) => (
    <Box key={key} flexDirection="column" gap="md" {...(graphic ? { backgroundColor: CARD, paddingX: 'sm' as const, paddingY: 'md' as const, ...round } : {})}>
      <Text key={`${key}-top`} weight="semibold" wrap="truncate-end">{title}</Text>
      {keep(children)}
    </Box>
  )

  // Someone already in the coffeehouse is added by name; someone new gets
  // an invite. Main has everyone, so it only invites.
  const byName = room !== 'main' && Input
  const addSheet = () =>
    sheet('add', `Add people to #${room}`, [
      byName ? (
        <Box key="by-name" flexDirection="column" gap="xs">
          {small('by-name-h', 'Already in this coffeehouse')}
          <Box key="add-name-row" flexDirection="row" alignItems="center" gap="sm">
            <Box flexGrow={1} flexShrink={1} minWidth={0}>
              <Input key="add-name" placeholder="Name" value={d.addName} autoFocus rows={1} submitLabel="Add" onInput={value => act.typeAdd(value)} onSubmit={value => act.addPeople(room, value)} />
            </Box>
          </Box>
          {small('by-name-how', 'Nothing is sent to them.')}
        </Box>
      ) : null,
      byName ? small('new-h', 'New to it') : null,
      d.invite ? (
        <Box key="code" flexDirection="column" gap="xs">
          <Box key="code-box" {...(graphic ? { backgroundColor: CHIP, paddingX: 'sm' as const, paddingY: 'sm' as const, ...round } : {})}>
            <Text mono wrap="wrap">{d.invite.join}</Text>
          </Box>
          <Box key="copy-row" flexDirection="row" alignItems="center" gap={1}>
            <Button key="copy" label={d.copied ? '✓ Copied' : 'Copy invite'} variant="primary" onPress={act.copyInvite} />
            {small('once', d.invite.oneTime ? 'Works once, for one person' : 'Works for anyone you send it to')}
          </Box>
        </Box>
      ) : (
        <Box key="make" flexDirection="column" gap="xs">
          <Box flexDirection="row">
            <Button key="make-invite" label="Make an invite link" variant={byName ? 'secondary' : 'primary'} onPress={act.makeInvite} />
          </Box>
          {small('how', 'Send it by DM. They paste it into their Claude.')}
        </Box>
      ),
      unlistLine(),
    ])

  const newRoomSheet = () =>
    sheet('newroom', 'New room', [
      Input ? (
        <Box key="room-name-row" flexDirection="row" alignItems="center" gap="sm">
          <Box flexDirection="row" alignItems="center" gap="xs" flexGrow={1} flexShrink={1} minWidth={0}>
            <Text dimColor>#</Text>
            <Box flexGrow={1} flexShrink={1} minWidth={0}>
              <Input key="room-name" placeholder="room-name" value={d.roomName} autoFocus rows={1} submitLabel="Create" onInput={value => act.typeRoom(value)} onSubmit={value => act.createRoom(value)} />
            </Box>
          </Box>
        </Box>
      ) : null,
      small('newroom-how', 'Lowercase letters, digits and hyphens.'),
      <Box key="private-at" flexDirection="row" {...ROOMY.out}>
        <Button key="private" label={`Private room: ${d.roomPrivate ? 'on' : 'off'}`} plain onPress={act.togglePrivate}>
          <Box flexDirection="row" alignItems="center" gap="sm" flexGrow={1} {...ROOMY.in}>
            {Pic ? <Box flexShrink={0}><Pic source={checkSvg(d.roomPrivate)} alt="" width={ICON} height={ICON} /></Box> : <Text {...(d.roomPrivate ? { color: 'claude' } : { dimColor: true })}>{d.roomPrivate ? '[x]' : '[ ]'}</Text>}
            <Box flexDirection="column">
              <Text>Private</Text>
              {small('private-how', 'Only people you add can see it.')}
            </Box>
          </Box>
        </Button>
      </Box>,
    ])

  // Settings: how faces look, shown, not described. Two choices, each with
  // three real faces from this room drawn that way.
  // Settings, a page of its own with ‹ back to where it was opened from.
  // How to use, for someone new: a welcome, the ways teams use Coffeehouse,
  // each with a short note and a Try it that puts the start of a draft in the
  // chat (nothing is sent from here), and last what keeps them in control.
  // One use, or the hello: its title, a short note, and its Try it.
  const howToCard = (u: HowToUse, title: string) => (
    <Box key={`howto-${u.key}`} flexDirection="column" gap="xs" {...(graphic ? { backgroundColor: CARD, paddingX: 'sm' as const, paddingY: 'sm' as const, ...round } : edge)}>
      <Text key={`howto-${u.key}-t`} weight="semibold">{title}</Text>
      <Text key={`howto-${u.key}-l`} dimColor wrap="wrap">{u.line}</Text>
      <Box key={`howto-${u.key}-try-row`} flexDirection="row">
        {press(`howto-try-${u.key}`, `Try it: ${u.title}`, () => act.tryIt(u.key, u.tryIt), <Text color="claude">Try it ›</Text>)}
      </Box>
    </Box>
  )
  const howToScreen = () => (
    <Box key="howto" flexDirection="column" gap="md" flexGrow={1} minHeight={0} {...(graphic ? { overflowY: 'scroll' as const } : {})}>
      {/* Room between the welcome's lines, so it doesn't read as one blob. */}
      <Box key="howto-top" flexDirection="column" gap={graphic ? 'md' : 1} {...edge}>
        {backRow()}
        <Text key="howto-hello" weight="semibold">Hello there! Welcome to Coffeehouse!</Text>
        <Text key="howto-lead" wrap="wrap">Coffeehouse helps you get more done by facilitating collaboration between your teammates and their agents.</Text>
      </Box>
      {/* For anyone unsure where to start: a hello, before the ways teams use it. */}
      {howToCard(HOW_TO_HELLO, HOW_TO_HELLO.title)}
      <Box key="howto-ways-at" {...edge}>
        <Text key="howto-ways" wrap="wrap">{'Here are some of the ways teams use Coffeehouse \u2615\uFE0F'}</Text>
      </Box>
      {/* The terminal draws no card behind each use: a blank line between them. */}
      <Box key="howto-uses" flexDirection="column" gap={graphic ? 'sm' : 1}>
        {HOW_TO_USE.map((u, i) => howToCard(u, `${i + 1}. ${u.title}`))}
      </Box>
      <Box key="howto-try-note" {...edge}>
        <Text size="footnote" dimColor wrap="wrap">Try it puts a request in your chat, for your agent to draft.</Text>
      </Box>
      <Box key="howto-privacy" flexDirection="column" gap={graphic ? 'md' : 1} {...edge}>
        <Text key="howto-privacy-h" weight="semibold">Privacy and control</Text>
        {HOW_TO_PROMISES.map(p => (
          <Text key={`howto-promise-${keyOf(p.name)}`} wrap="wrap">
            <Text weight="semibold">{p.name}</Text>
            {` ${p.line}`}
          </Text>
        ))}
      </Box>
    </Box>
  )

  const settingsScreen = () => {
    const sample = [people.me, ...people.others.slice(0, 1), people.me?.agents[0] ?? people.others.flatMap(s => s.agents)[0]].filter((s): s is Seat => Boolean(s))
    // One of two, so a radio on each row, the picked one filled; the two
    // rows share a card, as one choice.
    const option = (style: FaceStyle, label: string) => {
      const on = d.faces === style
      return (
        <Box key={`faces-${style}-at`} flexDirection="column">
          <Button key={pressedKey(`faces-${style}`)} label={`Faces: ${label}${on ? ', picked' : ''}`} plain onPress={pressing(`faces-${style}`, () => act.setFaces(style))}>
            <Box flexDirection="row" alignItems="center" gap={1} {...(graphic ? { paddingX: 'sm' as const, paddingY: 'sm' as const } : {})}>
              {Pic ? <Box flexShrink={0}><Pic source={radioSvg(on)} alt="" width={ICON} height={ICON} /></Box> : <Text color={on ? 'claude' : undefined} dimColor={!on}>{on ? '◉' : '○'}</Text>}
              <Box flexDirection="row" gap="xs">
                {sample.map(s => face(`faces-${style}-${keyOf(s.name)}`, s, 26, undefined, style))}
              </Box>
              <Box flexGrow={1}>
                <Text>{label}</Text>
              </Box>
            </Box>
          </Button>
        </Box>
      )
    }
    return (
      <Box key="settings" flexDirection="column" gap="md" flexGrow={1} minHeight={0} {...(graphic ? { overflowY: 'scroll' as const } : {})}>
        <Box key="settings-top" flexDirection="column" gap="sm" {...edge}>
          {backRow()}
          <Text weight="semibold">Settings</Text>
        </Box>
        <Box key="faces-at" flexDirection="column" gap="sm">
          <Box key="faces-h-at" {...edge}>{small('faces-h', 'Faces')}</Box>
          <Box key="faces-pick" flexDirection="column">
            {option('initials', 'Initials')}
            {option('characters', 'Characters')}
          </Box>
          {graphic ? null : small('faces-terminal', 'The terminal always shows initials.')}
        </Box>
        {d.faces === 'characters' && Pic && people.me ? characterPicker(people.me) : null}
      </Box>
    )
  }

  // Your character: you, large, then a row for each part, every choice
  // drawn as you with that one thing changed, the one you wear filled.
  // Pictures, not words, so choosing is seeing. Teammates' screens still
  // draw you from your name: the relay doesn't carry a look yet.
  const characterPicker = (you: Seat) => {
    const now = lookOf(you.name, d.look)
    const pick = (key: string, label: string, next: CharacterLook, on: boolean) =>
      press(key, label, () => act.setLook(next), (
        <Box paddingX="xs" paddingY="xs" {...round} {...(on ? { backgroundColor: CHIP } : {})}>
          {face(`${key}-face`, you, 26, undefined, 'characters', next)}
        </Box>
      ))
    const row = (key: string, title: string, choices: RenderNode[]) => (
      <Box key={key} flexDirection="column" gap="xs">
        {small(`${key}-h`, title)}
        <Box flexDirection="row" flexWrap="wrap" gap="xs">
          {choices}
        </Box>
      </Box>
    )
    // A card of its own with an edge, closed until opened: you, and the
    // parts to change once it is.
    const open = d.lookOpen
    return (
      <Box key="you" flexDirection="column" gap="md" {...(graphic ? { paddingX: 'sm' as const, paddingY: 'sm' as const, borderStyle: 'round', borderColor: RULE } : {})}>
        <Box key="look-toggle-at" flexDirection="column" {...ROOMY.out}>
        <Button key="look-toggle" label={open ? 'Close Your character' : 'Change your character'} plain onPress={act.toggleLook}>
          <Box flexDirection="row" alignItems="center" gap={1} {...ROOMY.in}>
            {face('you-face', you, 40, undefined, 'characters')}
            <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
              <Text weight="semibold">Your character</Text>
            </Box>
            {Pic ? <Pic key="look-chevron" source={chevronSvg(open, open)} alt="" width={ICON} height={ICON} /> : <Text dimColor>{open ? '▴' : '▾'}</Text>}
          </Box>
        </Button>
        </Box>
        {open ? (
          <Box key="you-parts" flexDirection="column" gap="sm">
            {row('look-style', 'Hair', LOOK_CHOICES.style.map(style => pick(`look-style-${style}`, `Hair: ${style}`, { ...now, style }, now.style === style)))}
            {now.style === 'knit'
              ? row('look-knit', 'Hat colour', Array.from({ length: LOOK_CHOICES.knit }, (_, knit) => pick(`look-knit-${knit}`, `Hat colour ${knit + 1}`, { ...now, knit }, now.knit === knit)))
              : row('look-hair', 'Hair colour', Array.from({ length: LOOK_CHOICES.hair }, (_, hair) => pick(`look-hair-${hair}`, `Hair colour ${hair + 1}`, { ...now, hair }, now.hair === hair)))}
            {row('look-skin', 'Skin', Array.from({ length: LOOK_CHOICES.skin }, (_, skin) => pick(`look-skin-${skin}`, `Skin ${skin + 1}`, { ...now, skin }, now.skin === skin)))}
            {d.look ? (
              <Box key="look-reset-row" flexDirection="row">
                <Button key="look-reset" label="Reset" variant="secondary" onPress={() => act.setLook(null)} />
              </Box>
            ) : null}
          </Box>
        ) : null}
      </Box>
    )
  }

  const peekBar = (name: string) => (
    <Box key="peek-bar" flexDirection="row" alignItems="center" justifyContent="flex-end" gap="sm" {...(graphic ? { backgroundColor: CARD, paddingX: 'sm' as const, paddingY: 'sm' as const, ...round } : {})}>
      <Button key="peek-back" label={`‹ ${backTo(under)}`} variant="secondary" onPress={act.back} />
      <Button key="peek-join" label="Join" variant="primary" onPress={() => act.openRoom(name, false)} />
    </Box>
  )

  // ------------------------------------------------------------ hand-overs

  // A hand-over of this coffeehouse, near the top of every screen, since it
  // waits on the person and is rare: an offer to you with Accept and
  // Decline, your own offer waiting with Cancel, or one just made, said
  // once. Offering is done in the chat, where Claude Code asks first. Only
  // this folder's coffeehouse: the tools answer for it alone.
  // ✓ Done just pressed here: a line saying so, with Undo, which takes the
  // reaction back, until it is used or the person moves on.
  const undoStrip = () =>
    d.undo && !looking ? (
      <Box key="undo" flexDirection="row" gap={2} alignItems="center" flexShrink={0} {...edge}>
        <Text dimColor wrap="truncate-end">{`✓ Done for ${d.undo.from}'s #${d.undo.seq}`}</Text>
        <Button key="undo-done" label="Undo" plain onPress={act.undoDone} />
      </Box>
    ) : null
  const handOverStrip = () => {
    if (looking) return null
    const offer = view.handOverToYou
    const pending = view.handOverPending
    const said = d.handedOver ?? null
    if (!offer && !pending && !said) return null
    const card = graphic ? { backgroundColor: CHIP, paddingX: 'sm' as const, paddingY: 'sm' as const, ...round } : {}
    const btn = (key: string, label: string, primary: boolean, run: () => void) => (
      <Button key={pressedKey(key)} label={label} variant={primary ? 'primary' : 'secondary'} onPress={pressing(key, run)} />
    )
    // Words and buttons on one line; where the pane is too narrow for both,
    // the buttons wrap to the line under the words. In a short terminal pane
    // each is one row: the words are cut, the buttons stay beside them, so
    // For you keeps its rows under it.
    const line = (key: string, words: RenderNode, buttons: RenderNode[]) => (
      <Box key={key} flexDirection="row" alignItems="center" columnGap={2} rowGap={0} minWidth={0} {...(short ? {} : { flexWrap: 'wrap' as const })}>
        {short ? <Box flexShrink={1} minWidth={0}>{words}</Box> : words}
        <Box flexDirection="row" alignItems="center" gap={1} flexShrink={0}>
          {buttons}
        </Box>
      </Box>
    )
    const wraps = short ? ('truncate-end' as const) : ('wrap' as const)
    return (
      <Box key="hand-over" flexDirection="column" gap="xs" flexShrink={0} {...edge}>
        <Box flexDirection="column" gap="sm" {...card}>
          {offer
            ? line('hand-over-offer', <Text key="hand-over-offer-t" weight="semibold" wrap={wraps}>{`${offer.from} offers you this coffeehouse`}</Text>, [
                btn('hand-over-accept', 'Accept', true, () => act.answerHandOver(offer.from, true)),
                btn('hand-over-decline', 'Decline', false, () => act.answerHandOver(offer.from, false)),
              ])
            : null}
          {pending ? line('hand-over-pending', <Text key="hand-over-pending-t" dimColor wrap={wraps}>{`Offered to ${pending.to}`}</Text>, [btn('hand-over-cancel', 'Cancel', false, () => act.cancelHandOver(pending.to))]) : null}
          {said ? <Text key="handed-over" dimColor wrap={wraps}>{said}</Text> : null}
        </Box>
      </Box>
    )
  }

  // ------------------------------------------------------------ the pane

  // The coffeehouses list is a small menu on desktop, over the screen it
  // opened from; that screen keeps its box at the foot.
  const menuOpen = graphic && screen.kind === 'houses'
  // What a menu or a sheet draws over: the last screen down the way that is
  // neither, so a sheet opened from a menu still has the room behind it.
  const isMenu = (s: Screen) => graphic && s.kind === 'houses'
  const beneath = (() => {
    for (let i = d.nav.length - 2; i >= 0; i--) if (!isMenu(d.nav[i]!)) return d.nav[i]!
    return HOME
  })()
  const fs = menuOpen ? beneath : screen
  // The tabs show on Activity and Rooms only: inside a room, a message or a
  // page, Back is the one way out, so a stray press can't lose your place.
  const onTab = (fs.kind === 'room' && !d.roomOpen) || fs.kind === 'rooms'
  // A reply from inside a thread goes to the thread, to its first message's sender.
  // When the history kept here starts after that message, the For you item
  // that opened it says which it is.
  const opened = fs.kind === 'message' ? find(rootOf(fs.seq, heard)) : null
  const first = fs.kind === 'message' && opened && !heard.some(h => h.seq === rootOf(fs.seq, heard) && h.replyTo === undefined)
    ? (moves ? [...moves.yours, ...moves.waiting].find(x => x.seq === fs.seq && (!x.room || x.room === room))?.thread : undefined)
    : undefined
  const target: Target = first
    ? { reply: { seq: first.seq, from: first.from, kind: first.kind } }
    : opened
    ? { reply: { seq: opened.seq, from: opened.from, kind: opened.kind } }
    : fs.kind === 'message'
      ? {}
      : d.to
        ? { to: d.to }
        : {}

  // A sheet draws over the screen it was opened from.
  const base = screen.kind === 'invite' || screen.kind === 'newroom' || menuOpen ? beneath : screen
  const main = (s: Screen): RenderNode => {
    switch (s.kind) {
      case 'people':
        return peopleScreen()
      case 'message':
        return messageScreen(s.seq)
      case 'person':
        return personScreen(s.name)
      case 'rooms':
        return roomsScreen()
      case 'peek':
        return peekScreen(s.name)
      case 'settings':
        return settingsScreen()
      case 'howto':
        return howToScreen()
      case 'houses':
        return housesScreen()
      default:
        return roomScreen()
    }
  }
  const foot =
    fs.kind === 'invite'
      ? addSheet()
      : fs.kind === 'newroom'
        ? newRoomSheet()
        : fs.kind === 'settings' || fs.kind === 'houses' || fs.kind === 'howto'
          ? null
          : fs.kind === 'peek'
          ? peekBar(fs.name)
          : fs.kind === 'rooms'
            ? null
            : composer(target)

  // In a terminal, one dim line at the foot: how the keyboard gets in and
  // out of the pane. ctrl+x tab is Claude Code's key for it, and it goes
  // from the prompt to the line above it, then here, then back to the prompt.
  // It sits right under the foot, with no gap of its own, as a pane above
  // the prompt may have ten rows in all.
  const keysHint = d.keys
    ? small('keys-hint', d.keys === 'in' ? 'Tab moves · Esc goes back · ctrl+x tab: to the prompt' : 'Keyboard: ctrl+x tab, twice from the prompt')
    : null
  const footKeys = keysHint && foot ? (
    <Box key="foot-keys" flexDirection="column" flexShrink={0}>
      {foot}
      {keysHint}
    </Box>
  ) : (foot ?? keysHint)

  return (
    // Desktop scrolls the whole pane (a scrolling Box is the terminal's
    // alone): the pane is at least as tall as its window, so the box sits
    // at the foot, and grows past it with the room.
    // A short terminal pane draws the tabs in the name's row and no blank
    // rows between the parts, so what is new and the box fit.
    <Box flexDirection="column" gap={short ? 'sm' : 'md'} {...(graphic ? { minHeight: '100%' } : { height: '100%' })}>
      {keep([houseRow(short && moves && onTab && !switching ? topTabs(true) : null), switching && !menuOpen ? null : moves ? (onTab && !short ? topTabs() : null) : tabs(), handOverStrip(), undoStrip(), main(base), footKeys, graphic ? <Box key="foot-room" height={1} flexShrink={0} /> : null, menuOpen ? housesMenu() : null])}
    </Box>
  )
}
