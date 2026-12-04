// Design mode's canvas, the pure part (Stage 4.0b, D189; the spec: the Notion design doc of D189 §4, §6): the device
// sizes and how a frame fits the board, the chat / canvas split, the design picker's rows, a version's line, the name of
// an Archify card's diagram, the request error codes and /design-open. web/features/design draws the canvas; the
// server is src/features/design.ts.
import type { LibRoot } from "./core";
import { registerCommand, registerErrors } from "./core";
let root = (typeof window !== "undefined" ? window : globalThis) as unknown as LibRoot;
const I18N = () => root.PiaynI18n;
const t = (key: any, params?: any) => (I18N() ? I18N().t(key, params) : key);

/** The device sizes (CSS px): the size seg's choices besides "fit" (the board's own size). */
export const DESIGN_SIZES: any = Object.freeze({ phone: Object.freeze([390, 844]), tablet: Object.freeze([820, 1180]), desktop: Object.freeze([1280, 800]) });
/** The seg's choices: under 900 px no desktop (it shows only scaled to fit there: "fit"). */
export const designSizeKeys = (narrow: any) => (narrow ? ["phone", "tablet", "fit"] : ["phone", "tablet", "desktop", "fit"]);
/** A stored size choice, or the default (fit under 900 px, phone above). */
export function designSizeChoice(v: any, narrow: any) {
  return designSizeKeys(narrow).includes(v) ? v : narrow ? "fit" : "phone";
}
/** The chat column's share in % (the split; the CSS has one rule per whole percent). */
export const DESIGN_SPLIT = Object.freeze({ min: 25, max: 75, def: 38, key: 2 });
/** A stored or dragged split: an integer percent in [min, max]; anything else the default. */
export function designSplit(v: any) {
  const n = typeof v === "string" && /^\d{1,3}$/.test(v) ? Number(v) : v;
  return Number.isInteger(n) ? Math.max(DESIGN_SPLIT.min, Math.min(DESIGN_SPLIT.max, n)) : DESIGN_SPLIT.def;
}
/** The split for a pointer at clientX over the main column [left, left + width). */
export function designSplitAt(x: any, left: any, width: any) {
  if (!(width > 0) || !Number.isFinite(x) || !Number.isFinite(left)) return DESIGN_SPLIT.def;
  return designSplit(Math.round(((x - left) / width) * 100));
}
/** A key on the grip: the new split, "reset", or null (not ours). */
export function designSplitKey(e: any, now: any) {
  if (!e || e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return null;
  if (e.key === "ArrowLeft") return designSplit(now - DESIGN_SPLIT.key);
  if (e.key === "ArrowRight") return designSplit(now + DESIGN_SPLIT.key);
  if (e.key === "Home") return "reset";
  return null;
}
/** The CSS's scale steps: whole percents from 10 to 100. */
export const DESIGN_SCALE_MIN = 10;
/** The board's padding around a frame (px) and the room over it for the frame's label. */
const DESIGN_PAD = 16, DESIGN_LABEL = 22;
/**
 * How a frame of size `key` shows on a board of `board` {w, h} (its inner size, px): {w, h, scale, short}.
 * A device frame is the device's width, scaled down to the board's width (a whole percent, at most 100, at least 10);
 * its height is the device's, or what the board shows at that scale when it is taller (the page scrolls inside:
 * short true). "fit" is the board itself at 100 %.
 */
export function designFit(key: any, board: any) {
  const bw = Math.max(0, Math.floor(Number(board && board.w) || 0) - 2 * DESIGN_PAD);
  const bh = Math.max(0, Math.floor(Number(board && board.h) || 0) - 2 * DESIGN_PAD - DESIGN_LABEL);
  if (!Object.prototype.hasOwnProperty.call(DESIGN_SIZES, key)) return { w: Math.max(200, bw), h: Math.max(200, bh), scale: 100, short: false };
  const [w, h] = DESIGN_SIZES[key];
  const scale = bw > 0 ? Math.max(DESIGN_SCALE_MIN, Math.min(100, Math.floor((bw / w) * 100))) : 100;
  const room = bh > 0 ? Math.floor(bh / (scale / 100)) : h;
  return { w, h: Math.max(200, Math.min(h, room)), scale, short: room < h };
}
/** The page route of a version. */
export const designPageUrl = (sid: any, did: any, n: any) => `/api/sessions/${encodeURIComponent(sid)}/design/${encodeURIComponent(did)}/v/${Number(n)}/page`;
export const designListUrl = (sid: any) => `/api/sessions/${encodeURIComponent(sid)}/design`;
/** A design name (src/design/limits.ts DESIGN_NAME). */
export const DESIGN_NAME_RE = /^[a-z0-9][a-z0-9._-]{0,99}$/;
/**
 * The design a request names in `list` (GET …/design's designs): {design: id} that id; {name} an HTML design of that
 * name, else an Archify one; nothing: the newest change (the list's first). undefined when the list has none.
 */
export function designFind(list: any, want: any) {
  const ds = Array.isArray(list) ? list : [];
  const w = want && typeof want === "object" ? want : {};
  if (typeof w.design === "string") return ds.find((d) => d.id === w.design);
  if (typeof w.name === "string" && w.name) return ds.find((d) => d.id === `h-${w.name}`) || ds.find((d) => d.id === `a-${w.name}`);
  return ds[0];
}
/** The newest version's number of a design (0 without any). */
export const designNewest = (d: any) => (d && Array.isArray(d.versions) && d.versions.length ? Number(d.versions[d.versions.length - 1].n) || 0 : 0);
/** The diagram of an Archify card (item.archify.artifact ".../<name>/<name>.html"): its name, or "". */
export function designArchifyName(artifact: any) {
  if (typeof artifact !== "string") return "";
  const m = /\/([a-z0-9][a-z0-9._-]{0,99})\/([a-z0-9][a-z0-9._-]{0,99})\.html$/.exec(artifact);
  return m && m[1] === m[2] && !m[1].includes("..") ? m[1] : "";
}
/** A local clock time ("14:05"), with the date when it is not today. */
export function designTime(at: any, now: any) {
  const d = new Date(Number(at) || 0), n = new Date(Number(now) || Date.now());
  const p2 = (x: any) => String(x).padStart(2, "0");
  const hm = `${p2(d.getHours())}:${p2(d.getMinutes())}`;
  return d.toDateString() === n.toDateString() ? hm : `${d.getMonth() + 1}/${d.getDate()} ${hm}`;
}
const ORIGINS = ["pi", "edit", "restore", "import"];
/** Who made a version: "Pi", "Edit", "Restore", "Import". */
export const designOrigin = (v: any) => t(`design.origin.${v && ORIGINS.includes(v.origin) ? v.origin : "pi"}`);
/** A version's check mark: {status: pass | fail | skipped, text} or null (never checked). */
export function designCheck(v: any) {
  const s = v && v.check && v.check.status;
  return s === "pass" || s === "fail" || s === "skipped" ? { status: s, text: t(`design.check.${s}`) } : null;
}
/** A version's line: "v2 · 10:41 · Pi" (with "← v1" when it came from another version). */
export function designVersionLine(v: any, now: any) {
  if (!v) return "";
  const parts = [`v${Number(v.n) || 0}`, designTime(v.at, now), designOrigin(v)];
  if (Number.isInteger(v.from)) parts.push(t("design.fromVersion", { n: v.from }));
  return parts.join(" · ");
}
/** The picker's rows: [{value, label, hint, icon}] in the list's order (newest change first). */
export function designOptions(list: any) {
  return (Array.isArray(list) ? list : []).map((d) => ({
    value: d.id,
    label: typeof d.title === "string" && d.title ? d.title : d.name,
    hint: `${t(d.source === "archify" ? "design.src.archify" : "design.src.html")} · v${designNewest(d)}`,
    icon: d.source === "archify" ? "git-branch" : "code",
  }));
}

// ---- the bridge (Stage 4.0c; spec §8): what the page's inspector sends, checked field by field into a new object
// (src/design/target.ts checkTarget is the server's copy of the target's rules); anything else: null (dropped quietly).
const DESIGN_KINDS = ["pid", "node", "edge", "block", "selector"];
const DESIGN_ID = /^[A-Za-z0-9_.:-]{1,100}$/;
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;
const unit = (v: any) => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : undefined);
const fin = (v: any) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
/** A comment's target from the page (or a stored comment): a new object, or null. */
export function checkDesignTarget(o: any) {
  if (!o || typeof o !== "object" || Array.isArray(o)) return null;
  if (typeof o.kind !== "string" || !DESIGN_KINDS.includes(o.kind)) return null;
  if (typeof o.tag !== "string" || !/^[a-z][a-z0-9-]{0,30}$/.test(o.tag)) return null;
  const at = o.at && typeof o.at === "object" ? o.at : null;
  const x = at ? unit(at.x) : undefined, y = at ? unit(at.y) : undefined;
  if (x === undefined || y === undefined) return null;
  const out: any = { kind: o.kind, tag: o.tag, text: typeof o.text === "string" ? o.text.replace(CONTROL, " ").slice(0, 200) : "", at: { x, y } };
  if (o.kind === "selector") {
    if (typeof o.selector !== "string" || !o.selector || o.selector.length > 300 || /[\u0000-\u001f\u007f]/.test(o.selector)) return null;
    out.selector = o.selector;
  } else {
    if (typeof o.id !== "string" || !DESIGN_ID.test(o.id)) return null;
    out.id = o.id;
  }
  return out;
}
const idList = (v: any) => (Array.isArray(v) && v.length <= 2000 && v.every((x) => typeof x === "string" && DESIGN_ID.test(x)) ? v.slice() : null);
/** A message from the page's port: ready / picked / edited, rebuilt from its known fields; null otherwise. */
export function checkDesignMessage(d: any) {
  if (!d || typeof d !== "object" || Array.isArray(d)) return null;
  if (d.type === "piayn-design-ready") {
    const ids = d.ids && typeof d.ids === "object" ? d.ids : null;
    if (!ids) return null;
    const out: Record<string, any> = {};
    for (const k of ["pid", "node", "edge", "block"]) { const l = idList(ids[k] === undefined ? [] : ids[k]); if (!l) return null; out[k] = l; }
    const w = d.size && fin(d.size.w), h = d.size && fin(d.size.h);
    return { type: d.type, ids: out, size: { w: w === undefined ? 0 : w, h: h === undefined ? 0 : h } };
  }
  if (d.type === "piayn-design-picked") {
    const target = checkDesignTarget(d.target), r = d.rect && typeof d.rect === "object" ? d.rect : null;
    if (!target || !r) return null;
    const rect = { x: fin(r.x), y: fin(r.y), w: fin(r.w), h: fin(r.h) };
    if (Object.values(rect).some((v) => v === undefined)) return null;
    return { type: d.type, target, rect };
  }
  if (d.type === "piayn-design-edited") {
    const target = checkDesignTarget(d.target);
    const max = target && (target.kind === "node" || target.kind === "edge") ? 200 : 2000;
    const ok = (v: any) => typeof v === "string" && v.length <= max && !/[\u0000-\u0008\u000b-\u001f\u007f]/.test(v);
    if (!target || !ok(d.before) || !ok(d.after)) return null;
    return { type: d.type, target, before: d.before, after: d.after };
  }
  return null;
}
/**
 * The design's comments as numbered pins on version `n`: every comment of design `did` (oldest first, numbered 1…, the
 * same number on every version), `here` when it shows on this version: made on it, or made on an earlier one on an
 * element with an id the page still has (`ids`: the rendered page's, from ready; null: not known yet, so kept). A
 * selector's comment stays on its own version (Q5).
 */
export function designPins(comments: any, did: any, n: any, ids: any) {
  const mine = (Array.isArray(comments) ? comments : []).filter((c) => c && c.design === did).sort((a, b) => Number(a.id) - Number(b.id));
  return mine.map((c, i) => {
    const t = c.target || {};
    const later = Number(c.version) < Number(n) && t.kind !== "selector" && (!ids || (Array.isArray(ids[t.kind]) && ids[t.kind].includes(t.id)));
    return { n: i + 1, c, here: Number(c.version) === Number(n) || later };
  });
}
/** What the inspector gets for the pins of designPins' `here` rows. */
export const designPinMsg = (rows: any) => ({ type: "piayn-design-pins", pins: rows.filter((r: any) => r.here).slice(0, 500).map((r: any) => ({ n: r.n, kind: r.c.target.kind, ...(r.c.target.id ? { id: r.c.target.id } : {}), ...(r.c.target.selector ? { selector: r.c.target.selector } : {}), at: r.c.target.at, resolved: !!r.c.resolved })) });
/** A target's short label: [id] or the tag (an element without an id). */
export const designTargetLabel = (t: any) => (t && t.id ? `${t.tag} [${t.id}]` : t ? t.tag : "");
/**
 * The text "Send to Pi" puts in the composer (pi-pocket followUpText): a first line that never starts with "/" or "!"
 * (the composer would read a command), the numbered comments with their element's id ([hero-title]) and the person's
 * text on one line, then a fenced JSON block with the targets (the page's own words go only in there), its fence
 * longer than any run of backticks inside.
 */
export function designSendText(d: any, n: any, rows: any) {
  const name = d && typeof d.name === "string" ? d.name : "";
  const head = t("design.send.head", { name, n, count: rows.length }).replace(/^[/!]+/, "");
  const lines = rows.map((r: any) => `${r.n}. [${r.c.target.id || r.c.target.tag}] "${String(r.c.text).replace(/\s+/g, " ").trim()}"`);
  const json = JSON.stringify({ design: d && d.id, version: n, comments: rows.map((r: any) => ({ n: r.n, target: r.c.target })) }, null, 2);
  const runs = (json.match(/`+/g) || []).map((x) => x.length);
  const fence = "`".repeat(Math.max(3, ...runs.map((x) => x + 1)));
  return `${head}\n${lines.join("\n")}\n\n${fence}json\n${json}\n${fence}`;
}

// ---- compare (Stage 4.0d): what changed between two versions, as rows {key, before?, after?} (before only: gone;
// after only: new), in the order of the newer one, then the gone ones.
/** Two {key: text} maps' changes. */
export function designTextDiff(a: any, b: any) {
  const A = a && typeof a === "object" ? a : {}, B = b && typeof b === "object" ? b : {};
  const own = (o: any, k: any) => Object.prototype.hasOwnProperty.call(o, k);
  const rows = [];
  for (const k of Object.keys(B)) {
    if (!own(A, k)) rows.push({ key: k, after: String(B[k]) });
    else if (String(A[k]) !== String(B[k])) rows.push({ key: k, before: String(A[k]), after: String(B[k]) });
  }
  for (const k of Object.keys(A)) if (!own(B, k)) rows.push({ key: k, before: String(A[k]) });
  return rows;
}
const LABEL_FIELDS = ["label", "title", "name", "note"];
/**
 * An Archify candidate's labels ({path: text}): meta.title, and in every top-level array of objects (components,
 * nodes, edges, flows, messages, …) each element's label / title / name / note, keyed "<array>[<id or index>].<field>".
 */
export function designLabels(c: any) {
  const out: Record<string, any> = {};
  if (!c || typeof c !== "object" || Array.isArray(c)) return out;
  if (c.meta && typeof c.meta === "object" && typeof c.meta.title === "string") out["meta.title"] = c.meta.title;
  for (const key of Object.keys(c)) {
    const arr = c[key];
    if (!Array.isArray(arr) || key === "__proto__") continue;
    arr.slice(0, 2000).forEach((x, i) => {
      if (!x || typeof x !== "object") return;
      const id = typeof x.id === "string" || typeof x.id === "number" ? String(x.id) : String(i);
      for (const f of LABEL_FIELDS) if (typeof x[f] === "string") out[`${key}[${id}].${f}`] = x[f];
    });
  }
  return out;
}
export const designLabelDiff = (a: any, b: any) => designTextDiff(designLabels(a), designLabels(b));

let registered = false;
/** (Stage 8.8v, D433) What this module registers in core's registries (once per module copy): install calls it, and the page
 * (web/core/lib-setup.ts) without the export object. */
export function register(): void {
  if (registered) return;
  registered = true;
  registerErrors({
    design_off: "design.err.off", design_full: "design.err.full", no_such_design: "design.err.noSuch", bad_design: "design.err.bad",
    bad_design_name: "design.err.badName", not_a_frame: "design.err.notFrame", secret_in_file: "design.err.secret",
    bad_target: "design.err.badTarget", bad_comment: "design.err.badComment", no_such_comment: "design.err.noComment",
    gate_failed: "design.err.gateFailed", restore_unavailable: "design.err.restoreUnavailable",
    bad_edit: "design.err.badEdit", edit_conflict: "design.err.editConflict", edit_unavailable: "design.err.editUnavailable",
  });
  registerCommand({ name: "design-open", args: true, session: true }); // its runner: web/features/design/index.ts
}

export function install(r: any): void {
  root = r;
  const api = root.PiaynLib;
  register();
  Object.assign(api, {
    DESIGN_SIZES, DESIGN_SPLIT, DESIGN_SCALE_MIN, designSizeKeys, designSizeChoice, designSplit, designSplitAt, designSplitKey, designFit,
    designPageUrl, designListUrl, designFind, designNewest, designArchifyName, designTime, designOrigin, designCheck, designVersionLine, designOptions,
    DESIGN_NAME_RE, checkDesignTarget, checkDesignMessage, designPins, designPinMsg, designTargetLabel, designSendText, designTextDiff, designLabels, designLabelDiff,
  });
}
