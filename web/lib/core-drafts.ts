// (Stage 8.9a, D437) web/lib/core.ts's composer drafts, sent history and long pastes. core.ts holds the lib's window,
// the export object and the i18n lookup (t); each core-*.ts's install puts its names on PiaynLib (web/lib/index.ts,
// tests only).
import { t } from "./core";
import { STORED_NAME } from "./core-errors";
// ---- composer drafts and sent-message history (Stage 2.4e). Storage is passed in (the page gives localStorage) and
// every access is in try/catch: a private window, blocked site data or a full quota only loses the stored copy.
export const DRAFT_MAX = 50000; // characters kept per stored draft (the composer itself keeps all of it in memory)
export const SENT_KEY = "piayn.sent", SENT_MAX = 50, SENT_TEXT_MAX = 4000;
/** The localStorage key of a session's unsent composer text; no session (the new-session composer): "new". */
export function draftKey(sid: any) { return `piayn.draft.${sid ? String(sid) : "new"}`; }
export function readDraft(storage: any, sid: any) {
  try { const v = storage ? storage.getItem(draftKey(sid)) : null; return typeof v === "string" ? v : ""; } catch { return ""; }
}
/** Store (a blank text removes the key; a long one is cut at DRAFT_MAX). false: storage refused it. */
export function writeDraft(storage: any, sid: any, text: any) {
  try {
    if (!storage) return false;
    const v = String(text ?? "");
    if (!v.trim()) storage.removeItem(draftKey(sid)); else storage.setItem(draftKey(sid), v.slice(0, DRAFT_MAX));
    return true;
  } catch { return false; }
}
/**
 * Remove stored drafts (and their pastes, Stage 2.5n, kept uploads, Stage 4.6b, Ask cards' kept answers, Stage 4.9p, lib.d askStoreKey, waiting quotes, Stage 5.0t, lib.d quotesKey, and the Files tile's open folders, Stage 5.0w, piayn.files.open.<id>) of sessions not in `keepIds` (deleted elsewhere: another tab,
 * browser or the CLI, while this page was closed), so piayn.draft.* / piayn.pastes.* / piayn.attached.* keys do not pile up toward the
 * quota. The caller passes complete lists only (neither list at the server's cap). The "new" ones always stay. Returns how many were removed.
 */
export function pruneDrafts(storage: any, keepIds: any) {
  try {
    if (!storage || typeof storage.key !== "function") return 0;
    const ids = [...(keepIds || [])].filter(Boolean);
    const keep = new Set([...ids.map((id) => draftKey(id)), ...ids.map((id) => pastesKey(id)), ...ids.map((id) => attachedKey(id)), ...ids.map((id) => `piayn.ask.${id}`), ...ids.map((id) => `piayn.quotes.${id}`), ...ids.map((id) => `piayn.files.open.${id}`)]);
    keep.add(draftKey(null)); keep.add(pastesKey(null));
    const stale = [];
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (typeof k === "string" && (k.startsWith("piayn.draft.") || k.startsWith("piayn.pastes.") || k.startsWith("piayn.attached.") || k.startsWith("piayn.ask.") || k.startsWith("piayn.quotes.") || k.startsWith("piayn.files.open.")) && !keep.has(k)) stale.push(k);
    }
    for (const k of stale) storage.removeItem(k);
    return stale.length;
  } catch { return 0; }
}
/** What this browser sent (any session), oldest first: the fallback after the open session's own messages. */
export function readSent(storage: any) {
  try {
    const list = JSON.parse((storage && storage.getItem(SENT_KEY)) || "[]");
    return Array.isArray(list) ? list.filter((x) => typeof x === "string" && x.trim()) : [];
  } catch { return []; }
}
/** Remember a sent text as the newest (an identical one moves up); blank or longer than SENT_TEXT_MAX: not kept. */
export function rememberSent(storage: any, text: any) {
  const v = String(text ?? "");
  if (!v.trim() || v.length > SENT_TEXT_MAX) return;
  const list = readSent(storage).filter((x) => x !== v);
  list.push(v);
  try { storage.setItem(SENT_KEY, JSON.stringify(list.slice(-SENT_MAX))); } catch { /* the ring stays as it was */ }
}
/** ↑'s list, newest first: the session's own messages (oldest first in), then the ring's others; blanks and repeats out. */
export function historyList(sessionTexts: any, sent: any) {
  const out = [], seen = new Set();
  for (const src of [sessionTexts || [], sent || []]) {
    for (let i = src.length - 1; i >= 0; i--) {
      const v = src[i];
      if (typeof v !== "string" || !v.trim() || seen.has(v)) continue;
      seen.add(v);
      out.push(v);
    }
  }
  return out;
}
/**
 * One ↑/↓ press through `list` (newest first; adapted from pi-pocket (MIT) composer.js browseHistory). state: null
 * (not browsing) or { index, draft }. ↑ starts in an empty box or with the caret at 0 (as pi-pocket: in a long line that
 * wraps, ↑ first moves the caret up the visual rows, which a "\n" check cannot see), then goes further back from the
 * first line; ↓ on the last line comes forward and finally back to the draft. Returns
 * { state, text } (put text in the box) or null (the key is the caret's own).
 */
export function browseHistory(state: any, key: any, value: any, caret: any, list: any) {
  const v = String(value ?? ""), at = Math.max(0, Math.min(v.length, caret | 0)), n = (list || []).length;
  if (key === "ArrowUp") {
    if (state ? v.slice(0, at).includes("\n") : v && at > 0) return null;
    const index = state ? state.index + 1 : 0;
    if (index >= n) return null;
    return { state: { index, draft: state ? state.draft : v }, text: list[index] };
  }
  if (key !== "ArrowDown" || !state || v.slice(at).includes("\n")) return null;
  const index = state.index - 1;
  return index < 0 ? { state: null, text: state.draft } : { state: { index, draft: state.draft }, text: list[index] };
}
/**
 * Stage 4.6b (D213; after pi-pocket (MIT) a02496d0): a session's finished uploads, kept with its stored draft so a
 * reload keeps them (piayn.attached.<sid>; a session only: a file needs one). References only, never bytes:
 * [{name, display, size, image}], at most ATTACHED_MAX (the composer's MAX_ATTACH).
 */
export const ATTACHED_MAX = 10;
export function attachedKey(sid: any) { return `piayn.attached.${String(sid)}`; }
/** One kept reference as it may be stored: a stored upload name, a display (200 characters at most; else the name), a size. */
function attachedRef(a: any) {
  if (!a || typeof a !== "object" || typeof a.name !== "string" || !STORED_NAME.test(a.name)) return undefined;
  const display = typeof a.display === "string" && a.display && a.display.length <= 200 ? a.display : a.name;
  const size = Number(a.size);
  return { name: a.name, display, size: Number.isFinite(size) && size >= 0 ? size : 0, image: a.image === true };
}
/** A session's kept references, each checked (attachedRef; a name once); garbage, a missing key or no session: none. */
export function readAttached(storage: any, sid: any) {
  try {
    if (!storage || !sid) return [];
    const v = JSON.parse(storage.getItem(attachedKey(sid)) || "[]");
    const out = [], seen = new Set();
    for (const x of Array.isArray(v) ? v : []) {
      const r = attachedRef(x);
      if (!r || seen.has(r.name)) continue;
      seen.add(r.name);
      out.push(r);
      if (out.length >= ATTACHED_MAX) break;
    }
    return out;
  } catch { return []; }
}
/** Store a session's finished uploads (anything holding name / display / size / image; none removes the key). false: storage refused it. */
export function writeAttached(storage: any, sid: any, list: any) {
  try {
    if (!storage || !sid) return false;
    const refs = [], seen = new Set();
    for (const x of Array.isArray(list) ? list : []) {
      const r = attachedRef(x);
      if (r && !seen.has(r.name) && refs.length < ATTACHED_MAX) { seen.add(r.name); refs.push(r); }
    }
    if (!refs.length) storage.removeItem(attachedKey(sid)); else storage.setItem(attachedKey(sid), JSON.stringify(refs));
    return true;
  } catch { return false; }
}
/**
 * Of a reload's kept references, the ones to put back: not sent or queued already (a message the session's state
 * shows with that file of its own folder: a reload while it was on its way) and still stored on the server
 * (`present`: GET /uploads?names= {files: [{name, size}]}, its size taken).
 */
export function attachedBack(kept: any, items: any, present: any, sid: any) {
  const sent = new Set();
  for (const it of Array.isArray(items) ? items : []) {
    if (!it || it.type !== "user" || !Array.isArray(it.attachments)) continue;
    for (const a of it.attachments) if (a && typeof a.name === "string" && (a.owner === undefined || String(a.owner) === String(sid))) sent.add(a.name);
  }
  const there = new Map((Array.isArray(present) ? present : []).filter((f) => f && typeof f.name === "string").map((f) => [f.name, f]));
  return (Array.isArray(kept) ? kept : []).filter((a) => a && !sent.has(a.name) && there.has(a.name))
    .map((a) => ({ ...a, size: Number(there.get(a.name).size) >= 0 ? Number(there.get(a.name).size) : a.size }));
}


// ---- long pastes and long messages (Stage 2.5n; adapted from pi-pocket (MIT) composer.js expandPastes and
// transcript.js Collapsible). A paste over PASTE_LINES lines or PASTE_CHARS characters goes into the composer as a
// "[Pasted #n: 300 lines]" token; the text itself is kept per session (memory + piayn.pastes.<sid|new>) and put back
// in the token's place when the message is sent. The token is ASCII English in every UI language, so it still
// matches after a language switch (and a typed "[Pasted #n]" of a known n expands too, as in pi-pocket).
export const PASTE_LINES = 20, PASTE_CHARS = 1000;
const PASTED = /\[Pasted #(\d+)(?::[^\]\n]*)?\]/g;
/** Long enough to go in as a placeholder (a trailing newline is not a line of its own). */
export function isLongPaste(value: any) {
  const v = String(value ?? "");
  return v.length > PASTE_CHARS || v.replace(/\n$/, "").split("\n").length > PASTE_LINES;
}
/** The composer token for paste `n`: its line count, or its length when it is one long line. */
export function pasteLabel(n: any, value: any) {
  const v = String(value ?? ""), lines = v.replace(/\n$/, "").split("\n").length;
  return `[Pasted #${n}: ${lines > 1 ? `${lines} lines` : `${v.length} chars`}]`;
}
/** The next free paste number of a session's pastes ({n: text}). */
export function nextPasteId(pastes: any) {
  return Math.max(0, ...Object.keys(pastes || {}).map(Number).filter((n) => Number.isInteger(n))) + 1;
}
/** The message with each known token replaced by its paste; an unknown number stays as typed. */
export function expandPastes(text: any, pastes: any) {
  const have = pastes || {};
  return String(text ?? "").replace(PASTED, (whole, n) => (Object.hasOwn(have, n) && typeof have[n] === "string" ? have[n] : whole));
}
/** The pastes whose token is still in `text` (a deleted token drops its paste). Same object when nothing went. */
export function keptPastes(pastes: any, text: any) {
  const have = pastes || {}, keys = Object.keys(have);
  if (!keys.length) return have;
  const used = new Set([...String(text ?? "").matchAll(PASTED)].map((m) => m[1]));
  if (keys.every((k) => used.has(k))) return have;
  const out: Record<string, any> = {};
  for (const k of keys) if (used.has(k)) out[k] = have[k];
  return out;
}
/** Some token in `text` stands for a known paste (the composer's hint line). */
export function hasPastes(text: any, pastes: any) {
  const have = pastes || {};
  if (!Object.keys(have).length) return false;
  for (const m of String(text ?? "").matchAll(PASTED)) if (Object.hasOwn(have, m[1])) return true;
  return false;
}
/** The localStorage key of a session's pastes; no session: "new" (as draftKey). */
export function pastesKey(sid: any) { return `piayn.pastes.${sid ? String(sid) : "new"}`; }
export function readPastes(storage: any, sid: any) {
  try {
    const v = JSON.parse((storage && storage.getItem(pastesKey(sid))) || "{}");
    const out: Record<string, any> = {};
    if (v && typeof v === "object" && !Array.isArray(v)) for (const [k, s] of Object.entries(v)) if (/^\d+$/.test(k) && typeof s === "string") out[k] = s;
    return out;
  } catch { return {}; }
}
/** Store a session's pastes (none removes the key). false: storage refused it (the composer still has them in memory). */
export function writePastes(storage: any, sid: any, pastes: any) {
  try {
    if (!storage) return false;
    if (!Object.keys(pastes || {}).length) storage.removeItem(pastesKey(sid)); else storage.setItem(pastesKey(sid), JSON.stringify(pastes));
    return true;
  } catch { return false; }
}
/** A user message this long shows folded, with "Show more" (pi-pocket folds at 600 characters). */
export const FOLD_CHARS = 600, FOLD_LINES = 15;
export function longMessage(text: any) {
  const v = String(text ?? "");
  return v.length > FOLD_CHARS || v.split("\n").length > FOLD_LINES;
}


/**
 * The header's branch pill (Stage 2.5b): the session's git head as the server read it (state.branch, state.detached),
 * else, while the head is not known yet (no state, or one with branchPending: the server's read was still under way),
 * the branch its worktree was made on (`worktree`, its list row or /state). A state without branchPending and without
 * branch means no head (not in git, or a worktree that lost its .git): no pill, not the stale worktree branch. Returns
 * { text, title, detached } or null. A worktree session keeps the worktree wording.
 */
export function branchPill(state: any, worktree: any) {
  const own = worktree && typeof worktree.branch === "string" && worktree.branch ? worktree.branch : "";
  const live = state && typeof state.branch === "string" && state.branch ? state.branch : "";
  const text = state && !state.branchPending ? live : live || own;
  if (!text) return null;
  const detached = !!(live && state.detached);
  const title = detached ? t("worktree.detachedTitle", { sha: text }) : own ? t("worktree.pillTitle", { branch: text }) : t("worktree.branchTitle", { branch: text });
  return { text, title, detached };
}

export function install(root: any): void {
  const api = root.PiaynLib;
  Object.assign(api, { DRAFT_MAX, SENT_MAX, SENT_TEXT_MAX, draftKey, readDraft, writeDraft, pruneDrafts, readSent,
    rememberSent, historyList, browseHistory, ATTACHED_MAX, attachedKey, readAttached, writeAttached, attachedBack });
  Object.assign(api, { PASTE_LINES, PASTE_CHARS, isLongPaste, pasteLabel, nextPasteId, expandPastes, keptPastes,
    hasPastes, pastesKey, readPastes, writePastes, FOLD_CHARS, FOLD_LINES, longMessage });
  Object.assign(api, { branchPill });
}
