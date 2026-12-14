// The agent map pane's state (Stage 11.9y, D607: a sheet; Stage 12.0c, D610: a pane beside the conversation): open or
// not, the run it was opened for (a workflow card's Graph: that run's band shows, unfolded), whether opening moves the
// focus into it (a person's opening does, the automatic one not), who changed it last (`by`: "person" — remembered
// for the session by ./auto.ts — or "auto"). (Stage 12.1o, D617: no width here any more — the graph is top to bottom at
// every width and each band measures its own.)
// Only this is in the first chunk: what it draws comes from the open session's state (web/lib/agent-graph.ts) and the
// per-session records, the automatic opening and the widths are ./auto.ts, both in the pane's lazy chunk.
// (Stage 12.0d, D611) `dot`: on a phone, the session's plan changed while the conversation showed (the switch's Map
// shows a dot until the map does).
// (Stage 12.2f, D621; design 12.2 §3.4) `detail`: the card whose detail shows in the pane in the graph's place (its
// data-f key, "" the graph); `quote`: a decision's words the detail's "Quote in feedback" gives the feedback box (n
// counts the clicks, so the same words twice are two quotes — the box is track E2's, it reads this).
// (Stage 12.2g, D623) the feedback box (Feedback.tsx) takes a quote's words once (it empties `text`); `said`: the pane's
// polite live region's sentence (a card's new state, a feedback sent — Body.tsx draws it, graph or detail); `dotAnswer`:
// the dot is for a feedback's answer (its aria-label says so); `seen`: bumped when this browser saw a card's answers
// (auto.ts markAnswersSeen — the summary's "Feedback answers n" counts those not seen).
// (Stage 12.3b, D625) `job`: the job it was opened for (a job chip's id in the conversation, track J3): its band shows,
// unfolded, the filter showing all when it hid it.
import { createStore } from "zustand/vanilla";

export type AgmState = { open: boolean; run: string; job: string; seq: number; focus: boolean; by: string; dot: boolean; dotAnswer: boolean; detail: string; quote: { n: number; key: string; text: string }; said: string; seen: number };
export const agm = createStore<AgmState>(() => ({ open: false, run: "", job: "", seq: 0, focus: false, by: "", dot: false, dotAnswer: false, detail: "", quote: { n: 0, key: "", text: "" }, said: "", seen: 0 }));
/** (Stage 12.2g) The live region's sentence. */
export function say(text: string): void { agm.setState({ said: text }); }

/** (Stage 12.2f) Shows card `k`'s detail in the pane (the pane open). */
export function openDetail(k: string): void { if (agm.getState().detail !== k) agm.setState({ detail: k }); }
/** (Stage 12.2f) Back to the graph from a detail. */
export function closeDetail(): void { if (agm.getState().detail) agm.setState({ detail: "" }); }
/** (Stage 12.2f) A decision's words for the feedback box of the card `key` (a work key: todo:<id>, wf:<run>:<node>, agent:<kind>:<sid>). */
export function quoteFeedback(key: string, text: string): void { agm.setState((s) => ({ quote: { n: s.quote.n + 1, key, text } })); }

let back: HTMLElement | null = null;
/** Opens the open session's agent map, the focus into it (`run`: a workflow run's id, its band shown; `job`: a job's id, its band shown); open already: goes to that run or job. */
export function openAgentMap(o: { run?: string; job?: string } = {}): void {
  const was = agm.getState(), a = document.activeElement;
  if (!was.open) back = a instanceof HTMLElement && a !== document.body ? a : null;
  agm.setState({ open: true, run: o.run ?? "", job: o.job ?? "", seq: was.seq + 1, focus: true, by: "person", ...(o.run || o.job ? { detail: "" } : {}) });
}
/** Closes it as the person did (no automatic opening there again); `refocus`: the focus back to where it was opened from, else the top bar's button (a phone: the switch's Map). */
export function closeAgentMap(refocus = false): void {
  if (!agm.getState().open) return;
  agm.setState({ open: false, run: "", job: "", focus: false, by: "person", detail: "" });
  const b = back;
  back = null;
  if (refocus) (b?.isConnected && b.getClientRects().length && !b.closest("[hidden]") ? b
    : [document.getElementById("amap-btn"), document.querySelector<HTMLElement>("#amap-sw .amap-sw-map")].find((e) => e && !e.closest("#amap-btn[hidden], #amap-sw[hidden]")))?.focus({ preventScroll: true });
}
