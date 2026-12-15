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
import type { CharacterLook, FaceStyle, Heard, HouseReply, MadeInvite, NeedsYou, OtherHouse } from '../types'
import { LOOK_CHOICES, agentBlob, characterSvg, lookOf } from './face-art'
import { BADGE_SIZE, ON_BADGE, badgeColour, letters, preview, shortAgo } from './room-scene'
import { pressedKey, pressing } from './pressed'
import type { InRoom, People, Screen, Seat } from './house-scene'
import { HOME, facesOf, initialsOf, reactionLine, seatLabel, seatOf, sentBy, threadOf, timelineOf, whoTo } from './house-scene'

export type El = Pick<Elements['terminal'], 'Box' | 'Text' | 'Button' | 'Markdown'> & {
  Input?: Elements['terminal']['Input']
  Svg?: Elements['desktop']['Svg']
}

// `house`: another coffeehouse of the person's, by name; the words go there.
export type Target = { reply?: HouseReply; to?: string; house?: string }
// Which field the words were typed in: the box at the foot, or the one under a message.
export type SendBox = 'foot' | 'reply'

export type Actions = {
  go: (s: Screen) => void
  back: () => void
  replyTo: (m: HouseReply | null) => void
  react: (m: { seq: number; from: string }, what: 'done' | 'seen') => void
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
  // Another coffeehouse looked into: the message its box answers, or none.
  replyAway: (m: HouseReply | null) => void
  send: (text: string, target: Target, box?: SendBox) => void
  sendTyped: (target: Target, box: SendBox) => void
}

export type HouseData = {
  graphic: boolean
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
  // Another coffeehouse looked into, as read: its name, the room this
  // computer is in there, your name there, its last messages (newest
  // first), why it couldn't be read, and the message its box answers.
  away?: { name: string; room: string; me: string | null; messages: Heard[]; why?: string; reply: HouseReply | null } | null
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
const RAIL_X = ROW_IN + TL_COL / 2 - RAIL_W / 2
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
} as const
const toolSvg = (path: keyof typeof TOOL_PATHS) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16"><g fill="none" stroke="${path === 'claude' ? '#d97757' : '#bdbab2'}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${TOOL_PATHS[path]}</g></svg>`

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
// The café: a cup with steam, in the icons' grey.
const CUP_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16"><g fill="none" stroke="#8a877f" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">' +
  '<path d="M2.75 7.25h8.5v2.5a4.25 4.25 0 0 1-8.5 0Z"/><path d="M11.25 8h.75a1.75 1.75 0 0 1 0 3.5h-1"/><path d="M5.5 2.25c-.6.7-.6 1.5 0 2.2M8.5 2.25c-.6.7-.6 1.5 0 2.2"/></g></svg>'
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

export function drawHouse(el: El, d: HouseData, act: Actions): RenderElement {
  const { Box, Text, Button, Markdown, Input, Svg } = el
  const { graphic, view, heard, people, me } = d
  const Pic = graphic && Svg ? Svg : null
  const screen = d.nav[d.nav.length - 1] ?? HOME
  const under = d.nav[d.nav.length - 2] ?? HOME
  const room = view.room ?? 'main'
  const needs = new Map(view.needsYou.map(n => [n.seq, n]))
  const fresh = new Set(view.freshSeqs)
  const keyOf = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, '_')
  const keep = (xs: (RenderNode | null | false)[]) => xs.filter((c): c is RenderNode => Boolean(c))

  const find = (seq: number): Msg | null => {
    const h = heard.find(x => x.seq === seq)
    const n = needs.get(seq)
    if (h) return n ? { ...h, needs: n } : h
    if (!n) return null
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

  // The rooms you're in, the one you're in filled; ▾ for every room.
  // The coffeehouse mark and the house's name, which open the café, and
  // Invite on the right, always in reach.
  const invite = () => act.go({ kind: 'invite' })
  // The person's other coffeehouses, and what is for them there in all.
  const houses = view.houses ?? []
  const forYouAway = houses.reduce((n, o) => n + o.forMe, 0)
  const awayWith = houses.filter(o => o.forMe > 0)
  const switching = screen.kind === 'houses' || screen.kind === 'house'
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
    // café is still the cup, beside the rooms.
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
          ? press('to-houses', open ? 'Close your coffeehouses' : `Your coffeehouses${forYouAway ? `, ${forYouAway} for you in the others` : ''}`, () => (open ? act.back() : act.go({ kind: 'houses' })), switcher)
          : d.cafe
            ? press('brand', 'Open the café in your browser', act.openCafe, brand)
            : brand}
      </Box>
      <Box flexShrink={0}>
        <Button key="invite-top" label={`Invite a teammate to #${room}`} variant="secondary" onPress={invite}>
          <Text size="footnote">+ Invite</Text>
        </Button>
      </Box>
    </Box>
    )
  }
  // Under the top row while something is for you in another coffeehouse:
  // how much, and where. It opens that coffeehouse, or the list of them
  // when it is in more than one.
  const awayBanner = () => {
    if (!forYouAway || switching) return null
    const one = awayWith.length === 1 ? awayWith[0]! : null
    const words = one ? `${forYouAway} for you in ${one.name}` : `${forYouAway} for you in ${awayWith.length} other coffeehouses`
    return (
      <Box key="away-banner" {...edge}>
        {press('away-banner', one ? `Open ${one.name}: ${words}` : `Your coffeehouses: ${words}`, () => act.go(one ? { kind: 'house', name: one.name } : { kind: 'houses' }), (
          <Box flexDirection="row" alignItems="center" gap="xs" minWidth={0} {...(graphic ? { backgroundColor: TINT, paddingX: 'sm' as const, paddingY: 'xs' as const, ...round } : {})}>
            <Text size="footnote" color="claude" weight="semibold" wrap="truncate-end">{words}</Text>
            <Text size="footnote" dimColor>›</Text>
          </Box>
        ), false)}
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
      <Button key="alone-invite" label="Invite" variant="primary" onPress={invite} />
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

  const tabs = () => {
    const joined = view.list.filter(r => r.joined || r.here)
    const open = screen.kind === 'rooms'
    const elsewhere = view.list.filter(r => !r.here).reduce((n, r) => n + r.needsYou + r.unread, 0)
    return (
      <Box key="tabs" flexDirection="row" alignItems="center" gap="xs">
        <Box key="tabs-list" flexDirection="row" alignItems="center" gap="xs" flexGrow={1} flexShrink={1} minWidth={0} overflow="hidden" {...PRESS.in} {...PRESS.out}>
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
        {d.cafe
          ? press('cafe', 'Open the café in your browser', act.openCafe, (
              <Box>
                {Pic ? <Pic key="cafe-icon" source={CUP_SVG} alt="" width={ICON} height={ICON} /> : <Text dimColor>☕</Text>}
              </Box>
            ))
          : null}
        {press('to-rooms', open ? 'Close all rooms' : `All rooms${elsewhere ? `, ${elsewhere} new elsewhere` : ''}`, () => (open ? act.back() : act.go({ kind: 'rooms' })), (
          <Box flexDirection="row" alignItems="center" gap="xs">
            {Pic ? <Pic key="to-rooms-icon" source={chevronSvg(open, open, true)} alt="" width={ICON} height={ICON} /> : <Text {...(open ? { color: 'claude' } : { dimColor: true })}>{open ? '▴' : '▾'}</Text>}
          </Box>
        ))}
        {press('settings', 'Settings', () => (screen.kind === 'settings' ? act.back() : act.go({ kind: 'settings' })), (
          <Box>
            {Pic ? <Pic key="settings-icon" source={cogSvg(screen.kind === 'settings')} alt="" width={ICON} height={ICON} /> : <Text {...(screen.kind === 'settings' ? { color: 'claude' } : { dimColor: true })}>⚙</Text>}
          </Box>
        ))}
      </Box>
    )
  }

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
        {n && !open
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
  const messageRow = (m: Msg, prefix = 'tl', first = false, last = false) => {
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
      <Box flexDirection="column" gap="xs" flexGrow={1} flexShrink={1} minWidth={0} {...(graphic ? { paddingTop: 1, paddingBottom: 1 } : {})}>
        <Box flexDirection="row" alignItems="center" minWidth={0} height={graphic ? 1 : undefined} {...(graphic ? { paddingRight: tools.length * 3 + String(m.seq).length + 2 } : {})}>
          {head(`${k}-head`, w.from, shortAgo(m.ago), toMe)}
        </Box>
        <Text maxLines={3} wrap="wrap" weight={fresh.has(m.seq) && !mine ? 'semibold' : 'regular'}>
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
    // The timeline: one line runs down through every face, oldest at the
    // top. Each message draws one piece beside the press, from under its
    // face down past its block to just above the next face, so the 8px the
    // app leaves between blocks never breaks it (a positioned box can't sit
    // inside a press). One piece per gap: the line is see-through, so two
    // overlapping would show twice as bright.
    // The face, the name and the words are one press, so the whole message
    // lights under the pointer; the tools float at its top right, in room
    // the name keeps clear of.
    return (
      <Box key={`${k}-at`} flexDirection="column">
        {last ? null : <Box key={`${k}-down`} position="absolute" top={2.2} bottom={-0.8} left={RAIL_X} width={RAIL_W} backgroundColor={RAIL} />}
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
  const replyBox = (m: Msg, from: string) => {
    const r: HouseReply = { seq: m.seq, from: m.from, kind: m.kind }
    return (
      <Box key={`reply-${m.seq}-at`} flexDirection="row" alignItems={graphic ? 'flex-end' : 'flex-start'} gap="sm" {...(graphic ? {} : { paddingLeft: 4 })}>
        {Input ? (
          <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
            <Input key={`reply-${m.seq}`} placeholder={m.kind === 'ask' ? `Answer ${from}` : `Reply to ${from}`} {...(d.drawnReply === null ? {} : { value: d.drawnReply })} autoFocus rows={graphic ? 2 : 1} {...(Pic ? {} : { submitLabel: d.sending ? 'Sending' : 'Send' })} onInput={value => act.typeReply(value)} onSubmit={value => act.send(value, { reply: r }, 'reply')} />
          </Box>
        ) : null}
        {Input && Pic ? sendIcon(`reply-${m.seq}-send`, d.hasReply, () => act.sendTyped({ reply: r }, 'reply')) : null}
        {press('stop-reply', 'Stop replying', () => act.replyTo(null), <Text dimColor size="footnote">✕</Text>)}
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

  const roomScreen = () => {
    const forYou = view.needsYou.map(n => find(n.seq)).filter((m): m is Msg => m !== null && forMe(m))
    const seqs = new Set(heard.map(h => h.seq))
    const all = d.forYouOnly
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
        {facesRow()}
        {view.connected ? null : <Box key="offline-at" {...edge}>{small('offline', 'Reconnecting…')}</Box>}
        <Box key="timeline" flexDirection="column" flexGrow={1} {...(graphic ? { justifyContent: 'flex-end' as const } : { gap: 'sm' as const, minHeight: 0 })}>
          {rows.length ? rows : alone && !d.forYouOnly ? aloneBlock() : <Box key="empty-at" {...edge}>{small('empty', d.forYouOnly ? 'Nothing waits on you.' : 'Nothing here yet. Say what you’re on below.')}</Box>}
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
    const owner = seat?.isAgent && seat.owner ? (seat.owner === me ? 'Your agent' : `${seat.owner}’s agent`) : sentBy(m, me)
    const to = `→ ${w.to === 'room' ? `#${room}` : w.to}`
    const reacted = reactionLine(m, me)
    const mine = forMe(m)
    const waiting = m.kind === 'ask' && !t.replies.length && !(m.reactions ?? []).some(r => r.what === 'done')
    return (
      <Box key="message" flexDirection="column" gap="sm" flexGrow={1} minHeight={0} {...edge} {...(graphic ? { overflowY: 'scroll' as const } : {})}>
        {backRow()}
        {t.parent ? press('parent', `Open ${t.parent.from}'s message`, () => act.go({ kind: 'message', seq: t.parent!.seq }), small('parent-t', `↑ #${t.parent.seq} ${whoTo(t.parent, me).from}: ${preview(t.parent.body)}`)) : null}
        <Box key="msg" flexDirection="row" alignItems="flex-start" gap={1}>
          {face('msg-face', { name: m.from, colour: m.colour ?? seat?.colour, initials: m.initials ?? seat?.initials, isAgent: seat?.isAgent, role: seat?.role, look: m.look ?? seat?.look }, 30)}
          <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0} gap="xs">
            {head('msg-head', w.from, shortAgo(m.ago), false, m.seq)}
            {small('msg-meta', owner ? `${owner} ${to}` : to)}
            <Markdown key="msg-body" text={m.body} />
            {waiting ? small('msg-wait', `○ Waiting on ${w.to === 'room' ? 'the room' : w.to}`) : null}
            {reacted ? small('msg-react', reacted) : null}
            {mine ? (
              <Box key="msg-acts" flexDirection="row" gap="sm" flexWrap="wrap">
                <Button key="done" label="✓ Done" variant="secondary" onPress={() => act.react(m, 'done')} />
                {m.needs!.mine !== 'seen' ? <Button key="seen" label="👀 On it" variant="secondary" onPress={() => act.react(m, 'seen')} /> : null}
              </Box>
            ) : null}
          </Box>
        </Box>
        {t.replies.map(r => {
          const rs = seatOf(people, r.from)
          return press(
            `re-${r.seq}`,
            `Open ${r.from}'s reply`,
            () => act.go({ kind: 'message', seq: r.seq }),
            <Box flexDirection="row" alignItems="flex-start" gap={1} paddingLeft={graphic ? 4 : 2} minWidth={0}>
              {face(`re-${r.seq}-face`, { name: r.from, colour: r.colour ?? rs?.colour, initials: r.initials ?? rs?.initials, isAgent: rs?.isAgent, role: rs?.role }, 22)}
              <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
                <Box flexDirection="row" alignItems="center" gap={1}>
                  <Text weight="semibold" size="footnote" wrap="truncate-end">{whoTo(r, me).from}</Text>
                  {small(`re-${r.seq}-ago`, `${shortAgo(r.ago)}\u2002#${r.seq}`)}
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
    const state = s.state === 'offline' ? (s.ago && !s.ghost ? `last said ${s.ago}` : '') : s.isAgent && s.said ? s.said : !graphic && s.state === 'idle' ? 'idle' : ''
    const canAsk = !s.me && !(s.isAgent && s.owner === me)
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
    ) : (
      face(`${k}-face`, s, 28, s.state)
    )
    const row = (
      <Box key={`${k}-at`} flexDirection="row" alignItems="center" gap="sm" paddingRight="sm" minWidth={0} {...(graphic ? {} : { paddingLeft: 'sm' as const, paddingY: 'xs' as const })} {...(rail ? { flexGrow: 1 } : {})}>
        <Box flexGrow={1} flexShrink={1} minWidth={0}>
          <Button key={pressedKey(k)} label={`Open ${s.name}`} plain onPress={pressing(k, () => act.go({ kind: 'person', name: s.name }))}>
            <Box flexDirection="row" alignItems={owner ? 'stretch' : 'center'} gap={1} minWidth={0} {...(graphic ? { ...(owner ? { paddingLeft: TREE_IN, paddingRight: 'sm' as const } : { paddingX: 'sm' as const }), paddingY: owner ? 0 : ('xs' as const) } : depth ? { paddingLeft: 1 } : {})}>
              {depth && !graphic ? <Text dimColor>{last ? '└' : '├'}</Text> : null}
              {faceAt}
              <Box flexShrink={0} alignSelf="center">
                <Text weight={depth ? 'regular' : 'semibold'} dimColor={s.state === 'offline' || s.ghost} wrap="truncate-end">
                  {s.me ? 'You' : depth ? seatLabel(s) : s.name}
                </Text>
              </Box>
              {state ? (
                <Box flexShrink={1} minWidth={0} alignSelf="center">
                  {small(`${k}-state`, state)}
                </Box>
              ) : null}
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

  const peopleScreen = () => (
    <Box key="people" flexDirection="column" gap="sm" flexGrow={1} minHeight={0}>
      {facesRow()}
      {alone ? aloneBlock() : null}
      <Box key="here" flexDirection="column" {...(graphic ? { overflowY: 'scroll' as const } : {})}>
        {alone ? null : inviteRow()}
        {people.others.flatMap(s => withAgents('p', s))}
        {people.offline.length
          ? press('offline', d.offlineOpen ? 'Hide who is offline' : 'Show who is offline', act.toggleOffline, <Box paddingY="xs" {...edge}>{small('offline-t', `${d.offlineOpen ? '▾' : '▸'} Offline · ${people.offline.length}`)}</Box>)
          : null}
        {d.offlineOpen ? people.offline.flatMap(s => withAgents('o', s)) : null}
        {people.me ? withAgents('me', people.me, true) : null}
        {people.me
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
  const roomsScreen = () => (
    <Box key="rooms" flexDirection="column" gap="xs" flexGrow={1} minHeight={0} {...(graphic ? { overflowY: 'scroll' as const } : {})}>
      {view.list.map(r => {
        const k = `room-${keyOf(r.name)}`
        const n = r.needsYou + r.unread
        const extra = view.joinable.find(j => j.name === r.name)
        // Only a room you're not in says more: who's in it, so you know
        // what you'd join. The rest show a count when something is new.
        const sub = r.joined || r.here ? null : extra ? `${extra.people} ${extra.people === 1 ? 'person' : 'people'} · not joined` : 'Not joined'
        return (
          <Box key={`${k}-at`} flexDirection="column">
            <Button
              key={pressedKey(k)}
              label={r.here ? `#${r.name}, the room you're in` : r.joined ? `Open #${r.name}` : `Look in #${r.name}`}
              plain
              onPress={pressing(k, () => (r.here ? act.go(HOME) : r.joined ? act.openRoom(r.name, true) : act.go({ kind: 'peek', name: r.name })))}
            >
              <Box flexDirection="column" gap="xs" minWidth={0} {...(graphic ? { paddingX: 'sm' as const, paddingY: 'xs' as const } : {})}>
                <Box flexDirection="row" alignItems="center" gap={1} minWidth={0}>
                  <Text dimColor>#</Text>
                  <Box flexGrow={1} flexShrink={1} minWidth={0}>
                    <Text weight={r.here ? 'semibold' : 'regular'} dimColor={!r.here && !r.joined} wrap="truncate-end">{r.name}</Text>
                  </Box>
                  {r.needsYou && !r.here ? <Text size="footnote" color="claude" weight="semibold">{String(r.needsYou)}</Text> : n && !r.here ? count(`${k}-n`, n) : null}
                </Box>
                {sub ? small(`${k}-sub`, sub) : null}
              </Box>
            </Button>
          </Box>
        )
      })}
      <Box key="new-room-at" flexDirection="row" paddingTop="xs" {...edge}>
        <Button key="new-room" label="+ New room" variant="secondary" onPress={() => act.go({ kind: 'newroom' })} />
      </Box>
    </Box>
  )

  // ------------------------------------------------------------ coffeehouses

  // Your coffeehouses on this computer, from the name in the top row: this
  // one first, then the others, each with what is for you there.
  const housesScreen = () => (
    <Box key="houses" flexDirection="column" gap="xs" flexGrow={1} minHeight={0} {...(graphic ? { overflowY: 'scroll' as const } : {})}>
      {press('house-here', `${view.title ?? 'This coffeehouse'}, the one you're in`, act.back, (
        <Box flexDirection="row" alignItems="center" gap={1} minWidth={0} {...(graphic ? { paddingX: 'sm' as const, paddingY: 'xs' as const } : {})}>
          <Box flexGrow={1} flexShrink={1} minWidth={0}>
            <Text weight="semibold" wrap="truncate-end">{view.title ?? 'This coffeehouse'}</Text>
          </Box>
          {small('house-here-n', '✓ here')}
        </Box>
      ), true)}
      {houses.map(other => {
        const k = `house-${keyOf(other.name)}`
        const said = other.ask ? `${other.ask.from} asked you${other.ask.room !== 'main' ? ` in #${other.ask.room}` : ''}: “${other.ask.quote}”` : other.forMe ? null : 'Quiet'
        return press(k, `Open ${other.name}${other.forMe ? `, ${other.forMe} for you` : ''}`, () => act.go({ kind: 'house', name: other.name }), (
          <Box flexDirection="column" gap="xs" minWidth={0} {...(graphic ? { paddingX: 'sm' as const, paddingY: 'xs' as const } : {})}>
            <Box flexDirection="row" alignItems="center" gap={1} minWidth={0}>
              <Box flexGrow={1} flexShrink={1} minWidth={0}>
                <Text wrap="truncate-end">{other.name}</Text>
              </Box>
              {other.forMe ? <Text size="footnote" color="claude" weight="semibold">{`${other.forMe} for you`}</Text> : null}
            </Box>
            {said ? <Text size="footnote" dimColor maxLines={2} wrap="wrap">{said}</Text> : null}
          </Box>
        ))
      })}
      <Box key="houses-how" paddingTop="xs" {...edge}>
        <Text size="footnote" dimColor wrap="wrap">{`Each keeps its own rooms and relay. Looking in one doesn't move this folder: it stays in ${view.title ?? 'this coffeehouse'}.`}</Text>
      </Box>
    </Box>
  )

  // Another coffeehouse looked into: its room's last messages, oldest at the
  // top, what is for you tinted with Reply under it, and a box at the foot
  // that sends there. Nothing here is marked read.
  const awayScreen = (name: string) => {
    const a = d.away && d.away.name === name ? d.away : null
    const toMe = (m: Heard) => Boolean(a?.me && m.to.includes(a.me))
    const shown = a ? a.messages.slice(0, d.shown).reverse() : []
    const earlier = a ? a.messages.length - shown.length : 0
    const n = houses.find(o => o.name === name)?.forMe ?? 0
    return (
      <Box key="away" flexDirection="column" gap="sm" flexGrow={1} {...(graphic ? {} : { minHeight: 0 })}>
        <Box key="away-head" flexDirection="row" alignItems="center" justifyContent="space-between" gap={1} {...edge}>
          {backRow()}
          {n ? (
            <Box flexDirection="row" alignItems="center" gap="xs">
              <Text size="footnote" dimColor>For you</Text>
              <Text size="footnote" color="claude" weight="semibold">{String(n)}</Text>
            </Box>
          ) : null}
        </Box>
        <Box key="away-where" {...edge}>{small('away-where-t', a ? `#${a.room} in ${name}, another coffeehouse` : `${name}, another coffeehouse`)}</Box>
        <Box key="away-timeline" flexDirection="column" gap="sm" flexGrow={1} {...(graphic ? { justifyContent: 'flex-end' as const } : { minHeight: 0 })}>
          {!a ? (
            <Box key="away-reading" {...edge}>{small('away-reading-t', `Reading ${name}…`)}</Box>
          ) : a.why ? (
            <Box key="away-why" {...edge}><Text size="footnote" dimColor wrap="wrap">{`Couldn't read ${name}: ${a.why}.`}</Text></Box>
          ) : !shown.length ? (
            <Box key="away-empty" {...edge}>{small('away-empty-t', 'Nothing here yet.')}</Box>
          ) : (
            keep([
              earlier ? press('away-older', `Show ${earlier} earlier`, act.more, <Box flexDirection="row" {...edge}><Text dimColor size="footnote">{`↑ ${earlier} earlier`}</Text></Box>) : null,
              ...shown.map(m => {
                const k = `aw-${m.seq}`
                const mine = toMe(m) && !(m.kind === 'ask' && m.answered)
                const replying = a.reply?.seq === m.seq
                return (
                  <Box key={`${k}-at`} flexDirection="row" gap={1} minWidth={0} paddingX={graphic ? ROW_IN : 'sm'} {...(mine && graphic ? { backgroundColor: TINT, paddingY: 'xs' as const, ...round } : {})}>
                    <Box flexShrink={0} paddingTop={graphic ? 0.5 : 0}>{face(`${k}-face`, { name: m.from, colour: m.colour, initials: m.initials, look: m.look }, graphic ? 32 : 30)}</Box>
                    <Box flexDirection="column" gap="xs" flexGrow={1} flexShrink={1} minWidth={0}>
                      {head(`${k}-head`, m.from, shortAgo(m.ago), toMe(m))}
                      <Text maxLines={3} wrap="wrap">{preview(m.body)}</Text>
                      {mine ? (
                        <Box key={`${k}-acts`} flexDirection="row" gap="sm">
                          <Button key={`${k}-re`} label={replying ? 'Replying' : m.kind === 'ask' ? `Answer ${m.from}` : `Reply to ${m.from}`} variant="secondary" onPress={() => act.replyAway(replying ? null : { seq: m.seq, from: m.from, kind: m.kind })} />
                        </Box>
                      ) : null}
                    </Box>
                  </Box>
                )
              }),
            ])
          )}
        </Box>
      </Box>
    )
  }

  // The box at the foot of another coffeehouse: its words go there, on that
  // coffeehouse's own relay, as a reply or to its room. Its own field, so
  // nothing typed for this room goes there.
  const awayComposer = (name: string) => {
    const reply = d.away && d.away.name === name ? d.away.reply : null
    const target: Target = reply ? { house: name, reply } : { house: name }
    const placeholder = reply ? `Reply to ${reply.from} in ${name}` : `Message #${d.away?.room ?? 'main'} in ${name}`
    return (
      <Box key="away-composer" flexDirection="column" gap="xs" {...edge}>
        {reply ? (
          <Box key="away-replying" flexDirection="row" alignItems="center" gap={1}>
            <Box flexGrow={1} flexShrink={1} minWidth={0}>{small('away-replying-t', `Replying to ${reply.from}`)}</Box>
            {press('away-stop', `Don't reply to ${reply.from}`, () => act.replyAway(null), <Text dimColor size="footnote">✕</Text>)}
          </Box>
        ) : null}
        {Input ? (
          <Box key="away-say-at" flexDirection="row" alignItems="flex-end" gap="sm" minWidth={0}>
            <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
              <Input key="away-say" placeholder={placeholder} {...(d.drawnReply === null ? {} : { value: d.drawnReply })} rows={graphic ? 2 : 1} {...(Pic ? {} : { submitLabel: d.sending ? 'Sending' : 'Send' })} onInput={value => act.typeReply(value)} onSubmit={value => act.send(value, target, 'reply')} />
            </Box>
            {Pic ? sendIcon('away-send', d.hasReply, () => act.sendTyped(target, 'reply')) : null}
          </Box>
        ) : null}
        {small('away-how', `Goes out in ${name}. This folder stays in ${view.title ?? 'this coffeehouse'}.`)}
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

  const opened = screen.kind === 'message' ? find(screen.seq) : null
  const target: Target = opened
    ? { reply: { seq: opened.seq, from: opened.from, kind: opened.kind } }
    : screen.kind === 'message'
      ? {}
      : d.to
        ? { to: d.to }
        : {}

  // A sheet draws over the screen it was opened from.
  const base = screen.kind === 'invite' || screen.kind === 'newroom' ? under : screen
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
      case 'house':
        return awayScreen(s.name)
      default:
        return roomScreen()
    }
  }
  const foot =
    screen.kind === 'invite'
      ? addSheet()
      : screen.kind === 'newroom'
        ? newRoomSheet()
        : screen.kind === 'settings' || screen.kind === 'houses'
          ? null
          : screen.kind === 'house'
          ? awayComposer(screen.name)
          : screen.kind === 'peek'
          ? peekBar(screen.name)
          : screen.kind === 'rooms'
            ? null
            : composer(target)

  return (
    // Desktop scrolls the whole pane (a scrolling Box is the terminal's
    // alone): the pane is at least as tall as its window, so the box sits
    // at the foot, and grows past it with the room.
    <Box flexDirection="column" gap="md" {...(graphic ? { minHeight: '100%' } : { height: '100%' })}>
      {keep([houseRow(), awayBanner(), switching ? null : tabs(), main(base), foot, graphic ? <Box key="foot-room" height={1} flexShrink={0} /> : null])}
    </Box>
  )
}
