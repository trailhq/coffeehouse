// The room's one line for a review posted on GitHub (review-runner.mjs posts
// it): an answer to each request the run answers, as the reviewer, in the room
// the request was asked in. Never the review's content, only where it is and
// its verdict in words.
//
// Sent without asking: it is an answer to a teammate's request to review,
// which the person chose to have answered without them (principle 3), and a
// run is only posted where they did. It is shown to them as any answer sent
// for them is ("answered for you").
//
// Every open server of the person's that is connected to the request's room
// tries it, on connecting and on each ping, so it goes out whichever of their
// sessions is open. Each try of one request sends the same message id
// (announceId), and the relay keeps one message per id: two servers trying
// at once make one message.
//
// Only Node built-ins.

import { createHash } from "node:crypto";
import { noteAnswered } from "./inbox.mjs";
import { answersAsker } from "./people.mjs";
import { prShort } from "./review.mjs";
import { changeRuns, runs } from "./review-runs.mjs";
import { settings } from "./store.mjs";

// A run posted longer ago than this is not announced any more: the room has
// moved on, and the author saw it on GitHub.
const ANNOUNCE_MS = 24 * 60 * 60 * 1000;

// A message id, shaped as a UUID, that is the same for the same request of the
// same run on every computer: the relay stores a second send of it as the first.
export function announceId(key, seq) {
  const h = createHash("sha256").update(`${key}:${seq}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

// What the room is told: where the review is, and its verdict when the review
// said one in words that can be read as asking for changes or as approving.
export function announceBody(run) {
  const verdict = typeof run.verdict === "string" ? run.verdict : "";
  const said = /request(ed)? changes|changes requested/i.test(verdict) ? ", and it asks for changes" : /approve|looks good|lgtm/i.test(verdict) ? ", and it looks good to merge" : "";
  return `Review of ${prShort(run.pr)} posted on GitHub: ${run.posted.url}${said}`;
}

// The request `q` ({ room, rid, seq }, the run itself or one of its
// alsoAnswers) as a key of its own: main #3 and a room's #3 are two messages.
const requestKey = (run, q) => `${run.key}|${q.room}|${q.rid ?? ""}`;
const sameRequest = (a, b) => a.seq === b.seq && (a.rid ?? null) === (b.rid ?? null) && a.room === b.room;

// The ones under way on each connection, by message id, so a ping that comes
// while one is still on its way doesn't send it again.
const underWay = new WeakMap();

// Announces, on `conn` (a RelayConnection, or anything with its store, room,
// roomsSupported and send), every posted run's requests in that connection's
// coffeehouse that aren't yet. A request in a room inside the coffeehouse
// waits for the relay to say it keeps rooms, and for this person to be in it.
// Marked announced, and counted as answered for the person, once the relay
// gives the message its number; one that isn't is tried again with the next
// ping, by the same id.
export async function announceRuns(conn, { now = Date.now() } = {}) {
  const house = conn.store.house?.() ?? conn.store;
  const room = house.room();
  if (!room) return;
  if (!underWay.has(conn)) underWay.set(conn, new Set());
  const sending = underWay.get(conn);
  const joined = new Set(house.rooms().list.filter((r) => r.joined).map((r) => r.id));
  const due = [];
  for (const run of runs(house.home)) {
    if (run.state !== "posted" || !run.posted?.url || now - (run.stateAt ?? 0) > ANNOUNCE_MS) continue;
    for (const q of [run, ...(run.alsoAnswers ?? [])]) {
      if (q.room !== room.room || q.announced || !Number.isInteger(q.seq)) continue;
      if (q.rid && !(conn.roomsSupported && joined.has(q.rid))) continue;
      const id = announceId(requestKey(run, q), q.seq);
      if (sending.has(id)) continue;
      due.push({ run, q: { room: q.room, rid: q.rid ?? null, seq: q.seq }, id });
    }
  }
  const mine = settings(house.home);
  for (const { run, q, id } of due) {
    const store = q.rid ? house.inner(q.rid) : house;
    const asked = store.messages().find((m) => m.seq === q.seq);
    const asker = asked?.from ?? (q.seq === run.seq && (run.rid ?? null) === q.rid ? run.asker : null);
    // Only to someone the person has said is answered without them: a
    // request answered from a run (alsoAnswers) may be from someone else, and
    // a review GitHub already had may have been posted from another computer.
    if (!asker || !answersAsker(mine, store, asked ?? { from: asker }) || sending.has(id)) continue;
    sending.add(id);
    try {
      const seq = await conn.send({
        kind: "answer",
        reply_to: q.seq,
        to: [asker],
        review: { pr: run.pr, commit: run.posted.commit ?? run.commit, kind: "posted" },
        body: announceBody(run),
        sentBy: "automatic",
        room: q.rid,
        id,
      });
      if (!Number.isInteger(seq)) continue;
      changeRuns(house.home, (all) => {
        const r = all.find((x) => x.key === run.key);
        if (!r) return;
        if (sameRequest(r, q)) r.announced = true;
        for (const a of r.alsoAnswers ?? []) if (sameRequest(a, q)) a.announced = true;
      });
      noteAnswered(store, q.seq);
    } catch {
      // A room whose key this device lacks, or a relay that went away: tried
      // again with the next ping.
    } finally {
      sending.delete(id);
    }
  }
}
