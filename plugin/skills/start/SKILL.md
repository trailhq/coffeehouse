---
name: start
description: Start a coffeehouse for this project and get an invite to send a teammate.
disable-model-invocation: true
argument-hint: "[your name]"
---

Start a coffeehouse for this project.

If Coffeehouse's `start` tool is missing (load deferred tools first, if your agent defers them), its server didn't start, and nothing under "Otherwise" can be done. The usual cause is that your coding agent found no Node 18 or later: it isn't installed, it is older than 18, or it is set up only in the terminal's profile and the agent was opened from the Dock. Give the user only these steps, word for word, and don't try another way to start the room:

1. In a terminal, run `node --version`.
2. If it says "command not found" or prints a version older than 18, install Node from https://nodejs.org (on a Mac, `brew install node` also works).
3. If it prints 18 or later, Node is only set up in the terminal. Start your coding agent from that terminal (`claude`, `codex` or `grok`).
4. Restart the agent and start the room again.

Otherwise:

If both answers below are already known, don't ask either again: call `start` right away (step 3). A setup that asked them before installing Coffeehouse is the usual case.

1. The name teammates should see: the one in the arguments ($ARGUMENTS), else one the user gave or confirmed earlier in this conversation. If there is none, leave `name` out: `start` uses the name they go by on this computer and says which. Only if it answers that there is none, ask the user what name teammates should see, and call it again with that name.
2. Whether the coffeehouse is public or private. It counts as known only if the user said it themselves, earlier in this conversation and for this coffeehouse; a guess, a default or a suggestion of yours doesn't count. Otherwise ask the user, listing Private first, as below. Recommending it is not choosing it: never choose for them.
   - **Private (recommended):** a new invite for each person, which works once, within 12 hours. Its invite never goes in the repo: people with a clone see only that it exists and whom to ask (the user's name). A private coffeehouse never becomes public.
   - **Public:** one invite that keeps working, which can go in the repo for everyone who works there. Anyone with a clone or a fork of the repo can find and join it.

   In a git repo, say in the same message, in one line, that either way it is listed for the repo, so whoever starts Coffeehouse in a clone finds it instead of starting a second one, and that they can say no to that.
3. Call `start` with the name, their choice, and `share_with_repo: true`: choosing either kind here is choosing to let people who work in this repo find it (a public one to join, a private one to ask for an invite). A coffeehouse started from the `/house` pane is listed with only who to ask. If the user said no to the listing, pass `share_with_repo: false` instead. If the relay answers that it allows private rooms only, tell the user and offer private.
   - If it says this repo already has a coffeehouse, nothing was started. Show the ones it lists and offer, in this order: join it (`join` with `repo_room`), or for a private one, who to ask for an invite; or start a separate one anyway. Ask once and don't choose for them.
   - Only if they choose a separate one: ask what it's for, then call `start` again with `separate: true` and `purpose` in their words. Claude Code asks them once more itself; that second yes is theirs to give, not yours.
4. Tell the user it's started in one line, then show only what the result gives, as it is: either the invite link's message in one code block, or the join command in a code block and the install command in a code block under "If they don't have Coffeehouse:"; then the one line of caveat. No paragraphs and nothing added. Its first room is `main`.
