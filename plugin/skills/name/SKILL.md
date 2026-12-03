---
name: name
description: Give this coffeehouse a name, so everyone can tell which room a session is in.
disable-model-invocation: true
argument-hint: "<name>"
---

Name this room, or rename it: $ARGUMENTS

A room has no name until someone gives it one. The name is a few plain words ("Coffeehouse team", "pricing launch"). It is for everyone in the room: it shows in each person's `/coffeehouse:status` and at the end of their bottom bar.

1. If no name was given, call `pair_status` to see the current one, and ask what to call the room.
2. Naming sends a message to the room, so say the name back and get the user's yes.
3. Call `pair_name` with it.
