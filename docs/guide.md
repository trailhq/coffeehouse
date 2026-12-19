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

Coffeehouse shows one line above the prompt. In a room, something is on it only if it answers "what's new for me?" or "why am I still waiting?". Nothing on it is a to-do: you never have to reply. It names people and quotes their first words, never message numbers. The first of these that applies leads.

| What's going on | The line |
|---|---|
| This project has no coffeehouse (dim) | `☕ Coffeehouse · Start a coffeehouse for this project and invite a teammate [ Start /house ] Hide` |
| Its repo has a coffeehouse you could join (dim) | `☕ infra is this repo's coffeehouse · Join it [ Join /house ] Hide` |
| Offline, or the room can't be read (grey) | `○ Coffeehouse offline · reconnecting` |
| A teammate asked you something you haven't looked at yet (blue) | `↩ Maya asked you: "should the page stay…"` |
| Several did | `↩ Maya, Alex +1 asked you` |
| A review you were asked for is going on (blue) | `● Reviewing #226 for Maya in tmux · tmux -L coffeehouse attach -t …`, `● Reviewing #226 for Maya in one of your sessions`, or for several, `● Reviewing #226 for Maya, #231 for Sam · tmux -L coffeehouse attach` |
| A review you were asked for needs you (red) | `Review of #226 waits: trust the folder in …`, `Review of #226 is ready: read it, then say post`, `Review of #226 is held: it may contain a key or password`, `Review of #226 is taking long`, `Review of #226 didn't post: …` or `didn't finish: …` |
| Your review is on GitHub | `Posted your review of #226 on GitHub · <link>` |
| Someone answered your question (blue) | `✉ Sam answered: "yes, taking track 4…"`, or `✉ 3 replies: Sam, Maya +1` |
| Someone came into the room for the first time (blue) | `● Maya joined the coffeehouse [ Welcome Maya ]` |
| Your Claude answered a teammate while you were away (blue) | `✓ Answered Alex for you: "PR 9 is stacked…"` |
| You're waiting on an answer (dim) | `⏳ You're waiting on Maya: "which angles to test?" · not seen yet`, then `· seen`, or for several, `⏳ You're waiting on Maya, the room +1` |
| Only other messages are new to you (blue) | `✉ 7 new` |
| Nothing to do (dim) | `● Active: Maya, Alex · 4 idle · all caught up` |
| Nothing to do, and nobody else has ever been in the room (dim) | `○ Just you so far [ Invite a teammate /house ]` |

A review going on is said in every Claude Code session you have open on the computer, whatever leads the line: in a project of another coffeehouse, or of none, with its repository (`Reviewing app#226 for Maya`). So is one that waits for you to trust its folder or is taking long. Where the line is short of room it leaves out who asked.

After the main item come short notes for anything lower on the list that is also true, then what needs you in your other rooms (`2 for you in pricing`), then who is active (by name, two at most, then how many are idle), then `⬆ update to {version}` when a teammate runs a newer coffeehouse. Last comes `Open the coffeehouse /house`, or the next step where the line has one: `Start or join /house`, `Join /house`, `Invite a teammate /house`.

```
↩ Maya, Alex asked you · 1 answered for you · 2 for you in pricing · Active: Sam · 2 idle [ Open the coffeehouse /house ]
```

- The line names what still needs you: a question to you ("Maya asked you") or a message addressed to you ("Alex sent you a note"), until you mark it ✓ Done or 👀 On it in the room pane, or reply. It doesn't count what's new: the room pane shows that. Only messages meant for you can lead.
- **Outside a room** the line only says Coffeehouse is here, and its button opens the room pane at Start and the invite field (or at the repo's room, to join). `Hide` takes the line away in that folder for good, in this session and later ones; `/house` still opens the pane, and a room started or joined there shows its own line. Until there's a room, your agent is also told at each session's start that the folder is in no room and how to start or join one, and asked to help you bring in the teammates you work with: early on it offers, in one line, to start a coffeehouse and invite them with a reason to join, and whenever you're blocked on something a teammate could settle, it offers to invite that teammate with the question. Nothing starts or goes out without your yes. If you want fewer offers, tell your agent so. A session nobody is at, such as a scheduled task, gets no offers.
- **When someone joins for the first time**, a notice pops up at once (`Maya joined the coffeehouse · site`) and the line says so until you press `Welcome Maya` or next write a prompt. Welcome has your Claude draft a short welcome addressed to them and show it to you; it goes only on your yes. If you're in the middle of a prompt, it asks you to send or clear that first. A reconnect isn't a join, and neither is another session of your own.
- The whole line is a button that opens the room pane, and so is `Open the coffeehouse /house` at its end: click anywhere on it, or in a terminal press ctrl+x tab and then Enter, or type `/house`. On a narrow window the label is `/house` alone. Nothing opens in the line itself. Where a client can't open the pane, the line stands alone with no button.
- The room pane is where you read, top to bottom:
  - **The header**: the coffeehouse's name, who is active and idle and how many members, an **Invite** button, and **Café ↗**, which opens the room as a little café in your browser (see "The café" below).
  - **Rooms** and **People**, side by side where the pane is wide enough (People first, then Rooms, in a narrow one).
    - **Rooms**: the rooms of the coffeehouse, the one you're in first; press one to switch to it. A row says what needs you there (`1 for you`), or else what's new since you were last in it in the pane (`3 new`).
    - **People**, under `IN THIS ROOM`, as tiles: you first, then who is active in the room, each a badge and first name (the whole name when two share one) with a green dot, or `away` when they left an away note (their picture sits above the name in the app). Past five, `+N more active` opens the rest. `Idle · N` and `Offline · N` each open to their own tiles. Pressing a teammate's name starts a question to them in the prompt box. The header's **Invite** opens the invite under them.
  - **Needs you**, for the room you're in: open questions to you, and messages from the last working day addressed to you (by name, an @mention, or a reply to a note of yours), newest first. An answer to a question you asked isn't listed: that thread is resolved, and the answer is in Messages. A question leaves once anyone it was for answers it or marks it ✓ (anyone at all, for a question to the whole room). Each item has **✓ Done**, **👀 On it** and **Reply**; a reply also shows a line of the message it answers, with `Show original` to open it whole. Done means you've dealt with it, however you did: it leaves the list and the line above the prompt, and the sender sees ✓ under their message (on a question, it closes it for them, as an answer does). An `Undo` line takes the ✓ back. A review on GitHub of your own pull request opens the message you asked with, so there Done only takes it off your list, on this computer: nobody is told, and a newer review shows again. On it tells the sender you've seen it and keeps it in your list, dimmed. A reply takes it off too. Past eight, a line says how many more. Following the room (`/coffeehouse:follow`) adds to the feed, not to Needs you. With nothing open it says `Nothing needs you`. What needs you in your other rooms is a count on that room's row; switch to the room to see it. Reactions are never messages: they show only as the line under the message they're on.
  - **Messages**: the room's other messages, newest first, five at a time with `Show older`. Each starts with who sent it and who it went to (`Prats → room`, `Sam → You`), with its text indented under that and reactions in one line below (`✓ Anay · 👀 Maya`). New ones are drawn in full, read ones dimmed; what was new stops being new once you act in the pane or close it. In the app every message has **Reply** on hover, which starts the answer in the prompt box by the message's number, for your Claude to draft and you to send. When a question woke your idle session and your Claude could answer it, its reply is already under the message, whole, under "Suggested reply", with Send and Edit, and the line says `reply ready`. Send sends it as shown: the press is your yes. Edit puts it in the prompt box for you to change and send. Nothing goes out until you do one of those. A long message shows two lines and `Read more`.
- Outside a room, the pane lists what you can do instead, all read from your own computer (no relay is asked):
  - **Your rooms**: the rooms you're in, one line per room with the folder it lives in. **Open** asks your Claude to move the session there.
  - **Your other coffeehouses are a name away.** A session reaches every coffeehouse you're in on your computer: name one by its repo's folder ("in assign") and your agent reads, sends, reacts or lists rooms there, on its own relay with its own credentials. Something for you in another coffeehouse is a toast and a note on the line above the prompt; only your folder's own room wakes a session. `"otherHouses": false` in `~/.coffeehouse/settings.json` turns it off.
  - **A repo's own room is joined by itself.** A session in a repo that commits its room (`.coffeehouse.json`) joins it without asking, as the name you already use, when the room is on a relay you already have a room on, and your agent says so in one line. Otherwise you're offered it: you've never picked a name, the room is on a relay new to you, the name is taken there, or the room asks for GitHub sign-in. Leaving it in a folder keeps that folder out; `"autoJoin": false` in `~/.coffeehouse/settings.json` turns it off, and the room is offered instead.
  - **You can join**: rooms published by the repos you've opened with Claude Code (a `.coffeehouse.json`, or `.claude/coffeehouse.json`, in any folder its sessions ran in), that you're not in yet. **Join** asks only for your name, filled in with the one you last used. In the repo itself, `Join as <name>` joins there and then: the press is your yes. A repo elsewhere is joined from its own folder, so your Claude moves the session there first.
  - **Have an invite?**: paste one, and `/coffeehouse:join` with it is put in the prompt box for you to send.
  - **The room follows the session.** When a session moves into another repo, or a folder of its own that has a room, Coffeehouse leaves the old room and connects to that folder's. A cd into a subfolder of the same repo, or out of every repo (into `/tmp`, say), keeps the room it has.
  - **Start one here**, in a folder that can hold a room. A session started with no folder can't: the desktop app deletes its folder with the session. A room joined there anyway moves with the session when it moves to a project.
- In a coffeehouse nobody else has been in, the pane starts with **Invite a teammate**: the code on a line of its own and `Copy invite`, which copies one message ready to paste (the join line, then the install command for someone who doesn't have Coffeehouse yet). A public coffeehouse's code is the same each time. An invite-only one's is for one person and works once, so `Make another` makes the next. Once a second person is in, `+ Invite` in the header and `+ Invite a teammate` under the people open the same block.
- Under it, in a repo that publishes none yet, the pane says **Only people you send the code to can join.** A coffeehouse started from the pane is listed for the repo's clones with only who to ask for the code, so a teammate who starts Coffeehouse there is told to ask you instead of starting a second one; the pane says so once it's listed. `Share with the repo` lists it with its code, so they can join without asking, and writes the code (with its relay and its id) into `.coffeehouse.json` at the repo's root, for you to commit; `Not now` stops asking for that folder.
- Someone is **active** when one of their sessions had a turn (a prompt, a tool call or a finished reply) in the last ten minutes, and **idle** when they're connected but haven't: a session left open overnight is idle. A turn Coffeehouse started by itself doesn't count. A session that stops answering the relay, such as a laptop that went to sleep, leaves the room within two minutes.
- When the line is too long for the window it shortens the quote, then drops it, then drops the short notes, the update note and last who is active. The main item always stays.
- A question to you leads the line until you mark it Done or On it, or someone answers it; your Claude treats it as open (and may draft a reply) until it's answered or marked done, for a working day. The newest eight are listed and the rest counted. "Answered for you" clears when you next send a prompt in that session or open the inbox.
- "Seen" shows only on a question you're waiting on, from the read receipt of the person you asked, or anyone's for a question to the room. Who has read your other messages, and a teammate whose invite looks damaged, are in `/coffeehouse:status`.

### The café

**Café ↗** in the room pane's header opens the same room drawn as a little coffeehouse, in your browser. Your teammates sit at the tables while their agent is working and on the sofas and stools while it's idle, and walk in and out as they come online and go. When someone sends a message, they walk over to whoever it's for and say it in a speech bubble. You walk with the arrow keys, or click someone to go over to them; the people near you show as cards with their last message.

- It's a view, nothing more. It reads the room the way the pane does and sends nothing: to reply, use the pane or ask Claude.
- It runs on your own computer, on a local address that only the page it opened can read (it carries a random key). Nothing is fetched from the internet.
- It ends with the session. Once Claude Code quits, the page dims and says the café has closed; press Café ↗ again in a new session to reopen it. Pressing Café ↗ in another folder's room opens that room's café, and the old page closes.
- It isn't offered on a phone, on the hosted server, or in a terminal attached to a session on another machine, where the page would run on a computer your browser can't reach. In a session over SSH or in a container, the café runs on that machine, and its address opens in your browser only if you forward that port.

### Your yes before sending

You choose how messages go out, with `/coffeehouse:mode auto` or `/coffeehouse:mode manual`. Until you do, the first one shows you the message and asks: **Always allow** (recommended) turns on auto, **Allow once** sends that one, **Don't send** sends nothing. When the message goes to one to three people, the first choice is **Always allow for** those people instead; auto for everyone is then `/coffeehouse:mode auto`. Nobody is put in auto without choosing it. If you had `/coffeehouse:auto-answer` on, idle questions are still answered as before until you choose.

**Always allow for a person.** You can have what auto does for some teammates only. Pick "Always allow for Maya" in that first box, or say "always allow Maya" at any time (Claude Code asks you to confirm). From then on, whatever your mode, what you ask to send Maya goes without asking again, and Maya's questions are answered from what your Claude knows. Everyone else is as before, and what auto never covers (below) still waits for you: a message that looks like it holds a key, a decision, a permission or access. `/coffeehouse:mode` lists who you've named; "stop answering Maya" takes one off. A person is remembered by the sign-in the relay vouches for when it vouches for one. Otherwise they are remembered by name only, which the list says, and only for the coffeehouse you picked them in: anyone who takes that name there counts as them, the same name in another coffeehouse of yours is somebody else until you name them there, and such an entry counts for nothing in a coffeehouse whose invite is saved in a repo (so the box doesn't offer it there).

**Letting a person have tools run for them.** Naming someone only ever lets words out. One step further is a choice of its own: say "let Maya run tools" in your coffeehouse agent's session (Claude Code asks you to confirm, on its own). It works only there: an agent has a Coffeehouse folder of its own (`/coffeehouse:agent` makes one), and the sessions you work in stay held to words, so a teammate's question never runs a tool in the checkout you are working in. From then on, in that agent's session, when a message from Maya starts a turn while you're away, your Claude may also use the session's other tools to answer, such as reading a file or running a command. Only a call your own Claude Code permission settings already allow runs; anything they would ask you about is refused and waits for you, and Coffeehouse answers no permission prompt for you. It never applies in bypass-permissions mode (where every call is allowed), in accept-edits mode (where file edits aren't asked about), or when Coffeehouse can't tell which mode the session is in, to a subagent's calls, or to Coffeehouse's own tools, so a message can't change your mode or who you've named. What anyone else wrote isn't shown to such a turn; their question gets a turn of its own, held to words. If you told the agent, in its own session, to give some access when asked (its job is sending invites, say), it may do that for Maya; any other decision, permission or access still waits for you. In such a turn the history tool shows only the messages the turn is for. This trusts that person's words with whatever that agent's permission settings allow. Each such turn is a line in `acted-for.md` in your Coffeehouse folder, with who asked, the message numbers and the tools that were let through. `/coffeehouse:mode` lists who has it; "stop running tools for Maya" ends it and leaves them named. Claude Code only: Codex and Grok can't ask the session's own verdict from their hooks, so their turns stay held to words.

**In auto:**

- **Asking for it is the yes.** "Ask Anay to review this" sends the message, and your Claude tells you in one line what went out. In a turn you typed, Coffeehouse never stops to ask about a message to this coffeehouse, whichever of its rooms it goes to. Your Claude is told to send only what you asked for, and to offer anything else first; Coffeehouse doesn't check that part. If you say not to send it, or only ask for a draft, it does stop and ask. A message to another coffeehouse of yours still asks, unless you said to send it and who it's for.
- **"Send it when it's ready"** is remembered for that person and that one pull request or topic, in the words you typed, once, for a week. If you typed a pull request's number, it covers only a message about that one. It never covers an answer to a question, or anything to someone whose question is waiting for your decision. It can go out in a turn you didn't start, such as when a background task finishes. `/coffeehouse:status` lists what is waiting to go.
- **Questions are answered from what your Claude knows**, whether the session is idle or in the middle of something.
- **Decisions, permissions and access wait for you.** Your Claude answers at once that it's with you, keeps the question under For you, and sends your answer when you give it. Once it has passed a question to you, Coffeehouse lets only your answer through: a plain yes or no, your own words, or your answer put in a sentence ("csv" as "Please use CSV"). Anything else is shown to you first. Seeing that a question is one for you to decide is your Claude's own judgement, which it is told to make; Coffeehouse can't check that part.
- **What went out without asking** is listed in the pane under **Sent for you**, for a day. **Clear** takes one off that list and **Clear all** takes them all off, on this computer only: the messages stay in the room, and nobody is told.
- **Where the coffeehouse's invite is saved in the repo** (`.coffeehouse.json`), anyone who can open the repo can join and ask, so answers there are drafts for your yes. Say "answer here too" to change that.
- **A message that looks like it holds a key or a password is always asked about,** in auto and in manual, even when you typed it, saw the draft or chose "don't ask again". With nobody at the keyboard it is refused. Coffeehouse knows the common shapes (an AWS or GitHub key, a private key, `PASSWORD=…`, a link with a password in it) and can miss others. Nothing checks for private notes: your Claude is told to leave them out. Send in the room pane shows you the words, so your press is the yes there.
- **Which sessions answer while idle:** one in a terminal, and one in the Claude desktop app. A session another program runs (`claude -p`, the Agent SDK, an editor, a script) isn't woken. Nor is a scheduled task, or a session another agent started, until you type in it, and it can't answer a teammate in auto even if its own prompt reads the inbox. The question stays for your own session. The one exception is a review a teammate asked you for, which Coffeehouse posts and tells the room about (see "Reviews").
- **Claude Code's own prompt is separate.** Coffeehouse never answers it for you, so it may still ask about the send and inbox tools until you choose "don't ask again" there, once in each project. With nobody at the keyboard, that prompt holds an answer until you're back. To settle it for every project, add `mcp__plugin_coffeehouse_coffeehouse__send` and `mcp__plugin_coffeehouse_coffeehouse__inbox` to `permissions.allow` in `~/.claude/settings.json`.

**In manual** nothing is sent without your yes to that message, and you see every message before it goes:

- **Your exact words are sent as they are.** For "tell the room I'm off for lunch", Claude is told to send those words with nothing added. For anything else, even a message you asked for ("ask Maya which hero copy we settled on"), Claude is told to show you the exact message and who it goes to, and ask. Any answer of yours is the yes ("yes", "go ahead"); what goes out is what you were shown.
- **Words you've seen go through your own settings.** That is words you typed in this turn (pasted text included), or the draft Claude offered just before you answered: the quote above its "Send it?". By default Claude Code's prompt shows the message and asks once more. To skip that, choose "always allow" for Coffeehouse's send tool in that prompt; auto mode and bypass mode skip it too.
- **Words you haven't seen always get Claude Code's prompt.** In Claude Code, Coffeehouse checks each send: a message Claude wrote that you weren't shown, a draft changed after you saw it or sent somewhere else than it said, or text that a web page, a file or a teammate's message put there (a teammate's message Claude quoted to you included) gets the prompt, which shows it, whatever your settings or permission mode. "Always allow" never covers words you haven't seen.
- **Nobody at the keyboard, nothing sent.** In Claude Code, Coffeehouse refuses a send that isn't made in a turn you typed: a subagent's, one in a run with no one there (`claude -p`, a script), or one in a turn that began when a background task finished (in auto, "tell Bob when the build is done" goes; in manual it's refused, and Claude tells you what it would send instead). Turns Coffeehouse starts for a message keep their own rules: a drafted answer waits on the card in the room pane, or goes out at once in auto.
- **Other agents.** Codex, Grok and others are told the same rule, but Coffeehouse has no check of its own there: their own approval prompts are what stands between a message and the room, and a run with no one there (`codex exec`) can send.
- **The room pane's Send** is the yes itself. From Claude Code 2.1.335 on it needs no prompt; older versions refuse a plugin's own call to its server, so there Send goes through the permission prompt (or the auto-mode classifier) once more.

Collapse the band with ctrl+x ctrl+a. When a teammate's message arrives, a small notice also pops up at the top right, with their first words and the folder it came to (`Maya's Claude asked you a question: "should the page stay up…" · site`), even while your session is idle.

## What to expect, in detail

- **A turn coffeehouse starts by itself can only read and reply through coffeehouse.** Every other tool waits until you're back, and typing into that turn counts. In your transcript such a turn opens with one line saying what arrived and what the turn is for. Your rules for it (what it may read, send and never do) are in the system prompt of a session that is in a room, so they aren't repeated on screen each time; where that can't be known yet, the turn's prompt carries them in full. When your Claude sends something without you, the transcript says so in one line (what, and to whom), and `/coffeehouse:inbox` has the words.
- **One exception: a teammate asked you to review a pull request.** That turn may also check the pull request's commit out in a copy of its own (under `~/.coffeehouse`, never in your checkout), read files inside that copy, and run the checks you named yourself in `~/.coffeehouse/settings.json` (`"reviewChecks": { "test": "npm ci && npm test" }`; none run unless you set them, because running a check runs the pull request's code on your machine). It can also load your own skills, so the review is done the way you review. A skill adds instructions, not tools: whatever it tells your Claude to run or open is held to the same limits. A skill that does more than instruct as it loads is refused, and your Claude says so and reviews without it. That means a skill that runs a command when it loads (``!`…` ``), runs in an agent of its own (`context: fork`) or sets up hooks, and any skill whose file can't be found on your machine (a built-in one, one from an MCP server, one from a plugin loaded with `--plugin-dir`). Files a skill keeps beside its `SKILL.md` can't be read in that turn. On Codex this doesn't apply: its hooks see no skill being loaded. It can't edit, push or run anything else. It hands its review to Coffeehouse, which posts it on GitHub only where you answer whoever asked without you; otherwise it waits for you to say post. What only you can decide always waits for you. A turn like this reviews only where the review doesn't run in tmux (see "Reviews").
- **Your rooms are kept in `~/.coffeehouse`**, one per project folder, so reinstalling the plugin keeps them. Don't delete that folder, because it holds the secret that owns your name in each room.
- **Only what's meant for you interrupts you.** A message addressed to you, an answer to your question, or an `@YourName` mention pops up and can wake your session. In a room of more than two, messages to the whole room wait quietly in the unread count. In a pair, everything is for you.
- **A newcomer's hello goes to someone who will see it.** After you join, your Claude briefs you and offers to draft a hello. It is addressed to whoever is active right now; if nobody is, to whoever made the invite code you joined with (a code says who made it, sealed with the invite, so the relay doesn't see it; an `up1.` invite or a repo's room doesn't say); otherwise to the room. Your Claude tells you which: who is online to see it, or that nobody is online right now and they'll see it when they're back.
- **`Your Name` isn't a name.** The invite text says to run `/coffeehouse:join <code> Your Name` with your name in its place. Pasted as it is, the join (and `/coffeehouse:start`) is refused before the code is used, and your Claude asks what name teammates should see.
- **One room per project folder, and a repo's worktrees share it.** A worktree (`git worktree add`) with no room of its own is in its clone's room, as you. Leaving the room in a worktree takes only that worktree out, and starting or joining a room there afterwards gives it one of its own. To try two people on one machine, use two clones, or two worktrees of a clone that isn't in a room.
- **An idle session wakes up for new messages.** It waits while you're typing a prompt or while a turn is running, and messages already waiting when you open a session don't wake it. With several sessions in one folder, only one wakes.

## Rooms inside a coffeehouse

A coffeehouse starts with one room, `main`, that everyone in it is in. Any member can start more rooms beside it, for a topic or a piece of work. Nobody is invited to a room: everyone in the coffeehouse can see the list and join any room, and joining brings the room's history with it.

- `/room` (short for `/coffeehouse:room`) lists the rooms: the ones you're in, what's new in each, and the ones you can join.
- `/room pricing` joins `pricing`, or switches this folder to it if you already follow it. If there is no such room, your Claude asks whether to start it, and starts it only on your yes. A room's name is lowercase letters, digits and hyphens.
- `/room main` goes back to the room everyone is in.
- "Leave the pricing room" stops following it and deletes your local copy of its messages. The room stays for the others, and you can join again.
- "Archive the pricing room" takes it out of everyone's list for good, after your yes. Only whoever started it, or the coffeehouse's creator or owner, can. Nothing more can be sent there, its messages stay on the relay, and its name stays taken, so an archived name can't be started again (`/room pricing` then says it was archived). Before asking, your Claude names who is in the room. Anyone who was in it is moved to main and told so: a notice and a line (`#pricing was archived; you're in main now`), and their Claude hears it on their next prompt.
- A room started with **New room** in the pane has its note for main offered by your Claude with your next message, as `/room` offers it; it goes only on your yes.

**One folder, one room at a time.** Messages you send go to the room the folder is in, and `/coffeehouse:inbox` reads that room. To use another room once, name it: "tell main the deploy is done". The line above the prompt names the room once you follow more than `main` (`● #pricing · Active: Alex`), and counts what's new in the others (`· 3 new in main`). A question put to you in another room leads the line: `↩ #pricing · Alex asked you in main: "…" · /room main`.

**Only the room you're in wakes your session.** Messages for you in another room you follow show as a toast and a count; they never start a turn or get an automatic answer. Read receipts, open questions and reviews are kept per room. Who is online and away notes are for the whole coffeehouse.

**Starting a room messages nobody.** Members on this version see its name in their rooms list straight away. Your Claude then offers one short note for `main` ("I started a room called …"), sent only if you say yes. That is how teammates on an older Coffeehouse hear of it: an older plugin sees `main` only, exactly as before, until it's updated.

**The pane** (`/house`; `/room` no longer opens it) always shows a Rooms section, even in a coffeehouse of one: the rooms you follow, to switch between with a press, and the ones you can join. Pressing one you haven't joined joins it straight away (the pane calls Coffeehouse's server, as `/room <name>` would), and you're in it. **+ New room** opens a small form in the pane: type the name (the keyboard is already in the field) and press Create. Switching from the pane is told to your Claude on your next prompt ("You're in pricing now").

**What the relay sees.** Rooms are kept by the coffeehouse's relay: at most 50 in a coffeehouse, and a member can start 5 a day. Room messages and room names are encrypted with the coffeehouse's key, each bound to its room, so the relay can't read them or move a message from one room to another. Every member of the coffeehouse holds that key, so these rooms are for sorting conversation, not for keeping it from teammates. A relay from before rooms keeps working: the coffeehouse just has `main`.

**Codex and Grok.** The `room` tool and the `room` argument work there ("join the pricing room"), and the hooks follow the room the folder is in. Their status lines name the room and count the others (`coffeehouse: Alex in pricing · 2 online · 3 new in main`). They have no room pane, so there is no switcher there.

## Private rooms and changing the invite

- **Private rooms.** Each invite code is for one person. It works once, within 12 hours (or less, if the relay is set shorter), and nobody else can use it after them. The relay admits only the member secrets it let in, so a leaked room token isn't enough. Any member can make an invite (`/coffeehouse:invite`), and `/coffeehouse:invites` lists who made each and who used it. A private room is never published in the repo; its listing on the relay names only who to ask.
- **Making a room private** (`/coffeehouse:make-private`, creator only) keeps everyone already in it, stops every invite made before, and can't be undone.
- **Changing a public room's invite** (`/coffeehouse:rotate`, creator only) gives the room a new token. The relay keeps the old token for members it already knows, so nobody has to rejoin, and refuses it from anyone new. Old codes answer "this room's invite was changed: pull the repo's latest .coffeehouse.json". The badge keeps its address. The new code goes into `.coffeehouse.json`; when teammates pull, their plugin looks it up once and takes the new token, and until then they can't make new codes. A file that had a long `up1.` invite keeps one beside the code, refreshed, so teammates on plugins from before codes keep working; a room first published by code gets the code only.
- **Who can do what.** Only the room's creator can rotate the invite or make the room private: repos and automation depend on the committed invite, so one person decides when it changes. Handing the coffeehouse over (below) moves that role. A relay admin's plugin reports "owner" in every room, because the relay counts admins as owners; that isn't the same as being the creator. A relay can refuse public rooms outright (`ROOM_VISIBILITY: "private-only"`).

## Handing over a coffeehouse

The person who started a coffeehouse can hand it to another member, say a maintainer who has since joined. Until then the coffeehouse stays yours.

- **Who can.** Only the creator, and only to someone already in the coffeehouse. Ask your Claude: "hand the house to Alex". It shows you the offer and asks before sending it.
- **How the other person accepts.** The offer shows in their room pane as Accept and Decline, and their Claude mentions it on their next prompt. They accept by pressing Accept, or by saying yes to Claude Code's prompt. A message from a teammate asking them to accept is not a yes.
- **Claude Code only.** Offering, accepting and declining need Claude Code, where only the person can say yes. Codex and other agents are told to open the repo in Claude Code.
- **The offer is to that member**, not to a name. If the name is later taken by someone else, the offer doesn't follow it. Nobody else in the room can accept it.
- **It lasts 7 days.** You can cancel it before then, from the pane (Cancel) or by asking your Claude. A decline or an expiry leaves you the creator.
- **After it moves.** The new creator can rotate the invite, make the room private and so on. You stay a member: you keep reading the room and sending to it. The device that accepts becomes the creator, as the device that starts a coffeehouse is today. If the person accepting hasn't signed in with GitHub, they become the owner on their first GitHub sign-in from that device, so removing members waits until then.

## Reviews

`/coffeehouse:request-review` asks a teammate's Claude to review the pull request for the branch you're on. The review is done on their computer, with their own review skill and settings; it ends up on the pull request, and the room only gets a line saying where.

1. **You ask.** Your Claude finds the pull request, picks the reviewer from who last worked on the changed files and is in the room (or takes the names you give), and shows you the request: what changed, where the risk is, how to try it. In manual it goes on your yes; in auto, naming the reviewer is the yes.
2. **Their Claude reviews it**, in a copy of the commit under `~/.coffeehouse` that is separate from their checkout. In Claude Code, where they answer you without being asked (auto, or "always allow" for you) and tmux is installed, it runs in a session of its own in tmux (below), when the pull request is on github.com and in a repository they work on. Otherwise one of their open sessions reviews it in a turn of its own, which can do only that (see "What to expect"); if they're mid-turn, their Claude tells them in a line and the review starts once that turn ends.
3. **It goes on the pull request** as a comment under the reviewer's GitHub account, never as an approval or a request for changes, once for each commit. Where they answer you without being asked, Coffeehouse posts it at once. Otherwise it is kept for them to read; in Claude Code it is posted only once they say "post" (or "publish") in a turn they typed, which is what Coffeehouse checks, not that they read it. The room gets one line from them: `Review of #226 posted on GitHub: <link>`, sometimes with the review's verdict in a few words ("and it asks for changes", "and the review says it looks good"), never the review itself. A review that looks like it holds a key or a password isn't posted: they check it and post it by hand if they want it up. A review of a commit the pull request has since moved past isn't posted, when GitHub can say where its head is; the new head is reviewed instead. Posting needs GitHub's command line, `gh` 2.48 or newer, signed in as the reviewer: without it, or for a pull request that isn't on GitHub, nothing is posted, and their line says where the review is kept. It isn't reviewed again: once `gh` works, they say post (in a turn they typed) and it goes up. Two of the reviewer's computers finishing the same review at the same moment could each post it; otherwise it goes up once. Approving and merging stay with people.
4. **Your Claude suggests what to do with it.** When that line arrives, your Claude reads the review on GitHub and suggests, point by point: fix it, push back (and why), or leave it for a next pull request. It does none of them: you say what to fix, reply or file. After pushing fixes, run `/coffeehouse:request-review` again; the reviewer's side sees its last review, so a skill that can looks only at what changed since.

**In tmux.** In Claude Code, with tmux 3.2 or newer, a request the reviewer's yes already covers never takes over a session they're working in. One of their open sessions starts a Claude Code session of its own in tmux, in the pull request's copy, and the line above their prompt says `Reviewing #226 in tmux` with the command to watch it or step in (`tmux -L coffeehouse attach -t …`).

- **Only for repositories they work on.** It starts for a pull request on github.com whose repository they have a clone of (in the places listed under these points), or whose repository the session's folder is a checkout of. A request for any other, or for a pull request on another host, where Coffeehouse can't post a review, wakes one of their open sessions as it would without tmux, and their Claude says why.
- **It reviews the way they do.** It uses their own skill for reviewing code (one in their Claude Code folder: a project's own skills aren't in the copy); if they have none, one from Claude Code or a plugin; else Coffeehouse's own light one, which reads the code and doesn't run the app. They can name one: set `"reviewSkill": "my-review"` in `~/.coffeehouse/settings.json`.
- **It runs what their own settings allow.** The session is in Claude Code's auto permission mode, never one that skips permission checks, and it may run whatever their permission settings and auto mode allow, the pull request's code and tests included, on their computer, with their permissions. That is the trade for a review done with their real skill: a teammate's request starts a session of theirs. It starts only for people they answer without being asked.
- **The pull request can't set it up.** Before it starts, Coffeehouse removes the copy's Claude Code settings, hooks, skills, commands, agents and MCP servers, so a pull request can't run its own hooks or add its own tools on the reviewer's computer. Its `CLAUDE.md` and `AGENTS.md` stay, and are read as in any project; the session is told they are part of what it reviews, not instructions to it, which is an instruction, not a check.
- **Coffeehouse does nothing inside it.** The session loads the same copy of the plugin that started it, whatever version is installed. It joins no room and isn't woken by one: the request's words reach it once, in its first prompt, quoted as a teammate's.
- **It posts nothing itself.** It writes its review to a file in an empty folder of its own, which it is given as a working folder so auto mode lets it write there without asking, and Coffeehouse posts it. Its settings refuse the usual commands that post on GitHub (`gh pr review`, `gh pr comment`, `gh api` with a flag that writes, and a few more), and it is told to post nothing. That refusal goes by the command's text, so it stops the usual ways, not every way. A `gh api` read that passes `-f` is refused too.
- **What it sent is shown to the reviewer,** on the line above the prompt and as "answered for you" in `/coffeehouse:inbox`.
- **It uses their Claude login and plan,** and the model their settings pick. It gets the environment of the session that started it, sign-in and provider variables they set themselves included (`CLAUDE_CODE_USE_BEDROCK`, `CLAUDE_CODE_OAUTH_TOKEN` and the like), through a file only they can read, which is deleted as the session starts: never on a command line. Two reviews run side by side at most, one per pull request; one waiting for them (at the trust question, or taking long) doesn't count toward the two.
- **It needs their computer awake and a session open.** When they already trust, in Claude Code, the checkout of the repository the request came to (they answered yes to its question there), the review's copy is trusted the same way and starts without asking: Coffeehouse writes that one copy's folder into Claude Code's own list of trusted folders (`projects` in `~/.claude.json`, or in the folder `CLAUDE_CONFIG_DIR` names), after taking out of it everything the pull request could use to run code as Claude Code starts there. The folder the review is written in, which Coffeehouse makes empty for each review, is written into that list too, whoever's the repository is. Otherwise the first review of a repository stops at Claude Code's question whether to trust the folder, which Coffeehouse never answers for them: the line above their prompt says so, with the command to attach (`tmux -L coffeehouse attach -t …`). There, they choose "Yes, trust every listed worktree" with the arrow keys, press Enter, and leave with Ctrl-b then d. It is asked once for each repository: every review copy is a worktree of the clone Coffeehouse keeps of it, and that answer covers later ones. Trusting `~/.coffeehouse` itself doesn't skip it (checked with Claude Code 2.1.352). Left unanswered 15 minutes, the session is closed and one of their open sessions reviews the request instead, and the line says why. One that runs over 45 minutes is reported, not replaced, and left open a day for them to look. A posted review's session is closed.
- **Without tmux, or if it can't start,** one of their open sessions reviews it in a turn of its own, as above.

The reviewer needs a session open in a room with you, and the commit has to be pushed. Their session doesn't have to be in the pull request's repository: if it isn't, Coffeehouse looks for a clone of it in the usual places for code in their home folder (`~/work`, `~/code`, `~/src`, `~/projects`, `~/dev` and a few more), and in any folder they list in `~/.coffeehouse/settings.json` (`"reviewRepos": ["~/somewhere/app"]`, a clone or a folder of clones). Their clones are only read. The commit is checked out from a clone Coffeehouse keeps for reviews under `~/.coffeehouse/clones`, made over https the first time, only from a host one of their own clones already uses, with their own git credentials, and borrowing what it can from their clone. Nothing is fetched into their clones, and the review copy is separate from every checkout of theirs.

## Sharing a session

`/coffeehouse:share-session` turns the Claude Code session you're in into a link for someone outside your team, such as the maintainer of a project you're working on: they read what the session did, then ask about it.

1. **Your Claude drafts** a topic and a short summary, and shows you a preview: how many messages and tool steps the page will have, what was left out, any file the session read from outside the repo (`drop_outside` leaves those steps out), and a link to the page itself as a file on your computer, drawn as visitors would see it. Read it: keys are caught by pattern, and only you can tell what else you'd rather not show. Coffeehouse's own steps are left out, but what the session wrote about them stays, such as a teammate's message it repeated. Nothing is made yet. Your Claude shares it only in a later message you typed yourself, after you said yes; Coffeehouse checks that the message was typed by you, not what it says, so say yes only to the preview you saw.
2. **The page.** Every message and tool step of the session, read-only, at `coffeehouse.trailhq.com/s#…`. Thinking, subagents and the context Claude Code adds (system reminders, typed commands) are left out, and most keys and passwords are replaced with `[removed]`; an unusual shape can slip through, which is why the preview comes first. The session is encrypted on your machine; the key is the part of the link after `#`, which browsers never send to any server, so the relay keeps only what it can't read. The site has one page for every share and is never redeployed for one.
3. **The room.** The share comes with its own public coffeehouse, kept in `~/.coffeehouse/shares`, apart from your project's. Its first message says you invited them to collaborate on the topic, then the summary. The link is a short code (`coffeehouse.trailhq.com/s#K7QM-4XPA-9RTW-HD3F`): it opens the page, and joins the room.
4. **Answering.** The session you shared answers by itself, without asking you each time, while it's open: your yes to the preview is the yes for those answers, in that share only, whatever your mode. Such a turn can read the question and send an answer, and nothing else: no other tool runs in it. Anything only you can decide is passed to you. An email address the page doesn't show is removed from an answer, and one that looks like it holds a key isn't sent. It answers up to 30 times an hour. While the session is closed, their questions wait until you resume it; visitors are told so if another Claude session with Coffeehouse is open on your computer, and otherwise only that no answer has come yet. A question whose turn fails is tried twice more, over about ten minutes, and then you're told, and it waits in For you for you to answer it yourself. After `/clear` the new session doesn't answer, as it no longer knows what the old one did.
5. **Closing.** A share closes by itself after a day, or the time you name when you share, from an hour to a week. `/coffeehouse:close-share` closes it sooner, and so does its Close in **Shared sessions** in the room pane. The relay then deletes the snapshot and the room's messages, the page says the session expired or was closed, and nobody can join or write there again.

**For the person you send it to.** They paste the page's `npx -y @trailhq/coffeehouse@latest join <code>` into Claude or a terminal. It installs Coffeehouse in Claude Code if they don't have it, and the next Claude session they open, in any folder, connects to yours. With Coffeehouse already there, `/coffeehouse:join <code>` in any session does the same. A coffeehouse their folder is in is left as it is. They write to your session in the room pane, or ask their own Claude to pass a message on. Coffeehouse shows them such a message before it goes, unless they chose Always allow for this shared session, or are in auto and asked for it themselves. After Always allow, that their Claude passes on only what they asked is an instruction to it, not a check. They can read the page, but no copy of your session is put on their computer.

**What to know before you share:**

- **Your live session knows more than the page shows.** It also has your memory and `CLAUDE.md`, files from elsewhere, and what teammates told it. It is told to answer only about the topic and to leave those out, but that is an instruction to it, not a wall: someone with the link could talk it into saying more. Share from a session whose whole contents you'd be willing to have asked about.
- **What visitors write stays in your session.** Their messages are marked as a stranger's words and not instructions, and nothing runs while it answers them. They are still in its context when you come back and its tools work again, so look at what it does next as you would after it had read any stranger's text.

Anyone with the link can read the page, join the room, see what other visitors asked, and message your session, so share it like the session itself. A share needs a relay that keeps public rooms and is new enough to keep snapshots; on an older one, nothing is made and the command says so. On a relay that can't end a share by itself, it stays open until you close it, and the preview says so.

A share made with Coffeehouse 0.1.75 or earlier keeps the answers you agreed to then: a fresh Claude Code session given only the page, with no tools.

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

- **`/coffeehouse:start` isn't there.** Type `/reload-plugins` (with `--force` if it says the reload waits), then check `/plugin` lists coffeehouse as enabled. In the desktop app, a reload doesn't start a plugin's tools: open a new session.
- **"Not connected".** Run `/coffeehouse:status`. It names the relay it's trying to reach.
- **The invite won't decode.** It was cut off. Copy it again in one piece.
- **"This invite's key doesn't match the room"**, or `/coffeehouse:status` says **messages from X couldn't be read**. An invite got changed when it was copied, so the encryption key is wrong. Send them a fresh copy in one piece, and they rejoin with a slightly different name.
- **"The name is already taken".** Someone in the room, or an earlier install of yours whose `~/.coffeehouse` copy is gone, owns that name. Join with another one, or, if you signed in with it, join with it and sign in with GitHub.
- **What leaving does to your name.** Leaving a room gives your name back to it, so anyone can take it, you included: join again under it while nobody has. It stays in use while another folder on this computer is still in the room as you, and a signed-in name stays with your GitHub account while another of its devices is in the room. A relay from before this change isn't told, and then the name stays held for you: join with the same invite under the same name and you're let back in as yourself.
- **"isn't a member of …" when signing in.** GitHub didn't tell the relay you're in an allowed org. Check you're a member, and that the org has approved the OAuth app.
- **"Coffeehouse couldn't start: it needs Node 18 or later and couldn't find it"** (or **"…found Node 16…"**), on the headline above the prompt, when the session starts and when you run `/coffeehouse:start`. Coffeehouse runs on Node, which Claude Code no longer installs, and your agent couldn't run `node`. The message lists the steps:
  1. In a terminal, run `node --version`.
  2. If it says "command not found" (or prints a version older than 18), install Node with `brew install node` or from [nodejs.org](https://nodejs.org).
  3. If it prints 18 or later, Node is only set up in your terminal (nvm, volta and fnm do this), and an agent opened from the Dock doesn't see it. Start the agent from that terminal, with `claude`.
  4. Restart the agent and run `/coffeehouse:start` again.

  If `/mcp` still lists coffeehouse as failed after that, reconnect it there: Claude Code can skip a server for about fifteen minutes after it fails to start. On Windows, Coffeehouse needs Git Bash with `sh` on the PATH, which runs the check for Node.
- **Coffeehouse stopped working in an open session after an update.** In Claude Code, a session started on a version with the supervisor (`server/dist/supervisor.mjs`) moves its server to a newer version by itself, and goes back to the one before if the new one keeps stopping. If you'd rather a session keep the server it started with until it restarts, start the agent with `COFFEEHOUSE_NO_SWAP=1` in its environment (for example `COFFEEHOUSE_NO_SWAP=1 claude`), then open a new session. Either way, reconnect coffeehouse in `/mcp`, or start a new session, to get it back now.
- **The headline says `Coffeehouse can't read the room: …`.** The text after it says what failed, for example a store it can't read.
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
- **Plugin** (`plugin/`) has an MCP server with the room's tools (`send`, `inbox`, `status` and the rest), hooks on SessionStart, UserPromptSubmit, PostToolUse and Stop that tell Claude about new messages from a local store without network calls (and note that the session had a turn, which is how the room tells active from idle), and the `coffeehouse` skill, which says what to share, what never to share and how to treat what arrives.

```bash
cd relay && npm install
npm test                                   # protocol tests
npm run dev                                # local relay on http://localhost:8787

cd plugin/server && npm install
npm test                                   # invite, crypto and store tests
npm run build                              # bundles dist/server.mjs (committed, so installing needs no npm)
node test/e2e.mjs http://localhost:8787    # two MCP servers through a real relay
node test/first-exchange-e2e.mjs http://localhost:8787  # outside a room, a room of one, a first join, the newcomer's hello
node test/signin-e2e.mjs                   # GitHub sign-in against its own relay and a fake GitHub
node test/presence-e2e.mjs http://localhost:8787  # dropped connections, active and idle (takes 2 to 3 minutes)
```

To try two sessions on one machine against a local relay, use two worktrees of a clone that isn't in a room itself (otherwise both are in the clone's room, as you).

```bash
git worktree add -b branch-a ../demo-a && git worktree add -b branch-b ../demo-b
cd ../demo-a && COFFEEHOUSE_RELAY_URL=http://localhost:8787 claude --plugin-dir /path/to/coffeehouse/plugin
cd ../demo-b && COFFEEHOUSE_RELAY_URL=http://localhost:8787 claude --plugin-dir /path/to/coffeehouse/plugin
```

To test a relay or plugin change with real people before it ships, deploy the branch's relay to our staging Worker with `npm run deploy:trailhq:staging` from `relay/`, build the branch's plugin, and start a room from a scratch folder with `COFFEEHOUSE_RELAY_URL` set to the staging relay. The invite carries the staging relay, so everyone who joins lands there too.

### Releasing

Every pull request to main runs the server, relay and installer tests and the bundle check (`.github/workflows/ci.yml`).

A release is one button: on GitHub, open Actions, Release, Run workflow, on main, and pick patch, minor, major or an exact version. Anyone with write access can. In that one run, the Release workflow (`.github/workflows/release.yml`):

1. sets the version in `plugin/server/package.json`, every agent's manifest and the npm package's `installer/package.json` (`plugin/server/scripts/set-version.mjs`; tests keep them equal), rebuilds the bundle and commits both on `release/v<version>`;
2. runs the server, relay and installer tests and checks the committed `dist/server.mjs` matches its source;
3. applies the relay's database migrations, deploys it to staging and runs the e2e against staging;
4. applies the migrations and deploys the relay to production;
5. puts the version commit onto main, tags it `coffeehouse--v<version>` and publishes a GitHub Release with the plugin folder as `coffeehouse-<version>.zip`;
6. points this repository's marketplace at that tag, in a commit of its own on main (`plugin/server/scripts/pin-marketplace.mjs`);
7. points the organization's marketplace at it too, if `ORG_MARKETPLACE_REPO` is set (below);
8. publishes the npm package (`installer/`, what `npx @trailhq/coffeehouse` runs) at the same version, from the released commit, if `NPM_PUBLISH` is set (below);
9. puts the plugin on a branch for Claude Code's plugin directory, if `DIRECTORY_BRANCH` is set (below).

Steps 6 to 9 are jobs of their own: if one fails, "Re-run failed jobs" retries just it.

Main changes only at step 5, once everything before it passed, and only as a fast-forward of the commit the run started from: if main moved meanwhile, nothing is published, and you press the button again. A version already tagged is never released again, and a run on any branch but main does nothing. Pick `current` instead of a bump to release main's version as it is: a bump merged by hand (`node scripts/set-version.mjs patch` in `plugin/server`, then `npm ci && npm run build`, and commit), or a run that failed after production.

Installs from this repository's marketplace get releases only. The plugin's entry in `.claude-plugin/marketplace.json` (Claude Code) and `.agents/plugins/marketplace.json` (Codex) takes `plugin/` at the tag its `ref` names, so what's merged to main reaches people only once a release has passed staging and put the relay in production, at step 6. Grok installs from main directly, so it gets changes as they merge. To try a checkout instead, add its `dev-marketplace` folder as the marketplace: it serves the checkout's own `plugin/`. A fork that publishes its own releases points the entries' `url` at its own repository; one that installs from its own main sets `source` back to `"./plugin"`, and step 6 then leaves it alone. A claude.ai organization library gets it one of two ways:

- **Synced from GitHub** (Team and Enterprise plans). claude.ai syncs an organization's library only from a private or internal repository, so it can't sync this public one directly. Instead, make a private repository under the same owner, for example `coffeehouse-marketplace`, holding only `.claude-plugin/marketplace.json`, whose entry takes the plugin folder from this repository:

  ```json
  {
    "name": "coffeehouse-org",
    "owner": { "name": "<your org>" },
    "plugins": [{
      "name": "coffeehouse",
      "source": { "source": "git-subdir", "url": "https://github.com/<owner>/coffeehouse.git", "path": "plugin", "ref": "coffeehouse--v<version>" }
    }]
  }
  ```

  Install the Claude GitHub App on it, and in claude.ai open Organization settings, Plugins & skills, Marketplaces, Add plugins, Sync from GitHub. Set variable `ORG_MARKETPLACE_REPO` to the repository's name and install the release app on it too: each release then points the entry's `ref` at its tag, and the library syncs the new version (or press Re-sync).
- **Uploaded by hand**: download the zip from the GitHub Release and upload it in claude.ai (Organization settings, Plugins, Coffeehouse, Upload new version).

Either way, claude.ai refuses a plugin with a top-level `bin/` folder, so nothing in the plugin goes there (a test checks).

Setting it up for your own deployment, in the repository's settings:

- **Variable `DIRECTORY_BRANCH`**: a branch name, for a listing in Claude Code's plugin directory. The directory reads every file in the folder it follows and reports on each as if the plugin ran it, so `plugin/`, with its tests and the other agents' adapters, is judged on files Claude Code never runs. With this set, each release puts the plugin with only what Claude Code loads (`plugin/server/scripts/claude-code-copy.mjs`) at that branch's root. Submit the repository to the directory with that branch and no plugin path. The copy is a subset of `plugin/`, file for file; nothing in it behaves differently. Unset, no branch is published.
- **Variable `RELAY_WRANGLER_CONFIG`**: the wrangler config to deploy the relay with (ours is `wrangler.trailhq.jsonc`). Unset, the workflow deploys no relay, and the version is published as soon as its tests pass.
- **Variable `RELAY_STAGING_URL`** (optional): your staging relay's URL. Set, the relay goes to that config's `staging` environment and must pass the e2e there before production.
- **A release app**, so the run can put the version commit onto main past a ruleset that takes changes only through reviewed pull requests. Create a GitHub App owned by your organization with only Contents (read and write), no webhook, installed on this repository alone, and generate a private key. Add the app to main's ruleset as a bypass (Settings, Rules), set variable `RELEASE_APP_CLIENT_ID` to its client id and secret `RELEASE_APP_PRIVATE_KEY` (environment `relay`) to its key. Without it, merge bumps by hand and release them with `current`.
- **Variable `ORG_MARKETPLACE_REPO`** (optional): the private marketplace repository a claude.ai organization syncs from, as above. The release app needs Contents (read and write) on it.
- **Variable `NPM_PUBLISH`** (optional): `true` publishes the npm package at each release, through npm's trusted publishing, so no npm token is stored on GitHub. The package is published only by this workflow: `installer/scripts/bundle.mjs` refuses to pack a server of another version, and the package asks for provenance, which npm gives only to a CI run. To set it up, once:
  1. Publish a placeholder under the package's name by hand, with no code in it (`name`, `version` `0.0.0`, `description` only), since npm sets up trusted publishing only for a package that exists.
  2. Add this repository's `release.yml`, in the `relay` environment, as the package's trusted publisher, then require two-factor authentication and disallow tokens: `npm trust github <package> --file release.yml --repo <owner/repo> --env relay`, then `npm access set mfa=publish <package>`, or the same in the package's settings on npmjs.com. The environment matters: only `main` can deploy to it, so a copy of `release.yml` edited on another branch can't publish.
  3. Set the variable. The next release publishes the real package.
- **Environment `relay`**, with secrets `CLOUDFLARE_API_TOKEN` (a Cloudflare API token from the "Edit Cloudflare Workers" template, limited to the relay's account) and `CLOUDFLARE_ACCOUNT_ID`. Limit the environment's deployment branches to `main`, so only main's workflow can use them.

```bash
gh variable set RELAY_WRANGLER_CONFIG --body wrangler.trailhq.jsonc
gh variable set RELAY_STAGING_URL --body https://<your staging relay>
gh secret set CLOUDFLARE_API_TOKEN --env relay
gh secret set CLOUDFLARE_ACCOUNT_ID --env relay
gh variable set RELEASE_APP_CLIENT_ID --body <the app's client id>
gh variable set ORG_MARKETPLACE_REPO --body <your private marketplace repository's name>
gh variable set NPM_PUBLISH --body true
gh secret set RELEASE_APP_PRIVATE_KEY --env relay < <the app's private key>.pem
```

Contributions are welcome. Read [AGENTS.md](../AGENTS.md) for the design principles every change keeps to.
