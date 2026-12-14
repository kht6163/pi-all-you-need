// The agent map pane's memory and its automatic opening (Stage 12.0c, D610), in the pane's lazy chunk (fetched at the
// first idle; ./index.ts's hooks import it). Per session (this browser's, localStorage piayn.agmap.pane: id -> 1 open /
// 0 closed by the person, the last KEEP): a session opened shows its pane as it was left (a desktop; a phone's starts
// closed); one with no record opens it by itself when a to-do plan with open steps shows on a desktop, and the
// person's closing is remembered (no automatic opening there again). The pane's width (piayn.agmap.w) is the person's.
// (Stage 12.0d, D611) A phone: no automatic switch — a change of the open session's plan (its steps' ids and states)
// while the conversation shows puts a dot on the top bar's switch (store `dot`), gone once the map shows or another
// session opens.
import { stores } from "../../core/store.ts";
import { agm } from "./store.ts";

/** The pane's widths: its least, the conversation's least beside it (px), the default. (Stage 12.1o, D617: no graph view's least — the graph goes top to bottom at every width.) */
export const MAP_MIN = 360, MAIN_MIN = 480, MAP_DEFAULT = 480;
const PANE_KEY = "piayn.agmap.pane", W_KEY = "piayn.agmap.w", KEEP = 300;
const read = (k: string): string | null => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string): void => { try { localStorage.setItem(k, v); } catch { /* storage disabled */ } };
const records = (): Record<string, number> => { try { const o = JSON.parse(read(PANE_KEY) || "{}"); return o && typeof o === "object" ? o : {}; } catch { return {}; } };
function remember(sid: string, v: 0 | 1): void {
  if (!sid) return;
  const o = records();
  delete o[sid];
  o[sid] = v;
  const ks = Object.keys(o);
  for (const k of ks.slice(0, Math.max(0, ks.length - KEEP))) delete o[k];
  write(PANE_KEY, JSON.stringify(o));
}
const sid = (): string => String(stores().session.getState().sid || "");
/** The desktop's width (900 px and up: the pane beside the conversation; under it the phone's map screen). */
export const wideQ = typeof matchMedia === "function" ? matchMedia("(min-width: 900px)") : null;
export const subWide = (f: () => void) => { wideQ?.addEventListener("change", f); return () => wideQ?.removeEventListener("change", f); };
export const desktop = (): boolean => !!wideQ?.matches;
// a person's opening or closing: remembered for the open session; the map shown: no dot
agm.subscribe((s, was) => {
  if (s.by === "person" && (s.open !== was.open || s.seq !== was.seq)) remember(sid(), s.open ? 1 : 0);
  if (s.open && s.dot) agm.setState({ dot: false });
});

/** The width the person gave the pane (this browser's), else the default. */
export function mapWidth(): number { const n = Number(read(W_KEY)); return Number.isFinite(n) && n >= MAP_MIN ? Math.round(n) : MAP_DEFAULT; }
/** Keeps the pane's width. */
export function setMapWidth(w: number): void { write(W_KEY, String(Math.round(w))); }

/** Closes it with no record (no session, a phone's session switch, the room for the right panel). */
export function hideAgentMap(): void { if (agm.getState().open || agm.getState().dot) agm.setState({ open: false, run: "", focus: false, by: "auto", dot: false, detail: "" }); }
const show = (): void => agm.setState((s) => ({ open: true, run: "", seq: s.seq + 1, focus: false, by: "auto" }));

/** Whether a state has anything the map shows: a to-do plan, a workflow run, a child or a team member. */
export function mapAny(state: any): boolean {
  const p = state && state.progress;
  return !!((p && p.source === "todo" && Array.isArray(p.nodes) && p.nodes.length)
    || (Array.isArray(state?.workflows) && state.workflows.length) || (Array.isArray(state?.subagents) && state.subagents.length)
    || (Array.isArray(state?.team?.members) && state.team.members.length));
}
const openPlan = (state: any): boolean => {
  const p = state && state.progress;
  return !!(p && p.source === "todo" && Array.isArray(p.nodes) && p.nodes.some((n: any) => n && n.state !== "done" && n.state !== "dropped"));
};

/** A plan's mark: its steps' ids and states ("": none). */
const planMark = (state: any): string => {
  const p = state && state.progress;
  return p && p.source === "todo" && Array.isArray(p.nodes) ? p.nodes.map((n: any) => `${n?.id}:${n?.state}`).join(",") : "";
};
let seen = { sid: "", mark: null as string | null };

/** (a session opened) Its pane as the person left it there (a desktop; a phone's starts closed), no dot. */
export function agmSession(id: string): void {
  seen = { sid: id, mark: null };
  if (agm.getState().dot) agm.setState({ dot: false });
  if (desktop() && records()[id] === 1) { if (!agm.getState().open) show(); } else hideAgentMap();
}
/** (a state of the open session) On a desktop, a session with no record opens its pane when a to-do plan with open steps
 *  shows; on a phone a plan that changed while the conversation shows puts the dot on the switch. */
export function agmState(state: any): void {
  const id = sid(), mark = planMark(state);
  if (id !== seen.sid || seen.mark === null) seen = { sid: id, mark };
  else if (mark !== seen.mark) {
    seen.mark = mark;
    if (mark && !agm.getState().open && !desktop()) agm.setState({ dot: true });
  }
  if (!id || agm.getState().open || !desktop() || !openPlan(state) || id in records()) return;
  show();
  remember(id, 1);
}
