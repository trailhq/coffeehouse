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
//    in this turn ("tell Riley the build is green"), or a draft Claude set
//    apart in its last answer (a paragraph or a quote), whole, to people
//    named there. Whatever they then typed is the yes: "yes", "send it", or
//    anything else. Claude Code's prompt asks by default, or not once they
//    chose "always allow".
// 3. Words they haven't seen always get Claude Code's prompt, which shows
//    them: a message Claude wrote for them, a draft changed after they saw
//    it, anything a page, a file or a teammate's message put there. No
//    setting or permission mode skips that prompt.
//
// The room pane's Send needs none of this: the press is the yes, and the
// pane sends on its own (room.tsx).

// The send tool on Coffeehouse's own server, whatever plugin it came in, and
// not on a server whose name merely contains coffeehouse (tool-names.ts).
export const SEND_TOOL = coffeehouseTool('send')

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

// The message is words the person typed, in the order they typed them.
export function typedBy(body: string, prompts: readonly string[]): boolean {
  const sent = words(body).join(' ')
  return sent !== '' && prompts.some(p => ` ${words(p).join(' ')} `.includes(` ${sent} `))
}

// The message is a draft Claude showed set apart, whole: not a piece of one,
// and not a draft with something added.
export function shownIn(body: string, shown: string): boolean {
  const sent = words(body).join(' ')
  return sent !== '' && drafts(shown).includes(sent)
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
export type Send = { body: string; to: readonly string[] }

// The person has seen this message and who it goes to: they typed its words,
// or Claude showed it as a draft before they typed.
export function seen(said: Said, send: Send): boolean {
  if (said.prompts === null) return false
  const typed = typedBy(send.body, said.prompts)
  const shown = said.before !== null && shownIn(send.body, said.before)
  if (!typed && !shown) return false
  return namesIn([...said.prompts, said.before ?? ''].join('\n'), send.to)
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
  said.prompts = null
  said.before = null
  said.answer = null
}

// Whether this send is made with the person there: by the main loop, in a
// turn they typed. A subagent's never is.
export function sentByPerson(agentId?: unknown): boolean {
  return agentId === undefined && said.prompts !== null
}

// Whether the person has seen this send's words and who they go to.
export function seenByPerson(input: unknown): boolean {
  const { body, to } = (input ?? {}) as { body?: unknown; to?: unknown }
  if (typeof body !== 'string') return false
  return seen(said, { body, to: Array.isArray(to) ? to.map(String) : [] })
}

// Said to Claude or the person by the check. Each is fixed text, so nothing
// from the room reaches a refusal or a prompt.
export const NOBODY_TYPED =
  "coffeehouse: not sent. This turn wasn't started by your user typing (a background task finished, a schedule or a script ran, or a subagent made the call), so nobody is there to see the message. Tell your user what you would send and to whom, and send it from the main conversation once they answer."
export const NOT_SEEN = "Coffeehouse: you haven't seen this message's words yet. Send it?"
export const SEND_DENIED = "coffeehouse: not sent. Your user's own settings refuse Coffeehouse's send tool."
