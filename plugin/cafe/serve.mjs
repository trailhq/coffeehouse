#!/usr/bin/env node
// The café view: the room drawn as a little coffeehouse, served on this
// machine only. It reads the room the way the room pane does
// (check-inbox.mjs status and history, every few seconds) and serves the
// page that draws it. The room pane is unchanged; this is a second way to
// look at the same room.
//
//   node plugin/cafe/serve.mjs [--dir <a folder in the room>] [--port 4317]
//                              [--key <secret>] [--parent <pid>]
//
// The room pane's Café button starts it with --port 0 (any free port), a
// --key only the page it opens knows, so another program on this machine
// can't read the room from it, and --parent, the Claude Code process: it
// stops when that does. It prints the address to open on its first line.
import http from 'node:http'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { exitWithParent, roomReader } from './room-data.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
function option(name, fallback) {
  const i = process.argv.indexOf(name)
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}
const dir = path.resolve(option('--dir', process.cwd()))
const wanted = Number(option('--port', 4317))
const key = option('--key', '')
const parent = Number(option('--parent', 0))
const FILES = Object.fromEntries(['sprites.js', 'props.js', 'decor.js', 'world.js', 'path.js', 'actors.js', 'text.js', 'ui.js', 'model.js', 'cafe.js'].map((f) => [`/${f}`, f]))
FILES['/'] = FILES['/index.html'] = 'index.html'
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8' }

const roomNow = roomReader(dir)

// Only pages this server served may read the room: a request naming any
// other host (a site that rebinds its name to this machine) is refused, and
// with a key, so is one that doesn't bring it.
let HOSTS = new Set()

const server = http
  .createServer(async (req, res) => {
    if (!HOSTS.has(req.headers.host ?? '')) {
      res.writeHead(403).end()
      return
    }
    const url = new URL(req.url ?? '/', 'http://localhost')
    if (url.pathname === '/api/room') {
      if (key && url.searchParams.get('key') !== key) {
        res.writeHead(403).end()
        return
      }
      const body = JSON.stringify(await roomNow())
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      res.end(body)
      return
    }
    const file = FILES[url.pathname]
    if (!file) {
      res.writeHead(404).end()
      return
    }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)], 'cache-control': 'no-store' })
    res.end(await readFile(path.join(here, file)))
  })
  .listen(wanted, '127.0.0.1', () => {
    const { port } = server.address()
    HOSTS = new Set([`127.0.0.1:${port}`, `localhost:${port}`])
    console.log(`Café view of the room in ${dir}: http://127.0.0.1:${port}/${key ? `?key=${key}` : ''}`)
  })
server.on('error', (err) => {
  console.error(`The café couldn't start: ${err.code === 'EADDRINUSE' ? `port ${wanted} is in use` : err.message}`)
  process.exit(1)
})

// Started for a session: gone when the session's Claude Code is.
exitWithParent(parent)
