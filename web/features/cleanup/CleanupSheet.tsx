// The archived sessions' cleanup sheet's frame (Stage 6.0l, D334; React since Stage 8.2j, D418): #cu-sheet (always in
// the page, hidden while closed) and, while open, its lazy inside (CleanupBody). Back closes it (the focus back to where
// it was opened from); the backdrop and Esc too, but not while a run goes; Esc in the question goes back to the list.
import { lazy, Suspense } from "react";
import { Sheet } from "../../core/sheet.tsx";
import { useStore } from "../../core/store.ts";
import { cleanup, closeCleanup, cuStep } from "./store.ts";
import { chunk } from "../../core/chunk.ts";
import { withCss } from "../../core/css.ts";

const Body = lazy(() => chunk(withCss("cleanup", import("./CleanupBody.tsx"))));

export function CleanupSheet() {
  const s = useStore(cleanup, (x) => x);
  const step = s.step;
  return (
    <Sheet id="cu-sheet" box="cu-board" panel="cu-pnl" title="cu-title" layer="cleanup" state={s} stops="button:not([disabled])"
      onBack={() => closeCleanup(true)}
      onBackdrop={() => { if (step !== "run") closeCleanup(true); }}
      onEscape={() => {
        if (step === "ask") cuStep("list");
        else if (step !== "run") closeCleanup(true);
      }}>
      <Suspense fallback={null}><Body /></Suspense>
    </Sheet>
  );
}
