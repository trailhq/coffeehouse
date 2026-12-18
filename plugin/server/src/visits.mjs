// The shared sessions this person is visiting: coffeehouses of kind share
// that someone else made, each in a folder of its own under <home>/visits,
// never the project's. Which sessions each belongs to is in
// session-links.mjs.
//
// <home>/visits.json: [{ room, relayUrl, folder, host, topic, name,
// expiresAt, allow }]. host is who shared it, name the name this person
// joined under, and allow their "Always allow for this shared session".

import fs from "node:fs";
import path from "node:path";
import { dropLinks } from "./session-links.mjs";
import { Store, withHomeLock } from "./store.mjs";

const FILE = "visits.json";

export function visits(home) {
  try {
    const list = JSON.parse(fs.readFileSync(path.join(home, FILE), "utf8"));
    return Array.isArray(list) ? list.filter((v) => v && typeof v.room === "string" && typeof v.folder === "string") : [];
  } catch {
    return [];
  }
}

function update(home, fn) {
  withHomeLock(home, "visits.lock", () => {
    const file = path.join(home, FILE);
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(fn(visits(home)), null, 2), { mode: 0o600 });
    fs.renameSync(tmp, file);
  });
}

export function saveVisit(home, visit) {
  update(home, (list) => [...list.filter((v) => v.room !== visit.room), visit]);
}

// A share's or a visit's own folder and the state Coffeehouse keeps for it,
// gone. Any other folder is left alone.
export function removeOwnFolder(home, folder) {
  const parent = path.dirname(path.resolve(folder));
  if (![path.join(home, "shares"), path.join(home, "visits")].some((d) => path.resolve(d) === parent)) return;
  try {
    const store = new Store(home, folder);
    fs.rmSync(store.dir, { recursive: true, force: true });
  } catch {
    // Only its state, which nothing reads once the folder is gone.
  }
  fs.rmSync(folder, { recursive: true, force: true });
}

export function dropVisit(home, room) {
  const visit = visits(home).find((v) => v.room === room);
  dropLinks(home, room);
  if (!visit) return;
  removeOwnFolder(home, visit.folder);
  update(home, (list) => list.filter((v) => v.room !== room));
}
