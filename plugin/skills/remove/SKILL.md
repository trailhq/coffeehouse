---
name: remove
description: Remove a member from this project's coffeehouse (owner only).
disable-model-invocation: true
argument-hint: "<name>"
---

Remove the member named in the arguments ($ARGUMENTS) from this room. If no name was given, call `pair_status` and ask who.

Only the room's owner can: its creator, on the machine they started it from, or a GitHub-signed-in owner or relay admin. No sign-in is needed.

Confirm with the user first, naming the person (and their GitHub account if `pair_status` shows one). They're disconnected now, and can't connect to this room again from that machine under any name, with the agent account they used (the account their Claude Code, Codex or Grok Build signs in with), or with their GitHub account if they signed in. Someone on a new machine with another agent account can still come back with the invite. They keep the messages they already have. On a yes, call `pair_remove` with the name and report the result.
