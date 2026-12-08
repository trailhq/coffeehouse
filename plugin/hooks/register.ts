import type { On, Register } from 'claude-code'

import { headlineHooks, inWokenTurn, startHeadline } from './statusline'
import { roomHooks, startRoom } from './room'
import { NO_CHAT_YES, SEND_TOOL, forgetSaid, saidYesInChat } from './one-yes'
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
  // Every send needs the person's yes in the chat (design principle 3), and
  // Coffeehouse enforces it: a send without one is refused. With one, the
  // check goes on to the person's own settings, which ask again by default,
  // or not once they've chosen "always allow" for the send tool. No setting
  // or permission mode can skip the chat yes, and nothing here answers allow.
  // A turn Coffeehouse started for a message is held by its own gate
  // (statusline.ts); anything else is left to the person's settings.
  //
  // A second room in a repo that has one always gets Claude Code's prompt
  // (second-room.ts), even where the person allowed start. Their own deny of
  // start still stands: the query asks the session's own verdict (their rules
  // and mode, this hook skipped) and only picks which fixed answer to give.
  // A query that fails refuses. Any other start goes on to their settings.
  on('tool.check', async ($, e, next) => {
    if (SEND_TOOL.test(e.tool)) {
      if (inWokenTurn() || saidYesInChat(e.input, e.agentId)) return next(e)
      return { decision: 'deny', reason: NO_CHAT_YES }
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
