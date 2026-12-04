// Layers over the chat (Stage 8.1d, D415; design 8.0 §3.6): a React overlay joins app.js's back stack (lib
// layerStack) while it is open, so Back and Esc close the newest layer as for the vanilla ones. The stack is the
// page's (web/core/page-ref.ts backStack, Stage 8.8p).
import { useEffect, useRef } from "react";
import { stores } from "./store.ts";
import { page } from "./page-ref.ts";

/**
 * While `open`, the layer `key` stands on the back stack; Back closes it through `close` (the component then sets
 * open to false). Closing it otherwise (open false, unmount) takes its entry back off.
 */
export function useLayer(open: boolean, key: string, close: () => void): void {
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    const stack = page.backStack;
    if (!open || !stack) return;
    stack.open(key, () => closeRef.current());
    return () => { void stack.close(key); };
  }, [open, key]);
}

/**
 * (Stage 8.7j; design 8.5 §2.3 ui.occasion) While `open`, `close` runs when the page closes the overlays of an occasion
 * in `on` (app.js's App.closeOverlays notes it in the ui store's `occasion`: "login", "hashchange", "open:<what>", ...).
 * The order among the vanilla registry's overlays is not kept: one that needs it stays an App.overlay (bridge
 * `overlay`) until 8.8.
 */
export function useOccasion(open: boolean, on: readonly string[], close: () => void): void {
  const closeRef = useRef(close);
  closeRef.current = close;
  const names = on.join("\u0000");
  useEffect(() => {
    if (!open) return;
    const ui = stores().ui;
    let seen = ui.getState().occasion.n;
    return ui.subscribe((s) => {
      if (s.occasion.n === seen) return;
      seen = s.occasion.n;
      if (names.split("\u0000").includes(s.occasion.name)) closeRef.current();
    });
  }, [open, names]);
}
