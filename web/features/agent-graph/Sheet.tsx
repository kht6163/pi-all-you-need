// The agent map's frame (Stage 11.9y, D607): #amap-map (always in the page once its chunk is here, hidden while closed)
// and, while open, its lazy inside (Body.tsx). Back, the backdrop, Esc and Close close it, the focus back to where it was
// opened from. A peek opened from a card shows over it (web/features/peek: this sheet stays, inert behind it).
import { lazy, Suspense } from "react";
import { Sheet } from "../../core/sheet.tsx";
import { useStore } from "../../core/store.ts";
import { chunk } from "../../core/chunk.ts";
import { withCss } from "../../core/css.ts";
import { agm, closeAgentMap } from "./store.ts";

const Body = lazy(() => chunk(withCss("agent-graph", import("./Body.tsx"))).then((m) => ({ default: m.AgBody })));

export function AgSheet() {
  const s = useStore(agm, (x) => x);
  return (
    <Sheet id="amap-map" box="amap-map" panel="amap-panel" title="amap-title" layer="agent-map" state={s}
      stops='button:not([disabled]), a[href], [tabindex="0"]'
      onBack={() => closeAgentMap(true)}
      onBackdrop={() => closeAgentMap(true)}>
      <Suspense fallback={null}><Body /></Suspense>
    </Sheet>
  );
}
