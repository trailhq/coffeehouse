import { coffeehouseTool } from './tool-names'

// Whose a send is, and whether the person has seen its words. Coffeehouse
// sends nothing without the person's yes (design principle 3). In Claude Code
// the check on sends (register.ts) holds that in three steps:
//
// 1. Nobody there, nothing sent. A send that isn't made in a turn the person
//    typed is refused: a subagent's, or a turn that began with a background
//    task finishing, a schedule, a script. A turn Coffeehouse started for a
//    message is held by its own gate (statusline.ts).
// 2. Words the person has seen go on to their own settings: words they typed
//    in this turn ("tell Riley the build is green"), or the draft Claude
//    offered in its last answer (the quote above its "Send it?"), whole, to
//    the people, question or room named there. Whatever they then typed is
//    the yes: "yes", "send it", or anything else. Claude Code's prompt asks by default, or not once they
//    chose "always allow".
// 3. Words they haven't seen always get Claude Code's prompt, which shows
//    them: a message Claude wrote for them, a draft changed after they saw
//    it, anything a page, a file or a teammate's message put there, even a
//    teammate's message Claude quoted to them. No
//    setting or permission mode skips that prompt.
//
// The room pane's Send needs none of this: the press is the yes, and the
// pane sends on its own (room.tsx).

// The send tool on Coffeehouse's own server, whatever plugin it came in, and
// not on a server whose name merely contains coffeehouse (tool-names.ts).
export const SEND_TOOL = coffeehouseTool('send')
export const REACT_TOOL = coffeehouseTool('react')

// Words as they are compared: lower case, without the punctuation and
// markdown around them. An emoji stays a word, so one the person wasn't shown
// is not what they saw.
export function words(text: string): string[] {
  return text
    .replace(/[‘’]/g, "'")
    .toLowerCase()
    .split(/\s+/)
    .map(w => w.replace(/^[^\p{L}\p{N}\p{Extended_Pictographic}]+|[^\p{L}\p{N}\p{Extended_Pictographic}]+$/gu, ''))
    .filter(Boolean)
}

// Each run of quoted (`>`) lines in `text`, as words.
function quotes(text: string): string[] {
  const out: string[] = []
  let quote: string[] = []
  for (const line of [...text.split('\n'), '']) {
    if (/^\s*>/.test(line)) quote.push(line)
    else if (quote.length) {
      out.push(words(quote.join(' ')).join(' '))
      quote = []
    }
  }
  return out.filter(Boolean)
}

// The one draft Claude offered for sending, as words: its answer ends by
// asking whether to send it ("Send it?", in its last two lines), and the draft
// is the last quote above that question, or with no quote the paragraph just
// above it. Nothing else Claude said is a draft: a teammate's message it
// quoted from the inbox was shown to the person as theirs to read, not as
// something to send, so an answer that only quotes one offers nothing.
function offered(text: string): string | null {
  const lines = text.split('\n')
  const filled = lines.map((l, i) => (l.trim() ? i : -1)).filter(i => i >= 0)
  const asks = filled.slice(-2).find(i => /\bsend (?:it|this|that)\b[^?]*\?/i.test(lines[i]!))
  if (asks === undefined) return null
  const above = lines.slice(0, asks).join('\n')
  const quoted = quotes(above)
  if (quoted.length) return quoted[quoted.length - 1]!
  const paras = above.split(/\n\s*\n/).map(p => words(p).join(' ')).filter(Boolean)
  return paras.length ? paras[paras.length - 1]! : null
}

// The message is words the person typed, in the order they typed them.
export function typedBy(body: string, prompts: readonly string[]): boolean {
  const sent = words(body).join(' ')
  return sent !== '' && prompts.some(p => ` ${words(p).join(' ')} `.includes(` ${sent} `))
}

// The message is the draft Claude offered for sending, whole: not a piece of
// it, not the draft with something added, and not anything else it said.
export function shownIn(body: string, shown: string): boolean {
  const sent = words(body).join(' ')
  return sent !== '' && offered(shown) === sent
}

// Everyone the message names in `to` is named in `text` too ("Rushil" or
// "Rushil's"), so words meant for one person don't go to another unseen.
// A message to the room, or an answer going back to whoever asked, names none.
export function namesIn(text: string, to: readonly string[]): boolean {
  const said = new Set(words(text).map(w => w.replace(/'s$/, '')))
  return to.every(name => words(name.replace(/'s (?:Claude|Codex|Cursor|Grok Build|agent)$/i, '')).every(w => said.has(w)))
}

// What this session's person typed in the turn that is running (null when
// nobody typed for it), and what Claude had said just before.
export type Said = { prompts: readonly string[] | null; before: string | null }

// The parts of a send call these rules read.
export type Send = { body: string; to: readonly string[]; reply_to?: unknown; room?: unknown }

// Where the message goes was said to the person too: everyone it names; the
// question it answers, written as #N; another room of the coffeehouse, by
// its name. So words they saw for one place don't go to another unseen.
export function placeIn(text: string, send: Send): boolean {
  if (!namesIn(text, send.to)) return false
  if (send.reply_to !== undefined && !new RegExp(`#${Number(send.reply_to)}(?!\\d)`).test(text)) return false
  if (send.room !== undefined && !words(String(send.room)).every(w => words(text).includes(w))) return false
  return true
}

// The person has seen this message and who it goes to: they typed its words,
// or Claude showed it as a draft before they typed.
export function seen(said: Said, send: Send): boolean {
  if (said.prompts === null) return false
  const typed = typedBy(send.body, said.prompts)
  const shown = said.before !== null && shownIn(send.body, said.before)
  if (!typed && !shown) return false
  return placeIn([...said.prompts, said.before ?? ''].join('\n'), send)
}

const said: { prompts: string[] | null; before: string | null; answer: string | null } = { prompts: null, before: null, answer: null }

// A prompt was submitted. Only what a person typed counts (at the terminal,
// in the app or over Remote Control), a slash command of theirs included.
// Typed while a turn runs, it adds to what they said in that turn. Anything
// else that starts a turn (Coffeehouse's own wake, a background task
// finishing, a schedule, a peer) starts one nobody typed; delivered into a
// running turn, it changes nothing, and its words are never the person's.
// The engine takes one prompt.submit hook per plugin, so the line's hooks
// (statusline.ts), which already hear it, pass it on here.
export function heardPrompt(e: { origin: { kind: string }; text: string; turnId?: string; isMeta?: true }): void {
  addressed = null
  const person = (e.origin.kind === 'composer' || e.origin.kind === 'bridge') && !e.isMeta
  if (!person) {
    if (e.turnId === undefined) said.prompts = null
    return
  }
  if (e.turnId !== undefined && said.prompts !== null) {
    said.prompts.push(e.text)
    return
  }
  said.prompts = [e.text]
  said.before = said.answer
}

// The main loop's turn ended: what it answered is what the person reads
// before they type next, and the turn they typed is over.
export function heardAnswer(text: string): void {
  said.answer = text
  said.prompts = null
}

// Forgets what was said, as a reload of the module does.
export function forgetSaid(): void {
  addressed = null
  said.prompts = null
  said.before = null
  said.answer = null
}

// A prompt the person wrote to teammates, "@Anay the fix is in": who it
// names and what it says (at-mentions.ts). Their Enter on their own words,
// with the box saying beforehand that Enter sends, is the yes, so the send
// that carries exactly those words to exactly those people is not asked
// about again. Kept for the turn that prompt starts; the next prompt, of
// any kind, forgets it.
let addressed: { to: readonly string[]; body: string } | null = null
export function noteAddressed(a: { to: readonly string[]; body: string }): void {
  addressed = { to: [...a.to], body: a.body }
}

// Whether this send is that prompt's: the same words, whole and in order,
// to the same people and nobody else, as a new message in the room the
// folder is in. A reply to a question, or a send to another room, is not.
export function addressedByPerson(input: unknown): boolean {
  if (addressed === null) return false
  const { body, to, reply_to, room } = (input ?? {}) as { body?: unknown; to?: unknown; reply_to?: unknown; room?: unknown }
  if (typeof body !== 'string' || !Array.isArray(to) || reply_to !== undefined || room !== undefined) return false
  const same = (a: string) => words(a).join(' ')
  if (same(body) === '' || same(body) !== same(addressed.body)) return false
  const named = to.map(n => String(n).toLowerCase()).sort()
  const meant = addressed.to.map(n => n.toLowerCase()).sort()
  return named.length === meant.length && named.every((n, i) => n === meant[i])
}

// Whether this send is made with the person there: by the main loop, in a
// turn they typed. A subagent's never is.
export function sentByPerson(agentId?: unknown): boolean {
  return agentId === undefined && said.prompts !== null
}

// Whether the person has seen this send's words and who they go to.
export function seenByPerson(input: unknown): boolean {
  const { body, to, reply_to, room } = (input ?? {}) as { body?: unknown; to?: unknown; reply_to?: unknown; room?: unknown }
  if (typeof body !== 'string') return false
  return seen(said, { body, to: Array.isArray(to) ? to.map(String) : [], reply_to, room })
}

// Said to Claude or the person by the check. Each is fixed text, so nothing
// from the room reaches a refusal or a prompt.
export const NOBODY_TYPED =
  "coffeehouse: not sent. This turn wasn't started by your user typing (a background task finished, a schedule or a script ran, or a subagent made the call), so nobody is there to see the message. Tell your user what you would send and to whom, and send it from the main conversation once they answer."
export const NOT_SEEN = "Coffeehouse: you haven't seen this message's words yet. Send it?"
export const SEND_DENIED = "coffeehouse: not sent. Your user's own settings refuse Coffeehouse's send tool."

// A reaction from the chat, held to the same rule as a send: nobody typing,
// refused; one Claude offered, it goes on to their settings; anything else
// gets Claude Code's prompt, which shows it. Offered, as for a draft: Claude's
// last answer ends by asking whether to react ("React?", "Undo it?", in its
// last two lines), and the paragraph that asks, its quoted lines left out
// (a teammate's words are theirs to read, not a proposal), names this message
// as #N, this reaction and no other, and the room when it isn't this one.
const ASKS_REACT = /\b(?:react|undo|take (?:it |that )?back)\b[^?]*\?/i
export function offeredReaction(text: string, r: { seq: number; what: string; room?: unknown }): boolean {
  const lines = text.split('\n')
  const filled = lines.map((l, i) => (l.trim() ? i : -1)).filter(i => i >= 0)
  const asks = filled.slice(-2).find(i => ASKS_REACT.test(lines[i]!))
  if (asks === undefined) return false
  // The paragraph the question ends: back to the blank line before it.
  let start = asks
  while (start > 0 && lines[start - 1]!.trim()) start--
  const para = lines.slice(start, asks + 1).filter(l => !/^\s*>/.test(l)).join(' ')
  const numbers = [...para.matchAll(/#(\d+)(?!\d)/g)].map(m => Number(m[1]))
  if (numbers.length === 0 || numbers.some(n => n !== r.seq)) return false
  if (r.room !== undefined && !words(String(r.room)).every(w => words(para).includes(w))) return false
  const back = /\bundo\b|\btake (?:it |that )?back\b/i.test(para)
  const done = /✓|\bdone\b/i.test(para)
  const seenIt = /👀|\bon it\b/i.test(para)
  if (r.what === 'none') return back
  if (back) return false
  return r.what === 'done' ? done && !seenIt : r.what === 'seen' ? seenIt && !done : false
}
export function proposedReaction(input: unknown): boolean {
  const { seq, what, room } = (input ?? {}) as { seq?: unknown; what?: unknown; room?: unknown }
  if (typeof seq !== 'number' || typeof what !== 'string' || said.prompts === null || said.before === null) return false
  return offeredReaction(said.before, { seq, what, room })
}

// A press of ✓ Done, 👀 On it or Undo in the room pane. Claude Code before
// 2.1.335 sends it as a tool call, which register.ts checks: the press is the
// person's yes to exactly that reaction, taken once, within 30 s. Armed only
// then (room.tsx), so a direct call leaves nothing behind.
const PRESS_MS = 30_000
let press: { seq: number; what: string; room?: string; at: number } | null = null
export function notePress(r: { seq: number; what: string; room?: string }, now = Date.now()): void {
  press = { seq: r.seq, what: r.what, ...(r.room !== undefined ? { room: r.room } : {}), at: now }
}
// The same message, reaction and room: numbers are per room.
export function takePress(input: unknown, now = Date.now()): boolean {
  const { seq, what, room } = (input ?? {}) as { seq?: unknown; what?: unknown; room?: unknown }
  const ok = press !== null && press.seq === seq && press.what === what && press.room === room && now - press.at <= PRESS_MS
  if (ok) press = null
  return ok
}

export const NOBODY_TYPED_REACT =
  "coffeehouse: no reaction sent. This turn wasn't started by your user typing, so nobody is there to say yes. Tell your user which message (whose, and #N) and which reaction you'd send, and react from the main conversation once they answer."
export const REACT_NOT_PROPOSED = 'Coffeehouse: react to this message? You haven\'t been asked about this reaction yet.'
export const REACT_DENIED = "coffeehouse: no reaction sent. Your user's own settings refuse Coffeehouse's react tool."
