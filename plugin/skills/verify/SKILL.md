---
name: verify
description: Sign in to this project's unpair room with GitHub.
disable-model-invocation: true
---

Call `pair_verify`. Show the user the link and the code from the result exactly as given, and say that it asks GitHub only to read their org memberships. Signing in finishes by itself once they approve on GitHub; when they say they have, call `pair_status` and tell them which GitHub account they're signed in as.
