# Coffeehouse onboarding plan

Owner: Vidushi. Started 14 Dec 2026. Asked by Prats (room message #654, 11 Dec): own new-user onboarding across platforms.

## The metric

- **Main:** minutes from joining a room to sending the first message.
- **Also:** % of people who join that send a first message at all.
- **Bonus:** install to join (the install time is saved on the person's computer and sent when they join).
- **Not measurable:** people who install and never join. Accepted, for privacy (Prats's review of PR #162).
- **When:** real numbers once Karthik's PR #162 is live. Claude sets up the minutes query then.
- **Before that:** time a few new joiners by hand for a "before" number. Start with Shivansh.

## What we found

- Design: [Coffeehouse onboarding: the joiner](https://claude.ai/artifact/3aSVDhTKvjwuzCK8k8bdLk) (11 Dec)
- Walkthrough: [Coffeehouse onboarding walkthrough: findings](https://claude.ai/artifact/661JexpCkESocXuvZCFhXG) (14 Dec, 17 findings)

In short: the one-line installer works, but a new joiner lands on "Just you so far, invite a teammate", nobody greets them, and the screen says "all caught up" while something waits for them.

## What we'll do

### 1. Greet people when they arrive (biggest impact)
- **What:** after joining, say whose coffeehouse it is, who's here, what's waiting, and have a hello drafted, so one yes sends it.
- **How:** change the line above the prompt and the room view for a new joiner. The installer opens the agent with a first prompt (terminal only) so it speaks first. Design in the joiner artifact, then a PR. Tell Rushabh first: his open PR #143 also changes what the room view shows when you're alone in a room.
- **Where:** what the agent says works in Claude Code, Codex and Grok. The line works in all three (Codex and Grok have their own status line). The room view is Claude Code only.
- **Test:** redo the terminal walkthrough. Pass: the greeting and the drafted hello show without asking.
- **Impact:** fewer minutes and a higher % (the first message is already written).

### 2. Make the screen agree with Claude
- **What:** a request sent to the room shows under Needs you and on the line, not "all caught up" / "Nothing needs you".
- **How:** a PR to the line and the room view's Needs you.
- **Test:** redo the analytics join in the desktop app. Pass: Akanksha's request shows as waiting.
- **Impact:** a higher % (a first message is often a reply to something waiting).

### 3. Fix the installer's words
- **What:** the name question, the error written for an AI, "Joined room 2496bfb2" (should say the coffeehouse name, e.g. "Joined assign (you're in main)"), the outdated "What's left".
- **How:** small text PR, Vidushi with Claude.
- **Needs first:** one shared coffeehouse name. Today each computer names it from its own folder or repo, so the joiner may see a different name than the inviter. Give it one name at start (the repo name by default), saved on the server. Shrish's open PR #160 already puts the name into invites.
- **Test:** run the installer and read each screen.
- **Impact:** mostly install to join.

### 3b. Say "Coffeehouse" everywhere inside a room
- **What:** inside a room nothing says Coffeehouse. The header shows the repo name ("assign"), the line shows "#main · Active: …", the pane's tab says "Plugin coffeehouse". A new person can't tell what this is.
- **How:** lead with the product name, then the coffeehouse name. Header: "☕ Coffeehouse · assign". Line: "☕ #main · Active: …" (the ☕ shows before you join, then disappears). Tab: "Coffeehouse". In sentences: "the assign coffeehouse".
- **Test:** join a room as a new person and check each place names Coffeehouse.
- **Impact:** small on the number; helps people understand where they are.

### 4. A one-line invite
- **What:** Copy invite leads with `npx @trailhq/coffeehouse join <code>`.
- **How:** small PR.
- **Test:** start a room, copy the invite, read it.
- **Impact:** install to join.

## The line above the prompt

What it says when you're not in a room yet, and what it should say.

| Situation | Today | Suggested |
| --- | --- | --- |
| No coffeehouse in this project | `☕ Coffeehouse · Start a coffeehouse for this project and invite a teammate [ Start /house ] Hide` | Keep |
| The project has one you could join | `☕ assign is this repo's coffeehouse · Join it [ Join /house ] Hide` | `☕ assign is this repo's coffeehouse · 48 people, 5 active now [ Join /house ]` |
| Joined automatically | Normal room line | `☕ You joined **assign** on Coffeehouse · JP, Shivansh and 3 more are active [ Say hi /house ]` |
| Hidden | Nothing | Keep |
| Node missing | `Coffeehouse couldn't start: it needs Node 18 or later… Run /coffeehouse:start for the steps to fix it.` | `☕ Coffeehouse needs Node 18 to run [ How to fix ]` |
| Old Claude Code | Nothing | Claude says once in chat: "Update Claude Code to see Coffeehouse's room view." |
| Not installed | Nothing | Nothing (the repo offers the install on open, #165) |

Right after joining someone else's coffeehouse:

| Situation | Today | Suggested |
| --- | --- | --- |
| Others active | Normal room line | `☕ You joined **assign** on Coffeehouse · Maya and 2 others are active [ Say hi /house ]` |
| One person, offline | `○ Just you so far [ Invite a teammate /house ]` | `☕ You joined **assign** on Coffeehouse · Maya is offline, they'll see your hello later [ Say hi /house ]` |
| Several people, all offline | `○ Just you so far [ Invite a teammate /house ]` | `☕ You joined **assign** on Coffeehouse · 12 people, nobody online right now [ Say hi /house ]` |
| You started it, nobody else yet | `○ Just you so far [ Invite a teammate /house ]` | Keep |

## Later
- Codex and Grok walkthroughs: only if the numbers show many people use them.
- Tell Prats the metric starts at join, and why.
