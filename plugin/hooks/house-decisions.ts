// Decisions, the room pane's first tab: what waits on the person's answer,
// one at a time, apart from how it looks. One inbox, from everywhere:
//
//   Asked of you   a teammate's question, a review they asked for, or what
//                  came back on a pull request of yours (Whose move's For
//                  you, server/src/moves.mjs), until the person answers it,
//                  hands it to their Claude, says they're on it or it's done.
//   Your agents    one of the person's own Claude Code sessions on this
//                  computer waiting on a permission or a question (its
//                  Notification hook, server/src/waiting.mjs). Claude Code
//                  asks in that session alone, so this only says where, and
//                  opens that chat where the app can; nothing is answered
//                  from here.
//   Your feed      what the person's own tools say waits on them outside
//                  Coffeehouse (a todo board, a digest of mail or chat),
//                  from the feed folder (server/src/feed.mjs), and the todos
//                  of their own there that wait on their review. It opens
//                  where it was asked, or starts in the person's prompt;
//                  Done only takes it off here. Nothing is sent from here.
//
// Where each came from is said on its own line, never a section of its own.
// What they share is the person's todos: a decision that belongs to one
// says which, and opens it. Three are in front of the person at a time, the
// one at the top open; the rest are one folded line, by todo, until those
// three are done and the person takes the next three (nextBatch).
//
// Todos, the tab beside Decisions, is the same feed's todos: the person's
// own list, read here, opened, handed to their Claude or hidden here, each
// with what waits on a decision about it.
//
// An answer goes back to whoever asked by the paths the pane already uses
// (send's reply, react), after a few seconds with Undo. Starting work with
// the person's Claude only fills their prompt: nothing goes until they press
// Enter. Nothing here decides for the person, and nothing a teammate wrote
// goes into a prompt: only names, numbers and links.
//
// Rules are the person's standing yes as it already is (mode.mjs, people.mjs):
// auto for everyone, and teammates always allowed. Turning one on or off is a
// press here, as /coffeehouse:mode is in words. Answered today lists what the
// pane sent and what went out without asking.
//
// Whether an action exists is decided here, once, for every surface
// (AGENTS.md, principle 7). The one a terminal leaves out is opening one of
// your sessions' chats, a claude:// link only the desktop app opens; the
// terminal says where that session is instead.

import type { AgentWaiting, FeedDecision, FeedTodo, Move } from '../types'
import type { Action, Actions, Ctx, Faceable, HouseData } from './house-model'
import { action, backAction, keyOf, mainActOf } from './house-model'
import { initialsOf, seatOf } from './house-scene'
import { preview } from './room-scene'

// For you's kinds that wait on an answer or a choice: a question, a review
// asked for, and what came back on a pull request of yours. A note (any
// other message) and an answer to your own question are only to read.
const DECIDED = new Set(['review', 'answer', 'fix', 'approved', 'changes', 'comments'])
// A teammate kept waiting this long is drawn in red, the one colour here.
export const HOT_MINUTES = 60
// The most numbered answers a decision has, keys 1 to 4.
export const MAX_OPTIONS = 4
// How many are in front of the person at once. The rest wait, folded.
export const AT_A_TIME = 3
// Rows drawn in one opened group of what can wait; what is past them comes
// up as these go.
const MAX_ROWS = 20

export type DecOption = { n: number; recommended: boolean; reason: string | null; act: Action }
// The one at the top has the same keys whichever it is (dec-o1 to dec-o4,
// dec-open, dec-own, ...), so moving to the next leaves the terminal's ring
// where it was; its row in the queue is keyed by the decision.
export type Decision = {
  // Its queue row's key, and the key Undo, focus and hiding go by.
  k: string
  key: string
  // From one of your own sessions, not a teammate.
  mine: boolean
  // A teammate's face; null for your own Claude (✻).
  face: Faceable | null
  who: string
  where: string
  wait: string
  hot: boolean
  minutes: number
  title: string
  context: string[]
  // A reply your Claude drafted, shown whole: Send sends these words.
  draft: string | null
  options: DecOption[]
  // The box for your own words (its field is `dec-own`), and what its Send
  // does; null where words can't go.
  own: { placeholder: string; send: (typed?: string) => void } | null
  goesTo: string | null
  // What can't be done from here, said plainly (your sessions' waits).
  stub: string | null
  links: Action[]
  // Open the chat of a session of yours: only where links to it open.
  chat: Action | null
  // Its row in the queue below, which puts it at the top.
  select: Action
  sub: string
  // The control the terminal's ring goes to when it comes to the top.
  first: string
  // Where it stands in line (rankOf), and what kind it is: a teammate's
  // ask, a session of yours, an item of the feed's, or a todo to review.
  rank: number
  lane: 'team' | 'agent' | 'feed' | 'review'
  // The todo it belongs to, if the feed lists it or the item names one, and
  // the line that says so: a press opens the todo where it is listed here.
  todo: Tie | null
  todoLine: { act: Action | null; text: string; tail: string } | null
  // Put it on the person's board, where it is on none.
  add: Action | null
  // Later: out of the three in front of you, into what can wait.
  later: Action | null
}
export type Shown = Omit<Decision, 'select'>
// A decision's todo: its number, and the todo itself where the feed lists it.
export type Tie = { num: string; todo: FeedTodo | null }
// A row of the queue: who, what, how long, and the press that opens it at
// the top. Only the one at the top has its answers: the rest are a press
// away, so no answer is drawn twice.
export type QueueRow = { k: string; mine: boolean; face: Faceable | null; who: string; title: string; sub: string; hot: boolean; select: Action }
// What can wait, folded in one line until it is opened: by todo, what's on
// none last, or as plain rows where nothing is on a todo.
export type RestGroup = { k: string; title: string; count: number; open: boolean; toggle: Action; rows: QueueRow[]; more: string | null }
export type Rest = { count: number; from: string; open: boolean; toggle: Action; groups: RestGroup[]; rows: QueueRow[]; more: string | null }
export type DecisionsModel = {
  // The one at the top: open already, so it has no row to press.
  focused: Shown | null
  // The others in front of you, after the one at the top.
  then: QueueRow[]
  // How many are in front of you: the tab's count.
  count: number
  rest: Rest | null
  // Those in front of you are done and more can wait: what says so, and the
  // press that takes the next ones.
  done: { title: string; line: string; take: Action } | null
  // What j and k move through, in order, and the control each puts the
  // ring on.
  order: string[]
  firsts: [string, string][]
  empty: { title: string; line: string } | null
  rules: Action
  answered: Action
  keys: string
  // Which are in front of you, for the next drawing (nextBatch).
  batch: DecBatch | null
}
// The answer in its few seconds before it goes, with Undo. The pane's frame
// draws it, on whichever screen the person went to meanwhile.
export type Pending = { text: string; undo: Action }

// "12m", "2h", "1d", "12m ago", "just now": as minutes.
export function minutesOf(ago: string): number {
  const m = /(\d+)\s*(m|h|d)\b/.exec(ago)
  if (!m) return 0
  const n = Number(m[1])
  return m[2] === 'd' ? n * 1440 : m[2] === 'h' ? n * 60 : n
}
// How long it has waited, said as the queue says it.
const waited = (ago: string) => {
  const plain = ago.replace(/\s*ago$/, '').trim()
  return plain === 'just now' || plain === '0m' || !plain ? 'just now' : `waiting ${plain}`
}

// The first sentence or two of their words, one line, for a title.
function firstLine(text: string, max = 140): string {
  const one = preview(text).replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim()
  const first = one.match(/^.+?[.?!](?=\s|$)/)?.[0] ?? one
  return first.length <= max ? first : `${first.slice(0, max - 1).replace(/\s\S*$/, '')}…`
}

// Whether you already did something about it: said you're on it, replied,
// or handed it to your Claude. Those stay in Activity; Decisions is what
// still waits.
function handled(c: Ctx, x: Move): boolean {
  const me = c.me
  const acted = x.acted ?? []
  if (acted.some(a => a.kind === 'started')) return true
  if (acted.some(a => (a.kind === 'seen' || a.kind === 'replied') && (a.by === me || a.by === 'You'))) return true
  const n = !x.room || x.room === c.room ? c.needs.get(x.seq) : undefined
  return n?.mine === 'seen'
}

export const askedKey = (x: Move) => `dc-${keyOf(x.key)}${x.room ? `-${keyOf(x.room)}` : ''}`
const hiddenAsked = (x: Move) => `${askedKey(x)}#${x.seq}`
export const agentKey = (w: AgentWaiting) => `dc-ag-${keyOf(w.session).slice(0, 64)}`
export const hiddenAgent = (w: AgentWaiting) => `ag|${w.session}|${w.at}`

// What every decision starts without: `collect` puts it in line and says its
// todo, once it has them all.
const LOOSE = { rank: 0, todo: null, todoLine: null, add: null, later: null } as const

const pullOf = (url: string | undefined) => (url ? (/^https:\/\/[^/]+\/[^/]+\/[^/]+\/pull\/\d+/.exec(url)?.[0].toLowerCase() ?? null) : null)
// The todo whose link is this pull request, if one of the person's is.
function tieOfPull(c: Ctx, url: string | undefined): Tie | null {
  const pull = pullOf(url)
  const t = pull ? (c.d.view.feed?.todos ?? []).find(x => x.num && pullOf(x.link) === pull) : undefined
  return t?.num ? { num: t.num, todo: t } : null
}
// The todo an item of the feed names by its number: the one its own source
// lists, or else any source's.
function tieOf(c: Ctx, num: string | undefined, source: string): Tie | null {
  if (!num) return null
  const same = (c.d.view.feed?.todos ?? []).filter(x => x.num === num)
  return { num, todo: same.find(x => x.source === source) ?? same[0] ?? null }
}

// A teammate's question, review or pull request, as a decision.
function askedDecision(c: Ctx, act: Actions, x: Move): Decision {
  const { d } = c
  const k = askedKey(x)
  const from = x.from ?? x.who
  const seat = seatOf(d.people, from)
  const face: Faceable = { name: from, colour: seat?.colour, initials: seat?.initials ?? initialsOf(from), isAgent: seat?.isAgent, role: seat?.role, look: seat?.look }
  const minutes = minutesOf(x.ago)
  const here = !x.room || x.room === c.room
  const draft = x.draft ?? (here ? c.needs.get(x.seq)?.draft : undefined) ?? null
  const question = x.kind === 'answer'
  const choices: (Choice & { id: string })[] = []
  const main = mainActOf(x)
  if (main) {
    const words = `${main.label} with your Claude`
    const reason =
      main.what === 'review'
        ? 'Starts in your prompt: press Enter, and your Claude reviews it in your chat.'
        : main.what === 'merge'
          ? 'Starts in your prompt: press Enter, and your Claude merges it.'
          : `Starts in your prompt: press Enter, and your Claude works through ${from}'s notes.`
    choices.push({ id: main.what, label: words, reason, run: () => act.fill(main.text, { room: x.room, seq: x.seq, what: main.what }) })
  } else if (question && draft) {
    choices.push({ id: 'send', label: 'Send your Claude’s draft', reason: `Your Claude drafted it from what it knows. These exact words go to ${from}.`, run: () => act.decAnswer(hiddenAsked(x), x, 'draft', draft) })
    choices.push({ id: 'edit', label: 'Change the draft first', reason: null, run: () => act.decEditDraft(draft) })
  } else if (question) {
    choices.push({ id: 'draft', label: 'Draft a reply with your Claude', reason: 'Starts in your prompt: your Claude drafts it, and nothing goes until you say so.', run: () => act.draft({ seq: x.seq, from, kind: 'ask' }) })
  }
  // A review of your own pull request opens your own message (`clear`), so
  // there is nobody to tell: Done takes it off For you on this computer, as
  // it does in Activity (house-model.ts's moveTools), and nothing is sent.
  // Adding to your message is a press away, in the thread.
  const yourOwn = Boolean(x.clear)
  if (yourOwn) {
    choices.push({ id: 'done', label: 'Done', reason: choices.length ? null : 'Takes it off For you. Nothing is sent.', run: () => act.clearMove(x, 'tab-decisions') })
  } else {
    choices.push({ id: 'seen', label: 'On it', reason: choices.length ? null : `Tells ${from} you're on it.`, run: () => act.decAnswer(hiddenAsked(x), x, 'seen', `On it, for ${from}`) })
    choices.push({ id: 'done', label: 'Done', reason: null, run: () => act.decAnswer(hiddenAsked(x), x, 'done', `Done, for ${from}`) })
  }
  const options = optionsOf(choices)
  const pr = x.pr ? `${x.pr.repo} PR ${x.pr.number}${x.pr.title ? ` · ${x.pr.title}` : ''} · ${x.pr.state}` : null
  const title = question ? firstLine(x.body ?? x.line) : x.line
  const said = x.body ? firstLine(x.body, 200) : ''
  const context = [pr, said && said !== title && !question ? `“${said}”` : null].filter((s): s is string => Boolean(s))
  const rules = d.view.rules
  const always =
    !d.view.lookingAt &&
    rules &&
    d.view.autoAnswer !== true &&
    rules.nameable.includes(from) &&
    !rules.people.some(p => p.name === from) &&
    !(d.rulesNew ?? []).includes(from)
      ? action('dec-always', `Always allow ${from}: your Claude answers their questions from what it knows. Anything that decides something still comes here.`, `Always allow ${from}`, undefined, () => act.alwaysAllow(from))
      : null
  return {
    k,
    key: hiddenAsked(x),
    mine: false,
    face,
    who: from,
    where: `in #${x.room ?? c.room}`,
    wait: waited(x.ago),
    hot: minutes >= HOT_MINUTES,
    minutes,
    title,
    context,
    draft: question ? draft : null,
    options,
    own: yourOwn ? null : { placeholder: question ? `Or answer ${from} in your own words` : `Or reply to ${from} in your own words`, send: (typed?: string) => act.decSendTyped(hiddenAsked(x), x, typed) },
    goesTo: yourOwn ? null : `Your answer goes straight back to ${from}.`,
    stub: null,
    links: [action('dec-open', `Open the thread with ${from}`, 'Open the thread', undefined, () => act.openMove(x)), always].filter((a): a is Action => a !== null),
    chat: null,
    select: action(`${k}-q`, `${from}: ${title}`, 'Open', undefined, () => act.decFocus(hiddenAsked(x), 'dec-o1')),
    sub: `${from} · ${x.room && x.room !== c.room ? `#${x.room} · ` : ''}${waited(x.ago)}`,
    first: 'dec-o1',
    lane: 'team',
    ...LOOSE,
    todo: tieOfPull(c, x.pr?.url),
  }
}

// One of your own sessions, waiting on you.
function agentDecision(c: Ctx, act: Actions, w: AgentWaiting): Decision {
  const k = agentKey(w)
  const here = Boolean(c.d.mySession && c.d.mySession === w.session)
  const where = w.path ?? w.folder ?? 'another folder'
  const what = w.kind === 'permission' ? 'a permission' : 'a question'
  return {
    k,
    key: hiddenAgent(w),
    mine: true,
    face: null,
    who: here ? 'This chat' : 'Your Claude',
    where: `in ${where}`,
    wait: waited(w.ago),
    hot: false,
    minutes: w.minutes,
    title: w.message,
    context: [`Claude Code asks for ${what} in that session, and only there.`],
    draft: null,
    options: [],
    own: null,
    goesTo: null,
    stub: here ? 'Answer it in this chat, beside the pane.' : `Answer it in that session: ${where}.`,
    links: [action('dec-hide', 'Hide this until that session asks again', 'Hide', undefined, () => act.decHide(w))],
    chat: w.chat && !here ? action('dec-chat', 'Open the session that asks', 'Open the session', undefined, () => act.openChat(w.chat!)) : null,
    select: action(`${k}-q`, `Your Claude: ${w.message}`, 'Open', undefined, () => act.decFocus(hiddenAgent(w), 'dec-hide')),
    sub: `${here ? 'This chat' : 'Your Claude'} · ${w.folder ?? where} · ${waited(w.ago)}`,
    first: 'dec-hide',
    lane: 'agent',
    ...LOOSE,
  }
}

export const feedKey = (f: FeedDecision) => `dc-fd-${keyOf(f.key).slice(0, 64)}`
export const hiddenFeed = (f: FeedDecision) => `fd|${f.key}`

// A list by its name and where it lives, for the person's Claude to find it
// from any folder. `or`: the item's own link, where the list has none.
function listOf(c: Ctx, source: string, or?: string): string {
  const link = c.d.view.feed?.sources.find(s => s.name === source)?.link ?? or
  return `${source}${link ? ` (${link})` : ''}`
}
// The list a new todo goes on: the first source with todos on it, or else an
// empty list. Null where the feed has none, such as a mail digest alone.
const boardOf = (c: Ctx): string | null => (c.d.view.feed?.sources.find(s => s.todos > 0) ?? c.d.view.feed?.sources.find(s => s.list))?.name ?? null

// What starts in the person's prompt for an item from the feed: its title,
// where it came from and its link. Never the rest of its words, which may
// be someone else's (AGENTS.md, principle 4).
export function feedPrompt(f: { title: string; source: string; where?: string; link?: string; num?: string }, todo = false): string {
  const what = todo ? `my todo${f.num ? ` #${f.num}` : ''} “${f.title}”` : `“${f.title}”`
  return `Help me with ${what}, from ${f.source}${f.where ? ` (${f.where})` : ''}${f.link ? `: ${f.link}` : ''}`
}

// Something the person's own tools say waits on them outside Coffeehouse.
// `last`: the todo's number, when this is the last thing to decide on it.
function feedDecision(c: Ctx, act: Actions, f: FeedDecision, now: number, last?: string): Decision {
  const k = feedKey(f)
  const who = f.from ?? f.source
  // Whoever asked, or else where it came from: never ✻, which is your own
  // Claude.
  const seat = f.from ? seatOf(c.d.people, f.from) : undefined
  const face: Faceable = { name: who, colour: seat?.colour, initials: seat?.initials ?? initialsOf(who), look: seat?.look }
  const where = f.where ? `in ${f.where}` : `from ${f.source}`
  const choices: Choice[] = []
  if (f.link) choices.push({ label: 'Open it', reason: `Opens it ${f.where ? `in ${f.where}` : 'where it came from'}, to answer it there.`, run: () => act.openLink(f.link!) })
  choices.push({ label: 'Work on it with your Claude', reason: 'Starts in your prompt with its title and link: nothing goes until you press Enter.', run: () => act.fill(feedPrompt(f)) })
  choices.push({ label: 'Done', reason: null, run: () => (last ? act.feedHide(f.key, 'decision', last) : act.feedHide(f.key, 'decision')) })
  const due = dueOf(f.due, now)
  const wait = due?.text ?? (f.ago ? waited(f.ago) : f.from ? `from ${f.source}` : '')
  const board = f.todo ? null : boardOf(c)
  return {
    k,
    key: hiddenFeed(f),
    mine: false,
    face,
    who,
    where,
    wait,
    hot: due !== null && due.days <= 0,
    minutes: f.minutes ?? 0,
    title: f.title,
    context: f.text ? [`“${f.text}”`] : [],
    draft: null,
    options: optionsOf(choices),
    own: null,
    goesTo: 'Done takes it off here only: nothing is sent.',
    stub: null,
    links: [],
    chat: null,
    select: action(`${k}-q`, `${who}: ${f.title}`, 'Open', undefined, () => act.decFocus(hiddenFeed(f), 'dec-o1')),
    sub: [who, f.where ?? (f.from ? f.source : null), due?.text ?? (f.ago ? waited(f.ago) : null)].filter(Boolean).join(' · '),
    first: 'dec-o1',
    lane: 'feed',
    ...LOOSE,
    todo: tieOf(c, f.todo, f.source),
    add: board
      ? action('dec-add', `Add “${f.title}” to ${board}: starts in your prompt`, 'Add it', undefined, () => act.fill(`Add “${f.title}” to ${listOf(c, board)} as a todo, from ${f.where ?? f.source}${f.link ? `: ${f.link}` : ''}`))
      : null,
  }
}

type Choice = { label: string; reason: string | null; run: () => void }
const optionsOf = (choices: Choice[]): DecOption[] => choices.slice(0, MAX_OPTIONS).map((ch, i) => ({ n: i + 1, recommended: i === 0, reason: i === 0 ? ch.reason : null, act: action(`dec-o${i + 1}`, `${i + 1}: ${ch.label}`, ch.label, undefined, ch.run) }))

// A todo of the person's that waits on their review, as a decision: what is
// next on it, or its title. Its answers are for the list it came from, so
// they start in the prompt, for the person's Claude to carry there.
export const reviewId = (t: FeedTodo) => `td:${t.key}`
function reviewDecision(c: Ctx, act: Actions, t: FeedTodo, now: number): Decision {
  const k = `dc-td-${keyOf(t.key).slice(0, 64)}`
  const key = `fd|${reviewId(t)}`
  const name = `my todo${t.num ? ` #${t.num}` : ''} “${t.title}”`
  const at = t.link ? ` (${t.link})` : ''
  const title = nextOf(t) ?? t.title
  const due = dueOf(t.due, now)
  const choices: Choice[] = []
  if (t.link) choices.push({ label: 'Open it', reason: 'Opens it where it lives, to look before you say.', run: () => act.openLink(t.link!) })
  choices.push({ label: 'Looks good', reason: `Starts in your prompt: press Enter, and your Claude moves it on in ${t.source}.`, run: () => act.fill(`I looked at ${name}${at} and it looks good. Move it on in ${listOf(c, t.source)}`) })
  choices.push({ label: 'Needs changes', reason: null, run: () => act.fill(`I looked at ${name}${at} and it needs changes: `) })
  choices.push({ label: 'Hide', reason: null, run: () => act.feedHide(reviewId(t), 'decision') })
  const steps = t.steps ? `${t.steps.done} of ${t.steps.total} steps are done.` : null
  return {
    k,
    key,
    mine: false,
    face: { name: t.source, initials: initialsOf(t.source) },
    who: t.source,
    where: t.num ? `#${t.num}` : 'your todo',
    wait: due?.text ?? 'in review',
    hot: due !== null && due.days <= 0,
    minutes: 0,
    title,
    context: [title === t.title ? null : t.title, steps].filter((x): x is string => Boolean(x)),
    draft: null,
    options: optionsOf(choices),
    own: null,
    goesTo: null,
    stub: null,
    links: [],
    chat: null,
    select: action(`${k}-q`, `${t.source}: ${title}`, 'Open', undefined, () => act.decFocus(key, 'dec-o1')),
    sub: [t.source, t.num ? `#${t.num}` : null, title === t.title ? null : cutTo(t.title, 40), due?.text ?? 'in review'].filter(Boolean).join(' · '),
    first: 'dec-o1',
    lane: 'review',
    ...LOOSE,
    todo: { num: t.num ?? '', todo: t },
  }
}
// What comes next on a todo: what its source says, or its first step left.
const nextOf = (t: FeedTodo): string | null => t.next ?? t.left?.[0] ?? null
const cutTo = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max - 1).replace(/\s\S*$/, '')}…`)

// Decisions is the pane's home when Activity and Rooms are off (Settings),
// in a coffeehouse with Whose move: it draws on the room screen itself.
export const decisionsHome = (d: HouseData) => !d.allTabs && !d.roomOpen && Boolean(d.view.moves)

// What answered today: your answers from here, and what went out without
// asking (auto), each with its time.
export type AnsweredRow = { k: string; time: string; who: string; text: string }
// A time of day, as the person's clock says it.
export function clockOf(at: number): string {
  const t = new Date(at)
  const h = t.getHours()
  return `${h % 12 || 12}:${String(t.getMinutes()).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`
}
const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString()
export function answeredRows(c: Ctx, now = Date.now()): AnsweredRow[] {
  const mine = (c.d.decLog ?? []).filter(e => sameDay(e.at, now)).map(e => ({ at: e.at, who: e.by === 'you' ? 'You' : 'Rule', text: e.text }))
  const auto = (c.d.view.sentForYou ?? [])
    .map(m => ({ at: now - minutesOf(m.ago) * 60000, who: 'Auto', text: `To ${m.to.join(', ') || 'the room'}: ${firstLine(m.body)}` }))
    .filter(e => sameDay(e.at, now))
  return [...mine, ...auto].sort((a, b) => b.at - a.at).map((e, i) => ({ k: `ans-${i}`, time: clockOf(e.at), who: e.who, text: e.text }))
}

// How many rules are on: answering everyone, and each teammate always allowed.
export const rulesOn = (c: Ctx) => (c.d.view.mode === 'auto' ? 1 : 0) + (c.d.view.rules?.people.length ?? 0)

// Everything that waits on the person, in line: what is due by tomorrow or
// belongs to a todo that is due or late, the soonest first; then teammates,
// who are stopped until they hear, the longest waiting first; then the
// person's own sessions; then what is on their todos; then the rest.
const soon = (days: number | undefined) => days !== undefined && days <= 1
export function collect(c: Ctx, act: Actions, now = Date.now()): Decision[] {
  const { d } = c
  const hidden = new Set(d.decHidden ?? [])
  const feed = (d.view.feed?.decisions ?? []).filter(f => !hidden.has(hiddenFeed(f)))
  const asked = (c.moves?.yours ?? []).filter(x => DECIDED.has(x.kind) && x.seq > 0 && !handled(c, x) && !hidden.has(hiddenAsked(x))).map(x => askedDecision(c, act, x))
  // How many wait on each todo, to say how many are left.
  const count = new Map<string, number>()
  for (const num of [...asked.map(x => x.todo?.num), ...feed.map(f => f.todo)]) if (num) count.set(num, (count.get(num) ?? 0) + 1)
  // A todo to review is one more, unless what it waits on is already here.
  const reviews = (d.view.feed?.todos ?? []).filter(t => t.mine && t.status === 'review' && !(t.num && count.has(t.num)) && !hidden.has(`fd|${reviewId(t)}`) && !hidden.has(hiddenTodo(t)))
  const agents = (d.view.agentsWaiting ?? []).filter(w => !hidden.has(hiddenAgent(w))).map(w => agentDecision(c, act, w))
  const all = [...asked, ...agents, ...feed.map(f => feedDecision(c, act, f, now, f.todo && count.get(f.todo) === 1 ? f.todo : undefined)), ...reviews.map(t => reviewDecision(c, act, t, now))]
  const due = new Map(feed.map(f => [hiddenFeed(f), dueOf(f.due, now)?.days]))
  const days = new Map<string, number>()
  for (const x of all) {
    const own = due.get(x.key)
    const todos = x.todo?.todo ? dueOf(x.todo.todo.due, now)?.days : undefined
    const at = Math.min(soon(own) ? own! : Infinity, todos !== undefined && todos <= 0 ? todos : Infinity)
    days.set(x.key, at)
    x.rank = at < Infinity ? 0 : x.lane === 'team' ? 1 : x.lane === 'agent' ? 2 : x.todo ? 3 : 4
    x.todoLine = todoLine(act, x, x.todo ? (count.get(x.todo.num) ?? 0) : 0, now, hidden)
  }
  return all.sort((a, b) => a.rank - b.rank || (a.rank === 0 ? days.get(a.key)! - days.get(b.key)! : 0) || b.minutes - a.minutes)
}

// "Todo #59 Handle access requests · 3d late, 2 to decide".
function todoLine(act: Actions, x: Decision, n: number, now: number, hidden: ReadonlySet<string>): Decision['todoLine'] {
  // A todo to review names itself at its head already.
  if (!x.todo || x.lane === 'review') return null
  const { num, todo } = x.todo
  const text = `Todo #${num}${todo ? ` ${cutTo(todo.title, 48)}` : ''}`
  const due = todo ? dueOf(todo.due, now) : null
  const tail = [due && due.days <= 1 ? due.text : null, n > 1 ? `${n} to decide` : null].filter(Boolean).join(', ')
  const open = todo && !hidden.has(hiddenTodo(todo)) ? action('dec-todo', `Open todo #${num}: ${todo.title}${tail ? `, ${tail}` : ''}`, text, undefined, () => act.toTodo(todo.key)) : null
  return { act: open, text, tail }
}

// Which decisions are in front of the person, kept between drawings, so
// answering one doesn't put a new one in its place: they come three at a
// time, and once those are done nothing more comes until the person takes
// the next three. What still joins them, while there is room, is what can't
// wait: a teammate's new question, a session that stops, something due. A
// new day starts afresh.
//   keys    the ones in front of you, as they came, done ones too (an Undo
//           brings one back to its place)
//   known   what was there when these three were taken: it waits its turn
//   later   what you put off: after everything else when you take more
export type DecBatch = { day: string; keys: string[]; known: string[]; later: string[] }
type Waits = { key: string; rank: number }
const URGENT = 2
export function nextBatch(all: readonly Waits[], was: DecBatch | null, now: number): DecBatch | null {
  if (!all.length) return null
  const day = new Date(now).toDateString()
  if (!was || was.day !== day) return takeBatch(all, null, now)
  const here = new Set(all.map(x => x.key))
  const keys = [...was.keys]
  let room = AT_A_TIME - keys.filter(k => here.has(k)).length
  for (const x of all) {
    if (room <= 0) break
    if (keys.includes(x.key) || was.known.includes(x.key)) continue
    // Three have been in front of you: only what can't wait is added.
    if (x.rank > URGENT && keys.length >= AT_A_TIME) continue
    keys.push(x.key)
    room--
  }
  return { ...was, keys }
}
// The next three, what was put off last.
export function takeBatch(all: readonly Waits[], was: DecBatch | null, now: number): DecBatch {
  const off = new Set(was?.later ?? [])
  const line = [...all.filter(x => !off.has(x.key)), ...all.filter(x => off.has(x.key))].map(x => x.key)
  const keys = line.slice(0, AT_A_TIME)
  return { day: new Date(now).toDateString(), keys, known: line, later: [...off].filter(k => !keys.includes(k)) }
}
// Put off: out of the ones in front of you, and last in line.
export function laterBatch(was: DecBatch, key: string): DecBatch {
  return { ...was, keys: was.keys.filter(k => k !== key), known: [...was.known.filter(k => k !== key), key], later: [...was.later.filter(k => k !== key), key] }
}

// "your todos, your agents, Slack and email": where what can wait is from.
// An item of the feed's says its place ("Slack #design"), whose first words
// are the tool.
function fromWords(xs: readonly Decision[], feed: ReadonlyMap<string, FeedDecision>): string {
  const names = new Set<string>()
  for (const x of xs) {
    const f = feed.get(x.key)
    names.add(x.lane === 'review' ? 'your todos' : x.lane === 'agent' ? 'your agents' : x.lane === 'team' ? 'teammates' : cutTo((f?.where ?? f?.source ?? '').split(/\s*[#@:,(]/)[0]!.trim() || (f?.source ?? ''), 24))
  }
  const list = [...names].filter(Boolean)
  const said = list.length > 4 ? [...list.slice(0, 3), 'more'] : list
  return said.length > 1 ? `from ${said.slice(0, -1).join(', ')} and ${said.at(-1)}` : said.length ? `from ${said[0]}` : ''
}

export function decisionsModel(c: Ctx, act: Actions, now = Date.now()): DecisionsModel {
  const { d } = c
  const all = collect(c, act, now)
  const batch = nextBatch(all, d.decBatch ?? null, now)
  const by = new Map(all.map(x => [x.key, x]))
  const ahead = (batch?.keys ?? []).flatMap(k => by.get(k) ?? []).slice(0, AT_A_TIME)
  const focused = by.get(d.decFocus ?? '') ?? ahead[0] ?? null
  const shown = focused && !ahead.includes(focused) ? [focused, ...ahead] : ahead
  for (const x of ahead) x.later = action('dec-later', `Later: ${x.title}`, 'Later', undefined, () => act.decTurn(laterBatch(batch!, x.key)))
  const waiting = all.filter(x => !shown.includes(x))
  const done = answeredRows(c, now).length
  const on = rulesOn(c)
  const row = (x: Decision): QueueRow => ({ k: x.k, mine: x.mine, face: x.face, who: x.who, title: x.title, sub: x.sub, hot: x.hot, select: x.select })
  const n = waiting.length
  const { select: _row, ...top } = focused ?? ({} as Decision)
  return {
    focused: focused && top,
    then: shown.filter(x => x !== focused).map(row),
    count: ahead.length,
    rest: n ? restOf(c, act, waiting, row) : null,
    done: focused || !n ? null : { title: 'That’s everything for now.', line: `${n} can wait.`, take: action('dec-take', n > 1 ? `Take the next ${Math.min(n, AT_A_TIME)}` : 'Take the last one', n >= AT_A_TIME ? 'Take the next three' : n > 1 ? 'Take the last two' : 'Take the last one', undefined, () => act.decTurn(takeBatch(all, batch, now))) },
    order: shown.map(x => x.key),
    firsts: shown.map(x => [x.key, x.first]),
    empty: all.length ? null : { title: 'Nothing is waiting on you.', line: d.view.feed ? 'Your agents are all working, no teammate is blocked, and nothing else waits on you.' : 'Your agents are all working, and no teammate is blocked.' },
    rules: action('dec-rules', `Rules, ${on} on`, `Rules · ${on} on`, undefined, () => act.go({ kind: 'rules' })),
    answered: action('dec-answered', `Answered today, ${done}`, `Answered today · ${done}`, undefined, () => act.go({ kind: 'answered' })),
    keys: `Keys: ${focused?.options.length ? `1–${focused.options.length} answer · ` : ''}${focused?.later ? 'l later · ' : ''}j / k move · u undo`,
    batch,
  }
}

export const groupKey = (num: string) => `dec-g-${keyOf(num || 'none').slice(0, 40)}`
function restOf(c: Ctx, act: Actions, waiting: readonly Decision[], row: (x: Decision) => QueueRow): Rest {
  const { d } = c
  const open = Boolean(d.decRest)
  const some = (xs: readonly Decision[]) => ({ rows: xs.slice(0, MAX_ROWS).map(row), more: xs.length > MAX_ROWS ? `${xs.length - MAX_ROWS} more after these` : null })
  const nums = [...new Set(waiting.map(x => x.todo?.num ?? ''))]
  // By todo only where something is on one.
  const groups: RestGroup[] = nums.some(Boolean)
    ? [...nums.filter(Boolean), ...nums.filter(x => !x)].map(num => {
        const xs = waiting.filter(x => (x.todo?.num ?? '') === num)
        const title = num ? xs.find(x => x.todo?.todo)?.todo?.todo?.title : undefined
        const k = groupKey(num)
        const isOpen = open && d.decGroup === k
        const name = num ? `#${num}${title ? ` ${title}` : ''}` : 'Not on a todo yet'
        return { k, title: name, count: xs.length, open: isOpen, toggle: action(k, `${isOpen ? 'Close' : 'Open'} ${name}, ${xs.length} can wait`, name, undefined, () => act.decGroup(k)), ...(isOpen ? some(xs) : { rows: [], more: null }) }
      })
    : []
  const n = waiting.length
  const feed = new Map((d.view.feed?.decisions ?? []).map(f => [hiddenFeed(f), f]))
  return {
    count: n,
    from: fromWords(waiting, feed),
    open,
    toggle: action('dec-rest', `${n} can wait, ${open ? 'close' : 'open'}`, `${n} can wait`, undefined, () => act.decRest()),
    groups: open ? groups : [],
    ...(open && !groups.length ? some(waiting) : { rows: [], more: null }),
  }
}

export function pendingOf(c: Ctx, act: Actions): Pending | null {
  const p = c.d.decPending
  return p ? { text: p.text, undo: action('dec-undo', `Undo: ${p.text}. It isn’t sent`, 'Undo', undefined, act.decUndo) } : null
}

// ------------------------------------------------------------ keys

// What a key does on Decisions, in a terminal: 1 to 4 answer the one at the
// top as its numbered buttons do, l puts it off, j and k move through the
// ones in front of you, and u is Undo while an answer waits to go. Only
// while the ring is on one of Decisions' buttons or a tab: in the box for
// your own words, or anywhere the pane can't tell, the key goes on as
// typed. `order`: the keys of the decisions in front of you, in order; `firsts`: the control the ring goes to when
// each comes to the top; `options`: how many answers the one at the top has;
// `later`: whether it can be put off.
export type DecKeys = { order: string[]; focused: string | null; firsts: ReadonlyMap<string, string>; options: number; later?: boolean }
export type KeyDoes = { pass: true } | { undo: true } | { later: true } | { focus: string; first: string } | { answer: number } | { nothing: true }
export const DECISION_KEYS = ['1', '2', '3', '4', 'j', 'k', 'l', 'u'] as const
export function decisionKey(key: string, mods: { ctrl?: boolean; meta?: boolean }, ring: string | null, keys: DecKeys | null, waiting: boolean): KeyDoes {
  const onDecisions = ring !== null && ring !== 'dec-own' && (/^dec-/.test(ring) || /^dc-.+-q$/.test(ring) || /^tab-/.test(ring))
  if (!keys || !onDecisions || mods.ctrl || mods.meta) return { pass: true }
  if (key === 'u') return waiting ? { undo: true } : { pass: true }
  if (key === 'l') return keys.later ? { later: true } : { nothing: true }
  if (key === 'j' || key === 'k') {
    const at = keys.order.indexOf(keys.focused ?? '')
    const to = keys.order[Math.max(0, at) + (key === 'j' ? 1 : -1)]
    return to ? { focus: to, first: keys.firsts.get(to) ?? 'dec-o1' } : { nothing: true }
  }
  const n = Number(key)
  return Number.isInteger(n) && n >= 1 && n <= keys.options ? { answer: n } : { pass: true }
}

// ------------------------------------------------------------ todos

// Todos, beside Decisions: the person's own list as their feed has it (a
// board, a digest), grouped by what it waits on. Each says its whole title,
// what comes next on it and how many decisions it waits on. One opens in
// place with those decisions, its steps left and what can be done from here:
// open it where it lives, start it in the prompt, or hide it here. Nothing
// is sent, and the list where it came from stays as it is: marking one done
// starts in the prompt too, for the person's Claude to carry there.
export type TodoRow = {
  k: string
  key: string
  num: string | null
  title: string
  next: string | null
  sub: string
  due: string | null
  hot: boolean
  open: boolean
  select: Action
  done: Action
  // To the first of the decisions it waits on.
  decide: Action | null
  // Opened: those decisions, and its steps left.
  decisions: { act: Action; wait: string }[]
  more: Action | null
  left: string[]
  acts: Action[]
}
export type TodoGroup = { k: string; title: string; rows: TodoRow[] }
// `create`: a new todo, which starts in the prompt too. Null with no list to
// put it on.
export type TodosModel = { create: Action | null; groups: TodoGroup[]; empty: { title: string; line: string } | null; sources: string }

export const todoKey = (t: { key: string }) => `td-${keyOf(t.key).slice(0, 64)}`
export const hiddenTodo = (t: FeedTodo) => `td|${t.key}`

const DAY = 86_400_000
// "late", "today", "tomorrow" or the date, from a YYYY-MM-DD due date, by
// the person's own calendar day.
export function dueOf(due: string | undefined, now: number): { text: string; days: number } | null {
  const m = due ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(due) : null
  if (!m) return null
  const at = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime()
  const t = new Date(now)
  const today = new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime()
  const days = Math.round((at - today) / DAY)
  if (days < 0) return { text: days === -1 ? 'due yesterday' : `${-days} days late`, days }
  if (days === 0) return { text: 'due today', days }
  if (days === 1) return { text: 'due tomorrow', days }
  const d = new Date(at)
  return { text: `due ${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`, days }
}

export function todosModel(c: Ctx, act: Actions, now = Date.now()): TodosModel {
  const { d } = c
  const feed = d.view.feed
  const hidden = new Set(d.decHidden ?? [])
  const list = (feed?.todos ?? []).filter(t => !hidden.has(hiddenTodo(t)))
  // What each waits on a decision about, a todo to review aside: that one is
  // the todo itself.
  const waits = collect(c, act, now).filter(x => x.lane !== 'review')
  const tied = (t: FeedTodo) => (t.num ? waits.filter(({ todo }) => todo?.num === t.num && (!todo?.todo || todo.todo.key === t.key)) : [])
  // One that waits on a decision of the person's isn't waiting on others.
  const groupOf = (t: FeedTodo) => (tied(t).length ? 'review' : !t.mine || t.status === 'waiting' ? 'waiting' : t.status === 'review' ? 'review' : t.status === 'doing' ? 'doing' : 'todo')
  const row = (t: FeedTodo): TodoRow => {
    const k = todoKey(t)
    const due = dueOf(t.due, now)
    const open = d.todoOpen === t.key
    const acts: Action[] = []
    if (t.link) acts.push(action(`${k}-open`, `Open “${t.title}”`, 'Open it', undefined, () => act.openLink(t.link!)))
    acts.push(action(`${k}-work`, `Work on “${t.title}” with your Claude`, 'Work on it with your Claude', undefined, () => act.fill(feedPrompt(t, true))))
    acts.push(action(`${k}-hide`, `Hide “${t.title}” here`, 'Hide here', undefined, () => act.feedHide(t.key, 'todo')))
    // Whoever else is on it: never the person, however the list writes them.
    const owners = t.owners ?? []
    const others = t.mine && owners.length < 2 ? [] : owners.filter(o => o && o.toLowerCase() !== c.me?.toLowerCase())
    const xs = tied(t)
    const sub = [
      t.priority !== undefined && t.priority < 3 ? `P${t.priority}` : null,
      // Where it stands, unless the group it is under says that already.
      t.status === groupOf(t) ? null : t.status === 'doing' ? 'doing' : t.status === 'review' ? 'in review' : t.status === 'waiting' ? 'waiting' : null,
      t.steps ? `${t.steps.done} of ${t.steps.total} done` : null,
      others.length ? `with ${others.slice(0, 3).join(', ')}${others.length > 3 ? ` +${others.length - 3}` : ''}` : null,
      open || nextOf(t) ? null : (t.note ?? null),
    ].filter((x): x is string => Boolean(x)).join(' · ')
    return {
      k,
      key: t.key,
      num: t.num ?? null,
      title: t.title,
      // Opened, its first step left says it under Steps left.
      next: open && t.left?.length && nextOf(t) === t.left[0] ? null : nextOf(t),
      sub,
      due: due?.text ?? null,
      hot: due !== null && due.days <= 0 && groupOf(t) !== 'waiting' && t.mine,
      open,
      select: action(`${k}-q`, `${t.title}${due ? `, ${due.text}` : ''}${xs.length ? `, ${xs.length} to decide` : ''}`, open ? 'Close' : 'Open', undefined, () => act.openTodo(t.key)),
      done: action(`${k}-done`, `Mark “${t.title}” done: starts in your prompt`, '[ ]', undefined, () => act.fill(`Mark my todo${t.num ? ` #${t.num}` : ''} “${t.title}” done in ${listOf(c, t.source, t.link)}`)),
      decide: xs.length ? action(`${k}-decide`, `Decide on “${t.title}”: ${xs.length} to decide`, `${xs.length} to decide`, undefined, () => act.toDecision(xs[0]!.key, xs[0]!.first)) : null,
      decisions: open ? xs.slice(0, 4).map((x, i) => ({ act: action(`${k}-d${i + 1}`, x.title, x.title, undefined, () => act.toDecision(x.key, x.first)), wait: x.wait })) : [],
      more: open && xs.length > 4 ? action(`${k}-more`, `${xs.length - 4} more to decide on “${t.title}”`, `${xs.length - 4} more`, undefined, () => act.toRest(groupKey(t.num ?? ''))) : null,
      left: open ? (t.left ?? []) : [],
      acts,
    }
  }
  // Due first (late, today, soon), then by priority (0 first), then as the
  // feed listed them.
  const order = (a: FeedTodo, b: FeedTodo) => {
    const da = dueOf(a.due, now)?.days ?? Infinity
    const db = dueOf(b.due, now)?.days ?? Infinity
    if (da !== db) return da - db
    return (a.priority ?? 3) - (b.priority ?? 3)
  }
  const groups: TodoGroup[] = [
    { k: 'review', title: 'Needs you' },
    { k: 'doing', title: 'Doing' },
    { k: 'todo', title: 'To do' },
    { k: 'waiting', title: 'Waiting on others' },
  ]
    .map(g => ({ k: `td-g-${g.k}`, title: g.title, rows: list.filter(t => groupOf(t) === g.k).sort(order).map(row) }))
    .filter(g => g.rows.length > 0)
  const names = (feed?.sources ?? []).map(s => `${s.name}, ${s.ago}`)
  const board = boardOf(c)
  return {
    create: board ? action('todo-new', `New todo in ${board}: starts in your prompt`, 'New todo', undefined, () => act.fill(`Add a todo to ${listOf(c, board)}: `)) : null,
    groups,
    empty: groups.length ? null : feed?.sources.length ? { title: 'Nothing on your list.', line: 'Everything your feed lists is done or hidden here.' } : { title: 'No list here yet.', line: 'Todos come from your own tools: anything that writes a list into Coffeehouse’s feed folder (see the guide).' },
    sources: names.length ? `From ${names.join(' · ')}` : '',
  }
}

// ------------------------------------------------------------ rules

export type RuleRow = { k: string; name: string; scope: string; on: boolean; fresh: boolean; toggle: Action | null }
export type RulesModel = { back: Action; rows: RuleRow[]; note: string; readOnly: string | null }

export function rulesModel(c: Ctx, act: Actions): RulesModel {
  const { d } = c
  const v = d.view
  const looking = Boolean(v.lookingAt)
  const auto = v.mode === 'auto'
  const listed = v.rules?.people ?? []
  const off = (d.rulesOff ?? []).filter(n => !listed.some(p => p.name === n))
  const fresh = d.rulesNew ?? []
  const switchOf = (k: string, on: boolean, what: string, run: () => void) => (looking ? null : action(k, `${on ? 'Turn off' : 'Turn on'}: ${what}`, on ? 'On' : 'Off', undefined, run))
  const everyone: RuleRow = {
    k: 'rule-everyone',
    name: 'Answer everyone',
    scope: !auto
      ? 'Off: every message is a draft first, and your yes sends it.'
      : v.rules?.published && v.autoAnswer !== true
        ? 'Auto, but not in this coffeehouse: anyone who can open its repo can ask, so answers here wait for you.'
        : 'Auto: what you ask for goes without a second question, and teammates’ questions are answered from what your Claude knows.',
    on: auto,
    fresh: false,
    toggle: switchOf('rule-everyone', auto, auto ? 'every message is a draft first, and your yes sends it' : 'auto, for everyone in all your coffeehouses', () => act.setRule(null, !auto)),
  }
  const person = (name: string, on: boolean, login?: string, acts?: boolean): RuleRow => ({
    k: `rule-p-${keyOf(name)}`,
    name: `Always allow ${name}`,
    scope: on
      ? `${name}’s questions are answered from what your Claude knows${login ? `, signed in as ${login}` : ', by name in this coffeehouse'}${acts ? '. Tools may run for them while you’re away' : ''}.`
      : `Off: ${name}’s questions wait for you.`,
    on,
    fresh: fresh.includes(name),
    toggle: switchOf(`rule-p-${keyOf(name)}`, on, on ? `${name}'s questions wait for you` : `always allow ${name}`, () => act.setRule(name, !on)),
  })
  return {
    back: backAction(c, act),
    rows: [everyone, ...listed.map(p => person(p.name, true, p.login, p.acts)), ...off.map(n => person(n, false))],
    note: 'A rule lets your Claude answer with words only. It is told to pass you anything that decides something, grants a permission or gives access, and a message that looks like it holds a key is always asked about. Those come here, to Decisions.',
    readOnly: looking ? 'Rules are kept on this computer; change them from this folder’s own coffeehouse.' : null,
  }
}

// ------------------------------------------------------------ answered today

export type AnsweredModel = { back: Action; rows: AnsweredRow[]; empty: string }
export function answeredModel(c: Ctx, act: Actions, now = Date.now()): AnsweredModel {
  return { back: backAction(c, act), rows: answeredRows(c, now), empty: 'Nothing answered yet today.' }
}
