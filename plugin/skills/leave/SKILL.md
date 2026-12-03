---
name: leave
description: Leave the topic this folder is on, or leave the coffeehouse.
disable-model-invocation: true
argument-hint: "[topic]"
---

The user wants to leave: $ARGUMENTS

- **"topic"**: call `pair_leave` with scope `topic`. They stay in the room; messages from this folder go to the room as a whole again. Nothing is deleted, and no confirmation is needed.
- **Anything else, or nothing**: they mean the room. Confirm that they want to leave it (their local copy of the messages is deleted), then call `pair_leave`. If this folder is on a topic, first ask whether they meant only the topic.
