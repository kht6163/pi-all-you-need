// Find in session (Stage 8.6i; was app.d/find.js, Stage 2.5i; adapted from pi-pocket (MIT) web/sheets/find.js
// FindSheet): Ctrl+F / ⌘F (or the session ⋯ menu, the launcher) opens #find under the top bar. The server searches the
// session's whole stored history (GET /api/sessions/:id/search, masked snippets, newest first, at most 100), so matches
// in earlier history and in folded cards are found too; the arrows (Enter older, Shift+Enter newer) go to a match: its
// item in the log (data-eid / data-itype, lib findTarget), loading earlier history page by page until it is there (at
// most FIND_PAGES), its folded group and cards opened, outlined (data-find) and scrolled to. Every hit in the log's text
// is marked with the CSS Custom Highlight API (no node of the log changes; repainted when the log does), where the
// browser has it. The log is still app.js's (8.6 T1): its folds are opened through the bridge (groupReveal, groupUnfold,
// setUserFold, showFullOutput, landLog, loadEarlier).
import { api } from "../../core/api.ts";
import { type ApiError } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";
import { pageStores } from "../../core/stores.ts";
import { find, sync, view, now } from "./store.ts";
import { page } from "../../core/page-ref.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { oldestEntryId } from "../../lib/core-sessions.ts";
import { findNeedle, findRanges, findStep } from "../../lib/core-ui.ts";
import { findNode, plugLogic } from "./late.ts";
// (Stage 10.9c) A lazy chunk: ./late.ts (first chunk) holds Ctrl+F, findShows and findNode and calls what is here.

export const FIND_PAGES = 25, FIND_PAINT_MAX = 2000, FIND_DEBOUNCE = 250;

const $ = (id: string) => document.getElementById(id);
const session = () => pageStores().session.getState();
const current = () => session().sid;
const box = () => $("find-q") as HTMLInputElement | null;
const log = () => $("log");

let observer: MutationObserver | null = null, paintQueued = false;

/** Opens the bar (again: its box focused and selected; a reopened bar with text searches again: new messages since). */
export function openFind(): void {
  if (!current() || pageStores().ui.getState().page === "settings") return;
  page.closeOverlays("open:menu");
  if (document.body.classList.contains("drawer-open")) page.setDrawer(false); // (a phone: the menu is in the drawer, over the bar)
  const reopen = view.getState().open;
  now(() => view.setState((s) => ({ open: true, opened: s.opened + 1 })));
  const lg = log();
  if (!observer && lg && typeof MutationObserver === "function") {
    observer = new MutationObserver(queuePaint);
    observer.observe(lg, { childList: true, subtree: true, characterData: true });
  }
  const q = box();
  if (!reopen && q && q.value.trim()) void runFind(false); else sync();
}

/** Closes the bar (closed: only the state is cleared); `refocus`: the composer's box gets the focus. */
export function closeFind(refocus = false): void {
  if (find.timer) clearTimeout(find.timer);
  Object.assign(find, { sid: null, matches: [], total: 0, i: -1, seq: find.seq + 1, loading: false, error: "", q: "", timer: 0 });
  if (observer) { observer.disconnect(); observer = null; }
  const lg = log();
  if (lg) for (const n of lg.querySelectorAll<HTMLElement>("[data-find]")) delete n.dataset.find;
  const hl = (globalThis as { CSS?: { highlights?: Map<string, unknown> } }).CSS?.highlights;
  if (hl) { hl.delete("piayn-find"); hl.delete("piayn-find-current"); }
  if (!view.getState().open) { sync(); return; }
  now(() => view.setState((s) => ({ open: false, rev: s.rev + 1, notShown: false })));
  if (refocus) ($("text") as HTMLElement | null)?.focus({ preventScroll: true });
}

/** Search the open session for the box's text; then show the newest match if it is in the log (`load`: else load it). */
export async function runFind(load: boolean): Promise<void> {
  if (find.timer) clearTimeout(find.timer);
  find.timer = 0;
  const q = (box()?.value ?? "").trim(), sid = current(), seq = ++find.seq;
  find.sid = sid;
  if (!q || !sid) { Object.assign(find, { q: "", matches: [], total: 0, i: -1, loading: false, error: "" }); sync(); return; }
  find.loading = true; find.error = "";
  sync();
  let r: { matches?: unknown; total?: unknown };
  try { r = await api(`/api/sessions/${sid}/search?q=${encodeURIComponent(q)}`) as typeof r; } catch (err) {
    if (seq !== find.seq) return;
    const e = err as ApiError;
    Object.assign(find, { q, matches: [], total: 0, i: -1, loading: false, error: t("find.failed", { error: requestErrorText(e.code, e.message, e.params) }) });
    sync();
    return;
  }
  if (seq !== find.seq || current() !== sid) return; // another search (or session) meanwhile
  Object.assign(find, { q, matches: Array.isArray(r.matches) ? r.matches : [], total: Number(r.total) || 0, i: -1, loading: false, error: "" });
  sync();
  if (find.matches.length) await findGo(0, load);
}

/** Show match `i`: placed in the log (`load`: loading earlier history until it is there), unfolded, outlined, in view. */
export async function findGo(i: number, load: boolean): Promise<void> {
  const m = find.matches[i], sid = current(), seq = find.seq;
  if (!m) return;
  find.i = i;
  sync();
  let node = findNode(m);
  const oldest = () => { const s = session(); return oldestEntryId([...s.earlier.items, ...(s.state ? s.state.items : [])]); };
  for (let k = 0; !node && load && k < FIND_PAGES; k++) {
    const s = session();
    const was = oldest();
    const more = s.earlier.items.length ? s.earlier.hasMore : !!(s.state && s.state.earlier);
    if (was === undefined || was <= m.entryId || !more) break;
    if (s.earlier.loading) await new Promise((r) => setTimeout(r, 120));
    else await page.loadEarlier();
    if (current() !== sid || find.seq !== seq || find.i !== i) return; // closed, searched again or moved on meanwhile
    if (!session().earlier.loading && oldest() === was) break; // (the load failed)
    node = findNode(m);
  }
  if (!node) {
    // (while typing, a match not in the log yet is not chosen: Enter loads it)
    if (!load) { find.i = -1; sync(); } else sync(true);
    return;
  }
  const lg = log()!;
  for (const n of lg.querySelectorAll<HTMLElement>("[data-find]")) if (n !== node) delete n.dataset.find;
  const el = node as HTMLElement;
  el.dataset.find = "1";
  if (el.classList.contains("msg-user")) page.setUserFold(el, true); // a folded long message (Stage 2.5n)
  // unfold what hides it: its tool-call group (kept open, as a click would), its own card, inner folds holding the hit
  page.groupUnfold(el);
  if (el.tagName === "DETAILS" && !(el as HTMLDetailsElement).open) { (el as HTMLDetailsElement).open = true; el.dataset.user = "1"; }
  const needle = findNeedle(find.q);
  // the server searched the whole output, the card shows its last 8000 characters: a hit in the clipped start loads it
  const full = el.querySelector(".tool-body > .tool-full");
  if (full && !findRanges(el.textContent, needle, 1).length) {
    await page.showFullOutput(full);
    if (current() !== sid || find.seq !== seq || find.i !== i || !el.isConnected) return;
  }
  for (const d of el.querySelectorAll("details")) if (!d.open && findRanges(d.textContent, needle, 1).length) d.open = true;
  const smooth = !matchMedia("(prefers-reduced-motion: reduce)").matches;
  const land = () => el.scrollIntoView({ block: "center", behavior: smooth ? "smooth" : "auto" }); // (on the items' real heights)
  if (page.has("landLog")) page.landLog(land); else land();
  paintFind();
}

export function queuePaint(): void {
  if (paintQueued) return;
  paintQueued = true;
  requestAnimationFrame(paintFind);
}

/** Mark every hit of the box's text in the log (the outlined item's in the current color); at most FIND_PAINT_MAX. */
export function paintFind(): void {
  paintQueued = false;
  const g = globalThis as unknown as { CSS?: { highlights?: Map<string, unknown> }; Highlight?: new (...r: Range[]) => unknown };
  const hl = g.CSS?.highlights;
  if (!hl || typeof g.Highlight !== "function") return;
  const needle = view.getState().open ? findNeedle(box()?.value) : "";
  const lg = log();
  if (!needle || !lg) { hl.delete("piayn-find"); hl.delete("piayn-find-current"); return; }
  const cur = lg.querySelector("[data-find]"), all: Range[] = [], mine: Range[] = [];
  const walk = document.createTreeWalker(lg, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode() as Text | null; n && all.length + mine.length < FIND_PAINT_MAX; n = walk.nextNode() as Text | null) {
    for (const [a, b] of findRanges(n.data, needle, FIND_PAINT_MAX - all.length - mine.length)) {
      const r = document.createRange();
      r.setStart(n, a); r.setEnd(n, b);
      (cur && cur.contains(n) ? mine : all).push(r);
    }
  }
  hl.set("piayn-find", new g.Highlight(...all));
  hl.set("piayn-find-current", new g.Highlight(...mine));
}

/** Enter / the arrows: a stale result (the box changed) is searched first, then shown; else the next one that way. */
export async function findMove(dir: number): Promise<void> {
  if (find.timer || find.q !== (box()?.value ?? "").trim()) { await runFind(true); return; }
  const i = findStep(find.i, find.matches.length, dir);
  if (i >= 0) await findGo(i, true);
}

/** The box's typing: a search once it rests (FIND_DEBOUNCE), the marks at once. */
export function typed(): void {
  if (find.timer) clearTimeout(find.timer);
  find.timer = setTimeout(() => { void runFind(false); }, FIND_DEBOUNCE);
  queuePaint();
}

plugLogic({ openFind, closeFind, findGo, findMove, typed, queuePaint }); // (Stage 10.9c: ./late.ts's moves and the bar call these from now on)
