// All designs' frame (Stage 4.5b, D209; React since Stage 8.3j, D418): #all-designs (always in the page, hidden while
// closed) and, while open, its lazy inside (AdBody). Esc in the search with text clears it (the list stays), else
// closes; Back, the backdrop and Close close it (the focus back to where it was opened from). Tab stays in the panel;
// the arrows (Home / End outside the search) move between the sessions' links and the rows.
import { lazy, Suspense, type KeyboardEvent } from "react";
import { Sheet } from "../../core/sheet.tsx";
import { useStore } from "../../core/store.ts";
import { ad, closeAllDesigns } from "./store.ts";
import { chunk } from "../../core/chunk.ts";
import { withCss } from "../../core/css.ts";
import { allDesignsStep } from "../../lib/all-designs-first.ts";

const Body = lazy(() => chunk(withCss("all-designs", import("./AdBody.tsx"))));
export const SEARCH = '#all-designs [data-ui-key="ad-q"]';

function onKey(e: KeyboardEvent<HTMLDivElement>): void {
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  const typing = e.target === document.querySelector(SEARCH);
  if (typing && e.key !== "ArrowDown") return;
  const body = document.getElementById("ad-body");
  if (!body) return;
  const rows = [...body.querySelectorAll<HTMLElement>(".ad-session, .ad-row")];
  const to = allDesignsStep(rows.length, rows.indexOf(document.activeElement as HTMLElement), e.key);
  if (to < 0) return;
  e.preventDefault();
  rows[to]!.focus();
  rows[to]!.scrollIntoView({ block: "nearest" });
}

export function AdSheet() {
  const s = useStore(ad, (x) => x);
  return (
    <Sheet id="all-designs" box="ad-list" panel="ad-panel" tag="section" title="ad-title" layer="all-designs" state={s}
      stops="button:not([disabled]), a[href], input"
      onBack={() => closeAllDesigns(true)}
      onBackdrop={() => closeAllDesigns(true)}
      onEscape={() => {
        // (this Esc clears the search)
        if (document.activeElement === document.querySelector(SEARCH) && ad.getState().query) { ad.setState({ query: "" }); return; }
        closeAllDesigns(true);
      }}
      onKey={onKey}>
      <Suspense fallback={null}><Body /></Suspense>
    </Sheet>
  );
}
