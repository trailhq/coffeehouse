import type { EngineInterface } from 'claude-code'

import type { Hooks } from './register'
import { noNodeIn } from './node'
import { sentByPerson } from './one-yes'

// Coffeehouse is now part of Trail. Once per computer, after the first turn
// the person typed in a session is answered, this asks whether to move, and
// on a yes installs Trail and turns Coffeehouse off
// (server/src/move-to-trail.mjs). Any other answer, closing the question
// included, leaves everything as it is and is never asked again;
// /move-to-trail does it whenever they like.
//
// After a turn and not at the session's start: only a typed prompt says that
// someone is there to answer (a schedule or another agent starts sessions
// too), and it holds nothing of theirs up.

export const MOVE_COMMAND = 'move-to-trail'
export const MOVE = 'Move to Trail'
export const STAY = 'Stay on Coffeehouse'
export const MOVE_QUESTION = [
  'Coffeehouse is now part of Trail.',
  'Trail has the same rooms, and adds todos, decisions and session sharing. Your rooms, names and settings come along, and teammates still on Coffeehouse stay in the same rooms as you.',
  `Moving installs Trail with npm and turns Coffeehouse off in Claude Code. You can turn it back on. You won't be asked again: /${MOVE_COMMAND} does it later.`,
  'Move to Trail?',
].join('\n\n')
export const MOVING = 'Moving to Trail. This can take a minute; you can keep working.'
export const OFF_HERE = "You moved to Trail, and this repo's settings still turned Coffeehouse on. It's off for you here now: type /reload-plugins to switch this session (in the desktop app, open a new session)."

// npm's download and Claude Code's own commands, with room to spare: the
// script limits each of them itself.
const MOVE_MS = 9 * 60_000
const CHECK_MS = 90_000

type Step = { ask?: boolean; off?: boolean; ok?: boolean; said?: string }

async function step($: EngineInterface, name: 'check' | 'release' | 'move'): Promise<Step> {
  // Claude Code's own path, which only the hooks' environment has: with the
  // desktop app alone there is no `claude` on PATH.
  let own: string | undefined
  try {
    own = (await $.process.hookEnv()).CLAUDE_CODE_EXECPATH
  } catch {
    // 2.1.325 throws on the call: then `claude` has to be on PATH.
  }
  const init = { env: { CLAUDE_PROJECT_DIR: await $.session.cwd(), ...(own ? { CLAUDE_CODE_EXECPATH: own } : {}) }, timeoutMs: name === 'move' ? MOVE_MS : CHECK_MS }
  const args = [`${$.plugin.root}/hooks/move-to-trail.mjs`, name]
  let ran
  try {
    ran = await $.process.run(['sh', `${$.plugin.root}/scripts/node.sh`, ...args], init)
  } catch (err) {
    if (!/ENOENT/.test(err instanceof Error ? err.message : String(err))) throw err
    ran = await $.process.run(['node', ...args], init)
  }
  const noNode = noNodeIn(ran)
  if (noNode) throw noNode
  if (ran.exitCode !== 0) throw new Error(ran.stderr.trim() || `move-to-trail ${name} exited ${ran.exitCode}`)
  return JSON.parse(ran.stdout) as Step
}

async function move($: EngineInterface): Promise<string> {
  try {
    return (await step($, 'move')).said ?? ''
  } catch (err) {
    return `The move to Trail stopped: ${err instanceof Error ? err.message : String(err)}\nTo try again: /${MOVE_COMMAND}`
  }
}

// Whether the question failed because it can't be drawn here, and not
// because the person closed it (as in statusline.ts).
const cantAsk = (err: unknown) => /not a function|not supported|unavailable|-p run|no surface|nobody/i.test(err instanceof Error ? err.message : String(err))

async function offer($: EngineInterface): Promise<void> {
  // Someone typing their next prompt would answer it by accident.
  if ((await $.prompt.read()).text.trim() !== '') return
  checked = true
  const { ask, off } = await step($, 'check')
  if (off) $.ui.log(OFF_HERE)
  if (!ask) return
  let said: string
  try {
    said = await $.ui.ask(MOVE_QUESTION, { options: [MOVE, STAY], header: 'Coffeehouse' })
  } catch (err) {
    if (cantAsk(err)) await step($, 'release')
    return
  }
  if (said !== MOVE) return
  $.ui.toast(MOVING, { timeoutMs: 8000 })
  $.ui.log(await move($))
}

// Looked at once per session.
let checked = false

export const moveToTrailHooks: Hooks = on => {
  checked = false

  // A matcher of its own that every start meets: a module may hook an event
  // once per matcher. A name already taken only loses the command.
  on('session.start', { cwd: /$|^/ }, async ($, e, next) => {
    const started = await next(e)
    await $.command.register({ name: MOVE_COMMAND, description: 'Move from Coffeehouse to Trail, which it is now part of: installs Trail and turns Coffeehouse off' }).catch(() => undefined)
    return started
  })

  // Typing it is the yes.
  on('command.run', { command: MOVE_COMMAND }, async $ => {
    $.ui.toast(MOVING, { timeoutMs: 8000 })
    return { text: await move($) }
  })

  on('turn.complete', { reason: 'answer' }, async ($, e, next) => {
    const done = await next(e)
    if (!checked && sentByPerson(e.agentId)) void offer($).catch(err => $.ui.log(`the offer to move to Trail failed: ${err instanceof Error ? err.message : String(err)}`, { to: 'debug' }))
    return done
  })
}
