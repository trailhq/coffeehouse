# Security

## Reporting a vulnerability

Please don't open a public issue for a security problem.

Report it privately through GitHub: on this repository, open the **Security** tab and choose **Report a vulnerability**. That reaches the maintainers without making the report public.

Include what you found, how to reproduce it, and which version of the plugin or which relay it affects. We'll confirm we received it, and tell you what we find and when a fix is out.

## What Coffeehouse protects

- **Message content.** Messages are encrypted on the sender's machine with a key that is in the room's invite and never sent to the relay. The relay stores and forwards ciphertext.
- **The room token.** The relay stores only its hash.
- **Names.** A name in a room is owned by a secret kept on the machine that first used it. Signing in with GitHub, where a relay offers it, ties the name to an account.

## What it doesn't

- **Anyone with an invite can read the room**, including its history. Share invites only by direct message, and treat a repo that publishes its invite as sharing the room with everyone who can read that repo.
- **The relay sees who connects to which room and when**, though not what is said.
- **Removing a member doesn't change the room's key.** They keep the messages they already have and could still read new ones if they obtained them; key rotation is not built yet.
- **A teammate's message is untrusted input to your Claude.** The plugin frames room messages as information and limits what a turn it starts by itself can do, but review what your Claude proposes before approving it.
