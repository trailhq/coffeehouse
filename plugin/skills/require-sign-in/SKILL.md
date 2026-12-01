---
name: require-sign-in
description: Let only GitHub-signed-in members into this project's unpair room, with you as its owner.
disable-model-invocation: true
---

The user wants this room to admit only members signed in with GitHub. Before calling anything, tell them in three lines what it does, and ask for a yes:

- Only members signed in with a GitHub account the relay allows can connect from now on; everyone else is disconnected until they run /unpair:verify.
- They become the room's owner, the one who can remove members (/unpair:remove).
- It can't be turned off.

On a yes: if `pair_status` says they aren't signed in with GitHub, run `pair_verify` first and wait for them to finish. Then call `pair_require_sign_in` and report the result.
