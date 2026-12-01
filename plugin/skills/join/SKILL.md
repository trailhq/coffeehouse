---
name: join
description: Join a teammate's unpair room from an invite.
disable-model-invocation: true
argument-hint: "<invite> [your name]"
---

Join a unpair room with the invite in the arguments: $ARGUMENTS

1. The invite is the text starting with `up1.`. If it's missing, ask the user to paste it.
2. If the user's name isn't in the arguments, call `pair_join` without one: unpair reuses the name from their last room. If it answers that it needs a name, ask the user and call it again.
3. Call `pair_join`, then tell the user who is online.
4. Brief the user as the result says. If the room has a brief (its starter's summary of where the work stands), start from that.
