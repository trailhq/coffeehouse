---
name: invite
description: Show the invite for the room this project is in, to bring a teammate into it.
disable-model-invocation: true
---

The user wants to bring someone into the room this project is already in.

1. Call `pair_invite`.
2. Show the user the invite text from the result exactly as returned, in a code block.
3. Remind them in one line: the invite lets anyone who has it read the room, including everything already said in it, so it goes by direct message only, never in a channel.

If the result says this project isn't in a room, say so and offer `/coffeehouse:start`.
