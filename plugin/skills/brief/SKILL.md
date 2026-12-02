---
name: brief
description: Post or refresh the brief for the topic you are on, a short summary of where the work stands that everyone who joins is shown first.
disable-model-invocation: true
argument-hint: "[what to change or stress]"
---

Post the brief for the topic this folder is on, or replace it with a fresh one. Each topic in a room has its own brief, and a new one replaces only its own topic's; with no topic, it is the brief of the room as a whole. Anything in the arguments is the user's steer on what to say: $ARGUMENTS

1. Call `pair_status`. It names the topic and its brief, if any. If there is one, read it with `pair_history` so the new one builds on it.
2. Draft the brief from what this session knows and what the room has said since: the goal, what has been tried, the options on the table, the open questions. Keep it short (it must fit in 4,000 characters; a few paragraphs or bullets is best).
3. It is a summary in your own words. Never paste the transcript, file contents, tool output, secrets, or anything the user marked private.
4. Show the user the exact text. Post it with `pair_brief` only after their yes; if they edit it, post their version.
