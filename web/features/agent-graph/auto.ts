// The agent map pane's memory and its automatic opening (Stage 12.0c, D610), in the pane's lazy chunk (fetched at the
// first idle; ./index.ts's hooks import it). Per session (this browser's, localStorage piayn.agmap.pane: id -> 1 open /
// 0 closed by the person, the last KEEP): a session opened shows its pane as it was left (a desktop; a phone's starts
// closed); one with no record opens it by itself when a to-do plan with open steps shows on a desktop, and the
// person's closing is remembered (no automatic opening there again). The pane's width (piayn.agmap.w) is the person's.
// (Stage 12.0d, D611) A phone: no automatic switch — a change of the open session's plan (its steps' ids and states)
// while the conversation shows puts a dot on the top bar's switch (store `dot`), gone once the map shows or another
// session opens.
// (Stage 12.2g, D623; design 12.2 §4.3) A feedback's answer is something to see too: on a phone, more answers in the
// open session's state (state.feedback) while the conversation shows put the dot on the switch (dotAnswer: its words
// say so). This browser remembers how many answers of each card it has seen (piayn.agmap.fbseen: session -> work key ->
// answered, the last KEEP_SEEN sessions; a card's detail shown marks them) — the summary's "Feedback answers n".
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
  if (s.open && s.dot) agm.setState({ dot: false, dotAnswer: false });
});

// ---- (Stage 12.2g) the answers this browser has seen
const SEEN_KEY = "piayn.agmap.fbseen", KEEP_SEEN = 50;
const seenAll = (): Record<string, Record<string, number>> => { try { const o = JSON.parse(read(SEEN_KEY) || "{}"); return o && typeof o === "object" ? o : {}; } catch { return {}; } };
/** Session `s`'s cards' answers seen here (work key -> answered). */
export function answersSeen(s: string): Record<string, number> { const o = seenAll()[s]; return o && typeof o === "object" ? o : {}; }
/** Card `key` of session `s` shown with `n` answers: those are seen. */
export function markAnswersSeen(s: string, key: string, n: number): void {
  if (!s || !key || (answersSeen(s)[key] ?? 0) >= n) return;
  const o = seenAll(), mine = { ...answersSeen(s), [key]: n };
  delete o[s];
  o[s] = mine;
  const ks = Object.keys(o);
  for (const k of ks.slice(0, Math.max(0, ks.length - KEEP_SEEN))) delete o[k];
  write(SEEN_KEY, JSON.stringify(o));
  agm.setState((x) => ({ seen: x.seen + 1 }));
}
/** The answers not seen here, by work key (state.feedback's answered over the seen). */
export function answersNew(s: string, fb: Record<string, { answered: number }>): Record<string, number> {
  const seen = answersSeen(s), out: Record<string, number> = {};
  for (const [k, v] of Object.entries(fb)) { const n = v.answered - (seen[k] ?? 0); if (n > 0) out[k] = n; }
  return out;
}
/** All the answers in a state (state.feedback). */
const answersIn = (state: any): number => {
  const f = state && state.feedback;
  let n = 0;
  if (f && typeof f === "object") for (const v of Object.values(f as Record<string, any>)) if (v && Number.isSafeInteger(v.answered) && v.answered > 0) n += v.answered;
  return n;
};

/** The width the person gave the pane (this browser's), else the default. */
export function mapWidth(): number { const n = Number(read(W_KEY)); return Number.isFinite(n) && n >= MAP_MIN ? Math.round(n) : MAP_DEFAULT; }
/** Keeps the pane's width. */
export function setMapWidth(w: number): void { write(W_KEY, String(Math.round(w))); }

/** Closes it with no record (no session, a phone's session switch, the room for the right panel). */
export function hideAgentMap(): void { if (agm.getState().open || agm.getState().dot) agm.setState({ open: false, run: "", job: "", focus: false, by: "auto", dot: false, dotAnswer: false, detail: "" }); }
const show = (): void => agm.setState((s) => ({ open: true, run: "", job: "", seq: s.seq + 1, focus: false, by: "auto" }));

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
let seen = { sid: "", mark: null as string | null, answers: 0 };

/** (a session opened) Its pane as the person left it there (a desktop; a phone's starts closed), no dot. */
export function agmSession(id: string): void {
  seen = { sid: id, mark: null, answers: 0 };
  if (agm.getState().dot) agm.setState({ dot: false, dotAnswer: false });
  if (desktop() && records()[id] === 1) { if (!agm.getState().open) show(); } else hideAgentMap();
}
/** (a state of the open session) On a desktop, a session with no record opens its pane when a to-do plan with open steps
 *  shows; on a phone a plan that changed while the conversation shows puts the dot on the switch. */
export function agmState(state: any): void {
  const id = sid(), mark = planMark(state), answers = answersIn(state);
  if (id !== seen.sid || seen.mark === null) seen = { sid: id, mark, answers };
  else {
    if (mark !== seen.mark) {
      seen.mark = mark;
      if (mark && !agm.getState().open && !desktop()) agm.setState({ dot: true });
    }
    // (Stage 12.2g) a feedback's answer came while the conversation shows
    if (answers > seen.answers && !agm.getState().open && !desktop()) agm.setState({ dot: true, dotAnswer: true });
    seen.answers = answers;
  }
  if (!id || agm.getState().open || !desktop() || !openPlan(state) || id in records()) return;
  show();
  remember(id, 1);
}
