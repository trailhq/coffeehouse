// The pieces every screen of the room pane is drawn with, apart from its
// screens: a message's first line, a face, a press, a tool row, the reply
// box and a held draft. Each draws itself for the surface it is on, by what
// surface.ts says it can do (pictures, cards, the focus ring); none of
// them decides which actions there are, which their callers' models do.

import type { RenderElement, RenderNode } from 'claude-code'
import type { CharacterLook, FaceStyle, HouseReply } from '../types'
import { characterSvg } from './face-art'
import { ON_BADGE, badgeColour } from './room-scene'
import { pressedKey as rekeyed, pressing } from './pressed'
import type { Route, Screen } from './house-scene'
import { seatOf } from './house-scene'
import type { Actions, Ctx, El, Faceable, Msg } from './house-model'
import { mark } from './house-model'
import { CHIP, CLEAR, RULE, SEND, TOOL_PATHS, faceSvg, sendSvg, toolSvg } from './house-pictures'

// An action on a message or an item, as a tool row draws it: on desktop an
// icon and its name on the hover bar; in the terminal its name as a word.
export type Tool = { key: string; label: string; name: string; icon: keyof typeof TOOL_PATHS; run: () => void }

export type Kit = ReturnType<typeof kitOf>

export function kitOf(el: El, c: Ctx, act: Actions) {
  const { Box, Text, Button, Input, Svg } = el
  const { d, me, room, under } = c
  const { can, people } = d
  // Tints, rounded corners and the room a highlight reaches past what it
  // holds: the app's look. The terminal would draw a border as a frame.
  const cards = can.cards
  const Pic = can.pictures && Svg ? Svg : null
  const { narrow } = can
  const keep = (xs: (RenderNode | null | false)[]) => xs.filter((x): x is RenderNode => Boolean(x))
  // A pressed control is drawn under a new key on desktop (pressed.ts says
  // why). The terminal keeps its key: there the focus ring is the person's
  // only pointer, and a control drawn under a new key loses it, sending the
  // keyboard back to the prompt after every press.
  const pressedKey = (key: string) => (can.ring ? key : rekeyed(key))

  // ------------------------------------------------------------ pieces

  // A message's first line, the same everywhere: "From → To in #room", then
  // the time smaller, as runs of one line so all sit on the name's baseline.
  // You, when it's for you, in Claude's colour.
  // A reply in a thread keeps only who wrote it and when, as in Slack: the
  // thread already says where it is.
  // Away from its thread, a reply says it is one, in place of who it went
  // to: "Prats replied to a thread in #room". A reply is to the thread,
  // never to a person.
  // In a narrow terminal the line keeps who to whom: where and when go
  // first, before the names are cut.
  const head = (key: string, r: Route, ago: string, size?: 'footnote', reply = false, repliedTo: string | null = null) => (
    <Text key={key} wrap="truncate-end" {...(size ? { size } : {})}>
      <Text weight="semibold">{r.from}</Text>
      {reply ? null : <Text dimColor>{repliedTo ? ' replied to a thread' : ' → '}</Text>}
      {reply || repliedTo ? null : <Text weight="semibold" {...(r.toMe ? { color: 'claude' } : {})}>{r.to}</Text>}
      {reply || narrow ? null : <Text dimColor>{` in #${r.room}`}</Text>}
      {ago && !narrow ? <Text size="caption" dimColor>{`\u2002${ago}`}</Text> : null}
    </Text>
  )
  // The hover toolbar, the same on every row: floating on the row's top
  // edge, solid, an icon and its name per action, the word brighter under
  // the pointer. Its ground is the page's own (inverseText is the theme's
  // ground: white in light, black in dark) inside a thin grey line, so it
  // reads in both.
  const barItem = (key: string, label: string, name: string, icon: keyof typeof TOOL_PATHS, onPress: () => void) => (
    <Button key={pressedKey(key)} label={label} plain onPress={pressing(key, onPress)}>
      <Box key={`${key}-ground`} flexDirection="row" alignItems="center" gap="xs" paddingX={1}>
        {Pic ? <Pic source={toolSvg(icon)} alt="" width={13} height={13} /> : null}
        <Text dimColor size="footnote" hover={{ color: 'text' }}>{name}</Text>
      </Box>
    </Button>
  )
  const floatBar = (_key: string, items: readonly (RenderElement | null)[], lead?: RenderNode | null) => (
    <Box position="absolute" top={-0.5} right={1} display="none" hover={{ display: 'flex' }} flexDirection="row" alignItems="center" backgroundColor="inverseText" borderStyle="single" borderColor={RULE} paddingX="xs" height={1.6}>
      {lead ?? null}
      {items.filter((x): x is RenderElement => x !== null)}
    </Box>
  )
  // An action on a message or an item: on desktop an icon and its name on
  // the hover bar; in the terminal, which has no hover, its name as a word
  // in a row beside or under what it acts on, a Tab away. The same actions
  // under the same keys on both: whether one exists is decided here once,
  // and the surface decides only how it looks (AGENTS.md, principle 7).
  const tool = (key: string, label: string, name: string, icon: keyof typeof TOOL_PATHS, run: () => void): Tool => ({ key, label, name, icon, run })
  const toolBar = (key: string, items: readonly (Tool | null)[], lead?: RenderNode | null) =>
    floatBar(key, items.map(t => (t ? barItem(t.key, t.label, t.name, t.icon, t.run) : null)), lead)
  // The terminal's row of them: dim words that light under the focus, two
  // cells apart, kept whole while what they sit beside is cut short.
  const toolWords = (key: string, items: readonly (Tool | null)[]) => {
    const xs = items.filter((t): t is Tool => t !== null)
    if (!xs.length) return null
    return (
      <Box key={key} flexDirection="row" columnGap={2} flexShrink={0}>
        {xs.map(t => <Button key={pressedKey(t.key)} label={t.name} plain dimColor onPress={pressing(t.key, t.run)} />)}
      </Box>
    )
  }
  const small = (key: string, text: string, color?: string) => (
    <Text key={key} dimColor={!color} {...(color ? { color } : {})} size="footnote" wrap="truncate-end">
      {text}
    </Text>
  )

  // In the face style the person picked; the terminal draws initials.
  // Your own face wears the character you picked; anyone else's, theirs.
  const face = (key: string, f: Faceable, px: number, state?: string, style: FaceStyle = d.faces, chosen?: CharacterLook | null) => {
    // Yours as you pick it here; a teammate's as they picked it.
    const own = f.isAgent ? undefined : f.name === me ? (chosen ?? d.look) : (f.look ?? undefined)
    if (Pic)
      return (
        <Box key={key} flexShrink={0} alignItems="flex-start">
          <Pic source={style === 'characters' ? characterSvg(f, state, own) : faceSvg(f, state)} alt={f.name} width={px} height={px} />
        </Box>
      )
    // The initials keep their cells, as the picture does: in a row the
    // layout would take cells from them, and " BO " would wrap to B over O
    // with the name drawn across it. Cut, never wrapped.
    const m = mark(f)
    return (
      <Box key={key} flexShrink={0}>
        <Text backgroundColor={badgeColour(f.colour)} color={ON_BADGE} weight="semibold" wrap="truncate-end">
          {f.isAgent ? `[${m}]` : ` ${m} `}
        </Text>
      </Box>
    )
  }

  // A chip: filled when it's on, plain text when it's not. No frames: tone
  // and space group things, so the eye isn't sent round a dozen borders.
  // Rounded corners for anything tinted or lit on hover, on surfaces that
  // draw them; the terminal would draw the border as a frame, so none there.
  const round = cards ? { borderStyle: 'round', borderColor: CLEAR } : {}
  // One left edge for everything: text and faces start where a row's own
  // padding puts them, so a Box with no tint of its own takes the same.
  const edge = cards ? { paddingX: 'sm' as const } : {}

  // A Button inside its own keyed Box, so each lights alone under the pointer.
  // On desktop its highlight reaches a little past what it holds, which
  // stays where it was: padding inside, the same taken back outside. A
  // press that can be selected (`on` given) is a rounded pill, filled while
  // selected; its clear frame is there either way, so selecting moves
  // nothing.
  // In a terminal a Button holding a Box is a card, which the focus marks
  // only with a bar at its left, hard to see on one line; one holding words
  // is drawn inverted under the focus. So a press whose child is one line of
  // words in a Box (a tab, ?, ⚙) holds those words alone, a space apart.
  const wordsOf = (n: RenderNode): RenderNode[] | null => {
    if (!n || typeof n !== 'object' || !('type' in n) || n.type !== 'Box') return null
    const kids = (n.children ?? []).filter(c => c !== null && c !== undefined && (c as unknown) !== false)
    const line = n.props?.flexDirection === 'row' || kids.length === 1
    if (!line || !kids.length || !kids.every(c => typeof c === 'string' || (typeof c === 'object' && 'type' in c && c.type === 'Text'))) return null
    return kids.flatMap((c, i) => (i ? [' ', c] : [c]))
  }
  const bleed = (x: number, y: number) => (cards ? { out: { marginX: -x, marginY: -y }, in: { paddingX: x, paddingY: y } } : { out: {}, in: {} })
  const PRESS = bleed(0.8, 0.5)
  const ROOMY = bleed(1.3, 0.8)
  const press = (key: string, label: string, onPress: () => void, child: RenderNode, on?: boolean) => (
    <Box key={`${key}-at`} flexDirection="row" {...PRESS.out}>
      <Button key={pressedKey(key)} label={label} plain onPress={pressing(key, onPress)} hover={{ color: 'text' }}>
        {cards ? (
          <Box {...PRESS.in} {...(on === undefined ? {} : round)} {...(on ? { backgroundColor: CHIP } : {})}>
            {child}
          </Box>
        ) : (
          (wordsOf(child) ?? child)
        )}
      </Button>
    </Box>
  )

  // A count beside a name: grey, so orange is kept for what is for you.
  const count = (key: string, n: number) => <Text key={key} size="footnote" dimColor weight="semibold">{String(n)}</Text>

  // ‹ and where it goes back to: the room's name, or the screen under it.
  const backTo = (s: Screen) => (s.kind === 'room' ? `#${room}` : s.kind === 'people' ? "Who's here" : s.kind === 'person' ? s.name : s.kind === 'rooms' ? 'All rooms' : s.kind === 'houses' ? 'Your coffeehouses' : 'Back')
  const backRow = () => press('back', `Back to ${backTo(under)}`, act.back, <Text dimColor size="footnote">‹ Back</Text>)


  // A reply typed right under the message it answers, so what you reply to
  // stays in sight; Esc, Back or pressing elsewhere puts it away. The box at the foot stays for
  // the room.
  // Beside a field on desktop: the round send icon, in place of a worded
  // button, so the field takes the rest of the row. Enter sends too.
  const sendIcon = (key: string, ready: boolean, onPress: () => void) => (
    <Box key={`${key}-at`} flexShrink={0} paddingBottom="xs">
      <Button key={pressedKey(key)} label={d.sending ? 'Sending' : 'Send'} plain onPress={pressing(key, onPress)}>
        <Box flexShrink={0}>
          {Pic ? <Pic source={sendSvg(ready && !d.sending)} alt="" width={SEND} height={SEND} /> : null}
        </Box>
      </Button>
    </Box>
  )
  // A reply's box, the same under a message in the room and under a For you
  // item: the field across the whole width, send at its foot, and the face
  // of whoever it goes to at its left. Esc puts it away, as everywhere.
  const replyBox = (m: Msg, from: string) => {
    const r: HouseReply = { seq: m.seq, from: m.from, kind: m.kind }
    const answering = m.kind === 'ask'
    return (
      <Box key={`reply-${m.seq}-at`} flexDirection="row" alignItems={cards ? 'flex-end' : 'flex-start'} gap="sm" width="100%" minWidth={0} {...(cards ? {} : { paddingLeft: 4 })}>
        {/* Whose reply it is stays in sight once the placeholder is gone. */}
        {cards && Pic ? <Box key={`reply-${m.seq}-to`} flexShrink={0} paddingBottom="xs">{face(`reply-${m.seq}-face`, seatOf(people, from) ?? { name: from }, 24)}</Box> : null}
        {Input ? (
          <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
            <Input key={`reply-${m.seq}`} placeholder={answering ? `Answer ${from}` : `Reply to ${from}`} {...(d.drawnReply === null ? {} : { value: d.drawnReply })} autoFocus rows={cards ? 2 : 1} {...(Pic ? {} : { submitLabel: d.sending ? 'Sending' : 'Send' })} onInput={value => act.typeReply(value)} onSubmit={value => act.send(value, { reply: r }, 'reply')} />
          </Box>
        ) : null}
        <Box key={`reply-${m.seq}-btns`} flexDirection="row" alignItems="flex-end" gap="xs" flexShrink={0}>
          {Input && Pic ? sendIcon(`reply-${m.seq}-send`, d.hasReply, () => act.sendTyped({ reply: r }, 'reply')) : null}
        </Box>
      </Box>
    )
  }

  // A reply Claude drafted while nobody was at the keyboard, held for the
  // person: shown whole, since Send sends exactly these words, with Send,
  // Edit (the words in the reply box, to change) and Done. The same under a
  // message in the room, on a For you item and on the opened message.
  // `after`: where the ring goes once it is sent. `done`: absent where Done
  // is already beside it (an opened message's bar). `foot`: Edit fills the
  // box at the foot, which is the reply box on an opened message.
  const draftBlock = (k: string, r: HouseReply, text: string, o: { after: string; done?: () => void; onIt?: RenderNode | null; indent?: boolean; foot?: boolean }) => (
    <Box key={`${k}-drafted`} flexDirection="column" gap="sm" {...(o.indent ? { paddingLeft: 4 } : {})}>
      <Box flexDirection="column" gap="xs" {...(cards ? { backgroundColor: CHIP, paddingX: 'sm' as const, paddingY: 'sm' as const, ...round } : {})}>
        {small(`${k}-draft-h`, '✻ Your Claude’s draft', 'claude')}
        <Text wrap="wrap">{text}</Text>
      </Box>
      <Box flexDirection="row" alignItems="center" gap="sm" flexWrap="wrap">
        <Button key={pressedKey(`${k}-send`)} label="Send" variant="primary" onPress={pressing(`${k}-send`, () => act.sendDraft(r, text, o.after))} />
        <Button key={pressedKey(`${k}-edit`)} label="Edit the draft in the box" variant="secondary" onPress={pressing(`${k}-edit`, () => act.editDraft(r, text, o.after, o.foot))}>
          <Text size="footnote">Edit</Text>
        </Button>
        {o.done ? (
          <Button key={pressedKey(`${k}-done`)} label={`Done: tell ${r.from} it's done`} variant="secondary" onPress={pressing(`${k}-done`, o.done)}>
            <Text size="footnote">✓ Done</Text>
          </Button>
        ) : null}
        {o.onIt ?? null}
      </Box>
    </Box>
  )


  // A move as a row: the other person's face, their name and how long it
  // has waited, then one line. The whole row opens it; nothing else on it.
  const rowPress = (key: string, label: string, onPress: () => void, child: RenderNode, first = false) => (
    <Box key={`${key}-at`} flexDirection="column" {...PRESS.out}>
      <Button key={pressedKey(key)} label={label} plain onPress={pressing(key, onPress)} hover={{ color: 'text' }} {...(first ? { autoFocus: true as const } : {})}>
        {cards ? <Box {...PRESS.in}>{child}</Box> : child}
      </Button>
    </Box>
  )
  const sectionHead = (key: string, title: string, n: number, lit: boolean) => (
    <Box key={key} flexDirection="row" alignItems="center" gap="xs" {...edge}>
      <Text size="footnote" weight="semibold">{title}</Text>
      {n ? <Text size="footnote" weight="semibold" {...(lit ? { color: 'claude' } : { dimColor: true })}>{String(n)}</Text> : null}
    </Box>
  )

  return { Pic, keep, pressedKey, head, tool, toolBar, toolWords, small, face, round, edge, bleed, PRESS, ROOMY, press, count, backTo, backRow, sendIcon, replyBox, draftBlock, rowPress, sectionHead }
}
