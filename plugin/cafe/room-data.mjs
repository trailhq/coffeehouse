// The room as the room pane reads it (check-inbox.mjs status and history),
// for the café page that serve.mjs serves. One read is reused for a few
// seconds, so several open tabs cost one. Only what the page draws leaves
// this file (see roomForPage).
import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const script = path.resolve(here, '../hooks/check-inbox.mjs')
const FRESH_MS = 4000
const RUN_MS = 15000

function run(dir, event) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [script, event], { cwd: dir, env: { ...process.env, CLAUDE_PROJECT_DIR: dir }, stdio: ['ignore', 'pipe', 'ignore'] })
    let out = ''
    const timer = setTimeout(() => child.kill(), RUN_MS)
    child.stdout.on('data', (d) => (out += d))
    child.on('error', () => resolve(null))
    child.on('close', () => {
      clearTimeout(timer)
      try {
        resolve(JSON.parse(out))
      } catch {
        resolve(null)
      }
    })
  })
}

// What the page draws, and nothing else: the room's name and yours, who is
// in it and how they're doing, and the room's messages, which it acts out
// (model.js, apply and play). Your Needs-you list, drafted replies, wake
// rules, visibility and other rooms stay out of the page.
// look: the character someone picked in the pane's Settings, so the café
// draws the same person the pane does.
const PERSON = ['name', 'me', 'colour', 'agent', 'said', 'ago', 'look']
const MEMBER = ['name', 'me', 'state', 'look']
const MESSAGE = ['seq', 'from', 'to', 'kind', 'body', 'colour', 'agent', 'ago', 'look']
const only = (o, keys) => (o && typeof o === 'object' ? Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]])) : null)
const each = (list, keys) => (Array.isArray(list) ? list.map((o) => only(o, keys)).filter(Boolean) : [])

export function roomForPage(status, history) {
  const room = status && typeof status === 'object' && status.inRoom === true
  return {
    status: room ? { inRoom: true, name: status.name, roomName: status.roomName, members: each(status.members, MEMBER), people: each(status.people, PERSON), offline: each(status.offline, PERSON) } : { inRoom: false },
    history: room ? each(history?.messages, MESSAGE) : [],
  }
}

// A reader of the room in `dir`: call it for { status, history }, as the
// page draws them.
export function roomReader(dir) {
  let cached = null
  let at = 0
  let pending = null
  return function roomNow() {
    if (cached && Date.now() - at < FRESH_MS) return Promise.resolve(cached)
    pending ??= Promise.all([run(dir, 'status'), run(dir, 'history')]).then(([status, history]) => {
      cached = roomForPage(status, history)
      at = Date.now()
      pending = null
      return cached
    })
    return pending
  }
}

// Started for a session: gone when the session's Claude Code is.
export function exitWithParent(parent) {
  if (!(parent > 0)) return
  setInterval(() => {
    try {
      process.kill(parent, 0)
    } catch {
      process.exit(0)
    }
  }, 5000).unref()
}
