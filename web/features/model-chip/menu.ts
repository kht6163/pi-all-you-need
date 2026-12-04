// Opening and closing the composer's model menu and thinking menu (Stage 8.7d, D428; was app.js openModelMenu /
// closeModelMenu / focusModelMenu and app.d/think-chip.js tcOpen / tcClose, Stage 2.4–3.6i). React-free: ./ModelChip.tsx
// draws from this store. A write is drawn before it returns (flushSync): the page reads the menus right after (the
// e2e, app.d/commands.js's `$("model-menu").hidden`, the focus moved into them).
import { flushSync } from "react-dom";
import { createStore } from "zustand/vanilla";
import { loggedOut } from "../../core/globals.ts";
import { page } from "../../core/page-ref.ts";
import { t } from "../../core/i18n.ts";
import { pageModelsOf, type Models } from "../../core/models.ts";
import { stores } from "../../core/store.ts";
import { errText } from "../../lib/core-models.ts";

export type ChipMenus = {
  /** The model menu: 0 closed, else one more per opening (the host focuses into it once each). */
  model: number;
  /** Its search box's words. */
  q: string;
  /** The thinking menu: 0 closed, else one more per opening. */
  think: number;
};
export const chipMenus = createStore<ChipMenus>(() => ({ model: 0, q: "", think: 0 }));
let opened = 0;

/** A store write drawn before it returns, unless called while React renders. */
export function now(f: () => void): void {
  try { flushSync(f); } catch { f(); }
}
/** The page's model actions (app.js made them before this bundle; a test sets its own). */
export const models = (): Models => {
  const m = pageModelsOf();
  if (!m) throw new Error("no page models");
  return m;
};
const byId = (id: string) => document.getElementById(id);
const mobile = () => typeof matchMedia === "function" && matchMedia("(max-width: 899px)").matches;

/** The keyboard into the model menu: the search box (desktop, more than 8 models), else the selected option or the first. */
export function focusModelMenu(): void {
  const q = byId("model-q"), search = byId("model-search");
  if (q && search && !search.hidden && !mobile()) { q.focus(); return; }
  const list = byId("model-list");
  const n = list && (list.querySelector<HTMLElement>('.mm-opt[aria-selected="true"]') || list.querySelector<HTMLElement>(".mm-opt"));
  if (n) n.focus();
}

/** Opens the model menu (open: closes it, the focus back on the chip). Never from behind the settings dialog. */
export function openModelMenu(): void {
  if (chipMenus.getState().model) { closeModelMenu(true); return; }
  if (stores().ui.getState().page === "settings") return; // behind the dialog (inert): never opened from there
  const M = models();
  M.setMsg(null);
  now(() => chipMenus.setState({ model: ++opened, q: "" }));
  focusModelMenu();
  if (stores().session.getState().sid) void M.refreshSession();
  const n = opened;
  M.load(true).then(() => {
    M.sync();
    if (chipMenus.getState().model !== n) return;
    const menu = byId("model-menu");
    if (menu && !menu.contains(document.activeElement)) focusModelMenu();
  }).catch((err: any) => {
    if (chipMenus.getState().model && !loggedOut(err)) M.setMsg(() => t("model.load_failed", { error: errText(err.code, err.message) }), "error");
  });
}

/** Closes the model menu (closed: nothing); `refocus`: the chip gets the focus back. */
export function closeModelMenu(refocus = false): void {
  if (!chipMenus.getState().model) return;
  now(() => chipMenus.setState({ model: 0 }));
  if (refocus) byId("model-chip")?.focus();
}

/** A pick closed the menu: the composer's box gets the focus (not on a phone: its keyboard would pop up). */
export function closeAfterPick(): void {
  closeModelMenu(false);
  if (!mobile()) byId("text")?.focus();
}

/** Opens the thinking menu (open: closes it); the other overlays close first, the focus goes to the checked level. */
export function openThinkMenu(): void {
  if (chipMenus.getState().think) { closeThinkMenu(true); return; }
  const c = stores().me.getState().chip.c;
  if (!c.ref || c.pinned) return;
  page.closeOverlays("open:overlay");
  now(() => chipMenus.setState({ think: ++opened }));
  const menu = byId("think-menu");
  const on = menu && (menu.querySelector<HTMLElement>('[aria-checked="true"]') || menu.querySelector<HTMLElement>("button"));
  on?.focus();
}

/** Closes the thinking menu; `refocus`: its chip gets the focus back. */
export function closeThinkMenu(refocus = false): void {
  if (!chipMenus.getState().think) return;
  now(() => chipMenus.setState({ think: 0 }));
  if (refocus) byId("think-chip")?.focus();
}
