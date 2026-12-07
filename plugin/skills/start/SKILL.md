---
name: start
description: Start a coffeehouse for this project and get an invite to send a teammate.
disable-model-invocation: true
argument-hint: "[your name]"
---

Start a coffeehouse for this project.

1. Use the name in the arguments ($ARGUMENTS). If none was given, ask the user what name teammates should see.
2. Ask the user, every time, whether the room is public or private. Never choose for them:
   - **Public:** one invite that keeps working, which can go in the repo for everyone who works there.
   - **Private:** a new invite for each person, which works once, within 12 hours. It can't go in the repo, and a private room never becomes public.
3. Call `pair_start` with the name and their choice. If the relay answers that it allows private rooms only, tell the user and offer private.
4. Show the user the invite text from the result exactly as returned, in a code block (it carries a short code like `K7QM-4XPA-9RTW-HD3F`), and remind them to send it by direct message only. Any member can make another with /coffeehouse:invite.
