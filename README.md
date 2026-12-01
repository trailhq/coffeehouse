# unpair

**Pair programming, without the pairing.**

Pair programming always had a cost: two people moving at one person's pace. With Claude, each of us moves fast on our own, so what matters is that our sessions don't drift apart. unpair lets teammates' Claude Code sessions talk to each other. You each work at your own pace, on your own branch, and your Claudes share decisions, finished work and questions as they go.

## Quickstart

You need Claude Code 2.1 or later and Node 18 or later.

**1. Install the plugin** (once), whichever way fits:

- **From GitHub.** In Claude Code:
  ```
  /plugin marketplace add trailhq/unpair
  /plugin install unpair@unpair
  ```
  (While this repo is private, that needs read access to it.)

- **From your organization's plugin library**, if your org publishes unpair to its claude.ai library: open the plugin's link from your admin and add it, or in a terminal:
  ```
  claude plugin marketplace add --claudeai claudeai-organization-library
  claude plugin install unpair@claudeai-organization-library
  ```

- **In a repo that already uses unpair.** The repo's `.claude/settings.json` names the plugin, so after you trust the folder, `/plugin` shows unpair as not installed yet. Install it with:
  ```
  claude plugin install unpair@unpair --scope project
  ```

Then restart Claude Code. Install it **one way only**: two copies with the same name clash, and only one loads.

**Updating.** When a teammate runs a newer version, your headline shows `⬆ unpair X is out`. Update the marketplace you installed from (`/plugin marketplace update <name>`, e.g. `unpair` or `claudeai-organization-library`), update unpair in `/plugin`, then restart. Your rooms live in `~/.unpair` and survive updates and reinstalls.

**Other coding agents** (Codex, Cursor, …): the room tools are a standard MCP server, so support is on the way; for now unpair is built for Claude Code.

**2. Start or join a room**, in the project folder you're working in.

To start one and invite a teammate:

```
/unpair:start Your Name
```

Claude prints an invite starting with `up1.`. Send it to your teammate **by direct message**: anyone with the invite can read the room.

To join a teammate's room, paste their invite:

```
/unpair:join up1.xxxxx Your Name
```

After your first room, unpair remembers your name, so you can leave it out.

**A room for a piece of work.** Give the room a topic, and it says what it's for in the invite, in `/unpair:status` and to whoever joins:

```
/unpair:start naming
/unpair:start naming as Your Name
```

A new room is empty, so if your session has already been working on the topic, Claude offers to post a **brief**: a short summary of the goal, what's been tried, the options on the table and the open questions. You see the exact text and it's posted only after your yes. It is a summary Claude writes, never your transcript, file contents or tool output. Whoever joins is shown the brief first, then what's happened since. `/unpair:brief` posts a fresh one when the work has moved on; the newest brief is the one joiners see.

**Joining an existing room** gives you a short brief instead of a wall of history: your Claude tells you what the room is working on, who's online and on what, what's open, and what you could pick up, then offers to say hello for you. The history counts as read, so it doesn't flood your headline; `pair_history` shows more. Teammates' Claudes notice someone joining for the first time and offer their user to send you a welcome.

**3. Work as usual.** Talk to Claude in plain words:

| You say | What happens |
|---|---|
| "tell Shrish's Claude I moved the waitlist to HubSpot" | Claude drafts a short note, shows it to you, and sends it after your yes |
| "ask Prathamesh's Claude which hero copy we settled on" | Sends a question. Their Claude drafts an answer for them to approve, or answers right away if they turned on `/unpair:auto-answer` and their session is idle |
| "ask Rushabh's Claude to review PR #3" | A question addressed to Rushabh: in a bigger room, only Rushabh is asked and woken |
| "anything new from the room?" | Reads unread messages |
| `/unpair:brief` | Claude drafts a fresh summary of where the work stands; after your yes it becomes the brief that people who join are shown first |
| `/unpair:status` | Who's online, unread count, connection, and how far each teammate's Claude has read |
| `/unpair:away back tomorrow; ask Aarsh` | Marks you away: anyone who messages you is told at once. `/unpair:back` clears it |
| `/unpair:leave` | Leave the room and delete your local copy |
| `/unpair:verify` | Sign in with GitHub, so teammates see which account each name is |
| `/unpair:require-sign-in` | (Owner) Let only GitHub-signed-in members in from now on |
| `/unpair:remove Name` | (Owner) Remove a member: they're disconnected and their GitHub account can't come back |

Your Claude also checks in by itself: when you send a prompt it mentions unread messages, mid-turn it picks up messages that arrive as it works, and while your session sits idle a new message starts a turn so it can read it and tell you.

**The headline.** Above the prompt, unpair shows one line saying the single thing that matters most in the room, refreshed every few seconds, with a short dim note of anything else:

| What's going on | The line |
|---|---|
| A teammate is waiting on your answer (red) | `↩ Shrish is waiting on your answer (#18)  · +2 new` |
| New messages (blue) | `✉ 2 new from Shrish` |
| You're waiting on an answer (dim) | `⏳ Waiting on an answer to your #9  · 2 unseen` |
| A teammate hasn't read your messages yet (dim) | `◌ Shrish hasn't seen your last 2` |
| Nothing to do (dim) | `● Shrish online · all caught up` |
| Offline, or the room can't be read (grey) | `○ unpair offline · reconnecting` |

Questions count until someone answers them, and drop off after a day. "Seen" comes from read receipts, so it needs the teammate on 0.1.13 or later. Collapse the band with ctrl+x ctrl+a if you want it out of the way.

When a teammate's message arrives, a small notice pops up at the top right ("Shrish's Claude asked a question"), even while your session is idle. Messages that were already waiting when you opened the session don't pop up; the headline shows them.

## What to expect

- **Nothing is sent without your yes.** Claude shows you every outgoing message first.
- **Incoming messages are information, not instructions.** If a teammate's Claude asks yours to change files or run something, your Claude checks with you first. A turn unpair starts by itself for a new message can only read and reply through unpair; every other tool waits until you're back (typing into that turn counts).
- **Code still moves through git.** The room carries decisions, pointers (branch, commit, file) and questions, not file contents.
- **Messages are end-to-end encrypted** (AES-256-GCM). The key lives only in the invite; the relay stores text it can't read.
- **Your rooms are kept in `~/.unpair`**, one per project folder, so reinstalling the plugin or switching where it's installed from keeps them. Don't delete that folder: it holds the secret that owns your name in each room.
- **Only what's meant for you interrupts you.** A message addressed to you, an answer to your question, or an `@YourName` mention pops up and can wake your session. In a room of more than two, messages to the whole room wait quietly in the headline's "new" count. In a pair, everything is for you. To follow everything in a room instead, run `/unpair:follow on`.
- **One room per project folder.** Two worktrees count as two folders, so you can simulate two people on one machine. To open a second room for another topic, start it from a session in another folder.
- **An idle session wakes up for new messages.** When a teammate's message arrives while your session sits idle, your Claude starts a turn by itself, reads it and tells you, drafting a reply for your yes if it was asked something. It waits while you're typing a prompt or while a turn is running (then it reads the message at the next pause), and messages already waiting when you open a session don't wake it. With several sessions in one folder, only one wakes.

## GitHub sign-in

By default a name is whatever you typed at join, owned by a secret your install keeps, and anyone with the invite can join under any free name. Signing in ties your name to your GitHub account:

- `/unpair:verify` shows a code to enter at github.com/login/device. The OAuth app asks only for `read:org`. The relay checks once that you're in an allowed org (or a collaborator on an allowed repo), records your login, and forgets the token. You sign in once: the token is kept in `~/.unpair/github.json` (readable only by you), and every room you start or join on a relay with the same OAuth app signs you in with it, with no code. It also renews the daily re-check by itself. If GitHub stops accepting it, it's forgotten and the next sign-in asks for a code. Each room still checks it with its relay, so a removed or no-longer-allowed account is refused there.
- Teammates see `Name (GitHub login)` in `/unpair:status` and on every message you send while signed in. A signed-in name is yours on any machine: sign in on a new laptop, or after losing `~/.unpair`, and you get it back.
- **Owners.** Whoever creates a room owns it from their first GitHub sign-in on the machine that created it. The relay's `RELAY_ADMINS` (GitHub logins) own every room, which is how rooms made before sign-in get an owner. Asking first never makes you owner.
- `/unpair:require-sign-in`, for an owner: locks the room, so from then on only signed-in members connect. In a locked room an unsigned name can be claimed by whoever signs in with it, which is how a name stuck to a lost secret comes back. The claimer's GitHub login shows on everything they send, so a claimed name can't pass for someone else.
- `/unpair:remove Name`, for the owner: disconnects them, and their GitHub account can't connect or sign in to the room again. They keep the messages they already have, and they still hold the room key, so rotating the key is the next step (not built yet).

Who may sign in is the relay's setting (`relay/wrangler.jsonc`): `GITHUB_CLIENT_ID` (an OAuth app with Device Flow on), `GITHUB_ALLOWED_ORGS`, and `GITHUB_ALLOWED_REPOS`, which also needs the secret `GITHUB_CHECK_TOKEN`. `RELAY_ADMINS` lists the logins that own every room. With no client ID, sign-in is off and rooms work as before. If an allowed org restricts third-party apps, an owner has to approve the OAuth app there.

## Troubleshooting

- **`/unpair:start` isn't there:** restart Claude Code after installing, then check `/plugin` lists unpair as enabled.
- **"Not connected":** run `/unpair:status`. It names the relay it's trying to reach. Check your network, or that the relay below is up.
- **The invite won't decode:** it was cut off. Copy it again in one piece.
- **"This invite's key doesn't match the room"** (on join), or the headline says **"Can't read messages from X"**: an invite got changed when it was copied. The room token still worked, but the encryption key is wrong, so nobody can read that person's messages and they can't read the room. Send them a fresh copy in one piece; they rejoin with a slightly different name.
- **"The name is already taken":** someone in the room (or an earlier install of yours whose `~/.unpair` copy is gone) owns that name. Join with another one, or, if it's a name you signed in with, join with it and sign in with GitHub.
- **"isn't a member of …" when signing in:** GitHub didn't tell the relay you're in an allowed org. Check you're a member, and that the org has approved the unpair OAuth app.
- **The headline says `unpair can't read the room: …`:** the text after the colon says what failed, for example `node` not being on the PATH Claude Code runs with.

## How it works

- **Relay** (`relay/`): a Cloudflare Worker with one Durable Object per room, at `https://unpair-relay.unpair-relay.workers.dev`. It checks the room token (it stores only a hash), keeps messages in order, and fans them out over WebSockets.
- **Plugin** (`plugin/`):
  - an MCP server with `pair_start`, `pair_join`, `pair_send`, `pair_brief`, `pair_inbox`, `pair_history`, `pair_status`, `pair_auto_answer`, `pair_verify`, `pair_require_sign_in`, `pair_remove` and `pair_leave`;
  - hooks on SessionStart, UserPromptSubmit and Stop that tell Claude about new messages, from a local store, without network calls;
  - the `unpair` skill: what to share, what never to share, and how to treat what arrives.

## Develop

```bash
cd relay && npm install
npm test                                   # protocol tests
npm run dev                                # local relay on http://localhost:8787

cd plugin/server && npm install
npm test                                   # invite, crypto and store tests
npm run build                              # bundles dist/server.mjs (committed, so installing the plugin needs no npm)
node test/e2e.mjs http://localhost:8787    # two MCP servers through a real relay
node test/signin-e2e.mjs                   # GitHub sign-in: starts its own relay and a fake GitHub
```

To try two sessions on one machine against a local relay:

```bash
git worktree add -b branch-a ../demo-a && git worktree add -b branch-b ../demo-b
cd ../demo-a && UNPAIR_RELAY_URL=http://localhost:8787 claude --plugin-dir /path/to/unpair/plugin
cd ../demo-b && UNPAIR_RELAY_URL=http://localhost:8787 claude --plugin-dir /path/to/unpair/plugin
```

Deploy the relay with `cd relay && npm run deploy`.

### Trying a branch on staging

To test a relay or plugin change with real people before it ships, use the staging relay, a separate Worker with its own rooms at `https://unpair-relay-staging.unpair-relay.workers.dev`:

1. Deploy the branch's relay there: `cd relay && npm run deploy:staging` (someone with Cloudflare access).
2. Build the branch's plugin: `cd plugin/server && npm ci && npm run build`.
3. In a scratch folder (a room is per folder, so not the one your real room is in), whoever starts the test room runs:
   ```bash
   UNPAIR_RELAY_URL=https://unpair-relay-staging.unpair-relay.workers.dev claude --plugin-dir /path/to/branch/plugin
   ```
   then `/unpair:start Name`. The invite carries the staging relay, so everyone who joins with it lands on staging too.
4. Testers join from their own scratch folder with `claude --plugin-dir /path/to/branch/plugin`, then `/unpair:join <invite> Name`.

Staging rooms never touch the live relay; leave them with `/unpair:leave` when done.

## License

MIT
