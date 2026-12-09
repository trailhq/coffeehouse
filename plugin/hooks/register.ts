import type { On, Register } from 'claude-code'

import { headlineHooks, headlineStartHooks, inWokenTurn } from './statusline'
import { roomHooks } from './room'
import { NO_CHAT_YES, NO_REACT_YES, REACT_TOOL, SEND_TOOL, forgetSaid, saidYesInChat, saidYesToReact, takePress } from './one-yes'
import { SECOND_ROOM_REASON, START_DENIED, START_TOOL, SUBAGENT_SECOND_ROOM, wantsSecondRoom } from './second-room'

export type Hooks = (on: On) => void

// Coffeehouse's one hooks module: a plugin names one. Each feature adds its
// own hooks, its start included, so each file passes $ only to its own
// functions (the plugin directory refuses $ passed to another file's).
// The headline starts first, then the room. One yes (one-yes.ts) has no start.
export const register: Register = on => {
  headlineHooks(on)
  roomHooks(on)
  headlineStartHooks(on)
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
    // A reaction too: the room pane's press calls the server itself and never
    // comes here, except before Claude Code 2.1.335, where it leaves a token; from the chat it needs a yes to the one Claude proposed. A
    // woken turn can't call it at all (statusline.ts).
    if (REACT_TOOL.test(e.tool)) {
      if (e.agentId === undefined && takePress(e.input)) return next(e)
      if (saidYesToReact(e.input, e.agentId)) return next(e)
      return { decision: 'deny', reason: NO_REACT_YES }
    }
    if (!START_TOOL.test(e.tool) || !wantsSecondRoom(e.input)) return next(e)
    if (e.agentId !== undefined) return { decision: 'deny', reason: SUBAGENT_SECOND_ROOM }
    const own = await $.tool.check({ tool: e.tool, input: e.input }).catch(() => null)
    if (own?.decision !== 'allow' && own?.decision !== 'ask') return { decision: 'deny', reason: START_DENIED }
    return { decision: 'ask', reason: SECOND_ROOM_REASON }
  })
}
