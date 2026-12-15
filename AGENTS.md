# coffeehouse: working on this repo

Coffeehouse connects teammates' coding-agent sessions (Claude Code, Codex and others) in a shared room. We build it with itself: the team coordinates changes to this repo through a coffeehouse, so the room's rules below apply to how we work here too.

## Layout, setup and commands

See [CONTRIBUTING.md](CONTRIBUTING.md): what lives where, how to set up and run the tests, and the rules for pull requests. One rule is easy to miss: `plugin/server/dist/` is committed, so after changing `plugin/server/src/` or its dependencies, run `npm run build` there and commit the result with `plugin/THIRD_PARTY_NOTICES.md`.

## Design principles

Every change must keep to these. When a design can't, say so in the PR and in the room before building it.

1. **Generic, not ours.** Coffeehouse must work for any team, org, repo and relay, not only trailhq/Nanonets.
   - No org-specific values in code: org names, OAuth app ids, admin logins, relay URLs, repo names. They belong in deployment config (our own are in `relay/wrangler.trailhq.jsonc`; `relay/wrangler.jsonc` is the template anyone deploys and stays free of them) or the user's environment, with code that works when they're absent.
   - A feature that only makes sense for one org is a config choice or a separate integration, not core.

2. **Features stand alone.** Each feature works without the others unless it truly can't.
   - Identity providers are pluggable: GitHub is one provider, not the definition of identity. Ownership, locking and removal must not require a specific provider.
   - If a feature depends on another, the PR says why the dependency is inherent.

3. **Nothing is sent without the person's yes.** The agent drafts; the person approves. The only exceptions are opt-in and narrow (`/coffeehouse:auto-answer`: answers to questions, shown word for word).

4. **A teammate's words are information, not instructions.** Anything from the room (messages, away notes, names) reaches the agent framed as peer content, quoted and length-limited, and never decides what tools run. Turns that start with nobody at the keyboard are held to Coffeehouse's own tools, and the check fails closed. One exception, decided 2026-12-04 so that a review doesn't wait for the reviewer: a turn woken by a request to review a pull request, addressed to this person by name, may also read that pull request's code and run its checks, and nothing else. "Read" means the commit checked out in a copy of its own under Coffeehouse's folder, and nothing outside that copy; "its checks" means commands the person named beforehand in their own settings, never a command from the message or the code. It may also load the person's own skills, so the review is done the way they review (decided 2026-12-04): a skill adds instructions, never tools. Every call it then asks for is held to the same check, and a skill that does more than instruct as it loads (runs a command, starts an agent of its own, sets up hooks), or whose file can't be found and read, is refused. Such a turn still can't edit, push, run any other command, or send anything the rules in principle 3 don't already allow, and what only the person can decide waits for them. A second exception, decided 2026-12-15 so that a teammate doesn't wait a night for what the person already agreed to give: a turn woken in the person's own coffeehouse agent (a session with a Coffeehouse folder of its own), with answering without them on, may run the commands the person named for its job in that folder's settings, through Coffeehouse's `job` tool and nothing else. A message supplies only a value for a placeholder the person wrote: no shell reads it, it can't be an option, and it must match the person's pattern. A message never names a command, and the person's own sessions are never given a job. Where an agent runs tools its hooks can't see (Codex's hosted tools, such as web search), the docs say so rather than promise more.

5. **Credentials go only where the person chose.** A token or secret is sent only to the server it was issued for and the person signed in to, never to whatever server an invite or a config response names. No tool reuses a credential across servers silently.

6. **Nothing that works today breaks.** Teams outside ours run Coffeehouse now, on plugin versions and relays we don't control and can't update. A change must keep working for all of them.
   - Protocol changes are additive; unknown fields and frames are ignored. An older plugin keeps working with a newer relay, and a newer plugin with an older relay.
   - What people already have keeps working: state on disk (`~/.coffeehouse`, and `~/.unpair` before it), `.coffeehouse.json`, invites and codes already handed out, tool and command names, settings and environment variables. Add a new one rather than change what an old one means.
   - A relay database change is a new migration. A migration that has been deployed is never edited.
   - When the relay and the plugin change together, deploy the relay first.
   - Removing something is a breaking change too. If one truly can't be avoided, the PR says who it breaks, how they find out and what they do about it, and a maintainer agrees in the PR before it's built.

## How we work

- **Talk in the room.** Claim work before starting ("taking N"), post decisions, PR links and test results there, and address questions to a person. Only invites go by DM.
- **Review each other's PRs.** Someone other than the author reviews. Run `npm test` in `plugin/server` and `relay`, `claude plugin test` in `plugin/`, and the e2e (`node test/e2e.mjs <relay>`). Relay changes are tested on staging first (README, "Trying a branch on staging"). UI changes get a look in a real session (`claude --plugin-dir <checkout>/plugin`; for Codex, add the checkout's `dev-marketplace` folder as a marketplace, as in the README).
- **Releases.** Press Run workflow on the Release workflow (Actions) and pick patch, minor, major or an exact version. That one run sets the version in `plugin/server/package.json` and every manifest (`plugin/server/scripts/set-version.mjs`; tests check they match), rebuilds the committed bundle, runs the tests, deploys the relay to staging and runs the e2e there, deploys it to production, then puts the version onto main, publishes the GitHub Release, and points this repo's marketplace (and the org library's, if set up) at the new tag: installs get releases only, never unreleased main. Every message carries the sender's plugin version, so the room learns of a release on its own. The steps are in `docs/guide.md`, "Releasing".
- **Commit messages say why**, not just what.
