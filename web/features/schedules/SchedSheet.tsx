// The scheduled messages sheet's frame (Stage 5.0m, D268; React since Stage 8.2k, D418): #sched-sheet (always in the
// page, hidden while closed) and, while open, its lazy inside (SchedBody). Esc leaves an open editor first (its card
// gets the focus), then the sheet; the backdrop closes it unless a save is on its way; Back closes it. A phone gets it
// at the bottom, full width (web/features/schedules/schedules.css).
import { lazy, Suspense } from "react";
import { Sheet } from "../../core/sheet.tsx";
import { useStore } from "../../core/store.ts";
import { closeSchedules, sch, schEditEnd } from "./store.ts";
import { chunk } from "../../core/chunk.ts";
import { withCss } from "../../core/css.ts";

const Body = lazy(() => chunk(withCss("schedules", import("./SchedBody.tsx"))));

export function SchedSheet() {
  const s = useStore(sch, (x) => x);
  const busy = !!(s.edit && s.edit.busy);
  return (
    <Sheet id="sched-sheet" box="sch-board" panel="sch-pnl" title="sch-title" layer="schedules" state={s}
      stops="button:not([disabled]), a[href], input:not([disabled]), textarea:not([disabled])"
      onBack={() => closeSchedules(true)}
      onBackdrop={() => { if (!busy) closeSchedules(true); }}
      onEscape={() => { const e = sch.getState().edit; if (e) { if (!e.busy) schEditEnd(e.id); } else closeSchedules(true); }}>
      <Suspense fallback={null}><Body /></Suspense>
    </Sheet>
  );
}
