---
name: badge
description: Get the "Coffeehouse | N active" badge for this room, to put in the repo's README.
disable-model-invocation: true
---

Call `pair_badge`. If the repo publishes its room (`.coffeehouse.json`, `.claude/coffeehouse.json` or `.claude/unpair.json`) and its README has a section on joining, pass that section's link as `link`. Show the user the Markdown and offer to add it to the top of the README, next to any other badges. Only edit the README if they say yes.
