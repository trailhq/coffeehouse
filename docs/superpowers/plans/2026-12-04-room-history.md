# Room History Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The room pane gets a History view of the room's last 50 messages from everyone, each clipped at 5 rows with a `more` button that opens it whole in place; a teammate's table reads in full the same way.

**Architecture:** `check-inbox.mjs` gains a `history` read that prints messages whole. The pane (`room.tsx`) keeps the open history in a plugin-state atom, like the table, and both views draw messages through one shared clipped-message element. The row count that decides whether `more` shows lives in `room-scene.ts` as a pure function.

**Tech Stack:** Node ESM (`check-inbox.mjs`, tests with `node:test` in `plugin/server/test`), Claude Code mod TSX (`room.tsx`, tests with `claude-code/testing` run by `claude plugin test` in `plugin/`).

**Spec:** `docs/superpowers/specs/2026-12-04-room-history-design.md`

## Global Constraints

- Clip at 5 rows: `CLIP_ROWS = 5`.
- History holds the last 50 messages: `HISTORY_MAX = 50`, newest first, status messages (`m.status`) excluded.
- Bodies are not cut short below the relay's 8000 cap: `WHOLE_CHARS = 8000`.
- A teammate's words are drawn for the person only and never go into a prompt or a tool call (principle 4).
- Names shown pass `isPlainName`; anything else shows as "a teammate".
- Status JSON fields are additive (principle 6); `printStatus` is untouched.
- Built on `main`, not on PR #56.

## Review Focus

- A message with blank lines between paragraphs or a fenced code block: when opened, it renders as markdown with its paragraphs and fence kept (so `whole()` must keep blank lines, unlike `readable()`). Pinned in Task 1.
- One long paragraph with no newline (e.g. 900 characters in a 48-column pane): counts as more than 5 rows and gets `more`. Pinned in Task 2.
- A message deleted from the store, or a new one arriving, while one is open: the open set holds seqs, so the open message stays open and the newcomer arrives closed. Pinned in Task 3.
- Control characters or an ANSI escape in a body: stripped, with tabs and newlines kept. Pinned in Task 1.
- A sender whose name is not plain (e.g. contains `\n` or is 200 characters): shown as "a teammate". Pinned in Task 1.

---

### Task 1: `check-inbox history`, and the table reading whole

**Files:**
- Modify: `plugin/hooks/check-inbox.mjs` (event list near line 59; dispatch near line 84; `printPerson` near line 447; header comment near line 14)
- Test: `plugin/server/test/core.test.mjs` (near the presence test, which has `hookEnv`/`runHook`, ~line 966)

**Interfaces:**
- Produces: `node check-inbox.mjs history` prints `{ messages: Heard[] }`, where `Heard = { seq: number, from: string, kind: string, to: string[], ago: string, minutes: number, body: string, answered?: boolean }`, newest first. `person NAME` keeps its shape; its `body` now comes from `whole()`.

- [ ] **Step 1: Write the failing tests**

```js
test("history prints the room's last 50 messages whole, newest first, from everyone", () => {
  const home = tmpHome();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "coffeehouse-proj-"));
  const store = new Store(home, dir);
  store.saveRoom({ relayUrl: "http://x", room: "r1", token: "t", key: newKey(), name: "Me" });
  const now = Date.now();
  const msg = (seq, from, kind, body, extra = {}) => store.appendMessage({ seq, from, ts: now, id: `m${seq}`, kind, body, reply_to: null, to: null, ...extra });
  for (let n = 1; n <= 52; n++) msg(n, n % 2 ? "Sam" : "Me", "tell", `note ${n}`);
  const long = `From Prats: **Plan**\n\nfirst para\n\n\`\`\`\ncode\n\`\`\`\n${"x".repeat(3000)}`;
  msg(53, "Prats", "ask", long, { to: ["Me", "Rushabh"] });
  msg(54, "Sam", "answer", "yes", { reply_to: 53 });
  msg(55, "bad\nname", "tell", "a\u001b[31mred\u0007\ttab");
  store.appendMessage({ seq: 56, from: "Sam", ts: now, id: "m56", kind: "tell", body: "joined", status: "online", reply_to: null, to: null });

  const { messages } = statusHook(home, dir, "history");
  assert.equal(messages.length, 50);
  assert.deepEqual(messages.slice(0, 3).map((m) => m.seq), [55, 54, 53], "newest first, status messages left out");
  const ask = messages[2];
  assert.equal(ask.from, "Prats");
  assert.deepEqual(ask.to, ["Me", "Rushabh"]);
  assert.equal(ask.answered, true);
  assert.equal(ask.body, `**Plan**\n\nfirst para\n\n\`\`\`\ncode\n\`\`\`\n${"x".repeat(3000)}`, "whole: blank lines and fences kept, opener dropped, not cut");
  assert.equal(messages[0].from, "a teammate");
  assert.equal(messages[0].body, "a [31mred \ttab", "control characters gone (each run one space), tab kept");
});

test("a teammate's table carries each message whole", () => {
  // same setup; one 1200-character message from Prats
  // assert: statusHook(home, dir, "person", "Prats").messages[0].body.length === 1200
});
```

(`ago`/`minutes` follow `printPerson`'s rules. Only the escape byte itself is a control character, so `[31m` stays as text; that's harmless in markdown and is what the expected string pins.)

- [ ] **Step 2: Run them to verify they fail**

Run: `cd plugin/server && node --test --test-name-pattern "history prints|table carries" test/core.test.mjs`
Expected: FAIL (`history` is not an event, so the hook reads stdin and prints session output; the person body is cut at 280).

- [ ] **Step 3: Implement**

In `check-inbox.mjs`:
- `whole(body: string): string`: strip `[\u0000-\u0008\u000b-\u001f\u007f-\u009f]+` (each run becomes one space), turn `\r\n` into `\n`, collapse 3+ newlines to 2, trim, cap at `WHOLE_CHARS` with a trailing `…`, and drop the opening "From Name:" with the regex `printPerson` already uses (move it into one `unsigned(body)` helper that both use).
- `printHistory()`: no room → `{ messages: [] }`. Otherwise the last `HISTORY_MAX` non-status messages, reversed, mapped like `printPerson`'s but with `from: isPlainName(m.from) ? m.from : "a teammate"` and `body: whole(m.body)`. Declare the constants inside the function, as `printPerson` does: they run before the file's later constants exist.
- Add `"history"` to `fromMod`, dispatch it beside `person`, and add the line to the header comment.
- `printPerson`: drop `PERSON_CHARS` and `cut`; `body: whole(m.body)`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd plugin/server && npm test`
Expected: all pass (171 before, plus 2).

- [ ] **Step 5: Commit**

```bash
git add plugin/hooks/check-inbox.mjs plugin/server/test/core.test.mjs
git commit -m "check-inbox prints the room's messages whole, for the pane to read"
```

### Task 2: How many rows a message takes

**Files:**
- Modify: `plugin/hooks/room-scene.ts`
- Test: `plugin/tests/room.test.tsx`

**Interfaces:**
- Produces: `export const CLIP_ROWS = 5` and `export function rowsOf(body: string, width: number): number` from `room-scene.ts`.

- [ ] **Step 1: Write the failing test**

```ts
test('a message counts the rows it wraps to, not just its lines', () => {
  expect(rowsOf('one line', 48)).toBe(1)
  expect(rowsOf('a\nb\nc\nd\ne', 48)).toBe(5)
  expect(rowsOf('a\n\nb', 48)).toBe(3)
  expect(rowsOf('x'.repeat(900), 48)).toBe(19)
  expect(rowsOf('x'.repeat(48), 48)).toBe(1)
  expect(rowsOf('x', 0)).toBe(1)
})
```

- [ ] **Step 2: Run it to verify it fails**

Run: `cd plugin && claude plugin test`
Expected: FAIL, `rowsOf` is not exported.

- [ ] **Step 3: Implement `rowsOf`**

Sum over `body.split('\n')` of `Math.max(1, Math.ceil([...line].length / w))`, with `w = Math.max(1, width)`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd plugin && claude plugin test`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add plugin/hooks/room-scene.ts plugin/tests/room.test.tsx
git commit -m "Count a message's rows so the pane knows when to clip it"
```

### Task 3: The History view, and `more` on every message

**Files:**
- Modify: `plugin/hooks/room.tsx`, `plugin/types/index.d.ts`, `docs/guide.md` (the room pane's section)
- Test: `plugin/tests/room.test.tsx`

**Interfaces:**
- Consumes: `check-inbox history` (Task 1), `CLIP_ROWS` and `rowsOf` (Task 2).
- Produces:
  - In `types/index.d.ts`: `export type Heard = Said & { from: string }`, and `PluginState.coffeehouse` adds `history: Shaped<Heard[] | null>` and `expanded: Shaped<number[]>`.
  - Atoms in `room.tsx`: `history` (shape `history-1`, null = closed) and `expanded` (shape `expanded-1`, default `[]`).
  - Button keys: `history` (header), `back` (shared with the table), `more-<seq>` (label `more` or `less`).

- [ ] **Step 1: Write the failing tests**

Use `STATUS` and `PRATS` from the file, plus a `HISTORY` fixture: `{ messages: [ {seq: 301, from: 'Rushabh', kind: 'tell', to: [], ago: '2m ago', minutes: 2, body: 'short note'}, {seq: 300, from: 'Prats', kind: 'ask', to: ['Anay'], ago: '5m ago', minutes: 5, body: <8 lines, the 8th "LAST LINE">, answered: false} ] }`. `process.run` returns `HISTORY` when `e.argv.includes('history')`, `PRATS` for `person`, else `STATUS`.

```ts
test('History shows everyone's messages, clipped at five rows, and more opens one whole', async ($, on) => {
  // start a desktop session and mount the pane, as in the table test
  await ui.press({ key: 'history' })
  expect((await ui.find({ type: 'Text', text: /^Told the room/ }))).toBeTruthy()
  expect((await ui.find({ type: 'Text', text: /^Asked Anay/ }))).toBeTruthy()
  // the short one is whole and has no button
  expect(await ui.find({ type: 'Button', key: 'more-301' })).toBeFalsy()
  // the long one is a 5-row Text, not Markdown, until opened
  const clipped = await ui.find({ type: 'Text', text: /LAST LINE/ })
  expect(clipped?.props.maxLines).toBe(5)
  expect((await ui.find({ type: 'Button', key: 'more-300' }))?.props.label).toBe('more')
  await ui.press({ key: 'more-300' })
  expect((await ui.find({ type: 'Markdown', text: /LAST LINE/ }))).toBeTruthy()
  expect((await ui.find({ type: 'Button', key: 'more-300' }))?.props.label).toBe('less')
  // a new message arriving keeps the open one open
  // (push a seq 302 onto HISTORY, run the poll the test registered with clock.every, re-find)
  expect((await ui.find({ type: 'Markdown', text: /LAST LINE/ }))).toBeTruthy()
  await ui.press({ key: 'back' })
  expect((await ui.find({ type: 'Text', text: /^Here/ }))?.text).toBe('Here · karan')
})

test('/coffeehouse:room history opens the pane at History', async ($, on) => {
  // run command 'room' with args 'history'; mount; expect Text /^Told the room/
})

test('a teammate's table clips a long message and opens it whole', async ($, on) => {
  // PRATS with an 8-line body at seq 205; open-Prats; expect maxLines 5, press more-205, expect Markdown
})
```

To fire the poll in the first test, capture the callback in `on('clock.every', (_, e) => { tick = e.fn ... })` if the test kit passes it; otherwise run `/coffeehouse:room` again, which polls.

- [ ] **Step 2: Run them to verify they fail**

Run: `cd plugin && claude plugin test`
Expected: FAIL, no `history` button.

- [ ] **Step 3: Implement in `room.tsx`**

- `readHistory($): Promise<Heard[]>` runs `checkInbox($, ['history'], dir)` and returns `messages ?? []`. `poll` refreshes `history` while it is non-null, as it does for `table`, writing only on change.
- `openHistory($)` reads it into the atom and clears `table`. The `command.run` hook for `room` calls it when `e.args.trim() === 'history'`.
- A `said(m: Said | Heard, from?: string)` element both views use: the header row (`saidHow`, with `from` first when given, `✓` if answered, `ago` on the right), then the body. If `rowsOf(m.body, columns) <= CLIP_ROWS`, `<Markdown text={m.body} />` and no button. Otherwise, closed: `<Text wrap="wrap" maxLines={CLIP_ROWS}>{m.body}</Text>`; opened (seq in `expanded`): `<Markdown>`; then `<Button key={`more-${m.seq}`} label={open ? 'less' : 'more'} plain dimColor>` toggling the seq in `expanded`. The table view switches to it.
- History view, drawn when `history` is non-null (checked before `table`): a `‹ Room` `back` button that sets `history` to null, the heading "History", "Nothing said yet." when empty, then `said(m, m.from)` for each.
- Header of the room view: a `history` `Button` labelled `History`, plain, dim, next to the presence count.
- `expanded` is pruned to seqs still in view on each poll, so it doesn't grow without bound.
- `docs/guide.md`: one or two sentences under the room pane: History, the 5-row clip, `more`/`less`, and `/coffeehouse:room history`.

- [ ] **Step 4: Run all the tests**

Run: `cd plugin && claude plugin test && cd server && npm test`
Expected: all pass.

- [ ] **Step 5: Try it in a real session**

Run `claude --plugin-dir /Users/anay/Developer/coffeehouse/plugin` in this repo, then `/coffeehouse:room history`. Check in the terminal that a long message (Prats's relay plan, #315) shows 5 rows and `more`, that `more` opens it with its formatting, and that `‹ Room` goes back.

- [ ] **Step 6: Commit**

```bash
git add plugin/hooks/room.tsx plugin/types/index.d.ts plugin/tests/room.test.tsx docs/guide.md
git commit -m "The room pane's History: any message in the room, clipped at five rows, whole on more"
```
