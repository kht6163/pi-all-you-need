// The app's stores (Stage 8.1d, D415; design 8.0 §3.4): zustand's vanilla createStore, so the vanilla app writes
// them through the bridge (public/app.d/bridge.js) and React components read slices with a selector. In 8.1 the
// vanilla app is the source: applyMe writes `me`, selectTab writes `ui`; the stores only mirror. `session`, `list`
// and `composer` come with the waves that move their areas (8.5, 8.6, 8.7).
import { useSyncExternalStore } from "react";
import { createStore, type StoreApi } from "zustand/vanilla";
import type { MeInfo } from "../../src/shared/me.ts";

export type MeState = {
  /** /api/me's last answer (null before the first). */
  me: MeInfo | null;
};

export type UiState = {
  /** The page: the chat or the settings dialog. */
  page: "chat" | "settings";
  /** The settings tab last selected (kept when settings closes, as app.js's settingsTab). */
  settingsTab: string;
  /** Counts selectTab calls: a part that loads when its tab shows (the about card) reacts to each showing. */
  tabShown: number;
};

export type Stores = { me: StoreApi<MeState>; ui: StoreApi<UiState> };

export const meInitial = (): MeState => ({ me: null });
export const uiInitial = (): UiState => ({ page: "chat", settingsTab: "general", tabShown: 0 });

/** A fresh set of stores (the page has one; a component test makes its own). */
export function createStores(): Stores {
  return { me: createStore<MeState>(() => meInitial()), ui: createStore<UiState>(() => uiInitial()) };
}

let current: Stores = createStores();
/** The page's stores. */
export const stores = (): Stores => current;
/** A test's own stores (null: fresh ones). Returns them. */
export function setStores(s: Stores | null): Stores {
  current = s ?? createStores();
  return current;
}

/**
 * A slice of a store, re-rendering only when the slice changes (Object.is). The selector must return a value kept in
 * the state (or a primitive): a new object each call would re-render forever.
 */
export function useStore<S, T>(store: StoreApi<S>, select: (s: S) => T): T {
  return useSyncExternalStore(store.subscribe, () => select(store.getState()), () => select(store.getState()));
}
