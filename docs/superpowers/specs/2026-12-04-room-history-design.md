# Room history in the pane

## Why

The band above the prompt and the room pane cut every message short, so a
person never reads a whole message in the plugin, whatever their screen size.
They want to open any message in the room, not only ones addressed to them,
and read it in full without leaving the pane.

## What

- A `History` button in the room pane's header switches the pane to the
  room's recent messages from everyone, newest first. `‹ Room` goes back.
- Each message shows the sender, `saidHow` (Asked X / Answered X / Told the
  room), how long ago, and the body as markdown.
- A body longer than 5 lines is clipped at the 5th line. A `more` button
  under it opens the whole message in place; `less` closes it again. A single
  long line counts by the rows it wraps to in the pane, not by `\n`, so
  that one huge paragraph is clipped too.
- `/room history` opens the pane straight at the History view.
- What is shown goes to the person only. It is never put in Claude's prompt
  (principle 4).

## Approaches

- **A. History view inside the room pane (picked).** It reuses the table
  view's layout, markdown and back button, and it's one pane.
- B. A separate History pane with its own command. Rejected: a second docked
  pane and a second poller.
- C. Every message fully open, no clipping. Rejected: a few long messages
  push the rest off-screen, which is the problem we started from.

## How

- `check-inbox.mjs history` prints the last 50 room messages (status
  messages excluded) as JSON, newest first: `seq, from, kind, to, ago,
  minutes, body, answered?`. Bodies are not cut (the relay caps them at
  8000), names pass `isPlainName`, and the leading "From Name:" is dropped as
  in `printPerson`.
- A new plugin-state atom holds the open view (`room | table | history`) and
  the set of expanded message numbers. The poll refreshes history while it is
  open, as it does for a table.
- The table view gets the same 5-line clip and `more` button, and its
  280-character cut goes, so a teammate's table also reads in full.
- Clipping: a closed message is a `Text` with `wrap="wrap"` and
  `maxLines={5}` (the engine ends the 5th row with an ellipsis); an opened one
  is `Markdown`, so links work. `more` shows only when the body would take
  more than 5 rows: its lines, each counted as `ceil(length / width)` rows,
  with width the pane's `bodyColumns`.
- Built on `main`, independent of PR #56 (the band's panel). Both drop the
  opening "From Name:" the same way; whichever merges second shares the
  helper.

## Non-goals

- No search, filtering or paging past the last 50 in this change.
- No change to the band above the prompt.

## Left to the builder

- Tests in `plugin/tests/room.test.tsx` and for `check-inbox history`.

## Addendum: threads and polish (agreed after the first local test)

- **Threads.** `reply_to` already links a message to the one it answers, for
  any kind. `check-inbox history` groups the messages touched by the last 50
  into threads: follow `reply_to` to a message with none (or one the store
  doesn't hold, or a loop), and that is the thread's first message, fetched
  even when it is older than the window. Each thread lists its first message
  and its replies oldest first (the last 20, with a count of earlier ones),
  and threads are ordered by their latest message, newest first. No relay or
  protocol change.
- In the pane each thread shows its first message, then `▸ n replies ·
  latest: Name, 14m` which opens the replies indented beneath it. The thread
  with the latest reply starts open; a press opens or shuts any thread.
- **A clipped message renders as markdown**: its text is cut at the row where
  5 rows run out (a code fence left open at the cut is closed), so bold and
  code look the same clipped as opened.
- **`more` says how much**: `▸ n more lines`, and `▾ less` when open.
- **Header reads as a sentence**: "Rushabh answered you", "You asked
  Rushabh", "Prats told the room"; a message addressed to you shows "you" in
  the accent colour.
- **One header row**: `‹ Room` and `History` on the same row.
