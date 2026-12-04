// The composer's @ mentions (Stage 8.7b; was public/app.d/mentions.js, Stage 2.4c; agent definitions above the files,
// Stage 3.9l): typing @ suggests the open session's files (its worktree or project folder, GET /api/sessions/:id/files,
// src/files.ts); lib matches the list as people type (prepareFiles, suggestFiles), so suggestions never wait on the
// network. ↑/↓ move, Enter/Tab pick, Esc closes (until that @ is gone); a tap or click picks (a click, so a finger can
// scroll the list). A pick puts @path into the text (quoted with spaces); a folder keeps the popup on its files. The
// list is fetched once per session and checked again (?since=) when a new mention starts after a few seconds; only the
// open session's list is kept. No session open: no popup, there is no folder yet. A feature's items come first (hook
// "mentionItems": web/features/agent-defs/mentions.ts). The popup's rows: MentionPopup (Popups.tsx) from the store's
// `mention`; the box's aria (expanded, active option) is set here at once, as the / popup's (./commands.ts). The composer's keys reach mentionKey after the / popup's (web/core/composer.ts keydown).
import { stores } from "../../core/store.ts";
import { legacy, pageLib } from "../../core/globals.ts";
import type { MentionItem, MentionPop } from "../../core/stores.ts";
import { close as closeCommands, update as updateCommands } from "./commands.ts";

const FILES_RECHECK_MS = 5000;
type FileList = { list: unknown[] | null; version: string | null; truncated: boolean; at: number; loading: boolean; failed: boolean };
const fileLists = new Map<string, FileList>(); // session id -> its list (the open session's only)
let closedAt: number | null = null; // the start of the mention Esc closed: it stays closed while it is typed on
let now = () => Date.now();
/** Test only: the clock. */
export function setNow(f: () => number): void { now = f; }

type Lent = {
  api?: (path: string) => Promise<any>; first?: (name: string, arg: unknown) => unknown;
  projectById?: (id: string) => { available?: boolean } | undefined; currentProjectId?: () => string;
};
const V = () => legacy() as Lent;
const box = () => document.getElementById("text") as HTMLTextAreaElement | null;
const sid = () => stores().session.getState().sid;
const get = () => stores().composer.getState().mention;
const set = (mention: MentionPop | null) => stores().composer.setState({ mention });

/** The box's aria for the popup that shows (the / one, else the @ one): which it controls, open, its picked row. Set at
 *  once (a key's next read and the e2e see it), not at the next render. */
export function syncAria(): void {
  const el = box();
  if (!el) return;
  const { cmd, mention } = stores().composer.getState();
  el.setAttribute("aria-controls", cmd ? "cmd" : "mention");
  el.setAttribute("aria-expanded", cmd || mention ? "true" : "false");
  const on = cmd ? (cmd.items.length ? `cm-${cmd.pick}` : "") : mention && mention.items.length ? `mn-${mention.pick}` : "";
  if (on) el.setAttribute("aria-activedescendant", on); else el.removeAttribute("aria-activedescendant");
}
const aria = (_pop: MentionPop | null) => syncAria();

function loadFileList(id: string) {
  const have = fileLists.get(id);
  if (have && (have.loading || now() - have.at < FILES_RECHECK_MS)) return;
  const entry: FileList = have || { list: null, version: null, truncated: false, at: 0, loading: false, failed: false };
  entry.loading = true;
  fileLists.set(id, entry);
  const since = entry.version ? `?since=${encodeURIComponent(entry.version)}` : "";
  const ask = V().api;
  if (!ask) return;
  ask(`/api/sessions/${id}/files${since}`).then((r) => {
    if (!r || !r.same) Object.assign(entry, { list: pageLib().prepareFiles(Array.isArray(r && r.files) ? r.files : []), version: (r && r.version) || null, truncated: !!(r && r.truncated) });
    entry.failed = false;
  }, () => { entry.failed = !entry.list; }).finally(() => {
    entry.loading = false; entry.at = now();
    const m = get();
    if (m && m.sid === id) update();
  });
}

/** Closes the popup (and keeps it so: closeMention's callers, another session). */
export function close(): void {
  if (!get()) return;
  set(null);
  aria(null);
}
/** Shows (or hides) the popup for the @path at the caret (the / popup first: "/name" being typed). */
export function update(): void {
  if (updateCommands()) return;
  const el = box(), id = sid();
  const m = id && el && el.selectionStart === el.selectionEnd ? pageLib().mentionAt(el.value, el.selectionStart) as MentionPop["m"] | null : null;
  if (!m) closedAt = null;
  if (!m || !id || m.start === closedAt) { close(); return; }
  const was = get(), fresh = !was || was.sid !== id || was.m.start !== m.start;
  if (fresh) loadFileList(id); // a new mention checks the list again (in the background)
  const entry = fileLists.get(id);
  const files: MentionItem[] = entry && entry.list ? pageLib().suggestFiles(entry.list, m.query) : [];
  const extra = (() => { try { const x = V().first?.("mentionItems", { sid: id, m }); return Array.isArray(x) ? x as MentionItem[] : []; } catch { return []; } })();
  const items = extra.length ? [...extra, ...files] : files;
  const same = was && !fresh && was.m.query === m.query && was.files === files && was.extra.length === extra.length && was.extra.every((x, i) => x.key === extra[i]!.key);
  const pop: MentionPop = {
    sid: id, m, items, files, extra, pick: same ? Math.min(was!.pick, Math.max(0, items.length - 1)) : 0,
    list: { loading: !entry || (entry.loading && !entry.list), failed: !!entry && entry.failed, truncated: !!entry && entry.truncated, has: !!entry && !!entry.list },
  };
  set(pop);
  aria(pop);
}
/** Puts row `i` into the box: @path (a feature's item: its own words), then the popup follows (a folder: its files). */
export function pick(i: number): void {
  const pop = get(), it = pop && pop.items[i], el = box();
  if (!pop || !it || !el) return;
  const v = el.value;
  const r = it.written
    ? { text: `${v.slice(0, pop.m.start)}${it.written} ${v.slice(pop.m.end).replace(/^[ \t]+/, "")}`, caret: pop.m.start + it.written.length + 1 }
    : pageLib().insertMention(v, pop.m, it) as { text: string; caret: number };
  el.value = r.text;
  el.focus();
  el.setSelectionRange(r.caret, r.caret);
  const c = (globalThis as { __piaynPageComposer?: { autosize(): void; sync(): void } }).__piaynPageComposer;
  c?.autosize(); c?.sync();
  close();
  update();
}
/** The composer's keys while the popup shows: true when the key was the popup's. */
export function key(e: KeyboardEvent): boolean {
  const pop = get();
  if (!pop || e.isComposing || e.keyCode === 229 || e.altKey || e.ctrlKey || e.metaKey) return false;
  const n = pop.items.length;
  if (e.key === "Escape") { e.preventDefault(); closedAt = pop.m.start; close(); return true; }
  if (!n) return false;
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    const next = { ...pop, pick: (pop.pick + (e.key === "ArrowDown" ? 1 : n - 1)) % n };
    set(next);
    aria(next);
    return true;
  }
  if ((e.key === "Enter" && !e.shiftKey) || (e.key === "Tab" && !e.shiftKey)) { e.preventDefault(); pick(pop.pick); return true; }
  return false;
}
/** Another session opened: its files, not the last one's (only the open session's list stays: a big list costs memory). */
export function opened(id: string): void {
  close();
  for (const k of [...fileLists.keys()]) if (k !== id) fileLists.delete(k);
}

// the caret moved without typing (a click, Home/End, PageUp/PageDown, the arrow keys the popup did not take)
const CARET_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"]);
/** The box's events through #form (the box is drawn after this runs; its focus out closes both popups). */
export function install(form: HTMLElement): void {
  form.addEventListener("click", (e) => { if (e.target === box()) update(); });
  form.addEventListener("keyup", (e) => { if (e.target === box() && CARET_KEYS.has(e.key)) update(); });
  form.addEventListener("focusout", (e) => {
    if (e.target !== box()) return;
    setTimeout(() => { if (document.activeElement !== box()) { close(); closeCommands(); } }, 0);
  });
  // focusing the composer of a session gets its list ready before the first @ (Stage 3.9g: not for a project that
  // cannot be used now — its host down, its folder gone: the server refuses with 409; a mention typed there still asks)
  form.addEventListener("focusin", (e) => {
    const id = sid();
    if (e.target !== box() || !id || fileLists.has(id)) return;
    const p = V().projectById?.(V().currentProjectId?.() ?? "");
    if ((p || {}).available !== false) loadFileList(id);
  });
}

/** Test only: no lists, nothing closed. */
export function resetMentions(): void { fileLists.clear(); closedAt = null; now = () => Date.now(); }
