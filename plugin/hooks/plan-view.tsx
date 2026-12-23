// The floor plan (plan-scene.ts) and the presses under it, as a terminal
// pane draws them. One place for both screens that show the room: Start
// (house-setup.tsx) and a coffeehouse of one (house-screens.tsx).
import type { RenderElement } from 'claude-code'

import type { El } from './house-model'
import { PLAN_COLUMNS } from './plan-scene'
import type { PlanRun } from './plan-scene'

// The room: a line of text a row, each run in its own colours. A row is
// never wrapped: a pane too narrow for the plan doesn't draw it at all.
export function planView(el: El, key: string, rows: readonly PlanRun[][]): RenderElement {
  const { Box, Text } = el
  return (
    <Box key={key} flexDirection="column" flexShrink={0}>
      {rows.map((row, i) => (
        <Text key={`${key}-row-${i}`} wrap="clip">
          {row.map((run, j) => (
            <Text
              key={`${key}-run-${i}-${j}`}
              {...(run.theme ? { color: run.theme } : run.color ? { color: run.color } : {})}
              {...(run.backgroundColor ? { backgroundColor: run.backgroundColor } : {})}
              {...(run.bold ? { bold: true } : {})}
              {...(run.dim ? { dimColor: true } : {})}
            >
              {run.text}
            </Text>
          ))}
        </Text>
      ))}
    </Box>
  )
}

// Where the words under the room go: inside its walls, from two cells in to
// the right wall. Every screen that draws the room keeps its words, presses
// and notes on this one edge and wraps them before the right wall.
// `planEdgeLeft`: the edge alone, for a line that may run past the wall
// (the keyboard hint) rather than be cut.
export const PLAN_EDGE = 2
export const planEdge = (drawn: boolean) => (drawn ? { paddingLeft: PLAN_EDGE, width: PLAN_COLUMNS - 2 } : {})
export const planEdgeLeft = (drawn: boolean) => (drawn ? { paddingLeft: PLAN_EDGE } : {})

// A press drawn as the design has it: on the screen's left edge and as wide
// as the room's inside, its words where the screen's text starts and the
// key that presses it at the right. The terminal inverts the press the keyboard is on, which
// makes its line a bar. `main`: the screen's one main press, in the accent
// colour with `▸` on the edge before its words and Enter's mark; any other is plain,
// with `mark`, the key that presses it, quiet at the right. The key is
// heard by a `ui.key` hook (house.tsx), not the Button's own `hotkey`,
// which the engine draws its own way, before the label (`i: label`).
export type PlanPress = { key: string; label: string; words?: string; onPress: (e: never) => void; main?: boolean; mark?: string; autoFocus?: boolean }
export function planPress(el: El, columns: number | undefined, p: PlanPress): RenderElement {
  const { Box, Text, Button } = el
  const width = Math.max(24, Math.min(PLAN_COLUMNS - 2 - PLAN_EDGE, (columns ?? PLAN_COLUMNS) - 2))
  const words = p.words ?? p.label
  const lead = p.main ? '▸ ' : ''
  const mark = p.main ? '⏎' : (p.mark ?? '')
  // The blank cells between the words and the mark.
  const gap = ' '.repeat(Math.max(1, width - lead.length - words.length - mark.length - 1))
  const ink = p.main ? { color: 'claude' as const, bold: true as const } : {}
  return (
    <Box key={`${p.key}-at`} flexDirection="row">
      <Button key={p.key} label={p.label} plain {...(p.autoFocus ? { autoFocus: true as const } : {})} onPress={p.onPress as never}>
        <Text {...ink}>{lead}</Text>
        <Text {...ink}>{words}</Text>
        {p.main ? <Text {...ink}>{`${gap}${mark} `}</Text> : <Text dimColor>{`${gap}${mark} `}</Text>}
      </Button>
    </Box>
  )
}
