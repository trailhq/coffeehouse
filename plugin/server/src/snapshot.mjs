// A Claude Code session, made fit to share (see share.mjs): the snapshot a
// shared session's page shows. What the person and the agent said and the
// steps the agent took stay. What the session was handed out of sight goes:
// system reminders (memory, CLAUDE.md, hook output), skill bodies, the
// summary of turns from before a compaction, hook and system lines. Thinking
// and side chains (subagents) aren't shared. Text that looks like a secret
// becomes "[removed]". A file read from outside the repo is flagged for the
// person to look at before anything is shared, not dropped.
//
// Pure: it reads only the transcript text it is given.

import path from "node:path";
import { SECRETS } from "./mode.mjs";

const REMINDER = /<system-reminder>[\s\S]*?<\/system-reminder>/g;
// A command the person typed (/clear) and its output, as Claude Code records them.
const COMMAND = /^\s*<(?:command-name|command-message|local-command-[a-z-]+)>/;
// Longer results are cut: a page of a few megabytes, not one tool's dump.
const MAX_RESULT = 20_000;
// The tool inputs that name a file the tool read or wrote.
const PATH_KEYS = ["file_path", "notebook_path", "path"];

export function buildSnapshot(jsonlText, { repoDir, title = null } = {}) {
  const removed = { context: 0, secrets: 0 };
  const entries = [];
  const pending = new Map(); // tool_use id -> its entry
  let aiTitle = null;

  const clean = (text) => {
    let t = String(text ?? "");
    const reminders = t.match(REMINDER)?.length ?? 0;
    removed.context += reminders;
    if (reminders) t = t.replace(REMINDER, "");
    // Every pattern's matches, overlapping ones merged, so one key that two
    // patterns see is one secret.
    const spans = [];
    for (const re of SECRETS) {
      for (const m of t.matchAll(new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g"))) spans.push([m.index, m.index + m[0].length]);
    }
    spans.sort((a, b) => a[0] - b[0]);
    const merged = [];
    for (const s of spans) {
      const last = merged.at(-1);
      if (last && s[0] < last[1]) last[1] = Math.max(last[1], s[1]);
      else merged.push([...s]);
    }
    for (const [from, to] of merged.reverse()) t = t.slice(0, from) + "[removed]" + t.slice(to);
    removed.secrets += merged.length;
    return t.trim();
  };
  // Each string in a tool's input on its own, so a removal never cuts
  // across the input's structure.
  const cleanInput = (v) =>
    typeof v === "string" ? clean(v) : Array.isArray(v) ? v.map(cleanInput) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, cleanInput(x)])) : v;

  for (const line of String(jsonlText).split("\n")) {
    if (!line.trim()) continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    if (o?.type === "ai-title" && typeof o.aiTitle === "string") {
      aiTitle = o.aiTitle;
      continue;
    }
    if (o?.type === "attachment" || o?.type === "system") {
      removed.context++;
      continue;
    }
    if (o?.type !== "user" && o?.type !== "assistant") continue;
    if (o.isSidechain) continue;
    if (o.isMeta || o.isCompactSummary) {
      removed.context++;
      continue;
    }
    const at = typeof o.timestamp === "string" ? o.timestamp : null;
    const content = o.message?.content;
    const blocks = typeof content === "string" ? [{ type: "text", text: content }] : Array.isArray(content) ? content : [];
    for (const b of blocks) {
      if (b?.type === "text") {
        if (o.type === "user" && COMMAND.test(b.text ?? "")) {
          removed.context++;
          continue;
        }
        const text = clean(b.text);
        if (text) entries.push({ kind: o.type, text, at });
      } else if (b?.type === "tool_use" && o.type === "assistant") {
        const entry = { kind: "tool", tool: String(b.name ?? "tool"), input: cleanInput(b.input ?? {}), at };
        entries.push(entry);
        if (b.id) pending.set(b.id, entry);
      } else if (b?.type === "tool_result" && o.type === "user") {
        const entry = pending.get(b.tool_use_id);
        if (!entry) continue;
        pending.delete(b.tool_use_id);
        let result = clean(resultText(b.content));
        if (result.length > MAX_RESULT) result = result.slice(0, MAX_RESULT) + "\n… [cut]";
        entry.result = result;
        if (b.is_error) entry.error = true;
      }
    }
  }

  return { version: 1, title: title ?? aiTitle, entries, removed, outside: outsideOf(entries, repoDir) };
}

function resultText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((c) => (c?.type === "text" ? c.text : c?.type === "image" ? "[image]" : "")).filter(Boolean).join("\n");
}

// The steps that name a file outside the repo, by their place in entries.
function outsideOf(entries, repoDir) {
  const root = repoDir ? path.resolve(repoDir) : null;
  const out = [];
  entries.forEach((e, index) => {
    if (e.kind !== "tool" || !root) return;
    for (const key of PATH_KEYS) {
      const p = e.input?.[key];
      if (typeof p !== "string" || !path.isAbsolute(p)) continue;
      const rel = path.relative(root, path.resolve(p));
      if (rel.startsWith("..") || path.isAbsolute(rel)) out.push({ index, path: p });
    }
  });
  return out;
}

// The snapshot without the entries at `indexes` (the person chose to leave
// them out), its flags worked out again.
export function dropEntries(snapshot, indexes) {
  const drop = new Set(indexes);
  const entries = snapshot.entries.filter((_, i) => !drop.has(i));
  const kept = new Map();
  snapshot.entries.forEach((e, i) => {
    if (!drop.has(i)) kept.set(e, kept.size);
  });
  const outside = snapshot.outside.filter((o) => !drop.has(o.index)).map((o) => ({ ...o, index: kept.get(snapshot.entries[o.index]) }));
  return { ...snapshot, entries, outside };
}
