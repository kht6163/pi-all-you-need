// Opening and closing the fork menu (Stage 8.6i; was app.d/fork.js openForkMenu / openResendMenu / closeForkMenu,
// Stage 2.3e–f). An answer's Fork opens it with "Fork from here" and "Own git worktree"; a message's Resend and a note's
// Retry with this model, "Another model…" (not while the model is pinned) and the option. The same button again closes
// it (a toggle); opening closes the page's "open:overlay" overlays first.
import { legacy } from "../../core/globals.ts";
import { pageStores } from "../../core/stores.ts";
import { current, forkMenu, nextN, now, type ForkMenuState } from "./store.ts";

const expanded = (b: Element | null | undefined, on: boolean) => { if (b) b.setAttribute("aria-expanded", String(on)); };
export const openNow = (): ForkMenuState | null => forkMenu.getState().menu;

/** Closes the menu (closed: nothing); `refocus`: its button gets the focus back while it is in the page. */
export function closeForkMenu(refocus = false): void {
  const m = openNow();
  if (!m) return;
  now(() => forkMenu.setState({ menu: null }));
  expanded(m.btn, false);
  if (refocus && m.btn.isConnected) m.btn.focus();
}

function open(kind: ForkMenuState["kind"], btn: HTMLElement, entryId: unknown, retry: boolean): void {
  const m = openNow();
  if (m && m.btn === btn) { closeForkMenu(true); return; } // the same button again: toggle
  closeForkMenu(false);
  (legacy().closeOverlays as ((o: string) => void) | undefined)?.("open:overlay");
  const sid = current();
  if (!sid || typeof entryId !== "number") return;
  now(() => forkMenu.setState({ menu: { kind, retry, btn, sid, entryId, worktree: !!pageStores().ui.getState().ownWorktree, models: false, n: nextN() } }));
  expanded(btn, true);
  if (kind === "resend") (legacy().loadModels as ((f?: boolean) => Promise<unknown>) | undefined)?.().catch(() => {}); // the list "Another model…" shows (cached 30 s)
}

/** An answer's Fork (Stage 2.3e). */
export function openForkMenu(btn: HTMLElement, entryId: unknown): void { open("fork", btn, entryId, false); }
/** A message's Resend, a note's Retry (`retry`) (Stage 2.3f). */
export function openResendMenu(btn: HTMLElement, entryId: unknown, retry = false): void { open("resend", btn, entryId, !!retry); }

/** The option toggled for this fork only. */
export function toggleWorktree(): void {
  const m = openNow();
  if (m) now(() => forkMenu.setState({ menu: { ...m, worktree: !m.worktree } }));
}
/** "Another model…": the configured models in its place (asked for when not in yet). */
export function expandModels(): void {
  const m = openNow();
  if (!m || m.models) return;
  const L = legacy() as { modelRows?: unknown; loadModels?: () => Promise<unknown> };
  const show = () => { const cur = openNow(); if (cur === m || (cur && cur.n === m.n)) now(() => forkMenu.setState({ menu: { ...openNow()!, models: true, n: nextN() } })); };
  if (L.modelRows) show(); else L.loadModels?.().then(show, () => {});
}
