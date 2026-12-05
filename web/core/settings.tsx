// A settings tab drawn by React (Stage 8.2a, D417; since Stage 8.7g, D426, the dialog itself is React:
// web/features/settings). A feature registers its tab's pane here; the dialog draws each tab's
// <section id="st-<tab>" role="tabpanel"> and, from the first time the tab shows, the pane in it (its code is its own
// chunk, fetched then — not with the first screen). A pane loads its data on usePaneShown(tab): each time its tab is
// selected and when the page catches up (back to this browser tab) while it shows.
//   settingsPane("lsp", () => import("./LspPane.tsx"));   // a feature's index.ts, one line (the pane: default export)
import { createElement, lazy, Suspense, useState, type ComponentType } from "react";
import { afterBoot } from "./after-boot.ts";
import { chunk } from "./chunk.ts";
import { stores, useStore } from "./store.ts";

/** While the settings dialog shows tab `tab`: the count of its showings (changes on each), else 0. */
export function usePaneShown(tab: string): number {
  return useStore(stores().ui, (s) => (s.page === "settings" && s.settingsTab === tab ? s.tabShown : 0));
}

const panes = new Map<string, ComponentType>();
const waits = new Set<string>();

/**
 * Registers tab `tab`'s pane (lazy): the settings dialog draws it in #st-<tab>. A tab registered twice throws.
 * `opts.whenDrawn` (Stage 9.1f, D442; Settings > General, whose pane was in the first chunk until then): the tab's
 * section stays hidden until its pane has drawn (what reads the tab once it shows finds its controls), and the chunk is
 * fetched at the first idle after boot (web/core/after-boot.ts), so a later opening does not wait.
 */
export function settingsPane(tab: string, load: () => Promise<{ default: ComponentType<any> }>, opts: { whenDrawn?: boolean } = {}): void {
  if (panes.has(tab)) throw new Error(`settings tab ${tab} registered twice`);
  let got: Promise<{ default: ComponentType<any> }> | null = null;
  const once = () => (got ??= chunk(load()));
  panes.set(tab, lazy(once));
  if (opts.whenDrawn) { waits.add(tab); afterBoot(once); }
}

/** Whether tab `tab`'s section waits for its pane to draw before it shows (settingsPane's whenDrawn). */
export const paneWaits = (tab: string): boolean => waits.has(tab);

/** Tab `tab`'s registered pane, or undefined. */
export const paneOf = (tab: string): ComponentType | undefined => panes.get(tab);

/** Test only: forget the registered panes. */
export function resetPanes(): void { panes.clear(); waits.clear(); }

/** (a test's host for one pane: `load`'s, else the registered one) Nothing until the tab first shows, then the pane. */
export function paneHost(tab: string, load?: () => Promise<{ default: ComponentType<any> }>): ComponentType {
  const Pane = load ? lazy(load) : panes.get(tab);
  if (!Pane) throw new Error(`settings tab ${tab}: no pane`);
  return function SettingsPaneHost() {
    const shown = usePaneShown(tab) > 0;
    const [seen, setSeen] = useState(false);
    if (shown && !seen) setSeen(true);
    if (!seen && !shown) return null;
    return createElement(Suspense, { fallback: null }, createElement(Pane));
  };
}
