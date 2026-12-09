import { coffeehouseTool } from './tool-names'

// The person's yes in the chat. Coffeehouse sends nothing without the
// person's yes (design principle 3), and in Claude Code that yes is given in
// the chat: Claude shows the exact message set apart (a paragraph or a
// quote) and asks whether to send it, the person types a bare yes ("yes",
// "send it"), and what goes out is that draft, whole, to whoever it names.
// Words the person dictated ("say hi to Vidushi") are shown and asked about
// the same way, so they see exactly what goes out every time.
// A send without that yes is refused (register.ts): a word they didn't see,
// someone the draft didn't name, a yes to some other question, a turn nobody
// typed (a wake), a subagent's call, a slash command. With the yes, the
// person's own settings decide the rest: Claude Code's prompt by default, or
// nothing more once they chose "always allow".
// The room pane's Send needs none of this: the press is the yes, and the
// pane sends on its own (room.tsx).

// The send tool on Coffeehouse's own server, whatever plugin it came in, and
// not on a server whose name merely contains coffeehouse (tool-names.ts).
export const SEND_TOOL = coffeehouseTool('send')
export const REACT_TOOL = coffeehouseTool('react')

// Words as they are compared: lower case, without the punctuation and
// markdown around them. An emoji stays a word, so one the person wasn't shown
// is not the draft.
export function words(text: string): string[] {
  return text
    .replace(/[‘’]/g, "'")
    .toLowerCase()
    .split(/\s+/)
    .map(w => w.replace(/^[^\p{L}\p{N}\p{Extended_Pictographic}]+|[^\p{L}\p{N}\p{Extended_Pictographic}]+$/gu, ''))
    .filter(Boolean)
}

const YES = new Set(['yes', 'y', 'yep', 'yeah', 'yup', 'ok', 'okay', 'sure', 'send', 'go', 'do', 'lgtm', '👍'])
const WITH_YES = new Set(['it', 'ahead', 'please', 'that', 'this'])

// A prompt that is only a yes: "yes", "send it", "ok go ahead".
export function isBareYes(prompt: string): boolean {
  const said = words(prompt)
  return said.length > 0 && said.length <= 4 && said.some(w => YES.has(w)) && said.every(w => YES.has(w) || WITH_YES.has(w))
}

// What Claude set apart as a draft, as words: each paragraph, and each run of
// quoted (`>`) lines.
function drafts(text: string): string[] {
  const out: string[] = []
  for (const para of text.split(/\n\s*\n/)) {
    out.push(words(para).join(' '))
    let quote: string[] = []
    for (const line of [...para.split('\n'), '']) {
      if (/^\s*>/.test(line)) quote.push(line)
      else if (quote.length) {
        out.push(words(quote.join(' ')).join(' '))
        quote = []
      }
    }
  }
  return out.filter(Boolean)
}

// The person typed a bare yes to Claude asking, in its last lines, whether to
// send, and the message is a draft it showed set apart, whole: not a piece of
// something else it said, such as a teammate's words it quoted.
export function yesToShown(body: string, prompt: string, shown: string): boolean {
  if (!isBareYes(prompt)) return false
  const lines = shown.split('\n').map(l => l.trim()).filter(Boolean)
  if (!lines.slice(-2).some(l => /\bsend\b[^?]*\?/i.test(l))) return false
  const sent = words(body).join(' ')
  return sent !== '' && drafts(shown).includes(sent)
}

// What the person last typed, and what Claude had said just before it.
export type Said = { prompt: string | null; before: string | null; answer: string | null }

// Everyone the message names in `to` is named in `text` too ("Rushil" or
// "Rushil's"), so a yes to one person's message can't send it to another.
// A message to the room, or an answer going back to whoever asked, names none.
export function namesIn(text: string, to: string[]): boolean {
  const said = new Set(words(text).map(w => w.replace(/'s$/, '')))
  return to.every(name => words(name.replace(/'s (?:Claude|Codex|Cursor|agent)$/i, '')).every(w => said.has(w)))
}

// Who a message goes to was said in `text`, what Claude showed with the
// draft: everyone it names; for an answer that names no one (it goes back to
// whoever asked), the question's number written as #N, so a yes to a reply
// can't send it in answer to another question; for the whole room, "room" or
// "everyone" ("all" and "team" turn up in too many messages that ask for
// nothing).
export function recipientIn(text: string, send: Send): boolean {
  if (send.to.length) return namesIn(text, send.to)
  if (send.kind === 'answer' && typeof send.reply_to === 'number') return new RegExp(`#${send.reply_to}(?!\\d)`).test(text)
  return words(text).some(w => w === 'room' || w === 'everyone')
}

// The parts of a send call these rules read.
export type Send = { body: string; to: string[]; kind?: unknown; reply_to?: unknown }

// Why the person already said yes to this send in the chat, or null when they haven't.
export function alreadyYes(said: Said, send: Send): string | null {
  if (said.prompt === null || said.before === null) return null
  if (yesToShown(send.body, said.prompt, said.before) && recipientIn(said.before, send)) return 'coffeehouse: the person said yes to this message as shown'
  return null
}

// What this session's person said. The engine takes one prompt.submit and one
// turn.complete hook per plugin, so the line's hooks (statusline.ts), which
// already hear both, pass them on here.
const said: Said = { prompt: null, before: null, answer: null }

// A prompt was submitted. Only what a person typed counts (at the terminal,
// in the app or over Remote Control): a turn Coffeehouse starts for a
// message, a slash command or anything else clears it.
export function heardPrompt(e: { origin: { kind: string }; text: string; command?: unknown; isMeta?: true }): void {
  const person = (e.origin.kind === 'composer' || e.origin.kind === 'bridge') && !e.command && !e.isMeta
  said.before = person ? said.answer : null
  said.prompt = person ? e.text : null
}

// The main loop answered, for the yes that may follow.
export function heardAnswer(text: string): void {
  said.answer = text
}

// Forgets what the person said, as a reload of the module does.
export function forgetSaid(): void {
  said.prompt = null
  said.before = null
  said.answer = null
}

// Whether the person said yes to this send in the chat: a bare yes to it
// shown as a draft. A subagent's send never has one.
export function saidYesInChat(input: unknown, agentId?: unknown): boolean {
  if (agentId !== undefined) return false
  const { body, to, kind, reply_to } = (input ?? {}) as { body?: unknown; to?: unknown; kind?: unknown; reply_to?: unknown }
  if (typeof body !== 'string') return false
  return alreadyYes(said, { body, to: Array.isArray(to) ? to.map(String) : [], kind, reply_to }) !== null
}

// Whether the person said yes in the chat to this reaction: Claude named the
// message by its number (#N) and this reaction (✓ done or 👀 on it, not the
// other) in what it said last, ending in a question about reacting, and the
// person answered with a bare yes. A subagent's reaction never has one.
export function saidYesToReact(input: unknown, agentId?: unknown): boolean {
  if (agentId !== undefined) return false
  const { seq, what } = (input ?? {}) as { seq?: unknown; what?: unknown }
  if (typeof seq !== 'number' || !said.prompt || !said.before || !isBareYes(said.prompt)) return false
  const lines = said.before.split('\n').map(l => l.trim()).filter(Boolean)
  // The question asked is about reacting, not about some other thing to do
  // with the message (a draft, a summary).
  if (!lines.slice(-2).some(l => l.endsWith('?') && /\breact\b|✓|👀|\bdone\b|\bon it\b/i.test(l))) return false
  // And it named this reaction and not the other.
  const done = /✓|\bdone\b/i.test(said.before)
  const seen = /👀|\bon it\b|\bseen\b/i.test(said.before)
  if (what === 'done' ? !done || seen : what === 'seen' ? !seen || done : true) return false
  return new RegExp(`#${seq}(?![0-9])`).test(said.before)
}

// A press of ✓ Done or 👀 On it in the room pane. Claude Code before
// 2.1.335 sends it as a tool call, which register.ts checks: the press
// is the person's yes to exactly that reaction, taken once, within 30 s.
const PRESS_MS = 30_000
let press: { seq: number; what: string; at: number } | null = null
export function notePress(r: { seq: number; what: string }, now = Date.now()): void {
  press = { seq: r.seq, what: r.what, at: now }
}
export function takePress(input: unknown, now = Date.now()): boolean {
  const { seq, what } = (input ?? {}) as { seq?: unknown; what?: unknown }
  const ok = press !== null && press.seq === seq && press.what === what && now - press.at <= PRESS_MS
  if (ok) press = null
  return ok
}

export const NO_REACT_YES =
  "coffeehouse: your user hasn't said yes to this reaction in the chat. Say which message it's on (whose, and its number as #N) and which reaction (✓ done or 👀 on it), ask 'React?', and react once they say yes."

// What Claude is told when a send is refused for want of a chat yes.
export const NO_CHAT_YES =
  "coffeehouse: your user hasn't said yes to this message in the chat. Show it to them word for word, set apart as a quote, say who it goes to (the room, each person by name, or for an answer the question's number as #N), ask 'Send it?', and send it once they say yes."
