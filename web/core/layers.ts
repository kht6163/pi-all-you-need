// Layers over the chat (Stage 8.1d, D415; design 8.0 §3.6): a React overlay joins app.js's back stack (lib
// layerStack) while it is open, so Back and Esc close the newest layer as for the vanilla ones. In 8.1 the stack is
// app.js's (PiaynBridge.legacy.backStack); it moves to web/lib with the shell.
import { useEffect, useRef } from "react";
import { legacy } from "./globals.ts";

/**
 * While `open`, the layer `key` stands on the back stack; Back closes it through `close` (the component then sets
 * open to false). Closing it otherwise (open false, unmount) takes its entry back off.
 */
export function useLayer(open: boolean, key: string, close: () => void): void {
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    const stack = legacy().backStack;
    if (!open || !stack) return;
    stack.open(key, () => closeRef.current());
    return () => { void stack.close(key); };
  }, [open, key]);
}
