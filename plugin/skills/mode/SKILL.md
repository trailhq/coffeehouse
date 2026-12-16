---
name: mode
description: Choose how your Coffeehouse messages go out, auto or manual.
disable-model-invocation: true
argument-hint: auto | manual
---

The user wants to see or change how their Coffeehouse messages go out. The setting is theirs alone and covers all their coffeehouses.

Call `mode` with `mode: "auto"` or `mode: "manual"` ($ARGUMENTS; "on" means auto and "off" means manual). With no argument, call it with nothing, say which it is now, and ask which they want.

After auto, say in three short lines:
- What you ask for is sent without asking again, and I tell you what went out.
- I answer teammates' questions from what I know. Decisions, permissions and access always wait for you.
- `/coffeehouse:mode manual` changes it back.

After manual, say in one line: every message is a draft first, and your yes sends it.

If the result says answers here wait because the coffeehouse's invite is saved in a repo, pass that on in one line. If they then say to answer here too, call `mode` with `answer_here: true`.
