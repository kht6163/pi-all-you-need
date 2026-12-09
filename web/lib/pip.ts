// ---- PiP (Stage 3.3i, D99; after pi-pocket (MIT) web/pip.js): the pure parts of the PiP panel in web/features/pip.
// PiP (Stage 3.3h, src/pip.ts) is one ordinary session that the panel streams beside the open one (App.auxStream "pip",
// docs/aux-streams.md); the panel draws its own short view of PiP's state, not the main log: pipRows folds the state's
// items into user bubbles, answers, one "steps" line per run of tool calls, PiP's report batches, notes and a working
// row (thinking left out, the last PIP_ROWS rows). pipRefs finds the session references (#12, [title](#12)) in PiP's
// text, which the panel turns into links; pipUnread says when the header button shows a dot; pipShortcut is Alt+A;
// PIP_GEO / pipGeoRead / pipGeoText / pipGeoCss / pipGeoDrag / pipGeoPlace / pipGeoKey are the window's geometry (Stage
// 3.6b); pipModelLabel / pipModelOptions are PiP's model chip and menu (Stage 3.4o); pipCompactCmd / pipCompactFailure /
// pipCompactNews are PiP's compaction from the panel (Stage 3.4p: "/compact" in its box, the lines its outcomes and
// failures give). Stage 3.5f (D118): PiP takes images (PIP_IMAGE_TYPES, at most PIP_MAX_IMAGES a message):
// pipImageFiles splits picked / dropped / pasted files, pipDragKind tells whether a drag may hold one, pipRows gives a
// user row its images (thumbnails).
import { filterModelRows, groupModelRows, modelKey, modelRowText } from "./core-models";
import { pipRows, PIP_MAX_IMAGES, PIP_ROWS } from "./pip-rows";
import { str, writePipQuotes, PIP_QUOTES_KEY, pipQuoteKey, pipQuoteItem, readPipQuotes, pipUnread, pipSwitch, pipShortcut, pipQuotesMigrate, pipQuoteRead, pipInfo, pipGeoText, PIP_GEO, pipGeoRead, PIP_OLD_QUOTE_KEY } from "./pip-first";
export { pipRows, PIP_MAX_IMAGES, PIP_ROWS, writePipQuotes, PIP_QUOTES_KEY, pipQuoteKey, pipQuoteItem, readPipQuotes, pipUnread, pipSwitch, pipShortcut, pipQuotesMigrate, pipQuoteRead, pipInfo, pipGeoText, PIP_GEO, pipGeoRead, PIP_OLD_QUOTE_KEY };
/** PiP's own tools (src/pip.ts), each with its label in the panel's steps line (pip.tool.<name>). */
export const PIP_TOOLS = ["sessions", "session_read", "session_start", "session_send", "session_follow", "session_stop", "session_archive", "session_schedule"];
/** The images PiP takes (Stage 3.5f; the server sniffs the bytes again: src/upload.ts imagesOnly) and how many a message. */
export const PIP_IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
/** The label key of a tool in the steps line: PiP's own tools by name, any other its name as is (null). */
export const pipToolKey = (name: any) => (PIP_TOOLS.includes(name) ? `pip.tool.${name}` : null);
/**
 * A text split at its session references: ["see ", { id: "12" }, " now"]. A reference is "#" and 1-15 digits, not
 * inside a word, a path or an entity (a#1, x/#2, &#38;) and not followed by a letter or digit; or a markdown link to
 * it, "[its title](#12)" (the form PiP's prompt and its tools' replies use, src/pip.ts; renderMarkdown leaves it as
 * text: safeHref takes only http(s)), as { id: "12", label: "its title" } (an empty label: no label).
 */
export function pipRefs(text: any) {
  const s = String(text ?? ""), out = [], re = /\[([^\]\n]{0,200})\]\(#(\d{1,15})\)|#(\d{1,15})(?![\w])/g;
  let at = 0, m;
  while ((m = re.exec(s))) {
    if (m[3] !== undefined) {
      const before = m.index > 0 ? s[m.index - 1] : "";
      if (before && /[\w#&/]/.test(before)) continue;
    }
    if (m.index > at) out.push(s.slice(at, m.index));
    const label = m[3] === undefined ? m[1].trim() : "";
    out.push(label ? { id: m[2], label } : { id: m[2] ?? m[3] });
    at = m.index + m[0].length;
  }
  if (at < s.length) out.push(s.slice(at));
  return out;
}
/**
 * The only CSS text the panel's stylesheets take, checked here (the sink: the caller is not trusted): each field read
 * once and kept only as an integer in [0, PIP_GEO.max]. `root`: the main column's room (`:root{--pip-pw:Npx}`, the
 * width), `box`: the window's values (`.pip{--pip-w:Npx;--pip-h:Npx;--pip-x:Npx;--pip-y:Npx;}`, those there are),
 * "" when none; `ax` / `ay`: the corner when the place is good (<body>'s data-pip-ax / data-pip-ay), else null.
 */
export function pipGeoCss(geo: any) {
  const o = geo && typeof geo === "object" ? geo : {};
  const n = (v: any) => (Number.isInteger(v) && v >= 0 && v <= PIP_GEO.max ? v : null);
  const w = n(o.w), h = n(o.h), x = n(o.x), y = n(o.y), ax = o.ax, ay = o.ay;
  const placed = x !== null && y !== null && (ax === "l" || ax === "r") && (ay === "t" || ay === "b");
  let box = "";
  if (w !== null) box += `--pip-w:${w}px;`;
  if (h !== null) box += `--pip-h:${h}px;`;
  if (placed) box += `--pip-x:${x}px;--pip-y:${y}px;`;
  return { root: w !== null ? `:root{--pip-pw:${w}px}` : "", box: box ? `.pip{${box}}` : "", ax: placed ? ax : null, ay: placed ? ay : null };
}
/**
 * (Stage 5.0s, #22; after pi-pocket (MIT) 83fb4e14) The docked window's lift above a grown composer, for the panel's
 * root stylesheet (the same sink as pipGeoCss): `:root{--pip-rise:Npx}` for an integer px in [0, 4000], rounded up to
 * an 8 px step (typing does not shake the window a pixel at a time); anything else "".
 */
export function pipRiseCss(px: any) {
  if (!Number.isInteger(px) || px < 0 || px > 4000) return "";
  return `:root{--pip-rise:${Math.ceil(px / 8) * 8}px}`;
}
/** A drawn rect's place: the corner nearest its centre (exactly in the middle: left / top) and the px from it. */
export function pipGeoPlace(rect: any, view: any) {
  const ax = rect.left + rect.width / 2 > view.w / 2 ? "r" : "l";
  const ay = rect.top + rect.height / 2 > view.h / 2 ? "b" : "t";
  const x = Math.max(0, Math.round(ax === "l" ? rect.left : view.w - (rect.left + rect.width)));
  const y = Math.max(0, Math.round(ay === "t" ? rect.top : view.h - (rect.top + rect.height)));
  return { x, y, ax, ay };
}
/**
 * A drag's geometry: `start` { rect (drawn at the press), geo (stored then) }, `kind` "move" or the edges it moves
 * ("n", "s", "e", "w", "ne", "nw", "se", "sw"), the pointer's (dx, dy), the screen `view` { w, h }. Kept inside the
 * screen under the top bar; at least 320 x 360 (less on a smaller screen). A move keeps the stored size (from docked:
 * the drawn one where the docked cap pressed it); a resize takes the drawn rect's new size on the axes it moves, the
 * stored one on the others, and on an axis the cap pressed (drawn smaller than stored) a drag that widens it (the pointer's
 * direction: the clamp may stop the edge) keeps the stored size.
 * Docked stays docked for its free sides (w, n, nw); anything else floats from the nearest corner.
 */
export function pipGeoDrag(start: any, kind: any, dx: any, dy: any, view: any) {
  const { minW, minH, defW, defH, gap, topbar } = PIP_GEO;
  const r = start.rect, geo = start.geo || {};
  const top0 = topbar + gap, sw = geo.w ?? defW, sh = geo.h ?? defH, docked = !geo.ax;
  const clamp = (v: any, lo: any, hi: any) => Math.max(lo, Math.min(hi, v));
  if (kind === "move") {
    const left = clamp(r.left + dx, gap, view.w - gap - r.width), top = clamp(r.top + dy, top0, view.h - gap - r.height);
    const w = docked ? Math.min(sw, Math.round(r.width)) : sw, h = docked ? Math.min(sh, Math.round(r.height)) : sh;
    return { w, h, ...pipGeoPlace({ left, top, width: r.width, height: r.height }, view) };
  }
  const minW2 = Math.min(minW, view.w - 2 * gap), minH2 = Math.min(minH, view.h - top0 - gap);
  let left = r.left, right = r.left + r.width, top = r.top, bottom = r.top + r.height;
  if (kind.includes("w")) left = clamp(left + dx, gap, right - minW2);
  if (kind.includes("e")) right = clamp(right + dx, left + minW2, view.w - gap);
  if (kind.includes("n")) top = clamp(top + dy, Math.min(top0, r.top), bottom - minH2); // (a docked top drawn above the bar's line stays)
  if (kind.includes("s")) bottom = clamp(bottom + dy, top + minH2, view.h - gap);
  // widening is the pointer's direction, not the result's: a clamped "taller" gesture on a capped axis keeps the stored size
  const keep = (widen: any, nv: any, drawn: any, stored: any) => (widen && stored > drawn ? Math.max(stored, nv) : nv);
  const w = /[ew]/.test(kind) ? keep(kind.includes("w") ? dx < 0 : dx > 0, Math.round(right - left), Math.round(r.width), sw) : sw;
  const h = /[ns]/.test(kind) ? keep(kind.includes("n") ? dy < 0 : dy > 0, Math.round(bottom - top), Math.round(r.height), sh) : sh;
  if (docked && (kind === "w" || kind === "n" || kind === "nw")) return { w, h };
  return { w, h, ...pipGeoPlace({ left, top, width: right - left, height: bottom - top }, view) };
}
/**
 * A key on the grip: an arrow moves the free edge 20 px (the side away from the corner it keeps: docked or ax "r" the
 * left edge, ax "l" the right one; ay "b" or docked the top, ay "t" the bottom) - { kind, dx, dy } for pipGeoDrag;
 * Shift+arrow moves the window 20 px ("move"); Home "reset". Anything else (another key, Alt / Ctrl / ⌘, IME
 * composition, Shift+Home) null: Esc goes on to the panel.
 */
export function pipGeoKey(e: any, geo: any) {
  if (!e || e.isComposing || e.keyCode === 229 || e.altKey || e.ctrlKey || e.metaKey) return null;
  if (e.key === "Home") return e.shiftKey ? null : "reset";
  const k = PIP_GEO.key, g = geo || {};
  let dx = 0, dy = 0;
  if (e.key === "ArrowLeft") dx = -k;
  else if (e.key === "ArrowRight") dx = k;
  else if (e.key === "ArrowUp") dy = -k;
  else if (e.key === "ArrowDown") dy = k;
  else return null;
  if (e.shiftKey) return { kind: "move", dx, dy };
  if (dx) return { kind: g.ax === "l" ? "e" : "w", dx, dy: 0 };
  return { kind: g.ay === "t" ? "s" : "n", dx: 0, dy };
}
// ---- PiP's model (Stage 3.4o, D110): the chip under PiP's box and its own menu in the panel (web/features/pip), on PiP's
// GET / POST /api/sessions/<id>/model like any session (the server keeps PiP out of code mode). The main #model-menu
// stays the open session's.
/**
 * The chip's name for PiP's model: `ref` as the stream's state has it ("provider/modelId": matched whole against the
 * rows' modelKey, never split at "/": ids may hold one) or as GET /model has it ({ provider, modelId }); its catalog
 * name when the list has it, else the id (a string: as is); nothing: "".
 */
export function pipModelLabel(ref: any, rows: any) {
  const key = typeof ref === "string" ? ref : ref && typeof ref.provider === "string" && typeof ref.modelId === "string" ? modelKey(ref.provider, ref.modelId) : "";
  if (!key) return "";
  const m = (Array.isArray(rows) ? rows : []).find((x) => x && modelKey(x.provider, x.id) === key);
  return m ? m.name || m.id : typeof ref === "string" ? ref : ref.modelId;
}
/**
 * The rows of PiP's model menu from /api/models' `rows`, GET /model's `info` ({ model, thinkingLevel, modelSet,
 * pinned }), the starred keys and the search text: { kind: "follow", key: "@follow", selected } first (not while
 * searching), then per group (lib groupModelRows: favorites first) { kind: "group", key, label } and its matching
 * models { kind: "model", key (modelKey), provider, modelId, label, sub, selected (PiP's own pick), current (the model
 * its next message uses), levels (the current reasoning model's thinking levels, else []), needsSignIn }. Everything
 * `locked` while --model pins the model.
 */
export function pipModelOptions(rows: any, info: any, favorites: any, query: any) {
  const list = Array.isArray(rows) ? rows.filter((m) => m && typeof m.provider === "string" && typeof m.id === "string") : [];
  const i = info && typeof info === "object" ? info : {};
  const locked = i.pinned === true, own = i.modelSet === true, q = String(query ?? "");
  const cur = i.model && typeof i.model.provider === "string" && typeof i.model.modelId === "string" ? modelKey(i.model.provider, i.model.modelId) : "";
  const keep = filterModelRows(list, q), out = [];
  if (!q.trim()) out.push({ kind: "follow", key: "@follow", selected: !own, locked });
  for (const g of groupModelRows(list, favorites)) {
    const ms = g.models.filter((m: any) => keep.has(modelKey(m.provider, m.id)));
    if (!ms.length) continue;
    out.push({ kind: "group", key: `g:${g.favorites ? "@favorites" : g.provider}`, label: g.label });
    for (const m of ms) {
      const key = modelKey(m.provider, m.id), txt = modelRowText(m, g.favorites);
      const levels = key === cur && m.reasoning && Array.isArray(m.thinkingLevels) && m.thinkingLevels.length > 1 ? m.thinkingLevels.map(String) : [];
      out.push({ kind: "model", key, provider: m.provider, modelId: m.id, label: txt.label, sub: txt.sub, selected: own && key === cur, current: key === cur, levels, needsSignIn: !!m.needsSignIn, locked });
    }
  }
  return out;
}
/**
 * "/compact" typed in PiP's box (Stage 3.4p): PiP's own context is compacted, not the open session's, with the rest of
 * the line as what the summary should keep: { focus } (trimmed; "" for none; its length is the server's to refuse:
 * 413 text_too_long), or null (any other text: a message to PiP). Only the whole command: "/compacts" is a message.
 */
export function pipCompactCmd(text: any) {
  const m = /^\/compact(?:\s+([\s\S]*))?$/.exec(String(text ?? "").trim());
  return m ? { focus: (m[1] || "").trim() } : null;
}
/** PiP's newest failed compaction in its state: its own summary declined (pipCompact, Stage 3.4m) or pi-durable's compactionFailure, whichever task is newer; null: none. */
export function pipCompactFailure(state: any) {
  let best = null;
  for (const f of [state && state.pipCompact, state && state.compactionFailure]) {
    if (!f || typeof f !== "object" || !Number.isSafeInteger(f.taskId)) continue;
    if (!best || f.taskId > best.taskId) best = { taskId: f.taskId, error: str(f.error) };
  }
  return best;
}
/**
 * What the panel tells about PiP's compactions when a state comes (as web/features/ctx/flows.ts watchCompaction for the open session).
 * `seen`: the newest failed task id it knows (undefined: none learned yet - this PiP's first state only learns what
 * is there: shown before, or never the panel's; null: none); only a newer task is news (an older one comes back
 * when the server restarts: its pipCompact is memory, pi-durable's compactionFailure is kept). `pending`: a manual
 * compaction of the panel's - null (none), "post" (POST /compact not answered yet: its answer tells, so no failure
 * is told or learned meanwhile, not even by the first state), "told" (answered "failed" without its task - one
 * that carries it, Stage 3.5p, sets `seen` itself: the next newer failure is its own, learned and not told again;
 * with nothing learned before, the first failure there is) or the task id of
 * one still summarizing (answered 202: its failure or its end is told). -> { seen, pending, line: null | { key, params, kind: "info" | "error" } }.
 */
export function pipCompactNews(state: any, seen: any, pending: any) {
  const f: any = pipCompactFailure(state), fid = f ? f.taskId : null;
  let line = null;
  if (typeof pending === "number") {
    if (f && fid === pending) { line = { key: "ctx.compactFailed", params: { error: f.error }, kind: "error" }; seen = fid; pending = null; }
    else if (!(state && state.compacting)) { line = { key: "ctx.compacted", params: {}, kind: "info" }; pending = null; }
  }
  if (seen === undefined) {
    // (while the panel's request runs, not even the first state learns: the failure it shows may be the request's own)
    if (pending !== "post") { seen = fid; if (pending === "told" && fid !== null) pending = null; }
  } else if (fid !== null && (seen === null || fid > seen)) { // (only a newer task: pipCompact is the server's memory, compactionFailure outlives a restart)
    if (pending === "told") pending = null;
    else if (pending !== "post") line = { key: "pip.compactAutoFailed", params: { error: f.error }, kind: "error" };
    if (pending !== "post") seen = fid;
  }
  return { seen, pending, line };
}
/** Files picked, dropped or pasted on the panel (Stage 3.5f): { images (a type PiP takes), others }. */
export function pipImageFiles(files: any) {
  const images: any = [], others: any = [];
  for (const f of Array.from<any>(files || [])) (f && PIP_IMAGE_TYPES.includes(f.type) ? images : others).push(f);
  return { images, others };
}
/**
 * A drag over the panel (Stage 3.5f): "images" when it may hold an image PiP takes (a file of such a type, or of a
 * type the browser does not tell yet: the drop sorts them), "other" when its files are all something else, null with
 * no file (text, a link). Only "images" opens the drop: a browser fires no "drop" where the effect is "none".
 */
export function pipDragKind(dt: any) {
  if (!dt) return null;
  const items = Array.from(dt.items || []).filter((i: any) => i && i.kind === "file");
  const types = items.length ? items.map((i: any) => str(i.type)) : Array.from(dt.files || []).map((f: any) => str(f && f.type));
  if (types.length) return types.some((x) => x === "" || PIP_IMAGE_TYPES.includes(x)) ? "images" : "other";
  return Array.from(dt.types || []).includes("Files") ? "images" : null;
}
/** POST /messages' about.sessions for the quotes sent: each one's session, in order (src/features/pip.ts). */
export const aboutSessions = (list: any) => (Array.isArray(list) ? list.map((q) => q.sid) : []);

export function install(root: any): void {
  const api = root.PiaynLib;
  Object.assign(api, { PIP_ROWS, PIP_TOOLS, PIP_IMAGE_TYPES, PIP_MAX_IMAGES, pipImageFiles, pipDragKind, pipToolKey, pipRows, pipRefs, pipUnread, pipInfo, pipSwitch, pipShortcut, PIP_GEO, pipGeoRead, pipGeoText, pipGeoCss, pipRiseCss, pipGeoDrag, pipGeoPlace, pipGeoKey, pipModelLabel, pipModelOptions, pipCompactCmd, pipCompactFailure, pipCompactNews, pipQuoteRead, pipQuoteItem, pipQuoteKey, PIP_QUOTES_KEY, PIP_OLD_QUOTE_KEY, readPipQuotes, writePipQuotes, pipQuotesMigrate, aboutSessions });
}
