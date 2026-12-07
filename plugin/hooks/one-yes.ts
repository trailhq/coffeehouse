import type { Hooks } from './register'

// One yes before sending. Coffeehouse sends nothing without the person's yes
// (design principle 3), and in Claude Code that yes used to be asked twice:
// once by Claude in the chat, then again by pair_send's permission prompt.
// Here the prompt is skipped when what the person typed already is the yes:
// - the words are theirs: what goes out is a run of words from the prompt
//   they just typed ("say hi to Vidushi" sends "Hi Vidushi"), or
// - they typed a bare yes ("yes", "send it") to the last thing Claude said,
//   and what goes out is in it word for word.
// Anything else gets the permission prompt as before: a word they didn't
// type, a turn nobody typed (a wake), a subagent's call, a slash command.
// It only ever turns the engine's `ask` into `allow`, never a `deny`.
// The room pane's Send needs none of this: the press is the yes, and the
// pane sends on its own (room.tsx).

// pair_send on Coffeehouse's own server, whatever the install named it, and
// not on a server whose name merely ends the same way.
export const SEND_TOOL = /^mcp__.*coffeehouse.*__pair_send$/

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

// The message is the person's own words: a run of what they typed, give or
// take the names of who it's for at its start or end ("Hi Vidushi" from "say
// hi to Vidushi"). A bare yes gives no words of its own.
export function theirWords(body: string, prompt: string, to: string[]): boolean {
  if (isBareYes(prompt)) return false
  const names = new Set(to.flatMap(words))
  let sent = words(body)
  while (sent.length && names.has(sent[0]!)) sent = sent.slice(1)
  while (sent.length && names.has(sent.at(-1)!)) sent = sent.slice(0, -1)
  return runIn(words(prompt), sent)
}

// The person typed a bare yes, and the message is word for word in what
// Claude said just before it.
export function yesToShown(body: string, prompt: string, shown: string): boolean {
  return isBareYes(prompt) && runIn(words(shown), words(body))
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

// Why this send needs no second yes, or null when it does.
export function alreadyYes(said: Said, body: string, to: string[]): string | null {
  if (said.prompt === null) return null
  if (theirWords(body, said.prompt, to) && namesIn(said.prompt, to)) return 'coffeehouse: the words are the ones the person just typed'
  if (said.before !== null && yesToShown(body, said.prompt, said.before) && namesIn(said.before, to)) return 'coffeehouse: the person said yes to this message as shown'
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
    const { body, to } = (e.input ?? {}) as { body?: unknown; to?: unknown }
    if (typeof body !== 'string') return verdict
    const why = alreadyYes(said, body, Array.isArray(to) ? to.map(String) : [])
    return why ? { decision: 'allow', reason: why } : verdict
  })
}
