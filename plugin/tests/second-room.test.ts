import { expect, test } from 'claude-code/testing'

const START = 'mcp__plugin_coffeehouse_coffeehouse__pair_start'

// The engine beneath the plugin, with pair_start allowed outright, as a
// person who allowed every Coffeehouse tool has it.
function engine(on: any) {
  on('tool.check', () => ({ decision: 'allow', reason: 'allowed by settings' }))
}

async function check($: any, input: object, agentId?: string) {
  return $.tool.check({ tool: START, input, tool_use_id: 'tu1', ...(agentId ? { agentId } : {}) })
}

test('pair_start separate:true always asks, even when the tool is allowed', async ($, on) => {
  engine(on)
  const verdict = await check($, { name: 'Anay', visibility: 'public', separate: true, purpose: 'design review' })
  expect(verdict.decision).toBe('ask')
  expect(verdict.reason).toBe("A second room splits the team: people in this repo's room won't see this one. Start it anyway?")
})

test("a subagent's separate start is denied", async ($, on) => {
  engine(on)
  expect((await check($, { name: 'Anay', visibility: 'public', separate: true, purpose: 'x' }, 'agent-1')).decision).toBe('deny')
})

test('pair_start without separate is untouched', async ($, on) => {
  engine(on)
  expect((await check($, { name: 'Anay', visibility: 'public' })).decision).toBe('allow')
})
