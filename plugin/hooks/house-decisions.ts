// Decisions, the room pane's first tab: what waits on the person's answer,
// one at a time, apart from how it looks. Two sources:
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
//   Elsewhere      what the person's own tools say waits on them outside
//                  Coffeehouse (a todo board, a digest of mail or chat),
//                  from the feed folder (server/src/feed.mjs). It opens
//                  where it was asked, or starts in the person's prompt;
//                  Done only takes it off here. Nothing is sent from here.
//
// Todos, the tab beside Decisions, is the same feed's todos: the person's
// own list, read here, opened, handed to their Claude or hidden here.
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
}
// A row of the queue: who, what, how long, and the press that opens it at
// the top. Only the one at the top has its answers: the rest are a press
// away, so no answer is drawn twice.
export type QueueRow = { k: string; mine: boolean; face: Faceable | null; who: string; title: string; sub: string; hot: boolean; current: boolean; select: Action }
export type DecisionsModel = {
  focused: Decision | null
  teammates: QueueRow[]
  // What the person's own tools say waits on them elsewhere (the feed).
  elsewhere: QueueRow[]
  agents: QueueRow[]
  // Every decision's key, in the queue's order, for j and k, and the
  // control each puts the ring on.
  order: string[]
  firsts: [string, string][]
  empty: { title: string; line: string } | null
  rules: Action
  answered: Action
  keys: string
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
  const choices: { id: string; label: string; reason: string | null; run: () => void }[] = []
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
  const options = choices.slice(0, MAX_OPTIONS).map((ch, i) => ({ n: i + 1, recommended: i === 0, reason: i === 0 ? ch.reason : null, act: action(`dec-o${i + 1}`, `${i + 1}: ${ch.label}`, ch.label, undefined, ch.run) }))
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
  }
}

export const feedKey = (f: FeedDecision) => `dc-fd-${keyOf(f.key).slice(0, 64)}`
export const hiddenFeed = (f: FeedDecision) => `fd|${f.key}`

// What starts in the person's prompt for an item from the feed: its title,
// where it came from and its link. Never the rest of its words, which may
// be someone else's (AGENTS.md, principle 4).
export function feedPrompt(f: { title: string; source: string; where?: string; link?: string; num?: string }, todo = false): string {
  const what = todo ? `my todo${f.num ? ` #${f.num}` : ''} “${f.title}”` : `“${f.title}”`
  return `Help me with ${what}, from ${f.source}${f.where ? ` (${f.where})` : ''}${f.link ? `: ${f.link}` : ''}`
}

// Something the person's own tools say waits on them outside Coffeehouse.
function feedDecision(c: Ctx, act: Actions, f: FeedDecision): Decision {
  const k = feedKey(f)
  const who = f.from ?? f.source
  // Whoever asked, or else where it came from: never ✻, which is your own
  // Claude.
  const seat = f.from ? seatOf(c.d.people, f.from) : undefined
  const face: Faceable = { name: who, colour: seat?.colour, initials: seat?.initials ?? initialsOf(who), look: seat?.look }
  const where = f.where ? `in ${f.where}` : `from ${f.source}`
  const choices: { label: string; reason: string | null; run: () => void }[] = []
  if (f.link) choices.push({ label: 'Open it', reason: `Opens it ${f.where ? `in ${f.where}` : 'where it came from'}, to answer it there.`, run: () => act.openLink(f.link!) })
  choices.push({ label: 'Work on it with your Claude', reason: 'Starts in your prompt with its title and link: nothing goes until you press Enter.', run: () => act.fill(feedPrompt(f)) })
  choices.push({ label: 'Done', reason: null, run: () => act.feedHide(f.key, 'decision') })
  const options = choices.slice(0, MAX_OPTIONS).map((ch, i) => ({ n: i + 1, recommended: i === 0, reason: i === 0 ? ch.reason : null, act: action(`dec-o${i + 1}`, `${i + 1}: ${ch.label}`, ch.label, undefined, ch.run) }))
  const wait = f.ago ? waited(f.ago) : `from ${f.source}`
  return {
    k,
    key: hiddenFeed(f),
    mine: false,
    face,
    who,
    where,
    wait,
    hot: false,
    minutes: f.minutes ?? 0,
    title: f.title,
    context: [f.text ? `“${f.text}”` : null, `From ${f.source}. Done takes it off here only; Coffeehouse sends nothing for it.`].filter((x): x is string => Boolean(x)),
    draft: null,
    options,
    own: null,
    goesTo: null,
    stub: null,
    links: [],
    chat: null,
    select: action(`${k}-q`, `${who}: ${f.title}`, 'Open', undefined, () => act.decFocus(hiddenFeed(f), 'dec-o1')),
    sub: [who, f.where ?? (f.from ? f.source : null), f.ago ? waited(f.ago) : null].filter(Boolean).join(' · '),
    first: 'dec-o1',
  }
}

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

export function decisionsModel(c: Ctx, act: Actions, now = Date.now()): DecisionsModel {
  const { d } = c
  const hidden = new Set(d.decHidden ?? [])
  const yours = c.moves?.yours ?? []
  const teammates = yours
    .filter(x => DECIDED.has(x.kind) && x.seq > 0 && !handled(c, x) && !hidden.has(hiddenAsked(x)))
    .map(x => askedDecision(c, act, x))
    .sort((a, b) => b.minutes - a.minutes)
  const agents = (d.view.agentsWaiting ?? [])
    .filter(w => !hidden.has(hiddenAgent(w)))
    .map(w => agentDecision(c, act, w))
    .sort((a, b) => b.minutes - a.minutes)
  const elsewhere = (d.view.feed?.decisions ?? [])
    .filter(f => !hidden.has(hiddenFeed(f)))
    .map(f => feedDecision(c, act, f))
    .sort((a, b) => b.minutes - a.minutes)
  const all = [...teammates, ...elsewhere, ...agents]
  const focused = all.find(x => x.key === d.decFocus) ?? all[0] ?? null
  const done = answeredRows(c, now).length
  const on = rulesOn(c)
  const row = (x: Decision): QueueRow => ({ k: x.k, mine: x.mine, face: x.face, who: x.who, title: x.title, sub: x.sub, hot: x.hot, current: x === focused, select: x.select })
  return {
    focused,
    teammates: teammates.map(row),
    elsewhere: elsewhere.map(row),
    agents: agents.map(row),
    order: all.map(x => x.key),
    firsts: all.map(x => [x.key, x.first]),
    empty: focused ? null : { title: 'Nothing is waiting on you.', line: d.view.feed?.decisions.length ? 'Your agents are all working, no teammate is blocked, and nothing else waits on you.' : 'Your agents are all working, and no teammate is blocked.' },
    rules: action('dec-rules', `Rules, ${on} on`, `Rules · ${on} on`, undefined, () => act.go({ kind: 'rules' })),
    answered: action('dec-answered', `Answered today, ${done}`, `Answered today · ${done}`, undefined, () => act.go({ kind: 'answered' })),
    keys: 'Keys: 1–4 answer · j / k move · u undo',
  }
}

export function pendingOf(c: Ctx, act: Actions): Pending | null {
  const p = c.d.decPending
  return p ? { text: p.text, undo: action('dec-undo', `Undo: ${p.text}. It isn’t sent`, 'Undo', undefined, act.decUndo) } : null
}

// ------------------------------------------------------------ keys

// What a key does on Decisions, in a terminal: 1 to 4 answer the one at the
// top as its numbered buttons do, j and k move down and up the queue, and u
// is Undo while an answer waits to go. Only while the ring is on one of
// Decisions' buttons or a tab: in the box for your own words, or anywhere
// the pane can't tell, the key goes on as typed. `order`: every decision's
// key, in the queue's order; `firsts`: the control the ring goes to when
// each comes to the top; `options`: how many answers the one at the top has.
export type DecKeys = { order: string[]; focused: string | null; firsts: ReadonlyMap<string, string>; options: number }
export type KeyDoes = { pass: true } | { undo: true } | { focus: string; first: string } | { answer: number } | { nothing: true }
export const DECISION_KEYS = ['1', '2', '3', '4', 'j', 'k', 'u'] as const
export function decisionKey(key: string, mods: { ctrl?: boolean; meta?: boolean }, ring: string | null, keys: DecKeys | null, waiting: boolean): KeyDoes {
  const onDecisions = ring !== null && ring !== 'dec-own' && (/^dec-/.test(ring) || /^dc-.+-q$/.test(ring) || /^tab-/.test(ring))
  if (!keys || !onDecisions || mods.ctrl || mods.meta) return { pass: true }
  if (key === 'u') return waiting ? { undo: true } : { pass: true }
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
// board, a digest), grouped by what it waits on. A todo opens in place with
// what can be done from here: open it where it lives, start it in the
// prompt, or hide it here. Nothing is sent, and the list where it came from
// stays as it is.
export type TodoRow = {
  k: string
  key: string
  title: string
  sub: string
  due: string | null
  hot: boolean
  open: boolean
  select: Action
  acts: Action[]
}
export type TodoGroup = { k: string; title: string; rows: TodoRow[] }
export type TodosModel = { groups: TodoGroup[]; empty: { title: string; line: string } | null; sources: string }

export const todoKey = (t: FeedTodo) => `td-${keyOf(t.key).slice(0, 64)}`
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
  if (days < 0) return { text: days === -1 ? 'due yesterday' : `${-days}d late`, days }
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
  const row = (t: FeedTodo): TodoRow => {
    const k = todoKey(t)
    const due = dueOf(t.due, now)
    const open = d.todoOpen === t.key
    const acts: Action[] = []
    if (t.link) acts.push(action(`${k}-open`, `Open “${t.title}”`, 'Open it', undefined, () => act.openLink(t.link!)))
    acts.push(action(`${k}-work`, `Work on “${t.title}” with your Claude`, 'Work on it with your Claude', undefined, () => act.fill(feedPrompt(t, true))))
    acts.push(action(`${k}-hide`, `Hide “${t.title}” here`, 'Hide here', undefined, () => act.feedHide(t.key, 'todo')))
    const others = (t.owners ?? []).filter(o => o && o !== c.me)
    const sub = [
      t.num ? `#${t.num}` : null,
      t.priority !== undefined && t.priority < 3 ? `P${t.priority}` : null,
      t.status === 'doing' ? 'doing' : t.status === 'review' ? 'in review' : t.status === 'waiting' ? 'waiting' : null,
      t.steps ? `${t.steps.done}/${t.steps.total} steps` : null,
      others.length ? `with ${others.slice(0, 3).join(', ')}${others.length > 3 ? ` +${others.length - 3}` : ''}` : null,
      t.note ?? null,
    ].filter((x): x is string => Boolean(x)).join(' · ')
    return {
      k,
      key: t.key,
      title: t.title,
      sub,
      due: due?.text ?? null,
      hot: due !== null && due.days <= 0 && t.status !== 'waiting' && t.mine,
      open,
      select: action(`${k}-q`, `${t.title}${due ? `, ${due.text}` : ''}`, open ? 'Close' : 'Open', undefined, () => act.openTodo(t.key)),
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
  const groupOf = (t: FeedTodo) => (!t.mine || t.status === 'waiting' ? 'waiting' : t.status === 'review' ? 'review' : t.status === 'doing' ? 'doing' : 'todo')
  const groups: TodoGroup[] = [
    { k: 'review', title: 'Needs you' },
    { k: 'doing', title: 'Doing' },
    { k: 'todo', title: 'To do' },
    { k: 'waiting', title: 'Waiting on others' },
  ]
    .map(g => ({ k: `td-g-${g.k}`, title: g.title, rows: list.filter(t => groupOf(t) === g.k).sort(order).map(row) }))
    .filter(g => g.rows.length > 0)
  const names = (feed?.sources ?? []).map(s => `${s.name}, ${s.ago}`)
  return {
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
