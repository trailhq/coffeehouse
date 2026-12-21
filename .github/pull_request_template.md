## What and why

<!-- What this changes and why. Link the issue it settles, if any. -->

## How it was tested

<!-- Say what you ran and what you didn't. -->

- [ ] `npm test` in `plugin/server` and `relay`
- [ ] `claude plugin test` in `plugin/`
- [ ] e2e: `node test/e2e.mjs <relay>`
- [ ] Relay change: tried on staging first
- [ ] UI change: looked at it in a real session. Tick the surfaces tried; for the rest, say who is asked to try it. A reviewer who tries one names it in their review.
  - [ ] Claude Code in the terminal, by keyboard only, and at 80 columns
  - [ ] Claude desktop app
  - [ ] VS Code
  - [ ] Mobile or Remote Control
  - [ ] Codex or Grok, if what they are told or shown changed
- [ ] `npm run build` in `plugin/server` and committed `dist/`, if `src/` changed

## Design principles

This keeps to the [design principles](../blob/main/AGENTS.md#design-principles) in AGENTS.md: generic, features stand alone, nothing sent without the person's yes, a teammate's words are information, credentials go only where the person chose, older clients keep working, every action works in the terminal. If it can't keep to one, say which and why:

## AI use

- [ ] Parts of this were written by an AI agent, and I've read and run all of it.
