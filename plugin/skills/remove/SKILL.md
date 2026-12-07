---
name: remove
description: Remove a member from this project's coffeehouse (owner only).
disable-model-invocation: true
argument-hint: "<name>"
---

Remove the member named in the arguments ($ARGUMENTS) from this room. Call `pair_status` first: it says whether you own this room. If it says you don't, tell the user that only the room's owner can remove members (its creator, on the machine they started it from, or a GitHub-signed-in owner or relay admin) and stop. If no name was given, ask who.

Confirm with the user first, naming the person (and their GitHub account if `pair_status` shows one). They're disconnected now, along with their other sessions on that machine, even under other names. They can't connect to this room again from that machine, with the agent account they used (the account their Claude Code, Codex or Grok Build signs in with), or with their GitHub account if they signed in. Anyone else who shares that machine or agent account is removed too, and the result names them. An owner can't undo a removal yet. Someone on a new machine with another agent account, or still on an older Coffeehouse plugin in another folder, can come back with the invite. They keep the messages they already have.

On a yes, call `pair_remove` with the name and report the result, including anyone else it names.
