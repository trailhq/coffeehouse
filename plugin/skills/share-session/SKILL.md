---
name: share-session
description: Share this Claude Code session as a read-only page, with a public coffeehouse where whoever opens the page can ask about it.
disable-model-invocation: true
---

Share this session: a page showing it as it is now, and a coffeehouse of its own where anyone with the link can ask about it. A fresh Claude Code session given only the page answers them there; this session is never asked.

1. From the session, write `topic`: what was worked on, as a phrase that completes "invited you to collaborate on …" (for example "the parser crash on empty input"). Then write `summary`: two to five plain sentences for someone who hasn't seen the session, saying what was found and the options considered.
2. Call `share_session` with `topic` and `summary`, without `confirm`. Nothing is shared by that call. The preview always comes first, even when the user says to share right away or that they already agree: a share can only be confirmed after they have seen its preview, so never say you will skip it.
3. Show the user what it returns, as it is, with the link to the page as it would look, and ask them to open it and read it before they answer. Ask once whether to share it. If it lists files read from outside the repo, ask too whether to leave those steps out. End the turn there.
4. Only after the user says yes in a later message, call `share_session` again with the same `topic` and `summary`, `confirm: true`, and `drop_outside: true` if they chose to leave those steps out. If they change the topic or summary, preview again first.
5. Show the link and the join command it gives, each in its own code block, whole, and one line: anyone with either can see the session and ask about it, and `/coffeehouse:close-share` closes it.
