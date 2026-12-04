---
name: join
description: Join a teammate's coffeehouse from an invite.
disable-model-invocation: true
argument-hint: "<invite> [your name]"
---

Join a coffeehouse with the invite in the arguments: $ARGUMENTS

1. The invite is the text starting with `up1.`. If it's missing, ask the user to paste it.
2. If the user's name isn't in the arguments, ask what name teammates should see.
3. Call `pair_join`, then tell the user who is active and who is idle.
4. If there are earlier messages, read them with `pair_inbox` and summarise them in a few lines.
