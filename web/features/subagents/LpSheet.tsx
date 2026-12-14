// A phone's sheet of the overview's Agents group (#lp-sheet; Stage 5.8v, D321; its own file since Stage 8.8g3, D432; the
// group since Stage 10.0d, D471 — Subagents in the menus opens it below 900 px): the frame
// (the sheet; its title and Close since Stage 10.4y in the area's chunk, Area.tsx SheetHead) is in the first chunk — a part of place "layers", in the page before boot shows it — and
// the area's body (Area.tsx Body: the counts, the rows) comes with the area's chunk. That chunk is asked for when this
// module loads (the panel, the line and the cards need it too), so the sheet's first opening draws its rows at once and
// its first row takes the focus (store.ts saSheetOpen).
// (Stage 10.4m, D502) Again the third column #lp (Panel) and (Stage 12.4a, D631; was a phone's line #lp-line) the cells of
// the line #run-line (BgCell, AgentsCell): index.ts registers them, drawn when the area's chunk is here; the sheet lists the running commands too (Cmds), its body only with a linked session.
import { createElement, useSyncExternalStore } from "react";
import { chunk } from "../../core/chunk.ts";
import { withCss } from "../../core/css.ts";
import { lazyPart } from "../../core/lazy-part.tsx";
import { Sheet } from "../../core/sheet.tsx";
import { useStore } from "../../core/store.ts";
import { hasSubagents, saSheetClose, saStore, sheetStore } from "./store.ts";

type AreaModule = typeof import("./Area.tsx");
let area: AreaModule | null = null;
const seen = new Set<() => void>();
/** The area's chunk (Area.tsx: the panel, the line, the body), asked for once. */
export const areaChunk: Promise<AreaModule> = chunk(withCss("subagents", import("./Area.tsx"))).then((m) => {
  area = m;
  for (const f of seen) f();
  return m;
});
const useArea = () => useSyncExternalStore((f) => { seen.add(f); return () => seen.delete(f); }, () => area);

/** The sheet's inside once the area's chunk is here (nothing before): its head (Stage 10.4y: in the chunk, so its rules
 *  are lazy too), the linked sessions' body (with one), the running commands. */
export function AreaBody() {
  const m = useArea();
  useStore(saStore, (x) => x.children);
  return m ? <>{createElement(m.SheetHead)}{hasSubagents() ? createElement(m.Body) : null}{createElement(m.Cmds)}</> : null;
}
/** (Stage 10.4m) The panel; (Stage 12.4a, D631; was the phone's line #lp-line) the line #run-line's background and agents
 *  cells (index.ts registers them): drawn when the area's chunk is here. */
export const Panel = lazyPart(() => areaChunk.then((m) => m.Panel));
export const BgCell = lazyPart(() => areaChunk.then((m) => m.BgCell));
export const AgentsCell = lazyPart(() => areaChunk.then((m) => m.AgentsCell));
/** (Stage 10.0d, F26) The overview's Agents row (index.ts contributes it to slot "overview"; Stage 12.3d, D626: one row,
 *  was the group with every row): drawn when the area's chunk is here. */
export const OvAgents = lazyPart(() => areaChunk.then((m) => m.OvLine));
/** (Stage 12.3d, D626) The right panel's Agents tab's body (index.ts registers the tab): the area's chunk. */
export const agentsTabChunk = () => areaChunk.then((m) => ({ default: m.AgentsTab }));

/** A phone's sheet of the area (#lp-sheet). */
export function LpSheet() {
  const s = useStore(sheetStore, (x) => x);
  return (
    <Sheet id="lp-sheet" box="lp-sheet" panel="lp-sheet-panel" tag="div" title="lp-sheet-title" backdrop="lp-sheet-backdrop" layer="subagents" state={s} stops="button:not([disabled]), a[href]"
      onBack={() => saSheetClose(true)} onBackdrop={() => saSheetClose(true)}>
      <AreaBody />
    </Sheet>
  );
}
