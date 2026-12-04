// (Stage 8.8w2, D432) What the first screen takes of pip.ts (its registrations and the names the page's eager modules
// read), apart, so the bundle's main chunk does not hold the rest of pip.ts (a chunk takes a module whole); pip.ts
// imports these back and exports them as before.
import { registerCommand } from "./core-composer";
import { itemKeys } from "./core-tools";
import { registerShortcut } from "./core-ui";
import { cleanQuotes, quoteCut } from "./quote-reply";

/** The most rows the panel shows (the newest). */
export const PIP_ROWS = 80;
/** A report's statuses (src/pip.ts PIP_REPORT_STATUSES); anything else reads as answered. */
const PIP_REPORT_STATUSES = ["answered", "finished", "stopped", "failed", "gone"];
const ID = /^\d{1,15}$/;
export const PIP_MAX_IMAGES = 4;
/** src/upload.ts STORED_NAME: a stored upload's name. */
const STORED = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
export const str = (x: any) => (typeof x === "string" ? x : "");
/**
 * PiP's state (a session's full state from its stream) as the panel's rows, oldest first, each with a stable `key`
 * (lib.js itemKeys, so a refill keeps the nodes): { kind: "user", text, queued, mode, via, scheduled, attachments (how
 * many), images ([{ name, display }]: its images, Stage 3.5f), at? }, { kind: "answer", text, live, at? }, { kind: "steps", count, name (the last call's tool), running,
 * failed } for each run of tool calls (keyed by its first call), { kind: "report", reports: [{ sessionId, title,
 * status }], text }, { kind: "note", text, code, params }, and { kind: "working", compacting } while it works (before
 * the queued messages, as in the main log). Thinking is left out. Only the last `max` rows. `at` (Stage 3.4q): the
 * item's time when it has one (a number; a queued message has none), for the panel's message times.
 * `more(item, key, at)` (Stage 5.8s, D320: the preview of a subagent's session, app.d/peek.js): an item of another type
 * than those above may become a row of its own (returned; undefined: as before, a note when it has text). PiP gives none.
 */
export function pipRows(state: any, max = PIP_ROWS, more?: any) {
  const items = state && Array.isArray(state.items) ? state.items.filter((it: any) => it && typeof it === "object") : [];
  const keys = itemKeys(items), rows: any = [];
  let steps: any = null, row;
  items.forEach((it: any, i: any) => {
    const key = keys[i], at = typeof it.at === "number" && Number.isFinite(it.at) && !it.queued ? { at: it.at } : {};
    if (it.type === "thinking") return; // (a run of steps goes on through it)
    if (it.type === "tool" && !it.queued) {
      if (!steps) rows.push((steps = { kind: "steps", key: `s:${key}`, count: 0, name: "", running: false, failed: 0 }));
      steps.count++;
      steps.name = str(it.name);
      if (it.status === "pending" || it.status === "running") steps.running = true;
      if (it.status === "error") steps.failed++;
      return;
    }
    steps = null;
    if (it.type === "user") {
      const list = Array.isArray(it.attachments) ? it.attachments : [];
      // (Stage 3.5f) its images, for thumbnails: stored names only, at most PIP_MAX_IMAGES
      const images = list.filter((a: any) => a && a.image === true && typeof a.name === "string" && STORED.test(a.name)).slice(0, PIP_MAX_IMAGES)
        .map((a: any) => ({ name: a.name, display: str(a.display) || a.name }));
      rows.push({ kind: "user", key, text: str(it.text), queued: !!it.queued, mode: it.queued ? str(it.mode) : "", via: it.via === "pip", scheduled: !!it.scheduled, attachments: list.length, images, ...at });
    } else if (it.type === "assistant") {
      if (str(it.text)) rows.push({ kind: "answer", key, text: it.text, live: !!it.live, ...at });
    } else if (it.type === "pip-report") {
      const reports = (Array.isArray(it.reports) ? it.reports : []).filter((r: any) => r && ID.test(String(r.sessionId)))
        .map((r: any) => ({ sessionId: String(r.sessionId), title: str(r.title), status: PIP_REPORT_STATUSES.includes(r.status) ? r.status : "answered" }));
      rows.push({ kind: "report", key, reports, text: str(it.text) });
    } else if (more && (row = more(it, key, at))) {
      rows.push(row);
    } else if (str(it.text)) {
      rows.push({ kind: "note", key, text: it.text, code: it.type === "note" ? str(it.code) : "", params: it.params && typeof it.params === "object" ? it.params : {} });
    }
  });
  if (state && (state.busy || state.compacting)) {
    const q = rows.findIndex((r: any) => r.kind === "user" && r.queued);
    rows.splice(q < 0 ? rows.length : q, 0, { kind: "working", key: "working", compacting: !!state.compacting });
  }
  return rows.slice(-Math.max(1, max));
}
/** Whether PiP's last run ended after the one this browser saw (`seen`, its endedAt) while the panel was closed. */
export const pipUnread = (pip: any, seen: any, open: any) => !open && !!pip && !pip.busy && typeof pip.endedAt === "number" && pip.endedAt > (Number(seen) || 0);
/**
 * GET /api/pip's answer read safely: { enabled, id (a session id or null while none exists), busy, endedAt? }. An
 * answer without `enabled` reads as off.
 */
export function pipInfo(body: any) {
  const b = body && typeof body === "object" ? body : {};
  const id = b.id !== undefined && ID.test(String(b.id)) ? String(b.id) : null;
  return { enabled: b.enabled === true, id, busy: !!(id && b.busy === true), ...(id && typeof b.endedAt === "number" && Number.isFinite(b.endedAt) ? { endedAt: b.endedAt } : {}) };
}
/** Whether a list of extension switches (GET /api/extensions, `event: extensions`) has PiP's on; undefined: not in it. */
export function pipSwitch(body: any) {
  const row = body && Array.isArray(body.extensions) ? body.extensions.find((e: any) => e && e.id === "pip") : undefined;
  return row && typeof row.on === "boolean" ? row.on : undefined;
}
/**
 * Is this keydown Alt+A (open or close PiP)? By e.code, like Alt+E (lib.d/files.js filesShortcut): not with AltGr,
 * Ctrl, ⌘ or Shift, not on auto-repeat or during IME composition, and on a Mac not while typing (Option+A types å).
 */
export function pipShortcut(e: any, env: any = {}) {
  if (!e || e.repeat || e.isComposing || e.keyCode === 229) return false;
  if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || env.altGraph || (env.mac && env.typing)) return false;
  return String(e.code || "") === "KeyA";
}
// ---- the window's geometry (Stage 3.6b, D126; amends D110's steps): free px, moved by its head and resized from its
// edges (web/features/pip); web/features/pip/pip.css reads them as custom properties from the panel's own adopted stylesheets, written
// only from pipGeoCss's text (integers, never other text: no inline style under the CSP). A geometry: { w?, h? } docked
// (the bottom-right place of 3.3i / 3.4n) or { w?, h?, x, y, ax: "l"|"r", ay: "t"|"b" } floating (px from that corner).
export const PIP_GEO = Object.freeze({ minW: 320, minH: 360, defW: 400, defH: 600, max: 8192, gap: 8, topbar: 48, key: 20, slop: 4, dockSlop: 24 });
/** An integer clamped to [lo, PIP_GEO.max]; anything else undefined. */
const pipGeoInt = (v: any, lo: any) => (Number.isInteger(v) ? Math.max(lo, Math.min(PIP_GEO.max, v)) : undefined);
/** A geometry from an object, field by field (never merged: a parsed "__proto__" stays out): sizes clamped, the place
 *  only when all four of x, y, ax, ay are good (else docked). Not an object: {}. */
function pipGeoClean(o: any) {
  const g: any = {};
  if (!o || typeof o !== "object" || Array.isArray(o)) return g;
  const w = pipGeoInt(o.w, PIP_GEO.minW), h = pipGeoInt(o.h, PIP_GEO.minH);
  const x = pipGeoInt(o.x, 0), y = pipGeoInt(o.y, 0), ax = o.ax, ay = o.ay;
  if (w !== undefined) g.w = w;
  if (h !== undefined) g.h = h;
  if (x !== undefined && y !== undefined && (ax === "l" || ax === "r") && (ay === "t" || ay === "b")) {
    g.x = x;
    g.y = y;
    g.ax = ax;
    g.ay = ay;
  }
  return g;
}
/** JSON text to a plain object (not an array), else null. */
function pipGeoParse(raw: any) {
  let v = null;
  try { v = typeof raw === "string" ? JSON.parse(raw) : null; } catch { v = null; }
  return v && typeof v === "object" && !Array.isArray(v) ? v : null;
}
/**
 * The stored geometry (localStorage piayn.pip.geo) read safely. Without one, 3.4n's stepped size (`legacy`:
 * piayn.pip.size {"w":k,"h":k}) in px: width 320 + 40k (k 0..10), height 360 + 40k (k 0..15). Anything else: {}.
 */
export function pipGeoRead(raw: any, legacy: any) {
  const o = pipGeoParse(raw);
  if (o) return pipGeoClean(o);
  const s = pipGeoParse(legacy), g: any = {};
  if (!s) return g;
  if (Number.isInteger(s.w)) g.w = PIP_GEO.minW + 40 * Math.max(0, Math.min(10, s.w));
  if (Number.isInteger(s.h)) g.h = PIP_GEO.minH + 40 * Math.max(0, Math.min(15, s.h));
  return g;
}
/** The text to store (keys w, h, x, y, ax, ay in that order; the default size left out), or null (the key goes). */
export function pipGeoText(geo: any) {
  const g: any = pipGeoClean(geo), out: any = {};
  if (g.w !== undefined && g.w !== PIP_GEO.defW) out.w = g.w;
  if (g.h !== undefined && g.h !== PIP_GEO.defH) out.h = g.h;
  if (g.ax) {
    out.x = g.x;
    out.y = g.y;
    out.ax = g.ax;
    out.ay = g.ay;
  }
  return Object.keys(out).length ? JSON.stringify(out) : null;
}
/**
 * (Stage 5.0u, #17, D271) A stored quote (JSON) read safely: pipQuoteItem of it, else null. Since Stage 5.6n the old
 * one-quote store (this tab's sessionStorage piayn.pip.quote) is read only to move it into the list.
 */
export function pipQuoteRead(raw: any) {
  let v = null;
  try { v = typeof raw === "string" ? JSON.parse(raw) : null; } catch { v = null; }
  return pipQuoteItem(v);
}
/**
 * (Stage 5.6n, D296) One quote of PiP's list read safely: { sid (1-15 digits, no leading 0), title (one line, 200 at
 * most), text (lib.d/quote-reply.js quoteCut: trimmed, 1500 at most, not blank) }, else null.
 */
export function pipQuoteItem(v: any) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const sid = v.sid, text = typeof v.text === "string" ? quoteCut(v.text) : "";
  if (typeof sid !== "string" || !/^[1-9]\d{0,14}$/.test(sid) || !text) return null;
  return { sid, title: typeof v.title === "string" ? v.title.replace(/\s+/g, " ").trim().slice(0, 200) : "", text };
}
/**
 * (Stage 5.6n, D296) PiP's quotes: one list in localStorage piayn.pip.quotes ([{sid, title, text}], QUOTES_MAX), kept
 * across reloads and tabs as the composer's per session (piayn.quotes.<id>; not that prefix: pruneDrafts would drop
 * it). The same passage of the same session once (pipQuoteKey); the list helpers are quote-reply's with that key.
 */
export const PIP_QUOTES_KEY = "piayn.pip.quotes";
/** (Stage 5.0u) The one quote a tab kept before (sessionStorage), moved into the list once (pipQuotesMigrate). */
export const PIP_OLD_QUOTE_KEY = "piayn.pip.quote";
export const pipQuoteKey = (q: any) => (q && typeof q.sid === "string" && typeof q.text === "string" && q.text ? `${q.sid}\n${q.text}` : "");
const pipQuotesClean = (list: any) => cleanQuotes((Array.isArray(list) ? list : []).map(pipQuoteItem).filter(Boolean), pipQuoteKey);
/** PiP's quotes from `storage` ([] when none, unreadable or broken; bad items left out). */
export function readPipQuotes(storage: any) {
  try { return pipQuotesClean(JSON.parse((storage && storage.getItem(PIP_QUOTES_KEY)) || "[]")); } catch { return []; }
}
/** Stores them (an empty list removes the key). false: storage refused it. */
export function writePipQuotes(storage: any, list: any) {
  try {
    if (!storage) return false;
    const c = pipQuotesClean(list);
    if (c.length) storage.setItem(PIP_QUOTES_KEY, JSON.stringify(c)); else storage.removeItem(PIP_QUOTES_KEY);
    return true;
  } catch { return false; }
}
/** The old stored quote (its raw value) in front of `list`: { list, moved } (not a quote: the list as it is, moved false). */
export function pipQuotesMigrate(raw: any, list: any) {
  const q = pipQuoteRead(raw);
  return q ? { list: pipQuotesClean([q, ...(Array.isArray(list) ? list : [])]), moved: true } : { list: pipQuotesClean(list), moved: false };
}

let registered = false;
/** (Stage 8.8v, D433) What this module registers in core's registries (once per module copy): install calls it, and the page
 * (web/core/lib-setup.ts) without the export object. */
export function register(): void {
  if (registered) return;
  registered = true;
  registerShortcut("keys.general", "Alt A", "keys.pip");
  registerCommand({ name: "pip", args: true }); // its runner: the legacy command("pip", …) in web/features/pip/index.ts (no session needed)
}

/** (Stage 8.8w2) index.ts's install: the registrations (pip.ts's install puts the names on the object). */
export function install(_root: any): void {
  register();
}
