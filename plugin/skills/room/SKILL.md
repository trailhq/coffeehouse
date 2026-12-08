---
name: room
description: See the rooms inside this project's coffeehouse, or join, switch to or start one.
disable-model-invocation: true
argument-hint: "[room name]"
---

Rooms live inside a coffeehouse. Everyone is in `main`; anyone in the coffeehouse can see the other rooms and join one without an invite. This folder is in one room at a time, and messages go there.

With no name: call `room` (action `list`) and tell the user, in two or three lines, which room this folder is in, which others it follows and what's new there, and which rooms they could join.

With a name ($ARGUMENTS):

1. Call `room` with action `open` and that name. A room they follow becomes the room this folder is in; a room they don't follow yet is joined first, and its history comes with it. `main` switches back to the room everyone is in. Tell the user where they are now and what's unread there, and offer to read it.
2. If there is no room by that name, ask the user whether to start it. Only on their yes, call `room` with action `create`. Starting a room sends nothing. The answer carries a short note for `main`, so teammates (those on an older Coffeehouse see only `main`) learn the room exists: show it to the user word for word, and send it with `send` (kind `tell`, room `main`) only if they say yes.

To stop following a room the user names, call `room` with action `leave`. That is not leaving the coffeehouse.
