// The open session's workflow runs for their cards (Stage 5.2k, D276; React since Stage 8.2j): the runs (lib
// workflowRuns of state.workflows), the linked sessions' progress (state.linkedProgress), the runs shown whole ("+N more"
// pressed) and the retries or cancels on their way ("<run>" or "<run>/<node>"). The vanilla page writes the state here
// (hook state 183) and empties it when another session opens or none shows (sessionOpen 173, sessionClose 183) until the
// session store comes (design 8.0 §3.4, wave 8.6).
import { createStore } from "zustand/vanilla";
import { linkedProgressOf } from "../../lib/subagents.ts";
import { wfHead, workflowRuns } from "../../lib/workflows-first.ts";

export type WfNode = {
  id: string; state: string; wave: number; dependsOn: string[]; attempt: number; sessionId?: string; queuedAt: number; startedAt: number;
  endedAt: number; retryable?: boolean; toolset?: string; error?: string; [k: string]: unknown;
};
export type WfRun = { id: string; name: string; status: string; createdAt: number; endedAt: number; waves: { total: number; current: number }; nodes: WfNode[] };
export type WfState = { runs: WfRun[]; prog: Record<string, unknown>; whole: string[]; asking: string[] };

export const wf = createStore<WfState>(() => ({ runs: [], prog: {}, whole: [], asking: [] }));

/** The open session's state (none open: no runs). */
export function wfState(state: unknown, open: boolean): void {
  wf.setState({ runs: open ? (workflowRuns(state) as WfRun[]) : [], prog: open ? linkedProgressOf(state) : {} });
}
/** Another session opens or none shows: nothing of the last one's. */
export function wfReset(): void { wf.setState({ runs: [], prog: {}, whole: [], asking: [] }); }
/** "+N more" / "Show less". */
export function wfToggleWhole(id: string): void {
  const w = wf.getState().whole;
  wf.setState({ whole: w.includes(id) ? w.filter((x) => x !== id) : [...w, id] });
}
export const wfAskOn = (key: string) => wf.setState((s) => ({ asking: [...s.asking, key] }));
export const wfAskOff = (key: string) => wf.setState((s) => { const i = s.asking.indexOf(key); return { asking: i < 0 ? s.asking : [...s.asking.slice(0, i), ...s.asking.slice(i + 1)] }; });

/**
 * (Stage 5.2l) The subagents list's workflow groups (app.d/subagents.js, through bridgeCall): each run of the open
 * session with a node among `children`: its head ("Workflow auth · wave 2/4 · 3/8 done, …") and its nodes' session ids.
 */
export function wfListGroups(children: { id: string }[] | null, t: (k: string, p?: Record<string, unknown>) => string): { head: string; ids: string[] }[] {
  const have = new Set((children || []).map((c) => c.id)), out: { head: string; ids: string[] }[] = [];
  for (const run of wf.getState().runs) {
    const ids = run.nodes.map((x) => x.sessionId).filter((id): id is string => !!id && have.has(id));
    if (ids.length) out.push({ head: `${run.name ? t("wf.card", { name: run.name }) : t("wf.cardRun", { run: run.id })} · ${wfHead(run)}`, ids });
  }
  return out;
}
