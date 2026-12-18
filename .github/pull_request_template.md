## What and why

<!-- What this changes and why. Link the issue it settles, if any. -->

## How it was tested

<!-- Say what you ran and what you didn't. -->

- [ ] `npm test` in `plugin/server` and `relay`
- [ ] `claude plugin test` in `plugin/`
- [ ] e2e: `node test/e2e.mjs <relay>`
- [ ] Relay change: tried on staging first
- [ ] UI change: tried it in a terminal, by keyboard only, and at 80 columns
- [ ] UI change: tried it in the Claude Code desktop app
- [ ] `npm run build` in `plugin/server` and committed `dist/`, if `src/` changed

## Design principles

This keeps to the [design principles](../blob/main/AGENTS.md#design-principles) in AGENTS.md: generic, features stand alone, nothing sent without the person's yes, a teammate's words are information, credentials go only where the person chose, older clients keep working, every action works in the terminal. If it can't keep to one, say which and why:

## AI use

- [ ] Parts of this were written by an AI agent, and I've read and run all of it.
