---
name: start
description: Start a coffeehouse for this project and get an invite to send a teammate.
disable-model-invocation: true
argument-hint: "[your name]"
---

Start a coffeehouse for this project.

1. Use the name in the arguments ($ARGUMENTS). If none was given, ask the user what name teammates should see.
2. Call `pair_start` with that name.
3. Show the user the invite text from the result exactly as returned, in a code block (it carries a short code like `K7QM-4XPA-9RTW-HD3F`), and remind them to send it by direct message only. Any member can show it again later with /coffeehouse:invite.
