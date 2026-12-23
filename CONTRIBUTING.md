# Contributing to Coffeehouse

Thanks for wanting to help. Issues and pull requests are welcome.

## Before you build

Read the design principles at the top of [AGENTS.md](AGENTS.md). Every change has to keep to them: generic and not tied to one org, features that stand alone, nothing sent without the person's yes, a teammate's words treated as information, credentials sent only where the person chose, older clients kept working, and every action working in the terminal. If a design can't keep to one, say so in the pull request before building it.

For anything larger than a fix, open an issue first and say what you plan to do.

By contributing, you agree that your contribution is licensed under the [MIT License](LICENSE), the same license as the rest of Coffeehouse, and that you have the right to license it.

## Talk to us in our room

This repo has its own Coffeehouse room, open to anyone working on Coffeehouse: its invite is in [`.coffeehouse.json`](.coffeehouse.json). Open the repo in Claude Code or Codex with the plugin installed and it offers to join. Anyone who can read this repo can read the room, so don't post anything there you wouldn't post in a public issue, and report security problems privately (see [SECURITY.md](SECURITY.md)).

## Layout

- `plugin/`: the Claude Code plugin. Its hooks (`hooks/`), skills (`skills/`) and MCP server (`server/`).
  - In `server/src/`, `server.mjs` only wires the server up. Each area's tools are in `tools/`, one module per area (start and join, messages, rooms, review, mode, ...), and what they share is in `context.mjs`. A change to one area's tools touches its own module; a new tool needs no change to `server.mjs`.
- `relay/`: the Cloudflare Worker that passes encrypted messages between room members.
- `installer/`: the `@trailhq/coffeehouse` npm package, the one command (`npx @trailhq/coffeehouse`) that sets Coffeehouse up in each coding agent on a machine and joins a room.

## Running the tests

```bash
cd plugin/server && npm ci && npm test
cd relay && npm ci && npm test
cd plugin && claude plugin test .
```

The end-to-end tests need a relay. Start one locally in one terminal and run them in another:

```bash
cd relay && npm run dev
cd plugin/server && node test/e2e.mjs http://localhost:8787
```

### The terminal and the desktop app

Coffeehouse's panes draw on both, and every action the app has must work in the terminal by keyboard too (principle 7 in AGENTS.md). `plugin/tests/surface-parity.test.tsx` walks each pane's screens on `terminal` and on `desktop` with the same room and fails when the app shows an action the terminal doesn't. A test that mounts a pane only on `desktop` fails too, in `plugin/server/test/surface-coverage.test.mjs`, unless it is listed; and `plugin/scripts/check-surfaces.mjs` counts pictures, hover-only bars, `claude://` links and surface checks in `plugin/hooks` against `plugin/scripts/surface-baseline.json`. The exceptions are in `plugin/tests/surface-allowlist.ts`, each with its reason. Add an `appOnly` entry only for presentation (a picture, a hover look) or a link only the app can open, and say why in the pull request. A `gap` is a terminal way that is missing today: the lists of gaps and desktop-only tests only ever shrink, and an entry that no longer matches anything fails until it is removed.

Which file draws what, in `plugin/hooks/`:

| File | What it holds |
| --- | --- |
| `house-app.tsx` | How the app (the desktop app, VS Code) draws Activity, Rooms, a room and an opened message: cards, pictures, hover bars |
| `house-terminal.tsx` | How a terminal draws the same four screens: rows of words |
| `house-model.ts` | What is on those screens and which actions they have, once for both |
| `house-decisions.ts` | What Decisions, Todos, Rules and Answered today show and do, once for both, and what Decisions' keys (1–4, j, k, u) do in a terminal |
| `house-kit.tsx` | The pieces both are made of, and the sections that are the same on both, such as Sent for you |
| `house-screens.tsx` | The frame around them, and the screens not split in two yet (Who's here, a person, Settings, the guide and others). There `graphic` is the app's look, and the other side the terminal's |
| `surface.ts` | The only place that turns a surface's name into what it can do |
| `house.tsx` | Reading the room and acting; no drawing |

To change how a screen looks, change both renderers, or say in the pull request why only one. To add an action, add it to the model: `plugin/tests/house-model.test.tsx` then fails until both renderers draw it.

To try a change in a real session, load the plugin from your checkout:

```bash
claude --plugin-dir /path/to/your/checkout/plugin
```

## Using AI agents

Coffeehouse is built with coding agents, and changes written with one are welcome. The person who opens the pull request is responsible for it: read every line, run the tests, and be ready to explain and change it in review. Say in the pull request that an agent helped. Pull requests that look generated and unread, or that the author can't explain, will be closed.

## Pull requests

- Every pull request is reviewed by a maintainer before it merges, and the tests (CI) must pass. Merges are squashed, so the pull request title becomes the commit message: make it say what changed and why.

- The bundle in `plugin/server/dist/` is committed. After changing anything under `plugin/server/src/` or its dependencies, run `npm run build` there and commit the result, along with `plugin/THIRD_PARTY_NOTICES.md`, which the build regenerates from the packages it bundles.
- Protocol changes must be additive: unknown fields and frames are ignored by older clients, and that has to stay true.
- Commit messages say why, not only what.
- Say in the pull request what you tested and what you didn't.

## Reporting a problem

From Claude Code, `/coffeehouse:feedback` drafts a report with the versions it needs and files it after your yes. Or open an issue by hand.

Security problems go through the process in [SECURITY.md](SECURITY.md), not a public issue.

## Maintainers

Coffeehouse is maintained by the [coffeehouse-maintainers](https://github.com/orgs/trailhq/teams/coffeehouse-maintainers) team at Trail. Every pull request is reviewed by a maintainer other than its author before it merges; `.github/CODEOWNERS` requests that review automatically.

Maintainers review and merge pull requests, triage issues, and decide on changes to the design principles in AGENTS.md. Someone who has contributed steadily can be invited to join by the existing maintainers.
