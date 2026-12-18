// What is on the room pane's screens (house-screens.tsx), apart from how it
// looks: the data a screen is drawn from, and, for the screens split so
// far, a plain model of each, with the actions on it. Nothing here knows
// which surface it is on. A renderer per look draws a model:
// house-terminal.tsx in rows of words, house-app.tsx in cards with pictures
// and hover. Whether an action exists is decided here, once, for every
// surface; a renderer chooses only its look and where it sits (AGENTS.md,
// principle 7).

import type { Elements, UiPressArgument } from 'claude-code'
import type { CharacterLook, FaceStyle, Heard, HouseReply, MadeInvite, Move, NeedsYou } from '../types'
import { letters } from './room-scene'
import type { InRoom, People, Screen, Seat } from './house-scene'
import { HOME, initialsOf } from './house-scene'
import type { Abilities } from './surface'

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
  // What the surface can do (surface.ts): pictures, hover, a claude:// link,
  // its size, and where the keyboard is.
  can: Abilities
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

// look: the character a teammate picked, as the relay last showed it.
export type Faceable = { name: string; colour?: string; initials?: string; isAgent?: boolean; role?: string; owner?: string; look?: CharacterLook | null }

// Never a "?": with no initials sent, they come from the name.
export function mark(f: Faceable): string {
  return f.isAgent ? letters((f.role ?? f.name).replace(/[^A-Za-z]/g, '').slice(0, 1).toUpperCase()) : letters(f.initials ?? initialsOf(f.name))
}

// A message as the timeline needs it, from the room's messages or, for one
// past them, from For you.
export type Msg = Heard & { needs?: NeedsYou }

// What every screen works from: where the pane is, the room on screen, and
// each message by its number, from the room's history or, past it, from
// For you and Waiting on.
export type Ctx = {
  d: HouseData
  me: string | null
  screen: Screen
  under: Screen
  room: string
  needs: Map<number, NeedsYou>
  fresh: Set<number>
  moves: InRoom['moves']
  moveAt: (seq: number) => Move | null
  find: (seq: number) => Msg | null
  forMe: (m: Msg) => boolean
}

// A name as a key: what a control's key may hold.
export const keyOf = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, '_')

export function contextOf(d: HouseData): Ctx {
  const { view, heard, me } = d
  const screen = d.nav[d.nav.length - 1] ?? HOME
  const under = d.nav[d.nav.length - 2] ?? HOME
  const room = view.room ?? 'main'
  const needs = new Map(view.needsYou.map(n => [n.seq, n]))
  const fresh = new Set(view.freshSeqs)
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
  return { d, me, screen, under, room, needs, fresh, moves, moveAt, find, forMe }
}
