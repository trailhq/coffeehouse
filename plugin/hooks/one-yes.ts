import { coffeehouseTool } from './tool-names'

// Who a send is from. Coffeehouse sends nothing without the person's yes
// (design principle 3), and in Claude Code the yes for a message is the
// person's own: they asked for it in a turn they typed ("tell Riley the build
// is green"), or said yes to a draft Claude showed, and Claude Code's own
// permission prompt shows what goes out, unless they chose "always allow"
// for the send tool. So a send in a turn the person typed is left to their
// settings (register.ts), in whatever words they used.
// A send with nobody there is refused: a subagent's call, or a turn nobody
// typed. A turn Coffeehouse started for a message is held by its own gate
// (statusline.ts).
// The room pane's Send needs none of this: the press is the yes, and the
// pane sends on its own (room.tsx).

// The send tool on Coffeehouse's own server, whatever plugin it came in, and
// not on a server whose name merely contains coffeehouse (tool-names.ts).
export const SEND_TOOL = coffeehouseTool('send')

// Whether a person typed the prompt this turn runs on.
let typed = false

// A prompt was submitted. Only what a person typed counts (at the terminal,
// in the app or over Remote Control), a slash command of theirs included: a
// turn Coffeehouse starts for a message, or anything the session was fed,
// doesn't. The engine takes one prompt.submit hook per plugin, so the line's
// hooks (statusline.ts), which already hear it, pass it on here.
export function heardPrompt(e: { origin: { kind: string }; isMeta?: true }): void {
  typed = (e.origin.kind === 'composer' || e.origin.kind === 'bridge') && !e.isMeta
}

// Forgets who typed, as a reload of the module does.
export function forgetSaid(): void {
  typed = false
}

// Whether this send is the person's: made by the main loop, in a turn they
// typed. A subagent's never is.
export function sentByPerson(agentId?: unknown): boolean {
  return agentId === undefined && typed
}

// Said to Claude when a send is refused. It is fixed text, so nothing from
// the room reaches the refusal.
export const NOBODY_TYPED =
  "coffeehouse: this send wasn't made in a turn your user typed, so it isn't sent: a subagent, or a turn nobody typed, can't send for them. Tell your user what you would send and to whom, and send it from the main conversation once they ask."
