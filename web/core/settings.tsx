// A settings tab drawn by React (Stage 8.2a, D417): the vanilla settings dialog keeps the tab button and the panel
// (index.html's empty <section id="st-<tab>" role="tabpanel">, shown and hidden by app.js selectTab), and React draws
// the panel's inside. The pane's code is its own chunk, fetched the first time the tab shows (not with the first
// screen); until then the island draws nothing. A pane loads its data on usePaneShown(tab): each time its tab is
// selected and when the page catches up (app.js catchUp, back to this browser tab) while it shows — the two moments
// App.settingsPane's load ran.
//   settingsPane("lsp", () => import("./LspPane.tsx"));   // a feature's index.ts, one line (the pane: default export)
import { createElement, lazy, Suspense, useState, type ComponentType } from "react";
import { mountById, registerIsland } from "./bridge.ts";
import { stores, useStore } from "./store.ts";

/** While the settings dialog shows tab `tab`: the count of its showings (changes on each), else 0. */
export function usePaneShown(tab: string): number {
  return useStore(stores().ui, (s) => (s.page === "settings" && s.settingsTab === tab ? s.tabShown : 0));
}

/** The island for tab `tab`: nothing until the tab first shows, then the lazy pane. */
export function paneHost(tab: string, load: () => Promise<{ default: ComponentType<any> }>): ComponentType {
  const Pane = lazy(load);
  return function SettingsPaneHost() {
    const shown = usePaneShown(tab) > 0;
    const [seen, setSeen] = useState(false);
    if (shown && !seen) setSeen(true);
    if (!seen && !shown) return null;
    return createElement(Suspense, { fallback: null }, createElement(Pane));
  };
}

/** Registers island `settings:<tab>` and mounts it into the page's #st-<tab> (a page without it: registered only). */
export function settingsPane(tab: string, load: () => Promise<{ default: ComponentType<any> }>): void {
  registerIsland(`settings:${tab}`, paneHost(tab, load));
  mountById(`st-${tab}`, `settings:${tab}`);
}
