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
import type { El, HomeModel, MoveItem } from './house-model'
import { keyOf } from './house-model'
import type { Kit } from './house-kit'
import { CARD, toolSvg } from './house-pictures'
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
      {kit.forYouSection(m, moveRow)}
      {kit.waitingSection(m, moveRow)}
      {kit.sentFor(m)}
      {kit.closedFoot(m)}
    </Box>
  )
}
