---
name: remove
description: Remove a member from this project's unpair room (owner only).
disable-model-invocation: true
argument-hint: "<name>"
---

Remove the member named in the arguments ($ARGUMENTS) from this room. If no name was given, call `pair_status` and ask who.

Confirm with the user first, naming the person and their GitHub account if `pair_status` shows one. Say what removal does in this room:
- In a room that requires sign-in: they're disconnected now and that GitHub account can't connect or sign in to this room again.
- In a room anyone with the invite can join: they're disconnected and their name is freed, but they could come back under a new name. Requiring sign-in first makes the removal hold.

They keep the messages they already have. On a yes, call `pair_remove` with the name and report the result.
