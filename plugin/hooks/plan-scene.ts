// The café in a terminal, as a floor plan: the room seen from above, drawn
// with characters a terminal already has (half blocks for walls and table
// edges, shapes for cups, stools and plants), each one cell wide. Made for
// the terminal, not a picture shrunk onto it: it is sharp at any font size
// and reads as text with colour off.
//
// The design is Vidushi's ("Coffeehouse terminal start screen", F1 to F4).
// This file draws F1, the room just after an install (tables set, nobody
// in), and F2, the room once you have opened it: you, by the first table.
// The later moments (a teammate, work under way) seat more people in the
// same room.
//
// Colour: the room has a floor of its own, so what stands on it is drawn in
// the design's exact colours and looks the same in a light terminal and a
// dark one. What is outside the room (the name, the rule, the door) is
// drawn in the person's theme: `theme` names a theme colour, `dim` its
// quiet text.

// One stretch of a row in one style. `color` and `backgroundColor` are raw
// colours; `theme` a theme key the pane's Text takes as its colour.
export type PlanRun = { text: string; color?: string; backgroundColor?: string; bold?: boolean; dim?: boolean; theme?: 'claude' }

// The cells across the whole drawing, its left margin of one included, and
// the cells inside the walls.
export const PLAN_COLUMNS = 54
const INSIDE = 50

const WALL = '#6E6A63'
const FLOOR = '#211F1C'
const COUNTER = '#6A4A35'
const COUNTER_INK = '#F1E4CF'
const GLASS = '#3E6178'
const TABLE = '#A8744A'
const STOOL = '#7A6656'
const PLANT = '#7DB463'
const QUIET = '#8C8A85'
// A person, seen from above as the design draws one: a face between two
// half cells of hair, and shoulders under it. `YOU` is the person whose
// pane this is.
const SKIN = '#E9BC95'
const FACE_INK = '#2A1C14'
const HAIR = '#C27A44'
const YOU = '#E08A62'

// On the floor: a run in a colour, and bare floor.
const on = (text: string, color?: string): PlanRun => ({ text, ...(color ? { color } : {}), backgroundColor: FLOOR })
const floor = (cells: number): PlanRun => on(' '.repeat(cells))
const stool = (): PlanRun => on('▐█▌', STOOL)
const plant = (): PlanRun => on('♣', PLANT)
// A row between the side walls.
const row = (...runs: PlanRun[]): PlanRun[] => [{ text: ' ' }, { text: '▌', color: WALL }, ...runs, { text: '▐', color: WALL }]

// A teammate, in a colour of their own.
export const PLAN_MATE = '#7DCFC6'
const MATE = PLAN_MATE
const MATE_HAIR = '#4A4038'

// `empty`: nobody in. `alone`: you, and nobody else yet. `seat`: a teammate
// is in and a seat is saved for you (you hold an invite). `two`: you and a
// teammate, whichever of you came in last.
export type PlanScene = 'empty' | 'alone' | 'seat' | 'two'
// `mate`: the teammate's name, under them. `floor`: the line on the floor,
// where the scene's own doesn't say it (who just came in).
export type PlanOptions = { mate?: string; floor?: string }
// The longest name drawn under someone, in cells; a longer one is cut.
const NAME_CELLS = 12

// What the room says of itself, at the top right and on its floor.
const SAYS: Record<PlanScene, { state: string; floor: string }> = {
  empty: { state: 'empty · doors open', floor: 'nobody here yet' },
  alone: { state: '1 person', floor: 'table 2 is free' },
  seat: { state: '1 person', floor: 'your seat is saved' },
  two: { state: '2 people', floor: '' },
}

const centred = (words: string, color: string): PlanRun[] => {
  const left = Math.ceil((INSIDE - words.length) / 2)
  return [floor(left), on(words, color), floor(INSIDE - words.length - left)]
}

// The room as rows of runs, top first: the name and the room's state, a
// rule, the room, and the door under its gap in the wall.
export function planRows(scene: PlanScene = 'empty', opts: PlanOptions = {}): PlanRun[][] {
  const says = { ...SAYS[scene], ...(opts.floor ? { floor: opts.floor } : {}) }
  // The stool below each table, or who has it: five cells, the stool or the
  // person in the middle three.
  const seatOf = (who: 'you' | 'mate' | null): [PlanRun[], PlanRun[]] =>
    who
      ? [
          [on('▐', who === 'you' ? HAIR : MATE_HAIR), { text: '• •', color: FACE_INK, backgroundColor: SKIN, bold: true }, on('▌', who === 'you' ? HAIR : MATE_HAIR)],
          [on('▐███▌', who === 'you' ? YOU : MATE)],
        ]
      : [[floor(1), stool(), floor(1)], [floor(5)]]
  const left = seatOf(scene === 'alone' || scene === 'two' ? 'you' : scene === 'seat' ? 'mate' : null)
  const right = seatOf(scene === 'two' ? 'mate' : null)
  // What is written under each: centred on its seat, kept inside the walls.
  const under = (words: string, centre: number, color: string): { at: number; text: string; color: string } | null => {
    const text = words.length > NAME_CELLS ? `${words.slice(0, NAME_CELLS - 1)}…` : words
    if (!text) return null
    return { at: Math.max(1, Math.min(INSIDE - 1 - text.length, centre - Math.floor(text.length / 2))), text, color }
  }
  const mate = (opts.mate ?? '').trim() || 'your teammate'
  const names = [
    scene === 'alone' || scene === 'two' ? under('you', 11, YOU) : scene === 'seat' ? under(mate, 11, MATE) : null,
    scene === 'two' ? under(mate, 39, MATE) : scene === 'seat' ? under('your seat', 39, YOU) : null,
  ].filter((x): x is { at: number; text: string; color: string } => x !== null)
  const nameRow = (): PlanRun[] => {
    const runs: PlanRun[] = []
    let at = 0
    for (const n of names) {
      if (n.at < at) continue
      runs.push(floor(n.at - at), on(n.text, n.color))
      at = n.at + n.text.length
    }
    runs.push(floor(INSIDE - at))
    return runs.filter(r => r.text.length > 0)
  }
  const name = ' coffeehouse'
  const table = (): PlanRun => ({ text: ' '.repeat(9), backgroundColor: TABLE })
  return [
    [{ text: name, theme: 'claude' }, { text: ' '.repeat(PLAN_COLUMNS - 1 - name.length - says.state.length) }, { text: says.state, dim: true }],
    [{ text: ` ${'─'.repeat(INSIDE + 2)}`, dim: true }],
    [{ text: ' ' }, { text: `▛${'▀'.repeat(INSIDE)}▜`, color: WALL }],
    // The counter's far edge, and the windows along the back wall.
    row(floor(1), on('▄'.repeat(20), COUNTER), floor(7), on('▄'.repeat(5), GLASS), floor(1), on('▄'.repeat(5), GLASS), floor(1), on('▄'.repeat(5), GLASS), floor(1), on('▄'.repeat(4), GLASS)),
    row(floor(1), { text: ' ▣ ▣  ◘ ◘ ◘  counter', color: COUNTER_INK, backgroundColor: COUNTER, bold: true }, floor(2), plant(), floor(26)),
    row(floor(INSIDE)),
    row(floor(INSIDE)),
    row(floor(INSIDE)),
    row(floor(INSIDE)),
    // Two tables, a stool at each end and one below.
    row(floor(7), on('▄'.repeat(9), TABLE), floor(19), on('▄'.repeat(9), TABLE), floor(6)),
    row(floor(2), stool(), floor(2), table(), floor(2), stool(), floor(9), stool(), floor(2), table(), floor(2), stool(), floor(1)),
    row(floor(7), on('▀'.repeat(9), TABLE), floor(19), on('▀'.repeat(9), TABLE), floor(6)),
    row(floor(INSIDE)),
    // The stool below each table, or who has it, and their names.
    row(floor(9), ...left[0], floor(23), ...right[0], floor(8)),
    row(floor(9), ...left[1], floor(23), ...right[1], floor(8)),
    row(...nameRow()),
    row(floor(1), plant(), floor(46), plant(), floor(1)),
    row(...centred(says.floor, QUIET)),
    [{ text: ' ' }, { text: `▙${'▄'.repeat(22)}▟`, color: WALL }, { text: ' '.repeat(4) }, { text: `▙${'▄'.repeat(22)}▟`, color: WALL }],
    [{ text: ' '.repeat(23) }, { text: 'door', dim: true }],
  ]
}

// The room in words, for a test or a reader of the code: its rows as plain
// text, colour left out.
export const planText = (scene: PlanScene = 'empty', opts: PlanOptions = {}): string[] => planRows(scene, opts).map(r => r.map(x => x.text).join(''))
