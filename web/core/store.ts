// The app's stores for the React parts (Stage 8.1d, D415; design 8.0 §3.4): zustand's vanilla createStore, so the
// vanilla app writes them and React components read slices with a selector. The state and the page's one set are in
// web/core/stores.ts (no React: lib.js makes the same set before app.js runs, Stage 8.5a, D421): `me` (applyMe), `ui`
// (selectTab), `list` (the sidebar's data: app.js's store-backed globals and web/core/list.ts) and `session` (the open
// session's id) and `composer` (Stage 8.7a, D427: the box's state; web/core/composer.ts its actions).
import { useSyncExternalStore } from "react";
import type { StoreApi } from "zustand/vanilla";
import { createStores, pageStores, type Stores } from "./stores.ts";

export * from "./stores.ts";

let current: Stores | null = null;
/** The stores React reads: the page's (shared with the vanilla app), or a test's own (setStores). */
export const stores = (): Stores => (current ??= pageStores());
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
