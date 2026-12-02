---
name: join
description: Join a teammate's unpair room from an invite, or bring this session into the room its folder is already in.
disable-model-invocation: true
argument-hint: "[<invite> [your name]]"
---

Join a unpair room. The arguments: $ARGUMENTS

**With no invite** (nothing starting with `up1.`): the user wants this session in the room its folder is already in. A room is entered per session, so a new session in a folder starts outside a room that was joined by hand. Call `pair_join` with no arguments, then tell the user what's unread. Pass `every_session: true` only if they asked for every session in this folder to be in the room. If it answers that the folder has no room, ask for an invite.

**With an invite:**

1. The invite is the text starting with `up1.`.
2. If the user's name isn't in the arguments, call `pair_join` without one. It answers with the name from their last room, if there is one: offer it ("Join as Rushabh?") and wait for their yes. If there is none, ask what name teammates should see.
3. Call `pair_join` with the name they chose, then tell the user who is online.
4. Brief the user as the result says. If the room has a brief (its starter's summary of where the work stands), start from that.
5. Say in one line that this session is in the room and that other sessions in this folder join with `/unpair:join` (for a room the repo publishes, every session is in already; `pair_status` says which).
