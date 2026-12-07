import type { On, Register } from 'claude-code'

import { headlineHooks, startHeadline } from './statusline'
import { roomHooks, startRoom } from './room'
import { oneYesHooks } from './one-yes'
import { secondRoomHooks } from './second-room'

export type Hooks = (on: On) => void

// Coffeehouse's one hooks module: a plugin names one, and it may hook
// session.start once. Each feature adds its own hooks and has a start of its
// own; the headline above the prompt starts first, then the room pane, and
// neither's failure stops the other. One yes (one-yes.ts) has no start.
export const register: Register = on => {
  headlineHooks(on)
  roomHooks(on)
  oneYesHooks(on)
  secondRoomHooks(on)
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await startHeadline($, e).catch(() => undefined)
    await startRoom($).catch(() => undefined)
    return started
  })
}
