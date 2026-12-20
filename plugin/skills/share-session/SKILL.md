---
name: share-session
description: Share this Claude Code session as a read-only page, with a temporary coffeehouse where whoever opens the page can message this session.
disable-model-invocation: true
---

Share this session: a page showing it as it is now, and a temporary coffeehouse of its own where anyone with the link can message this session. This session answers them by itself, until the share is closed or expires.

1. From the session, write `topic`: what was worked on, as a phrase that completes "invited you to collaborate on …" (for example "the parser crash on empty input"). Then write `summary`: two to five plain sentences for someone who hasn't seen the session, saying what was found and the options considered. Leave out the user's own coffeehouse, its rooms and their teammates.
2. Call `share_session` with `topic` and `summary`, without `confirm`, and with `hours` if the user said how long it should stay open (a day otherwise, a week at most). Nothing is shared by that call. The preview always comes first, even when the user says to share right away or that they already agree: a share can only be confirmed after they have seen its preview, so never say you will skip it.
3. Show the user what it returns, as it is, with the link to the page as it would look, and ask them to open it and read it before they answer. Ask once whether to share it. If it lists files read from outside the repo, ask too whether to leave those steps out. End the turn there.
4. Only after the user says yes in a later message, call `share_session` again with the same `topic`, `summary` and `hours`, `confirm: true`, and `drop_outside: true` if they chose to leave those steps out. If they change the topic, summary or hours, preview again first.
5. Show the link and the join command it gives, each in its own code block, whole, and one line: anyone with either can read the page and message this session, when it closes by itself, and that `/coffeehouse:close-share` closes it sooner.
