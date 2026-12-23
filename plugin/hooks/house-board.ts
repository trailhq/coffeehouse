// A todo list kept in a claude.ai artifact's database, written straight from
// the pane. The feed file of such a list says so itself (`db`: the artifact,
// the collection, and what the list calls the person), and only these two
// calls are ever made for it, to that artifact alone: read documents
// (db_query) and write or delete one (db_write), with the person's own connection.
// A press in the pane is the yes to the one change it makes.
//
// The document's shape is the guide's: title, status, done, doneAt, num,
// owners, subtasks. A write names the version it read, so a change someone
// made in between is never written over: it is read again, once.

import type { EngineInterface } from 'claude-code'
import type { FeedSource } from '../types'
import type { Errand } from './house-model'

export type Board = NonNullable<FeedSource['db']>
type Doc = { id: string; version: number; data: Record<string, unknown> }

const DB_TOOL = /^mcp__((?:claude_ai_)?(?:claude[-_])?artifacts)__db_write$/i
let server: string | null = null
export async function boardServer($: EngineInterface): Promise<string | null> {
  server ??= (await $.tool.list().catch(() => [])).map(t => DB_TOOL.exec(t.name)?.[1]).find(Boolean) ?? null
  return server
}

async function call($: EngineInterface, tool: 'db_query' | 'db_write', args: Record<string, unknown>): Promise<string> {
  const on = await boardServer($)
  if (!on) throw new Error('your Claude artifacts aren’t connected here')
  const got = await $.mcp.call(on, tool, args)
  const text = got.content.map(x => (x.type === 'text' && typeof x.text === 'string' ? x.text : '')).join('\n')
  if (got.isError) throw new Error(text.replace(/\s+/g, ' ').trim().slice(0, 160) || 'the board refused it')
  return text
}

// The documents in a reply: one JSON object a line, among lines that aren't.
export function docsIn(text: string): Doc[] {
  return text.split('\n').flatMap(l => {
    if (!l.startsWith('{')) return []
    try {
      const o = JSON.parse(l) as Partial<Doc>
      return typeof o.id === 'string' && typeof o.version === 'number' && o.data && typeof o.data === 'object' ? [{ id: o.id, version: o.version, data: o.data }] : []
    } catch {
      return []
    }
  })
}

async function query($: EngineInterface, b: Board, more: Record<string, unknown>): Promise<Doc[]> {
  return docsIn(await call($, 'db_query', { slug: b.artifact, collection: b.collection, ...more }))
}
export async function openTodos($: EngineInterface, b: Board): Promise<Doc[]> {
  return query($, b, { where: [{ field: 'done', op: '==', value: false }], limit: 500 })
}

const plain = (v: unknown) => (typeof v === 'string' ? v : '').replace(/\s+/g, ' ').trim().toLowerCase()
// The feed cuts a long title short, with an ellipsis.
const sameTitle = (whole: unknown, shown: string) => {
  const s = plain(shown)
  return s.endsWith('…') ? plain(whole).startsWith(s.slice(0, -1)) : plain(whole) === s
}
const dayOf = (at: number) => {
  const d = new Date(at)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// What a change writes to its document: the fields it changes, or null where
// the document already has it. Throws where it can't be made.
export function fieldsOf(e: Errand, data: Record<string, unknown>, now: number): Record<string, unknown> | null {
  if (e.kind === 'done') return data.done === true ? null : { done: true, doneAt: dayOf(now), status: 'done' }
  if (data.done === true) throw new Error('it is already done there')
  if (e.kind === 'status' || e.kind === 'moved') {
    const to = e.kind === 'moved' ? 'doing' : e.to
    // The session that took it on goes beside it, once.
    const agents = Array.isArray(data.agents) ? (data.agents as { sessionId?: unknown }[]) : []
    const fresh = e.chat && !agents.some(a => a?.sessionId === e.chat) ? { agents: [...agents, { sessionId: e.chat, title: e.title, status: 'running' }] } : {}
    const fields = { ...(to && data.status !== to ? { status: to } : {}), ...fresh }
    return Object.keys(fields).length ? fields : null
  }
  const subs = (Array.isArray(data.subtasks) ? data.subtasks : []) as Record<string, unknown>[]
  const sub = e.sub ?? ''
  if (e.kind === 'sub-add') return subs.some(s => sameTitle(s?.title, sub)) ? null : { subtasks: [...subs, { title: sub, done: false }] }
  const at = e.n && sameTitle(subs[e.n - 1]?.title, sub) ? e.n - 1 : subs.findIndex(s => sameTitle(s?.title, sub))
  if (at < 0) throw new Error('that subtask isn’t there any more')
  const want = e.kind === 'sub-done'
  return (subs[at]!.done === true) === want ? null : { subtasks: subs.map((s, i) => (i === at ? { ...s, done: want } : s)) }
}

const slugOf = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '')

// One change, written. Resolves with a new todo's number.
export async function saveToBoard($: EngineInterface, b: Board, e: Errand, num: string | undefined): Promise<string | undefined> {
  const write = (op: Record<string, unknown>) => call($, 'db_write', { slug: b.artifact, ops: [op] })
  const attempt = async (): Promise<string | undefined> => {
    if (e.kind === 'add') {
      // Numbers are never used twice, so the next is after the highest of
      // all, done ones too; the feed lists only some.
      const [last] = await query($, b, { orderBy: '-num', limit: 1 })
      const next = (typeof last?.data.num === 'number' ? last.data.num : 0) + 1
      // No version: refused if that document exists.
      await write({
        op: 'set',
        path: `${b.collection}/${next}-${slugOf(e.title) || 'todo'}`,
        data: { title: e.title, num: next, order: next, status: 'todo', done: false, doneAt: null, due: null, priority: null, owners: [b.me], group: 'Other', subtasks: [], agents: [], source: 'pane', createdAt: dayOf(e.at), ...(e.link ? { link: e.link } : {}) },
      })
      return String(next)
    }
    const n = Number(num)
    const [doc] = Number.isInteger(n) && n > 0 ? await query($, b, { where: [{ field: 'num', op: '==', value: n }], limit: 1 }) : []
    if (e.kind === 'delete') {
      if (doc) await write({ op: 'delete', path: `${b.collection}/${doc.id}`, ifVersion: doc.version })
      return undefined
    }
    if (!doc) throw new Error('it isn’t on the board any more')
    const data = fieldsOf(e, doc.data, Date.now())
    if (data) await write({ op: 'update', path: `${b.collection}/${doc.id}`, ifVersion: doc.version, data })
    return undefined
  }
  try {
    return await attempt()
  } catch (err) {
    // Changed since it was read: read again and write once more.
    if (!/version|exist|conflict|changed/i.test(err instanceof Error ? err.message : '')) throw err
    return await attempt()
  }
}
