// The café in a terminal, as a floor plan: the room seen from above, drawn
// with characters a terminal already has (half blocks for walls and table
// edges, shapes for cups, stools and plants), each one cell wide. Made for
// the terminal, not a picture shrunk onto it: it is sharp at any font size
// and reads as text with colour off.
//
// The design is Vidushi's ("Coffeehouse terminal start screen", F1 to F4).
// This file draws F1, the room just after an install (tables set, nobody
// in), and F2, the room once you have opened it: you, by the first table.
// The later moments seat more people in the same room: a teammate (two),
// and up to six at the tables with the rest at the counter (group).
//
// Colour: the room has a floor of its own, so what stands on it is drawn in
// the design's exact colours and looks the same in a light terminal and a
// dark one. What is outside the room (the name, the rule) is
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

// A teammate, in a colour of their own: the first in the first colour, and
// so on round. One colour for a person everywhere the room draws them.
export const PLAN_MATES = ['#7DCFC6', '#E7C76A', '#B39DDB', '#8AB4F8', '#A5D6A7'] as const
export const PLAN_MATE = PLAN_MATES[0]
export const planMateColor = (i: number): string => PLAN_MATES[i % PLAN_MATES.length]!
const MATE = PLAN_MATE
const MATE_HAIR = '#4A4038'

// `empty`: nobody in. `alone`: you, and nobody else yet. `seat`: a teammate
// is in and a seat is saved for you (you hold an invite). `two`: you and a
// teammate, whichever of you came in last. `group`: you and two or more.
export type PlanScene = 'empty' | 'alone' | 'seat' | 'two' | 'group'
// `mate`: the teammate's name, under them. `floor`: the line on the floor,
// where the scene's own doesn't say it (who just came in). `people`: in a
// group, the teammates in the order they are seated.
export type PlanOptions = { mate?: string; floor?: string; people?: readonly string[] }

// A group's seats: you at table 1's lower stool, and the teammates in
// order at table 2's lower stool, then the ends of table 1 and table 2.
// Six in all; anyone after stands at the counter, four of them drawn and
// the rest counted on a tag. The room is never taller for more people.
export const PLAN_SEATS = 6
const AT_COUNTER = 4
// The longest name drawn under someone, in cells; a longer one is cut.
const NAME_CELLS = 12

// What the room says of itself, at the top right and on its floor.
const SAYS: Record<PlanScene, { state: string; floor: string }> = {
  empty: { state: 'not open yet', floor: 'nobody here yet' },
  alone: { state: '1 person', floor: 'table 2 is free' },
  // A seat: an invite doesn't say who sent it or who is in, so the room
  // claims no count and names nobody until it is used.
  seat: { state: '', floor: 'your seat is saved' },
  two: { state: '2 people', floor: '' },
  group: { state: '', floor: '' },
}

const centred = (said: string, color: string): PlanRun[] => {
  const words = said.length > INSIDE - 2 ? `${said.slice(0, INSIDE - 3)}…` : said
  const left = Math.ceil((INSIDE - words.length) / 2)
  return [floor(left), on(words, color), floor(INSIDE - words.length - left)]
}

// The room as rows of runs, top first: the name and the room's state, a
// rule, and the room, a gap in its bottom wall for the door.
export function planRows(scene: PlanScene = 'empty', opts: PlanOptions = {}): PlanRun[][] {
  const group = scene === 'group' ? [...(opts.people ?? [])] : []
  const says = { ...SAYS[scene], ...(scene === 'group' ? { state: `${group.length + 1} people` } : {}), ...(opts.floor ? { floor: opts.floor } : {}) }
  // Someone on a stool at a table's end, or standing at the counter: a face
  // in three cells, on their colour.
  const sitting = (color: string): PlanRun => ({ text: '• •', color: FACE_INK, backgroundColor: color, bold: true })
  const at = (i: number): PlanRun | null => (i < group.length ? sitting(planMateColor(i)) : null)
  // The ends of the tables, left to right: table 1's two, then table 2's.
  const ends = [at(1), at(2), at(3), at(4)]
  // At the counter, in the row in front of it.
  const standing = group.slice(PLAN_SEATS - 1)
  const counterRow = (): PlanRun[] => {
    if (!standing.length) return row(floor(INSIDE))
    const runs: PlanRun[] = [floor(2)]
    let used = 2
    standing.slice(0, AT_COUNTER).forEach((_, k) => {
      runs.push(sitting(planMateColor(PLAN_SEATS - 1 + k)), floor(1))
      used += 4
    })
    const more = standing.length - AT_COUNTER
    if (more > 0) {
      const tag = `+${more}`
      runs.push(on(tag, QUIET))
      used += tag.length
    }
    runs.push(floor(INSIDE - used))
    return row(...runs)
  }
  // The stool below each table, or who has it: five cells, the stool or the
  // person in the middle three.
  const seatOf = (who: 'you' | 'mate' | null): [PlanRun[], PlanRun[]] =>
    who
      ? [
          [on('▐', who === 'you' ? HAIR : MATE_HAIR), { text: '• •', color: FACE_INK, backgroundColor: SKIN, bold: true }, on('▌', who === 'you' ? HAIR : MATE_HAIR)],
          [on('▐███▌', who === 'you' ? YOU : MATE)],
        ]
      : [[floor(1), stool(), floor(1)], [floor(5)]]
  const left = seatOf(scene === 'alone' || scene === 'two' || scene === 'group' ? 'you' : scene === 'seat' ? 'mate' : null)
  const right = seatOf(scene === 'two' || (scene === 'group' && group.length > 0) ? 'mate' : null)
  // What is written under each: centred on its seat, kept inside the walls.
  const under = (words: string, centre: number, color: string): { at: number; text: string; color: string } | null => {
    const text = words.length > NAME_CELLS ? `${words.slice(0, NAME_CELLS - 1)}…` : words
    if (!text) return null
    return { at: Math.max(1, Math.min(INSIDE - 1 - text.length, centre - Math.floor(text.length / 2))), text, color }
  }
  const mate = (opts.mate ?? '').trim() || (scene === 'seat' ? '' : 'your teammate')
  // A group's names are under the room (planNames), one line for everyone.
  const names = [
    scene === 'alone' || scene === 'two' ? under('you', 11, YOU) : scene === 'seat' && mate ? under(mate, 11, MATE) : null,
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
    row(floor(1), { text: ' ▣ ▣  ◘ ◘ ◘         ', color: COUNTER_INK, backgroundColor: COUNTER, bold: true }, floor(2), plant(), floor(26)),
    counterRow(),
    row(floor(INSIDE)),
    row(floor(INSIDE)),
    row(floor(INSIDE)),
    // Two tables, a stool at each end and one below.
    row(floor(7), on('▄'.repeat(9), TABLE), floor(19), on('▄'.repeat(9), TABLE), floor(6)),
    row(floor(2), ends[0] ?? stool(), floor(2), table(), floor(2), ends[1] ?? stool(), floor(9), ends[2] ?? stool(), floor(2), table(), floor(2), ends[3] ?? stool(), floor(1)),
    row(floor(7), on('▀'.repeat(9), TABLE), floor(19), on('▀'.repeat(9), TABLE), floor(6)),
    row(floor(INSIDE)),
    // The stool below each table, or who has it, and their names.
    row(floor(9), ...left[0], floor(23), ...right[0], floor(8)),
    row(floor(9), ...left[1], floor(23), ...right[1], floor(8)),
    row(...nameRow()),
    // What the room says, a row above the plants in its corners.
    row(...centred(says.floor, QUIET)),
    row(floor(1), plant(), floor(46), plant(), floor(1)),
    // The bottom wall, with the gap of the door in it.
    [{ text: ' ' }, { text: `▙${'▄'.repeat(22)}▟`, color: WALL }, { text: ' '.repeat(4) }, { text: `▙${'▄'.repeat(22)}▟`, color: WALL }],
  ]
}

// The room in words, for a test or a reader of the code: its rows as plain
// text, colour left out.
export const planText = (scene: PlanScene = 'empty', opts: PlanOptions = {}): string[] => planRows(scene, opts).map(r => r.map(x => x.text).join(''))

// Under a group's room: everyone in it, you first, each name in the colour
// they are drawn in, on the screen's edge (plan-view.tsx's PLAN_EDGE). What
// doesn't fit in the room's width is counted (`+3`).
export function planNames(people: readonly string[], cells = INSIDE): PlanRun[] {
  const runs: PlanRun[] = [{ text: '  ' }, { text: 'you', color: YOU }]
  let used = 2 + 3
  for (let i = 0; i < people.length; i++) {
    const name = people[i]!.length > NAME_CELLS ? `${people[i]!.slice(0, NAME_CELLS - 1)}…` : people[i]!
    const left = people.length - i
    const tag = left > 1 ? `  +${left - 1}` : ''
    if (used + 2 + name.length + tag.length > cells + 2) {
      runs.push({ text: `  +${left}`, dim: true })
      return runs
    }
    runs.push({ text: '  ' }, { text: name, color: planMateColor(i) })
    used += 2 + name.length
  }
  return runs
}
