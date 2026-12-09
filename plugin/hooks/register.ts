import type { On, Register } from 'claude-code'

import { headlineHooks, inWokenTurn, startHeadline } from './statusline'
import { roomHooks, startRoom } from './room'
import { NOBODY_TYPED, NOT_SEEN, SEND_DENIED, SEND_TOOL, forgetSaid, seenByPerson, sentByPerson } from './one-yes'
import { SECOND_ROOM_REASON, START_DENIED, START_TOOL, SUBAGENT_SECOND_ROOM, wantsSecondRoom } from './second-room'

export type Hooks = (on: On) => void

// Coffeehouse's one hooks module: a plugin names one, and it may hook
// session.start once. Each feature adds its own hooks and has a start of its
// own; the headline above the prompt starts first, then the room pane, and
// neither's failure stops the other. One yes (one-yes.ts) has no start.
export const register: Register = on => {
  headlineHooks(on)
  roomHooks(on)
  forgetSaid()

  // One permission hook, since a module may register tool.check only once
  // without a matcher and the directory wants none.
  //
  // A send (design principle 3; one-yes.ts). With nobody there, a
  // subagent's or one in a turn nobody typed, it is refused, in every
  // permission mode. Words the person has seen, typed by them in this turn
  // or shown as a draft before they typed, go on to their own settings.
  // Words they haven't seen always get Claude Code's prompt, which shows
  // them, whatever the settings or mode; their own deny of send still
  // stands, found as for a second room below. Nothing here answers allow. A
  // turn Coffeehouse started for a message is held by its own gate
  // (statusline.ts).
  //
  // A second room in a repo that has one always gets Claude Code's prompt
  // (second-room.ts), even where the person allowed start. Their own deny of
  // start still stands: the query asks the session's own verdict (their rules
  // and mode, this hook skipped) and only picks which fixed answer to give.
  // A query that fails refuses. Any other start goes on to their settings.
  on('tool.check', async ($, e, next) => {
    if (SEND_TOOL.test(e.tool)) {
      if (inWokenTurn()) return next(e)
      if (!sentByPerson(e.agentId)) return { decision: 'deny', reason: NOBODY_TYPED }
      if (seenByPerson(e.input)) return next(e)
      const mine = await $.tool.check({ tool: e.tool, input: e.input }).catch(() => null)
      if (mine?.decision !== 'allow' && mine?.decision !== 'ask') return { decision: 'deny', reason: SEND_DENIED }
      return { decision: 'ask', reason: NOT_SEEN }
    }
    if (!START_TOOL.test(e.tool) || !wantsSecondRoom(e.input)) return next(e)
    if (e.agentId !== undefined) return { decision: 'deny', reason: SUBAGENT_SECOND_ROOM }
    const own = await $.tool.check({ tool: e.tool, input: e.input }).catch(() => null)
    if (own?.decision !== 'allow' && own?.decision !== 'ask') return { decision: 'deny', reason: START_DENIED }
    return { decision: 'ask', reason: SECOND_ROOM_REASON }
  })
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await startHeadline($, e).catch(() => undefined)
    await startRoom($).catch(() => undefined)
    return started
  })
}
