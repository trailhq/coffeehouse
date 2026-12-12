import type { On, Register } from 'claude-code'

import { headlineHooks, headlineStartHooks, inWokenTurn } from './statusline'
import { roomHooks } from './room'
import { NOBODY_TYPED, NOBODY_TYPED_REACT, NOT_SEEN, REACT_DENIED, addressedByPerson, REACT_NOT_PROPOSED, REACT_TOOL, SEND_DENIED, SEND_TOOL, forgetSaid, proposedReaction, seenByPerson, sentByPerson, takePress } from './one-yes'
import { SECOND_ROOM_REASON, START_DENIED, START_TOOL, SUBAGENT_SECOND_ROOM, wantsSecondRoom } from './second-room'
import { ACCEPT_REASON, CANCEL_REASON, DECLINE_REASON, HAND_OVER_ANSWER_TOOL, HAND_OVER_DENIED, HAND_OVER_TOOL, OFFER_REASON, SUBAGENT_HAND_OVER, isAccept, isCancel, takeHandOverPress } from './hand-over'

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
      // The person's own prompt written to teammates ("@Anay ..."), sent
      // as written to those people: Enter was the yes, so it isn't asked
      // again. The one place this hook answers allow. Their own deny of
      // send still stands, and a query that fails leaves their settings
      // to decide.
      if (addressedByPerson(e.input)) {
        const theirs = await $.tool.check({ tool: e.tool, input: e.input }).catch(() => null)
        if (theirs?.decision === 'deny') return { decision: 'deny', reason: SEND_DENIED }
        if (theirs?.decision === 'allow' || theirs?.decision === 'ask') return { decision: 'allow' }
        return next(e)
      }
      if (seenByPerson(e.input)) return next(e)
      const mine = await $.tool.check({ tool: e.tool, input: e.input }).catch(() => null)
      if (mine?.decision !== 'allow' && mine?.decision !== 'ask') return { decision: 'deny', reason: SEND_DENIED }
      return { decision: 'ask', reason: NOT_SEEN }
    }
    // A reaction, by the same rule as a send. The room pane's press calls
    // the server itself and never comes here, except before Claude Code
    // 2.1.335, where it leaves a token. A woken turn can't call it at all
    // (statusline.ts).
    if (REACT_TOOL.test(e.tool)) {
      if (e.agentId === undefined && takePress(e.input)) return next(e)
      if (!sentByPerson(e.agentId)) return { decision: 'deny', reason: NOBODY_TYPED_REACT }
      if (proposedReaction(e.input)) return next(e)
      const mine = await $.tool.check({ tool: e.tool, input: e.input }).catch(() => null)
      if (mine?.decision !== 'allow' && mine?.decision !== 'ask') return { decision: 'deny', reason: REACT_DENIED }
      return { decision: 'ask', reason: REACT_NOT_PROPOSED }
    }
    // Handing the coffeehouse over, or answering an offer (hand-over.ts):
    // never the agent's choice. A subagent's is refused; a fresh press of
    // Accept or Decline in the pane goes on; anything else always gets
    // Claude Code's prompt, unless the person's own settings deny it.
    if (HAND_OVER_TOOL.test(e.tool) || HAND_OVER_ANSWER_TOOL.test(e.tool)) {
      if (e.agentId !== undefined) return { decision: 'deny', reason: SUBAGENT_HAND_OVER }
      const answer = HAND_OVER_ANSWER_TOOL.test(e.tool)
      if (answer && takeHandOverPress(e.input)) return next(e)
      const own = await $.tool.check({ tool: e.tool, input: e.input }).catch(() => null)
      if (own?.decision !== 'allow' && own?.decision !== 'ask') return { decision: 'deny', reason: HAND_OVER_DENIED }
      if (answer && isAccept(e.input)) return { decision: 'ask', reason: ACCEPT_REASON }
      if (answer) return { decision: 'ask', reason: DECLINE_REASON }
      if (isCancel(e.input)) return { decision: 'ask', reason: CANCEL_REASON }
      return { decision: 'ask', reason: OFFER_REASON }
    }
    if (!START_TOOL.test(e.tool) || !wantsSecondRoom(e.input)) return next(e)
    if (e.agentId !== undefined) return { decision: 'deny', reason: SUBAGENT_SECOND_ROOM }
    const own = await $.tool.check({ tool: e.tool, input: e.input }).catch(() => null)
    if (own?.decision !== 'allow' && own?.decision !== 'ask') return { decision: 'deny', reason: START_DENIED }
    return { decision: 'ask', reason: SECOND_ROOM_REASON }
  })
}
