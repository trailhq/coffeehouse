import type { Hooks } from './register'
import { coffeehouseTool } from './tool-names'

// One yes before sending. Coffeehouse sends nothing without the person's yes
// (design principle 3), and in Claude Code that yes used to be asked twice:
// once by Claude in the chat, then again by the send tool's permission prompt.
// Here the prompt is skipped when what the person typed already is the yes:
// - the words are theirs: they asked for a send ("say hi to Vidushi") and
//   what goes out is a run of words from that prompt ("Hi Vidushi"), to
//   whoever they named there, or
// - Claude showed a draft set apart (a paragraph or a quote) and asked
//   whether to send it, they typed a bare yes ("yes", "send it"), and what
//   goes out is that draft, whole.
// Anything else gets the permission prompt as before: a word they didn't
// type, someone they didn't name, a yes to some other question, a turn
// nobody typed (a wake), a subagent's call, a slash command.
// It only ever turns the engine's `ask` into `allow`, never a `deny`.
// The room pane's Send needs none of this: the press is the yes, and the
// pane sends on its own (room.tsx).

// The send tool on Coffeehouse's own server, whatever plugin it came in, and
// not on a server whose name merely contains coffeehouse (tool-names.ts).
export const SEND_TOOL = coffeehouseTool('send')

// Words as they are compared: lower case, without the punctuation and
// markdown around them. An emoji stays a word, so one the person didn't type
// still asks.
export function words(text: string): string[] {
  return text
    .replace(/[‘’]/g, "'")
    .toLowerCase()
    .split(/\s+/)
    .map(w => w.replace(/^[^\p{L}\p{N}\p{Extended_Pictographic}]+|[^\p{L}\p{N}\p{Extended_Pictographic}]+$/gu, ''))
    .filter(Boolean)
}

// Whether `part` appears in `whole` as one unbroken run, so nothing the person
// typed in between (a "not") is left out.
function runIn(whole: string[], part: string[]): boolean {
  if (!part.length || part.length > whole.length) return false
  for (let i = 0; i + part.length <= whole.length; i++) {
    if (part.every((w, j) => whole[i + j] === w)) return true
  }
  return false
}

const YES = new Set(['yes', 'y', 'yep', 'yeah', 'yup', 'ok', 'okay', 'sure', 'send', 'go', 'do', 'lgtm', '👍'])
const WITH_YES = new Set(['it', 'ahead', 'please', 'that', 'this'])

// A prompt that is only a yes: "yes", "send it", "ok go ahead".
export function isBareYes(prompt: string): boolean {
  const said = words(prompt)
  return said.length > 0 && said.length <= 4 && said.some(w => YES.has(w)) && said.every(w => YES.has(w) || WITH_YES.has(w))
}

// Words that ask for a send: "say hi to Vidushi", "tell the room …",
// "reply to Rushil's question #2: …" (the room pane's Edit).
const SEND_WORDS = new Set(['say', 'tell', 'send', 'reply', 'answer', 'ask', 'post', 'message', 'ping', 'let', 'write', 'respond'])

// A prompt longer than this (a paste, a log) is never the person's message,
// whatever it says: the person is asked. The room pane's Reply, with an
// answer of a few sentences, stays well under it.
const MAX_PROMPT_WORDS = 60

// The message is the person's own words: they asked for a send, and it is a
// run of what they typed after the send verb, give or take the names of who
// it's for at its start or end ("Hi Vidushi" from "say hi to Vidushi"). Only
// what follows the verb counts, so text pasted before a question ("…let me
// know if these look right") is never the message. A bare yes gives no words
// of its own.
export function theirWords(body: string, prompt: string, to: string[]): boolean {
  if (isBareYes(prompt)) return false
  const typed = words(prompt)
  if (typed.length > MAX_PROMPT_WORDS) return false
  const verb = typed.findIndex(w => SEND_WORDS.has(w))
  if (verb < 0) return false
  const names = new Set(to.flatMap(words))
  let sent = words(body)
  while (sent.length && names.has(sent[0]!)) sent = sent.slice(1)
  while (sent.length && names.has(sent.at(-1)!)) sent = sent.slice(0, -1)
  return runIn(typed.slice(verb + 1), sent)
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

// Who a message goes to was said in `text`: everyone it names; for an answer
// that names no one (it goes back to whoever asked), the question's number
// written as #N, as the room pane's Reply writes it, not a bare number that
// any pasted text may hold; for the whole room, "room" or "everyone" ("all"
// and "team" turn up in too many prompts that ask for nothing).
export function recipientIn(text: string, send: Send): boolean {
  if (send.to.length) return namesIn(text, send.to)
  if (send.kind === 'answer' && typeof send.reply_to === 'number') return new RegExp(`#${send.reply_to}(?!\\d)`).test(text)
  return words(text).some(w => w === 'room' || w === 'everyone')
}

// The parts of a send call these rules read.
export type Send = { body: string; to: string[]; kind?: unknown; reply_to?: unknown }

// Why this send needs no second yes, or null when it does.
export function alreadyYes(said: Said, send: Send): string | null {
  if (said.prompt === null) return null
  if (theirWords(send.body, said.prompt, send.to) && recipientIn(said.prompt, send)) return 'coffeehouse: the words are the ones the person just typed'
  // An answer goes back to whoever asked; anyone else must be named in the draft's message.
  const toShown = send.to.length || send.kind !== 'answer' ? recipientIn(said.before ?? '', send) : true
  if (said.before !== null && yesToShown(send.body, said.prompt, said.before) && toShown) return 'coffeehouse: the person said yes to this message as shown'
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

export const oneYesHooks: Hooks = on => {
  said.prompt = null
  said.before = null
  said.answer = null

  on('tool.check', async ($, e, next) => {
    const verdict = await next(e)
    if (verdict.decision !== 'ask' || !SEND_TOOL.test(e.tool) || e.agentId !== undefined || !e.tool_use_id) return verdict
    const { body, to, kind, reply_to } = (e.input ?? {}) as { body?: unknown; to?: unknown; kind?: unknown; reply_to?: unknown }
    if (typeof body !== 'string') return verdict
    const why = alreadyYes(said, { body, to: Array.isArray(to) ? to.map(String) : [], kind, reply_to })
    return why ? { decision: 'allow', reason: why } : verdict
  })
}
