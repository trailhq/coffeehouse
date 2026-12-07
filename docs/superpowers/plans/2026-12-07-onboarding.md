# Onboarding Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One PR that delivers the onboarding spec: short invite codes any member can create; public and private rooms enforced by the relay, with one-time 12-hour private invites; a relay directory keyed by the repo's first commit that finds a repo's existing room, plus two checks before a second room; and creator-only rotation that keeps the README badge and updates the repo's invite.

**Architecture:** A member's plugin creates a 16-character code and seals the room's credentials under a key derived from it with scrypt. It uploads only `{lookup, sealed}` to a new `Directory` Durable Object on the room's relay. The Room DO gains `visibility`, an `admitted` list (private rooms), `tickets` (private invites), a `codes` list, former token hashes (rotation) and a pinned badge key. The same `Directory` class, under `repo:<repoKey>` names, maps a repo's first commit to its rooms. In Claude Code, the plugin's hook module forces a permission prompt before a second room in a repo.

**Tech Stack:** Cloudflare Workers + Durable Objects (SQLite) for the relay. Node 18+ ESM, `node:crypto` (scrypt, webcrypto AES-GCM) and the MCP SDK for the plugin server. Claude Code hook module (TypeScript) for the prompt. Tests use `node --test` and `claude plugin test`.

**Spec:** `docs/superpowers/specs/2026-12-07-onboarding-audit.md`

**Shipping:** one PR from branch `csc-1`. The relay is deployed to staging first and the e2e is run there (AGENTS.md). Every relay change is additive: rooms without `visibility` are public and behave exactly as today.

## Global Constraints

- Code format: 16 characters of Crockford base32 (`0123456789ABCDEFGHJKMNPQRSTVWXYZ`), shown as `XXXX-XXXX-XXXX-XXXX`. Input ignores case, spaces and dashes, maps `I`/`L` to `1` and `O` to `0`, and rejects `U`.
- `lookup = base64url(sha256("coffeehouse-code-lookup:" + canonical16))`, 43 characters.
- Wrap key `= scrypt(canonical16, salt = lookup, keylen 32, N = 2^15, r = 8, p = 1, maxmem = 64 MiB)`. Seal with the existing AES-GCM `encrypt(key, payload, "coffeehouse-code")` from `crypto.mjs`.
- The sealed payload is `{ u, r, t, k }`, the same fields as `up1.`. A code is looked up only on one relay: the one the input names (`host/CODE`), else `newRoomRelay()` (env, then repo file, then built-in). If the opened `u` is not the same relay as the one asked (`sameRelay`), the join is refused (principle 5).
- Public rooms keep every standing code until rotation (Task 10), up to 100 per room. Past that, the relay refuses new ones with `409 "this room has 100 invite codes; rotate it to start over"`.
- `pair_invite` is never added to `WOKEN_TOOLS` (principle 4).
- `.coffeehouse.json` keeps the `up1.` invite for public rooms. Older plugins read that file, and the file doesn't need to be short.
- Protocol changes are additive. An older relay answers `404` to `/codes`, so the plugin falls back to showing the `up1.` invite with "this relay doesn't support short codes yet".
- Invite text names the version needed to use a code: "needs Coffeehouse 0.1.48 or later".
- Private invites: one use, expiry `min(12, INVITE_TTL_HOURS)` hours, checked by the relay. A private code's sealed copy is `{ u, r, t, k, ticket }`. The room token alone admits nobody new in a private room: admission is by member secret. Carrying the token keeps the connection path unchanged, and is harmless because the token is no longer the gate.
- Visibility moves only from public to private, by the creator (`meta.creator_hash` equals the connection's member-secret hash). There is no private-to-public move.
- `repoKey = base64url(sha256("coffeehouse-repo:" + rootCommit))`. A repo with several root commits uses every key. A shallow clone or a repo with no commits has no key.
- A public room's directory entry seals `{ u, r, t, k }` under `scrypt(rootCommit, salt = repoKey, …same parameters as codes)`.
- Relay policy vars, all optional, and present in `relay/wrangler.jsonc` only as comments:
  - `ROOM_VISIBILITY`: `"private-only"` or unset;
  - `INVITE_TTL_HOURS`: an integer from 1 to 12;
  - `REPO_DIRECTORY`: `"off"` or unset.
- Second-room checks are Claude Code only. `pair_start` with `separate: true` from any other client fails with "start a second room from Claude Code".
- Rotation is creator-only and public-only.
- No org-specific values in code. Both `relay/wrangler.jsonc` and `relay/wrangler.trailhq.jsonc` get the `Directory` binding and migration `v2`, kept in step (`test/config.test.js`).

## Review Focus

1. A code typed in lower case, with spaces, without dashes, or with `O`/`I`/`L` instead of `0`/`1` should join (Task 2 test `normalizes sloppy input`).
2. A sealed copy, a private code or a directory entry that names a different relay from the one asked must be refused, not followed (Task 4 test `refuses a code whose room is on another relay`; Task 9 test `ignores a directory entry for another relay`).
3. A private code used a second time, or after its expiry, gives a clear sentence and admits nobody (Task 5 tests `a ticket works once` and `an expired ticket is refused`).
4. A member who was in a room before it went private, or before a rotation, keeps connecting with their saved token and secret (Task 5 test `making a room private admits its current members`; Task 10 test `members connect with the old token after rotation`).
5. A member who joined from an unrelated repo must not register the room under that repo (Task 8 test `a non-creator without the repo file doesn't register`).

---

### Task 1: Relay: store and serve sealed codes

**Files:**
- Create: `relay/src/directory.js`: the `Directory` Durable Object, plus `validateLookup` and `validateSealed`
- Modify: `relay/src/index.js`: routes `POST /rooms/:room/codes` and `GET /codes/:lookup`; `Room.addCode`; the header comment's route list
- Modify: `relay/wrangler.jsonc`, `relay/wrangler.trailhq.jsonc`: binding `{ "name": "DIRECTORY", "class_name": "Directory" }`, migration `{ "tag": "v2", "new_sqlite_classes": ["Directory"] }`
- Test: `relay/test/directory.test.js` (new, using the `node:sqlite` stand-in pattern from `relay/test/room.test.js`), `relay/test/config.test.js`

**Interfaces:**
- Produces, over HTTP:
  - `POST /rooms/:room/codes` with body `{ token, member, lookup, sealed }` → `200 { ok: true }`. Errors:
    - `403 "wrong room token"`;
    - `403 "not a member of this room"` (no `members` row with `secret_hash = sha256(member)`);
    - `400` for a bad lookup or sealed copy;
    - `409` at 100 codes.
  - `GET /codes/:lookup` → `200 { sealed }` or `404 "no such code"`. It is rate-limited through `LIMIT_CONNECTS` and `clientKey`.
- Produces in code:
  - `validateLookup(s: string): string`, which throws `ProtocolError` unless the value is 43 base64url characters;
  - `validateSealed(s: string): string`, which throws unless the value is base64url of 16 to 2048 characters;
  - `Directory#put({ lookup, room, sealed }): Promise<void>`;
  - `Directory#get(): Promise<{ sealed } | null>`;
  - `Directory#drop(): Promise<void>`, used in Task 10.
- The Room DO records its codes in a new table `codes (lookup TEXT PRIMARY KEY, created_at INTEGER NOT NULL)`, used to count them now and to drop them in Task 10. Bump the schema version comment to the next number.

- [ ] **Step 1: Write the failing tests** in `relay/test/directory.test.js`:
  - `stores and serves a sealed code`: put, then get, returns `{ sealed }`.
  - `an unknown code is null`.
  - `a room keeps every standing code`: two `addCode` calls with different lookups, both served.
  - `refuses a non-member`: an `addCode` whose member hash isn't in `members` gives 403 `"not a member of this room"`.
  - `refuses the 101st code` with 409.
  - `validateLookup rejects 42 characters and "/"`; `validateSealed rejects 2049 characters`.
  - In `config.test.js`: both wrangler files declare `DIRECTORY` and migration `v2`.
- [ ] **Step 2: Run** `cd relay && npm test`. Expected: the new tests FAIL (module not found).
- [ ] **Step 3: Implement** `relay/src/directory.js`, the two routes and `Room.addCode(request)`. The Worker validates `:room` and `lookup` before reaching any DO. `Room.addCode` checks the token and membership, counts the rows in `codes`, inserts, then calls `env.DIRECTORY.getByName(lookup).put(...)`. Also update both wrangler files.
- [ ] **Step 4: Run** `cd relay && npm test`. Expected: all PASS.
- [ ] **Step 5: Commit** with the message "Relay keeps sealed invite codes, so an invite can be 16 characters instead of 242".

### Task 2: Plugin: make, read, seal and open codes

**Files:**
- Create: `plugin/server/src/codes.mjs`
- Test: `plugin/server/test/codes.test.mjs`

**Interfaces:**
- Produces:
  - `newCode(): string`: formatted `XXXX-XXXX-XXXX-XXXX`, from 10 random bytes.
  - `parseCode(text: string): { code: string, relayUrl: string | null } | null`. It finds one code in the text (bare, `host/CODE`, `https://host/CODE`, or `…#CODE`). `code` is the formatted canonical form. `relayUrl` is `https://host` when a host is given, else `null`. A host given without a scheme gets `https://` added. It returns `null` when the text holds no well-formed code.
  - `codeLookup(code: string): string` (43 characters).
  - `sealInvite(code: string, invite: { relayUrl, room, token, key }): Promise<string>`.
  - `openInvite(code: string, sealed: string): Promise<{ relayUrl, room, token, key }>`, which throws `"this code doesn't open the invite"` on a wrong code or damage.

- [ ] **Step 1: Write the failing tests:**
  - `newCode is 16 alphabet characters in four groups`: matches `/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){3}$/`.
  - `normalizes sloppy input`: `parseCode(" k7qm 4xpa-9rtw hd3f ")` and `parseCode("K7QM4XPA9RTWHD3F")` both give `{ code: "K7QM-4XPA-9RTW-HD3F", relayUrl: null }`. `parseCode("OIL0-4XPA-9RTW-HD3F")` gives `code: "0110-4XPA-9RTW-HD3F"` (with `O→0`, `I→1`, `L→1`). Text containing `U` gives `null`.
  - `parses host and link forms`: `"relay.example.com/K7QM-4XPA-9RTW-HD3F"` gives `relayUrl: "https://relay.example.com"`. `"https://coffeehouse.trailhq.com/j#K7QM-4XPA-9RTW-HD3F"` gives `relayUrl: null`, because a site link names no relay.
  - `lookup is stable and differs per code`.
  - `seal then open round-trips`, and `opening with another code throws "this code doesn't open the invite"`.
  - `up1 invites are not codes`: `parseCode("up1.abc")` gives `null`.
- [ ] **Step 2: Run** `cd plugin/server && node --test test/codes.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** `codes.mjs` with the constants in Global Constraints. Use `crypto.scrypt` (promisified) for the wrap key, then `encrypt` and `decrypt` from `crypto.mjs` with context `"coffeehouse-code"`.
- [ ] **Step 4: Run** the test. Expected: PASS.
- [ ] **Step 5: Commit** with the message "Plugin can make and open short invite codes; the relay only ever sees a hash of the code".

### Task 3: `pair_invite`, and `pair_start` gives a code

**Files:**
- Modify: `plugin/server/src/relay-client.mjs`: `uploadCode`, `fetchCode`
- Modify: `plugin/server/src/server.mjs`: new tool `pair_invite`; `pair_start` creates a code; shared helper `standingCode()`
- Modify: `plugin/server/src/agent.mjs`: `inviteText(invite, { repository, code })`
- Create: `plugin/skills/invite/SKILL.md`
- Modify: `plugin/skills/start/SKILL.md`
- Test: `plugin/server/test/core.test.mjs` (inviteText), `plugin/server/test/wake.test.mjs` (`pair_invite` is not a woken tool), `plugin/tests` via `claude plugin test` (the skill is listed)

**Interfaces:**
- Consumes: `newCode`, `codeLookup`, `sealInvite` (Task 2); `POST /rooms/:room/codes` (Task 1).
- Produces:
  - `uploadCode(room: { relayUrl, room, token, member }, { lookup, sealed }): Promise<"ok" | "unsupported">`. It returns `"unsupported"` on a 404, and throws with the relay's text on other errors.
  - `fetchCode(relayUrl: string, lookup: string): Promise<string | null>`, giving the sealed copy, or `null` on a 404 "no such code". It throws `Error("couldn't reach <relay>")` when the relay can't be reached.
  - `room.json` gains `code: string`: this member's standing code, reused by later `pair_invite` calls.
  - `inviteText(invite, { repository, code })`: when `code` is given, the text's step 2 is `In Claude Code: /coffeehouse:join K7QM-… (needs Coffeehouse 0.1.48 or later)`, and the `up1.` string is left out. Without `code` the text is unchanged.
- The `pair_invite` tool: no inputs. Description: "Show an invite code for this project's coffeehouse, for the user to send a teammate by direct message. Use only when the user asks to invite someone." Not in a room: `"Not in a room. ${START_OR_JOIN}"`. Otherwise `standingCode()`: reuse `room.code`, or create, seal, upload and save one. On `"unsupported"`, show the `up1.` invite with "this relay doesn't support short codes yet".

- [ ] **Step 1: Write the failing tests:**
  - core: `inviteText with a code shows the code and no up1`.
  - wake: `pair_invite is refused in a woken turn`, asserting `WOKEN_TOOLS.test("mcp__coffeehouse__pair_invite") === false`.
  - e2e additions go in Task 5.
- [ ] **Step 2: Run** `cd plugin/server && npm test`. Expected: the new core test FAILS.
- [ ] **Step 3: Implement** `uploadCode`/`fetchCode` (through `relayFetch`), `standingCode()`, `pair_invite`, `pair_start` (after `connect(room)`, call `standingCode()` and pass `code` to `inviteText`), and the invite skill. The skill shows the result exactly, in a code block, and reminds the user to send it by direct message only. Update the start skill to say the invite is a short code.
- [ ] **Step 4: Run** `cd plugin/server && npm test`, then `cd plugin && claude plugin test`. Expected: PASS.
- [ ] **Step 5: Commit** with the message "Any member can show a short invite code with /coffeehouse:invite, and start gives one too".

### Task 4: `pair_join` accepts a code

**Files:**
- Modify: `plugin/server/src/server.mjs`: `pair_join`'s `invite` takes an `up1.` invite or a code; new helper `resolveInvite(text)`
- Modify: `plugin/skills/join/SKILL.md`: "the invite is a code like `K7QM-4XPA-9RTW-HD3F`, or older text starting with `up1.`"
- Modify: `plugin/hooks/check-inbox.mjs` only if it parses invites (it reads `repoInvite`, which stays `up1.`; no change expected)
- Test: `plugin/server/test/codes.test.mjs` (resolution against a stub `fetchCode`)

**Interfaces:**
- Consumes: `parseCode`, `codeLookup`, `openInvite` (Task 2); `fetchCode` (Task 3); `newRoomRelay`, `sameRelay`.
- Produces: `resolveInvite(text, { fetchCode, defaultRelay }): Promise<{ relayUrl, room, token, key }>`, exported from `codes.mjs` so it's testable without the server. Text starting with `up1.` goes through `decodeInvite`. Otherwise:
  1. `parseCode`;
  2. pick the relay: the parsed `relayUrl` or `defaultRelay`;
  3. `fetchCode`, then `openInvite`;
  4. require `sameRelay(opened.relayUrl, relay)`.

  Error texts:
  - no code: `"that isn't an invite: paste the code (like K7QM-4XPA-9RTW-HD3F) or the up1. text"`;
  - not found: `"no invite with that code on <relay>: check it, or ask for a new one"`;
  - other relay: `"that code's room is on another relay, so it wasn't used"`;
  - unreachable: `"couldn't reach <relay> to look up the code"`.

- [ ] **Step 1: Write the failing tests:**
  - `resolves a code on the default relay`.
  - `uses the relay the code names`: the stub is called with `"https://relay.example.com"`.
  - `refuses a code whose room is on another relay`.
  - `unknown code`, `relay unreachable` and `up1 still works`, each asserting the exact text above.
- [ ] **Step 2: Run** `cd plugin/server && node --test test/codes.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** `resolveInvite`. In `pair_join`, replace `decodeInvite(invite)` with `await resolveInvite(invite, { fetchCode, defaultRelay: newRoomRelay({ projectDir: store.projectDir, builtIn: BUILT_IN_RELAY }).url })`. The input's `describe` becomes "The invite code (like K7QM-4XPA-9RTW-HD3F) or older up1. text".
- [ ] **Step 4: Run** `cd plugin/server && npm test`. Expected: PASS.
- [ ] **Step 5: Commit** with the message "Join with a short code; the code is looked up only on the relay it names, or this repo's"

### Task 5: Relay: private rooms, tickets and policy

**Files:**
- Create: `relay/src/rooms-policy.js`, holding `policyOf(env)` and `effectiveVisibility(stored, policy)`
- Modify: `relay/src/index.js`:
  - `POST /rooms` takes `visibility`;
  - new route `POST /rooms/:room/redeem`;
  - the connection check admits private rooms by `admitted`;
  - `addCode` takes private codes;
  - new frames `make_private` and `invites`;
  - a `room` frame sent on connect;
  - `GET /config` adds `rooms`.
- Modify: `relay/src/directory.js`: `put` takes `singleUse` and `expiresAt`. `get` deletes a single-use code as it serves it, and treats an expired one as unknown.
- Modify: `relay/src/protocol.js`: parse `{ type: "make_private" }` and `{ type: "invites" }`; document the `room` and `invites` server frames
- Modify: both wrangler files: commented policy vars in `wrangler.jsonc` only
- Test: `relay/test/private.test.js` (new, same stand-in), `relay/test/protocol.test.js`, `relay/test/config.test.js`

**Interfaces:**
- Produces, over HTTP:
  - `POST /rooms` takes the body `{ creator?, visibility?: "public" | "private" }`. Under `ROOM_VISIBILITY = "private-only"`, `"public"` is refused with `400 "this relay allows private rooms only"`.
  - `POST /rooms/:room/codes` takes the body `{ token, member, lookup, sealed, ticketHash? }`. In a private room `ticketHash` is required, the code is single-use and expires at `now + ttl`, and the Room stores `tickets (hash TEXT PRIMARY KEY, created_by TEXT, expires_at INTEGER, redeemed_by TEXT, redeemed_name TEXT, redeemed_at INTEGER)`. Without `ticketHash` a private room answers `400 "a private room's invites are one-time; update Coffeehouse"`.
  - `POST /rooms/:room/redeem` takes `{ ticket, member, name }` → `200 { ok: true }`, and adds `sha256(member)` to `admitted (secret_hash TEXT PRIMARY KEY, via TEXT, at INTEGER)`. Errors:
    - `410 "this invite was already used; ask for a new one"`;
    - `410 "this invite expired (they last 12 hours); ask for a new one"`, with the hours from the policy;
    - `403 "not an invite to this room"`.
  - `GET /config` adds `{ rooms: { visibilities: ["public","private"] | ["private"], inviteTtlHours: number, repoDirectory: boolean } }`.
- Produces in code:
  - `policyOf(env): { privateOnly: boolean, ttlHours: number, repoDirectory: boolean }`, where `ttlHours` defaults to 12 and is clamped to 1 to 12;
  - `effectiveVisibility(stored: string | undefined, policy): "public" | "private"`.
- WebSocket:
  - **Connecting to a private room:** a member secret not in `admitted` gets `403 "this is a private room: join with an invite code"`, before any name check.
  - **Frames from the client:**
    - `{ type: "make_private" }`, creator only, else `error "only the room's creator can make it private"`. It sets `visibility`, copies every `members.secret_hash` into `admitted` (via `"before private"`), and drops the room's standing codes (`Directory#drop`).
    - `{ type: "invites" }` → `{ type: "invites", invites: [{ createdBy, expiresAt, usedBy, usedAt }] }`, using names, never hashes.
  - **Frame from the server, sent on connect and after any change:** `{ type: "room", visibility, creator: boolean, badgeKey }`. Older clients ignore it.

- [ ] **Step 1: Write the failing tests:**
  - `a private room refuses a member secret it hasn't admitted`.
  - `a ticket works once`: a second redeem gives 410 "already used".
  - `an expired ticket is refused`: the clock moves past 12 hours.
  - `making a room private admits its current members`.
  - `only the creator can make a room private`.
  - `a private room refuses a standing code`.
  - `a single-use code is gone after one get`.
  - `private-only policy refuses a public room and treats an unmarked room as private`.
  - `config reports the policy`.
  - `INVITE_TTL_HOURS 30 is clamped to 12`.
- [ ] **Step 2: Run** `cd relay && npm test`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.** Store visibility as `meta.visibility`, and read it through `effectiveVisibility`. Hash the ticket with the existing `sha256`. Redeem records `redeemed_name` from the body after `validateName`.
- [ ] **Step 4: Run** `cd relay && npm test`. Expected: PASS.
- [ ] **Step 5: Commit** with the message "Relay enforces private rooms: one-time 12-hour invites, admission by member, creator-only switch, org policy"

### Task 6: Plugin: start asks public or private, private invites, make private

**Files:**
- Modify: `plugin/server/src/relay-client.mjs`:
  - `createRoom(relayUrl, creator, visibility)`;
  - new `redeemTicket`;
  - `RelayConnection` handles the `room` and `invites` frames and sends `make_private`/`invites`.
- Modify: `plugin/server/src/server.mjs`:
  - `pair_start` takes a required `visibility`;
  - `pair_invite` makes a fresh one-time code in a private room;
  - `pair_join` redeems a ticket before connecting;
  - new tools `pair_make_private` and `pair_invites`.
- Modify: `plugin/server/src/store.mjs`: `state()` keeps `visibility`, `creator` and `badgeKey` from the `room` frame
- Modify: `plugin/server/src/rooms.mjs`: `publishRoom` refuses a private room with "a private room can't be published: its invites are one-time"
- Modify: `plugin/hooks/room.tsx`: the share card is hidden when `visibility === "private"`
- Create: `plugin/skills/make-private/SKILL.md`, `plugin/skills/invites/SKILL.md`
- Modify: `plugin/skills/start/SKILL.md`. It always asks, with no default: "Public: one invite that keeps working and can go in the repo. Private: a new invite per person, each working once for 12 hours." It offers only "private" when the relay's config says private-only.
- Test: `plugin/server/test/codes.test.mjs`, `plugin/server/test/core.test.mjs`, `plugin/tests/room.test.tsx`

**Interfaces:**
- Consumes: `POST /rooms` with `visibility`, `/redeem`, the frames from Task 5; `sealInvite`/`openInvite` (Task 2); `resolveInvite` (Task 4).
- Produces:
  - `redeemTicket(invite: { relayUrl, room }, { ticket, member, name }): Promise<void>`, which throws with the relay's 410/403 text;
  - `sealInvite` accepts an optional `ticket` field, and `openInvite` returns it;
  - `resolveInvite` returns `ticket` when present.
- `pair_start` input: `visibility: z.enum(["public","private"])`, required, described as "Ask the user every time; never choose for them". In a private room it saves `room.json.creator = true` and no standing code.
- `pair_invite` in a private room:
  1. makes a new code and a 32-byte `ticket`;
  2. uploads with `ticketHash = sha256(ticket)`;
  3. never saves the code;
  4. returns the text with "works once, for 12 hours".
- `pair_join` with a `ticket`: calls `redeemTicket` with the chosen name before `connect`. On 410/403 it fails with the relay's text and saves no room.
- `pair_make_private`: no inputs; creator only (the `room` frame's `creator`). The skill asks for a yes first, saying "Everyone in the room stays in. From now on each invite works once, for 12 hours. This can't be undone."
- `pair_invites`: lists `{ createdBy, expiresAt, usedBy, usedAt }`.
- None of the new tools are in `WOKEN_TOOLS`.

- [ ] **Step 1: Write the failing tests:**
  - codes: `a sealed private invite carries its ticket`.
  - core: `publishRoom refuses a private room`.
  - room.test: `no share card in a private room`.
  - e2e additions go in Task 12.
- [ ] **Step 2: Run** `cd plugin/server && npm test` and `cd plugin && claude plugin test`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement** as specified.
- [ ] **Step 4: Run** both again. Expected: PASS.
- [ ] **Step 5: Commit** with the message "Start asks public or private every time; private invites are one-time; the creator can make a room private"

### Task 7: Relay: repo directory

**Files:**
- Modify: `relay/src/directory.js`: under a `repo:<repoKey>` name the DO keeps `rooms (relay_room TEXT PRIMARY KEY, visibility TEXT, label TEXT, sealed TEXT, ask TEXT, at INTEGER)`
- Modify: `relay/src/index.js`:
  - routes `POST /repos/:repoKey/rooms`, `DELETE /repos/:repoKey/rooms/:room` and `GET /repos/:repoKey/rooms`;
  - the Room keeps `repos (repo_key TEXT PRIMARY KEY)`, so `make_private` and rotation can update or clear its entries.
- Test: `relay/test/directory.test.js`

**Interfaces:**
- `POST /repos/:repoKey/rooms` takes `{ room, token, member, label, sealed?, ask? }`. It requires a member of `room` (as in `addCode`).
  - `sealed` is accepted only for a public room, and must be absent for a private one.
  - `label` is 1 to 60 characters.
  - `ask` is up to 10 names, each passing `validateName`.
  - Returns `200 { ok: true }`.
- `DELETE /repos/:repoKey/rooms/:room` takes the body `{ token, member }`. It is creator only.
- `GET /repos/:repoKey/rooms` returns `200 { rooms: [{ room, visibility, label, ask, sealed? }] }`, newest first. It is rate-limited through `LIMIT_CONNECTS`. Under `REPO_DIRECTORY = "off"`, every `/repos` route answers `404 "this relay has no repo directory"`.
- `make_private` (Task 5) now also rewrites the room's directory entries to `visibility: "private"` and drops their `sealed`.
- Produces in code: `validateRepoKey(s): string`, 43 base64url characters.

- [ ] **Step 1: Write the failing tests:**
  - `registers and lists a repo's rooms`.
  - `a private entry never carries a sealed invite`.
  - `a non-member can't register`.
  - `only the creator can unregister`.
  - `making a room private updates its entry`.
  - `REPO_DIRECTORY off answers 404`.
- [ ] **Step 2: Run** `cd relay && npm test`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** with the message "Relay lists a repo's rooms by a hash of its first commit, never its URL"

### Task 8: Plugin: repo identity and automatic registration

**Files:**
- Create: `plugin/server/src/repo.mjs`
- Modify: `plugin/server/src/server.mjs`: register after `pair_start`, and once per room on connect
- Modify: `plugin/server/src/relay-client.mjs`: `registerRepoRoom`, `listRepoRooms`
- Test: `plugin/server/test/repo.test.mjs` (temporary git repos made with `git init` and commits)

**Interfaces:**
- Produces:
  - `rootCommits(dir: string): string[]`, sorted. It returns `[]` outside a repo, with no commits, or in a shallow clone (`git rev-parse --is-shallow-repository` prints `true`).
  - `repoKeyOf(commit: string): string`.
  - `sealForRepo(commit, invite): Promise<string>` and `openFromRepo(commit, sealed): Promise<invite>`, defined in `codes.mjs` next to `sealInvite` and sharing its KDF.
  - `registerRepoRoom(room, repoKey, { label, sealed?, ask? }): Promise<"ok" | "unsupported" | "off">`.
  - `listRepoRooms(relayUrl, repoKey): Promise<Array<{ room, visibility, label, ask, sealed? }> | "unsupported" | "off">`.
  - `room.json` gains `repoKeys: string[]` (where this member's folder is) and `registered: string[]` (keys already registered).
- **Who registers:** `shouldRegister({ creator, repoFilePublishesThisRoom }): boolean`, pure, in `repo.mjs`. It is true only for the creator, or for a member whose repo's `.coffeehouse.json` publishes this room. It runs after connect when `repoKeys` has a key that isn't in `registered`.
- **Label:** the repo's GitHub `owner/name` from `githubRemoteRepo`, else the repo folder's name.
- **Ask:** in a private room, the creator's name, plus the repo file's `ask` list if it has one.

- [ ] **Step 1: Write the failing tests:**
  - `rootCommits finds the first commit`.
  - `no commits gives []`.
  - `a shallow clone gives []`.
  - `merged unrelated histories give two, sorted`.
  - `repoKey is stable`.
  - `sealForRepo round-trips and fails with another commit`.
  - `shouldRegister: creator yes; member with the repo file yes; a non-creator without the repo file doesn't register`.
- [ ] **Step 2: Run** `cd plugin/server && node --test test/repo.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.** Use `execFileSync("git", [...], { cwd, timeout: 3000 })`, as `server.mjs` already does. A git failure gives `[]`.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** with the message "Rooms register under their repo's first commit on their own, so a team that never commits the repo file is still found"

### Task 9: Plugin: find a repo's room, and the two checks before a second one

**Files:**
- Modify: `plugin/server/src/repo.mjs`: `findRepoRooms`
- Modify: `plugin/server/src/server.mjs`:
  - `pair_start` checks first, and takes `separate` and `purpose`;
  - `pair_join` takes `repo_room`.
- Modify: `plugin/hooks/one-yes.ts` (or a new `plugin/hooks/second-room.ts` registered in `register.ts`): `tool.check` on `pair_start` with `separate: true` always returns `{ decision: "ask", reason }`
- Modify: `plugin/hooks/check-inbox.mjs`: `offerRepoRoom` also uses the directory's answer, cached by the server in the folder's store, so the hook needs no network
- Modify: `plugin/skills/start/SKILL.md`, `plugin/skills/join/SKILL.md`
- Test: `plugin/server/test/repo.test.mjs`, `plugin/tests/second-room.test.ts`

**Interfaces:**
- Produces: `findRepoRooms({ projectDir, home, listRepoRooms, defaultRelay }): Promise<Array<{ source: "directory" | "file" | "mine", label, visibility, ask?, joinable: boolean, members?, active? }>>`.
  - The sources are checked in the spec's order (directory, repo file, a folder on this machine in the room with the same repo key) and de-duplicated by relay plus room.
  - A directory entry whose opened invite names another relay is dropped.
  - It never returns credentials to the caller. Joining goes through `pair_join({ repo_room: <index> })`, which resolves the room again on the server.
- `pair_start`:
  - When `findRepoRooms` returns anything and `separate` isn't true, it creates nothing and returns the list. The agent shows these options: "Join it" (public, or one of mine), "Ask <names> for an invite" (private), or "Start a separate room".
  - `separate: true` needs `purpose` (1 to 40 characters), which becomes the room's label.
  - From a client that isn't Claude Code (`!FEATURES.commands`) it fails with "start a second room from Claude Code".
- The hook's prompt reason, exactly: "A second room splits the team: people in this repo's room won't see this one. Start it anyway?" It applies only when `e.agentId === undefined` (subagents get `deny`).
- `pair_join` input: `repo_room: z.number().int().min(0).optional()` instead of `invite`. Exactly one of the two must be given.

- [ ] **Step 1: Write the failing tests:**
  - `findRepoRooms prefers the directory, adds the repo file's room, and de-duplicates`.
  - `ignores a directory entry for another relay`.
  - `a private entry is not joinable and carries ask names`.
  - `mine is found by repo key from another folder`.
  - second-room: `pair_start separate:true always asks, even when the tool is allowed`; `a subagent's separate start is denied`; `pair_start without separate is untouched`.
- [ ] **Step 2: Run** `cd plugin/server && npm test` and `cd plugin && claude plugin test`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** both. Expected: PASS.
- [ ] **Step 5: Commit** with the message "Starting a room in a repo that has one offers to join it, and a second room needs two yeses"

### Task 10: Relay: rotation that keeps the badge

**Files:**
- Modify: `relay/src/index.js`:
  - frame `{ type: "rotate", tokenHash }`;
  - the `badge()` lookup;
  - the connection's token check;
  - `meta.badge_key` and the table `former_tokens (hash TEXT PRIMARY KEY, until INTEGER)`.
- Modify: `relay/src/directory.js`: `drop()` leaves a tombstone, and `get()` on a tombstone answers `410 "this room's invite was changed: pull the repo's latest .coffeehouse.json, or ask a member"`
- Modify: `relay/src/protocol.js`: parse `rotate` (tokenHash is 43 base64url characters)
- Test: `relay/test/rotate.test.js`

**Interfaces:**
- `rotate` is creator-only and public-only. Errors:
  - `error "only the room's creator can rotate its invite"`;
  - `error "a private room has no standing invite to rotate"`.
- On success:
  1. pin `badge_key = badgeKey(current token_hash)` if it isn't set yet;
  2. move the current hash into `former_tokens`;
  3. set `token_hash` to the new one;
  4. `drop()` every code in `codes`;
  5. clear `sealed` in the room's directory entries;
  6. send `{ type: "notice", text: "<name> changed this room's invite" }` and a fresh `room` frame.
- `badge()` accepts the pinned key when there is one, otherwise the derived key, exactly as today.
- **Connecting after rotation:** a connection whose token matches a former hash is admitted only if its member secret already has a `members` row. Otherwise it gets `403 "this room's invite was changed; ask a member for the new one"`.

- [ ] **Step 1: Write the failing tests:**
  - `the badge keeps its key after rotation`.
  - `members connect with the old token after rotation`.
  - `a newcomer with the old token is refused`.
  - `old codes answer 410 with the pull message`.
  - `only the creator can rotate`.
  - `a private room can't rotate`.
- [ ] **Step 2: Run** `cd relay && npm test`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** with the message "Creator can rotate a public room's invite; the README badge and current members are unaffected"

### Task 11: Plugin: `/coffeehouse:rotate` updates the repo's invite

**Files:**
- Modify: `plugin/server/src/server.mjs`: new tool `pair_rotate`; `pair_badge` uses the `room` frame's `badgeKey`
- Modify: `plugin/server/src/invite.mjs`: `badgeUrl({ relayUrl, room, token, badgeKey })` uses `badgeKey` when given
- Modify: `plugin/server/src/rooms.mjs`: `republishRoom(store)` rewrites the invite in an existing `.coffeehouse.json` (the top-level `invite`, or the matching `rooms[]` entry) and keeps every other field. It returns `{ ok, file, folder } | { ok: false, why }`.
- Create: `plugin/skills/rotate/SKILL.md`
- Test: `plugin/server/test/core.test.mjs`

**Interfaces:**
- `pair_rotate`: no inputs; creator only.
  1. Generate a new token client-side (32 random bytes, base64url) and send `rotate` with its sha256.
  2. On the relay's `room` frame confirming, save the new token in `room.json`.
  3. Make a new standing code.
  4. Re-register the directory entries with a new `sealed`.
  5. Call `republishRoom`.
  6. The result tells the agent to show the file's diff and ask once: "Commit and push the new invite?" On a yes it runs `git add .coffeehouse.json && git commit -m "Coffeehouse: new room invite" && git push`. On a protected branch (push refused), it offers a pull request.
- The skill asks first, saying "Everyone in the room stays in, and the README badge keeps working, but the old invite and every code made so far stop working, including any that scripts or CI use."
- Not in `WOKEN_TOOLS`.

- [ ] **Step 1: Write the failing tests:**
  - `badgeUrl uses a pinned key`.
  - `republishRoom replaces only the invite and keeps the relay field`.
  - `republishRoom updates the matching rooms[] entry`.
  - `republishRoom without a file says so`.
- [ ] **Step 2: Run** `cd plugin/server && npm test`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** with the message "Rotating a room's invite rewrites the repo's .coffeehouse.json and offers to commit and push it"

### Task 12: End to end, build and docs

**Files:**
- Modify: `plugin/server/test/e2e.mjs`
- Modify: `plugin/server/dist/server.mjs` (by `npm run build`)
- Modify:
  - `README.md`: Quickstart (code-based invite; start asks public or private); "A room for your repo" (automatic registration, the second-room checks, rotation); "Run your own relay" (the three policy vars); the commands table (`invite`, `invites`, `make-private`, `rotate`).
  - `plugin/README.md`, what is sent: a code's lookup hash and sealed copy; the repo key (a hash of the first commit) and the room's label; invite records.
  - `docs/guide.md`: private rooms and rotation.

**Interfaces:**
- Consumes: everything above, through the MCP tools.

- [ ] **Step 1: Add the e2e steps:**
  - A starts a room, and the result contains a code matching the Task 2 regex and no `up1.`.
  - B joins with that code in lower case without dashes, and then sees A in `pair_status`.
  - B runs `pair_invite` and gets a code. C joins with it. A's original code still works for D.
  - Joining with an unknown code gives the "no invite with that code" text.
  - **Private:**
    - A starts a private room; B joins with A's invite; C's second use of the same code is refused with "already used".
    - A makes a public room private; B, who joined before, still connects.
  - **Directory:** in a temporary git repo, A starts a public room without committing `.coffeehouse.json`. E, in a clone of that repo, runs `pair_start` and gets the existing room listed instead of a new one. `pair_join({ repo_room: 0 })` joins it.
  - **Rotation:**
    - A rotates. B stays connected and reconnects with the old token.
    - The old code answers with the pull message.
    - The badge URL from before still answers.
    - `.coffeehouse.json` holds the new invite.
- [ ] **Step 2: Build and run:** `cd plugin/server && npm ci && npm run build`. In another terminal run `cd relay && npm run dev`, then `node plugin/server/test/e2e.mjs http://localhost:8787`. Expected: PASS. Then run the other e2e suites (`team`, `worktree-e2e`, `signin-e2e`, `badge-e2e`, `rooms-e2e`, `presence-e2e`, `token-scope-e2e`) against the same relay. Expected: PASS, unchanged.
- [ ] **Step 3: Update the docs** listed above.
- [ ] **Step 4: Deploy the relay to staging** (README, "Trying a branch on staging"), and run the e2e there.
- [ ] **Step 5: Commit** with the message "Onboarding end to end: short codes, private rooms, the repo directory and rotation"
