// The trash sheet's frame (Stage 9.5g3, D449): #tr-sheet (always in the page, hidden while closed) and, while open, its
// lazy inside (TrashBody). Back closes it (the focus back to where it was opened from); the backdrop and Esc too, but
// not while a request goes; Esc in the question goes back to the list.
import { lazy, Suspense } from "react";
import { Sheet } from "../../core/sheet.tsx";
import { useStore } from "../../core/store.ts";
import { chunk } from "../../core/chunk.ts";
import { withCss } from "../../core/css.ts";
import { closeTrash, trash, trashAsk } from "./store.ts";

const Body = lazy(() => chunk(withCss("trash", import("./TrashBody.tsx"))));

export function TrashSheet() {
  const s = useStore(trash, (x) => x);
  return (
    <Sheet id="tr-sheet" box="tr-board" panel="tr-pnl" title="tr-title" layer="trash" state={s} stops="button:not([disabled])"
      onBack={() => closeTrash(true)}
      onBackdrop={() => { if (!s.busy) closeTrash(true); }}
      onEscape={() => {
        if (s.busy) return;
        if (s.ask !== null) trashAsk(null);
        else closeTrash(true);
      }}>
      <Suspense fallback={null}><Body /></Suspense>
    </Sheet>
  );
}
