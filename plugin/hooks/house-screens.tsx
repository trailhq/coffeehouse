// How the new room pane (house.tsx) draws each screen. It gets the surface's
// elements, what the pane read, and the actions its buttons run; it never
// gets $, which only house.tsx's own functions take.
//
// Six screens, each one press from the room and each with Back (and Esc) to
// where it was opened from: the room (For you, then the messages), Rooms,
// Who's here (people with their agents under them, you last with New agent),
// one person or agent, one message with its replies, and Add people.
//
// Three kinds of text, and only three: what someone said (body), who and
// what (semibold), and every detail in small grey (footnote, dim).

import type { Elements, RenderElement, RenderNode, UiPressArgument } from 'claude-code'
import type { Heard, MadeInvite, NeedsYou } from '../types'
import { BADGE_SIZE, ON_BADGE, badgeColour, badgeSvg, letters, preview, shortAgo } from './room-scene'
import type { InRoom, People, Screen, Seat } from './house-scene'
import { current, facesOf, metaLine, reactionLine, seatLabel, seatOf, sentBy, threadOf, timelineOf, titleOf, whoTo } from './house-scene'

export type El = Pick<Elements['terminal'], 'Box' | 'Text' | 'Button' | 'Markdown'> & { Svg?: Elements['desktop']['Svg'] }

export type Actions = {
  go: (s: Screen) => void
  back: () => void
  reply: (m: { seq: number; from: string; kind: string }) => void
  react: (m: { seq: number; from: string }, what: 'done' | 'seen') => void
  ask: (s: Seat) => void
  makeAgent: () => void
  stopAgent: (s: Seat) => void
  openRoom: (name: string, joined: boolean) => void
  newRoom: () => void
  makeInvite: () => void
  copyInvite: (press: UiPressArgument) => void
  more: () => void
  toggleOffline: () => void
}

export type HouseData = {
  graphic: boolean
  nav: Screen[]
  view: InRoom
  heard: Heard[]
  people: People
  me: string | null
  shown: number
  offlineOpen: boolean
  making: boolean
  invite: MadeInvite | null
  copied: boolean
}

const DOT: Record<string, string> = { active: '#2EA043', online: '#2EA043', idle: '#D29922' }
const FAINT = 'rgba(128,128,128,0.08)'

// An agent's face: a rounded square in its owner's colour, so a square is an
// agent and a circle a person, wherever they show.
export function agentSvg(colour: string | undefined, label: string): string {
  const s = BADGE_SIZE
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${s} ${s}" width="${s}" height="${s}">` +
    `<rect x="0.5" y="0.5" width="${s - 1}" height="${s - 1}" rx="5" fill="${badgeColour(colour)}" fill-opacity="0.55" stroke="${badgeColour(colour)}"/>` +
    `<text x="${s / 2}" y="${s / 2}" dy=".35em" text-anchor="middle" font-size="8" font-weight="600" font-family="system-ui,sans-serif" fill="${ON_BADGE}">${label}</text></svg>`
  )
}
// New agent's face: an empty dashed square with a plus.
const NEW_SVG =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${BADGE_SIZE} ${BADGE_SIZE}" width="${BADGE_SIZE}" height="${BADGE_SIZE}">` +
  `<rect x="0.75" y="0.75" width="${BADGE_SIZE - 1.5}" height="${BADGE_SIZE - 1.5}" rx="5" fill="none" stroke="#8a877f" stroke-dasharray="2.5 2"/>` +
  `<path d="M9 5.5v7M5.5 9h7" stroke="#8a877f" stroke-width="1.4" stroke-linecap="round"/></svg>`

// A message as a list or screen needs it, from the room's messages or, for
// one past them, from For you.
type Msg = Heard & { needs?: NeedsYou }

export function drawHouse(el: El, d: HouseData, act: Actions): RenderElement {
  const { Box, Text, Button, Markdown } = el
  const { graphic, view, heard, people, me } = d
  const screen = current(d.nav)
  const needs = new Map(view.needsYou.map(n => [n.seq, n]))
  const fresh = new Set(view.freshSeqs)
  const ground = graphic ? { backgroundColor: FAINT, paddingX: 1, paddingY: 'xs' as const } : {}
  const keyOf = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, '_')

  const find = (seq: number): Msg | null => {
    const h = heard.find(x => x.seq === seq)
    const n = needs.get(seq)
    if (h) return n ? { ...h, needs: n } : h
    if (!n) return null
    return { seq: n.seq, from: n.from, kind: n.kind, to: n.to, ago: n.ago, minutes: 0, body: n.body, reactions: n.reactions, agent: n.agent, colour: n.colour, initials: n.initials, needs: n }
  }

  // ------------------------------------------------------------ pieces

  const small = (key: string, text: string) => (
    <Text key={key} dimColor size="footnote" wrap="truncate-end">
      {text}
    </Text>
  )

  const face = (key: string, s: { name: string; colour?: string; initials?: string; isAgent?: boolean; role?: string }) => {
    const mark = s.isAgent ? letters((s.role ?? s.name).replace(/[^A-Za-z]/g, '').slice(0, 1).toUpperCase()) : letters(s.initials)
    if (graphic && el.Svg) {
      const { Svg } = el
      return <Svg key={key} source={s.isAgent ? agentSvg(s.colour, mark) : badgeSvg(s.colour, s.initials)} alt={mark} width={BADGE_SIZE} height={BADGE_SIZE} />
    }
    return (
      <Text key={key} backgroundColor={badgeColour(s.colour)} color={ON_BADGE} weight="semibold">
        {s.isAgent ? `[${mark}]` : ` ${mark} `}
      </Text>
    )
  }

  const dot = (key: string, state: string) =>
    DOT[state] ? (
      <Text key={key} color={DOT[state]} size="footnote">
        ●
      </Text>
    ) : null

  // A row that opens something: the whole row is the button.
  // Its own keyed Box is what the pointer hovers, so each row lights alone.
  const row = (key: string, label: string, onPress: () => void, children: (RenderNode | null)[]) => (
    <Box key={`${key}-at`} flexDirection="column">
      <Button key={key} label={label} plain onPress={onPress} hover={{ color: 'text' }}>
        <Box flexDirection="column" flexGrow={1} minWidth={0} {...ground}>
          {children.filter((c): c is RenderNode => c !== null)}
        </Box>
      </Button>
    </Box>
  )

  const heading = (key: string, label: string, count?: number) => (
    <Box key={key} flexDirection="row" gap={1}>
      <Text dimColor weight="semibold" size="footnote">
        {label}
      </Text>
      {count ? small(`${key}-n`, String(count)) : null}
    </Box>
  )

  // Back, then the screen's title: on every screen but the room.
  const top = (title: string) => (
    <Box key="top" flexDirection="column" gap="xs">
      <Box flexDirection="row">
        <Button key="back" label="Back" plain onPress={act.back} hover={{ color: 'text' }}>
          <Text dimColor>‹ Back</Text>
        </Button>
      </Box>
      <Text weight="semibold" size="heading" wrap="truncate-end">
        {title}
      </Text>
    </Box>
  )

  // Who wrote it, to whom, and when.
  const nameLine = (key: string, m: Msg, opts: { tag?: string } = {}) => {
    const w = whoTo(m, me)
    const seat = seatOf(people, m.from)
    return (
      <Box key={key} flexDirection="row" alignItems="center" gap={1}>
        {face(`${key}-face`, { name: m.from, colour: m.colour, initials: m.initials, isAgent: seat?.isAgent, role: seat?.role })}
        <Box flexDirection="row" flexGrow={1} flexShrink={1} minWidth={0} gap={1}>
          <Text weight="semibold" wrap="truncate-end">
            {w.from}
          </Text>
          <Text dimColor wrap="truncate-end">{`→ ${w.to}`}</Text>
          {opts.tag ? small(`${key}-tag`, `· ${opts.tag}`) : null}
        </Box>
        {small(`${key}-ago`, shortAgo(m.ago))}
      </Box>
    )
  }

  // A message in a list: its name line, its words clipped, and its replies
  // and reactions. New ones in full colour, read ones dim.
  const messageRow = (key: string, m: Msg) => {
    const meta = metaLine(m, heard, me)
    const isNew = fresh.has(m.seq)
    return row(key, `Open ${m.from}'s message`, () => act.go({ kind: 'message', seq: m.seq }), [
      nameLine(`${key}-name`, m, { tag: m.kind === 'ask' ? 'question' : undefined }),
      <Text key={`${key}-body`} dimColor={!isNew && !m.needs} maxLines={2} wrap="wrap">
        {preview(m.body)}
      </Text>,
      meta ? small(`${key}-meta`, meta) : null,
    ])
  }

  // A person or agent in Who's here: face, name, whether they're here, and
  // what they last said, one line. `depth`, 1 for an agent under its owner.
  const seatRow = (key: string, s: Seat, depth = 0, last = false) =>
    row(key, `Open ${s.name}`, () => act.go({ kind: 'person', name: s.name }), [
      <Box key={`${key}-line`} flexDirection="row" alignItems="center" gap={1}>
        {depth ? <Text dimColor>{last ? '└' : '├'}</Text> : null}
        {face(`${key}-face`, s)}
        <Text weight={depth ? 'regular' : 'semibold'} dimColor={s.state === 'offline' || s.ghost} wrap="truncate-end">
          {s.me ? 'You' : depth ? seatLabel(s) : s.name}
        </Text>
        {dot(`${key}-dot`, s.state)}
        <Box flexGrow={1} />
        {s.ago ? small(`${key}-ago`, s.ago) : null}
      </Box>,
      s.said ? (
        <Box key={`${key}-said`} paddingLeft={depth ? 4 : 0}>
          {small(`${key}-said-t`, s.said)}
        </Box>
      ) : null,
    ])

  const withAgents = (prefix: string, s: Seat) => [
    seatRow(`${prefix}-${keyOf(s.name)}`, s),
    ...s.agents.map((a, i) => seatRow(`${prefix}-${keyOf(a.name)}`, a, 1, i === s.agents.length - 1 && !s.me)),
  ]

  // ------------------------------------------------------------ screens

  const roomScreen = () => {
    const faces = facesOf(people)
    const forYou = view.needsYou.map(n => find(n.seq)).filter((m): m is Msg => m !== null)
    const forYouSeqs = new Set(forYou.map(m => m.seq))
    const timeline = timelineOf(heard).filter(m => !forYouSeqs.has(m.seq))
    const shown = timeline.slice(0, d.shown)
    const elsewhere = view.list.filter(r => !r.here).reduce((n, r) => n + r.needsYou + r.unread, 0)
    return (
      <Box flexDirection="column" gap="md">
        <Box key="header" flexDirection="row" alignItems="center" justifyContent="space-between" gap={1}>
          <Button key="to-rooms" label="Rooms" plain onPress={() => act.go({ kind: 'rooms' })} hover={{ color: 'text' }}>
            <Box flexDirection="row" alignItems="center" gap={1}>
              <Text weight="semibold" size="heading" wrap="truncate-end">{`#${view.room ?? 'main'}`}</Text>
              <Text dimColor>{elsewhere ? `▾ ${elsewhere}` : '▾'}</Text>
            </Box>
          </Button>
          <Button key="to-people" label="Who's here" plain onPress={() => act.go({ kind: 'people' })} hover={{ color: 'text' }}>
            <Box flexDirection="row" alignItems="center" gap="xs">
              {faces.shown.map(s => face(`hf-${keyOf(s.name)}`, s))}
              {faces.more ? small('hf-more', `+${faces.more}`) : null}
              <Text dimColor>›</Text>
            </Box>
          </Button>
        </Box>
        {view.connected ? null : small('offline', 'Reconnecting…')}
        {forYou.length ? (
          <Box key="for-you" flexDirection="column" gap="xs">
            {heading('for-you-h', 'FOR YOU', view.needsYouCount)}
            {forYou.map(m => messageRow(`fy-${m.seq}`, m))}
          </Box>
        ) : null}
        <Box key="messages" flexDirection="column" gap="xs">
          {heading('messages-h', 'MESSAGES')}
          {shown.length ? shown.map(m => messageRow(`tl-${m.seq}`, m)) : small('empty', 'Nothing yet. Ask your Claude to tell the room what you’re on.')}
          {timeline.length > shown.length ? (
            <Box key="older-row" flexDirection="row">
              <Button key="older" label="Show older" plain dimColor onPress={act.more} />
            </Box>
          ) : null}
        </Box>
      </Box>
    )
  }

  const messageScreen = (seq: number) => {
    const m = find(seq)
    if (!m) return <Box flexDirection="column" gap="md">{[top('Message'), small('gone', 'This message is no longer kept here.')]}</Box>
    const t = threadOf(seq, heard)
    const by = sentBy(m, me)
    const reacted = reactionLine(m, me)
    const n = m.needs
    const forMe = n && n.mine !== 'done'
    return (
      <Box flexDirection="column" gap="md">
        {top(m.kind === 'ask' ? 'Question' : 'Message')}
        {t.parent
          ? row('parent', `Open ${t.parent.from}'s message`, () => act.go({ kind: 'message', seq: t.parent!.seq }), [
              small('parent-t', `↑ ${whoTo(t.parent, me).from}: ${preview(t.parent.body)}`),
            ])
          : null}
        <Box key="msg" flexDirection="column" gap="xs">
          {nameLine('msg-name', m)}
          {by ? small('msg-by', by) : null}
          <Markdown key="msg-body" text={m.body} />
          {reacted ? small('msg-react', reacted) : null}
        </Box>
        <Box key="msg-acts" flexDirection="row" gap={1} flexWrap="wrap">
          <Button key="reply" label="Reply" variant={forMe ? 'primary' : 'secondary'} onPress={() => act.reply(m)} />
          {forMe ? <Button key="done" label="✓ Done" variant="secondary" onPress={() => act.react(m, 'done')} /> : null}
          {forMe && n.mine !== 'seen' ? <Button key="seen" label="👀 On it" variant="secondary" onPress={() => act.react(m, 'seen')} /> : null}
        </Box>
        {t.replies.length ? (
          <Box key="replies" flexDirection="column" gap="xs">
            {heading('replies-h', 'REPLIES', t.replies.length)}
            {t.replies.map(r => messageRow(`re-${r.seq}`, r))}
          </Box>
        ) : null}
      </Box>
    )
  }

  const peopleScreen = () => {
    const mine = people.me
    return (
      <Box flexDirection="column" gap="md">
        {top("Who's here")}
        <Box key="others" flexDirection="column" gap="xs">
          {people.others.flatMap(s => withAgents('p', s))}
          {people.offline.length ? (
            <Box key="offline-row" flexDirection="row">
              <Button key="offline" label={`${d.offlineOpen ? '▾' : '▸'} Offline · ${people.offline.length}`} plain dimColor onPress={act.toggleOffline} />
            </Box>
          ) : null}
          {d.offlineOpen ? people.offline.flatMap(s => withAgents('o', s)) : null}
        </Box>
        {mine ? (
          <Box key="you" flexDirection="column" gap="xs">
            {heading('you-h', 'YOU')}
            {withAgents('me', mine)}
            {row('new-agent', 'New agent', act.makeAgent, [
              <Box key="new-agent-line" flexDirection="row" alignItems="center" gap={1}>
                <Text dimColor>└</Text>
                {graphic && el.Svg ? <el.Svg key="new-agent-face" source={NEW_SVG} alt="+" width={BADGE_SIZE} height={BADGE_SIZE} /> : <Text dimColor>[+]</Text>}
                <Text dimColor={!d.making}>{d.making ? 'In your chat' : 'New agent'}</Text>
                <Text dimColor>↗</Text>
              </Box>,
            ])}
          </Box>
        ) : null}
        <Box key="add-row" flexDirection="row">
          <Button key="add-people" label="Add people" variant="secondary" onPress={() => act.go({ kind: 'invite' })} />
        </Box>
      </Box>
    )
  }

  const personScreen = (name: string) => {
    const s = seatOf(people, name)
    if (!s) return <Box flexDirection="column" gap="md">{[top(name), small('left', 'Not in this room now.')]}</Box>
    const owner = s.isAgent && s.owner ? seatOf(people, s.owner) : null
    const mineAgent = s.isAgent && owner?.me
    const theirs = heard.filter(h => h.from === s.name).slice(0, 5)
    const state = s.state === 'offline' ? 'Offline' : s.state === 'idle' ? 'Idle' : 'Here now'
    return (
      <Box flexDirection="column" gap="md">
        {top(s.me ? 'You' : s.isAgent && mineAgent ? `Your ${seatLabel(s).toLowerCase()}` : s.name)}
        <Box key="who" flexDirection="column" gap="xs">
          <Box key="who-line" flexDirection="row" alignItems="center" gap={1}>
            {face('who-face', s)}
            {dot('who-dot', s.state)}
            {small('who-state', state)}
          </Box>
          {s.isAgent && owner
            ? row('owner', `Open ${owner.name}`, () => act.go({ kind: 'person', name: owner.name }), [small('owner-t', `${owner.me ? 'Your' : `${owner.name}’s`} agent ›`)])
            : null}
          {s.said ? (
            <Text key="said" maxLines={3} wrap="wrap">
              {s.said}
            </Text>
          ) : null}
        </Box>
        {s.me ? null : (
          <Box key="person-acts" flexDirection="row" gap={1}>
            {mineAgent ? (
              <Button key="stop" label="Stop it" variant="secondary" onPress={() => act.stopAgent(s)} />
            ) : (
              <Button key="ask" label={`Ask ${s.isAgent ? seatLabel(s) : s.name}`} variant="primary" onPress={() => act.ask(s)} />
            )}
          </Box>
        )}
        {s.agents.length || s.me ? (
          <Box key="agents" flexDirection="column" gap="xs">
            {heading('agents-h', 'AGENTS', s.agents.length)}
            {s.agents.map((a, i) => seatRow(`pa-${keyOf(a.name)}`, a, 1, i === s.agents.length - 1 && !s.me))}
            {s.me
              ? row('new-agent', 'New agent', act.makeAgent, [
                  <Box key="na-line" flexDirection="row" alignItems="center" gap={1}>
                    <Text dimColor>└</Text>
                    <Text dimColor={!d.making}>{d.making ? 'In your chat' : '+ New agent'}</Text>
                    <Text dimColor>↗</Text>
                  </Box>,
                ])
              : null}
          </Box>
        ) : null}
        {theirs.length ? (
          <Box key="recent" flexDirection="column" gap="xs">
            {heading('recent-h', 'RECENT')}
            {theirs.map(m => messageRow(`pr-${m.seq}`, m))}
          </Box>
        ) : null}
      </Box>
    )
  }

  const roomsScreen = () => (
    <Box flexDirection="column" gap="md">
      {top('Rooms')}
      <Box key="list" flexDirection="column" gap="xs">
        {view.list.map(r =>
          row(`room-${keyOf(r.name)}`, r.here ? `${r.name}, the room you're in` : `Open ${r.name}`, () => (r.here ? act.back() : act.openRoom(r.name, r.joined)), [
            <Box key={`room-${keyOf(r.name)}-line`} flexDirection="row" alignItems="center" gap={1}>
              <Text weight={r.here ? 'semibold' : 'regular'} wrap="truncate-end">{`#${r.name}`}</Text>
              <Box flexGrow={1} />
              {small(`room-${keyOf(r.name)}-n`, r.here ? 'Here' : r.needsYou ? `${r.needsYou} for you` : r.unread ? `${r.unread} new` : r.joined ? '' : 'Join')}
            </Box>,
          ]),
        )}
      </Box>
      <Box key="new-room-row" flexDirection="row">
        <Button key="new-room" label="New room" variant="secondary" onPress={act.newRoom} />
      </Box>
    </Box>
  )

  const inviteScreen = () => (
    <Box flexDirection="column" gap="md">
      {top('Add people')}
      {d.invite ? (
        <Box key="made" flexDirection="column" gap="sm">
          <Box key="code" {...(graphic ? { backgroundColor: FAINT, padding: 1 } : {})}>
            <Text mono wrap="wrap">
              {d.invite.join}
            </Text>
          </Box>
          <Box key="copy-row" flexDirection="row" alignItems="center" gap={1}>
            <Button key="copy" label={d.copied ? 'Copied' : 'Copy invite'} variant="primary" onPress={act.copyInvite} />
            {small('once', d.invite.oneTime ? 'Works once, for one person' : 'Works for anyone you send it to')}
          </Box>
        </Box>
      ) : (
        <Box key="make-row" flexDirection="column" gap="sm">
          <Box flexDirection="row">
            <Button key="make-invite" label="Make an invite" variant="primary" onPress={act.makeInvite} />
          </Box>
          {small('how', 'Send it by DM. They paste it into their Claude.')}
        </Box>
      )}
    </Box>
  )

  switch (screen.kind) {
    case 'room':
      return roomScreen()
    case 'message':
      return messageScreen(screen.seq)
    case 'people':
      return peopleScreen()
    case 'person':
      return personScreen(screen.name)
    case 'rooms':
      return roomsScreen()
    case 'invite':
      return inviteScreen()
  }
  return <Text>{titleOf(screen)}</Text>
}
