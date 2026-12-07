// A teammate at their table in the room pane: what they last told the room,
// how long ago, whether they're online, and whether that was in the last hour.
// `who` is the name the room knows them by (yours, for your own table);
// `fresh`, they sent something you haven't read; `waited`, you're waiting on
// their answer.
export type Seat = {
  who: string
  name: string
  said: string
  ago: string
  away: boolean
  steam: boolean
  fresh: boolean
  waited: boolean
}
// A question waiting on the person's answer, and how long it has waited.
// `draft`: a reply Claude wrote for it while nobody was at the keyboard, its
// own words, waiting for the person's Send.
export type Ask = { seq: number; from: string; body: string; ago?: string; draft?: string }
// A teammate's message that came in since the person last pressed Mark all
// read: who to (the room when empty), and `replyToMe`, an answer to one of
// their own questions. Whole, as markdown, and never put in a prompt.
export type Fresh = { seq: number; from: string; kind: string; to: string[]; replyToMe: boolean; body: string; ago: string }

// What the pane draws: outside a room, the room itself, or why it can't be read.
export type RoomView =
  | { kind: 'outside' }
  | { kind: 'error'; why: string }
  | {
      kind: 'room'
      connected: boolean
      // How many teammates are online.
      here: number
      // How many of them had a turn in the last ten minutes; the rest are
      // idle. Null when the relay doesn't tell them apart.
      active: number | null
      // Questions that need me, in red, and the ones I set aside (Later).
      asks: Ask[]
      later: Ask[]
      // What came in since I last looked: the newest few, how many in all,
      // and up to which message Mark all read reaches.
      fresh: Fresh[]
      freshCount: number
      freshUpTo: number | null
      // Online teammates at their tables, and the away ones folded into a line.
      seats: Seat[]
      away: Seat[]
      // Online, but heard nothing from in the last week.
      quiet: string[]
      // Teammates left off the list, and how many of those are offline
      // (null when the store doesn't say).
      more: number
      moreOffline: number | null
      me: Seat | null
    }

// One thing a teammate told the room, as check-inbox's `person` prints it;
// `answered`, on a question, whether anyone answered it.
export type Said = { seq: number; kind: string; to: string[]; ago: string; minutes: number; body: string; answered?: boolean }
// One thing anyone told the room, as check-inbox's `history` prints it.
export type Heard = Said & { from: string }
// A teammate's table, opened from the room: who, whether they're online (and
// then `active`, a turn in the last ten minutes, or idle, when known), their
// away note, and the last few things they said, newest first. `me` when it is
// your own.
export type Table = { who: string; name: string; me: boolean; online: boolean; active?: boolean; away: string | null; messages: Said[] }

declare module 'claude-code' {
  interface PluginState {
    coffeehouse: {
      room: Shaped<RoomView | null>
      table: Shaped<Table | null>
      // The room's History while it is open, and which messages in the pane are opened whole.
      history: Shaped<Heard[] | null>
      expanded: Shaped<number[]>
      home: string | null
    }
  }
}
