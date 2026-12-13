// The agent map pane's state (Stage 11.9y, D607: a sheet; Stage 12.0c, D610: a pane beside the conversation): open or
// not, the run it was opened for (a workflow card's Graph: that run's band shows, unfolded), whether opening moves the
// focus into it (a person's opening does, the automatic one not), who changed it last (`by`: "person" — remembered
// for the session by ./auto.ts — or "auto"). (Stage 12.1o, D617: no width here any more — the graph is top to bottom at
// every width and each band measures its own.)
// Only this is in the first chunk: what it draws comes from the open session's state (web/lib/agent-graph.ts) and the
// per-session records, the automatic opening and the widths are ./auto.ts, both in the pane's lazy chunk.
// (Stage 12.0d, D611) `dot`: on a phone, the session's plan changed while the conversation showed (the switch's Map
// shows a dot until the map does).
import { createStore } from "zustand/vanilla";

export type AgmState = { open: boolean; run: string; seq: number; focus: boolean; by: string; dot: boolean };
export const agm = createStore<AgmState>(() => ({ open: false, run: "", seq: 0, focus: false, by: "", dot: false }));

let back: HTMLElement | null = null;
/** Opens the open session's agent map, the focus into it (`run`: a workflow run's id, its band shown); open already: goes to that run. */
export function openAgentMap(o: { run?: string } = {}): void {
  const was = agm.getState(), a = document.activeElement;
  if (!was.open) back = a instanceof HTMLElement && a !== document.body ? a : null;
  agm.setState({ open: true, run: o.run ?? "", seq: was.seq + 1, focus: true, by: "person" });
}
/** Closes it as the person did (no automatic opening there again); `refocus`: the focus back to where it was opened from, else the top bar's button (a phone: the switch's Map). */
export function closeAgentMap(refocus = false): void {
  if (!agm.getState().open) return;
  agm.setState({ open: false, run: "", focus: false, by: "person" });
  const b = back;
  back = null;
  if (refocus) (b?.isConnected && b.getClientRects().length && !b.closest("[hidden]") ? b
    : [document.getElementById("amap-btn"), document.querySelector<HTMLElement>("#amap-sw .amap-sw-map")].find((e) => e && !e.closest("#amap-btn[hidden], #amap-sw[hidden]")))?.focus({ preventScroll: true });
}
