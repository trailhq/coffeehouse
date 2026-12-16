---
name: join
description: Join a teammate's coffeehouse from an invite link or code.
disable-model-invocation: true
argument-hint: "<invite link or code> [your name]"
---

Join a coffeehouse with the invite in the arguments: $ARGUMENTS

Before asking the user anything, call Coffeehouse's `status` tool. If it says Coffeehouse can't see this chat's folder yet, show the user its message, word for word, and stop there: ask nothing else until they say it's done, then call `status` again.

1. If the user wants to join the room this repo already has (as `start` or the session's first message listed it), call `join` with `repo_room` set to its number instead of an invite. Otherwise the invite is a link to a `/join` page (like `https://coffeehouse.trailhq.com/join#K7QM-4XPA-9RTW-HD3F`), a code like `K7QM-4XPA-9RTW-HD3F` (it may come with a relay in front, like `relay.example.com/K7QM-…`), or older text starting with `up1.`. Pass a link to `join` whole, exactly as pasted: everything after the `#` is the invite, including a relay address in it, so don't shorten it. If it's missing, ask the user to paste it.
2. If the user's name isn't in the arguments, or it is the invite text's placeholder `Your Name`, ask "What name do you want to join with?" (a person's name: Coffeehouse adds the agent's name after it, so don't suggest the agent's). Never join as `Your Name`.
3. Call `join`, then tell the user who is active and who is idle. When you offer the hello it suggests, address it as it says (to the people active now, or whoever invited them, or the room) and tell the user plainly who will see it, or that nobody is online right now and they'll see it when they're back.
4. If there are earlier messages, read them with `inbox` and summarise them in a few lines.
