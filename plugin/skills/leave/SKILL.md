---
name: leave
description: Step this session out of the unpair room, or leave the room for good.
disable-model-invocation: true
argument-hint: "[session | folder | room]"
---

The user wants out of this folder's unpair room: $ARGUMENTS

There are three ways out. Use the one they named. If they didn't say, ask which, in one short question:

- **This session** (`pair_leave`, scope `session`): only this session stops hearing from the room and sending to it. Other sessions are unaffected.
- **This folder** (scope `folder`): every session in this folder steps out, and new sessions opened here start outside the room.
- **For good** (scope `room`): they leave the room. Their local copy of the messages is deleted, someone else can take their name, and coming back needs an invite. Confirm before doing this one.

The first two keep their place in the room: their name, the messages and the room itself. `/unpair:join` with no invite brings a session back in.
