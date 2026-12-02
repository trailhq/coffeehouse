---
name: start
description: Start a unpair room and get an invite to send a teammate, or start a topic for a piece of work inside the room you are already in.
disable-model-invocation: true
argument-hint: "[topic] [as Your Name]"
---

Start a unpair room from this session, or start a topic inside the room this folder is already in. The room is this session's: other sessions in the folder join it with `/unpair:join`. The arguments: $ARGUMENTS

1. Work out the topic and the name.
   - The **topic** is the piece of work, in a few plain words ("naming", "pricing page"). It is optional for a new room.
   - The **name** is what teammates see the user as. It follows "as" ("naming as Rushabh"). If the arguments are only the user's own name (the older form, `/unpair:start Your Name`), that is the name and there is no topic. If you can't tell which it is, ask.
2. Call `pair_start` with the topic and the name. Leave the name out if none was given: unpair reuses the one from the user's last room. If it answers that it needs a name, ask the user and call it again.
3. The result says which of two things happened:
   - **A new room.** Show the user the invite text from the result exactly as returned, in a code block, and remind them to send it by direct message only.
   - **A topic in the room this folder was already in.** There is no new room and no invite: the teammates are already here. Tell the user that messages from this session now carry the topic (other sessions in the folder keep theirs), and that the session takes the topic's name. If the topic was already under way, read its brief and tell them where it stands.
4. A new room or topic is empty, so teammates learn nothing about the work so far. If this session has already worked on it, offer to post a **brief**:
   - Draft it fresh, in a few short paragraphs or bullets: the goal, what has been tried, the options on the table, the open questions.
   - It is a summary in your own words. Never paste the transcript, file contents, tool output, secrets, or anything the user marked private.
   - Show the user the exact text. Post it with `pair_brief` only after their yes; if they edit it, post their version.
   If the session has nothing on the topic yet, skip this and say they can run `/unpair:brief` later.
