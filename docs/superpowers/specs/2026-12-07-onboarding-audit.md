# Onboarding: public and private rooms, short invites, one room per repo

Date: 2026-12-07. Audited at origin/main 7f53401 (0.1.46), with open PRs #77, #38, #30 and #27 noted where they change the answer.

## How it works today

- **One credential for everyone.** A room has one bearer token and one message key. An invite (`up1.` + base64 of `{u, r, t, k}`) is just those two, plus the relay URL and room id. Every invite ever given out is the same string (`invite.mjs:32`).
- **It never expires, and can't be revoked or rotated.** The relay stores the token's hash once at creation (`relay/src/index.js` `init`), which refuses to run twice. No endpoint changes it. The only way to lock someone out is to start a new room and re-invite everyone (README, "A room for your repo").
- **Anyone holding the invite gets in under any free name.** The relay admits any new member secret that has the token (`index.js` ~376–393). Removal exists only in rooms that require sign-in, and is tied to GitHub. #77 adds removal by member secret and agent-account hash.
- **The invite is shown once.** `pair_start` returns it (`server.mjs:458`), and nothing shows it again (#38 adds `/coffeehouse:invite`). The only other copy is a committed `.coffeehouse.json`.
- **One room per folder.** `pair_start` and `pair_join` refuse when the folder is already in a room (`server.mjs:446, 480`). `pair_leave` deletes the folder's store, its messages included (`store.mjs:734`).
- **"Private" is only a local flag.** The pane's "Keep invite-only" button (`room.tsx` ~926) stops the pane offering to publish. The relay knows nothing about it. Any member can still commit the invite, or forward it.

## Flow 1: I have a repo and want to add Coffeehouse

Path: install the plugin, run `/coffeehouse:start Name`, copy the invite, then either DM it or press "Share with the repo" in the pane (or hand-write `.coffeehouse.json`), commit, and optionally add the badge.

Gaps:

1. **`start` ignores a room the repo already publishes.** `pair_start` checks only `store.room()`, not `repoInvite()`. The repo then gets a second room, and the team splits: this is what happened in #38. Start should say "this repo already has a room, join it?" and create a new one only on an explicit no.
2. **It doesn't warn when the repo is public.** "Share with the repo" says "anyone who can read the repo". It doesn't check whether that means the whole internet (for example a public GitHub remote). Publishing the invite exposes the room's whole history to anyone.
3. **There is no lock-down path after publishing.** If a published room needs to go private, the only way is a new room. Every member then has to leave the old one (deleting their local history) and join again.
4. **Publish asks for a manual commit, then forgets about it.** `publishRoom` writes the file. Nothing checks later that it was committed, or that it's in `.gitignore`.
5. **The relay choice is invisible.** A room created before `.coffeehouse.json` names a relay stays on the built-in one. Only the start message mentions the relay, and only when the file chose it.
6. **The invite can't be fetched again** if the creator didn't copy it (#38).

## Flow 2: I'm in a room and want to invite someone who has never used Coffeehouse

Path: find the invite (you can't, unless you started the room or the repo publishes it), DM it, and the invitee installs the plugin, restarts, and runs `/coffeehouse:join up1… Name`.

Gaps:

1. **Members can't get the invite.** Only the creator ever saw it. Everyone else has to ask the creator (#38 fixes this for any member).
2. **The newcomer has a long cold start.** The invite text is: (1) install from a quickstart link, (2) ask your agent to join. In Claude Code that means adding a marketplace, installing, restarting, coming back to the DM and pasting a long opaque string plus a name. Nothing carries the invite across the restart.
3. **The invite isn't a link.** It's a bare `up1.` blob. A link (for example `site/join#up1…`, with the key in the fragment so the server never sees it) could show install steps for the newcomer's agent and a copyable join command. Done this way, the key still never reaches a server.
4. **Agents are treated unevenly.** The text is Claude-first ("in Claude Code: /coffeehouse:join"). Codex and Grok users get "ask your agent", with no install link for their client.
5. **Join failures are hard to read.** An unfamiliar name rule (`[A-Za-z0-9 .'_-]{1,32}`), a name already taken, a sign-in-required room that starts the GitHub device flow mid-join, and a damaged key ("join with a slightly different name" after a failed join) each send a first-time user round in circles.
6. **The folder matters, but nobody says so.** The room binds to whatever folder the session runs in. A newcomer who joins from `~` or the wrong clone gets the room there (`isSpareFolder` catches only the no-folder case).
7. **Nothing records who invited whom,** so an owner can't tell who brought in a stranger.

## Flow 3: I want to invite someone who already uses Coffeehouse, but in a different room

Path: same as flow 2, minus the install. But the invitee's folder may already hold their other room.

Gaps:

1. **A folder holds one room, so joining means losing one.** If they want the new room in the same repo folder, they must `pair_leave`, which deletes the old room's local messages and (until #27) keeps their name held on the relay. The error ("already in a room. Use pair_leave first") doesn't mention another worktree as the alternative, or what leaving costs.
2. **The invite doesn't say which room it is.** It carries no human label (team, repo, creator), so the invitee can't tell it apart from their current room before joining. The pane lists joined rooms by folder name only.
3. **They can't be "pulled in".** An existing user has a relay identity (a member secret per room, maybe a GitHub login), but there's no way to invite a known person, like "invite @karthik", for the relay to deliver to their sessions. Invites always go out-of-band.
4. **Their name isn't carried over.** `lastName()` in `rooms.mjs` fills the pane's name field, but `/coffeehouse:join` and the agent path still ask for a name every time.
5. **The relay may differ.** If the new room is on another relay, the GitHub sign-in doesn't carry over, which is correct (principle 5). The join result doesn't explain why they're being asked to sign in again.

## Gaps common to all three

- No expiry, no revocation, no per-person invites, no audit of who joined using what.
- A removed member keeps the invite and can rejoin under a new name in any room without sign-in. #77 narrows this to "a new machine and a new agent account".
- Anyone who ever saw the invite has the message key forever. Expiring the **connect** credential is still worth doing: without a working credential the relay never hands them ciphertext. But a full lock-out after a leak means rotating the key, which today means a new room.


## Decisions (2026-12-07)

1. **Any member can create an invite**, in public and private rooms alike.
2. **An invite isn't tied to a name.** The name is chosen in the invitee's session when they join, as it is today. A private invite is bound to whoever uses it first. The relay records the name they chose against the invite, so the room can see who used which one.
3. **Public rooms get token rotation, and the rotated invite is updated in the repo too.** Rotation rewrites `.coffeehouse.json` with the new code as part of the same step, then asks for a yes to commit and push it, so the repo never keeps pointing at a dead invite. The README badge has to survive this too. Today the badge key is derived from the token's hash (`relay/src/badge.js:16`), so rotation pins the badge key first (see below).
4. **`/coffeehouse:start` asks every time**: "Public (one invite, can go in the repo) or private (personal invites, 12 hours)?" Nothing is assumed.
5. **We build what we need.** This design doesn't depend on #77 or #38. It includes its own "show/create an invite" command, and removal stays out of scope.
6. **Only the room's creator can rotate a public room.** Repos and their automation depend on the committed invite (CI, bots, scripts that join the room), so a rotation breaks them. One accountable person decides when that happens.
7. **Making a room private keeps every current member.** Only invites issued from then on are personal and expire.
8. **Creating a private invite asks nothing.** `/coffeehouse:invite` creates the code and shows it. There is no "who is it for" note.
9. **Claude Code only, for now.** The checks before a second room use Claude Code's permission prompt. Codex and Grok come later.
10. **"Who to ask" comes from the repo file first, then from the relay.**
11. **No knocking.** Invites go from person to person.
12. **The relay is the source of truth for "does this repo already have a room?"**, because people won't always commit the repo file. See "Repo directory on the relay".
13. **No going back from private to public.**
14. **A repo is identified by its first commit, and Coffeehouse can be added at any point in the repo's life.** The first commit is just whatever started the repo's history, years before Coffeehouse or yesterday. Coffeehouse never has to be in it, or in any commit at all.
15. **Existing rooms are registered on the relay automatically**, with no prompt (see "Repo directory on the relay").
16. **Public or private is tracked and enforced by the relay**, with an optional relay-wide policy for organisations (see "Trust model for private organisations").

## Proposal: two kinds of room, separated by the relay

The split has to be enforced by the relay, not by a pane flag. Each room records `visibility: "public" | "private"`, set at creation. Public to private is open to the creator at any time. Private to public is never allowed (decision 13): it would expose history that members wrote expecting privacy. To open things up, start a public room.

| | Public room | Private room |
|---|---|---|
| Invite | One standing short code | A new short code for each person |
| Lifetime | Valid until the room's token is rotated | **12 hours**, checked by the relay |
| Uses | Unlimited | **One**; the code is deleted from the relay when it's used |
| Can go in a repo / README | Yes: `.coffeehouse.json` and the badge | No: publishing refuses, and the SessionStart offer ignores a private code |
| Who creates invites | Any member (`/coffeehouse:invite` shows the standing code) | Any member (`/coffeehouse:invite` creates a new code) |
| Lock-down | Creator rotates: new token and new code; the badge and current members are unaffected | Cancel an unused code; old codes expire on their own |
| Record | None | Who created each code, when it was used, and the name it was used by |

Current members never go through codes again. Once in, a member connects with their member secret, as today. In a private room the relay admits only member secrets that came in through a code (plus everyone who was a member when the room went private). A leaked room token admits nobody new.

## Short invite codes

A typical invite today is **242 characters** (`up1.` + base64 of the relay URL, room id, a 43-character token and a 43-character key). The new code looks like this:

```
K7QM-4XPA-9RTW-HD3F
```

That's 16 characters of Crockford base32 (no I, L, O or U; case and dashes ignored), which is 80 bits. As a link, it's `<site>/j#K7QM-4XPA-9RTW-HD3F`.

### How it stays end-to-end encrypted

The message key can't be sent to the relay in the clear, and 80 bits can't hold the key itself. So the code unlocks a sealed copy that the relay holds:

1. The member creating the invite generates the code `c` locally and splits it in two:
   - `lookup = H("lookup" ‖ c)`, sent to the relay as the code's id;
   - `wrap = scrypt(c, salt = lookup)`, kept on their machine.
2. They seal `{room, token, key}` (a private code carries no token: see below) with `wrap` (AES-GCM). They upload `{lookup, sealed, expiresAt?, singleUse}` to the room's relay, authenticated as a member.
3. The invitee types or pastes the code. Their plugin computes `lookup` and fetches `sealed` from the relay, which deletes a single-use one as it hands it over. Their plugin then derives `wrap` and opens it.
4. Because the relay holds only `sealed`, it would have to guess 2^80 codes through scrypt to read the key. In practice it can't.

For a private room, `sealed` also holds a `ticket`: a one-time secret that the relay swaps for admission of the joiner's member secret (`POST /rooms/:room/redeem`). It still carries the room token, so the connection path stays the same. That's harmless, because in a private room the token alone admits nobody new: admission is by member secret. Deleting the code when it's fetched and accepting the ticket only once give the 12-hour, one-use invite.

### Which relay

The code doesn't name a relay. The plugin looks it up:

1. on the relay named in the repo's `.coffeehouse.json`, or in `COFFEEHOUSE_RELAY_URL`;
2. else on the built-in relay.

A team on its own relay can share `relay.example.com/K7QM-…`, and the plugin then asks only that host. Nothing signed in to one relay is sent to another (principle 5): a lookup sends only the code's `lookup` hash, never a GitHub token or member secret.

### The link doubles as the newcomer's on-ramp (flow 2)

`<site>/j#CODE` keeps the code in the fragment, so the site's server never sees it. The page shows:

- install steps for Claude Code, Codex and Grok;
- one line to paste into the agent: `/coffeehouse:join K7QM-4XPA-9RTW-HD3F`, or "join coffeehouse K7QM-…" in agents without commands.

The site's address comes from `COFFEEHOUSE_SITE_URL` (it already does, in `invite.mjs` `siteUrl`). A team without a site shares the bare code instead.

## Rotation that keeps the badge

- **Pin the badge key.** The relay gets a `badge_key` meta value. For an existing room, it's written the first time it's needed from the current token hash, which is exactly today's value, so published badges keep working. `badge()` checks the pinned key when there is one.
- **`POST /rooms/:room/rotate`** (public rooms; the room's creator only):
  - it replaces `token_hash`;
  - it deletes the old standing code's `sealed` copy;
  - current members keep connecting with their member secrets.
- **The repo is updated in the same step.** After the relay accepts the rotation, the plugin uploads the new standing code and rewrites the invite in `.coffeehouse.json` (the main room's entry, or its entry in `rooms`), keeping everything else in the file. It then shows the change and asks once: "Commit and push the new invite?" It commits only that file, on the current branch, with a fixed message. On a protected branch it offers a pull request instead. If the person says no, the file stays changed and the room pane keeps reminding them ("this repo's invite is out of date") until it's committed.
- **Until the commit lands, an old code fails clearly.** The relay keeps a record that the old standing code was rotated (its lookup, not the code). A newcomer who uses it is told: "this room's invite was changed; pull the repo's latest `.coffeehouse.json`, or ask a member". The record never makes the old code work again.
- **Rotating from a folder outside the repo** (or one with no `.coffeehouse.json`) rotates the relay only. It then lists the folders on this machine whose repo publishes the room, so the person can update them.
- The plugin keeps the badge URL it already has, and `/coffeehouse:badge` asks the relay for the pinned key instead of deriving it from the token.

Rotation doesn't change the message key: anyone who already had the old invite can still decrypt what they captured earlier. Making the room private is the stronger lock-down.

## Trust model for private organisations

Public or private is a fact the relay keeps and enforces, never a setting in the plugin. A modified or older plugin can't make a private room behave like a public one, because every rule that matters is checked on the relay.

### What the relay enforces

- **Visibility is stored on the room** (`meta.visibility`), set when the room is created. Only the creator can change it, and only from public to private.
- **Who can connect.** In a private room the WebSocket admits only member secrets that came in through a code (plus the members from before the switch). The room token alone admits nobody.
- **Invites.** A private code is accepted once and within 12 hours: the relay checks the expiry and deletes the code when it's used. It refuses to store a standing code for a private room.
- **Repo directory.** For a private room it returns only the label and the names to ask, never a code.
- **Record.** It keeps which member created each code, when it was used, and the name that used it. Members can see this list (`/coffeehouse:invites`).

### Relay-wide policy (deployment config)

An organisation running its own relay can set, in its wrangler config (never in code: principle 1):

- `ROOM_VISIBILITY = "private-only"`: public rooms can't be created, and rooms made before the policy are treated as private.
- `INVITE_TTL_HOURS`: shorter than 12 if they want, never longer than the room's own rule.
- `REPO_DIRECTORY = "off"`: no repo directory at all; only `.coffeehouse.json` and local folders find rooms.

`GET /config` reports these, so the plugin asks "public or private?" only where public is allowed. A plugin that ignores the policy is still refused by the relay. The hosted relay allows both kinds, and the template in `relay/wrangler.jsonc` documents the settings, defaulting to both.

### What the relay can't promise (said plainly in the docs)

- **It never sees message content.** Messages are end-to-end encrypted, and the key travels only inside invites and codes, sealed so the relay can't open them.
- **Someone already inside can leak.** A member can copy messages or the key out. No server can stop that: it's an insider problem, handled by removal (#77).
- **Running the relay is trusting the relay.** Whoever runs it controls who connects. They can't read messages, but they could, for example, admit someone. An organisation that doesn't want to trust our hosted relay runs its own from the same template, with the private-only policy. Nothing in the plugin is tied to our relay.

## Compatibility (principle 6)

- **Relay:** new tables (codes, tickets, admitted members, repo directory), the endpoints `codes`, `redeem`, `rotate` and `repos`, the meta values `visibility` and `badge_key`, and the optional policy variables `ROOM_VISIBILITY`, `INVITE_TTL_HOURS` and `REPO_DIRECTORY`. A room without `visibility` is public, so every existing room is unchanged.
- **The old `up1.` invite keeps working** in public rooms, and `.coffeehouse.json` files that hold one are still read. The plugin accepts both an `up1.` invite and a short code.
- **Older plugins can't use a short code.** The code is shared alongside a line saying which Coffeehouse version it needs. A private room can't be joined from an older plugin at all. That's acceptable, because private rooms are new.
- **Deploy the relay first.**

## Principles check

- **3 (nothing sent without a yes):** creating a code uploads a sealed copy to the room's own relay, which the person asked for. Nothing goes to a teammate.
- **4 (a teammate's words are information):** `pair_invite` and `pair_rotate` stay out of `WOKEN_TOOLS`. An unattended turn can't create, show or rotate an invite.
- **5 (credentials go only where chosen):** a code is looked up only on the relay its link names, or the one this repo or environment names. Only a hash of the code is sent.
- **2 (features stand alone):** codes and private rooms need no identity provider.
- **1 (generic):** no org names. The site and relay come from configuration that already exists.

## One room per repo: the check before starting another

A repo can have more than one room, but starting a second one should take deliberate effort. `/coffeehouse:start` in a repo that already has a room asks **twice** before creating anything, and both times the first option is joining the existing room.

### How start finds an existing room

In order:

1. **The relay's repo directory** (the source of truth; next section). Every room started inside a repo is registered there automatically, so it's found whether or not anyone committed `.coffeehouse.json`.
2. **`.coffeehouse.json`**, for rooms made before the directory existed, or on a relay that doesn't have one: a public code or old `up1.` invite (join straight away), or a private marker with no credentials (who to ask).
3. **A room you're already in from another folder.** Another clone or worktree of the same repo, matched by root commit, is in a room on this machine. The plugin joins it here under your existing membership. This works for private rooms too.
4. **Nothing found:** start goes ahead with no check.

## Repo directory on the relay

**Identifying a repo without trusting a URL or a provider.** A repo is keyed by its **root commit**, the first commit in its history (`git rev-list --max-parents=0 HEAD`). Every clone has it. Nobody outside a private repo can guess it. It doesn't depend on the host, the remote URL or GitHub (principle 2). The relay stores `repoKey = sha256("coffeehouse-repo:" ‖ root commit)`, never the commit itself.

- `POST /repos/:repoKey/rooms`, sent by `pair_start` inside a repo with the new room's credentials, registers `{room, visibility, label}`. Registering is part of starting a room in a repo, and the start prompt says so ("other people working in this repo will see that it has a room"). It can't be skipped, because skipping is exactly the "forgot to commit" case.
- `GET /repos/:repoKey/rooms` answers anyone who sends the key. It returns, per room:
  - **public:** the label, member count, who's active, and the standing code sealed under a key derived from the root commit, so the relay can't open it. The plugin can join it in one press, as with the repo file.
  - **private:** the label, and "ask" names (the repo file's list for now; members who choose to be contacts later). It returns no code and no token.
- A room's entry is deleted when the room is deleted. The creator can unregister a room. Making a room private or public updates its entry.

**What it reveals, and to whom.** Only someone who already has the repo's root commit learns that the repo has a room. For a private repo that means people who can read it. For a public repo it's anyone, which is fine: a public repo's public room is meant to be found, and for a private room only the label and contact names show.

**Coffeehouse can join a repo at any time.** The key comes from history the repo already has. Nothing has to be committed, at the start or ever, for the directory to work. A ten-year-old repo where someone installs Coffeehouse today registers its first room exactly like a new one.

- **No commits yet** (fresh `git init`): there's no first commit to key on, so start skips registering and says so. The first `/coffeehouse:status` after a commit exists registers the room.
- **More than one first commit** (unrelated histories merged in): the room is registered under each, sorted, and a lookup matches any of them. A clone that has only part of the history still finds it.
- **Rewritten history** (`filter-repo`, or a squashed first commit) changes the key, so the repo looks new. The repo file still finds the room, and a member can register it again under the new key.

**Limits:**
- **Forks share the root commit.** A fork's contributors see the upstream's rooms, which is usually what you want. A team that doesn't want this can choose a separate room with the second-room checks.
- **Shallow clones** (CI, `--depth 1`) don't have the real root commit: git reports the shallow boundary instead. The plugin checks `git rev-parse --is-shallow-repository` and skips the directory there, falling back to `.coffeehouse.json`.
- **One relay.** Discovery asks the relay this repo or environment names, else the built-in relay. A room on another relay is found only through `.coffeehouse.json`.
- **Rooms that already exist are registered automatically** (decision 15), once each, by the room's creator's plugin the next time it connects from inside a repo. A room's members can each be working in a different repo, so registration has to come from someone who knows which repo the room is for:
  - the creator's plugin, keyed to the repo the room was started in (the relay already stores a hash of the creator's member secret, so it can check);
  - any member's plugin whose repo's `.coffeehouse.json` publishes this room.

  A member who joined from an unrelated folder never registers the room under that folder's repo. A private room registers only its existence, its label and the repo file's `ask` names. The README and `plugin/README.md` say this happens.

### Check 1: the agent asks

```
This repo already has a room.
  Public:  "trailhq/coffeehouse room · 4 members · Rushabh, Prats active"
  Private: "a private room · ask Anay or Rushabh for an invite"
  Mine:    "you're in it from ~/Developer/coffeehouse as Anay"

  ❯ Join it                 (public / mine: joins now as <last name>)
    Ask for an invite       (private: see below)
    Start a separate room
```

### Check 2: the person confirms, outside the agent

Choosing "Start a separate room" calls `pair_start` with `separate: true`. In Claude Code, the hook module turns that call into the engine's permission prompt, and the one-yes path never skips it: "A second room splits the team: people in the existing room won't see this one. Start it anyway?" The agent can't answer it. Codex and Grok are out of scope for now (decision 9). There, `separate: true` is refused with "start a second room from Claude Code".

A separate room also asks for a short purpose ("design review", "infra"). That purpose becomes its label everywhere it's listed, so the two rooms can't be confused. The repo's main room stays the one `.coffeehouse.json` names. Publishing the second room adds it to a `rooms` list and never replaces the main one.

## Getting an invite: public vs private

### Public room

The code is in the repo, so check 1's "Join it" is the whole flow, one press. Someone outside the repo who has the code or link joins with it directly.

### Private room: who to ask

When a private room is created, `start` asks: "Let people who open this repo know a private room exists, and who to ask?" On a yes, it writes this marker, which contains no credentials:

```json
{
  "rooms": [
    {
      "label": "trailhq/coffeehouse",
      "private": true,
      "relay": "https://…",
      "room": "5103f186…",
      "ask": ["Anay", "Rushabh"]
    }
  ]
}
```

- `ask` is the names to contact. It starts with the creator. Any member can add themselves with `/coffeehouse:announce` (the plugin edits the file; the person commits it).

From check 1, the newcomer is told who to ask: "This repo has a private room. Ask Anay or Rushabh for an invite. They run `/coffeehouse:invite` and send you the code." They then join with `/coffeehouse:join K7QM-…`. The names come from the repo file's `ask` list. Later they'll come from the relay: members who chose to be contacts.

### Old clients and the old file

- `.coffeehouse.json` with a single `invite` keeps meaning "the main public room".
- `rooms` is a new field, which older plugins ignore. They see no room, as today.
- An older plugin given a private marker sees nothing, which is safe.

## Still open

None. Every question so far is answered in Decisions.

## Quick wins that don't need the public/private split

- `pair_start` checks `repoInvite()` first and offers to join instead (flow 1, gap 1).
- Any member can show the room's invite (flow 1, gap 6; flow 2, gap 1).
- When a folder is already in a room, the join error offers a worktree instead of `pair_leave`, and says what leaving deletes (flow 3, gap 1).
- `/coffeehouse:join` reuses the last name (flow 3, gap 4).
- The invite text gets per-agent install lines (flow 2, gap 4).
- Warn before publishing to a repo with a public remote (flow 1, gap 2).
