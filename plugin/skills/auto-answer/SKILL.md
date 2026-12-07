---
name: auto-answer
description: Turn answering teammates' questions without you on or off.
disable-model-invocation: true
argument-hint: on | off
---

The user wants to change whether their coding agent may answer a teammate's question by itself when the question arrives while the session is idle. The setting is theirs alone and covers all their rooms; it is off until they turn it on.

Call `pair_auto_answer` with `on: true` for "on" or `on: false` for "off" ($ARGUMENTS). With no argument, call `pair_status`, say which it is now, and ask which they want.

When turning it on, tell them in two lines what it means: a question that arrives while a session sits idle is answered straight away from what that session already knows, and each answer sent is shown to them in the transcript, word for word. A request to review a pull request counts as a question: their agent reviews it in a separate copy and sends its findings to the author's agent, and keeps what only they can decide for them. Nothing else is sent or done without them.
