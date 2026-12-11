// The room as the room pane reads it (check-inbox.mjs status and history),
// for the café's two views: serve.mjs, the page in a browser, and pane.mjs,
// the café inside Claude Code. One read is reused for a few seconds, so
// several viewers cost one.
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

// A reader of the room in `dir`: call it for { status, history }.
export function roomReader(dir) {
  let cached = null
  let at = 0
  let pending = null
  return function roomNow() {
    if (cached && Date.now() - at < FRESH_MS) return Promise.resolve(cached)
    pending ??= Promise.all([run(dir, 'status'), run(dir, 'history')]).then(([status, history]) => {
      cached = { status, history: history?.messages ?? [] }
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
