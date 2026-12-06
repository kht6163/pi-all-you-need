// The launcher's and the shortcuts list's state (Stage 8.5h; were app.d/launcher.js `ln` and `keysOpen`, Stage 2.5u).
// The launcher: its entries collected when it opens (and on a language switch while it shows: the typed query stays),
// ranked by lib rankLauncher for the query, the picked row. The shortcuts list: open, and where it was opened from.
// Writes are drawn before they return (a caller reads the page right after, as the vanilla code did: the global keys
// open one after closing the other; the e2e reads #launcher / #keys).
import { flushSync } from "react-dom";
import { createStore } from "zustand/vanilla";
import { collect, type LaunchEntry } from "../../core/entries.ts";
import { page } from "../../core/page-ref.ts";
import { rankLauncher } from "../../lib/core-ui.ts";

export type Row = { item: LaunchEntry; hits: number[] };
export type LnState = { open: boolean; opener: Element | null; items: LaunchEntry[]; q: string; rows: Row[]; i: number; refocus: boolean };
export const ln = createStore<LnState>(() => ({ open: false, opener: null, items: [], q: "", rows: [], i: 0, refocus: false }));
export type KeysState = { open: boolean; opener: Element | null };
export const keys = createStore<KeysState>(() => ({ open: false, opener: null }));

/** (Stage 10.2c, sheet s5 .pal-h) lib's ranking, its rows by kind (the kinds in the order of their best row: the first
 *  row stays the best match) — the body draws a head before each group; Enter and the picked index are these rows'. */
const rank = (items: LaunchEntry[], q: string): Row[] => {
  const rows = (rankLauncher as (i: LaunchEntry[], q: string) => Row[])(items, q);
  return [...new Set(rows.map((r) => r.item.kind))].flatMap((k) => rows.filter((r) => r.item.kind === k));
};

/** A Mac (⌘ for Ctrl; the shortcuts' keys shown its way). */
export const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

function now(f: () => void): void {
  try { flushSync(f); } catch { f(); }
}
/** Where the focus is (the opener of what opens now), or null. */
function focused(): Element | null {
  const a = document.activeElement;
  return a && a !== document.body ? a : null;
}

/** Opens the launcher (open already: nothing): the "open:launcher" overlays close, then the drawer (a phone: its button is in it). */
export function openLauncher(): void {
  if (ln.getState().open) return;
  page.closeOverlays("open:launcher");
  const opener = focused();
  if (document.body.classList.contains("drawer-open")) page.setDrawer(false);
  const items = collect("launcher");
  now(() => ln.setState({ open: true, opener, items, q: "", rows: rank(items, ""), i: 0, refocus: false }));
}
/** Closes it; `refocus`: the focus back where it was opened from (not when a row runs: its action places it). */
export function closeLauncher(refocus = false): void {
  if (!ln.getState().open) return;
  now(() => ln.setState({ open: false, refocus, items: [], rows: [] }));
}
/** The query typed: the rows ranked again, the first picked. */
export function setQuery(q: string): void {
  const s = ln.getState();
  if (!s.open) return;
  ln.setState({ q, rows: rank(s.items, q), i: 0 });
}
/** The language changed while it shows: its entries asked again, the query kept. */
export function relabel(): void {
  const s = ln.getState();
  if (!s.open) return;
  const items = collect("launcher"), rows = rank(items, s.q);
  ln.setState({ items, rows, i: Math.min(Math.max(s.i, 0), Math.max(rows.length - 1, 0)) });
}
export function pick(i: number): void { ln.setState({ i }); }
/** Runs row `i`: the launcher closes first. */
export function runRow(i: number): void {
  const r = ln.getState().rows[i];
  if (!r) return;
  closeLauncher(false);
  r.item.run();
}

/** Opens the shortcuts list (open already: nothing); the "open:overlay" overlays close first. */
export function openKeys(): void {
  if (keys.getState().open) return;
  page.closeOverlays("open:overlay");
  const opener = focused();
  now(() => keys.setState({ open: true, opener }));
}
/** Closes it, the focus back where it was opened from. */
export function closeKeys(): void {
  if (!keys.getState().open) return;
  now(() => keys.setState({ open: false }));
}

/** window.__piayn.ln (the e2e): the open launcher's { items, rows, i, opener }, or null. */
export function lnView(): { items: LaunchEntry[]; rows: Row[]; i: number; opener: Element | null } | null {
  const s = ln.getState();
  return s.open ? { items: s.items, rows: s.rows, i: s.i, opener: s.opener } : null;
}
