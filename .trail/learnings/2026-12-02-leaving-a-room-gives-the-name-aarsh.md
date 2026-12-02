---
title: Leaving a room gives the name back on the relay; removing someone from an open room only kicks that device
author: Aarsh
date: 2026-12-02
branch: fix/leave-frees-name
id: l-968b1589
scope: repo
status: active
src: agent
touches:
  - relay/src/members.js
  - relay/src/index.js
  - plugin/server/src/server.mjs
  - relay/test/members.test.js
---

## Decided
- 2026-12-02, Aarsh: leaving a room tells the relay, which frees the name, so the person (or anyone) can rejoin with it. Only the name's holder can free it: its member secret, or one of its signed-in account's devices. A signed-in name stays with the account while another of its devices is still in the room.
- An owner (signed in) or relay admin can remove a member from a room anyone with the invite can join. That disconnects them, frees the name and refuses that member secret. It is not a ban: the invite gets them back under a new secret, and the notice says so. A lasting removal still needs a room that requires sign-in.

## Tried and ruled out
- Keeping remove refused in open rooms (the old rule): a stale member whose session was gone held its name forever, and nobody, not even the owner, could clear it.

## Watch out
- Close the connection before telling the relay you left. The relay drops the member's sockets, and a live connection reconnects and claims the name straight back.
- Folders on one computer share ~/.unpair, so a worktree or second clone reuses the same member secret. Leaving one folder must not free the name while another folder is still in the room, and a removed secret is refused from every folder on that computer.
- An older relay has no leave endpoint; the plugin then says the name may stay taken until an owner removes it. Deploy the relay before the plugin.

In the code:
- relay: POST /rooms/:room/leave, decision in relay/src/members.js (leave), schema v5 table removed_secrets, remove handler in relay/src/index.js.
- plugin: pair_leave in plugin/server/src/server.mjs, leaveRoom in relay-client.mjs, membershipElsewhere(home, relayUrl, room, exceptDir) in store.mjs.
- tests: relay/test/members.test.js, signin-e2e (leave/rejoin, open-room remove), worktree-e2e (leave one folder keeps the name).
