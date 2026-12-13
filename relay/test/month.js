// A month of the P0 events for the MIS, Phase 1: everyone in Los Angeles,
// every coffeehouse and room public. Each install day brings 50 to 60 people
// (Dec1User1, Dec1User2, ...); what each then does is drawn from a seeded
// random sequence, so the same seed always gives the same month. Alongside
// the timeline that test/simulation.js runs, it keeps the truth of what each
// person did, worked out here and not by the relay, to check the relay's MIS
// against.
//
// The people, by kind (share, and chance of using Coffeehouse on a day):
//   daily      15%   nearly every day
//   regular    35%   most of the first days, then about one day in three
//   fading     30%   the first days, then seldom
//   one-off    20%   install day, if at all
// Most join a coffeehouse on install day, some one to three days later, and
// the rest never; only someone in one can send. About 6% of installs start a
// coffeehouse, up to 100 in all; the rest join one started before them, most
// often a recent one. When a coffeehouse reaches four people, its starter
// starts a room inside it, which about 40% of later members join, and they
// send a quarter of their messages there. One in ten has auto-answer on, so on
// some days a message goes out by itself, which is not usage. One in ten later
// adds a second agent and from then on sends from each in turn, each agent's
// session connecting as itself; installs move to each release (Dec 15, Jan 5) on
// their first day of use after it. One in twenty opted out: they use
// Coffeehouse but leave no trace.

const KINDS = [
  { kind: "daily", share: 0.15, joinsNow: 0.97, messages: [2, 6], chance: (k) => (k === 0 ? 0.95 : 0.85 * 0.995 ** k) },
  { kind: "regular", share: 0.35, joinsNow: 0.85, messages: [1, 3], chance: (k) => (k === 0 ? 0.8 : k === 1 ? 0.5 : 0.35 * 0.97 ** k) },
  { kind: "fading", share: 0.3, joinsNow: 0.8, messages: [1, 2], chance: (k) => (k === 0 ? 0.7 : k === 1 ? 0.35 : k === 2 ? 0.2 : 0.08 * 0.9 ** k) },
  { kind: "one-off", share: 0.2, joinsNow: 0.7, messages: [1, 2], chance: (k) => (k === 0 ? 0.55 : 0.02) },
];
const AGENTS = [
  ["claude-code", 0.7],
  ["codex", 0.2],
  ["grok", 0.1],
];
const RELEASES = [
  ["2026-12-15", "0.1.59"],
  ["2027-01-05", "0.1.60"],
];
const FIRST_VERSION = "0.1.58";
const JOINS_LATER = 0.06;
const STARTS = 0.06;
const OPTED_OUT = 0.05;
const AUTO_ANSWER = 0.1;
const SECOND_AGENT = 0.1;
const JOINS_ROOM = 0.4;
const IN_ROOM_SHARE = 0.25;

// mulberry32: a small seeded random sequence, the same on every machine.
function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;
export const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
export const between = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
const LAST_MINUTE = 23 * 60 + 59;
const at = (day, minute) => `${day} ${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const label = (day) => `${MONTHS[Number(day.slice(5, 7)) - 1]}${Number(day.slice(8, 10))}`;
const versionOn = (day) => RELEASES.filter(([d]) => d <= day).at(-1)?.[1] ?? FIRST_VERSION;

export function month({ seed = 20261201, from = "2026-12-01", installDays = 30, perDay = [50, 60], until = "2027-01-31", maxHouses = 100 } = {}) {
  const rand = random(seed);
  const int = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1));
  const pick = (weighted) => {
    let r = rand();
    for (const [value, share] of weighted) if ((r -= share) < 0) return value;
    return weighted.at(-1)[0];
  };
  const timeline = [];
  const names = [];
  const optedOut = new Set();
  const truth = [];
  const houses = [];

  for (let d = 0; d < installDays; d++) {
    const day = addDays(from, d);
    const count = int(perDay[0], perDay[1]);
    for (let n = 1; n <= count; n++) {
      const name = `${label(day)}User${n}`;
      names.push(name);
      const kind = pick(KINDS.map((k) => [k, k.share]));
      const agent = pick(AGENTS);
      const out = rand() < OPTED_OUT;
      if (out) optedOut.add(name);
      const autoAnswer = rand() < AUTO_ANSWER;
      const secondAgent = kind.kind !== "one-off" && rand() < SECOND_AGENT;
      let version = versionOn(day);
      const installMinute = int(8 * 60, 23 * 60 + 30);
      timeline.push([at(day, installMinute), name, "install", { agent, version }]);
      const mine = { name, installDay: day, agent, joinDay: null, sends: {}, sendsBy: {} };
      const agents = [agent];
      let sent = 0;
      if (!out) truth.push(mine);

      // Into a coffeehouse: now, a few days later, or never.
      const r = rand();
      const offset = r < kind.joinsNow ? 0 : r < kind.joinsNow + JOINS_LATER ? int(1, 3) : null;
      if (offset == null) continue;
      const joinDay = addDays(day, offset);
      if (joinDay > until) continue;
      const joinMinute = offset === 0 ? Math.min(installMinute + int(5, 60), LAST_MINUTE - 2) : int(9 * 60, 21 * 60);
      const joinAt = at(joinDay, joinMinute);
      const open = houses.filter((h) => h.createdAt < joinAt);
      let house;
      if (houses.length < maxHouses && (open.length === 0 || rand() < STARTS)) {
        house = { key: `H${houses.length + 1}`, createdAt: joinAt, createdDay: joinDay, starter: name, members: 1, room: null, roomAt: null };
        houses.push(house);
        timeline.push([joinAt, name, "start", { house: house.key, visibility: "public" }]);
      } else if (open.length) {
        const weights = open.map((h) => 1 / (1 + between(h.createdDay, joinDay)));
        let w = rand() * weights.reduce((a, b) => a + b, 0);
        house = open.find((_, i) => (w -= weights[i]) < 0) ?? open.at(-1);
        house.members += 1;
        timeline.push([joinAt, name, "join", { house: house.key }]);
      } else continue;
      mine.joinDay = joinDay;

      // A fourth person in: the starter starts a room inside the coffeehouse.
      if (house.members === 4 && !house.room) {
        house.room = `room${String(houses.indexOf(house) + 1).padStart(4, "0")}`;
        house.roomAt = at(joinDay, Math.min(joinMinute + 1, LAST_MINUTE));
        timeline.push([house.roomAt, house.starter, "room", { house: house.key, room: house.room }]);
      }
      let inRoom = null;
      if (house.room && house.roomAt < joinAt && rand() < JOINS_ROOM) {
        inRoom = house.room;
        timeline.push([at(joinDay, Math.min(joinMinute + 1, LAST_MINUTE)), name, "roomjoin", { house: house.key, room: house.room }]);
      }

      // Each day from joining on: used or not, how much, and what else.
      let addedAgent = false;
      for (let k = offset; ; k++) {
        const today = addDays(day, k);
        if (today > until) break;
        const earliest = today === joinDay ? joinMinute + 2 : 9 * 60;
        const latest = today === joinDay ? LAST_MINUTE : 21 * 60 + 59;
        if (earliest > latest) continue;
        if (rand() < kind.chance(k)) {
          const minutes = Array.from({ length: int(kind.messages[0], kind.messages[1]) }, () => int(earliest, latest)).sort((a, b) => a - b);
          const update = RELEASES.find(([d, v]) => d <= today && v > version);
          if (update) {
            version = update[1];
            timeline.push([at(today, Math.max(0, minutes[0] - 1)), name, "install", { agent, version }]);
          }
          if (secondAgent && !addedAgent && k >= 2) {
            addedAgent = true;
            agents.push(agent === "claude-code" ? "codex" : "claude-code");
            timeline.push([at(today, Math.max(0, minutes[0] - 1)), name, "install", { agent: agents[1], version }]);
          }
          const by = (mine.sendsBy[today] ??= {});
          for (const minute of minutes) {
            const inner = inRoom && rand() < IN_ROOM_SHARE;
            const from = agents[sent++ % agents.length];
            by[from] = (by[from] ?? 0) + 1;
            timeline.push([at(today, minute), name, "say", { house: house.key, agent: from, ...(inner && { room: inRoom }) }]);
          }
          mine.sends[today] = (mine.sends[today] ?? 0) + minutes.length;
        } else if (autoAnswer && rand() < 0.15) {
          timeline.push([at(today, int(earliest, latest)), name, "say", { house: house.key, sentBy: "automatic" }]);
        }
      }
    }
  }
  timeline.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return { timeline, names, optedOut, truth, houses };
}

// The MIS the truth gives, one row a day, in the relay's shape. A person's D0
// is the day of their first message; the lag is how many days after
// installing that was. Someone who joined a coffeehouse and hasn't sent yet is
// joined_not_sent; someone who never joins is in no number. Messages are under
// the agent each was sent from; a person who sent from two agents that day is
// a user of each. As a D0 day, back_d1 to back_d7 count that day's new users
// who sent something exactly n days later, and back_d7_plus those who sent on
// any day 8 or more days later, up to `to`; null where that day hasn't come.
export function expectedMis(truth, from, to) {
  const rows = [];
  for (let day = from; day <= to; day = addDays(day, 1)) {
    const r = { day, users: 0, users_claude_code: 0, users_codex: 0, users_grok: 0, users_other: 0, messages: 0, messages_claude_code: 0, messages_codex: 0, messages_grok: 0, messages_other: 0, lag_0: 0, lag_1: 0, lag_2_3: 0, lag_4_7: 0, lag_8_plus: 0, joined_not_sent: 0, d0: 0, d1: 0, d2: 0, d3: 0, d4: 0, d5: 0, d6: 0, d7: 0, d7_plus: 0, unknown_age: 0 };
    for (let n = 1; n <= 7; n++) r[`back_d${n}`] = addDays(day, n) <= to ? 0 : null;
    r.back_d7_plus = addDays(day, 8) <= to ? 0 : null;
    for (const p of truth) {
      const first = Object.keys(p.sends).sort()[0] ?? null;
      if (p.joinDay !== null && p.joinDay <= day && (first === null || first > day)) r.joined_not_sent += 1;
      if (first === day) {
        const lag = between(p.installDay, first);
        r[lag === 0 ? "lag_0" : lag === 1 ? "lag_1" : lag <= 3 ? "lag_2_3" : lag <= 7 ? "lag_4_7" : "lag_8_plus"] += 1;
        for (let n = 1; n <= 7; n++) if (r[`back_d${n}`] !== null && p.sends[addDays(day, n)]) r[`back_d${n}`] += 1;
        if (r.back_d7_plus !== null && Object.keys(p.sends).some((d) => d >= addDays(day, 8) && d <= to)) r.back_d7_plus += 1;
      }
      const sent = p.sends[day] ?? 0;
      if (!sent) continue;
      r.users += 1;
      r.messages += sent;
      for (const [agent, n] of Object.entries(p.sendsBy[day])) {
        r[`users_${agent.replace("-", "_")}`] += 1;
        r[`messages_${agent.replace("-", "_")}`] += n;
      }
      const age = between(first, day);
      if (age >= 8) r.d7_plus += 1;
      else r[`d${age}`] += 1;
    }
    rows.push(r);
  }
  return rows;
}
