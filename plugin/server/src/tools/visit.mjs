// Visiting a session someone shared: its code joins the coffeehouse made for
// it, in a folder of its own under <home>/visits, whatever folder the person
// is in. The project's own coffeehouse isn't looked at or changed, and the
// page's key isn't kept: the visitor talks to the session, and holds no copy
// of its work.

import fs from "node:fs";
import path from "node:path";
import { isPlaceholderName, placeholderNameAnswer } from "../agent.mjs";
import { resolveShare } from "../codes.mjs";
import { HOST_PID, PEER_FRAME, fail, home, log, newMemberSecret, server, store, text } from "../context.mjs";
import { dropHouse, houseReady, useHouse } from "../houses.mjs";
import { REPO_ROOM_FILES, newRoomRelay } from "../invite.mjs";
import { historySettled } from "../joining.mjs";
import { isOverLine, liveShare, timeLeft } from "../live-share.mjs";
import { nameOffers, refusedNameAnswer } from "../names.mjs";
import { fetchCode } from "../relay-client.mjs";
import { BUILT_IN_RELAY } from "../relays.mjs";
import { cleanLabel } from "../repo.mjs";
import { lastName } from "../rooms.mjs";
import { leaveWaiting } from "../session-links.mjs";
import { shareFolderName } from "../share.mjs";
import { nameSources } from "../signin.mjs";
import { Store, houseKey, isPlainName, otherHouses } from "../store.mjs";
import { removeOwnFolder, saveVisit, visits } from "../visits.mjs";

// The name this person would visit as: the one they visit it under already,
// else the one they last used on this computer.
const nameFor = (room) => visits(home).find((v) => v.room === room)?.name ?? lastName(home);

// What an invite opens, before join does anything with it:
// { parts, share }, or { error } when it can't be opened. Joins and redeems
// nothing.
export async function openInviteFor(invite) {
  try {
    const relay = newRoomRelay({ projectDir: store.projectDir, builtIn: BUILT_IN_RELAY });
    const parts = await resolveShare(invite, { fetchCode, relay: relay.url, builtIn: BUILT_IN_RELAY, repoRelay: REPO_ROOM_FILES.includes(relay.source) });
    return { parts, share: typeof parts.snapshotKey === "string" };
  } catch (error) {
    return { error, over: isOverLine(error.message) };
  }
}

// What the installer asks before it sets anything up.
export function peekAnswer({ parts, share, error }) {
  if (error) return fail(error.message);
  if (!share) return text(JSON.stringify({ share: false }));
  return text(JSON.stringify({ share: true, by: parts.by ?? null, topic: parts.house ?? null, name: nameFor(parts.room) }));
}

export async function joinShare(parts, given) {
  // snapshotKey opens the page and is dropped here, before anything is saved.
  const { snapshotKey, ticket, by, house, github, expiresAt = null, ...credentials } = parts;
  if (liveShare(home, parts.room)) return fail("This is a session your user shared from this computer: there's nothing to join. Visitors use the code from anywhere else.");
  const before = visits(home).find((v) => v.room === parts.room);
  const kept = before ? new Store(home, before.folder).room() : null;
  const name = kept?.name ?? given?.trim() ?? nameFor(parts.room);
  if (!name) return fail("Ask the user what name the session's person should see, then join again with it as name.");
  if (isPlaceholderName(name)) return fail(placeholderNameAnswer(name));
  const host = isPlainName(by) ? by : "a teammate";
  const topic = cleanLabel(house) || "a shared session";
  const folder = kept ? before.folder : path.join(home, "visits", shareFolderName(topic, parts.room));
  const room = kept ?? { ...credentials, name, member: newMemberSecret(), visibility: "public", label: topic, ...(host === by && { invitedBy: by }) };
  const key = houseKey(room);
  // A first visit that didn't work out leaves nothing; an earlier one stays.
  const undo = () => {
    dropHouse(key);
    if (!kept) removeOwnFolder(home, folder);
  };
  let open;
  try {
    if (!kept) {
      fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
      new Store(home, folder).saveRoom(room);
    }
    const found = otherHouses(home, null).find((h) => h.key === key);
    if (!found) throw new Error("its folder wasn't found");
    open = useHouse(found);
    await houseReady(open);
  } catch (err) {
    undo();
    return fail(`Couldn't join: ${err.message}.`);
  }
  const { conn } = open;
  const view = open.store;
  if (conn.refused || conn.needsSignIn) {
    // A name held by someone's account asks for their sign-in: taken, too.
    const taken = conn.nameTaken === true || conn.needsSignIn;
    const why = conn.refused ?? `the name "${name}" belongs to someone's account`;
    undo();
    if (!taken) return fail(`Couldn't join: ${why}.`);
    return fail(refusedNameAnswer(name, why, nameOffers(name, await nameSources(parts.relayUrl))));
  }
  if (!conn.open) {
    const why = conn.lastError ?? "it didn't answer in time";
    undo();
    return fail(`Couldn't join: ${why}. Try again in a moment.`);
  }
  await historySettled(undefined, undefined, view);
  if (!kept && !view.messages().length && view.unreadable().length) {
    undo();
    return fail("Couldn't join: this code's key doesn't open the shared session, so it was likely changed when copied. Ask for it again.");
  }
  // What was said before a first visit is context, not news.
  if (!kept) view.markRead(view.state().lastSeq);
  saveVisit(home, { room: parts.room, relayUrl: parts.relayUrl, folder, host, topic, name, expiresAt: expiresAt ?? before?.expiresAt ?? null, allow: before?.allow === true });
  // The session that shows the replies: this one, or, when the installer
  // joined, the next one that opens.
  leaveWaiting(home, { room: parts.room, pid: server.server.getClientVersion()?.name === "coffeehouse-cli" ? null : HOST_PID });
  log(`coffeehouse: visiting ${host}'s shared session in ${folder}`);
  const here = view.state().members?.includes(host) === true;
  const ends = expiresAt ?? before?.expiresAt;
  const first = view.messages()[0];
  return text(
    [
      `Connected to ${host}'s session: ${topic}.`,
      `${here ? `${host} is online now.` : `${host} isn't online right now: what you send waits until they are.`}${ends ? ` The shared session ends in ${timeLeft(ends - Date.now())}.` : ""} Your user is "${name}" there.`,
      `To talk to it, pass on what your user wants to say with the message_session tool. That session answers; don't answer for it. Nothing about this project was shared with it.`,
      ...(first ? ["", PEER_FRAME, "", `${first.from}: ${first.body}`] : []),
    ].join("\n"),
  );
}
