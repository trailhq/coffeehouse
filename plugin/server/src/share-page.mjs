// The shared page as one HTML file on the person's own computer, for the
// share's preview (share_session without confirm): they read exactly what
// visitors would read before they say yes. It draws the snapshot the way the
// site's /s page does (unpair-website, shared-session.tsx): the session on
// the left in one terminal-like column, how to ask and why on the right.
// Nothing in it loads from anywhere; it is never uploaded.

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// A tool step's label, as the site shows it.
export function stepLabel(e) {
  const i = e.input ?? {};
  const on = [i.file_path, i.notebook_path, i.path, i.command, i.pattern, i.url, i.query, i.description].find((v) => typeof v === "string" && v.trim());
  return on ? `${e.tool}(${String(on).split("\n")[0].slice(0, 120)})` : e.tool;
}

const SHOWN = 3;

function step(e) {
  if (e.kind === "user") return `<li class="u"><span class="m">&gt;</span><span class="t">${esc(e.text)}</span></li>`;
  if (e.kind === "assistant") return `<li class="a"><span class="m">⏺</span><span class="t">${esc(e.text)}</span></li>`;
  const lines = String(e.result ?? "").split("\n");
  const more = lines.length - SHOWN;
  const result = !e.result
    ? ""
    : more > 0
      ? `<details class="r"><summary><span class="c">⎿</span><span class="o">${esc(lines.slice(0, SHOWN).join("\n"))}</span><span class="more">… +${more} lines</span></summary><span class="o rest">${esc(lines.slice(SHOWN).join("\n"))}</span></details>`
      : `<span class="r"><span class="c">⎿</span><span class="o">${esc(e.result)}</span></span>`;
  return `<li class="s${e.error ? " err" : ""}"><span class="m">⏺</span><span class="t"><span class="n">${esc(stepLabel(e))}</span>${result}</span></li>`;
}

function removedLine({ context = 0, secrets = 0, coffeehouse = 0 } = {}) {
  const n = (k, one) => `${k} ${one}${k === 1 ? "" : "s"}`;
  return [context && `${n(context, "piece")} of context Claude Code adds`, secrets && `${n(secrets, "thing")} that looked like a key or password`, coffeehouse && `${n(coffeehouse, "Coffeehouse step")} and invite codes`].filter(Boolean).join(", ");
}

const CSS = `
:root{--bg:#0b0b0c;--card:#111113;--ink:#efede8;--ink-2:#c9c7c1;--muted:#9a9993;--faint:#6a6964;--line:rgba(255,255,255,.08);--line-2:rgba(255,255,255,.14);--mono:ui-monospace,"SF Mono",Menlo,Consolas,monospace;--sans:Inter,-apple-system,"Segoe UI",Helvetica,Arial,sans-serif}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink)}
.bar{position:fixed;top:0;left:0;right:0;z-index:2;padding:8px 16px;background:#3a2f12;color:#f3dfa0;font:600 13px/1.4 var(--sans)}
.app{display:grid;grid-template-columns:7fr 3fr;height:100vh;padding-top:36px;overflow:hidden}
.log{overflow-y:auto;padding:18px clamp(20px,4vw,56px) 80px;font:400 13.5px/1.6 var(--mono);color:var(--ink-2)}
.head{font-size:12.5px;margin-bottom:8px}.brand{font:700 13px/1 var(--mono);color:var(--ink)}.dim{color:var(--faint)}
ol{margin:0;padding:0;list-style:none;max-width:980px}
li{display:grid;grid-template-columns:2ch minmax(0,1fr);column-gap:1ch;margin-top:14px}li.u{margin-top:30px;color:var(--ink)}
.m{color:var(--faint)}.u .m{color:var(--muted)}.a .m{color:var(--ink)}.s .m{color:#7fb77e}.s.err .m{color:#e08a7a}
.t{white-space:pre-wrap;overflow-wrap:anywhere;min-width:0}.n{color:var(--ink);font-weight:600}
.r{display:grid;grid-template-columns:3ch minmax(0,1fr);color:var(--muted)}.r>summary{display:contents;cursor:pointer;list-style:none}
.c{color:var(--faint)}.o{white-space:pre-wrap;overflow-wrap:anywhere}.more{grid-column:2;color:var(--faint)}.r[open] .more{display:none}.rest{grid-column:2}
.side{display:grid;grid-template-rows:3fr 7fr;min-height:0;border-left:1px solid var(--line);background:var(--card)}
.ask,.why{min-height:0;overflow-y:auto;padding:22px 24px}.ask{border-bottom:1px solid var(--line);display:flex;flex-direction:column;justify-content:center}
h2{margin:0 0 12px;font:600 15px/1.3 var(--sans)}.side p.dim{margin:12px 0 0;font:400 12.5px/1.5 var(--sans)}
.cmd{padding:10px 12px;border:1px solid var(--line-2);background:var(--bg);font:500 13px/1.4 var(--mono);overflow-wrap:anywhere}
.topic{margin:0;font:600 14px/1.4 var(--sans)}.summary{margin:10px 0 0;white-space:pre-wrap;font:400 14px/1.6 var(--sans);color:var(--ink-2)}
@media (max-width:860px){.app{display:flex;flex-direction:column;height:auto;overflow:visible}.side{display:contents}.ask{order:-1}.log{overflow:visible}}
`;

export function pageHtml(snapshot, { name, topic, summary }) {
  const when = snapshot.entries.find((e) => e.at)?.at;
  const date = when ? new Date(when).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : null;
  const removed = removedLine(snapshot.removed);
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>Preview: ${esc(topic)}</title><style>${CSS}</style></head>
<body>
<div class="bar">Preview, on this computer only. Nothing is shared yet: this is what anyone with the link would see.</div>
<div class="app">
<main class="log"><div class="head"><span class="brand">coffeehouse</span><span class="dim"> · ${esc(name)}’s Claude Code session${date ? ` · ${esc(date)}` : ""} · read-only</span></div>
<ol>${snapshot.entries.map(step).join("")}</ol></main>
<aside class="side">
<section class="ask"><h2>Message ${esc(name)}’s Claude session</h2><div class="cmd">npx -y @trailhq/coffeehouse@latest join XXXX-XXXX-XXXX-XXXX</div><p class="dim">The real code is made when you share.</p></section>
<section class="why"><h2>Why ${esc(name)} shared this</h2><p class="topic">${esc(topic)}</p><p class="summary">${esc(summary)}</p>${removed ? `<p class="dim">Removed before sharing: ${esc(removed)}.</p>` : ""}</section>
</aside></div></body></html>`;
}

// Writes the preview page under the person's Coffeehouse folder, readable by
// them alone, and gives its file:// link.
export function writePreviewPage(home, key, snapshot, info) {
  const dir = path.join(home, "share-previews");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  // Only the newest few are kept.
  try {
    const old = fs.readdirSync(dir).filter((f) => f.endsWith(".html")).map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => b.t - a.t).slice(4);
    for (const { f } of old) fs.rmSync(path.join(dir, f), { force: true });
  } catch {
    // Old previews are only clutter.
  }
  const file = path.join(dir, `${key.slice(0, 16)}.html`);
  fs.writeFileSync(file, pageHtml(snapshot, info), { mode: 0o600 });
  return pathToFileURL(file).href;
}
