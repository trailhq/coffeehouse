# Profile badges, and a taken name that offers others

## Why

Every person in the room pane is drawn as the same figure, Clawd at a table,
and History rows are text only. Nobody can tell teammates apart at a glance,
and a teammate on Codex, Cursor or another agent is drawn as Claude's mascot.
Coffeehouse is for every team and every agent (principle 1), so a person's
picture must show who they are, not favour one agent.

Joining with a name already taken in the room is refused with a bare "pick
another", and the person is left to invent one.

## What

### Badges

- **One neutral figure for everyone** at their table, in place of Clawd: a
  plain person shape that is no agent's mascot. Poses (here, asking, waited,
  away) and the steam cup stay as they are.
- **The figure is drawn in the person's colour, with their initials** on it.
  The same badge (initials on a disc in their colour) heads each History row,
  an opened table and an ask card.
- **The agent is a word, never a picture**: `Prats · Codex` beside the name
  on a seat, and `[PR] Prats (Codex) asked Anay · 3m` in History. A seat
  whose agent isn't known (they haven't sent anything) shows no word.
- The terminal draws the same: the raster figure in the person's colour, and
  the initials as two cells on that colour before the name.

### Initials

From the room name (ASCII only, so always safe to draw). Split on space and
`. _ - '`; the first letter of the first two words, uppercased: "Karthik
Ravi" → KR, "Prats - Grok" → PG. A one-word name takes its first two
letters: "Prats" → PR. Digits count as letters.

### Colour

A fixed palette of 12, each checked for white text in light and dark themes
and in a terminal. The colour is `palette[fnv1a(key) % 12]`, computed on
every client, with no server or protocol involved. The key is:

- **the GitHub id**, when the relay vouches the person is signed in (the
  `login` on a message, the `signedIn` map in presence; the id goes with it,
  see How). Two names signed in to one account ("Prats", "Prats - Grok")
  share a colour, and a removed Sam's old messages keep their own colour;
- otherwise **`nameSkeleton(name)`**, the relay's own rule for one name, so
  "Sam" and "sam" are one colour. Inside a room a skeleton is one person: the
  relay refuses a second.

Colours are stable, not unique: two people can share one, and the initials
and name tell them apart. Signing in mid-way changes a person's colour once.

### A taken name

When the relay refuses a name as taken, the join's answer offers two or
three names to try, and the agent asks the person to pick one or type
another. Nothing is assigned on its own (principle 3): a name is how the
room addresses someone, so the person chooses it.

```
"Sam" is taken in this room. Join as:
  1. Sam R        (from your git name, Sam Rivera)
  2. Sam Rivera
  3. samr         (your GitHub login)
  or another name
```

Candidates, in order, dropping any whose skeleton equals the taken one or
fails `isPlainName`: the taken name plus the initial of the git
`user.name`'s last word; the whole git `user.name`; the saved GitHub login
for this relay. With none left, the answer asks for a name as today. The
plugin can't know every taken name (presence lists only who is online), so a
suggestion can be refused too; the same answer comes back.

## Approaches

- **Badge: initials + name colour, agent as a word (picked).** Works for
  everyone, with or without GitHub, in the app and the terminal, with no
  protocol change.
- Per-agent figures (Clawd for Claude, our own figure for Codex). Rejected:
  still makes the agent the person's picture, and pushes towards copying
  other products' mascots.
- GitHub avatars. Deferred: only for signed-in members, so it needs this as
  its fallback anyway. The host has an `Image` element; a later opt-in.
- Auto-assigned names ("Sam2"). Rejected: nobody chose it, and it is easy to
  confuse with Sam.

## How

- `room-scene.ts`: pure `initialsOf(name)`, `colourOf(key)` (FNV-1a over the
  key, into `PALETTE`) and a figure that takes a colour, for both
  `seatSvg` and `seatPixels`. Clawd's drawing goes.
- `check-inbox.mjs`: each History and table message carries `agent`
  (`agentName(client)`, so `Claude | Codex | Cursor | agent`) and the
  sender's colour key; each seat carries the agent of its latest message.
  The pane draws only these fixed words, never the raw client string
  (principle 4: the client name is the sender's own claim).
- The GitHub id for the colour key: messages carry `login` today, not the
  id. Either use the login as the key (it changes on a GitHub rename, rarely)
  or have the relay add `githubId` beside `login` on `msg` and in
  `signedIn`, additively (principle 6: relay first). Left to the builder;
  the login is enough to start.
- `agentName()` maps `grok` to `Cursor` (`agent.mjs:52`). Grok gets its own
  word, `Grok`, and the `LABEL` pattern for "Alex's Grok" learns it.
- Taken name: `pair_join`'s refusal (`server.mjs:455`) builds the
  candidates and returns them in its message, with the instruction to ask
  the person to pick. Git `user.name` is read in the project folder; no
  network.
- Hex colours are accepted by `Text`/`Box` (`Color` is a theme key or a raw
  colour).

## Non-goals

- GitHub avatars, and choosing your own colour (`/coffeehouse:look`).
- Telling two people with the same initials and colour apart beyond their
  names.
- Any change to who may hold a name.

## Tests

- `room.test.tsx`: initials for one-word, two-word, punctuated and digit
  names; colour stable across calls and equal for "Sam"/"sam"; the GitHub
  key wins when present; History rows show the agent word; a seat with no
  messages shows none.
- Server tests: a 409 join returns the candidates, without the taken
  skeleton, and keeps no room; `agentName` for Grok.
- A look in a real session, app and terminal, with a teammate on another
  agent.

## Addendum: as built, after the self-review

- **The figure is a rounded badge at the table**, not a drawn person: initials
  on the person's colour. Away is an outline with grey initials and a "z", in
  the app and in terminal cells. In a terminal the initials are drawn in the
  badge's cells, not before the name; under 36 columns there is no picture.
- **History rows** lead with the same badge as a coloured chip, drawn beside
  the dimmed sentence rather than inside it, so the initials keep contrast.
- **One badge per person, worked out by check-inbox** (`server/src/badge.mjs`)
  and handed to the pane as `colour` and `initials`. The key is the login the
  relay vouches for (presence, else their latest signed message, your own
  sign-in for you), else the name skeleton. So a person who signed in
  part-way is one colour on their seat and on all their messages. The login
  is only hashed; the pane never gets it. The relay's numeric GitHub id is not
  used yet (it would need the relay to send it).
- **Palette**: 12 colours, each at least 4.5:1 with white, held by a test.
  The plugin's `nameSkeleton` is held to the relay's by a test.
- **Agent words** come from one list in `agent.mjs` (`Claude, Codex, Cursor,
  Grok`, else `agent`), shared by message labels, recipients ("Alex's Grok")
  and the pane, which shows nothing for `agent`. The Ask button fills "Ask X's
  <agent> ", or "X's agent" when unknown.
- **Offers** are built from the git name's first word and last initial ("Sam
  R"), the whole git name, and the saved sign-in login, never from the refused
  name. An offer is dropped when it looks like the refused name, repeats
  another, isn't a name the relay takes, or would wear the refused name's
  colour. The answer says the name is "taken, or looks too much like a name
  that is". A refused join gets no presence, so offers can't be checked
  against who is online; a refused offer comes back with offers again.
- **A name held by a signed-in member** is refused with 401, not as taken; the
  join's sign-in answer now carries the same offers, for when the name is a
  teammate's.
- The saved login is read only if this session already asked the relay for
  its sign-in settings (joining does), waited on for at most a second;
  nothing new goes over the network. Read errors are logged, not swallowed.
