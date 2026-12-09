---
name: join
description: Join a teammate's coffeehouse from an invite code.
disable-model-invocation: true
argument-hint: "<invite code> [your name]"
---

Join a coffeehouse with the invite in the arguments: $ARGUMENTS

1. If the user wants to join the room this repo already has (as `start` or the session's first message listed it), call `join` with `repo_room` set to its number instead of an invite. Otherwise the invite is a code like `K7QM-4XPA-9RTW-HD3F` (it may come with a relay in front, like `relay.example.com/K7QM-…`), or older text starting with `up1.`. If it's missing, ask the user to paste it.
2. If the user's name isn't in the arguments, or it is the invite text's placeholder `Your Name`, ask what name teammates should see. Never join as `Your Name`.
3. Call `join`, then tell the user who is active and who is idle. When you offer the hello it suggests, address it as it says (to the people active now, or whoever invited them, or the room) and tell the user plainly who will see it, or that nobody is online right now and they'll see it when they're back.
4. If there are earlier messages, read them with `inbox` and summarise them in a few lines.
