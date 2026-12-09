---
name: start
description: Start a coffeehouse for this project and get an invite to send a teammate.
disable-model-invocation: true
argument-hint: "[your name]"
---

Start a coffeehouse for this project.

If the `start` tool is missing, Coffeehouse's server didn't start, and nothing below can be done. The usual cause is that Claude Code found no Node 18 or later: it isn't installed, or it is set up only in the terminal's profile and Claude Code was opened from the Dock. Give the user these steps as they are, and don't try another way to start the room:

1. In a terminal, run `node --version`.
2. If it says "command not found" or prints a version older than 18, install Node from https://nodejs.org.
3. If it prints 18 or later, Node is only set up in the terminal. Start Claude Code from that terminal with `claude`.
4. Restart Claude Code and run /coffeehouse:start again.

1. Use the name in the arguments ($ARGUMENTS). If none was given, ask the user what name teammates should see.
2. Ask the user, every time, whether the room is public or private. Never choose for them:
   - **Public:** one invite that keeps working, which can go in the repo for everyone who works there. Anyone with a clone or a fork of the repo can find and join it.
   - **Private:** a new invite for each person, which works once, within 12 hours. It can't go in the repo, and a private room never becomes public.
3. Call `start` with the name and their choice. If the relay answers that it allows private rooms only, tell the user and offer private.
   - If it says this repo already has a room, nothing was started. Show the rooms it lists and offer, in this order: join it (`join` with `repo_room`), or for a private one, who to ask for an invite; or start a separate room anyway. Ask once and don't choose for them.
   - Only if they choose a separate room: ask what it's for, then call `start` again with `separate: true` and `purpose` in their words. Claude Code asks them once more itself; that second yes is theirs to give, not yours.
4. Show the user the two messages from the result exactly as returned, each in its own code block: the install steps (for a teammate who doesn't have Coffeehouse yet; they restart Claude Code after installing), then the invite, which carries a short code like `K7QM-4XPA-9RTW-HD3F`. Remind them to send the invite by direct message only. Any member can make another with /coffeehouse:invite.
