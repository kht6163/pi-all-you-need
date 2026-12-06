// Commit from the Changes tab (Stage 9.9e, D474-D476, D481; design 9.8 §6.1, mockup d4; the server: src/commit.ts,
// src/features/commit.ts): a check box before each changed file's row (place "changes.rowLead" 12; a new row is
// checked, an unchecked one is remembered while it is listed; a masked path, a conflict and a folder cannot be checked),
// the band's line and "Commit…" (place "changes.foot" 22; the band's primary while files are picked, want 20) and the
// commit sheet (place "layers" 112): a preview, then the commit of exactly what was previewed; afterwards "Commit
// abc1234 made" with Undo. All of it lazy (./parts.tsx with the tab, ./CommitSheet.tsx on the first Commit…): the first
// chunk holds these lines and ./first.ts.
import { createElement, lazy, useSyncExternalStore } from "react";
import { chunk } from "../../core/chunk.ts";
import { withCss } from "../../core/css.ts";
import { part } from "../../core/places.tsx";
import { sheetWanted, subscribeSheet } from "./first.ts";

const parts = () => chunk(withCss("commit", import("./parts.tsx")));
const Pick = lazy(() => parts().then((m) => ({ default: m.CommitPick })));
const Bar = lazy(() => parts().then((m) => ({ default: m.CommitBar })));
const Sheet = lazy(() => chunk(withCss("commit", import("./CommitSheet.tsx"))));
function SheetHost() {
  return useSyncExternalStore(subscribeSheet, sheetWanted, sheetWanted) ? createElement(Sheet) : null;
}

part("changes.rowLead", Pick as any, { order: 12 }); // (web/features/changes/slots.ts ROW_LEAD; its name here keeps slots.ts out of the first chunk)
part("changes.foot", Bar as any, { order: 22 }); // (FOOT)
part("layers", SheetHost, { order: 112 });
