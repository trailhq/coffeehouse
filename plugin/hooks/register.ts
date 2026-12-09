import type { On, Register } from 'claude-code'

import { headlineHooks, inWokenTurn, startHeadline } from './statusline'
import { roomHooks, startRoom } from './room'
import { NOBODY_TYPED, SEND_TOOL, forgetSaid, sentByPerson } from './one-yes'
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
  // A send is the person's when it is made in a turn they typed (design
  // principle 3; one-yes.ts): it goes on to their own settings, which show
  // the message and ask by default, or not once they chose "always allow"
  // for the send tool. A send with nobody there, a subagent's or one in a
  // turn nobody typed, is refused, in every permission mode. Nothing here
  // answers allow. A turn Coffeehouse started for a message is held by its
  // own gate (statusline.ts); anything else is left to the person's settings.
  //
  // A second room in a repo that has one always gets Claude Code's prompt
  // (second-room.ts), even where the person allowed start. Their own deny of
  // start still stands: the query asks the session's own verdict (their rules
  // and mode, this hook skipped) and only picks which fixed answer to give.
  // A query that fails refuses. Any other start goes on to their settings.
  on('tool.check', async ($, e, next) => {
    if (SEND_TOOL.test(e.tool)) {
      if (inWokenTurn() || sentByPerson(e.agentId)) return next(e)
      return { decision: 'deny', reason: NOBODY_TYPED }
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
