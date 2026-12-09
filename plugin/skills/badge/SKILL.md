---
name: badge
description: "Get the \"Coffeehouse | N active · M members\" badge for this room, to put in the repo's README."
disable-model-invocation: true
---

Call `badge`. If the repo publishes its room (`.coffeehouse.json`, `.claude/coffeehouse.json` or `.claude/unpair.json`) and its README has a section on joining, pass that section's link as `link`. Show the user the Markdown and offer to add it, centred, at the top of the README under the title, or into the README's existing row of badges. Only edit the README if they say yes.
