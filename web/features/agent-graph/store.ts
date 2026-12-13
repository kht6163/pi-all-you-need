// The agent map sheet's frame state (Stage 11.9y, D607): open or not, where it was opened from, and the run it was opened
// for (a workflow card's Graph: that run's band shows, unfolded). What it draws comes from the open session's state
// (web/lib/agent-graph.ts, in the sheet's lazy chunk): nothing is loaded here.
import { createStore } from "zustand/vanilla";
import { closeSheet, openSheet, sheetClosed, type SheetState } from "../../core/sheet.tsx";

export type AgmState = SheetState & { run: string; seq: number };
export const agm = createStore<AgmState>(() => ({ ...sheetClosed(), run: "", seq: 0 }));

/** Opens the open session's agent map (`run`: a workflow run's id, its band shown); open already: goes to that run. */
export function openAgentMap(o: { run?: string } = {}): void {
  const more = { run: o.run ?? "", seq: agm.getState().seq + 1 };
  if (!openSheet(agm, more)) agm.setState(more);
}
/** Closes it; `refocus`: the focus goes back to where it was opened from. */
export function closeAgentMap(refocus = false): void { closeSheet(agm, refocus); }
