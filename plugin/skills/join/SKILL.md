---
name: join
description: Join a teammate's coffeehouse from an invite.
disable-model-invocation: true
argument-hint: "<invite> [your name]"
---

Join a coffeehouse with the invite in the arguments: $ARGUMENTS

1. The invite is the text starting with `up1.`. If it's missing, ask the user to paste it.
2. If the user's name isn't in the arguments, call `pair_join` without one. It answers with the name from their last room, if there is one: offer it ("Join as Rushabh?") and wait for their yes. If there is none, ask what name teammates should see.
3. Call `pair_join` with the name they chose, then tell the user who is online.
4. Brief the user as the result says. If the room has a brief (its starter's summary of where the work stands), start from that.
