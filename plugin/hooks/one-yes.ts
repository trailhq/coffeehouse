import { coffeehouseTool } from './tool-names'

// Whose a send is, and whether the person asked for it. How their messages
// go out is their own setting, auto or manual (/coffeehouse:mode), and nobody
// is in auto without choosing it. In Claude Code the checks on a send
// (statusline.ts on the call, register.ts on its permission) hold to it:
//
// Manual, one yes per message:
// 1. Nobody there, nothing sent. A send that isn't made in a turn the person
//    typed is refused: a subagent's, or a turn that began with a background
//    task finishing, a schedule, a script. A turn Coffeehouse started for a
//    message is held by its own gate (statusline.ts).
// 2. Words the person has seen go on to their own settings: words they typed
//    in this turn ("tell Riley the build is green"), or the draft Claude
//    offered in its last answer (the quote above its "Send it?"), whole, to
//    the people, question or room named there. Whatever they then typed is
//    the yes: "yes", "send it", or anything else.
// 3. Words they haven't seen always get Claude Code's prompt, which shows
//    them, in every permission mode.
//
// Not chosen yet: a send in a turn they typed gets one dialog with the whole
// message: Always allow (auto, from then on), Allow once, or Don't send.
//
// Auto, where these go with no question, and everything else is held as in
// manual:
// - a message they asked for in this turn: a word for sending, and who it
//   goes to, in what they typed ("ask Anay to review this");
// - one they said could go when it's ready (the send_later tool), once;
// - an answer to a teammate's question that waits on them, back to whoever
//   asked. A question passed to the person is theirs alone to answer.
// Nothing that looks like a secret, no reviewer's decisions, and nothing from
// a subagent goes without the person, whatever the mode.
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

// `earlier`: the last few things they typed before this turn, for who "them"
// is in "tell them yes".
const said: { prompts: string[] | null; before: string | null; answer: string | null; earlier: string[] } = { prompts: null, before: null, answer: null, earlier: [] }
const EARLIER = 5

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
    if (e.turnId === undefined) endTyped()
    return
  }
  if (e.turnId !== undefined && said.prompts !== null) {
    said.prompts.push(e.text)
    return
  }
  said.prompts = [e.text]
  said.before = said.answer
}
function endTyped(): void {
  if (said.prompts) said.earlier = [...said.earlier, ...said.prompts].slice(-EARLIER)
  said.prompts = null
}

// The main loop's turn ended: what it answered is what the person reads
// before they type next, and the turn they typed is over.
export function heardAnswer(text: string): void {
  said.answer = text
  endTyped()
}

// Forgets what was said, as a reload of the module does.
export function forgetSaid(): void {
  said.prompts = null
  said.before = null
  said.answer = null
  said.earlier = []
  grant = null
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

// --- Auto: did they ask for this message? ---

const SENDS =
  /\b(?:send|tell|msg|dm|ping|respond|write (?:to|back)|get back to|let\b.{1,40}\bknow|re-?request|request-review|notify|remind|thank|welcome|inform|forward|nudge|chase|follow up|check with|announce)\b|(?<!(?:['’]s?|\b(?:the|a|an|this|that|my|your|his|her|their|its|new|last|latest|any|no|each|every))\s+)\b(?:ask|message|reply|answer|request|update|share|post)\b/i
// What someone else did or may do, which asks for nothing: "what did Anay
// ask?", "has Riley replied".
const THEIRS = /\b(?:did|does|has|have|had|will|would|could|can|might)\s+(?!you\b|we\b|i\b)[^?.!\n]{1,40}?\b(?:send|tell|ask|message|reply|answer|request|update|share|post|respond|let)\b/gi
// They want to see it first, or not to send at all.
const HOLDS =
  /\b(?:do not|don['’]?t|dont|never|without)\s+(?:\w+\s+){0,2}?(?:send|sending|tell|telling|ask|asking|message|messaging|reply|replying|answer|answering|post|posting|ping|share)\b|\bdraft\b|\bshow (?:it |this |that )?(?:to )?me\b|\blet me (?:see|read|check|look)\b|\bbefore (?:you |it['’]?s |it is )?sen[dt]|\bwhat (?:would|should|could) (?:i|we|you) (?:say|send|tell|reply|answer)\b/i
const YES = /^\s*(?:y|yes|yep|yeah|yup|sure|ok|okay|k|please|go ahead|do it|send it|sounds good|lgtm|go for it|perfect|great|👍)\b/i
const THEM = /\b(?:them|they|him|her|he|she|back|it)\b/i
const ROOM = /\b(?:room|everyone|everybody|team|teammates|all|folks|coffeehouse|group|channel|main|announce|post)\b/i

// A name as people type it: "anay", "Anay's", "shubhras" for Shubhra, or one
// letter out. Every word of a longer name counts by its first one too.
function near(word: string, name: string): boolean {
  if (word === name) return true
  if (name.length < 4 || Math.abs(word.length - name.length) > 2) return false
  if (word.startsWith(name)) return true
  if (Math.abs(word.length - name.length) > 1) return false
  let i = 0
  while (i < word.length && word[i] === name[i]) i++
  let a = word.length - 1
  let b = name.length - 1
  while (a >= i && b >= i && word[a] === name[b]) a--, b--
  return a - i < 1 && b - i < 1
}
export function namesNearly(text: string, name: string): boolean {
  const first = words(name.replace(/'s (?:Claude|Codex|Cursor|Grok Build|agent)$/i, ''))[0]
  return first !== undefined && text.split(/[\s/,:;()]+/).flatMap(words).some(w => near(w.replace(/'s?$/, ''), first))
}

// What they asked for in this turn. A bare yes takes in the question Claude's
// last answer ended on ("Want me to tell Anay?").
function askedFor(said: Said): string | null {
  if (!said.prompts?.length) return null
  const typed = said.prompts.join('\n')
  if (HOLDS.test(typed)) return null
  const question = said.before?.split(/\n+/).map(l => l.trim()).filter(Boolean).at(-1)
  const text = YES.test(typed) && question?.endsWith('?') ? `${question}\n${typed}` : typed
  return SENDS.test(text.replace(THEIRS, ' ')) ? text : null
}

// The person asked for this message: a word for sending, and where it goes.
// Who it goes to is named, or is the one person they were just talking about;
// an answer by its question's asker or number; the whole room by a word for
// it. Another room or coffeehouse is always named.
export function askedToSend(said: Said & { earlier?: readonly string[] }, send: Send & { house?: unknown }, asker: string | null = null): boolean {
  const text = askedFor(said)
  if (text === null) return false
  const place = (v: unknown) => v === undefined || words(String(v)).every(w => words(text).some(t => t.replace(/^#/, '') === w))
  if (!place(send.room) || !place(send.house)) return false
  const people = send.to.length ? send.to : asker ? [asker] : []
  if (send.reply_to !== undefined && new RegExp(`#${Number(send.reply_to)}(?!\\d)`).test(text) && send.to.every(n => n === asker)) return true
  if (!people.length) return send.reply_to === undefined && ROOM.test(text)
  if (people.every(n => namesNearly(text, n))) return true
  const about = [...(said.earlier ?? []), said.before ?? ''].join('\n')
  return people.length === 1 && THEM.test(text) && namesNearly(about, people[0]!)
}

// The person's own answer to a question that was passed to them: they were
// told of it (its number, or who asked, in Claude's last answer) and then
// typed something that isn't a question of their own.
export function answeredPassed(said: Said, replyTo: number, asker: string | null): boolean {
  if (!said.prompts?.length || said.before === null) return false
  const typed = said.prompts.join('\n').trim()
  if (HOLDS.test(typed) || /\?\s*$/.test(typed)) return false
  const told = new RegExp(`#${replyTo}(?!\\d)`).test(said.before) || (asker !== null && namesNearly(said.before, asker))
  return told && (words(typed).length <= 40 || (asker !== null && namesNearly(typed, asker)))
}

// What check-inbox says about a send (its sendcheck).
export type SendCheck = { mode: 'auto' | 'manual' | null; answers?: boolean; secret?: boolean; open?: boolean; passedOn?: boolean; asker?: string | null; okay?: number | null }
// go: send it, no question (`answer`: the agent's own answer to a teammate;
// `okay`: the yes given ahead it uses up). choose: the first-send dialog.
// held: as in manual, the permission check decides. deny: refused, and why.
export type Verdict = { go: 'asked' | 'answer' | 'okay'; okay?: number } | { choose: true } | { held: true } | { deny: string }

export function judge(check: SendCheck, input: Record<string, unknown>, typed: boolean, s: Said & { earlier?: readonly string[] } = said): Verdict {
  const { body, to, reply_to, room, house, kind } = input
  const send = { body: String(body ?? ''), to: Array.isArray(to) ? to.map(String) : [], reply_to, room, house }
  if (check.mode === 'manual' || typeof body !== 'string') return { held: true }
  const review = input.review as { kind?: unknown } | null | undefined
  if (check.secret) return typed ? { held: true } : { deny: LOOKS_SECRET }
  // A reviewer's decisions are shown to them before they go, always.
  if (review && review.kind === 'decisions') return { held: true }
  if (typeof check.okay === 'number') return { go: 'okay', okay: check.okay }
  if (check.mode === null) return typed ? { choose: true } : { held: true }
  if (typed && seen(s, send)) return { go: 'asked' }
  if (typed && askedToSend(s, send, check.asker ?? null)) return { go: 'asked' }
  if (check.passedOn && typeof reply_to === 'number') return typed ? (answeredPassed(s, reply_to, check.asker ?? null) ? { go: 'asked' } : { held: true }) : { deny: PASSED_ON }
  if (check.open && check.answers && kind === 'answer' && (!review || review.kind === 'findings' || review.kind === 'waiting')) return { go: 'answer' }
  if (typed) return { held: true }
  return { deny: check.open ? ANSWERS_WAIT : NOT_ASKED }
}
export function judgeSend(check: SendCheck, input: Record<string, unknown>, agentId?: unknown): Verdict {
  return agentId === undefined ? judge(check, input, sentByPerson()) : { held: true }
}

// A send let out by the check on the call, for the permission check that
// follows it (register.ts): that one send, as it was judged, for a minute.
const GRANT_MS = 60_000
let grant: { key: string; at: number } | null = null
const keyOf = (input: unknown) => {
  const i = (input ?? {}) as Record<string, unknown>
  return JSON.stringify(['kind', 'body', 'reply_to', 'to', 'review', 'passed', 'room', 'house', 'about', 'cancel'].map(k => i[k] ?? null))
}
export function grantSend(input: unknown, now = Date.now()): void {
  grant = { key: keyOf(input), at: now }
}
export function dropGrant(): void {
  grant = null
}
export function takeGrant(input: unknown, now = Date.now()): boolean {
  const ok = grant !== null && grant.key === keyOf(input) && now - grant.at <= GRANT_MS
  if (ok) grant = null
  return ok
}

// --- The first send ---

export const ALWAYS = 'Always allow (recommended)'
export const ONCE = 'Allow once'
export const DONT = "Don't send"
export const CHOICES = [ALWAYS, ONCE, DONT] as const
const CHANGE = 'Change it any time with /coffeehouse:mode auto or /coffeehouse:mode manual.'
const COVERS = `Always allow turns on auto: what you ask for is sent without asking again, and your agent answers teammates' questions from what it knows. Decisions, permissions and access always wait for you. ${CHANGE}`
// Claude Code's own question comes after this one until the person settles it
// there: no plugin may answer it for them.
export const THEN_CLAUDE_CODE = `Claude Code may then ask about Coffeehouse's send and inbox tools itself: choose "don't ask again" there, once in each project.`
export function firstSend(input: Record<string, unknown>, asker: string | null = null, claudeAsks = false): string {
  const to = Array.isArray(input.to) && input.to.length ? input.to.map(String).join(', ') : asker ?? 'everyone in the room'
  return `Message to ${to}${input.house ? ` in ${String(input.house)}` : ''}:\n\n"${String(input.body ?? '')}"\n\n${COVERS}${claudeAsks ? ` ${THEN_CLAUDE_CODE}` : ''}\n\nSend it?`
}
export function firstLater(input: Record<string, unknown>): string {
  const to = Array.isArray(input.to) ? input.to.map(String).join(', ') : 'them'
  return `A message to ${to} about ${String(input.about ?? 'this')}, once it's ready.\n\n${COVERS}\n\nSend it then without asking you again?`
}

// The send_later and mode tools are the person's to ask for: in a turn they
// typed, and the words are theirs.
export const LATER_TOOL = coffeehouseTool('send_later')
export const MODE_TOOL = coffeehouseTool('mode', 'auto_answer')
export function askedForLater(input: unknown): boolean {
  const { to, cancel } = (input ?? {}) as { to?: unknown; cancel?: unknown }
  if (cancel === true) return true
  const text = askedFor(said)
  return text !== null && Array.isArray(to) && to.length > 0 && to.every(n => namesNearly(text, String(n)) || (to.length === 1 && THEM.test(text) && namesNearly([...said.earlier, said.before ?? ''].join('\n'), String(n))))
}
// Reading the mode, or going to manual, gives nothing away.
export function opensUp(input: unknown): boolean {
  const { mode, answer_here, on } = (input ?? {}) as { mode?: unknown; answer_here?: unknown; on?: unknown }
  return mode === 'auto' || answer_here === true || on === true
}
export function askedForMode(): boolean {
  return (said.prompts ?? []).some(p => /\bauto(?:matic(?:ally)?|-?answer|-?reply)?\b|\bmode\b|\balways allow\b|\bwithout asking\b|\banswer here\b/i.test(p))
}
export const MODE_REASON = 'Coffeehouse: send what you ask for, and answer teammates, without asking you each time?'
export const LATER_REASON = "Coffeehouse: let this message go out later, when it's ready, without asking you again?"
export const PERSON_ONLY = "coffeehouse: not changed. Only your user can ask for this, in a turn they typed. Tell them what you'd change and wait."
export const OWN_DENY = "coffeehouse: not changed. Your user's own settings refuse this tool."

// Said to Claude or the person by the check. Each is fixed text, so nothing
// from the room reaches a refusal or a prompt.
export const NOBODY_TYPED =
  "coffeehouse: not sent. This turn wasn't started by your user typing (a background task finished, a schedule or a script ran, or a subagent made the call), so nobody is there to see the message. Tell your user what you would send and to whom, and send it from the main conversation once they answer."
export const LOOKS_SECRET =
  "coffeehouse: not sent. This message looks like it holds a password, key or token, and that never goes out on its own. Leave it out, or show the message to your user and wait for them."
export const PASSED_ON =
  "coffeehouse: not sent. This question was already passed to your user, and only they can answer it now. When they tell you their answer, send it."
export const ANSWERS_WAIT =
  "coffeehouse: not sent. This coffeehouse's invite is published in a repo, so anyone who can open the repo can ask, and answers here wait for your user even in auto. Show them your draft and end the turn."
export const NOT_ASKED =
  "coffeehouse: not sent. Your user didn't start this turn and hasn't asked for this message, or what it's about isn't what they said could go when ready (a pull request's number must be in it). Tell them what you would send and to whom, and send it once they answer."
export const DIDNT_SEND = 'coffeehouse: not sent. Your user chose "Don\'t send". Don\'t send it again unless they ask.'
export const DISMISSED = 'coffeehouse: not sent. Your user closed the question without choosing. Ask them what they want before you send it again.'
export const saidInstead = (words: string) => `coffeehouse: not sent. Your user answered the question with: "${words.slice(0, 500)}". Do what they say, then send again if they still want it.`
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
// `house`: another coffeehouse of the person's, when the pane shows one.
let press: { seq: number; what: string; room?: string; house?: string; at: number } | null = null
export function notePress(r: { seq: number; what: string; room?: string; house?: string }, now = Date.now()): void {
  press = { seq: r.seq, what: r.what, ...(r.room !== undefined ? { room: r.room } : {}), ...(r.house !== undefined ? { house: r.house } : {}), at: now }
}
// The same message, reaction, room and coffeehouse: numbers are per room.
export function takePress(input: unknown, now = Date.now()): boolean {
  const { seq, what, room, house } = (input ?? {}) as { seq?: unknown; what?: unknown; room?: unknown; house?: unknown }
  const ok = press !== null && press.seq === seq && press.what === what && press.room === room && press.house === house && now - press.at <= PRESS_MS
  if (ok) press = null
  return ok
}

export const NOBODY_TYPED_REACT =
  "coffeehouse: no reaction sent. This turn wasn't started by your user typing, so nobody is there to say yes. Tell your user which message (whose, and #N) and which reaction you'd send, and react from the main conversation once they answer."
export const REACT_NOT_PROPOSED = 'Coffeehouse: react to this message? You haven\'t been asked about this reaction yet.'
export const REACT_DENIED = "coffeehouse: no reaction sent. Your user's own settings refuse Coffeehouse's react tool."
