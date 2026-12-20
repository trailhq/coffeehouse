// How the new room pane (house.tsx) draws, after the "Coffeehouse first
// look" canvas, sections 7 to 10: the room as a timeline. It gets the
// surface's elements, what the pane read, and the actions its buttons run;
// it never gets $, which only house.tsx's own functions take.
//
// The same frame on every screen: the rooms you're in, with ▾ for all of
// them; then the screen; then the message box or a sheet at the foot. Kept
// quiet on purpose (Laws of UX): two rows of chrome, three choices on what
// needs you, orange only for what is for you, tone and space instead of
// frames, and the rest a press or a hover away. Screens (section 8's map):
//   Room            faces, + and For you, then the timeline, oldest at the top
//   Who's here      the faces open into people, each with their agents
//   Inside a message  ‹ #room, the message whole, who it went to, its replies
//   All rooms       ▾, every room; one not joined opens Looking in
//   Looking in      a room you're not in, with ‹ back and Join
//   Settings        faces, initials or characters, and your character
//   New room, Add people  sheets at the foot, over the room
// Every screen goes back with its ‹ and with Esc; nothing has a ✕.
//
// Which code draws the app, and which the terminal:
//   house-app.tsx       the app (the desktop app, VS Code): appHome, appRooms,
//                       appRoom, appMessage
//   house-terminal.tsx  the terminal: terminalHome, terminalRooms,
//                       terminalRoom, terminalMessage
//   house-model.ts      what is on those screens and which actions, for both
//   house-kit.tsx       the pieces both are made of, and the sections that
//                       are the same on both (Sent for you, what closed)
//   this file           the frame, and the screens not split yet (Who's
//                       here, a person, Looking in, Settings, the guide, your
//                       coffeehouses, the sheets). In them `graphic` is the
//                       app's look and the other side is the terminal's.
// `main`, near the end, is where a screen is handed to one or the other. A
// screen that looks different on the two belongs in the first three files:
// split it there rather than add another `graphic`.

import type { RenderElement, RenderNode } from 'claude-code'
import type { CharacterLook, FaceStyle } from '../types'
import { LOOK_CHOICES, lookOf } from './face-art'
import { pressing } from './pressed'
import { inviteCode } from './room'
import type { HowToUse, Screen, Seat } from './house-scene'
import { HOME, HOW_TO_HELLO, HOW_TO_PROMISES, HOW_TO_USE, facesOf, rootOf, seatLabel, seatOf } from './house-scene'
import type { Actions, El, HouseData, Msg, Target } from './house-model'
import { contextOf, homeModel, keyOf, openedModel, roomModel, roomsModel, timelineRow } from './house-model'
import { terminalHome, terminalMessage, terminalMoveRow, terminalRoom, terminalRooms, terminalRow } from './house-terminal'
import { appHome, appMessage, appRoom, appRooms, appRow } from './house-app'
import { kitOf } from './house-kit'
import { drawSessions, drawVisit, leaveSession, sessionsLine, visitModel } from './house-sessions'
import { CARD, CHIP, CLEAR, ICON, JOINT, LOGO, LOGO_SVG, NEW_SVG, RAIL, RAIL_W, ROW_GAP, RULE, TREE_COL, TREE_IN, TREE_X, checkSvg, chevronSvg, cogSvg, helpSvg, jointSvg, radioSvg, seatSvg, toolSvg } from './house-pictures'

// The data and actions a screen is drawn from, for house.tsx.
export type { Actions, El, HouseData, SendBox, Target } from './house-model'

export function drawHouse(el: El, d: HouseData, act: Actions): RenderElement {
  const { Box, Text, Button, Input } = el
  const { can, view, heard, people, me } = d
  // The screens below still draw both looks in one place; the ones split
  // into a model and a renderer per look (house-model.ts) don't read this.
  const graphic = can.kind === 'app'
  // A short terminal pane (surface.ts's SHORT_ROWS); an app lays out by its
  // own measure.
  const { short } = can
  const c = contextOf(d)
  const { screen, under, room, moves, find } = c
  const kit = kitOf(el, c, act)
  const { Pic, keep, pressedKey, small, face, round, edge, PRESS, ROOMY, press, count, backTo, backRow, sendIcon, sectionHead } = kit

  // ------------------------------------------------------------ the frame

  // The coffeehouse mark and its name, which switches coffeehouse when you're
  // in others from other folders; on the right, Visit your coffeehouse (the
  // café, in the browser) and Invite, always in reach.
  // Pressed again, a sheet's own button closes it, as Esc does.
  const invite = () => (screen.kind === 'invite' ? act.back() : act.go({ kind: 'invite' }))
  // The person's other coffeehouses, and what is for them there in all.
  // While another one is on screen (`looking`), this folder's own is among
  // them (`home`), and what acts on this folder's coffeehouse alone is
  // hidden: + Invite, + New room, New agent, Add people and the café.
  const houses = view.houses ?? []
  const forYouAway = houses.reduce((n, o) => n + o.forMe, 0)
  const switching = screen.kind === 'houses'
  const looking = view.lookingAt ?? null
  // A session someone shared, on screen: a conversation with it, and nothing
  // of a team's (house-sessions.tsx).
  const visit = view.visit ?? null
  const homeName = houses.find(o => o.home)?.name ?? "this folder's coffeehouse"
  // Moved here from a folder in no coffeehouse: the list has that folder,
  // to go back to being in none, and the name is a switcher for it.
  const backToNone = Boolean(view.moved) && !houses.some(o => o.home)
  // `tabs`: Activity and Rooms on this line too, in a short terminal pane.
  const houseRow = (tabs: RenderNode | null = null) => {
    const brand = (
      <Box flexDirection="row" alignItems="center" gap="sm" minWidth={0}>
        {Pic ? <Box key="logo" flexShrink={0}><Pic source={LOGO_SVG} alt="Coffeehouse" width={LOGO} height={LOGO} /></Box> : null}
        <Box flexShrink={1} minWidth={0}>
          <Text size="footnote" dimColor wrap="truncate-end">{view.title ?? ''}</Text>
        </Box>
      </Box>
    )
    // With other coffeehouses, the name is where you change coffeehouse:
    // ▾ beside it, and an orange dot when anything is for you in the others.
    // A dot and not a number: a number beside this coffeehouse's name reads
    // as this one's, while it counts the others'. The menu gives each its
    // count. The café is Visit your coffeehouse, beside Invite.
    const open = screen.kind === 'houses'
    const switcher = (
      <Box flexDirection="row" alignItems="center" gap="xs" minWidth={0}>
        {brand}
        {Pic ? <Pic key="houses-icon" source={chevronSvg(open, open, true)} alt="" width={ICON} height={ICON} /> : <Text {...(open ? { color: 'claude' } : { dimColor: true })}>{open ? '▴' : '▾'}</Text>}
        {forYouAway && !open ? <Text key="houses-dot" size="footnote" color="claude">●</Text> : null}
      </Box>
    )
    return (
    <Box key="house" flexDirection="row" alignItems="center" justifyContent="space-between" gap={1} {...edge}>
      <Box flexShrink={1} minWidth={0}>
        {view.share
          ? sharedHead()
          : houses.length || backToNone
          ? press('to-houses', open ? 'Close your coffeehouses' : `Your coffeehouses${forYouAway ? `, ${forYouAway} for you in the others` : ''}`, () => (open ? act.back() : act.go({ kind: 'houses' })), switcher)
          : brand}
      </Box>
      {/* The name gives way first: the tabs keep their words. */}
      {tabs ? <Box key="house-tabs" flexDirection="row" flexShrink={0} flexGrow={1} paddingLeft={1}>{tabs}</Box> : null}
      {/* The café and Invite act on this folder's coffeehouse alone. */}
      <Box flexDirection="row" alignItems="center" gap="sm" flexShrink={0}>
        {/* In a terminal, as short dim words, so the name keeps the row. */}
        {d.cafe && !looking ? (
          graphic ? (
            <Button key="visit-top" label="Visit your coffeehouse in your browser" variant="secondary" onPress={act.openCafe}>
              <Text size="footnote">Visit your coffeehouse</Text>
            </Button>
          ) : (
            <Button key="visit-top" label="Visit ↗" plain dimColor onPress={act.openCafe} />
          )
        ) : null}
        {looking ? null : graphic ? (
          <Button key="invite-top" label={`Invite a teammate to #${room}`} variant="secondary" onPress={invite}>
            <Text size="footnote">+ Invite</Text>
          </Button>
        ) : (
          <Button key="invite-top" label="+ Invite" plain dimColor onPress={invite} />
        )}
        {/* On a shared session's coffeehouse, looked at or moved to. */}
        {(looking || view.moved) && view.shared ? <Button key="close-share" label={`Close the shared session ${looking ?? view.title ?? ''}: its page stops showing it and nobody can ask there again`} variant="secondary" onPress={() => act.closeShare()}><Text size="footnote">Close shared session</Text></Button> : null}
        {moves && !looking ? howToPress() : null}
        {moves ? settingsPress() : null}
      </Box>
    </Box>
    )
  }
  // Over a session the person shared, in place of the switcher: the way back,
  // what it is about, and its time.
  const sharedHead = () => {
    const back = leaveSession(act)
    return (
      <Box flexDirection="row" alignItems="center" gap="sm" minWidth={0}>
        <Box flexShrink={0}>{press(back.id, back.label, back.run, <Text dimColor size="footnote">{back.name}</Text>)}</Box>
        <Box flexShrink={1} minWidth={0}>{small('share-about', [view.share!.topic, view.share!.left].filter(Boolean).join(' · '))}</Box>
      </Box>
    )
  }
  // The way to the sessions they shared and visit, on the first screen of
  // this folder's coffeehouse: one row, however many there are.
  const sessionsRow = () =>
    view.sessions && !looking && screen.kind === 'room' && !d.roomOpen
      ? press('to-sessions', sessionsLine(view.sessions), () => act.go({ kind: 'sessions' }), (
          <Box flexDirection="row" alignItems="center" gap="xs" minWidth={0} {...edge}>
            <Text size="footnote" dimColor wrap="truncate-end">{`${sessionsLine(view.sessions)} ›`}</Text>
          </Box>
        ))
      : null
  const sessionsScreen = () => (
    <Box key="sessions-screen" flexDirection="column" gap="sm" flexGrow={1} minHeight={0} {...edge} {...(graphic ? {} : { overflowY: 'scroll' as const })}>
      {backRow()}
      {view.sessions ? drawSessions(el, graphic, view.sessions, act) : small('sessions-none', 'No shared session is open.')}
    </Box>
  )
  // Nobody else here: you, two empty seats and Invite, in the middle. With
  // the invite already made (it is, as the pane opens in a coffeehouse
  // anyone invited can join), its code and Copy invite instead, so it is
  // there to send, not a press away. Under it, in a repo that lists no
  // coffeehouse yet, the offer to share it with the repo.
  const alone = people.others.length === 0 && people.offline.length === 0
  // In a short terminal pane the code is the first thing: no seats above it.
  const aloneBlock = () => (
    <Box key="alone" flexDirection="column" alignItems="center" gap={short ? 'sm' : 'md'} {...(short ? {} : { paddingY: 'lg' as const })}>
      {short ? null : (
        <Box flexDirection="row" alignItems="center" gap="sm">
          {people.me ? face('alone-me', people.me, 44, people.me.state) : null}
          {Pic ? <Box key="alone-seat-1" flexShrink={0}><Pic source={seatSvg(44)} alt="" width={44} height={44} /></Box> : null}
          {Pic ? <Box key="alone-seat-2" flexShrink={0}><Pic source={seatSvg(44)} alt="" width={44} height={44} /></Box> : null}
        </Box>
      )}
      {looking ? null : d.invite ? (
        <Box key="alone-code" flexDirection="column" alignItems="center" gap="xs">
          {small('alone-code-h', 'Just you so far. Send a teammate this:')}
          <Text key="alone-code-t" color="suggestion" weight="bold" wrap="wrap">{inviteCode(d.invite.join) ?? d.invite.join}</Text>
          <Box flexDirection="row" alignItems="center" gap={1}>
            <Button key="alone-copy" label={d.copied ? '✓ Copied' : 'Copy invite'} variant="primary" onPress={act.copyInvite} />
            {small('alone-copy-how', d.copied ? 'Copied. Paste it to a teammate.' : d.invite.oneTime ? 'Works once, for one person' : 'Send it to a teammate by DM.')}
          </Box>
        </Box>
      ) : (
        <Button key="alone-invite" label="Invite" variant="primary" onPress={invite} />
      )}
      {looking ? null : shareCard()}
    </Box>
  )
  // A coffeehouse of one in a repo that lists none yet: offered to everyone
  // who works there, once, until shared or kept invite-only.
  const shareCard = () => {
    const r = d.repo
    if (!r?.shareable) return null
    return (
      <Box key="share" flexDirection="column" gap="sm" {...(graphic ? { backgroundColor: CARD, paddingX: 'sm' as const, paddingY: 'sm' as const, ...round } : {})}>
        <Text weight="semibold" wrap="wrap">Only people you send the code to can join.</Text>
        <Text dimColor size="footnote" wrap="wrap">
          {r.asked
            ? `Teammates who start Coffeehouse in ${r.label} are told to ask you for it. Share with the repo to let them join from their clones without asking: .coffeehouse.json with the code is added for you to commit.`
            : `Share with the repo to let everyone who works in ${r.label} find it: it's listed for the repo's clones, and .coffeehouse.json with the code is added for you to commit.`}
        </Text>
        <Box flexDirection="row" gap={1} alignItems="center" flexWrap="wrap">
          <Button key="share-repo" label="Share with the repo" variant="secondary" onPress={act.shareWithRepo} />
          {r.asked ? <Button key="unlist-repo" label="Take it off the list" plain dimColor onPress={act.unlistFromRepo} /> : null}
          <Button key="keep-private" label="Not now" plain dimColor onPress={act.keepPrivate} />
        </Box>
      </Box>
    )
  }
  // Listed for its repo with whom to ask, and no share card on screen: one
  // line saying so, and the way to take it off, in Add people.
  const unlistLine = () =>
    d.repo?.asked && !d.repo.shareable ? (
      <Box key="unlist" flexDirection="row" gap={1} alignItems="center" flexWrap="wrap" minWidth={0}>
        <Text dimColor size="footnote" wrap="wrap">{`Teammates who start Coffeehouse in ${d.repo.label} are told to ask you.`}</Text>
        <Button key="unlist-repo" label="Take it off the list" plain dimColor onPress={act.unlistFromRepo} />
      </Box>
    ) : null
  // In Who's here: an empty seat to fill, first, where the faces line up.
  const inviteRow = () =>
    press('invite-row', `Invite a teammate to #${room}`, invite, (
      <Box flexDirection="row" alignItems="center" gap={1} {...(graphic ? { paddingLeft: TREE_IN, paddingRight: 'sm' as const, paddingY: 'xs' as const } : { paddingLeft: 'sm' as const })}>
        {Pic ? (
          <Box width={TREE_COL} flexShrink={0} alignItems="center">
            <Pic source={seatSvg(28)} alt="" width={28} height={28} />
          </Box>
        ) : (
          <Text dimColor>[+]</Text>
        )}
        <Text weight="semibold">Invite a teammate</Text>
      </Box>
    ))

  // `tools`: ▾ All rooms and Settings at the row's end, where the room is
  // home; inside a room under the coffeehouse they live elsewhere.
  const tabs = (tools = true) => {
    // A fixed order, main first and the rest by name: picking a room lights
    // its pill where it is, and never moves it to the front.
    const joined = view.list.filter(r => r.joined || r.here).sort((a, b) => Number(b.name === 'main') - Number(a.name === 'main') || a.name.localeCompare(b.name))
    const open = screen.kind === 'rooms'
    const elsewhere = view.list.filter(r => !r.here).reduce((n, r) => n + r.needsYou + r.unread, 0)
    return (
      <Box key="tabs" flexDirection="row" alignItems="center" gap="sm" {...edge}>
        {/* A label, not a press: it says the pills beside it are rooms. */}
        <Box key="tabs-label" flexShrink={0}>
          <Text size="footnote" dimColor>Rooms</Text>
        </Box>
        {/* Room enough between pills that one's hover never meets the next. */}
        <Box key="tabs-list" flexDirection="row" alignItems="center" gap={graphic ? 2 : 1} flexGrow={1} flexShrink={1} minWidth={0} overflow="hidden" {...PRESS.in} {...PRESS.out}>
          {joined.map(r => {
            const n = r.needsYou + r.unread
            const k = `tab-${keyOf(r.name)}`
            return press(
              k,
              r.here ? `#${r.name}, the room you're in` : `Open #${r.name}`,
              () => (r.here ? act.go(HOME) : act.openRoom(r.name, true)),
              <Box flexDirection="row" alignItems="center" gap="xs">
                <Text size="footnote" weight={r.here && !open ? 'semibold' : 'regular'} dimColor={!r.here || open}>{`#${r.name}`}</Text>
                {!r.here && n ? count(`${k}-n`, n) : null}
              </Box>,
              r.here && !open,
            )
          })}
        </Box>
        {tools ? press('to-rooms', open ? 'Close all rooms' : `All rooms${elsewhere ? `, ${elsewhere} new elsewhere` : ''}`, () => (open ? act.back() : act.go({ kind: 'rooms' })), (
          <Box flexDirection="row" alignItems="center" gap="xs">
            {Pic ? <Pic key="to-rooms-icon" source={chevronSvg(open, open, true)} alt="" width={ICON} height={ICON} /> : <Text {...(open ? { color: 'claude' } : { dimColor: true })}>{open ? '▴' : '▾'}</Text>}
          </Box>
        )) : null}
        {tools && !looking ? howToPress() : null}
        {tools ? settingsPress() : null}
      </Box>
    )
  }
  // The guide is this folder's coffeehouse's: while another is on screen, its
  // ? is not offered, so no Try it drafts for the wrong one.
  const howToPress = () =>
    press('howto', 'How to use Coffeehouse', () => (screen.kind === 'howto' ? act.back() : act.openGuide()), (
      <Box>
        {Pic ? <Pic key="howto-icon" source={helpSvg(screen.kind === 'howto')} alt="" width={ICON} height={ICON} /> : <Text {...(screen.kind === 'howto' ? { color: 'claude' } : { dimColor: true })}>?</Text>}
      </Box>
    ))
  // Activity and Rooms, the two tabs under the coffeehouse's name: what
  // needs you, and every room with a glimpse of it. ⚙ at the right.
  // `inline`: drawn in the name's row (a short terminal pane).
  const topTabs = (inline = false) => {
    const onRooms = screen.kind === 'rooms' || (screen.kind === 'room' && d.roomOpen)
    const onActivity = screen.kind === 'room' && !d.roomOpen
    const forYou = moves?.yours.length ?? 0
    const roomNews = view.list.reduce((n, r) => n + r.needsYou + r.unread, 0)
    const tab = (k: string, name: string, n: number, on: boolean, go: () => void) =>
      press(k, `${name}${n ? `, ${n}` : ''}`, go, (
        <Box flexDirection="row" alignItems="center" gap="xs">
          <Text weight={on ? 'semibold' : 'regular'} dimColor={!on}>{name}</Text>
          {n ? count(`${k}-n`, n) : null}
        </Box>
      ), on)
    return (
      <Box key="tabs" flexDirection="row" alignItems="center" gap="sm" {...(inline ? {} : edge)}>
        {/* Room enough between tabs that one's highlight never meets the next. */}
        <Box key="tabs-list" flexDirection="row" alignItems="center" gap={2} {...(inline ? { flexShrink: 0 } : { flexGrow: 1, flexShrink: 1, minWidth: 0 })} {...PRESS.in} {...PRESS.out}>
          {tab('tab-activity', 'Activity', forYou, onActivity, () => act.tab('activity'))}
          {tab('tab-rooms', 'Rooms', roomNews, onRooms, () => act.tab('rooms'))}
        </Box>
      </Box>
    )
  }
  const settingsPress = () =>
    press('settings', 'Settings', () => (screen.kind === 'settings' ? act.back() : act.go({ kind: 'settings' })), (
      <Box>
        {Pic ? <Pic key="settings-icon" source={cogSvg(screen.kind === 'settings')} alt="" width={ICON} height={ICON} /> : <Text {...(screen.kind === 'settings' ? { color: 'claude' } : { dimColor: true })}>⚙</Text>}
      </Box>
    ))

  // Who's here as faces (a press opens them), + beside them to add people,
  // and For you on the right, which shows only what needs you.
  const facesRow = () => {
    const faces = facesOf(people, 4)
    const open = screen.kind === 'people'
    const n = view.needsYouCount
    return (
      <Box key="faces" flexDirection="row" alignItems="center" justifyContent="space-between" gap={1} {...edge}>
        <Box key="faces-left" flexDirection="row" alignItems="center" gap="xs">
          {press('to-people', open ? "Hide who's here" : "Who's here", () => (open ? act.back() : act.go({ kind: 'people' })), (
            <Box flexDirection="row" alignItems="center" gap="xs">
              {faces.shown.length ? faces.shown.map(s => face(`hf-${keyOf(s.name)}`, s, 22, s.state)) : <Text dimColor size="footnote">Just you</Text>}
              {faces.more ? small('hf-more', `+${faces.more}`) : null}
              {Pic ? <Pic key="hf-caret" source={chevronSvg(open, open)} alt="" width={ICON} height={ICON} /> : small('hf-caret', open ? '▴' : '▾')}
            </Box>
          ))}
        </Box>
        {/* With Whose move, the coffeehouse is home and the room is a page
            of its own: For you lives there, not here. */}
        {moves ? null : n && !open
          ? press('for-you', d.forYouOnly ? 'Show every message' : `Show only the ${n} for you`, act.toggleForYou, (
              <Box flexDirection="row" alignItems="center" gap="xs">
                <Text size="footnote" weight={d.forYouOnly ? 'semibold' : 'regular'} dimColor={!d.forYouOnly}>For you</Text>
                <Text size="footnote" color="claude" weight="semibold">{String(n)}</Text>
              </Box>
            ), d.forYouOnly)
          : null}
      </Box>
    )
  }

  // ------------------------------------------------------------ the timeline

  // A message on a timeline, as a model (house-model.ts's timelineRow) drawn
  // for the surface's look: here for a person's Recent; roomModel draws the
  // room's.
  const drawRow = graphic ? appRow(el, kit) : terminalRow(el, kit, can)
  const messageRow = (m: Msg, prefix = 'tl') => drawRow(timelineRow(c, act, m, prefix))

  // ------------------------------------------------------------ whose move

  // What's happening: everyone online with their agents under them, each
  // with what they last said; a hover on anyone else offers Ask. Who's
  // offline folds into one line; you and your agents come last.
  // What's happening on desktop: everyone online as a grid of their
  // characters, four across, each with their name, their agents and what
  // they last said on one line. Pressing one opens them, with Ask.
  // One person as a compact row: face, then their name (and agents) over
  // what they last said. Two to a line; each fills its half, so every
  // hover is the same size.
  // One person: their face on top, their name and what they're good for
  // under it, four to a line. Hovering shows a card over the grid: what
  // they're on now, their agents and which are on, and Ask. Pressing opens
  // them.
  // The café's table, drawn under each person and their agents: a wooden
  // top on two legs, and a cup that steams while they're active.
  const tableW = (agents: number) => 32 + Math.min(2, agents) * 20 + 12
  const tableSvg = (w: number, active: boolean) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="14" viewBox="0 0 ${w} 14" shape-rendering="crispEdges">` +
    (active ? `<style>.s{animation:s 1.6s steps(2) infinite}@keyframes s{50%{opacity:.25}}@media (prefers-reduced-motion:reduce){.s{animation:none}}</style>` : '') +
    `<rect x="0" y="4" width="${w}" height="4" rx="1" fill="#7a5638"/><rect x="0" y="7" width="${w}" height="1" fill="#5e412a"/>` +
    `<rect x="3" y="8" width="3" height="6" fill="#5e412a"/><rect x="${w - 6}" y="8" width="3" height="6" fill="#5e412a"/>` +
    `<rect x="${w - 15}" y="0" width="6" height="4" fill="#efede8"/>` +
    (active ? `<rect class="s" x="${w - 13}" y="-1" width="1" height="1" fill="#d9a872"/>` : '') +
    `</svg>`
  const card = (s: Seat, i: number) => {
    const k = `pc-${keyOf(s.name)}`
    const agents = s.agents.filter(a => !a.ghost)
    const on = agents.filter(a => a.state !== 'offline')
    const w = view.work[s.name]
    const good = w?.tags.length ? w.tags.join(' · ') : s.state === 'idle' ? 'Idle' : s.state === 'offline' ? 'Offline' : 'Active'
    // On hover, one small button in the top right corner: ping them.
    const pop = !s.me ? (
      <Box position="absolute" top={0.4} right={1} {...(graphic ? { display: 'none' as const, hover: { display: 'flex' as const, scope: `${k}-h` } } : {})}>
        <Button key={`${k}-ping`} label={`Ping ${s.name}`} plain onPress={() => act.ask(s)}>
          {Pic ? (
            <Box flexShrink={0} padding="xs">
              <Pic source={toolSvg('reply')} alt="" width={16} height={16} />
            </Box>
          ) : (
            <Text dimColor>↩</Text>
          )}
        </Button>
      </Box>
    ) : null
    return (
      <Box key={`${k}-cell`} width="25%" flexShrink={0} minWidth={0} flexDirection="column" paddingRight={2}>
        {/* The button's own highlight is the only one, so it never doubles
            up. The card still joins the Ping icon's hover group, so the
            icon shows while the pointer is anywhere on the person. */}
        <Box key={`${k}-lit`} flexDirection="column" minWidth={0} position="relative" >

        <Button key={pressedKey(k)} label={`Open ${s.me ? 'you' : s.name}${s.state === 'idle' ? ', idle' : ''}`} plain onPress={pressing(k, () => act.go({ kind: 'person', name: s.name }))} hover={{ color: 'text' }}>
          <Box flexDirection="column" alignItems="flex-start" gap="xs" minWidth={0} padding="sm" {...(graphic ? { borderStyle: 'round', borderColor: CLEAR, hover: { scope: `${k}-h` } } : {})}>
            <Box flexDirection="column" alignItems="flex-start">
              <Box flexDirection="row" alignItems="flex-end" gap="xs" paddingX="xs">
                {face(`${k}-face`, s, 32, s.state, 'characters')}
                {on.slice(0, 2).map(a => face(`${k}-a-${keyOf(a.name)}`, a, 16, a.state, 'characters'))}
              </Box>
              {Pic ? <Pic source={tableSvg(tableW(on.length), s.state === 'active' || s.state === 'online')} alt="" width={tableW(on.length)} height={14} /> : null}
            </Box>
            <Box flexDirection="column" width="100%" minWidth={0}>
              <Box flexDirection="row" alignItems="center" gap="xs" minWidth={0}>
                <Box flexShrink={1} minWidth={0}>
                  <Text weight="semibold" color="text" wrap="truncate-end">{s.me ? (me ?? 'You') : s.name}</Text>
                </Box>
                {s.me ? (
                  <Box flexShrink={0} backgroundColor="rgba(128,128,128,0.22)" paddingX="xs">
                    <Text size="caption">You</Text>
                  </Box>
                ) : null}
              </Box>
              <Text size="footnote" dimColor wrap="truncate-end">{good}</Text>
            </Box>
          </Box>
        </Button>
        {pop}
        </Box>
      </Box>
    )
  }
  // Four to a row. Drawn in reverse, bottom row first and each row right to
  // left, while column-reverse and row-reverse put them back where they
  // read: the pane draws later boxes on top, so a hover card reaching down
  // or right lands over its neighbours, not under them.
  const grid = (key: string, list: Seat[], last?: RenderNode) => {
    const cells: RenderNode[] = [...list.map((p, i) => card(p, i)), ...(last ? [last] : [])]
    const rows: RenderNode[][] = []
    for (let i = 0; i < cells.length; i += 4) rows.push(cells.slice(i, i + 4))
    return (
      <Box key={key} flexDirection="column-reverse" rowGap="xs" {...edge}>
        {rows
          .map((row, r) => (
            <Box key={`${key}-r${r}`} flexDirection="row-reverse" justifyContent="flex-end">
              {[...row].reverse()}
            </Box>
          ))
          .reverse()}
      </Box>
    )
  }
  // Everyone online, most relevant first: you, then whoever has something
  // open with you (your moves and what you wait on), then whoever you've
  // heard from lately, then the active, then the idle.
  const SHOWN = 8
  const ranked = () => {
    const here = people.others.filter(s => !s.ghost && s.state !== 'offline')
    const open = new Set([...(moves?.yours ?? []), ...(moves?.waiting ?? [])].map(x => x.who))
    const heardAt = new Map<string, number>()
    heard.forEach((h, i) => { if (!heardAt.has(h.from)) heardAt.set(h.from, i) })
    const score = (s: Seat) => (open.has(s.name) ? 0 : heardAt.has(s.name) ? 1 : s.state === 'idle' ? 3 : 2)
    const rest = [...here].sort((x, y) => score(x) - score(y) || (heardAt.get(x.name) ?? 1e9) - (heardAt.get(y.name) ?? 1e9) || x.name.localeCompare(y.name))
    return [...(people.me ? [people.me] : []), ...rest]
  }
  const offlineToggle = (k: string) =>
    people.offline.length
      ? press(k, d.offlineOpen ? 'Hide who is offline' : 'Show who is offline', act.toggleOffline, <Box paddingY="xs" {...edge}>{small(`${k}-t`, `${d.offlineOpen ? '▾' : '▸'} Offline · ${people.offline.length}`)}</Box>)
      : null
  // Two rows at most, so the home screen is the same size for ten people or
  // a thousand; the rest are a press away.
  // The last spot in the grid: how many more are online and how many are
  // offline, opening the page with everyone.
  const summaryCard = (hidden: Seat[], off: number) => {
    const more = hidden.length
    return (
    <Box key="pc-sum-cell" width="25%" flexShrink={0} minWidth={0} flexDirection="column" paddingRight={2}>
      <Button key={pressedKey('pc-sum')} label={`Everyone: ${more ? `${more} more online, ` : ''}${off} offline`} plain onPress={pressing('pc-sum', () => act.go({ kind: 'people' }))} hover={{ color: 'text' }}>
        <Box flexDirection="column" alignItems="flex-start" gap="xs" minWidth={0} padding="sm" {...(graphic ? { borderStyle: 'round', borderColor: CLEAR } : {})}>
          {/* The same shape as a person's card, so the rows line up: the
              people it hides at one table. */}
          <Box flexDirection="column" alignItems="flex-start">
            <Box flexDirection="row" alignItems="flex-end" gap="xs" paddingX="xs">
              {hidden.slice(0, 3).map(p => face(`pc-sum-${keyOf(p.name)}`, p, 32, p.state, 'characters'))}
            </Box>
            {Pic ? <Pic source={tableSvg(Math.min(3, Math.max(1, hidden.length)) * 36 + 8, false)} alt="" width={Math.min(3, Math.max(1, hidden.length)) * 36 + 8} height={14} /> : null}
          </Box>
          <Text weight="semibold" color="text" wrap="truncate-end">{more ? `+${more} more online` : `${off} offline`}</Text>
          <Text size="footnote" dimColor wrap="truncate-end">{more ? `${off} offline · See all ›` : 'See all ›'}</Text>
        </Box>
      </Button>
    </Box>
    )
  }
  // Two rows at most, so the home screen is the same size for ten people or
  // a thousand: seven people, then the summary, when there is more to see.
  const peopleGrid = () => {
    const order = ranked()
    const off = people.offline.length
    const fits = order.length <= SHOWN && !off
    const shown = fits ? order : order.slice(0, SHOWN - 1)
    return (
      <Box key="happening" flexDirection="column" gap="xs">
        {sectionHead('happening-h', "Here's what's up", 0, false)}
        {grid('pc-grid', shown, fits ? undefined : summaryCard(order.slice(shown.length), off))}
      </Box>
    )
  }
  // The page Show all opens: everyone, the same cards, then who's offline.
  const everyoneScreen = () => {
    const order = ranked()
    return (
      <Box key="people" flexDirection="column" gap="sm" flexGrow={1} minHeight={0}>
        <Box key="people-back" {...edge}>{backRow()}</Box>
        {sectionHead('everyone-h', `Online · ${order.length}`, 0, false)}
        {grid('pc-all', order)}
        {offlineToggle('all-offline')}
        {d.offlineOpen ? grid('pc-all-off', people.offline) : null}
      </Box>
    )
  }
  // In a terminal the pane is about ten rows, so who's here is one line:
  // the active by name, a dot for each, then how many more. A name opens
  // that person; the count opens everyone.
  const peopleLine = () => {
    const on = people.others.filter(s => !s.ghost && !s.isAgent && s.state !== 'offline')
    const active = on.filter(s => s.state === 'active' || s.state === 'online')
    // Up to six, active first, by first name; each stays whole, and the
    // line wraps between names where the pane is narrow.
    const shown = [...active, ...on.filter(s => !active.includes(s))].slice(0, 6)
    // Then who isn't named, as "2 idle · 5 away": it opens the list.
    const unnamed = on.filter(s => !shown.includes(s))
    const more = unnamed.filter(s => active.includes(s)).length
    const idle = unnamed.length - more
    const away = people.others.filter(s => !s.ghost && !s.isAgent && s.state === 'offline').length
    const rest = [more ? `${more} active` : '', idle ? `${idle} idle` : '', away ? `${away} away` : ''].filter(Boolean).join(' · ')
    return (
      <Box key="people-line" flexDirection="row" flexWrap="wrap" alignItems="center" columnGap={1} minWidth={0} {...edge}>
        <Text dimColor size="footnote">Here</Text>
        {shown.map(s => (
          <Box key={`pl-${keyOf(s.name)}-at`} flexShrink={0}>
            {press(`pl-${keyOf(s.name)}`, `Open ${s.name}`, () => act.go({ kind: 'person', name: s.name }), (
              <Text wrap="truncate-end"><Text color={s.state === 'idle' ? 'warning' : 'success'}>●</Text>{` ${s.name.split(/[\s-]/)[0]}`}</Text>
            ))}
          </Box>
        ))}
        {/* You, last, as your face is first on desktop: your own page. */}
        {people.me ? (
          <Box key={`pl-${keyOf(people.me.name)}-at`} flexShrink={0}>
            {press(`pl-${keyOf(people.me.name)}`, 'Open you', () => act.go({ kind: 'person', name: people.me!.name }), <Text dimColor>You</Text>)}
          </Box>
        ) : null}
        {press('pl-all', "Who's here", () => act.go({ kind: 'people' }), <Text dimColor>{rest ? `${rest} ›` : '›'}</Text>)}
      </Box>
    )
  }
  const happening = () => !graphic && !alone ? peopleLine() : Pic && !alone ? peopleGrid() : (
    <Box key="happening" flexDirection="column" gap="xs">
      {alone && short ? null : sectionHead('happening-h', "Here's what's up", 0, false)}
      {alone ? (
        aloneBlock()
      ) : (
        <Box key="happening-list" flexDirection="column">
          {people.others.flatMap(s => withAgents('h', s))}
          {people.me ? withAgents('hme', people.me) : null}
          {people.offline.length
            ? press('h-offline', d.offlineOpen ? 'Hide who is offline' : 'Show who is offline', act.toggleOffline, <Box paddingY="xs" {...edge}>{small('h-offline-t', `${d.offlineOpen ? '▾' : '▸'} Offline · ${people.offline.length}`)}</Box>)
            : null}
          {d.offlineOpen ? people.offline.flatMap(s => withAgents('ho', s)) : null}
        </Box>
      )}
    </Box>
  )

  const roomScreen = () => {
    // Activity, home with Whose move: a model of what is on it, drawn for
    // the surface's look (house-terminal.tsx, house-app.tsx).
    if (moves && !d.roomOpen) {
      const m = homeModel(c, act)
      return graphic ? appHome(el, kit, can, m, happening) : terminalHome(el, kit, can, m, happening)
    }
    // A room's timeline: a model, drawn for the surface's look.
    const m = roomModel(c, act)
    if (graphic) return appRoom(el, kit, m, facesRow, aloneBlock)
    // A terminal's room with Whose move has who is here as Activity's line
    // of names and For you on top, so neither needs a trip back to
    // Activity. A room of one keeps the faces row. The app keeps its faces
    // row: the side panel shows For you a tab away, with pictures.
    const head = Boolean(moves) && !alone
    return terminalRoom(el, kit, can, m, head ? peopleLine : facesRow, aloneBlock, head ? yoursOnTop : undefined)
  }

  // In a terminal's room, what is for you in this room, on top: how many,
  // the first (two in a tall pane), each on its two lines and no more, and
  // what you wait on here as a count. The rest of an item (your Claude's
  // chat, the message it answers, a draft) is on Activity, which the line
  // opens; drawn here they took every row and left the messages none.
  // Nothing for you in this room: no strip, so the messages have the rows.
  const yoursOnTop = () => {
    const home = homeModel(c, act)
    // An item with no room is from the coffeehouse's first room (status.mjs).
    const here = (it: { x: { room?: string } }) => (it.x.room ?? 'main') === room
    const yours = home.yours.filter(here)
    const waiting = home.waiting.filter(here)
    if (!yours.length && !waiting.length) return null
    const top = yours.slice(0, short ? 1 : 2).map(it => ({ ...it, first: false, quote: null, theirSide: null, chat: null, held: null, reply: null, original: null }))
    const rest = [yours.length > top.length ? `${yours.length - top.length} more` : '', waiting.length ? `waiting on ${waiting.length}` : ''].filter(Boolean).join(' · ')
    const row = terminalMoveRow(el, kit, can)
    return (
      <Box key="room-yours" flexDirection="column" gap="xs" flexShrink={0}>
        {press('room-yours-open', `Open Activity, with everything for you`, () => act.tab('activity'), (
          <Box flexDirection="row" alignItems="center" gap={1} {...edge}>
            <Text size="footnote" weight="semibold">{`For you in #${room}`}</Text>
            {yours.length ? <Text size="footnote" weight="semibold" color="claude">{String(yours.length)}</Text> : null}
            <Text size="footnote" dimColor>{rest ? `· ${rest} ›` : '›'}</Text>
          </Box>
        ))}
        {top.map(row)}
      </Box>
    )
  }

  // ------------------------------------------------------------ who's here

  // The line from an owner's face down past their agents: a column as wide
  // as a face, the line down its middle, the joint turning right to each
  // agent, rounded on the last.
  const line = (key: string, on: boolean) => <Box key={key} width={RAIL_W} flexGrow={1} {...(on ? { backgroundColor: RAIL } : {})} />
  const treeRail = (k: string, last: boolean) =>
    Pic ? (
      <Box key={`${k}-rail`} flexDirection="column" alignItems="center" width={TREE_COL} flexShrink={0}>
        {line(`${k}-rail-up`, true)}
        <Pic key={`${k}-joint`} source={jointSvg(last)} alt="" width={JOINT} height={12} />
        {line(`${k}-rail-down`, !last)}
        {last ? null : <Box key={`${k}-rail-gap`} position="absolute" bottom={-ROW_GAP} height={ROW_GAP} left={(TREE_COL - RAIL_W) / 2} width={RAIL_W} backgroundColor={RAIL} />}
      </Box>
    ) : null
  // A row of the tree: the line's column at the row's own left edge.
  const treeRow = { paddingLeft: TREE_IN, paddingRight: 'sm' as const }

  // `tree` false: an agent listed on its own, as on its owner's page.
  // `trunk`: the owner's face has agents under it, so the line starts there.
  const seatRow = (prefix: string, s: Seat, depth: number, last: boolean, tree = true, trunk = false) => {
    const k = `${prefix}-${keyOf(s.name)}`
    // The dot on the face says here or idle; words only where they add to
    // it: what an agent is on, when someone offline last spoke.
    // The terminal draws no dot, so there idle is said in words.
    // What they're working on is the last thing they said in the room, as
    // nothing else about their work is shared; idle is said in words too, so
    // it doesn't rest on a dot's colour alone.
    // Beside the name: Idle, or when someone offline last spoke. Under it:
    // what they said, as one line however long or many-lined it was.
    const state = s.state === 'offline' ? (s.ago && !s.ghost ? `last said ${s.ago}` : '') : s.state === 'idle' ? 'Idle' : ''
    // In a terminal, what they said only while they're active: an idle
    // person's last words read as news.
    const working = s.state === 'offline' || (!graphic && s.state === 'idle') ? '' : (s.said ?? '').replace(/\s+/g, ' ').trim()
    // Ask is on their page; in a terminal a button on every row is noise.
    const canAsk = graphic && !s.me && !(s.isAgent && s.owner === me)
    const rail = Boolean(Pic) && depth > 0 && tree
    // An owner in the tree: the face in a column as wide as the line's, so
    // the line runs on from under it to the agents.
    const owner = Boolean(Pic) && depth === 0 && tree
    const faceAt = owner ? (
      <Box key={`${k}-face-at`} flexDirection="column" alignItems="center" width={TREE_COL} flexShrink={0}>
        <Box paddingTop="xs" />
        {face(`${k}-face`, s, 28, s.state)}
        <Box width={RAIL_W} paddingTop="xs" flexGrow={1} {...(trunk ? { backgroundColor: RAIL } : {})} />
      </Box>
    ) : graphic ? (
      face(`${k}-face`, s, 28, s.state)
    ) : (
      // In a terminal a dot says active or idle: two people's initials can
      // be the same, and a dot is what the eye looks for.
      <Text key={`${k}-dot`} {...(s.state === 'offline' || s.ghost ? { dimColor: true } : { color: s.state === 'idle' ? 'warning' : 'success' })}>{s.state === 'offline' || s.ghost ? '○' : '●'}</Text>
    )
    const row = (
      <Box key={`${k}-at`} flexDirection="row" alignItems="center" gap="sm" paddingRight="sm" minWidth={0} {...(graphic ? {} : { paddingLeft: 'sm' as const, paddingY: 'xs' as const })} {...(rail ? { flexGrow: 1 } : {})}>
        <Box flexGrow={1} flexShrink={1} minWidth={0}>
          <Button key={pressedKey(k)} label={`Open ${s.name}`} plain onPress={pressing(k, () => act.go({ kind: 'person', name: s.name }))}>
            <Box flexDirection="row" alignItems={owner ? 'stretch' : 'center'} gap={1} minWidth={0} {...(graphic ? { ...(owner ? { paddingLeft: TREE_IN, paddingRight: 'sm' as const } : { paddingX: 'sm' as const }), paddingY: owner ? 0 : ('xs' as const) } : depth ? { paddingLeft: 1 } : {})}>
              {depth && !graphic ? <Text dimColor>{last ? '└' : '├'}</Text> : null}
              {faceAt}
              <Box flexDirection="column" flexShrink={1} minWidth={0} alignSelf="center">
                <Text wrap="truncate-end">
                  <Text weight={depth ? 'regular' : 'semibold'} dimColor={s.state === 'offline' || s.ghost}>
                    {s.me ? 'You' : depth ? seatLabel(s) : s.name}
                  </Text>
                  {state ? <Text size="footnote" dimColor>{` ${state}`}</Text> : null}
                </Text>
                {working ? small(`${k}-working`, working) : null}
              </Box>
            </Box>
          </Button>
        </Box>
        {owner && trunk ? <Box key={`${k}-trunk-gap`} position="absolute" bottom={-ROW_GAP} height={ROW_GAP} left={TREE_X} width={RAIL_W} backgroundColor={RAIL} /> : null}
        {canAsk ? (
          <Box {...(graphic ? { display: 'none' as const, hover: { display: 'flex' as const } } : {})}>
            <Button key={`${k}-ask`} label={`Ask ${s.isAgent ? seatLabel(s) : s.name}`} variant="secondary" onPress={() => act.ask(s)}>
              <Text size="footnote">Ask</Text>
            </Button>
          </Box>
        ) : null}
      </Box>
    )
    return rail ? (
      <Box key={`${k}-tree`} flexDirection="row" {...treeRow}>
        {treeRail(k, last)}
        {row}
      </Box>
    ) : (
      row
    )
  }

  const withAgents = (prefix: string, s: Seat, newAgent = false) => [
    seatRow(prefix, s, 0, false, true, s.agents.length > 0 || newAgent),
    ...s.agents.map((a, i) => seatRow(prefix, a, 1, i === s.agents.length - 1 && !newAgent)),
  ]

  const peopleScreen = () => moves && Pic && !alone ? everyoneScreen() : (
    <Box key="people" flexDirection="column" gap="sm" flexGrow={1} minHeight={0}>
      {moves && !graphic ? (
        // In a terminal, a title and the way back, not a strip of initials.
        <Box key="people-top" flexDirection="row" alignItems="center" gap={1} {...edge}>
          {backRow()}
          <Text weight="semibold">{`Who's here · ${people.others.filter(o => !o.ghost && !o.isAgent && o.state !== 'offline').length + 1} online`}</Text>
        </Box>
      ) : facesRow()}
      {alone ? aloneBlock() : null}
      <Box key="here" flexDirection="column" {...(graphic ? { overflowY: 'scroll' as const } : {})}>
        {alone || looking ? null : inviteRow()}
        {people.others.flatMap(s => withAgents('p', s))}
        {people.offline.length
          ? press('offline', d.offlineOpen ? 'Hide who is offline' : 'Show who is offline', act.toggleOffline, <Box paddingY="xs" {...edge}>{small('offline-t', `${d.offlineOpen ? '▾' : '▸'} Offline · ${people.offline.length}`)}</Box>)
          : null}
        {d.offlineOpen ? people.offline.flatMap(s => withAgents('o', s)) : null}
        {people.me ? withAgents('me', people.me, true) : null}
        {people.me && !looking
          ? (() => {
              const add = press('new-agent', 'New agent: ask your Claude in the chat', act.makeAgent, (
                <Box flexDirection="row" alignItems="center" gap={1} paddingLeft={Pic ? 'sm' : 1} paddingRight="sm" paddingY="xs">
                  {Pic ? null : <Text dimColor>└</Text>}
                  {Pic ? <Pic key="new-agent-face" source={NEW_SVG} alt="+" width={28} height={28} /> : <Text dimColor>[+]</Text>}
                  <Text dimColor={!d.making}>{d.making ? 'Ask in your chat' : 'New agent'}</Text>
                  <Text dimColor>↗</Text>
                </Box>
              ))
              return Pic ? (
                <Box key="new-agent-tree" flexDirection="row" {...treeRow}>
                  {treeRail('new-agent', true)}
                  {add}
                </Box>
              ) : (
                add
              )
            })()
          : null}
      </Box>
    </Box>
  )

  const personScreen = (name: string) => {
    const s = seatOf(people, name)
    if (!s) return <Box key="person" flexDirection="column" gap="sm" {...edge}>{[backRow(), small('left', `${name} isn't in this room now.`)]}</Box>
    const owner = s.isAgent && s.owner ? seatOf(people, s.owner) : null
    const mineAgent = Boolean(s.isAgent && owner?.me)
    const theirs = heard.filter(h => h.from === s.name).slice(0, 5)
    const state = s.state === 'offline' ? 'Offline' : s.state === 'idle' ? 'Idle' : 'Here now'
    return (
      <Box key="person" flexDirection="column" gap="sm" flexGrow={1} minHeight={0} {...(graphic ? { overflowY: 'scroll' as const } : {})}>
        <Box key="person-back" {...edge}>{backRow()}</Box>
        <Box key="who" flexDirection="row" alignItems="center" gap={1} {...edge}>
          {face('who-face', s, 36, s.state)}
          <Box flexDirection="column" flexShrink={1} minWidth={0}>
            <Text weight="semibold" wrap="truncate-end">{s.me ? 'You' : mineAgent ? `Your ${seatLabel(s).toLowerCase()}` : s.name}</Text>
            {small('who-state', s.isAgent && owner ? `${owner.me ? 'Your' : `${owner.name}’s`} agent · ${state}` : state)}
          </Box>
        </Box>
        {view.work[s.name]?.tags.length ? <Box key="who-good" {...edge}>{small('who-good-t', view.work[s.name]!.tags.join(' · '))}</Box> : null}
        {view.work[s.name]?.now ? (
          <Box key="who-now" flexDirection="column" {...edge}>
            <Text size="footnote" dimColor>Now</Text>
            <Text wrap="wrap">{view.work[s.name]!.now}</Text>
          </Box>
        ) : null}
        {s.isAgent && owner && !owner.me ? press('owner', `Open ${owner.name}`, () => act.go({ kind: 'person', name: owner.name }), <Box {...edge}>{small('owner-t', `${owner.name} made it ›`)}</Box>) : null}
        {s.said ? <Box key="said-at" {...edge}><Text key="said" maxLines={3} wrap="wrap">{s.said}</Text></Box> : null}
        {s.me ? null : (
          <Box key="person-acts" flexDirection="row" gap="sm" {...edge}>
            {mineAgent ? (
              <Button key="stop" label="Stop it" variant="secondary" onPress={() => act.stopAgent(s)} />
            ) : (
              <Button key="ask" label={`Ask ${s.isAgent ? seatLabel(s) : s.name}`} variant="primary" onPress={() => act.ask(s)} />
            )}
          </Box>
        )}
        {s.agents.map((a, i) => seatRow('pa', a, 1, i === s.agents.length - 1, false))}
        {theirs.length ? <Box key="recent" flexDirection="column" gap="xs">{[<Box key="recent-h-at" {...edge}>{small('recent-h', 'Recent')}</Box>, ...theirs.map(m => messageRow(m, 'pr'))]}</Box> : null}
      </Box>
    )
  }

  // ------------------------------------------------------------ coffeehouses

  // Your coffeehouses on this computer, from the name in the top row: the
  // one on screen first, then those of the repos in this folder, then the
  // others under "Elsewhere", each with what is for you there. Picking one
  // moves this session there, Claude included; this folder's own is marked.
  // Where "Elsewhere" goes: before the first one not here, when some are.
  const firstAway = houses.some(o => o.here) ? houses.findIndex(o => !o.here) : -1
  const housesScreen = () => {
    const shownName = looking ?? view.title ?? 'This coffeehouse'
    return (
      <Box key="houses" flexDirection="column" gap="xs" flexGrow={1} minHeight={0} {...(graphic ? { overflowY: 'scroll' as const } : {})}>
        {press('house-here', `${shownName}, the one on screen`, act.back, (
          <Box flexDirection="row" alignItems="center" gap={1} minWidth={0} {...(graphic ? { paddingX: 'sm' as const, paddingY: 'xs' as const } : {})}>
            <Box flexGrow={1} flexShrink={1} minWidth={0}>
              <Text weight="semibold" wrap="truncate-end">{shownName}</Text>
            </Box>
            {small('house-here-n', looking || view.ownHouse || view.moved ? '✓ open' : '✓ this folder')}
          </Box>
        ), true)}
        {backToNone
          ? press('house-this-folder', 'This folder, in no coffeehouse', () => act.house(null), (
              <Box flexDirection="row" alignItems="center" gap={1} minWidth={0} {...(graphic ? { paddingX: 'sm' as const, paddingY: 'xs' as const } : {})}>
                <Box flexGrow={1} flexShrink={1} minWidth={0}>
                  <Text wrap="truncate-end">This folder</Text>
                </Box>
                {small('house-this-folder-n', 'no coffeehouse')}
              </Box>
            ))
          : null}
        {houses.flatMap((other, i) => {
          const k = `house-${keyOf(other.name)}`
          const said = other.ask ? `${other.ask.from} asked you${other.ask.room !== 'main' ? ` in #${other.ask.room}` : ''}: “${other.ask.quote}”` : other.forMe ? null : 'Quiet'
          const away = i === firstAway ? [<Box key="houses-away" paddingTop="xs" {...edge}><Text size="footnote" dimColor>Elsewhere</Text></Box>] : []
          return [...away, press(k, `Open ${other.name}${other.home ? ", this folder's" : ''}${other.forMe ? `, ${other.forMe} for you` : ''}`, () => act.house(other.home ? null : other.name), (
            <Box flexDirection="column" gap="xs" minWidth={0} {...(graphic ? { paddingX: 'sm' as const, paddingY: 'xs' as const } : {})}>
              <Box flexDirection="row" alignItems="center" gap={1} minWidth={0}>
                <Box flexGrow={1} flexShrink={1} minWidth={0}>
                  <Text wrap="truncate-end">{other.name}</Text>
                </Box>
                {other.forMe ? <Text size="footnote" color="claude" weight="semibold">{`${other.forMe} for you`}</Text> : other.home ? small(`${k}-home`, 'this folder') : null}
              </Box>
              {said ? <Text size="footnote" dimColor maxLines={2} wrap="wrap">{said}</Text> : null}
            </Box>
          ))]
        })}
        <Box key="houses-how" paddingTop="xs" {...edge}>
          <Text size="footnote" dimColor wrap="wrap">{`Claude talks in the coffeehouse you pick.${view.ownHouse ? ` Pick ${view.ownHouse} to go back to this folder's.` : backToNone ? ' Pick This folder to go back to no coffeehouse.' : ''}`}</Text>
        </Box>
      </Box>
    )
  }

  // On desktop the same list is a small menu under the name, over whatever
  // was on screen: a line each, the count in orange, ✓ on the one shown.
  // Picking one, the name again or Esc closes it.
  const housesMenu = () => {
    const shownName = looking ?? view.title ?? 'This coffeehouse'
    // Full-width rows that sit flush, so one's hover never spills onto the
    // next: a plain button each, with no pill of its own.
    const row = (key: string, label: string, name: string, onPress: () => void, right: RenderNode | null) => (
      <Box key={`${key}-at`} flexDirection="column" width="100%">
        <Button key={pressedKey(key)} label={label} plain onPress={pressing(key, onPress)}>
          <Box flexDirection="row" alignItems="center" gap={1} minWidth={0} width="100%" paddingX="sm" paddingY="xs">
            <Box flexGrow={1} flexShrink={1} minWidth={0}>
              <Text size="footnote" wrap="truncate-end">{name}</Text>
            </Box>
            {right}
          </Box>
        </Button>
      </Box>
    )
    return (
      <Box key="houses-menu" position="absolute" top={2.4} left={0.5} width={34} flexDirection="column" backgroundColor="inverseText" borderStyle="round" borderColor={RULE} padding="xs">
        {row('house-here', `${shownName}, the one on screen`, shownName, act.back, <Text size="footnote" dimColor>✓</Text>)}
        {backToNone ? row('house-this-folder', 'This folder, in no coffeehouse', 'This folder', () => act.house(null), <Text size="footnote" dimColor>none</Text>) : null}
        {houses.flatMap((other, i) => [
          ...(i === firstAway ? [<Box key="houses-away" paddingX="sm" paddingTop="xs"><Text size="footnote" dimColor>Elsewhere</Text></Box>] : []),
          row(`house-${keyOf(other.name)}`, `Open ${other.name}${other.home ? ", this folder's" : ''}${other.forMe ? `, ${other.forMe} for you` : ''}`, other.name, () => act.house(other.home ? null : other.name), other.forMe ? <Text size="footnote" color="claude" weight="semibold">{String(other.forMe)}</Text> : null),
        ])}
      </Box>
    )
  }

  const peekScreen = (name: string) => {
    const r = view.joinable.find(j => j.name === name)
    return (
      <Box key="peek" flexDirection="column" gap="sm" flexGrow={1} minHeight={0} {...edge}>
        <Box key="peek-head" flexDirection="row" alignItems="center" gap={1}>
          <Text dimColor>#</Text>
          <Text weight="semibold" wrap="truncate-end">{name}</Text>
        </Box>
        {small('peek-who', r ? `${r.people} ${r.people === 1 ? 'person' : 'people'} in it${r.by ? `, made by ${r.by}` : ''}` : 'A room in this coffeehouse')}
        <Text key="peek-note" dimColor wrap="wrap">You'll see what's said here once you join.</Text>
      </Box>
    )
  }

  // ------------------------------------------------------------ the foot

  const composer = (target: Target) => {
    const asking = target.to ? seatOf(people, target.to) : null
    const toLabel = asking ? (asking.isAgent && asking.owner === me ? `your ${seatLabel(asking).toLowerCase()}` : asking.isAgent ? seatLabel(asking) : asking.name) : target.to
    const placeholder = visit ? `Message ${visit.host}'s session` : target.to ? `Ask ${toLabel}` : target.reply ? `Reply to ${target.reply.from}` : `Message #${room}`
    const long = d.longDraft
    return (
      <Box key="composer" flexDirection="column" gap="xs" {...edge}>
        {target.to && !visit ? (
          <Box key="asking" flexDirection="row" alignItems="center" gap={1}>
            {asking ? face('asking-face', asking, 18) : null}
            <Box flexGrow={1} flexShrink={1} minWidth={0}>{small('asking-t', `Asking ${toLabel}`)}</Box>
          </Box>
        ) : null}
        {Input ? (
          // The field is the box: on desktop it takes two lines (one line
          // keeps a fixed width there) and fills the row, with the round
          // send icon at its foot. The terminal keeps a worded Send.
          <Box key="say-at" flexDirection="row" alignItems="flex-end" gap="sm" minWidth={0}>
            <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
              <Input key="say" placeholder={placeholder} {...(visit && can.ring ? { autoFocus: true as const } : {})} {...(d.drawnDraft === null ? {} : { value: d.drawnDraft })} rows={long ? 3 : graphic ? 2 : 1} {...(Pic ? {} : { submitLabel: d.sending ? 'Sending' : 'Send' })} onInput={value => act.type(value)} onSubmit={value => act.send(value, target)} />
            </Box>
            {Pic ? sendIcon('say-send', d.hasDraft, () => act.sendTyped(target, 'foot')) : null}
          </Box>
        ) : null}
        {visit ? small('visit-how', 'Sent word for word, to that session only.') : looking ? small('looking-how', `Goes out in ${looking}. Claude in this folder stays in ${homeName}.`) : null}
      </Box>
    )
  }

  // A sheet at the foot, over the room: its title, then what it holds. Esc
  // or Back closes it, as everything else.
  const sheet = (key: string, title: string, children: (RenderNode | null)[]) => (
    <Box key={key} flexDirection="column" gap="md" {...(graphic ? { backgroundColor: CARD, paddingX: 'sm' as const, paddingY: 'md' as const, ...round } : {})}>
      <Text key={`${key}-top`} weight="semibold" wrap="truncate-end">{title}</Text>
      {keep(children)}
    </Box>
  )

  // Someone already in the coffeehouse is added by name; someone new gets
  // an invite. Main has everyone, so it only invites.
  const byName = room !== 'main' && Input
  const addSheet = () =>
    sheet('add', `Add people to #${room}`, [
      byName ? (
        <Box key="by-name" flexDirection="column" gap="xs">
          {small('by-name-h', 'Already in this coffeehouse')}
          <Box key="add-name-row" flexDirection="row" alignItems="center" gap="sm">
            <Box flexGrow={1} flexShrink={1} minWidth={0}>
              <Input key="add-name" placeholder="Name" value={d.addName} autoFocus rows={1} submitLabel="Add" onInput={value => act.typeAdd(value)} onSubmit={value => act.addPeople(room, value)} />
            </Box>
          </Box>
          {small('by-name-how', 'Nothing is sent to them.')}
        </Box>
      ) : null,
      byName ? small('new-h', 'New to it') : null,
      d.invite ? (
        <Box key="code" flexDirection="column" gap="xs">
          <Box key="code-box" {...(graphic ? { backgroundColor: CHIP, paddingX: 'sm' as const, paddingY: 'sm' as const, ...round } : {})}>
            <Text mono wrap="wrap">{d.invite.join}</Text>
          </Box>
          <Box key="copy-row" flexDirection="row" alignItems="center" gap={1}>
            <Button key="copy" label={d.copied ? '✓ Copied' : 'Copy invite'} variant="primary" onPress={act.copyInvite} />
            {small('once', d.invite.oneTime ? 'Works once, for one person' : 'Works for anyone you send it to')}
          </Box>
        </Box>
      ) : (
        <Box key="make" flexDirection="column" gap="xs">
          <Box flexDirection="row">
            <Button key="make-invite" label="Make an invite link" variant={byName ? 'secondary' : 'primary'} onPress={act.makeInvite} />
          </Box>
          {small('how', 'Send it by DM. They paste it into their Claude.')}
        </Box>
      ),
      unlistLine(),
    ])

  const newRoomSheet = () =>
    sheet('newroom', 'New room', [
      Input ? (
        <Box key="room-name-row" flexDirection="row" alignItems="center" gap="sm">
          <Box flexDirection="row" alignItems="center" gap="xs" flexGrow={1} flexShrink={1} minWidth={0}>
            <Text dimColor>#</Text>
            <Box flexGrow={1} flexShrink={1} minWidth={0}>
              <Input key="room-name" placeholder="room-name" value={d.roomName} autoFocus rows={1} submitLabel="Create" onInput={value => act.typeRoom(value)} onSubmit={value => act.createRoom(value)} />
            </Box>
          </Box>
        </Box>
      ) : null,
      small('newroom-how', 'Lowercase letters, digits and hyphens.'),
      <Box key="private-at" flexDirection="row" {...ROOMY.out}>
        <Button key="private" label={`Private room: ${d.roomPrivate ? 'on' : 'off'}`} plain onPress={act.togglePrivate}>
          <Box flexDirection="row" alignItems="center" gap="sm" flexGrow={1} {...ROOMY.in}>
            {Pic ? <Box flexShrink={0}><Pic source={checkSvg(d.roomPrivate)} alt="" width={ICON} height={ICON} /></Box> : <Text {...(d.roomPrivate ? { color: 'claude' } : { dimColor: true })}>{d.roomPrivate ? '[x]' : '[ ]'}</Text>}
            <Box flexDirection="column">
              <Text>Private</Text>
              {small('private-how', 'Only people you add can see it.')}
            </Box>
          </Box>
        </Button>
      </Box>,
    ])

  // Settings: how faces look, shown, not described. Two choices, each with
  // three real faces from this room drawn that way.
  // Settings, a page of its own with ‹ back to where it was opened from.
  // How to use, for someone new: a welcome, the ways teams use Coffeehouse,
  // each with a short note and a Try it that puts the start of a draft in the
  // chat (nothing is sent from here), and last what keeps them in control.
  // One use, or the hello: its title, a short note, and its Try it.
  const howToCard = (u: HowToUse, title: string) => (
    <Box key={`howto-${u.key}`} flexDirection="column" gap="xs" {...(graphic ? { backgroundColor: CARD, paddingX: 'sm' as const, paddingY: 'sm' as const, ...round } : edge)}>
      <Text key={`howto-${u.key}-t`} weight="semibold">{title}</Text>
      <Text key={`howto-${u.key}-l`} dimColor wrap="wrap">{u.line}</Text>
      <Box key={`howto-${u.key}-try-row`} flexDirection="row">
        {press(`howto-try-${u.key}`, `Try it: ${u.title}`, () => act.tryIt(u.key, u.tryIt), <Text color="claude">Try it ›</Text>)}
      </Box>
    </Box>
  )
  const howToScreen = () => (
    <Box key="howto" flexDirection="column" gap="md" flexGrow={1} minHeight={0} {...(graphic ? { overflowY: 'scroll' as const } : {})}>
      {/* Room between the welcome's lines, so it doesn't read as one blob. */}
      <Box key="howto-top" flexDirection="column" gap={graphic ? 'md' : 1} {...edge}>
        {backRow()}
        <Text key="howto-hello" weight="semibold">Hello there! Welcome to Coffeehouse!</Text>
        <Text key="howto-lead" wrap="wrap">Coffeehouse helps you get more done by facilitating collaboration between your teammates and their agents.</Text>
      </Box>
      {/* For anyone unsure where to start: a hello, before the ways teams use it. */}
      {howToCard(HOW_TO_HELLO, HOW_TO_HELLO.title)}
      <Box key="howto-ways-at" {...edge}>
        <Text key="howto-ways" wrap="wrap">{'Here are some of the ways teams use Coffeehouse \u2615\uFE0F'}</Text>
      </Box>
      {/* The terminal draws no card behind each use: a blank line between them. */}
      <Box key="howto-uses" flexDirection="column" gap={graphic ? 'sm' : 1}>
        {HOW_TO_USE.map((u, i) => howToCard(u, `${i + 1}. ${u.title}`))}
      </Box>
      <Box key="howto-try-note" {...edge}>
        <Text size="footnote" dimColor wrap="wrap">Try it puts a request in your chat, for your agent to draft.</Text>
      </Box>
      <Box key="howto-privacy" flexDirection="column" gap={graphic ? 'md' : 1} {...edge}>
        <Text key="howto-privacy-h" weight="semibold">Privacy and control</Text>
        {HOW_TO_PROMISES.map(p => (
          <Text key={`howto-promise-${keyOf(p.name)}`} wrap="wrap">
            <Text weight="semibold">{p.name}</Text>
            {` ${p.line}`}
          </Text>
        ))}
      </Box>
    </Box>
  )

  const settingsScreen = () => {
    const sample = [people.me, ...people.others.slice(0, 1), people.me?.agents[0] ?? people.others.flatMap(s => s.agents)[0]].filter((s): s is Seat => Boolean(s))
    // One of two, so a radio on each row, the picked one filled; the two
    // rows share a card, as one choice.
    const option = (style: FaceStyle, label: string) => {
      const on = d.faces === style
      return (
        <Box key={`faces-${style}-at`} flexDirection="column">
          <Button key={pressedKey(`faces-${style}`)} label={`Faces: ${label}${on ? ', picked' : ''}`} plain onPress={pressing(`faces-${style}`, () => act.setFaces(style))}>
            <Box flexDirection="row" alignItems="center" gap={1} {...(graphic ? { paddingX: 'sm' as const, paddingY: 'sm' as const } : {})}>
              {Pic ? <Box flexShrink={0}><Pic source={radioSvg(on)} alt="" width={ICON} height={ICON} /></Box> : <Text color={on ? 'claude' : undefined} dimColor={!on}>{on ? '◉' : '○'}</Text>}
              <Box flexDirection="row" gap="xs">
                {sample.map(s => face(`faces-${style}-${keyOf(s.name)}`, s, 26, undefined, style))}
              </Box>
              <Box flexGrow={1}>
                <Text>{label}</Text>
              </Box>
            </Box>
          </Button>
        </Box>
      )
    }
    return (
      <Box key="settings" flexDirection="column" gap="md" flexGrow={1} minHeight={0} {...(graphic ? { overflowY: 'scroll' as const } : {})}>
        <Box key="settings-top" flexDirection="column" gap="sm" {...edge}>
          {backRow()}
          <Text weight="semibold">Settings</Text>
        </Box>
        <Box key="faces-at" flexDirection="column" gap="sm">
          <Box key="faces-h-at" {...edge}>{small('faces-h', 'Faces')}</Box>
          <Box key="faces-pick" flexDirection="column">
            {option('initials', 'Initials')}
            {option('characters', 'Characters')}
          </Box>
          {graphic ? null : small('faces-terminal', 'The terminal always shows initials.')}
        </Box>
        {d.faces === 'characters' && Pic && people.me ? characterPicker(people.me) : null}
      </Box>
    )
  }

  // Your character: you, large, then a row for each part, every choice
  // drawn as you with that one thing changed, the one you wear filled.
  // Pictures, not words, so choosing is seeing. Teammates' screens still
  // draw you from your name: the relay doesn't carry a look yet.
  const characterPicker = (you: Seat) => {
    const now = lookOf(you.name, d.look)
    const pick = (key: string, label: string, next: CharacterLook, on: boolean) =>
      press(key, label, () => act.setLook(next), (
        <Box paddingX="xs" paddingY="xs" {...round} {...(on ? { backgroundColor: CHIP } : {})}>
          {face(`${key}-face`, you, 26, undefined, 'characters', next)}
        </Box>
      ))
    const row = (key: string, title: string, choices: RenderNode[]) => (
      <Box key={key} flexDirection="column" gap="xs">
        {small(`${key}-h`, title)}
        <Box flexDirection="row" flexWrap="wrap" gap="xs">
          {choices}
        </Box>
      </Box>
    )
    // A card of its own with an edge, closed until opened: you, and the
    // parts to change once it is.
    const open = d.lookOpen
    return (
      <Box key="you" flexDirection="column" gap="md" {...(graphic ? { paddingX: 'sm' as const, paddingY: 'sm' as const, borderStyle: 'round', borderColor: RULE } : {})}>
        <Box key="look-toggle-at" flexDirection="column" {...ROOMY.out}>
        <Button key="look-toggle" label={open ? 'Close Your character' : 'Change your character'} plain onPress={act.toggleLook}>
          <Box flexDirection="row" alignItems="center" gap={1} {...ROOMY.in}>
            {face('you-face', you, 40, undefined, 'characters')}
            <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
              <Text weight="semibold">Your character</Text>
            </Box>
            {Pic ? <Pic key="look-chevron" source={chevronSvg(open, open)} alt="" width={ICON} height={ICON} /> : <Text dimColor>{open ? '▴' : '▾'}</Text>}
          </Box>
        </Button>
        </Box>
        {open ? (
          <Box key="you-parts" flexDirection="column" gap="sm">
            {row('look-style', 'Hair', LOOK_CHOICES.style.map(style => pick(`look-style-${style}`, `Hair: ${style}`, { ...now, style }, now.style === style)))}
            {now.style === 'knit'
              ? row('look-knit', 'Hat colour', Array.from({ length: LOOK_CHOICES.knit }, (_, knit) => pick(`look-knit-${knit}`, `Hat colour ${knit + 1}`, { ...now, knit }, now.knit === knit)))
              : row('look-hair', 'Hair colour', Array.from({ length: LOOK_CHOICES.hair }, (_, hair) => pick(`look-hair-${hair}`, `Hair colour ${hair + 1}`, { ...now, hair }, now.hair === hair)))}
            {row('look-skin', 'Skin', Array.from({ length: LOOK_CHOICES.skin }, (_, skin) => pick(`look-skin-${skin}`, `Skin ${skin + 1}`, { ...now, skin }, now.skin === skin)))}
            {d.look ? (
              <Box key="look-reset-row" flexDirection="row">
                <Button key="look-reset" label="Reset" variant="secondary" onPress={() => act.setLook(null)} />
              </Box>
            ) : null}
          </Box>
        ) : null}
      </Box>
    )
  }

  const peekBar = (name: string) => (
    <Box key="peek-bar" flexDirection="row" alignItems="center" justifyContent="flex-end" gap="sm" {...(graphic ? { backgroundColor: CARD, paddingX: 'sm' as const, paddingY: 'sm' as const, ...round } : {})}>
      <Button key="peek-back" label={`‹ ${backTo(under)}`} variant="secondary" onPress={act.back} />
      <Button key="peek-join" label="Join" variant="primary" onPress={() => act.openRoom(name, false)} />
    </Box>
  )

  // ------------------------------------------------------------ hand-overs

  // A hand-over of this coffeehouse, near the top of every screen, since it
  // waits on the person and is rare: an offer to you with Accept and
  // Decline, your own offer waiting with Cancel, or one just made, said
  // once. Offering is done in the chat, where Claude Code asks first. Only
  // this folder's coffeehouse: the tools answer for it alone.
  // ✓ Done just pressed here: a line saying so, with Undo, which takes the
  // reaction back, until it is used or the person moves on.
  const undoStrip = () =>
    d.undo && !looking ? (
      <Box key="undo" flexDirection="row" gap={2} alignItems="center" flexShrink={0} {...edge}>
        <Text dimColor wrap="truncate-end">{`✓ Done for ${d.undo.from}'s #${d.undo.seq}`}</Text>
        <Button key="undo-done" label="Undo" plain onPress={act.undoDone} />
      </Box>
    ) : null
  const handOverStrip = () => {
    if (looking) return null
    const offer = view.handOverToYou
    const pending = view.handOverPending
    const said = d.handedOver ?? null
    if (!offer && !pending && !said) return null
    const card = graphic ? { backgroundColor: CHIP, paddingX: 'sm' as const, paddingY: 'sm' as const, ...round } : {}
    const btn = (key: string, label: string, primary: boolean, run: () => void) => (
      <Button key={pressedKey(key)} label={label} variant={primary ? 'primary' : 'secondary'} onPress={pressing(key, run)} />
    )
    // Words and buttons on one line; where the pane is too narrow for both,
    // the buttons wrap to the line under the words. In a short terminal pane
    // each is one row: the words are cut, the buttons stay beside them, so
    // For you keeps its rows under it.
    const line = (key: string, words: RenderNode, buttons: RenderNode[]) => (
      <Box key={key} flexDirection="row" alignItems="center" columnGap={2} rowGap={0} minWidth={0} {...(short ? {} : { flexWrap: 'wrap' as const })}>
        {short ? <Box flexShrink={1} minWidth={0}>{words}</Box> : words}
        <Box flexDirection="row" alignItems="center" gap={1} flexShrink={0}>
          {buttons}
        </Box>
      </Box>
    )
    const wraps = short ? ('truncate-end' as const) : ('wrap' as const)
    return (
      <Box key="hand-over" flexDirection="column" gap="xs" flexShrink={0} {...edge}>
        <Box flexDirection="column" gap="sm" {...card}>
          {offer
            ? line('hand-over-offer', <Text key="hand-over-offer-t" weight="semibold" wrap={wraps}>{`${offer.from} offers you this coffeehouse`}</Text>, [
                btn('hand-over-accept', 'Accept', true, () => act.answerHandOver(offer.from, true)),
                btn('hand-over-decline', 'Decline', false, () => act.answerHandOver(offer.from, false)),
              ])
            : null}
          {pending ? line('hand-over-pending', <Text key="hand-over-pending-t" dimColor wrap={wraps}>{`Offered to ${pending.to}`}</Text>, [btn('hand-over-cancel', 'Cancel', false, () => act.cancelHandOver(pending.to))]) : null}
          {said ? <Text key="handed-over" dimColor wrap={wraps}>{said}</Text> : null}
        </Box>
      </Box>
    )
  }

  // ------------------------------------------------------------ the pane

  // The coffeehouses list is a small menu on desktop, over the screen it
  // opened from; that screen keeps its box at the foot.
  const menuOpen = graphic && screen.kind === 'houses'
  // What a menu or a sheet draws over: the last screen down the way that is
  // neither, so a sheet opened from a menu still has the room behind it.
  const isMenu = (s: Screen) => graphic && s.kind === 'houses'
  const beneath = (() => {
    for (let i = d.nav.length - 2; i >= 0; i--) if (!isMenu(d.nav[i]!)) return d.nav[i]!
    return HOME
  })()
  const fs = menuOpen ? beneath : screen
  // The tabs show on Activity and Rooms only: inside a room, a message or a
  // page, Back is the one way out, so a stray press can't lose your place.
  const onTab = (fs.kind === 'room' && !d.roomOpen) || fs.kind === 'rooms'
  // A reply from inside a thread goes to the thread, to its first message's sender.
  // When the history kept here starts after that message, the For you item
  // that opened it says which it is.
  const opened = fs.kind === 'message' ? find(rootOf(fs.seq, heard)) : null
  const first = fs.kind === 'message' && opened && !heard.some(h => h.seq === rootOf(fs.seq, heard) && h.replyTo === undefined)
    ? (moves ? [...moves.yours, ...moves.waiting].find(x => x.seq === fs.seq && (!x.room || x.room === room))?.thread : undefined)
    : undefined
  const target: Target = first
    ? { reply: { seq: first.seq, from: first.from, kind: first.kind } }
    : opened
    ? { reply: { seq: opened.seq, from: opened.from, kind: opened.kind } }
    : fs.kind === 'message'
      ? {}
      : d.to
        ? { to: d.to }
        : {}

  // A sheet draws over the screen it was opened from.
  const base = screen.kind === 'invite' || screen.kind === 'newroom' || menuOpen ? beneath : screen
  const main = (s: Screen): RenderNode => {
    switch (s.kind) {
      case 'people':
        return peopleScreen()
      case 'message': {
        // A model of the thread, drawn for the surface's look.
        const m = openedModel(c, act, s.seq)
        return graphic ? appMessage(el, kit, m) : terminalMessage(el, kit, m)
      }
      case 'person':
        return personScreen(s.name)
      case 'rooms': {
        const m = roomsModel(c, act)
        return graphic ? appRooms(el, kit, m) : terminalRooms(el, kit, can, m)
      }
      case 'peek':
        return peekScreen(s.name)
      case 'settings':
        return settingsScreen()
      case 'howto':
        return howToScreen()
      case 'houses':
        return housesScreen()
      case 'sessions':
        return sessionsScreen()
      default:
        return roomScreen()
    }
  }
  const foot =
    visit
      ? composer({ to: visit.host })
      : fs.kind === 'invite'
      ? addSheet()
      : fs.kind === 'newroom'
        ? newRoomSheet()
        : fs.kind === 'settings' || fs.kind === 'houses' || fs.kind === 'sessions' || fs.kind === 'howto'
          ? null
          : fs.kind === 'peek'
          ? peekBar(fs.name)
          : fs.kind === 'rooms'
            ? null
            : composer(target)

  // In a terminal, one dim line at the foot: how the keyboard gets in and
  // out of the pane. ctrl+x tab is Claude Code's key for it, and it goes
  // from the prompt to the line above it, then here, then back to the prompt.
  // It sits right under the foot, with no gap of its own, as a pane above
  // the prompt may have ten rows in all.
  const keysHint = can.keys
    ? small('keys-hint', can.keys === 'in' ? 'Tab moves · Esc goes back · ctrl+x tab: to the prompt' : 'Keyboard: ctrl+x tab, twice from the prompt')
    : null
  const footKeys = keysHint && foot ? (
    <Box key="foot-keys" flexDirection="column" flexShrink={0}>
      {foot}
      {keysHint}
    </Box>
  ) : (foot ?? keysHint)

  if (visit)
    return (
      <Box flexDirection="column" gap={short ? 'sm' : 'md'} {...(graphic ? { minHeight: '100%' } : { height: '100%' })}>
        {keep([drawVisit(el, kit, { graphic, short }, visitModel(c, act, visit)), footKeys, graphic ? <Box key="foot-room" height={1} flexShrink={0} /> : null])}
      </Box>
    )

  return (
    // Desktop scrolls the whole pane (a scrolling Box is the terminal's
    // alone): the pane is at least as tall as its window, so the box sits
    // at the foot, and grows past it with the room.
    // A short terminal pane draws the tabs in the name's row and no blank
    // rows between the parts, so what is new and the box fit.
    <Box flexDirection="column" gap={short ? 'sm' : 'md'} {...(graphic ? { minHeight: '100%' } : { height: '100%' })}>
      {keep([houseRow(short && moves && onTab && !switching ? topTabs(true) : null), switching && !menuOpen ? null : moves ? (onTab && !short ? topTabs() : null) : tabs(), handOverStrip(), undoStrip(), sessionsRow(), main(base), footKeys, graphic ? <Box key="foot-room" height={1} flexShrink={0} /> : null, menuOpen ? housesMenu() : null])}
    </Box>
  )
}
