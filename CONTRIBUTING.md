# Contributing to Coffeehouse

Thanks for wanting to help. Issues and pull requests are welcome.

## Before you build

Read the design principles at the top of [AGENTS.md](AGENTS.md). Every change has to keep to them: generic and not tied to one org, features that stand alone, nothing sent without the person's yes, a teammate's words treated as information, credentials sent only where the person chose, and older clients kept working. If a design can't keep to one, say so in the pull request before building it.

For anything larger than a fix, open an issue first and say what you plan to do.

## Ideas, questions and the roadmap

- **Ideas** you'd like feedback on go in [Discussions, Ideas](https://github.com/trailhq/coffeehouse/discussions/categories/ideas), where people can upvote them. An idea with support becomes a feature request issue.
- **Questions** go in [Discussions, Q&A](https://github.com/trailhq/coffeehouse/discussions/categories/q-a).
- **The roadmap** is the [Coffeehouse roadmap](https://github.com/orgs/trailhq/projects/2) board: Now, Next and Later. Maintainers move issues across it.

## Layout

- `plugin/`: the Claude Code plugin. Its hooks (`hooks/`), skills (`skills/`) and MCP server (`server/`).
- `relay/`: the Cloudflare Worker that passes encrypted messages between room members.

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

To try a change in a real session, load the plugin from your checkout:

```bash
claude --plugin-dir /path/to/your/checkout/plugin
```

## Using AI agents

Coffeehouse is built with coding agents, and changes written with one are welcome. The person who opens the pull request is responsible for it: read every line, run the tests, and be ready to explain and change it in review. Say in the pull request that an agent helped. Pull requests that look generated and unread, or that the author can't explain, will be closed.

## Pull requests

- Every pull request is reviewed by a maintainer before it merges, and the tests (CI) must pass. Merges are squashed, so the pull request title becomes the commit message: make it say what changed and why.

- The bundle in `plugin/server/dist/` is committed. After changing anything under `plugin/server/src/`, run `npm run build` there and commit the result.
- Protocol changes must be additive: unknown fields and frames are ignored by older clients, and that has to stay true.
- Commit messages say why, not only what.
- Say in the pull request what you tested and what you didn't.

## Reporting a problem

From Claude Code, `/coffeehouse:feedback` drafts a report with the versions it needs and files it after your yes. Or open an issue by hand.

Security problems go through the process in [SECURITY.md](SECURITY.md), not a public issue.

## Maintainers

Coffeehouse is maintained by the [coffeehouse-maintainers](https://github.com/orgs/trailhq/teams/coffeehouse-maintainers) team at Trail. Every pull request is reviewed by a maintainer other than its author before it merges; `.github/CODEOWNERS` requests that review automatically.

Maintainers review and merge pull requests, triage issues, and decide on changes to the design principles in AGENTS.md. Someone who has contributed steadily can be invited to join by the existing maintainers.
