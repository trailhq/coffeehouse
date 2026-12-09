import type { On, Register } from 'claude-code'

import { headlineHooks, headlineStartHooks, inWokenTurn } from './statusline'
import { roomHooks } from './room'
import { NO_CHAT_YES, SEND_TOOL, forgetSaid, saidYesInChat } from './one-yes'
import { secondRoomHooks } from './second-room'

export type Hooks = (on: On) => void

// Coffeehouse's one hooks module: a plugin names one. Each feature adds its
// own hooks, its start included, so each file passes $ only to its own
// functions (the plugin directory refuses $ passed to another file's).
// The headline starts first, then the room. One yes (one-yes.ts) has no start.
export const register: Register = on => {
  headlineHooks(on)
  roomHooks(on)
  headlineStartHooks(on)
  secondRoomHooks(on)
  forgetSaid()

  // Every send needs the person's yes in the chat (design principle 3), and
  // Coffeehouse enforces it: a send without one is refused. With one, the
  // check goes on to the person's own settings, which ask again by default,
  // or not once they've chosen "always allow" for the send tool. No setting
  // or permission mode can skip the chat yes, and nothing here answers allow.
  // A turn Coffeehouse started for a message is held by its own gate
  // (statusline.ts); anything else is left to the person's settings.
  on('tool.check', async ($, e, next) => {
    if (!SEND_TOOL.test(e.tool) || inWokenTurn()) return next(e)
    if (saidYesInChat(e.input, e.agentId)) return next(e)
    return { decision: 'deny', reason: NO_CHAT_YES }
  })
}
