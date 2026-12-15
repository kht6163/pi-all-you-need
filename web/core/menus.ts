// The menus' one opener and their state (Stage 8.5b, D422; React host since Stage 8.5g; design 8.5 §3.2, §4.2): a row's
// ⋯, a row's right click or long press, a card's ⋯ and every other caller open the session menu or a project header's
// menu through open(); web/features/menus/MenuHost.tsx draws the open one (#session-menu, #project-head-menu) from this
// store. One menu at a time: opening one closes the other (as app.js's openMenu closed the head menu and openHeadMenu
// closed the session menu through "open:overlay"). The entries are collected once when it opens (web/core/entries.ts
// collect: the vanilla App.on lines and React entry() in one order); a label key is drawn with t at each render, so a
// language switch relabels an open menu.
import { flushSync } from "react-dom";
import { createStore } from "zustand/vanilla";
import { collect, type MenuEntry } from "./entries.ts";
import { page } from "./page-ref.ts";

/** (Stage 12.4m, D638) "env": what a new session in a project that asks starts in (web/features/new-session: its entries given). */
export type MenuKind = "session" | "head" | "env";
/** Where it opens: the button that opened it (focus back there on close), and for the session menu a point instead. */
export type MenuAnchor = { button?: Element | null; at?: { x: number; y: number } | null };
export type OpenMenu = {
  kind: MenuKind;
  /** The session row (session menu) or the project (head menu). */
  arg: any;
  /** Its opener: Esc and Tab give it the focus back; aria-expanded is set on it while open. */
  button: HTMLElement | null;
  /** Opened at a point (a row's right click or long press, Stage 4.1f): there, not under the button. */
  at: { x: number; y: number } | null;
  entries: MenuEntry[];
  /** Entries hidden or shown since it opened (setHidden: push's, once its switch is known), by act. */
  hidden: Record<string, boolean>;
  /** One more for each opening (the host focuses its first entry once per opening). */
  n: number;
};
export const menuStore = createStore<{ menu: OpenMenu | null }>(() => ({ menu: null }));
let opened = 0;

/** A store write drawn before it returns (a caller reads the menu's `hidden` or focus right after, as before), unless called while React renders. */
function now(f: () => void): void {
  try { flushSync(f); } catch { f(); }
}
const expanded = (b: Element | null, on: boolean) => { if (b) b.setAttribute("aria-expanded", String(on)); };

/** The open menu (null: none). */
export const openMenu = (): OpenMenu | null => menuStore.getState().menu;

/**
 * Opens menu `kind` for `arg` (the session row; the project) at `anchor`. The same button again closes it (a toggle, as a
 * ⋯ click), except when opened at a point. The head menu closes the page's "open:overlay" overlays first. (Stage 12.4m)
 * The env menu's entries are its opener's (`given`), not an entry hook's.
 */
export function open(kind: MenuKind, arg: unknown, anchor: MenuAnchor = {}, given?: MenuEntry[]): void {
  const btn = (anchor.button as HTMLElement | null | undefined) ?? null, at = anchor.at ?? null, cur = openMenu();
  if (cur && cur.kind === kind && cur.button === btn && (kind === "head" || (!at && !cur.at))) { close(true); return; }
  if (kind === "head") page.closeOverlays("open:overlay");
  close(false);
  const entries = given ?? collect(kind === "session" ? "sessionMenu" : "headMenu", arg);
  now(() => menuStore.setState({ menu: { kind, arg, button: btn, at, entries, hidden: {}, n: ++opened } }));
  expanded(btn, true);
}

/** Closes the open menu (none: nothing); `refocus`: the focus back on its opener while that is in the page. */
export function close(refocus = false): void {
  const cur = openMenu();
  if (!cur) return;
  now(() => menuStore.setState({ menu: null }));
  const b = cur.button;
  expanded(b, false);
  if (refocus && b && b.isConnected) b.focus();
}

/** An entry shown or hidden while the menu is open (no such entry: nothing). */
export function setHidden(act: string, hidden: boolean): void {
  const cur = openMenu();
  if (!cur || !cur.entries.some((e) => !("sep" in e) && e.act === act)) return;
  const was = cur.hidden[act] ?? (cur.entries.find((e) => !("sep" in e) && e.act === act) as { hidden: boolean }).hidden;
  if (was === hidden) return;
  now(() => menuStore.setState({ menu: { ...cur, hidden: { ...cur.hidden, [act]: hidden } } }));
}

/** Whether entry `act` is hidden in the open menu now. */
export function isHidden(m: OpenMenu, e: MenuEntry): boolean {
  if ("sep" in e) return false;
  return m.hidden[e.act] ?? e.hidden;
}

/** The opener moved (a list redraw put a new ⋯ there): the menu stays, on the new one. */
export function moveTo(button: HTMLElement, arg?: unknown): void {
  const cur = openMenu();
  if (!cur) return;
  if (cur.button && cur.button !== button) expanded(cur.button, false);
  now(() => menuStore.setState({ menu: { ...cur, button, arg: arg ?? cur.arg } }));
  expanded(button, true);
}

const SESSIONS = () => document.getElementById("sessions");

/**
 * Before the sidebar's rows are replaced (app.js renderSessions, Stage 3.7n / 4.1k): a session menu opened elsewhere (a
 * card's ⋯, still in the page) stays; one a row's ⋯ opened stays too and its session id is returned (keepRow puts it on
 * the new row's ⋯); any other (the project header menu, a menu whose ⋯ is gone) closes, the env menu aside. Returns the id, or "".
 */
export function closeRow(): string {
  const cur = openMenu(), list = SESSIONS();
  if (cur?.kind === "env") return ""; // (Stage 12.4m: the env menu stays — its + is the same element after a redraw)
  if (cur && cur.kind === "session" && cur.button && cur.button.isConnected && !(list && list.contains(cur.button))) return "";
  if (cur && cur.kind === "session" && cur.button && list && list.contains(cur.button)) return String(cur.arg.id);
  close(false);
  return "";
}

/** After the rows were drawn again (Stage 4.1k): the row menu of session `id` moves to its new row's ⋯; no such row: it closes. */
export function keepRow(id: string, known?: () => { id: string }[]): void {
  const cur = openMenu();
  if (!id || !cur) return;
  const list = SESSIONS();
  const row = list ? [...list.querySelectorAll<HTMLElement>(".s-row")].find((r) => r.dataset.id === id) : undefined;
  const btn = row && row.querySelector<HTMLElement>(".s-more");
  if (!btn) { close(false); return; }
  moveTo(btn, known?.().find((s) => s.id === id) ?? cur.arg);
}

// ---- (Stage 8.5i) the project chooser (the chevron next to "New session", #new-pick): every project (a click starts a
// session there), "Own git worktree" and "Add project…". Its projects and the new-session target are read when it opens
// (a fresher project list is asked for then, for the next opening). web/features/menus/ProjectMenu.tsx draws it;
// web/features/ssh-warm follows its opening.
export type Chooser = { projects: { id: string; [k: string]: unknown }[]; target: string | null; n: number };
export const chooserStore = createStore<{ chooser: Chooser | null }>(() => ({ chooser: null }));
const newPick = () => document.getElementById("new-pick");

/** Opens the chooser (open: closes it, the focus back on the chevron); the "open:menu" overlays close first. */
export function openChooser(projects: Chooser["projects"], target: string | null): void {
  if (chooserStore.getState().chooser) { closeChooser(true); return; }
  page.closeOverlays("open:menu");
  now(() => chooserStore.setState({ chooser: { projects, target, n: ++opened } }));
  expanded(newPick(), true);
}
/** Closes it (closed: nothing); `refocus`: the chevron gets the focus. */
export function closeChooser(refocus = false): void {
  if (!chooserStore.getState().chooser) return;
  now(() => chooserStore.setState({ chooser: null }));
  const b = newPick();
  expanded(b, false);
  if (refocus) b?.focus();
}
