// Joining and starting a room through the bundled server's own tools, and
// reading its answers, which are written for an agent, into plain results.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openServer } from "./mcp.mjs";

export const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const SERVER_PATH = path.join(PACKAGE_ROOT, "server", "dist", "server.mjs");

// The server's own name rule (server.mjs, start and join).
export const NAME_RULE = /^[A-Za-z0-9 .'_-]{1,32}$/;

// A name the room accepts, made from another (git's user.name): unsupported
// characters dropped, at most 32 long, or null if nothing is left.
export function cleanName(raw) {
  const kept = String(raw ?? "").normalize("NFKD").replace(/[^A-Za-z0-9 .'_-]/g, "").replace(/\s+/g, " ").trim().slice(0, 32).trim();
  return kept && NAME_RULE.test(kept) ? kept : null;
}

// "You are Priya in room 5103… on https://… . The room is called "x"." → parts.
export function parseStatus(text) {
  if (/^Not in a room\b/.test(text)) return { inRoom: false };
  const m = /^You are (.+?) in room ([0-9a-f]+) on (\S+?)\.\s/m.exec(text);
  if (!m) return { inRoom: false, unknown: true };
  const label = /The room is called "([^"]*)"/.exec(text)?.[1] ?? null;
  const connected = /^Connected\. (.*)$/m.exec(text)?.[1] ?? null;
  const notConnected = /^Not connected \((.*)\)\.$/m.exec(text)?.[1] ?? null;
  return { inRoom: true, name: m[1], room: m[2], relayUrl: m[3], label, connected, notConnected };
}

// The text blocks of an invite answer (agent.mjs, inviteReply): the invite,
// after install steps where an older server still gives them, and the code
// or up1. invite inside it.
export function parseInvite(text) {
  const blocks = [...text.matchAll(/```text\n([\s\S]*?)\n```/g)].map((m) => m[1]);
  // The invite is the block with the code in it, wherever it comes.
  const invite = blocks.find((b) => /\b[0-9A-Z]{4}(?:-[0-9A-Z]{4}){3}\b|\bup1\./.test(b)) ?? blocks.at(-1) ?? null;
  const code = invite?.match(/\b[0-9A-Z]{4}(?:-[0-9A-Z]{4}){3}\b/)?.[0] ?? invite?.match(/\bup1\.[A-Za-z0-9_.-]+/)?.[0] ?? null;
  // That it works once is said beside the invite now, not inside it (an
  // older server said it in the invite itself): either way it is one-time.
  return { blocks, code, oneTime: /works once/.test(invite ?? "") || /works once/.test(text) };
}

// "No room was started: this repo already has one…" (server.mjs,
// repoRoomsAnswer) → the rooms it lists.
export function parseRepoRooms(text) {
  if (!/^No room was started: this repo already has one/m.test(text)) return null;
  return [...text.matchAll(/^(\d+)\. "([^"]*)" \(([^)]*)\): (.*)$/gm)].map((m) => ({
    index: Number(m[1]),
    label: m[2],
    detail: m[3],
    joinable: /join it with the join tool/.test(m[4]),
    ask: /ask (.+?) for an invite/.exec(m[4])?.[1] ?? null,
  }));
}

export class Room {
  constructor({ projectDir, env = process.env, clientVersion, serverPath = SERVER_PATH }) {
    if (!fs.existsSync(serverPath)) throw new Error(`this package is missing its Coffeehouse server (${serverPath}); reinstall it`);
    this.server = openServer({ serverPath, projectDir, env, clientVersion });
  }

  async status() {
    const { text, isError } = await this.server.call("status");
    return isError ? { inRoom: false, error: text } : { ...parseStatus(text), text };
  }

  // What a code opens, joining nothing: { share: true, by, topic, name } for a
  // shared session, name being one this person is known by here, or null;
  // { share: false } for anything else, with `over` when it was one that has
  // ended, in the server's words.
  async peek(invite) {
    const { text, isError } = await this.server.call("join", { invite, peek: true }, 30_000);
    if (isError) return { share: false, ...(/^this (shared session expired|coffeehouse was closed)$/.test(text.trim()) && { over: text.trim() }) };
    try {
      const { share, by, topic, name } = JSON.parse(text);
      return share === true ? { share, by, topic, name } : { share: false };
    } catch {
      return { share: false };
    }
  }

  // { ok, text } with the server's own words on failure.
  async join({ invite, repoRoom, name }) {
    const args = invite !== undefined ? { invite, name } : { repo_room: repoRoom, name };
    const { text, isError } = await this.server.call("join", args, 90_000);
    return { ok: !isError, text };
  }

  // { ok, text, invite?, repoRooms? }
  async start({ name, visibility }) {
    const { text, isError } = await this.server.call("start", { name, visibility }, 90_000);
    if (isError) return { ok: false, text };
    const repoRooms = parseRepoRooms(text);
    if (repoRooms) return { ok: false, text, repoRooms };
    return { ok: true, text, invite: parseInvite(text) };
  }

  close() {
    return this.server.close();
  }
}
