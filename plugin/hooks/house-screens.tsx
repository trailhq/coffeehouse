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
//   New room, Add people  sheets at the foot, over the room, with ✕
// Every screen goes back with its ‹ or ✕ and with Esc.

import type { Elements, RenderElement, RenderNode, UiPressArgument } from 'claude-code'
import type { Acted, CharacterLook, FaceStyle, Heard, HouseReply, MadeInvite, Move, NeedsYou } from '../types'
import { LOOK_CHOICES, agentBlob, characterSvg, lookOf } from './face-art'
import { BADGE_SIZE, ON_BADGE, badgeColour, letters, preview, shortAgo } from './room-scene'
import { pressedKey, pressing } from './pressed'
import type { InRoom, People, Screen, Seat } from './house-scene'
import { HOME, facesOf, initialsOf, reactionLine, seatLabel, seatOf, threadOf, timelineOf, whoTo } from './house-scene'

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
  replyTo: (m: HouseReply | null) => void
  react: (m: { seq: number; from: string; room?: string }, what: 'done' | 'seen') => void
  // Done on a Waiting on item: hides it on this computer; nothing is sent.
  stopWaiting: (x: Move) => void
  // ↗: work it in the chat; ✻ Draft: ask Claude there for a draft.
  chat: (m: HouseReply) => void
  draft: (m: HouseReply) => void
  // A draft Claude already made: sent as it is, or put in the box to change.
  sendDraft: (m: HouseReply, text: string) => void
  editDraft: (m: HouseReply, text: string) => void
  ask: (s: Seat | null) => void
  makeAgent: () => void
  stopAgent: (s: Seat) => void
  openRoom: (name: string, joined: boolean) => void
  createRoom: (name: string) => void
  makeInvite: () => void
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
}

export type HouseData = {
  graphic: boolean
  // VS Code and the phones draw a button's label alone, not what it holds.
  labelOnly?: boolean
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
}

const DOT: Record<string, string> = { active: '#2EA043', online: '#2EA043', idle: '#D29922' }
// Greys that read on a light pane and a dark one alike.
const CARD = 'rgba(128,128,128,0.10)'
const CHIP = 'rgba(128,128,128,0.20)'
const RULE = 'rgba(128,128,128,0.30)'
// What is for you, behind its words: the accent, faint.
const TINT = 'rgba(217,119,87,0.12)'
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
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16"><path d="${up ? 'M4 10l4-4 4 4' : 'M4 6l4 4 4-4'}" fill="none" stroke="${lit ? (accent ? '#d97757' : '#d6d3cb') : '#8a877f'}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`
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
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16"><g fill="none" stroke="${path === 'claude' ? '#d97757' : '#bdbab2'}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${TOOL_PATHS[path]}</g></svg>`

// Send: a round button, orange once there's something to send.
const SEND = 28
const sendSvg = (ready: boolean) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SEND} ${SEND}" width="${SEND}" height="${SEND}"><circle cx="14" cy="14" r="14" fill="${ready ? '#d97757' : 'rgba(128,128,128,0.30)'}"/><path d="M14 19.5V8.5M9 13.5l5-5 5 5" fill="none" stroke="${ready ? '#ffffff' : '#8a877f'}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`
// Stop replying: a round button the size of Send, its cross in red.
const cancelSvg = () =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SEND} ${SEND}" width="${SEND}" height="${SEND}"><circle cx="14" cy="14" r="14" fill="rgba(128,128,128,0.30)"/><path d="M10 10l8 8M18 10l-8 8" fill="none" stroke="#e5534b" stroke-width="2" stroke-linecap="round"/></svg>`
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

// VS Code and the phones draw a button's label alone, as a blue chip, so a
// row that is one big button (a message, a person, an item of For you)
// shows as "Open Rushabh's message" and nothing of what it says. There a
// button becomes a link, which they draw as text: a short one its own words
// ("# main ›"), a row or card what it holds with its name as the link. The
// link carries the button's own press, and one of an icon alone is a link of
// its label (Settings).
type Node = { type?: string; props?: Record<string, unknown>; children?: unknown[]; [k: string]: unknown }
function textsOf(n: unknown): string[] {
  if (typeof n === 'string') return [n]
  if (!n || typeof n !== 'object') return []
  const e = n as Node
  return (e.children ?? []).flatMap(textsOf)
}
// The Texts that hold words, outermost only.
function wordyTexts(n: unknown): unknown[] {
  if (!n || typeof n !== 'object') return []
  const e = n as Node
  if (e.type === 'Text') return /[A-Za-z]/.test(textsOf(e).join('')) ? [e] : []
  return (e.children ?? []).flatMap(wordyTexts)
}
function holdsPicture(n: unknown): boolean {
  if (!n || typeof n !== 'object') return false
  const e = n as Node
  return e.type === 'Svg' || e.type === 'Image' || (e.children ?? []).some(holdsPicture)
}
export const PRESS_URL = 'https://coffeehouse.invalid/press/'
// A link that wraps onto two lines underlines both; a long name keeps its
// first word.
function short(name: string): string {
  return name.length > 14 ? name.split(/[\s-]/)[0]! : name
}
// The key a press address ends with, decoded.
function tail(href: string): string {
  const at = href.lastIndexOf('/press/')
  return decodeURIComponent((at >= 0 ? href.slice(at + 7) : href).replace(/\/+$/, '')).toLowerCase()
}
function mdEscape(s: string): string {
  return s.replace(/[\\`*_{}\[\]()#+\-.!|<>~]/g, c => `\\${c}`)
}
// A line of text and links, drawn as one Markdown: VS Code draws each
// Markdown as a block on a line of its own, even in a row, so links that sit
// side by side (Visit your coffeehouse · + Invite) have to share one.
type Seg = { text: string; href?: string; press?: (e: never) => unknown }
// `inset`: the column a Button keeps at its left, kept by the link that
// takes its place, so it lines up with the rest of the pane.
type Line = { key: string; segs: Seg[]; inset?: boolean }
function asLinks(el: El): El {
  const lines = new WeakMap<object, Line>()
  const draw = (line: Line, around: Record<string, unknown> = {}): RenderNode => {
    const text = line.segs.map(g => (g.href ? `[${mdEscape(g.text)}](${g.href})` : mdEscape(g.text))).join('')
    const md = el.Markdown({
      key: line.key,
      dimColor: true,
      text,
      // Matched by the key at the end of the address, so a surface that
      // tidies the address (a slash added, the case changed) still lands on
      // the link that was pressed, and never on its neighbour.
      onLinkPress: (link: { href?: string }, e: never) => void line.segs.find(g => g.href && tail(g.href) === tail(String(link.href ?? '')))?.press?.(e),
    } as unknown as Parameters<El['Markdown']>[0]) as unknown as object
    // The inset sits inside whatever padding the row already had.
    const inner = line.inset ? el.Box({ paddingLeft: 1, children: [md as RenderNode] } as Parameters<El['Box']>[0]) : md
    const node = (Object.keys(around).length ? el.Box({ ...around, children: [inner as RenderNode] } as Parameters<El['Box']>[0]) : inner) as object
    lines.set(node, line)
    return node as RenderNode
  }
  const Button = ((p: Parameters<El['Button']>[0]) => {
    const kids = ([] as unknown[]).concat((p as { children?: unknown }).children ?? [])
    const words = kids.flatMap(textsOf).map(t => t.replace(/\s+/g, ' ').trim()).filter(Boolean).join(' ')
    const key = (p as { key?: string }).key
    if (!key || !p.onPress) return el.Button(p)
    // VS Code makes a link only of an https address. This one is on the
    // reserved .invalid domain, so it can never open anything: the press
    // comes back here (onLinkPress).
    const seg = (text: string): Seg => ({ text, href: `${PRESS_URL}${encodeURIComponent(key)}`, press: p.onPress as Seg['press'] })
    const link = (text: string) => draw({ key, segs: [seg(text)], inset: true })
    // A button of its label alone (Ask, Send, Back), or of an icon alone
    // (Settings), is a link of that label.
    if (!kids.length || !words) return p.label ? link(String(p.label)) : el.Button(p)
    // A short button of one line of words (# main ›, All rooms ›) is that
    // line as a link; a row of several (a name, then what they asked) is not.
    if (words.length <= 40 && !kids.some(holdsPicture) && kids.flatMap(wordyTexts).length <= 1) return link(words)
    // A row or a card keeps its shape: its first words (the person's name)
    // become the link, so nothing is added under it and a grid stays a grid.
    let done = false
    const swap = (n: unknown): unknown => {
      if (done || !n || typeof n !== 'object') return n
      const e = n as Node
      if (e.type === 'Text') {
        // A line that opens with a name in bold (Rushil #main · 11d): the
        // name is the link, the rest plain text beside it, on one line.
        const parts = (e.children ?? []) as unknown[]
        const at = parts.findIndex(c => c && typeof c === 'object' && (c as Node).type === 'Text' && /[A-Za-z]/.test(textsOf(c).join('')))
        const whole = textsOf(e).join('').replace(/\s+/g, ' ').trim()
        if (!/[A-Za-z]/.test(whole)) return n
        done = true
        if (at >= 0 && parts.length > 1) {
          const name = textsOf(parts[at]).join('').trim()
          const before = parts.slice(0, at).flatMap(textsOf).join('')
          const rest = parts.slice(at + 1).flatMap(textsOf).join('').replace(/\s+/g, ' ').trim()
          return draw({ key, segs: [...(before ? [{ text: before }] : []), seg(short(name)), ...(rest ? [{ text: ` ${rest}` }] : [])] })
        }
        return draw({ key, segs: [seg(short(whole))] })
      }
      if (!e.children) return n
      const kids2 = e.children.map(swap)
      // A row built before its name became a link (the name, then 25m)
      // joins up now.
      const p2 = (e.props ?? {}) as Record<string, unknown>
      return e.type === 'Box' && p2.flexDirection === 'row' ? Box({ ...p2, children: kids2 } as Parameters<El['Box']>[0]) : { ...e, children: kids2 }
    }
    const held = kids.map(swap)
    if (!done) held.push(draw({ key, segs: [seg('Open ›')] }))
    return el.Box({ flexDirection: 'column', minWidth: 0, paddingLeft: 1, children: held as RenderNode[] } as Parameters<El['Box']>[0])
  }) as El['Button']
  // In a row, links side by side join into one line, with a dot between,
  // and a plain Text beside a link joins it (Rushabh 25m, ‹ Rooms #general).
  const SPACING = ['padding', 'paddingX', 'paddingY', 'paddingTop', 'paddingBottom', 'paddingLeft', 'paddingRight', 'margin', 'marginX', 'marginY', 'marginTop', 'marginBottom', 'marginLeft', 'marginRight']
  const plainText = (n: unknown): string | undefined => {
    if (!n || typeof n !== 'object') return undefined
    const e = n as Node
    if (e.type !== 'Text') return undefined
    const flat = (c: unknown): boolean => typeof c === 'string' || (!!c && typeof c === 'object' && (c as Node).type === 'Text' && ((c as Node).children ?? []).every(flat))
    return (e.children ?? []).every(flat) ? textsOf(e).join('') : undefined
  }
  const Box = ((p: Parameters<El['Box']>[0]) => {
    if ((p as { flexDirection?: string }).flexDirection !== 'row') return el.Box(p)
    const kids = ([] as unknown[]).concat((p as { children?: unknown }).children ?? []).filter(k => k != null && k !== false)
    const out: unknown[] = []
    let run: (Line | string)[] = []
    let orig: unknown[] = []
    const flush = () => {
      const ls = run.filter((x): x is Line => typeof x !== 'string')
      // Texts that met no link stay the elements they were, styles and all.
      if (!ls.length || run.length === 1) out.push(...orig)
      else {
        const segs: Seg[] = []
        run.forEach((x, i) => {
          const prev = run[i - 1]
          if (i) segs.push({ text: typeof x !== 'string' && prev !== undefined && typeof prev !== 'string' ? ' · ' : ' ' })
          if (typeof x === 'string') segs.push({ text: x.trim() })
          else segs.push(...x.segs)
        })
        out.push(draw({ key: ls[0]!.key, segs, inset: typeof run[0] !== 'string' && run[0]!.inset }))
      }
      run = []
      orig = []
    }
    for (const k of kids) {
      const line = k && typeof k === 'object' ? lines.get(k as object) : undefined
      const t = line ? undefined : plainText(k)
      if (line) {
        run.push(line)
        orig.push(k)
      } else if (t !== undefined && t.trim()) {
        run.push(t)
        orig.push(k)
      } else {
        // Anything else stays as it was, and ends the run.
        flush()
        out.push(k)
      }
    }
    flush()
    // A row that is now one line is that line, keeping the row's own spacing,
    // so the row it sits in can join it with its neighbours.
    if (out.length === 1 && out[0] && typeof out[0] === 'object' && lines.has(out[0] as object)) {
      const around = Object.fromEntries(SPACING.filter(k => (p as Record<string, unknown>)[k] !== undefined).map(k => [k, (p as Record<string, unknown>)[k]]))
      return draw(lines.get(out[0] as object)!, around) as RenderElement
    }
    return el.Box({ ...p, children: out as RenderNode[] } as Parameters<El['Box']>[0])
  }) as El['Box']
  return { ...el, Button, Box }
}

export function drawHouse(el: El, d: HouseData, act: Actions): RenderElement {
  return drawPane(d.labelOnly ? asLinks(el) : el, d, act)
}

function drawPane(el: El, d: HouseData, act: Actions): RenderElement {
  const { Box, Text, Button, Markdown, Input, Svg } = el
  const { graphic, view, heard, people, me } = d
  const Pic = graphic && Svg ? Svg : null
  // VS Code doesn't float a box over another, so there what would float sits
  // in line, with no room kept for it.
  const floats = graphic && !d.labelOnly
  // A person's card in the grid: a quarter of the row on desktop; in VS Code
  // one of three equal columns. Its padding there is even top and bottom:
  // the face sits at the top of its box and the last line has room under it.
  const cellSize = floats ? { width: '25%', flexShrink: 0, paddingRight: 2 } : { width: 0, flexGrow: 1, flexShrink: 1 }
  const cardPad = floats ? {} : { paddingTop: 0.4, paddingBottom: 0.2 }
  const screen = d.nav[d.nav.length - 1] ?? HOME
  const under = d.nav[d.nav.length - 2] ?? HOME
  const room = view.room ?? 'main'
  const needs = new Map(view.needsYou.map(n => [n.seq, n]))
  const fresh = new Set(view.freshSeqs)
  const keyOf = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, '_')
  const keep = (xs: (RenderNode | null | false)[]) => xs.filter((c): c is RenderNode => Boolean(c))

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

  // A message's first line: the name, then @you and the time smaller, as
  // runs of one line so all three sit on the name's baseline.
  const head = (key: string, from: string, ago: string, toMe: boolean, num?: number) => (
    <Text key={key} wrap="truncate-end">
      <Text weight="semibold">{from}</Text>
      {toMe ? <Text size="caption" color="claude">{`\u2002@you`}</Text> : null}
      <Text size="caption" dimColor>{`\u2002${ago}`}</Text>
      {num ? <Text size="caption" dimColor>{`\u2002#${num}`}</Text> : null}
    </Text>
  )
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
    const m = mark(f)
    return (
      <Text key={key} backgroundColor={badgeColour(f.colour)} color={ON_BADGE} weight="semibold">
        {f.isAgent ? `[${m}]` : ` ${m} `}
      </Text>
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
  // VS Code draws no highlight behind a press (its links are text), so there
  // nothing bleeds: a margin pulled out with no padding put back would shift
  // the link left of everything else.
  const bleed = (x: number, y: number) => (graphic && !d.labelOnly ? { out: { marginX: -x, marginY: -y }, in: { paddingX: x, paddingY: y } } : { out: {}, in: {} })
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
          child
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
  const invite = () => act.go({ kind: 'invite' })
  // The person's other coffeehouses, and what is for them there in all.
  // While another one is on screen (`looking`), this folder's own is among
  // them (`home`), and what acts on this folder's coffeehouse alone is
  // hidden: + Invite, + New room, New agent, Add people and the café.
  const houses = view.houses ?? []
  const forYouAway = houses.reduce((n, o) => n + o.forMe, 0)
  const switching = screen.kind === 'houses'
  const looking = view.lookingAt ?? null
  const homeName = houses.find(o => o.home)?.name ?? "this folder's coffeehouse"
  const houseRow = () => {
    const brand = (
      <Box flexDirection="row" alignItems="center" gap="sm" minWidth={0}>
        {Pic ? <Box key="logo" flexShrink={0}><Pic source={LOGO_SVG} alt="Coffeehouse" width={LOGO} height={LOGO} /></Box> : null}
        <Box flexShrink={1} minWidth={0}>
          <Text size="footnote" dimColor wrap="truncate-end">{view.title ?? ''}</Text>
        </Box>
      </Box>
    )
    // With other coffeehouses, the name is where you change coffeehouse:
    // ▾ beside it, and in orange how much is for you in the others. The
    // café is Visit your coffeehouse, beside Invite.
    const open = screen.kind === 'houses'
    const switcher = (
      <Box flexDirection="row" alignItems="center" gap="xs" minWidth={0}>
        {brand}
        {Pic ? <Pic key="houses-icon" source={chevronSvg(open, open, true)} alt="" width={ICON} height={ICON} /> : <Text {...(open ? { color: 'claude' } : { dimColor: true })}>{open ? '▴' : '▾'}</Text>}
        {forYouAway && !open ? <Text key="houses-n" size="footnote" color="claude" weight="semibold">{String(forYouAway)}</Text> : null}
      </Box>
    )
    return (
    <Box key="house" flexDirection="row" alignItems="center" justifyContent="space-between" gap={1} {...edge}>
      <Box flexShrink={1} minWidth={0}>
        {houses.length
          ? d.labelOnly
            ? (
              // VS Code draws a press as a link of text, so there the logo
              // stays outside it and the name and its arrow are one link:
              // the arrow presses too. The count is left to the line that
              // says what it counts (2 for you in pricing ›).
              <Box flexDirection="row" alignItems="center" gap="sm" minWidth={0}>
                {Pic ? <Box key="logo" flexShrink={0}><Pic source={LOGO_SVG} alt="Coffeehouse" width={LOGO} height={LOGO} /></Box> : null}
                {press('to-houses', open ? 'Close your coffeehouses' : 'Your coffeehouses', () => (open ? act.back() : act.go({ kind: 'houses' })), <Text>{`${view.title ?? ''} ${open ? '▴' : '▾'}`}</Text>)}
              </Box>
            )
            : press('to-houses', open ? 'Close your coffeehouses' : `Your coffeehouses${forYouAway ? `, ${forYouAway} for you in the others` : ''}`, () => (open ? act.back() : act.go({ kind: 'houses' })), switcher)
          : brand}
      </Box>
      {/* The café and Invite act on this folder's coffeehouse alone. */}
      <Box flexDirection="row" alignItems="center" gap="sm" flexShrink={0}>
        {d.cafe && !looking && graphic ? (
          <Button key="visit-top" label="Visit your coffeehouse in your browser" variant="secondary" onPress={act.openCafe}>
            <Text size="footnote">Visit your coffeehouse</Text>
          </Button>
        ) : null}
        {looking || !graphic ? null : (
          <Button key="invite-top" label={`Invite a teammate to #${room}`} variant="secondary" onPress={invite}>
            <Text size="footnote">+ Invite</Text>
          </Button>
        )}
      </Box>
    </Box>
    )
  }
  // Nobody else here: you, two empty seats and Invite, in the middle.
  const alone = people.others.length === 0 && people.offline.length === 0
  const aloneBlock = () => (
    <Box key="alone" flexDirection="column" alignItems="center" gap="md" paddingY="lg">
      <Box flexDirection="row" alignItems="center" gap="sm">
        {people.me ? face('alone-me', people.me, 44, people.me.state) : null}
        {Pic ? <Box key="alone-seat-1" flexShrink={0}><Pic source={seatSvg(44)} alt="" width={44} height={44} /></Box> : null}
        {Pic ? <Box key="alone-seat-2" flexShrink={0}><Pic source={seatSvg(44)} alt="" width={44} height={44} /></Box> : null}
      </Box>
      {looking ? null : <Button key="alone-invite" label="Invite" variant="primary" onPress={invite} />}
    </Box>
  )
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
        {tools ? settingsPress() : null}
      </Box>
    )
  }
  // Activity and Rooms, the two tabs under the coffeehouse's name: what
  // needs you, and every room with a glimpse of it. ⚙ at the right.
  const topTabs = () => {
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
      <Box key="tabs" flexDirection="row" alignItems="center" gap="sm" {...edge}>
        {/* Room enough between tabs that one's highlight never meets the next. */}
        <Box key="tabs-list" flexDirection="row" alignItems="center" gap={2} flexGrow={1} flexShrink={1} minWidth={0} {...PRESS.in} {...PRESS.out}>
          {tab('tab-activity', 'Activity', forYou, onActivity, () => act.tab('activity'))}
          {tab('tab-rooms', 'Rooms', roomNews, onRooms, () => act.tab('rooms'))}
        </Box>
        {settingsPress()}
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
    const toMe = Boolean(me && m.to.includes(me))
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
    const tool = (key: string, label: string, icon: keyof typeof TOOL_PATHS, onPress: () => void) =>
      Pic ? (
        <Button key={pressedKey(key)} label={label} plain onPress={pressing(key, onPress)}>
          <Box flexShrink={0} padding="xs">
            <Pic source={toolSvg(icon)} alt="" width={ICON} height={ICON} />
          </Box>
        </Button>
      ) : null
    const tools = [
      replying ? null : tool(`${k}-re`, m.kind === 'ask' ? `Answer ${w.from}` : `Reply to ${w.from}`, 'reply', () => act.replyTo(r)),
      others && !m.needs?.draft ? tool(`${k}-draft`, 'Ask your Claude for a draft', 'claude', () => act.draft(r)) : null,
      others && !onIt ? tool(`${k}-seen`, `On it: tell ${w.from} you're on it`, 'seen', () => act.react(m, 'seen')) : null,
      others ? tool(`${k}-done`, `Done: tell ${w.from} it's done`, 'done', () => act.react(m, 'done')) : null,
    ].filter(Boolean)
    const who = { name: m.from, colour: m.colour ?? seat?.colour, initials: m.initials ?? seat?.initials, isAgent: seat?.isAgent, role: seat?.role, look: m.look ?? seat?.look }
    // The words, the replies and what came of them: one press opens it.
    const words = (
      <Box flexDirection="column" gap="xs" flexGrow={1} flexShrink={1} minWidth={0} {...(floats ? { paddingTop: 1, paddingBottom: 1 } : graphic ? { paddingBottom: 0.5 } : {})}>
        {/* Room on the right for the tools that float there on hover; VS
            Code floats nothing, and its link is taller than one line. */}
        <Box flexDirection="row" alignItems="center" minWidth={0} height={floats ? 1 : undefined} {...(floats ? { paddingRight: tools.length * 3 + String(m.seq).length + 2 } : {})}>
          {head(`${k}-head`, w.from, shortAgo(m.ago), toMe)}
        </Box>
        <Text maxLines={3} wrap="wrap">
          {preview(m.body)}
        </Text>
        {replies.length ? (
          <Box key={`${k}-sum`} flexDirection="row" alignItems="center" gap="xs">
            {faces.map(f => face(`${k}-sum-${keyOf(f)}`, { name: f, ...(seatOf(people, f) ?? replies.find(x => x.from === f) ?? {}) }, 16))}
            <Text size="footnote" weight="semibold">{replies.length === 1 ? '1 reply' : `${replies.length} replies`}</Text>
            {small(`${k}-sum-ago`, shortAgo(replies[replies.length - 1]!.ago))}
          </Box>
        ) : null}
        {reacted ? small(`${k}-react`, reacted) : null}
      </Box>
    )
    const under = [mine && !replying ? forYouActs(k, m, m.needs!) : null, replying ? replyBox(m, w.from) : null].filter(Boolean)
    if (!graphic) {
      return (
        <Box key={`${k}-at`} flexDirection="column" gap="sm" paddingX="sm" {...card}>
          <Box flexDirection="row" gap={1} minWidth={0}>
            {face(`${k}-face`, who, 30)}
            <Button key={pressedKey(k)} label={`Open ${w.from}'s message`} plain onPress={pressing(k, open)}>
              {words}
            </Button>
          </Box>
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
            {/* VS Code draws the face on a line of its own, far above the
                name: there the message is its words alone. */}
            {d.labelOnly ? null : (
              <Box flexDirection="column" alignItems="center" width={TL_COL} flexShrink={0} paddingTop={1}>
                {face(`${k}-face`, who, 32)}
              </Box>
            )}
            {words}
          </Box>
        </Button>
        {under.length ? (
          <Box flexDirection="row" gap={1} minWidth={0} paddingLeft={ROW_IN}>
            {d.labelOnly ? null : <Box width={TL_COL} flexShrink={0} />}
            <Box flexDirection="column" gap="sm" flexGrow={1} minWidth={0} paddingBottom={1} paddingRight="sm">
              {under}
            </Box>
          </Box>
        ) : null}
        {tools.length || graphic ? (
          <Box position="absolute" top={0.4} right={1} display="none" hover={{ display: 'flex' }} flexDirection="row" alignItems="center" gap="xs">
            {graphic ? <Box key={`${k}-num`} paddingRight="xs"><Text size="caption" dimColor>{`#${m.seq}`}</Text></Box> : null}
            {tools}
          </Box>
        ) : null}
      </Box>
    )
  }

  // A reply typed right under the message it answers, so what you reply to
  // stays in sight; ✕ or Esc puts it away. The box at the foot stays for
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
  // item: the field across the whole width, then ✕ and send side by side
  // at its foot, round and the same size, and the face of whoever it goes to
  // at its left. Esc puts it away too.
  const replyBox = (m: Msg, from: string) => {
    const r: HouseReply = { seq: m.seq, from: m.from, kind: m.kind }
    const answering = m.kind === 'ask'
    const stop = Pic ? (
      <Box key={`reply-${m.seq}-stop-at`} flexShrink={0} paddingBottom="xs">
        <Button key={pressedKey('stop-reply')} label="Stop replying" plain onPress={pressing('stop-reply', () => act.replyTo(null))}>
          <Box flexShrink={0}>
            <Pic source={cancelSvg()} alt="" width={SEND} height={SEND} />
          </Box>
        </Button>
      </Box>
    ) : (
      press('stop-reply', 'Stop replying', () => act.replyTo(null), <Text dimColor size="footnote">✕</Text>)
    )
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
          {stop}
          {Input && Pic ? sendIcon(`reply-${m.seq}-send`, d.hasReply, () => act.sendTyped({ reply: r }, 'reply')) : null}
        </Box>
      </Box>
    )
  }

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
    if (n.draft) {
      return (
        <Box key={`${k}-drafted`} flexDirection="column" gap="sm" {...indent}>
          <Box flexDirection="column" gap="xs" {...(graphic ? { backgroundColor: CHIP, paddingX: 'sm' as const, paddingY: 'sm' as const, ...round } : {})}>
            {small(`${k}-draft-h`, '✻ Your Claude’s draft', 'claude')}
            <Text wrap="wrap">{n.draft}</Text>
          </Box>
          <Box flexDirection="row" alignItems="center" gap="sm" flexWrap="wrap">
            <Button key={`${k}-send`} label="Send" variant="primary" onPress={() => act.sendDraft(r, n.draft!)} />
            {quiet(`${k}-edit`, 'Edit the draft in the box', <Text size="footnote">Edit</Text>, () => act.editDraft(r, n.draft!))}
            {done}
            {onIt}
          </Box>
        </Box>
      )
    }
    // Where the hover bar is drawn, ✻ and Done live on it; the one next
    // step stays in sight. The terminal has no hover, so it keeps all three.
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
  const rowPress = (key: string, label: string, onPress: () => void, child: RenderNode) => (
    <Box key={`${key}-at`} flexDirection="column" {...PRESS.out}>
      <Button key={pressedKey(key)} label={label} plain onPress={pressing(key, onPress)} hover={{ color: 'text' }}>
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
  const actedText = (a: Acted) =>
    a.kind === 'started'
      ? a.state === 'prompt'
        ? '✻ In your prompt, not sent yet'
        : a.state === 'finished'
          ? `✻ Your Claude ${FINISHED[a.what ?? ''] ?? 'worked on it'}${a.ago ? ` · ${a.ago}` : ''}`
          : `✻ Your Claude ${WORKING[a.what ?? ''] ?? 'on it'}${a.ago ? ` · ${a.ago}` : ''}`
      : a.kind === 'seen'
        ? `👀 ${actorOf(a.by)} on it`
        : a.kind === 'done'
          ? `✓ ${actorOf(a.by)} done`
          : `↩ ${actorOf(a.by)} replied${a.ago ? ` · ${a.ago}` : ''}`
  // On hover, the room's own tools for a message: reply, On it, Done. Only for what's in the room you're in, since they
  // act on that room.
  const moveTools = (x: Move, k: string, waiting = false) => {
    if (!graphic || !Pic) return null
    // An item from another room: Reply opens it there, where the message box
    // answers in that room; On it and Done react in that room.
    const away = Boolean(x.room && x.room !== room)
    const reply = (m: HouseReply) => (away ? act.openMove(x) : act.replyTo(m))
    const m = { seq: x.seq, from: waiting ? (me ?? x.who) : (x.from ?? x.who), kind: x.kind === 'answer' || x.kind === 'waiting' ? 'ask' : 'tell' } as HouseReply
    // As the room's toolbar (#183): an icon and its name per action, the
    // word brighter under the pointer, and no grey box of its own, which
    // showed beside the one a desktop draws.
    const t = (key: string, label: string, name: string, icon: keyof typeof TOOL_PATHS, onPress: () => void) => (
      <Button key={pressedKey(key)} label={label} plain onPress={pressing(key, onPress)}>
        <Box key={`${key}-ground`} flexDirection="row" alignItems="center" gap="xs" paddingX={1}>
          <Pic source={toolSvg(icon)} alt="" width={13} height={13} />
          <Text dimColor size="footnote" hover={{ color: 'text' }}>{name}</Text>
        </Box>
      </Button>
    )
    // Floating on the row's top edge, solid, a little over one row tall.
    return (
      <Box position="absolute" top={-1} right={1} display="none" hover={{ display: 'flex' }} flexDirection="row" alignItems="center" backgroundColor="#262626" borderStyle="single" borderColor="rgba(128,128,128,0.28)" paddingX="xs" height={1.6}>
        {/* On your own ask (Waiting on): add to it, have your Claude draft a nudge, or stop waiting. */}
        {waiting
          ? [
              t(`${k}-t-re`, `Add to your message to ${x.who}`, 'Reply', 'reply', () => reply(m)),
              t(`${k}-t-nudge`, `Nudge ${x.who}: your Claude drafts a follow-up`, 'Nudge', 'nudge', () => act.fill(`Draft a follow-up to my ${x.kind === 'waiting' ? 'question' : 'message'} #${x.seq}${x.room ? ` in #${x.room}` : ''}, for ${x.who}`)),
              t(`${k}-t-done`, `Done: you're not waiting on ${x.who} any more`, 'Done', 'done', () => act.stopWaiting(x)),
            ]
          : [
              t(`${k}-t-re`, `Reply to ${m.from}`, 'Reply', 'reply', () => reply(m)),
              t(`${k}-t-seen`, `On it: tell ${m.from} you're on it`, 'On it', 'seen', () => act.react({ ...m, ...(x.room ? { room: x.room } : {}) }, 'seen')),
              t(`${k}-t-done`, `Done: tell ${m.from} it's done`, 'Done', 'done', () => act.react({ ...m, ...(x.room ? { room: x.room } : {}) }, 'done')),
            ]}
      </Box>
    )
  }
  // Your Claude's chat for an ask, as the room's session card (#183): a
  // faint grey card with >_, what it's about and what it's doing, and ›
  // when it opens the chat.
  const sessionCard = (k: string, x: Move, a: Acted) => {
    const working = a.state === 'working'
    const waits = a.state === 'input'
    const doing = waits ? 'Needs input' : a.state === 'prompt' ? 'In your prompt, not sent yet' : (working ? `${WORKING[a.what ?? ''] ?? 'Working on it'}` : `${FINISHED[a.what ?? ''] ?? 'Worked on it'}`).replace(/^./, c => c.toUpperCase())
    const open = a.chat && graphic ? () => act.openChat(a.chat!) : null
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
  const moveRow = (x: Move, quietRow: boolean) => {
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
    const meta = [x.kind === 'answered' ? 'answered you' : '', x.room ? `#${x.room}` : '', x.ago, x.times ? `asked ${x.times} times` : '', ...(quietRow ? [] : said)].filter(Boolean).join(' · ')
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
    const row = rowPress(x.room ? `${k}-${keyOf(x.room)}` : k, `Open: ${x.who}, ${x.line}${x.room ? `, in #${x.room}` : ''}`, () => act.openMove(x), (
      <Box flexDirection="row" alignItems="flex-start" gap={1} minWidth={0}>
        {/* VS Code draws the face on a line of its own, far above the
            name: there the row is its words alone. */}
        {d.labelOnly ? null : <Box flexShrink={0} alignItems="flex-start">{face(`${k}-face`, f, 28, seat?.state)}</Box>}
        <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
          <Text wrap="truncate-end">
            <Text weight="semibold" dimColor={quietRow}>{x.who}</Text>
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
          {mine && floats ? <Box height={3.7} /> : null}
        </Box>
      </Box>
    ))
    // What's been done about it, under the row and outside its button: a
    // chat's card is a button of its own, and a button can't hold one.
    const done = mine ? (
      <Box key={`${k}-acted`} flexDirection="column" gap="xs" {...(floats ? { position: 'absolute' as const, bottom: 0, left: 4.2, right: 1 } : { paddingLeft: 3 })}>
        {mine ? sessionCard(`${k}-chat`, x, mine) : null}
      </Box>
    ) : null
    // Reply opens its box right under the item, as under a message in the
    // room; what is sent there answers it.
    const replying = d.replyTo?.seq === x.seq && !(x.room && x.room !== room)
    const from = quietRow ? (me ?? x.who) : (x.from ?? x.who)
    const box = replying ? (
      <Box key={`${k}-replying`} flexDirection="column" width="100%" minWidth={0} paddingTop="sm" paddingBottom="xs" {...(graphic ? { paddingLeft: 4.2, paddingRight: 1 } : {})}>
        {replyBox({ seq: x.seq, from, kind: x.kind === 'answer' || x.kind === 'waiting' ? 'ask' : 'tell' } as Msg, quietRow ? x.who : from)}
      </Box>
    ) : null
    // Padded by as much as the row's hover reaches past it, so the gap
    // between items shows.
    return (
      <Box key={`${k}-hov-${keyOf(x.room ?? '')}`} position="relative" flexDirection="column" {...(floats ? { paddingY: 0.5 } : d.labelOnly ? { paddingBottom: 0.5 } : {})}>
        {row}
        {done}
        {tools}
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
    // VS Code's cards are narrow: there the first tag alone, whole.
    const good = w?.tags.length ? (floats ? w.tags.join(' · ') : w.tags[0]!) : s.state === 'idle' ? 'Idle' : s.state === 'offline' ? 'Offline' : 'Active'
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
      <Box key={`${k}-cell`} {...cellSize} minWidth={0} flexDirection="column">
        {/* The button's own highlight is the only one, so it never doubles
            up. The card still joins the Ping icon's hover group, so the
            icon shows while the pointer is anywhere on the person. */}
        <Box key={`${k}-lit`} flexDirection="column" minWidth={0} position="relative" >

        <Button key={pressedKey(k)} label={`Open ${s.me ? 'you' : s.name}${s.state === 'idle' ? ', idle' : ''}`} plain onPress={pressing(k, () => act.go({ kind: 'person', name: s.name }))} hover={{ color: 'text' }}>
          <Box flexDirection="column" alignItems="flex-start" gap="xs" minWidth={0} padding="sm" {...cardPad} {...(graphic ? { borderStyle: 'round', borderColor: CLEAR, hover: { scope: `${k}-h` } } : {})}>
            <Box flexDirection="column" alignItems="flex-start">
              <Box flexDirection="row" alignItems="flex-end" gap="xs" paddingX="xs">
                {face(`${k}-face`, s, 32, s.state, 'characters')}
                {/* VS Code's cards are narrow: an agent's face beside
                    theirs drops to a line of its own, so there the person
                    alone, and every card the same height. */}
                {floats ? on.slice(0, 2).map(a => face(`${k}-a-${keyOf(a.name)}`, a, 16, a.state, 'characters')) : null}
              </Box>
              {Pic ? <Pic source={tableSvg(tableW(floats ? on.length : 0), s.state === 'active' || s.state === 'online')} alt="" width={tableW(floats ? on.length : 0)} height={14} /> : null}
            </Box>
            <Box flexDirection="column" width="100%" minWidth={0}>
              <Box flexDirection="row" alignItems="center" gap="xs" minWidth={0}>
                <Box flexShrink={1} minWidth={0}>
                  <Text weight="semibold" color="text" wrap="truncate-end">{s.me ? (me ?? 'You') : s.name}</Text>
                </Box>
                {s.me && floats ? (
                  <Box flexShrink={0} backgroundColor="rgba(128,128,128,0.22)" paddingX="xs">
                    <Text size="caption">You</Text>
                  </Box>
                ) : null}
              </Box>
              <Text size="footnote" dimColor wrap="truncate-end">{s.me && !floats ? 'You' : good}</Text>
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
    // VS Code's pane is narrow and wraps a row that doesn't fit, so there
    // it is three to a row, in plain order; nothing floats there, so the
    // reversed drawing that keeps a hover card on top isn't needed.
    const per = floats ? 4 : 3
    const rows: RenderNode[][] = []
    for (let i = 0; i < cells.length; i += per) rows.push(cells.slice(i, i + per))
    if (!floats) {
      // Three equal columns. Each card keeps a button's column at its left,
      // which is also the margin on the left: the grid keeps one column on
      // the right to match, and one more between cards, so the gaps across
      // are two columns. A line is about 2.4 columns tall, so 0.85 of one
      // between rows is the same gap down. A short last row keeps empty
      // cells, so its cards stay the width of the rest.
      return (
        <Box key={key} flexDirection="column" rowGap={0.85} paddingRight={1}>
          {rows.map((row, r) => (
            <Box key={`${key}-r${r}`} flexDirection="row" flexWrap="nowrap" alignItems="stretch" columnGap={1}>
              {row}
              {Array.from({ length: per - row.length }, (_, i) => <Box key={`${key}-r${r}-gap${i}`} {...cellSize} />)}
            </Box>
          ))}
        </Box>
      )
    }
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
  const SHOWN = floats ? 8 : 6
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
    // VS Code's cards are narrow: one face there, the size of a person's,
    // at the same table, so the card matches the others.
    const fit = floats ? 3 : 1
    const size = 32
    return (
    <Box key="pc-sum-cell" {...cellSize} minWidth={0} flexDirection="column">
      <Button key={pressedKey('pc-sum')} label={`Everyone: ${more ? `${more} more online, ` : ''}${off} offline`} plain onPress={pressing('pc-sum', () => act.go({ kind: 'people' }))} hover={{ color: 'text' }}>
        <Box flexDirection="column" alignItems="flex-start" gap="xs" minWidth={0} padding="sm" {...cardPad} {...(graphic ? { borderStyle: 'round', borderColor: CLEAR } : {})}>
          {/* The same shape as a person's card, so the rows line up: the
              people it hides at one table. */}
          <Box flexDirection="column" alignItems="flex-start">
            <Box flexDirection="row" alignItems="flex-end" gap="xs" paddingX="xs">
              {hidden.slice(0, fit).map(p => face(`pc-sum-${keyOf(p.name)}`, p, size, p.state, 'characters'))}
            </Box>
            {Pic ? (floats
              ? <Pic source={tableSvg(Math.min(fit, Math.max(1, hidden.length)) * (size + 4) + 8, false)} alt="" width={Math.min(fit, Math.max(1, hidden.length)) * (size + 4) + 8} height={14} />
              : <Pic source={tableSvg(tableW(0), false)} alt="" width={tableW(0)} height={14} />) : null}
          </Box>
          <Text weight="semibold" color="text" wrap="truncate-end">{more ? `+${more}${floats ? ' more' : ''} online` : `${off} offline`}</Text>
          <Text size="footnote" dimColor wrap="truncate-end">{more ? (floats ? `${off} offline · See all ›` : `${off} offline`) : 'See all ›'}</Text>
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
        {press('pl-all', "Who's here", () => act.go({ kind: 'people' }), <Text dimColor>{rest ? `${rest} ›` : '›'}</Text>)}
      </Box>
    )
  }
  const happening = () => !graphic && !alone ? peopleLine() : Pic && !alone ? peopleGrid() : (
    <Box key="happening" flexDirection="column" gap="xs">
      {sectionHead('happening-h', "Here's what's up", 0, false)}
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
              <Text size="footnote" wrap="truncate-end">{`→ ${x.to.join(', ') || 'the room'}: ${preview(x.body)}`}</Text>
              {small(`mv-s-${x.seq}-ago`, x.ago)}
            </Box>
          )),
        )}
      </Box>
    ) : null

  const movesScreen = () => {
    const mv = moves!
    return (
      // In a terminal the pane is as tall as the window, so home is the part
      // that scrolls (the header above and the message box below stay put):
      // otherwise the terminal shows its foot and cuts the top, For you
      // included. Desktop scrolls the whole pane.
      <Box key="moves" flexDirection="column" gap="md" {...(graphic ? { flexGrow: 1 } : { overflowY: 'scroll' as const, paddingRight: 3 })}>
        {view.connected ? null : <Box key="offline-at" {...edge}>{small('offline', 'Reconnecting…')}</Box>}
        {happening()}
        <Box key="mv-yours" flexDirection="column" gap="sm">
          {sectionHead('mv-yours-h', 'For you', mv.yours.length, true)}
          {mv.yours.length ? mv.yours.map(x => moveRow(x, false)) : <Box key="mv-none" {...edge}>{small('mv-none-t', 'Nothing for you right now.')}</Box>}
        </Box>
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
    return (
      <Box key="mv-acts" flexDirection="column" gap="xs">
        {prLine ? small('mv-acts-pr', prLine) : null}
        <Box flexDirection="row" alignItems="center" gap="sm" flexWrap="wrap">
          {main ? <Button key="mv-main" label={main.label} variant="primary" onPress={() => act.fill(main.text, { room: x.room, seq: x.seq, what: main.label.split(' ')[0]!.toLowerCase() })} /> : <Button key="mv-answer" label={`${m.kind === 'ask' ? 'Answer' : 'Reply to'} ${x.who}`} variant="primary" onPress={() => act.replyTo({ seq: m.seq, from: m.from, kind: m.kind })} />}
          {main ? null : <Button key="mv-draft" label="✻ Draft" variant="secondary" onPress={() => act.draft({ seq: m.seq, from: m.from, kind: m.kind })} />}
          <Button key="mv-done" label="✓ Done" variant="secondary" onPress={() => { act.react(m, 'done'); act.back() }} />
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
    return (
      <Box key="room" flexDirection="column" gap="sm" flexGrow={1} {...(graphic ? {} : { minHeight: 0 })}>
        {moves ? (
          <Box key="room-head" flexDirection="row" alignItems="center" gap="sm" {...edge}>
            {press('to-house', 'Back to Rooms', () => act.tab('rooms'), <Text dimColor size="footnote">‹ Rooms</Text>)}
            <Text weight="semibold">{`#${room}`}</Text>
          </Box>
        ) : null}
        {facesRow()}
        {view.connected ? null : <Box key="offline-at" {...edge}>{small('offline', 'Reconnecting…')}</Box>}
        <Box key="timeline" flexDirection="column" flexGrow={1} {...(graphic ? { justifyContent: 'flex-end' as const } : { gap: 'sm' as const, minHeight: 0 })}>
          {rows.length ? rows : alone && !onlyForYou ? aloneBlock() : <Box key="empty-at" {...edge}>{small('empty', onlyForYou ? 'Nothing waits on you.' : 'Nothing here yet. Say what you’re on below.')}</Box>}
        </Box>
      </Box>
    )
  }

  // ------------------------------------------------------------ inside a message

  const messageScreen = (seq: number) => {
    const m = find(seq)
    if (!m) return <Box key="message" flexDirection="column" gap="sm" {...edge}>{[backRow(), small('gone', 'This message is no longer kept here.')]}</Box>
    const t = threadOf(seq, heard)
    const seat = seatOf(people, m.from)
    const w = whoTo(m, me)
    const to = `→ ${w.to === 'room' ? `#${room}` : w.to}`
    const reacted = reactionLine(m, me)
    const mine = forMe(m)
    const waiting = m.kind === 'ask' && !t.replies.length && !(m.reactions ?? []).some(r => r.what === 'done')
    return (
      <Box key="message" flexDirection="column" gap="sm" flexGrow={1} minHeight={0} {...edge} {...(graphic ? { overflowY: 'scroll' as const } : {})}>
        {backRow()}
        <Box key="msg" flexDirection="row" alignItems="flex-start" gap={1}>
          {face('msg-face', { name: m.from, colour: m.colour ?? seat?.colour, initials: m.initials ?? seat?.initials, isAgent: seat?.isAgent, role: seat?.role, look: m.look ?? seat?.look }, 30)}
          <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0} gap="xs">
            {/* Who it went to, on the name's line, only when that isn't you:
                yours is plain from where you opened it. */}
            {head('msg-head', w.to === 'You' ? w.from : `${w.from} ${to}`, shortAgo(m.ago), false)}
            {/* What it answers, as a quote above its words; a press opens it. */}
            {t.parent
              ? press('parent', `Open ${t.parent.from}'s message`, () => act.go({ kind: 'message', seq: t.parent!.seq }), (
                  <Box flexDirection="row" gap="xs" minWidth={0} {...(graphic ? { paddingX: 'sm' as const, paddingY: 'xs' as const, backgroundColor: 'rgba(128,128,128,0.10)', ...round } : {})}>
                    <Text size="footnote" dimColor wrap="truncate-end">{`${whoTo(t.parent, me).from}: “${preview(t.parent.body)}”`}</Text>
                  </Box>
                ))
              : null}
            <Markdown key="msg-body" text={m.body} />
            {waiting ? small('msg-wait', `○ Waiting on ${w.to === 'room' ? 'the room' : w.to}`) : null}
            {reacted ? small('msg-react', reacted) : null}
            {moveActs(m) ?? (mine ? (
              <Box key="msg-acts" flexDirection="row" gap="sm" flexWrap="wrap">
                <Button key="done" label="✓ Done" variant="secondary" onPress={() => act.react(m, 'done')} />
                {m.needs!.mine !== 'seen' ? <Button key="seen" label="👀 On it" variant="secondary" onPress={() => act.react(m, 'seen')} /> : null}
              </Box>
            ) : null)}
          </Box>
        </Box>
        {t.replies.map(r => {
          const rs = seatOf(people, r.from)
          return press(
            `re-${r.seq}`,
            `Open ${r.from}'s reply`,
            () => act.go({ kind: 'message', seq: r.seq }),
            <Box flexDirection="row" alignItems="flex-start" gap={1} paddingLeft={graphic ? 4 : 2} minWidth={0}>
              {d.labelOnly ? null : face(`re-${r.seq}-face`, { name: r.from, colour: r.colour ?? rs?.colour, initials: r.initials ?? rs?.initials, isAgent: rs?.isAgent, role: rs?.role }, 22)}
              <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
                <Box flexDirection="row" alignItems="center" gap={1}>
                  <Text weight="semibold" size="footnote" wrap="truncate-end">{whoTo(r, me).from}</Text>
                  {small(`re-${r.seq}-ago`, shortAgo(r.ago))}
                </Box>
                <Text maxLines={4} wrap="wrap">{preview(r.body)}</Text>
              </Box>
            </Box>,
          )
        })}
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
      <Box key="rooms" flexDirection="column" gap={graphic ? 'sm' : 'xs'} flexGrow={1} minHeight={0} {...(graphic ? {} : { overflowY: 'scroll' as const })} {...(d.labelOnly ? { rowGap: 0.5 } : {})}>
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
            <Button key="new-room" label="+ New room" variant="secondary" onPress={() => act.go({ kind: 'newroom' })} />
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
      // VS Code draws no box floating over another, so there the menu sits in
      // place under the coffeehouse's name, pushing the screen down.
      <Box key="houses-menu" {...(floats ? { position: 'absolute' as const, top: 2.4, left: 0.5, width: 34 } : { marginX: 1 })} flexDirection="column" backgroundColor="#262626" borderStyle="round" borderColor="rgba(128,128,128,0.28)" padding="xs">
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
            {press('stop-ask', `Don't ask ${toLabel}`, () => act.ask(null), <Text dimColor size="footnote">✕</Text>)}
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

  // A sheet at the foot, over the room: its title, ✕, then what it holds.
  const sheet = (key: string, title: string, children: (RenderNode | null)[]) => (
    <Box key={key} flexDirection="column" gap="md" {...(graphic ? { backgroundColor: CARD, paddingX: 'sm' as const, paddingY: 'md' as const, ...round } : {})}>
      <Box key={`${key}-top`} flexDirection="row" alignItems="center" justifyContent="space-between" gap={1}>
        <Text weight="semibold" wrap="truncate-end">{title}</Text>
        {press('close', 'Close', act.back, <Text dimColor>✕</Text>)}
      </Box>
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
        {/* In a terminal the header keeps to the coffeehouse's name; its
            café and Invite are here. */}
        {!graphic && !looking ? (
          <Box key="settings-house" flexDirection="column" {...edge}>
            {d.cafe ? press('settings-visit', 'Visit your coffeehouse in your browser', act.openCafe, <Text>Visit your coffeehouse ›</Text>) : null}
            {press('settings-invite', `Invite a teammate to #${room}`, invite, <Text>+ Invite a teammate ›</Text>)}
          </Box>
        ) : null}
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
  const opened = fs.kind === 'message' ? find(fs.seq) : null
  const target: Target = opened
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
        : fs.kind === 'settings' || fs.kind === 'houses'
          ? null
          : fs.kind === 'peek'
          ? peekBar(fs.name)
          : fs.kind === 'rooms'
            ? null
            : composer(target)

  return (
    // Desktop scrolls the whole pane (a scrolling Box is the terminal's
    // alone): the pane is at least as tall as its window, so the box sits
    // at the foot, and grows past it with the room.
    <Box flexDirection="column" gap="md" {...(graphic ? { minHeight: '100%' } : { height: '100%' })}>
      {keep([houseRow(), menuOpen && !floats ? housesMenu() : null, switching && !menuOpen ? null : moves ? (onTab ? topTabs() : null) : tabs(), main(base), foot, graphic ? <Box key="foot-room" height={1} flexShrink={0} /> : null, menuOpen && floats ? housesMenu() : null])}
    </Box>
  )
}
