// The branch picker's frame (Stage 3.1e; React since Stage 8.3g; the sheet island of D418): #branch-picker, a modal like
// the launcher's (always in the page, hidden while closed), its inside the lazy chunk ./Body.tsx. Esc, Back, the
// backdrop and Close close it (the focus back); the arrows move the active row, Enter in the field picks it; Tab goes
// between the field and Close.
import { lazy, Suspense } from "react";
import { Sheet } from "../../core/sheet.tsx";
import { useStore } from "../../core/store.ts";
import { bp, closeBranchPicker } from "./store.ts";
import { chunk } from "../../core/chunk.ts";
import { withCss } from "../../core/css.ts";

const steps = () => chunk(import("./actions.ts"));

const Body = lazy(() => chunk(withCss("branch", import("./Body.tsx"))));

export function Picker() {
  const s = useStore(bp, (x) => x);
  return (
    <Sheet id="branch-picker" box="launcher branch-picker" panel="ln-panel bp-panel" title="bp-title" layer="branch" tag="div" state={s}
      stops="#bp-q, #bp-fetch, #bp-close"
      onBack={() => closeBranchPicker(true)} onBackdrop={() => closeBranchPicker(true)}
      onKey={(e) => {
        if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); const dir = e.key === "ArrowDown" ? 1 : -1; void steps().then((m) => m.step(dir)); }
        else if (e.key === "Enter" && (e.target as HTMLElement).id === "bp-q") { e.preventDefault(); const i = bp.getState().i; if (i >= 0) void steps().then((m) => m.pickBranch(i)); }
      }}>
      <Suspense fallback={null}><Body /></Suspense>
    </Sheet>
  );
}
