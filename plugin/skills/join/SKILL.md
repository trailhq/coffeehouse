---
name: join
description: Join a teammate's coffeehouse from an invite code.
disable-model-invocation: true
argument-hint: "<invite code> [your name]"
---

Join a coffeehouse with the invite in the arguments: $ARGUMENTS

1. If the user wants to join the room this repo already has (as `pair_start` or the session's first message listed it), call `pair_join` with `repo_room` set to its number instead of an invite. Otherwise the invite is a code like `K7QM-4XPA-9RTW-HD3F` (it may come with a relay in front, like `relay.example.com/K7QM-…`), or older text starting with `up1.`. If it's missing, ask the user to paste it.
2. If the user's name isn't in the arguments, ask what name teammates should see.
3. Call `pair_join`, then tell the user who is active and who is idle.
4. If there are earlier messages, read them with `pair_inbox` and summarise them in a few lines.
