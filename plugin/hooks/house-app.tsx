// The room pane in an app (the desktop app, VS Code): cards, pictures, and
// bars that show under the pointer. It draws a model from house-model.ts
// and decides only how it looks; it never adds or drops an action
// (AGENTS.md, principle 7), save where it can't draw one:
// - the claude:// link to the chat working on an item, which only the
//   desktop app opens (surface.ts's linksOpen; listed in
//   plugin/tests/surface-allowlist.ts), and
// - an item's tool bar where the app draws no pictures: a bar of icons
//   with none to show. (Today's surfaces that draw this pane all do.)

import type { RenderNode } from 'claude-code'
import type { Action, El, HomeModel, MoveItem, OpenedModel, Post, Row, RoomModel, RoomsModel } from './house-model'
import { keyOf } from './house-model'
import type { Kit } from './house-kit'
import type { DecisionsModel, QueueRow } from './house-decisions'
import { CARD, ROW_IN, RULE, TL_COL, toolSvg } from './house-pictures'
import type { Abilities } from './surface'

// Activity: who's here as a grid of faces, then For you, what you wait on,
// what went out for you, and what closed. `happening`: who's here, drawn by
// house-screens.tsx.
export function appHome(el: El, kit: Kit, can: Abilities, m: HomeModel, happening: () => RenderNode): RenderNode {
  const { Box, Text, Button } = el
  const { me, Pic, face, toolBar, rowPress, draftBlock, replyBox, moveHead, pressedKey } = kit

  // Your Claude's chat for an item, as the room's session card (#183): a
  // faint grey card with >_, what it's about and what it's doing, and ›
  // when a press opens the chat, which only the desktop app can.
  const chatCard = (chat: NonNullable<MoveItem['chat']>) => {
    const open = chat.open && can.linksOpen ? chat.open : null
    // One press for the whole card, which lightens under the pointer.
    const card = (
      <Box key={`${chat.k}-card`} flexDirection="row" alignItems="flex-start" gap={1} backgroundColor="rgba(128,128,128,0.10)" borderStyle="single" borderColor="rgba(128,128,128,0.0)" paddingX={1} paddingY="xs" {...(open ? { hover: { backgroundColor: 'rgba(128,128,128,0.16)', scope: `${chat.k}-h` } } : {})}>
        <Text dimColor>{'>_'}</Text>
        <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
          <Text wrap="truncate-end">{chat.title}</Text>
          {chat.waits ? <Text color="warning" size="footnote">{chat.doing}</Text> : <Text dimColor size="footnote">{chat.doing}</Text>}
        </Box>
        {chat.ago ? <Text dimColor size="footnote">{chat.ago}</Text> : null}
        {chat.working || chat.waits ? <Box width={2} flexShrink={0} alignItems="center">{chat.waits ? <Text color="warning">●</Text> : <Text color="claude">✻</Text>}</Box> : null}
        {open ? <Text dimColor>›</Text> : null}
      </Box>
    )
    return open ? (
      <Button key={pressedKey(open.id)} label={open.label} plain onPress={kit.pressing(open.id, open.run)}>
        {card}
      </Button>
    ) : (
      card
    )
  }

  // An item: one press for its face, its line and their words, which
  // lights under the pointer; its tools float at its top right on hover.
  const moveRow = (it: MoveItem) => {
    const { k, id, x } = it
    const tools = Pic ? toolBar(`${id}-bar`, it.tools) : null
    const row = rowPress(id, it.open.label, it.open.run, (
      <Box flexDirection="row" alignItems="flex-start" gap={1} minWidth={0}>
        <Box flexShrink={0} alignItems="flex-start">{face(`${k}-face`, it.face, 28, it.face.state)}</Box>
        <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
          {moveHead(it)}
          <Text wrap="truncate-end" dimColor={it.waiting}>{x.line}</Text>
          {it.quote ? <Text size="footnote" dimColor wrap="truncate-end">{it.quote}</Text> : null}
          {it.theirSide ? (
            <Box flexDirection="row" paddingTop="xs">
              <Box flexDirection="row" alignItems="center" gap="xs" paddingX="xs" backgroundColor="rgba(128,128,128,0.16)" minWidth={0} flexShrink={1}>
                {Pic ? <Pic source={toolSvg(it.theirSide.icon)} alt="" width={12} height={12} /> : null}
                <Text size="caption" dimColor wrap="truncate-end">{it.theirSide.text}</Text>
              </Box>
            </Box>
          ) : null}
          {/* Room for the chat's card, drawn over it below. */}
          {it.chat ? <Box height={3.7} /> : null}
        </Box>
      </Box>
    ))
    const o = it.original
    // Padded by as much as the row's hover reaches past it, so the gap
    // between items shows.
    return (
      <Box key={`${k}-hov-${keyOf(x.room ?? '')}`} position="relative" flexDirection="column" paddingY={0.5}>
        {row}
        {o ? (
          <Box key={`${k}-original`} flexDirection="column" minWidth={0} paddingLeft={4.2} paddingRight={1}>
            <Box flexDirection="row" gap={1} alignItems="center" minWidth={0}>
              <Box flexShrink={1} minWidth={0}>
                <Text wrap="truncate-end">
                  <Text color="suggestion">{'↳ '}</Text>
                  <Text dimColor>{`${o.from === me ? 'You' : o.from}: `}</Text>
                  <Text italic>{o.open ? `#${o.seq}` : (o.body.split('\n').find(l => l.trim()) ?? '')}</Text>
                </Text>
              </Box>
              <Box flexShrink={0}>
                <Button key={o.toggle.id} label={o.toggle.label} plain dimColor onPress={o.toggle.run} />
              </Box>
            </Box>
            {o.open ? (
              <Box key={`${k}-original-whole`} flexDirection="column" paddingLeft={2} backgroundColor={CARD} paddingY="xs">
                <Text dimColor wrap="wrap">{o.body}</Text>
              </Box>
            ) : null}
          </Box>
        ) : null}
        {it.chat ? (
          <Box key={`${k}-acted`} flexDirection="column" gap="xs" position="absolute" bottom={0} left={4.2} right={1}>
            {chatCard(it.chat)}
          </Box>
        ) : null}
        {tools}
        {it.held ? (
          <Box key={`${k}-held`} flexDirection="column" width="100%" minWidth={0} paddingTop="xs" paddingLeft={4.2} paddingRight={1} paddingBottom="xs">
            {draftBlock(it.held)}
          </Box>
        ) : null}
        {it.reply ? (
          <Box key={`${k}-replying`} flexDirection="column" width="100%" minWidth={0} paddingTop="sm" paddingBottom="xs" paddingLeft={4.2} paddingRight={1}>
            {replyBox(it.reply.m, it.reply.to)}
          </Box>
        ) : null}
      </Box>
    )
  }

  // The app scrolls the whole pane, so home grows as it needs.
  return (
    <Box key="moves" flexDirection="column" gap="md" flexGrow={1}>
      {kit.reconnecting(m.reconnecting)}
      {happening()}
      {/* Nobody else here and nothing for you: the open screen says it all,
          as the arrival does when the first teammate has just sat down. */}
      {m.arriving || m.joined || (m.alone && !m.yours.length) ? null : kit.forYouSection(m, moveRow)}
      {kit.waitingSection(m, moveRow)}
      {kit.sentFor(m)}
      {kit.closedFoot(m)}
    </Box>
  )
}

// The Rooms tab: a card each, the room's name with what's new at its right,
// then its newest message beside the face of who said it, or how many are in
// it. The terminal's, terminalRooms, is the same two lines without the card.
export function appRooms(el: El, kit: Kit, m: RoomsModel): RenderNode {
  const { Box, Text, Button } = el
  const { Pic, face, small, edge, round, pressedKey, pressing } = kit
  return (
    <Box key="rooms" flexDirection="column" gap="sm" flexGrow={1} minHeight={0}>
      {m.rooms.map(r => (
        <Box key={`${r.k}-at`} flexDirection="column">
          <Button key={pressedKey(r.open.id)} label={r.open.label} plain onPress={pressing(r.open.id, r.open.run)}>
            <Box flexDirection="column" gap="xs" minWidth={0} paddingX="sm" paddingY="sm" {...round} backgroundColor="rgba(128,128,128,0.06)">
              <Box flexDirection="row" alignItems="center" gap={1} minWidth={0}>
                <Text dimColor>#</Text>
                <Box flexGrow={1} flexShrink={1} minWidth={0}>
                  <Text weight="semibold" dimColor={!r.joined} wrap="truncate-end">{r.name}</Text>
                </Box>
                {r.news ? (r.news.forYou ? <Text size="footnote" color="claude" weight="semibold">{r.news.text}</Text> : <Text size="footnote" dimColor>{r.news.text}</Text>) : null}
              </Box>
              {r.said ? (
                <Box flexDirection="row" alignItems="center" gap={1} minWidth={0}>
                  {/* Who said it, as their face. */}
                  {Pic ? <Box flexShrink={0}>{face(`${r.k}-face`, r.said.face, 20)}</Box> : null}
                  <Box flexGrow={1} flexShrink={1} minWidth={0}>
                    <Text size="footnote" dimColor={!r.said.lit} maxLines={2} wrap="wrap">{r.said.text}</Text>
                  </Box>
                  {small(`${r.k}-ago`, r.said.ago)}
                </Box>
              ) : small(`${r.k}-sub`, r.sub)}
            </Box>
          </Button>
        </Box>
      ))}
      {m.newRoom ? (
        <Box key="new-room-at" flexDirection="row" paddingTop="xs" {...edge}>
          <Button key={m.newRoom.id} label={m.newRoom.label} variant="secondary" onPress={m.newRoom.run} />
        </Box>
      ) : null}
    </Box>
  )
}

// An opened message and its thread. Each message greys under the pointer,
// with its tools on a bar at its top right; the whole pane scrolls.
export function appMessage(el: El, kit: Kit, m: OpenedModel): RenderNode {
  const { Box, Markdown, Text } = el
  const { face, head, small, edge, round, toolBar, draftBlock, backRow } = kit
  const root = m.root
  if (m.gone || !root) return kit.goneMessage()
  const bar = (p: Post) =>
    p.tools
      ? toolBar(`${p.key}-bar`, p.tools, (
          <Box key={`${p.key}-bar-num`} paddingX={1}>
            <Text size="caption" dimColor>{`#${p.seq}`}</Text>
          </Box>
        ))
      : null
  // Every message keeps the same room around it, so lit or not they line up.
  const lit = (p: Post) => ({ paddingRight: 'sm' as const, paddingY: 'xs' as const, ...round, ...(p.hoverable ? { hover: { backgroundColor: CARD } } : {}) })
  return (
    <Box key="message" flexDirection="column" gap="sm" flexGrow={1} minHeight={0} {...edge} overflowY="scroll">
      {backRow()}
      <Box key="thread" flexDirection="column" gap="sm" flexGrow={1} minHeight={0}>
        <Box key="msg" flexDirection="row" alignItems="flex-start" gap={1} {...lit(root)}>
          {face('msg-face', root.face, 30)}
          <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0} gap="xs">
            {head('msg-head', root.route, root.ago)}
            <Markdown key="msg-body" text={root.body} />
            {root.waiting ? small('msg-wait', '○ No reply yet') : null}
            {root.reacted ? small('msg-react', root.reacted) : null}
            {root.held ? draftBlock(root.held) : null}
            {/* Nothing left to draw: the bar holds the rest. */}
            {root.acts ? (root.acts.main || root.acts.pr ? kit.mainActs(root.acts) : <Box key="mv-acts" />) : null}
          </Box>
          {bar(root)}
        </Box>
        {m.replies.map(r => (
          <Box key={r.key} flexDirection="row" alignItems="flex-start" gap={1} paddingLeft={4} minWidth={0} {...lit(r)}>
            {face(`${r.key}-face`, r.face, 22)}
            <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
              {head(`${r.key}-head`, r.route, r.ago, 'footnote', true)}
              <Markdown key={`${r.key}-body`} text={r.body} />
              {r.reacted ? small(`${r.key}-react`, r.reacted) : null}
            </Box>
            {bar(r)}
          </Box>
        ))}
      </Box>
    </Box>
  )
}

// A timeline row: the face, the name and the words are one press, so the
// whole message lights under the pointer; the tools float at its top right,
// in room the name keeps clear of. For you's held draft, or 👀 On it, and
// the reply box go under the words.
export function appRow(el: El, kit: Kit) {
  const { Box, Button, Text } = el
  const { Pic, face, small, toolBar, draftBlock, replyBox, pressedKey, pressing, rowWords } = kit
  return (r: Row) => {
    const { k } = r
    const onIt = r.forYou?.onIt ? small(`${k}-onit`, '👀 On it') : null
    // Where the app draws no icons, the bar has none to show: Reply, Draft
    // and Done are drawn under the row instead.
    const plain = (f: NonNullable<Row['forYou']>) => {
      const [reply, draft, done] = f.plain as [Action, Action, Action]
      return (
        <Box key={`${k}-acts`} flexDirection="row" alignItems="center" gap="sm" flexWrap="wrap">
          <Button key={reply.id} label={reply.label} variant="secondary" onPress={reply.run}>
            <Text size="footnote">{reply.name}</Text>
          </Button>
          <Button key={pressedKey(draft.id)} label={draft.label} variant="secondary" onPress={pressing(draft.id, draft.run)}>
            <Box flexDirection="row" gap="xs"><Text color="claude" size="footnote">✻</Text><Text size="footnote">{draft.name}</Text></Box>
          </Button>
          <Button key={pressedKey(done.id)} label={done.label} variant="secondary" onPress={pressing(done.id, done.run)}>
            <Text size="footnote">{done.name}</Text>
          </Button>
          {onIt}
        </Box>
      )
    }
    const f = r.forYou
    const forYou = f ? (f.held ? draftBlock(f.held, { onIt, indent: false }) : Pic ? (onIt ? <Box key={`${k}-acts`} flexDirection="row">{onIt}</Box> : null) : plain(f)) : null
    const under = [forYou, r.reply ? replyBox(r.reply.m, r.reply.to) : null].filter(Boolean)
    return (
      <Box key={`${k}-at`} flexDirection="column">
        <Button key={pressedKey(r.open.id)} label={r.open.label} plain onPress={pressing(r.open.id, r.open.run)}>
          <Box flexDirection="row" gap={1} minWidth={0} paddingX={ROW_IN}>
            <Box flexDirection="column" alignItems="center" width={TL_COL} flexShrink={0} paddingTop={1}>
              {face(`${k}-face`, r.face, 32)}
            </Box>
            {rowWords(r)}
          </Box>
        </Button>
        {under.length ? (
          <Box flexDirection="row" gap={1} minWidth={0} paddingLeft={ROW_IN}>
            <Box width={TL_COL} flexShrink={0} />
            <Box flexDirection="column" gap="sm" flexGrow={1} minWidth={0} paddingBottom={1} paddingRight="sm">
              {under}
            </Box>
          </Box>
        ) : null}
        {toolBar(`${k}-bar`, r.tools, <Box key={`${k}-num`} paddingX={1}><Text size="caption" dimColor>{`#${r.seq}`}</Text></Box>)}
      </Box>
    )
  }
}

// A room: who's here, then the timeline, its newest at the foot; the whole
// pane scrolls. New messages start under a line either side of New (a Box
// can't be one pixel tall, so a bordered Box with no height).
export function appRoom(el: El, kit: Kit, m: RoomModel, facesRow: () => RenderNode, aloneBlock: () => RenderNode): RenderNode {
  const { Box, Text } = el
  const { press, small, edge } = kit
  const row = appRow(el, kit)
  const rule = (key: string) => <Box key={key} flexGrow={1} height={0.06} backgroundColor={RULE} />
  const rows: RenderNode[] = []
  if (m.earlier) rows.push(press(m.earlier.id, m.earlier.label, m.earlier.run, <Box flexDirection="row" {...edge}><Text dimColor size="footnote">{m.earlier.name}</Text></Box>))
  m.rows.forEach((r, i) => {
    if (i === m.firstNew && i > 0)
      rows.push(
        <Box key="new-sep" flexDirection="row" alignItems="center" gap={1} paddingY="xs">
          {rule('new-sep-l')}
          <Box flexShrink={0}>{small('new-sep-t', 'New')}</Box>
          {rule('new-sep-r')}
        </Box>,
      )
    rows.push(row(r))
  })
  const to = m.toRooms
  const roomHead = to ? (
    <Box key="room-head" flexDirection="row" alignItems="center" gap="sm" {...edge}>
      {press(to.id, to.label, to.run, <Text dimColor size="footnote">{to.name}</Text>)}
      <Text weight="semibold">{`#${m.room}`}</Text>
    </Box>
  ) : null
  return (
    <Box key="room" flexDirection="column" gap="sm" flexGrow={1}>
      {roomHead}
      {facesRow()}
      {kit.reconnecting(m.reconnecting)}
      <Box key="timeline" flexDirection="column" flexGrow={1} justifyContent="flex-end">
        {rows.length ? rows : m.alone && !m.onlyForYou ? aloneBlock() : <Box key="empty-at" {...edge}>{small('empty', m.empty)}</Box>}
      </Box>
    </Box>
  )
}

// Decisions: the one at the top as a card (house-kit.tsx's decisionTop),
// what else can be done with it under it, then the others in front of you,
// each a press that brings it to the top, then what can wait, one line until
// it is opened, by todo, and Rules and Answered today at the foot. The
// terminal's, terminalDecisions, is the same without the card.
export function appDecisions(el: El, kit: Kit, can: Abilities, m: DecisionsModel): RenderNode {
  const { Box, Text, Button } = el
  const { face, small, edge, round, toolWords, rowPress, pressedKey, pressing, claudeMark, decisionTop, decLinks } = kit
  const x = m.focused
  // The session that asks, opened in the desktop app: only where its links open.
  const chat = x?.chat && can.linksOpen ? x.chat : null
  const links = x ? decLinks(x) : []
  const queueRow = (r: QueueRow) => (
    <Box key={`${r.k}-row`} flexDirection="column">
      {rowPress(r.select.id, r.select.label, r.select.run, (
        <Box flexDirection="row" alignItems="flex-start" gap={1} minWidth={0} {...edge}>
          {r.face ? face(`${r.k}-face`, r.face, 20) : claudeMark(`${r.k}-face`, 20)}
          <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
            <Text wrap="wrap">{r.title}</Text>
            <Text size="footnote" wrap="truncate-end" {...(r.hot ? { color: 'error' } : { dimColor: true })}>{r.sub}</Text>
          </Box>
        </Box>
      ))}
    </Box>
  )
  // One line that opens and closes: what it holds, how many, and which way.
  const fold = (a: Action, open: boolean, title: string, tail: string | null, n: number | null, bold = false) =>
    rowPress(a.id, a.label, a.run, (
      <Box flexDirection="row" alignItems="center" gap="sm" minWidth={0} {...edge}>
        <Text dimColor>{open ? '▾' : '▸'}</Text>
        <Box flexGrow={1} flexShrink={1} minWidth={0}>
          <Text wrap="truncate-end">
            <Text weight={bold ? 'semibold' : 'regular'}>{title}</Text>
            {tail ? <Text size="footnote" dimColor>{`  ${tail}`}</Text> : null}
          </Text>
        </Box>
        {n === null ? null : <Text size="footnote" dimColor>{String(n)}</Text>}
      </Box>
    ))
  const more = (key: string, text: string | null) => (text ? <Box key={key} {...edge}>{small(`${key}-t`, text)}</Box> : null)
  const rest = m.rest
  return (
    <Box key="decisions" flexDirection="column" gap="md" flexGrow={1}>
      {x ? (
        <Box key="dec-card" flexDirection="column" gap="sm" paddingX="sm" paddingY="sm" backgroundColor={CARD} {...round}>
          {decisionTop(x)}
          {links.length || chat ? (
            <Box key="dec-more" flexDirection="row" alignItems="center" gap="sm" flexWrap="wrap">
              {chat ? (
                <Button key={pressedKey(chat.id)} label={chat.label} variant="secondary" onPress={pressing(chat.id, chat.run)}>
                  <Box flexDirection="row" gap="xs"><Text dimColor size="footnote">{'>_'}</Text><Text size="footnote">{chat.name}</Text></Box>
                </Button>
              ) : null}
              {toolWords('dec-links', links)}
            </Box>
          ) : null}
        </Box>
      ) : m.empty ? (
        <Box key="dec-empty" flexDirection="column" gap="xs" paddingY="md" alignItems="center">
          <Text weight="semibold">{m.empty.title}</Text>
          {small('dec-empty-t', m.empty.line)}
        </Box>
      ) : m.done ? (
        <Box key="dec-done" flexDirection="column" gap="sm" paddingY="md" alignItems="center">
          <Text weight="semibold">{m.done.title}</Text>
          {small('dec-done-t', m.done.line)}
          <Button key={pressedKey(m.done.take.id)} label={m.done.take.label} variant="secondary" onPress={pressing(m.done.take.id, m.done.take.run)}>
            <Text size="footnote">{m.done.take.name}</Text>
          </Button>
        </Box>
      ) : null}
      {m.then.length ? (
        <Box key="dec-then" flexDirection="column" gap="sm">
          <Box key="dec-then-h" {...edge}><Text size="footnote" dimColor weight="semibold">Then</Text></Box>
          {m.then.map(queueRow)}
        </Box>
      ) : null}
      {rest ? (
        <Box key="dec-rest-at" flexDirection="column" gap="sm">
          {fold(rest.toggle, rest.open, rest.toggle.name, rest.from, null, true)}
          {rest.groups.map(g => (
            <Box key={`${g.k}-at`} flexDirection="column" gap="sm" paddingLeft={1}>
              {fold(g.toggle, g.open, g.title, null, g.count)}
              {g.open ? <Box key={`${g.k}-rows`} flexDirection="column" gap="sm" paddingLeft={1}>{g.rows.map(queueRow)}{more(`${g.k}-more`, g.more)}</Box> : null}
            </Box>
          ))}
          {rest.rows.map(queueRow)}
          {more('dec-rest-more', rest.more)}
        </Box>
      ) : null}
      <Box key="dec-foot" flexDirection="row" alignItems="center" gap="md" {...edge}>
        {toolWords('dec-pages', [m.rules, m.answered])}
      </Box>
    </Box>
  )
}
