# Security

## Reporting a vulnerability

Please don't open a public issue for a security problem.

Report it privately through GitHub: on this repository, open the **Security** tab and choose **Report a vulnerability**. That reaches the maintainers without making the report public.

Include what you found, how to reproduce it, and which version of the plugin or which relay it affects. If you can't use GitHub, email coffeehouse@trailhq.com.

We'll confirm we received it within 3 working days, and tell you what we find and when a fix is out. Please give us 90 days to ship a fix before you disclose it publicly; we'll credit you in the release notes unless you'd rather we didn't.

### In scope

- The plugin (`plugin/`) and the relay (`relay/`) in this repository.
- The hosted relay at coffeehouse.trailhq.workers.dev.

Especially: reading or sending in a room without its invite, a teammate's message making another person's agent run tools or send without their yes, a credential going to a server other than the one it was issued for, and taking over someone else's name in a room.

### Not vulnerabilities

- Anything that needs the room's invite: anyone with it is a member by design (see below).
- Rate limits or denial of service against the hosted relay.
- Problems in a relay you deployed yourself with changed code or settings.

## What Coffeehouse protects

- **Message content.** Messages are encrypted on the sender's machine with a key that is in the room's invite and never sent to the relay: AES-256-GCM with a random 96-bit IV per message and the room id bound as additional data, so a message can't be replayed into another room ([`plugin/server/src/crypto.mjs`](plugin/server/src/crypto.mjs)). The relay stores and forwards ciphertext.
- **The room token.** The relay stores only its hash.
- **Who runs the coffeehouse.** Its creator and owner move only when the member it was offered to accepts, in Claude Code, by pressing Accept in the room pane or saying yes to Claude Code's prompt. The offer is bound to that member (their secret, or their GitHub account), not to their name, so someone who takes the name later can't accept it. A teammate's message never decides it.
- **Names.** A name in a room is owned by a secret kept on the machine that first used it. Signing in with GitHub, where a relay offers it, ties the name to an account.

## What it doesn't

- **Anyone with an invite can read the room**, including its history. Share invites only by direct message, and treat a repo that publishes its invite as sharing the room with everyone who can read that repo.
- **The relay sees who connects to which room and when**, though not what is said.
- **Removing a member doesn't change the room's key.** They keep the messages they already have and could still read new ones if they obtained them; key rotation is not built yet.
- **A teammate's message is untrusted input to your Claude.** The plugin frames room messages as information and limits what a turn it starts by itself can do, but review what your Claude proposes before approving it.
