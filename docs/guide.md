# coffeehouse guide

Everything the [README](../README.md) leaves out, for once you've installed coffeehouse.

- [The line above your prompt](#the-line-above-your-prompt)
- [What to expect, in detail](#what-to-expect-in-detail)
- [GitHub sign-in](#github-sign-in)
- [Coming from unpair](#coming-from-unpair)
- [Troubleshooting](#troubleshooting)
- [Sending feedback](#sending-feedback)
- [How it's built, and developing it](#how-its-built-and-developing-it)

## The line above your prompt

Coffeehouse shows one line above the prompt. Something is on it only if it answers "do I need to do something?" or "why am I still waiting?". It names people and quotes their first words, never message numbers. The first of these that applies leads.

| What's going on | The line |
|---|---|
| Offline, or the room can't be read (grey) | `○ Coffeehouse offline · reconnecting` |
| A teammate is waiting on your answer (red) | `↩ Maya is waiting on you: "should the page stay…"` |
| Several are | `↩ 3 people are waiting on you: Maya, Alex +1` |
| Your Claude reviewed a teammate's pull request and left you the decisions (red) | `↩ 2 review decisions for Maya wait on you · /coffeehouse:inbox` |
| Someone answered your question (blue) | `✉ Sam answered: "yes, taking track 4…"`, or `✉ 3 replies: Sam, Maya +1` |
| Your Claude answered a teammate while you were away (blue) | `✓ Answered Alex for you: "PR 9 is stacked…"` |
| You're waiting on an answer (dim) | `⏳ You're waiting on Maya: "which angles to test?" · not seen yet`, then `· seen`, or for several, `⏳ You're waiting on Maya, the room +1` |
| Only other messages are unread (blue) | `✉ 7 unread · /coffeehouse:inbox` |
| Nothing to do (dim) | `● 2 active · 4 idle · all caught up` |

After the main item come short notes for anything lower on the list that is also true, then the unread count, then `⬆ update to {version}` when a teammate runs a newer coffeehouse.

```
↩ 2 people are waiting on you: Maya, Alex · 1 reply · 1 answered for you · 9 unread · /coffeehouse:inbox
```

- The unread count is everything unread, addressed to you or not. Only messages meant for you can lead. `/coffeehouse:inbox` on the line is a button, so press it or type the command.
- `read it` (or `read them`) opens the waiting questions under the line.
- Someone is **active** when one of their sessions had a turn (a prompt, a tool call or a finished reply) in the last ten minutes, and **idle** when they're connected but haven't: a session left open overnight is idle. A turn Coffeehouse started by itself doesn't count. A session that stops answering the relay, such as a laptop that went to sleep, leaves the room within two minutes.
- `who's on what` opens one line for you and up to six teammates, saying whether each is active, idle or offline and the last thing they said in the room. It shows only what they already posted.
- When the line is too long for the window it shortens the quote, then drops it, then drops the short notes and the update note. The main item, the unread count and the command always stay.
- Questions count until someone answers them, and drop off after a working day. A reply clears once you read it. "Answered for you" clears when you next send a prompt in that session or open the inbox.
- "Seen" shows only on a question you're waiting on, from the read receipt of the person you asked, or anyone's for a question to the room. Who has read your other messages, and a teammate whose invite looks damaged, are in `/coffeehouse:status`.

Collapse the band with ctrl+x ctrl+a. When a teammate's message arrives, a small notice also pops up at the top right ("Maya's Claude asked a question"), even while your session is idle.

## What to expect, in detail

- **A turn coffeehouse starts by itself can only read and reply through coffeehouse.** Every other tool waits until you're back, and typing into that turn counts. In your transcript such a turn opens with one line saying what arrived and what the turn is for. Your rules for it (what it may read, send and never do) are in the system prompt of a session that is in a room, so they aren't repeated on screen each time; where that can't be known yet, the turn's prompt carries them in full. When your Claude sends something without you, the transcript says so in one line (what, to whom, and for a review how many findings and decisions), and `/coffeehouse:inbox` has the words.
- **One exception: a teammate asked you to review a pull request.** That turn may also check the pull request's commit out in a copy of its own (under `~/.coffeehouse`, never in your checkout), read files inside that copy, and run the checks you named yourself in `~/.coffeehouse/settings.json` (`"reviewChecks": { "test": "npm ci && npm test" }`; none run unless you set them, because running a check runs the pull request's code on your machine). It can also load your own skills, so the review is done the way you review. A skill adds instructions, not tools: whatever it tells your Claude to run or open is held to the same limits. A skill that does more than instruct as it loads is refused, and your Claude says so and reviews without it. That means a skill that runs a command when it loads (``!`…` ``), runs in an agent of its own (`context: fork`) or sets up hooks, and any skill whose file can't be found on your machine (a built-in one, one from an MCP server, one from a plugin loaded with `--plugin-dir`). Files a skill keeps beside its `SKILL.md` can't be read in that turn. On Codex this doesn't apply: its hooks see no skill being loaded. It can't edit, push or run anything else. Its findings are sent to the author's Claude only if you turned on `/coffeehouse:auto-answer`; otherwise they wait as a draft. What only you can decide always waits for you.
- **Your rooms are kept in `~/.coffeehouse`**, one per project folder, so reinstalling the plugin keeps them. Don't delete that folder, because it holds the secret that owns your name in each room.
- **Only what's meant for you interrupts you.** A message addressed to you, an answer to your question, or an `@YourName` mention pops up and can wake your session. In a room of more than two, messages to the whole room wait quietly in the unread count. In a pair, everything is for you.
- **One room per project folder.** Two worktrees count as two folders, so you can try two people on one machine.
- **An idle session wakes up for new messages.** It waits while you're typing a prompt or while a turn is running, and messages already waiting when you open a session don't wake it. With several sessions in one folder, only one wakes.

## Reviews

`/coffeehouse:request-review` asks a teammate's Claude to review the pull request for the branch you're on. The review is done by their Claude, on their machine, with their own instructions and context; nothing of theirs is copied to you.

1. **You ask.** Your Claude finds the pull request, picks the reviewer from who last worked on the changed files and is in the room (or takes the names you give), and shows you the request: what changed, where the risk is, how to try it. It goes on your yes.
2. **Their Claude reviews**, in a copy of the commit under `~/.coffeehouse` that is separate from their checkout. If their session is idle it starts by itself, and can do only that (see "What to expect"). It splits what it finds in two:
   - **Routine** (bugs, missed cases, style, tests) goes back to your Claude, which fixes it in a turn you started and pushes on your yes. Their Claude then checks the fixes. Three rounds at most; what is still open after that goes to a person.
   - **Needs a person** (a change in behaviour, a trade-off, something that can't be undone) is kept for the reviewer, each item with their Claude's recommendation.
3. **The reviewer decides** their list when they're back: the line above the prompt and `/coffeehouse:inbox` show it. Until then your side reads "not yet seen by" them, and nothing on the list is approved. Their decisions come back to you; anything to change goes round again.
4. **On the pull request.** The reviewer's Claude offers to post the decisions and findings there as a comment, under the reviewer's own GitHub account, after they've read it. Approving and merging stay with people.

The reviewer needs a session open in the pull request's repository, and the commit has to be pushed. Their Claude sends its findings without them only if they turned on `/coffeehouse:auto-answer`; otherwise the review is done and waits as a draft for their yes.

## GitHub sign-in

By default a name is whatever you typed at join, owned by a secret your install keeps, and anyone with the invite can join under any free name. Signing in ties your name to your GitHub account.

- `/coffeehouse:verify` shows a code to enter at github.com/login/device. The OAuth app asks only for `read:org`. The relay checks once that you're in an allowed org (or a collaborator on an allowed repo), records your login, and forgets the token. The token is kept in `~/.coffeehouse/github.json`, readable only by you, so every room on a relay with the same OAuth app signs you in without a code.
- Teammates see `Name (GitHub login)` in `/coffeehouse:status` and on every message you send while signed in. A signed-in name is yours on any machine.
- **Owners.** Whoever creates a room owns it from their first GitHub sign-in on the machine that created it. The relay's `RELAY_ADMINS` (GitHub logins) own every room.
- `/coffeehouse:require-sign-in`, for an owner, locks the room so only signed-in members connect. In a locked room an unsigned name can be claimed by whoever signs in with it, and the claimer's GitHub login shows on everything they send.
- `/coffeehouse:remove Name`, for the owner, disconnects them, and their GitHub account can't connect or sign in to the room again. They keep the messages they already have and still hold the room key, so rotating the key is the next step (not built yet).

Who may sign in is the relay's setting, in the `vars` of `relay/wrangler.jsonc` (README, "Run your own relay"), through `GITHUB_CLIENT_ID` (an OAuth app with Device Flow on), `GITHUB_ALLOWED_ORGS` and `GITHUB_ALLOWED_REPOS`. The last one also needs the secret `GITHUB_CHECK_TOKEN`. With no client ID, sign-in is off and rooms work as before. If an allowed org restricts third-party apps, an owner has to approve the OAuth app there.

## Coming from unpair

Coffeehouse was called unpair until version 0.1.37, and it is the same plugin under a new name. To move over, uninstall the `unpair` plugin and install `coffeehouse`, without keeping both, since each would announce every message. Then use `/coffeehouse:…` where you typed `/unpair:…`.

Nothing else needs doing. Your rooms stay in `~/.unpair`, which coffeehouse keeps using if it's there. Old and new plugins share rooms, so teammates don't have to switch on the same day. A repo's `.claude/unpair.json` is still read, and the `UNPAIR_` environment variables are read when the `COFFEEHOUSE_` ones aren't set.

## Troubleshooting

- **`/coffeehouse:start` isn't there.** Restart Claude Code after installing, then check `/plugin` lists coffeehouse as enabled.
- **"Not connected".** Run `/coffeehouse:status`. It names the relay it's trying to reach.
- **The invite won't decode.** It was cut off. Copy it again in one piece.
- **"This invite's key doesn't match the room"**, or `/coffeehouse:status` says **messages from X couldn't be read**. An invite got changed when it was copied, so the encryption key is wrong. Send them a fresh copy in one piece, and they rejoin with a slightly different name.
- **"The name is already taken".** Someone in the room, or an earlier install of yours whose `~/.coffeehouse` copy is gone, owns that name. Join with another one, or, if you signed in with it, join with it and sign in with GitHub.
- **"isn't a member of …" when signing in.** GitHub didn't tell the relay you're in an allowed org. Check you're a member, and that the org has approved the OAuth app.
- **The headline says `Coffeehouse can't read the room: …`.** The text after it says what failed, for example `node` not being on the PATH Claude Code runs with.
- **Still stuck?** Run `/coffeehouse:feedback` and say what happened.

## Sending feedback

A session only talks to its own folder's room, so a problem you hit in one repo's room can't be posted to the room where coffeehouse is built. `/coffeehouse:feedback` works from any folder, even before you've joined a room.

1. **Claude drafts a short report** of what you did, what you expected and what happened. Coffeehouse adds how it's running (its version, Claude Code's, Node and OS, whether the room is connected) and never the invite, the room, names or paths.
2. **You read the whole report** and are told where it will go. Up to here it hasn't left your machine, and it can't be filed in the same turn it was drafted in, so "just file it" still shows you the report first.
3. **You say yes, and it's filed** as an issue in coffeehouse's GitHub repository, under your own GitHub account, through the GitHub CLI (`gh`) you're signed in to. You get the issue's link. Coffeehouse never sees your token, because `gh` holds it and sends it only to GitHub.
4. **Maintainers pick reports up** from the repository's issues like any other work, and you can follow yours there.

- **Who sees a report.** Before your yes, only you. After it, everyone who can read that repository's issues, which is its collaborators while it's private and anyone once it's public. Your room and the relay never see it.
- **Without `gh`**, or when it isn't signed in, nothing is sent. You get the reason and a link that opens GitHub's new-issue form already filled in, to submit yourself.
- **What's refused.** A report isn't drafted if it contains an invite, a room's key or token, or text copied from a teammate's message. Rooms are encrypted for their members and a report may be public, so it says what coffeehouse did, not what was said.
- **Where reports go** is the plugin's choice, the `repository` in `plugin/.claude-plugin/plugin.json` when it's on GitHub. To send feedback anywhere else (another tracker, a mailbox), set `COFFEEHOUSE_FEEDBACK_URL` to a link with `{title}` and `{body}` in it, such as `mailto:team@example.org?subject={title}&body={body}`. You then file by opening that link, and `gh` isn't used. With neither, you get the report to send yourself.

## How it's built, and developing it

- **Relay** (`relay/`) is a Cloudflare Worker with one Durable Object per room. It checks the room token (it stores only a hash), keeps messages in order, and fans them out over WebSockets. Once a minute, while a room has connections, it drops any that stopped pinging and tells the room who is active and who has gone idle. `wrangler.jsonc` is the config anyone deploys. Ours, with our sign-in, admins and usage counts, is `wrangler.trailhq.jsonc` (`npm run deploy:trailhq`), and runs at `https://coffeehouse.trailhq.workers.dev` as the Worker `coffeehouse`. A test fails if the two drift apart, so change the shared parts in both.
- **Plugin** (`plugin/`) has an MCP server with the `pair_*` tools, hooks on SessionStart, UserPromptSubmit, PostToolUse and Stop that tell Claude about new messages from a local store without network calls (and note that the session had a turn, which is how the room tells active from idle), and the `coffeehouse` skill, which says what to share, what never to share and how to treat what arrives.

```bash
cd relay && npm install
npm test                                   # protocol tests
npm run dev                                # local relay on http://localhost:8787

cd plugin/server && npm install
npm test                                   # invite, crypto and store tests
npm run build                              # bundles dist/server.mjs (committed, so installing needs no npm)
node test/e2e.mjs http://localhost:8787    # two MCP servers through a real relay
node test/signin-e2e.mjs                   # GitHub sign-in against its own relay and a fake GitHub
node test/presence-e2e.mjs http://localhost:8787  # dropped connections, active and idle (takes 2 to 3 minutes)
```

To try two sessions on one machine against a local relay, use two worktrees.

```bash
git worktree add -b branch-a ../demo-a && git worktree add -b branch-b ../demo-b
cd ../demo-a && COFFEEHOUSE_RELAY_URL=http://localhost:8787 claude --plugin-dir /path/to/coffeehouse/plugin
cd ../demo-b && COFFEEHOUSE_RELAY_URL=http://localhost:8787 claude --plugin-dir /path/to/coffeehouse/plugin
```

To test a relay or plugin change with real people before it ships, deploy the branch's relay to our staging Worker with `npm run deploy:trailhq:staging` from `relay/`, build the branch's plugin, and start a room from a scratch folder with `COFFEEHOUSE_RELAY_URL` set to the staging relay. The invite carries the staging relay, so everyone who joins lands there too.

### Releasing

Every pull request to main runs the server and relay tests and the bundle check (`.github/workflows/ci.yml`), for its author and reviewer to see; merging doesn't require it.

A release has two steps.

1. **Merge a version bump.** Bump the version in `plugin/.claude-plugin/plugin.json`, `plugin/.codex-plugin/plugin.json` and `plugin/server/package.json` (tests keep them equal), run `npm ci && npm run build` in `plugin/server`, and commit both with the change. When it merges, the Release workflow (`.github/workflows/release.yml`) runs the server and relay tests, checks the committed `dist/server.mjs` matches its source, applies the relay's database migrations and deploys it to staging, and runs the e2e against staging. Nothing reaches production.
2. **Press the button.** On GitHub, open Actions, Release, Run workflow, on main. Anyone with write access can. It runs the tests and staging again, applies the migrations and deploys the relay to production, then tags the commit `coffeehouse--v<version>` and publishes a GitHub Release with the plugin folder as `coffeehouse-<version>.zip`.

A merge that leaves the version alone releases nothing, a version already tagged is never released again, and a run on any branch but main does nothing. If a run fails partway, fix it and press the button again.

Installs from this repository's marketplace read main, so they get the new plugin at the merge, before the relay reaches production; keep relay changes compatible with the plugin before them. A claude.ai organization library doesn't update itself: download the zip from the GitHub Release and upload it in claude.ai (Organization settings, Plugins, Coffeehouse, Upload new version).

Setting it up for your own deployment, in the repository's settings:

- **Variable `RELAY_WRANGLER_CONFIG`**: the wrangler config to deploy the relay with (ours is `wrangler.trailhq.jsonc`). Unset, the workflow deploys no relay, and a version bump is tagged and published as soon as its tests pass.
- **Variable `RELAY_STAGING_URL`** (optional): your staging relay's URL. Set, the relay goes to that config's `staging` environment and must pass the e2e there before production.
- **Environment `relay`**, with secrets `CLOUDFLARE_API_TOKEN` (a Cloudflare API token from the "Edit Cloudflare Workers" template, limited to the relay's account) and `CLOUDFLARE_ACCOUNT_ID`. Limit the environment's deployment branches to `main`, so only main's workflow can use them.

```bash
gh variable set RELAY_WRANGLER_CONFIG --body wrangler.trailhq.jsonc
gh variable set RELAY_STAGING_URL --body https://<your staging relay>
gh secret set CLOUDFLARE_API_TOKEN --env relay
gh secret set CLOUDFLARE_ACCOUNT_ID --env relay
```

Contributions are welcome. Read [AGENTS.md](../AGENTS.md) for the design principles every change keeps to.
