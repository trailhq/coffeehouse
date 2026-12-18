---
name: link
description: Show up once in this project's coffeehouse, from every computer and folder.
disable-model-invocation: true
---

For when the user shows up in the room twice ("Sam" and "Sam tmp"), or wants another computer of theirs to be them here.

- Call `link` with no arguments. Show the user the code from the result exactly as given, and say that on their other computer they ask its agent to link with it (or, if that computer isn't in the coffeehouse yet, to join with the invite under their name here and this code). It works once, for 15 minutes.
- If the result says this computer also holds other names here, ask the user which name they keep. Folding a name can't be undone: from then on it stands for the kept one for everyone. Call `link` with `fold` only for the names they confirm, from the folder whose name they keep.
- When the user gives you a code from their other computer, call `link` with `code`, and tell them the name this computer has now.
