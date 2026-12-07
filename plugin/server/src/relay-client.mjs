// Keeps one WebSocket open to the relay for the room this project is in.
// Reconnects with backoff, catches up with a sync on every (re)connect, and
// resends anything still unconfirmed. The relay de-duplicates by message id.

import { randomUUID } from "node:crypto";
import { WebSocket as WsWebSocket } from "ws";

// The bundled `ws` client, not Node's global WebSocket (22 and later only):
// it runs on Node 18, and its error for a refused upgrade carries the HTTP
// status, which tells "name taken" apart from a network failure.
const WebSocketImpl = WsWebSocket;
import { decrypt, encrypt } from "./crypto.mjs";
import { signInToRelay } from "./github.mjs";
import { KINDS, isPlainName, isVersion } from "./store.mjs";
import { plainClient } from "./agent.mjs";
import { currentAddress, noteAnswered, noteUnreachable, relayFetch } from "./relays.mjs";

const MAX_BACKOFF_MS = 30_000;
// How long a refused connection's reason may take to arrive.
const REFUSAL_READ_MS = 3_000;
// A connection can die without closing (a laptop asleep, a network change):
// the socket still looks open and sends go nowhere. Ping the relay this often
// (it answers "pong" itself), and drop a connection that hasn't answered in
// DEAD_AFTER, so the reconnect resends whatever is queued. The relay does the
// same from its side: it closes a connection that hasn't pinged for a minute,
// so a session that stopped doesn't stay in the room.
const HEARTBEAT_MS = 20_000;
const DEAD_AFTER = 2;

// `creator`: the SHA-256 of the creator's member secret (base64url, as the
// relay hashes it). Their first GitHub sign-in from this device makes them
// the room's owner.
export async function createRoom(relayUrl, creator) {
  const res = await relayFetch(relayUrl, "/rooms", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(creator ? { creator } : {}),
  });
  if (!res.ok) throw new Error(`relay at ${relayUrl} refused to create a room: ${res.status} ${await res.text()}`);
  return res.json();
}

// Why the relay refused this member (403), from what it said, shown only when
// it's one of the relay's own answers: who removed them (a plain name), or a
// token the room no longer takes.
// Null for anything else: a 403 from a proxy, a firewall or a captive portal
// isn't the relay's word, so the connection keeps backing off as before.
function refusalReason(said) {
  if (typeof said === "string" && /^removed from this room( by [A-Za-z0-9 .'_-]{1,32})?$/.test(said)) return `${said}; ${NO_UNDO}`;
  if (said === "wrong room token") return "this room no longer accepts this invite (its token has changed); ask for a new one";
  return null;
}
// A removal can't be lifted yet, so a new invite wouldn't help either.
const NO_UNDO = "an owner can't undo this yet";

export class RelayConnection {
  // githubToken: async () => the token to renew a sign-in with, or null.
  // Defaults to the one kept in this room's file.
  // client: () => the MCP client this server runs in ({ name, version }), sealed
  // into each message so the room can tell a Codex member from a Claude one.
  // commands: whether that client has the /coffeehouse:… slash commands.
  // agents: per-room hashes of this machine's agent accounts (accounts.mjs),
  // which the relay checks against the room's bans.
  constructor({ store, room, log = () => {}, heartbeatMs = HEARTBEAT_MS, version = null, githubToken = null, client = () => null, commands = false, noCount = false, agents = [] }) {
    this.client = client;
    this.agents = agents;
    this.commands = commands;
    this.githubToken = githubToken ?? (async () => this.store.room()?.github?.token ?? null);
    this.version = version; // this plugin's version, sealed into each message
    this.noCount = noCount === true; // the person opted out of the relay's usage counts
    this.heartbeatMs = heartbeatMs;
    this.members = null; // who was online in this connection's last presence frame
    this.active = null; // who of them was active, or null if the relay doesn't say
    // Whether this relay tells active from idle (its presence frames carry
    // `active`). Only then is it sent "active" frames: an older relay would
    // answer each with an error.
    this.tracksActivity = false;
    this.reportedTurn = 0; // the turn last reported on this connection
    this.heartbeat = null;
    this.lastPong = 0;
    this.store = store;
    this.room = room; // { relayUrl, room, token, key, name }
    this.log = log;
    this.ws = null;
    this.pending = new Map(); // id -> { frame, resolve }
    this.backoff = 1000;
    this.closed = false;
    this.lastError = null;
    // Set when the relay refuses this member for good (its name belongs to
    // another member secret): retrying can't help, so the connection stops.
    this.refused = null;
    this.nameTaken = false;
    // Set when the room requires GitHub sign-in and this device can't renew
    // it by itself (no token kept, or GitHub no longer accepts it). Like
    // `refused`, it stops reconnecting until the user signs in.
    this.needsSignIn = null;
    this.authFailed = false;
    this.renewing = null;
    this.waiters = []; // pending owner actions, answered by the next notice or error
    // Several of this member's processes can share one project's state (a
    // plugin reload, a second session). Only the one holding the connection
    // may write presence, so a process that is replaced or exiting can't
    // overwrite the live one's state with "offline".
    this.instance = randomUUID();
  }

  ownsState() {
    return this.store.state().owner === this.instance;
  }

  url() {
    // Our hosted relay answers at more than one address while it moves
    // (relays.mjs): use the one that answered last.
    this.address = currentAddress(this.room.relayUrl);
    const u = new URL(`/rooms/${this.room.room}/ws`, this.address);
    u.protocol = u.protocol === "https:" ? "wss:" : "ws:";
    u.searchParams.set("token", this.room.token);
    u.searchParams.set("name", this.room.name);
    u.searchParams.set("member", this.room.member);
    // A relay may count usage (how many seats are active, never content).
    // Someone who has opted out says so on every connection, and a relay
    // that counts leaves them out. Relays from before this ignore it.
    if (this.noCount) u.searchParams.set("count", "0");
    // Which agent accounts this member connects with, as hashes for this room
    // only, so a removal can keep them out. Relays from before this ignore it.
    if (this.agents.length) u.searchParams.set("agents", this.agents.join(","));
    return u.toString();
  }

  connect() {
    if (this.closed) return;
    const ws = new WebSocketImpl(this.url());
    this.ws = ws;
    // A relay that refuses the connection says why in its answer (who removed
    // this member, or that the invite's token no longer works). Read it, then
    // end the attempt; onerror takes it from there.
    ws.on("unexpected-response", (req, res) => {
      let body = "";
      // A reason that never finishes arriving is given up on after a few
      // seconds, so the attempt can't stay stuck connecting.
      const timer = setTimeout(() => {
        res.destroy();
        done();
      }, REFUSAL_READ_MS);
      const done = () => {
        clearTimeout(timer);
        if (ws.refusal) return;
        ws.refusal = { status: String(res.statusCode), reason: body.trim() };
        ws.terminate();
      };
      res.setEncoding("utf8");
      res.on("data", (chunk) => {
        if (body.length < 500) body += chunk;
      });
      res.on("end", done);
      res.on("error", done);
    });

    ws.onopen = () => {
      noteAnswered(this.address);
      this.backoff = 1000;
      this.lastError = null;
      // Who is online is unknown until this connection's first presence frame.
      this.members = null;
      this.active = null;
      this.tracksActivity = false;
      this.reportedTurn = 0;
      this.store.updateState({ connected: true, presenceKnown: false, owner: this.instance, refused: null });
      ws.send(JSON.stringify({ type: "sync", since: this.store.state().lastSeq }));
      for (const { frame } of this.pending.values()) ws.send(JSON.stringify(frame));
      // Re-send my read mark: it may have been made while offline. The relay
      // keeps the highest, so repeating it is harmless.
      const { receiptSeq } = this.store.state();
      if (receiptSeq) ws.send(JSON.stringify({ type: "read", seq: receiptSeq }));
      this.watch(ws);
    };

    ws.onmessage = (event) => {
      const raw = String(event.data);
      if (raw === "pong") {
        this.lastPong = Date.now();
        this.reassert();
        return;
      }
      this.handle(raw).catch((err) => this.log(`coffeehouse: dropped a frame: ${err.message}`));
    };

    ws.onerror = (event) => {
      const status = ws.refusal?.status ?? /Unexpected server response: (\d+)/.exec(event?.message ?? "")?.[1];
      if (status === "401") {
        // The room requires sign-in and this device's is missing or a day old.
        this.authFailed = true;
        this.lastError = "this room requires GitHub sign-in";
        return;
      }
      const refused = status === "403" ? refusalReason(ws.refusal?.reason) : null;
      if (refused) {
        // The relay's own answer: removed from the room (kept out by secret
        // or agent account), or an invite whose token no longer works. Trying
        // again can't help, and the hooks and the status bar are told.
        this.refuse(refused);
        return;
      }
      if (status === "409") {
        this.refused = `the name "${this.room.name}" is already taken in this room by another member (or looks too much like one that is)`;
        // Told apart from a removal, so joining can offer other names.
        this.nameTaken = true;
        this.lastError = this.refused;
        return;
      }
      // Unreachable: the next try goes to the relay's other address, if it has one.
      if (!status) noteUnreachable(this.address);
      this.lastError = status
        ? `the relay at ${this.room.relayUrl} refused the connection (HTTP ${status})`
        : `can't connect to the relay at ${this.room.relayUrl} (the network may be down)`;
    };

    ws.onclose = (event) => {
      if (this.ws === ws) this.stopWatching();
      if (this.ownsState()) this.store.updateState({ connected: false, members: [], presenceKnown: false });
      // 4003: the room's owner removed this member. 4001: the room now
      // requires sign-in (or this account signed in under another name).
      if (event?.code === 4003) this.refuse(refusalReason(event.reason) ?? `removed from this room by its owner; ${NO_UNDO}`);
      if (event?.code === 4001) {
        this.authFailed = true;
        this.lastError = event.reason || "this room requires GitHub sign-in";
      }
      if (this.closed || this.refused || this.needsSignIn) return;
      if (this.authFailed) {
        this.authFailed = false;
        this.renewSignIn();
        return;
      }
      setTimeout(() => this.connect(), this.backoff);
      this.backoff = Math.min(this.backoff * 2, MAX_BACKOFF_MS);
    };
  }

  async handle(raw) {
    const frame = JSON.parse(raw);
    if (frame.type === "presence") {
      // A presence frame comes from a live connection, so it's the truth:
      // whichever process gets one takes over the shared state. When the
      // owning process exits, the relay's next presence frame reaches the
      // others and one of them takes over.
      const members = Array.isArray(frame.members) ? frame.members.filter(isPlainName) : [];
      this.members = members;
      // Who had a turn in the last ten minutes, as the relay says; the rest
      // are idle. Absent from a relay that doesn't track it.
      const active = Array.isArray(frame.active) ? frame.active.filter((n) => isPlainName(n) && members.includes(n)) : null;
      this.active = active;
      this.tracksActivity = active !== null;
      // Which names GitHub vouches for, as the relay says. Only for display:
      // a sender is still who the sealed message says.
      const signedIn = Object.fromEntries(
        Object.entries(frame.signedIn ?? {}).filter(([n, login]) => isPlainName(n) && /^[A-Za-z0-9-]{1,39}$/.test(String(login))),
      );
      this.store.updateState({ members, active, presenceKnown: true, signedIn, requireSignIn: frame.requireSignIn === true, connected: true, owner: this.instance });
      this.reportTurn();
      return;
    }
    if (frame.type === "error") {
      this.lastError = frame.error;
      this.log(`Coffeehouse relay error: ${frame.error}`);
      this.waiters.shift()?.reject(new Error(frame.error));
      return;
    }
    if (frame.type === "seat") {
      // Whether this seat owns the room, as the relay sees it on connecting,
      // so the agent knows before it offers an owner's action.
      this.store.updateState({ ownsRoom: frame.owner === true });
      return;
    }
    if (frame.type === "notice") {
      this.log(`coffeehouse: ${frame.text}`);
      this.waiters.shift()?.resolve(String(frame.text));
      return;
    }
    if (frame.type === "read") {
      // How far a member has read, as the relay vouches (it takes the name
      // from the member's own connection). Marks only move forward.
      if (!isPlainName(frame.name) || !Number.isInteger(frame.seq) || frame.seq < 0) return;
      const reads = { ...this.store.state().reads };
      if ((reads[frame.name] ?? 0) >= frame.seq) return;
      reads[frame.name] = frame.seq;
      this.store.updateState({ reads });
      return;
    }
    if (frame.type !== "msg") return;

    // Trust only what's sealed inside the ciphertext. The relay's `from` and
    // `id` must match it, or the message is dropped.
    let body;
    try {
      body = await decrypt(this.room.key, frame.payload, this.room.room);
    } catch {
      this.log(`coffeehouse: message #${frame.seq} from ${frame.from} doesn't decrypt with this room's key`);
      this.store.noteUnreadable({ seq: frame.seq, from: isPlainName(frame.from) ? frame.from : "a teammate", ts: frame.ts });
      return;
    }
    if (body.from !== frame.from || body.id !== frame.id || !isPlainName(body.from) || !KINDS.includes(body.kind)) {
      this.log(`coffeehouse: dropped message #${frame.seq}: its sealed sender or id doesn't match the relay's`);
      return;
    }
    this.store.appendMessage({
      seq: frame.seq,
      from: body.from,
      ts: frame.ts,
      id: body.id,
      kind: body.kind,
      body: String(body.body),
      reply_to: Number.isInteger(body.reply_to) ? body.reply_to : null,
      // The sender's GitHub account, as the relay vouches, when signed in.
      login: typeof frame.login === "string" && /^[A-Za-z0-9-]{1,39}$/.test(frame.login) ? frame.login : null,
      // Who it's for, sealed with the message; absent means everyone.
      to: Array.isArray(body.to) ? body.to.filter(isPlainName) : null,
      // "away" or "back": the sender's presence note (the body is the note).
      status: body.status === "away" || body.status === "back" ? body.status : null,
      // The plugin version it was sent from, so the room learns of updates.
      version: isVersion(body.version) ? body.version : null,
      // The coding agent it was sent from; absent on messages from before.
      client: plainClient(body.client),
    });
    // My own messages need no read mark: unread() never counts them. Marking
    // them read here would also mark a teammate's message that arrived just
    // before as read, unseen.

    const waiter = this.pending.get(frame.id);
    if (waiter) {
      this.pending.delete(frame.id);
      waiter.resolve(frame.seq);
    }
  }

  // Resolves with the relay's seq once stored, or with null after timeoutMs
  // (the message stays queued and goes out on the next reconnect).
  async send({ kind, body, reply_to = null, to = null, status = null }, timeoutMs = 10_000) {
    const id = randomUUID();
    const client = plainClient(this.client());
    const payload = await encrypt(
      this.room.key,
      { v: 1, from: this.room.name, id, kind, body, reply_to, ...(to?.length && { to }), ...(status && { status }), ...(this.version && { version: this.version }), ...(client && { client }) },
      this.room.room,
    );
    const frame = { type: "send", id, payload };
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), timeoutMs);
      this.pending.set(id, {
        frame,
        resolve: (seq) => {
          clearTimeout(timer);
          resolve(seq);
        },
      });
      if (this.ws?.readyState === 1 /* OPEN */) this.ws.send(JSON.stringify(frame));
    });
  }

  // A pong proves this connection is live. If the shared state says the room
  // is offline (another session in this folder exited and recorded that
  // after the relay's last presence frame), put back what this connection
  // knows, so the status doesn't stay wrong until someone joins or leaves.
  reassert() {
    if (!this.members) return;
    const s = this.store.state();
    if (s.connected && s.members.length && s.presenceKnown !== false) return;
    this.store.updateState({ members: this.members, active: this.active, presenceKnown: true, connected: true, owner: this.instance });
  }

  // Tells the relay this session had a turn, when the hooks have noted one
  // (store.noteTurn, at most once a minute) since the last report. `ago`
  // says when, so a report made after a reconnect counts from the turn and
  // not from the reconnect.
  reportTurn(now = Date.now()) {
    if (!this.tracksActivity || this.ws?.readyState !== 1 /* OPEN */) return;
    const { turnAt } = this.store.activity();
    if (!Number.isFinite(turnAt) || turnAt <= this.reportedTurn) return;
    this.reportedTurn = turnAt;
    this.ws.send(JSON.stringify({ type: "active", ago: Math.max(0, Math.round(now - turnAt)) }));
  }

  // Pings the relay while the connection is open, and drops it when the
  // relay stops answering, which closes it and so reconnects.
  watch(ws) {
    this.stopWatching();
    this.lastPong = Date.now();
    this.heartbeat = setInterval(() => {
      if (ws.readyState !== 1 /* OPEN */) return;
      if (Date.now() - this.lastPong > this.heartbeatMs * DEAD_AFTER) {
        this.lastError = `the relay at ${this.room.relayUrl} stopped answering; reconnecting`;
        this.log(`coffeehouse: ${this.lastError}`);
        this.stopWatching();
        if (typeof ws.terminate === "function") ws.terminate();
        else ws.close();
        return;
      }
      ws.send("ping");
      this.reportTurn();
    }, this.heartbeatMs);
    this.heartbeat.unref?.();
  }

  stopWatching() {
    clearInterval(this.heartbeat);
    this.heartbeat = null;
  }

  // Signs in again with a GitHub token already kept (this room's, or the
  // one shared by all your rooms), so the daily check, and joining a room
  // that requires sign-in, need nobody at the keyboard. Without a token, or
  // when GitHub no longer accepts it, waits for the user (needsSignIn).
  renewSignIn() {
    if (this.renewing) return this.renewing;
    this.renewing = this.githubToken()
      .catch(() => null)
      .then((token) => {
        if (!token) {
          this.needsSignIn = `this room requires GitHub sign-in; ${this.commands ? "sign in with /coffeehouse:verify" : "ask to sign in with GitHub"}`;
          this.lastError = this.needsSignIn;
          return false;
        }
        return this.renewWith(token);
      })
      .finally(() => {
        this.renewing = null;
      });
    return this.renewing;
  }

  renewWith(token) {
    return signInToRelay(this.room, token)
      .then(({ login, owner }) => {
        this.log("coffeehouse: renewed GitHub sign-in");
        this.store.saveRoom({ ...this.store.room(), github: { token, login, owner: owner === true, checkedAt: Date.now() } });
        this.connect();
        return true;
      })
      .catch((err) => {
        if (err.status === 401 || err.status === 403 || err.status === 409) {
          // GitHub dropped the token, the account lost access or was removed.
          this.needsSignIn = `GitHub sign-in needed again: ${err.message}`;
          this.lastError = this.needsSignIn;
          return false;
        }
        // The relay or GitHub is unreachable: try again later.
        this.lastError = `couldn't renew GitHub sign-in: ${err.message}`;
        setTimeout(() => this.connect(), this.backoff);
        this.backoff = Math.min(this.backoff * 2, MAX_BACKOFF_MS);
        return false;
      });
  }

  // After the user signs in: clear the wait and connect again.
  signedIn() {
    this.needsSignIn = null;
    this.authFailed = false;
    this.refused = null;
    this.nameTaken = false;
    this.backoff = 1000;
    if (this.ws && this.ws.readyState <= 1) this.ws.close();
    else this.connect();
  }

  // Owner actions (require_sign_in, remove): resolves with the relay's notice,
  // rejects with its error.
  // The relay won't take this member back. Said in shared state too, so the
  // hooks, the status bar and the room pane say it instead of "reconnecting".
  refuse(reason) {
    this.refused = reason;
    this.lastError = reason;
    try {
      this.store.updateState({ refused: reason });
    } catch {
      // The server still knows, and says so in pair_status.
    }
  }

  admin(frame, timeoutMs = 10_000) {
    if (this.ws?.readyState !== 1 /* OPEN */) return Promise.reject(new Error(this.lastError ?? "not connected to the relay"));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("the relay didn't answer")), timeoutMs);
      this.waiters.push({
        resolve: (v) => (clearTimeout(timer), resolve(v)),
        reject: (e) => (clearTimeout(timer), reject(e)),
      });
      this.ws.send(JSON.stringify(frame));
    });
  }

  // Tells the room this member has read up to seq: a read receipt. Only for
  // messages Claude actually read (pair_inbox), not for my own sends.
  sendRead(seq) {
    if (seq <= (this.store.state().receiptSeq ?? 0)) return;
    this.store.updateState({ receiptSeq: seq });
    if (this.ws?.readyState === 1 /* OPEN */) this.ws.send(JSON.stringify({ type: "read", seq }));
  }

  close() {
    this.closed = true;
    this.stopWatching();
    this.ws?.close();
  }
}
