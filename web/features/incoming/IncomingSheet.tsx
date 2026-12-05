// The incoming sheet's frame (Stage 5.6l, D295; React since Stage 8.5i, D418's sheet): #inc-sheet (always in the page,
// hidden while closed) and, while open, its lazy inside (./Body.tsx). A modal: #app inert, a back-stack layer ("incoming":
// Back closes it), Esc, the backdrop and Close close it with the focus back to where it was opened from; the panel
// (tabindex -1) takes the focus when it opens; Tab stays in it. A phone gets it at the bottom, full width (incoming.css).
import { lazy, Suspense, useLayoutEffect, type ComponentType } from "react";
import { Sheet } from "../../core/sheet.tsx";
import { useStore } from "../../core/store.ts";
import { closeIncoming, inc } from "./store.ts";
import { withCss } from "../../core/css.ts";
import { chunk } from "../../core/chunk.ts";

const load = () => chunk(withCss("incoming", import("./Body.tsx")));
const Body = lazy(load);
/**
 * The inside once its chunk is here (asked for after the page loaded): drawn in the opening's own task then, so the
 * sheet's first frame already shows its groups (PR watch "neither on nor off" until the switches answer: D325; the e2e
 * reads it in the click's task). Before that: the lazy one.
 */
let Loaded: ComponentType | null = null;
export const preloadBody = () => load().then((m) => { Loaded = m.default; }, () => {});

export function IncomingSheet() {
  const s = useStore(inc, (x) => x);
  // the panel focused once per opening (another session's sheet opened over it: again)
  useLayoutEffect(() => { if (s.open) document.querySelector<HTMLElement>("#inc-sheet .inc-pnl")?.focus(); }, [s.open, s.run]);
  return (
    <Sheet id="inc-sheet" box="inc-board" panel="inc-pnl" title="inc-title" layer="incoming" state={s} stops="button:not([disabled]), a[href]"
      onBack={() => closeIncoming(true)} onBackdrop={() => closeIncoming(true)}>
      {Loaded ? <Loaded /> : <Suspense fallback={null}><Body /></Suspense>}
    </Sheet>
  );
}
