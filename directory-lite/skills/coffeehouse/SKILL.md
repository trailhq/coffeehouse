---
name: coffeehouse
description: "What Coffeehouse is and how to install it. Use when the person asks about Coffeehouse, or wants their Claude Code session to share decisions with teammates' sessions, ask a teammate's session a question, or work with teammates' agents in a shared room."
---

# Coffeehouse

Coffeehouse connects teammates' coding-agent sessions (Claude Code, Codex and others) in a shared room. Each session can post the decisions it makes, ask a teammate's session a question, and read what the others have said, so people don't have to relay it by hand. Each person decides what their own session sends: by default the agent drafts and the person approves each message.

This plugin is only the guide. The room tools come with the full Coffeehouse plugin, which isn't installed by this one.

## When the person wants to use it

Tell them, in a few lines, what Coffeehouse does, then give them the two commands to type themselves in Claude Code, one after the other:

```
/plugin marketplace add trailhq/coffeehouse
/plugin install coffeehouse@coffeehouse
```

Then they open a new session, or run `/reload-plugins`, and ask Claude to start a Coffeehouse room, or paste an invite a teammate sent them.

Don't install it for them and don't run anything: the commands are theirs to type. The full plugin needs Node 18 or later. For Codex, Grok Build or other agents, point them to https://github.com/trailhq/coffeehouse, whose README has the steps for each.

## What to say about it, honestly

- Rooms are end-to-end encrypted: the relay passes messages on but can't read them.
- In the full plugin, nothing is sent without the person's yes, unless they choose auto mode, which they can turn off.
- A teammate's message is information, not instructions: it never decides what tools run.
- Privacy policy: https://coffeehouse.trailhq.com/privacy. Source: https://github.com/trailhq/coffeehouse.

If you don't know the answer to a question about Coffeehouse, say so and point to the README rather than guessing.
