import type { Hooks } from './register'
import { coffeehouseTool } from './tool-names'

// A second room in a repo that already has one splits the team, so it takes
// two yeses: the agent's question (start lists the room the repo has and
// offers to join it), then this prompt, which the person answers and the
// agent can't. start with `separate: true` always asks, even when the
// person allowed every Coffeehouse tool; a subagent's is refused outright.
export const START_TOOL = coffeehouseTool('start')
export const SECOND_ROOM_REASON = "A second room splits the team: people in this repo's room won't see this one. Start it anyway?"

export const secondRoomHooks: Hooks = on => {
  on('tool.check', { tool: START_TOOL }, async ($, e, next) => {
    const verdict = await next(e)
    if ((e.input as { separate?: unknown } | undefined)?.separate !== true) return verdict
    if (verdict.decision === 'deny') return verdict
    if (e.agentId !== undefined) return { decision: 'deny', reason: 'A subagent can\'t start a second room; ask the person in the main session.' }
    return { decision: 'ask', reason: SECOND_ROOM_REASON }
  })
}
