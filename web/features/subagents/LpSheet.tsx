// A phone's sheet of the overview's Agents group (#lp-sheet; Stage 5.8v, D321; its own file since Stage 8.8g3, D432; the
// group since Stage 10.0d, D471 — Subagents in the menus opens it below 900 px): the frame
// (the sheet, its title, Close) is in the first chunk — a part of place "layers", in the page before boot shows it — and
// the area's body (Area.tsx Body: the counts, the rows) comes with the area's chunk. That chunk is asked for when this
// module loads (the panel, the line and the cards need it too), so the sheet's first opening draws its rows at once and
// its first row takes the focus (store.ts saSheetOpen).
// (Stage 10.4m, D502) Again the third column #lp and a phone's line #lp-line (Panel, Line: index.ts registers them, drawn
// when the area's chunk is here); the sheet lists the running commands too (Cmds), its body only with a linked session.
import { createElement, useSyncExternalStore } from "react";
import { chunk } from "../../core/chunk.ts";
import { withCss } from "../../core/css.ts";
import { useT } from "../../core/i18n.ts";
import { lazyPart } from "../../core/lazy-part.tsx";
import { Sheet } from "../../core/sheet.tsx";
import { useStore } from "../../core/store.ts";
import { Icon } from "../../ui/controls.tsx";
import { hasSubagents, saIcon, saSheetClose, saStore, saTitleKey, sheetStore } from "./store.ts";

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

/** The area's body once its chunk is here (nothing before): the linked sessions' (with one), the running commands. */
export function AreaBody() {
  const m = useArea();
  useStore(saStore, (x) => x.children);
  return m ? <>{hasSubagents() ? createElement(m.Body) : null}{createElement(m.Cmds)}</> : null;
}
/** (Stage 10.4m) The panel and the line (index.ts registers them): drawn when the area's chunk is here. */
export const Panel = lazyPart(() => areaChunk.then((m) => m.Panel));
export const Line = lazyPart(() => areaChunk.then((m) => m.Line));
/** (Stage 10.0d, F26) The overview's Agents group (index.ts contributes it to slot "overview"): drawn when the area's chunk is here. */
export const OvAgents = lazyPart(() => areaChunk.then((m) => m.OvGroup));

/** A phone's sheet of the area (#lp-sheet). */
export function LpSheet() {
  const t = useT();
  const s = useStore(sheetStore, (x) => x);
  const children = useStore(saStore, (x) => x.children);
  const key = saTitleKey(children), agents = children.length > 0;
  return (
    <Sheet id="lp-sheet" box="lp-sheet" panel="lp-sheet-panel" tag="div" title="lp-sheet-title" backdrop="lp-sheet-backdrop" layer="subagents" state={s} stops="button:not([disabled]), a[href]"
      onBack={() => saSheetClose(true)} onBackdrop={() => saSheetClose(true)}>
      <div className="lp-sheet-head">
        <h2 className="cf-title lp-sheet-title" id="lp-sheet-title"><Icon name={agents ? saIcon(key !== "sa.list") : "terminal"} /><span className="sa-title-text">{t(agents ? key : "lp.title")}</span></h2>
        <button className="icon-btn lp-sheet-close" id="sa-close" type="button" aria-label={t("sa.close")} title={t("sa.close")} onClick={() => saSheetClose(true)}><Icon name="x" /></button>
      </div>
      <AreaBody />
    </Sheet>
  );
}
