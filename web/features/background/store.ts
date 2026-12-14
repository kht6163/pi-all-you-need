// Background tasks (Stage 3.9v, D180; React since Stage 8.2l): every session's running counts, the open session's
// state.background, the switch and its limit as last seen, and the panel's state. The vanilla page's streams write here
// through the bridge: `event: background` (153), a stream's `open` (173), `event: bg-output` (163, the session's), and
// its state (hook state 193; sessionOpen 183, sessionClose 173). (Stage 9.1g, D442) No request here: the GETs, the
// output's pieces, Stop and the limit are ./requests.ts (a lazy chunk), called through withReq in the order asked.
import { createStore } from "zustand/vanilla";
import { latest } from "../../core/api.ts";
import { chunk } from "../../core/chunk.ts";
import { closeSheet, openSheet, sheetClosed, type SheetState } from "../../core/sheet.tsx";
import { page } from "../../core/page-ref.ts";
import { bgCountsApply } from "../../lib/background-first.ts";
import { requestErrorText } from "../../lib/core-errors.ts";

export type Task = { id: string; sessionId?: string; command?: string; status?: string; pid?: number; startedAt?: number; [k: string]: unknown };
export type Buf = { from: number; to: number; text: string; trimmed: boolean };
export type BgPanel = SheetState & {
  view: "session" | "all"; sid: string | null; tasks: Task[]; all: Task[]; selected: string | null; want: string | null;
  buf: Buf | null; loading: boolean; again: boolean; queue: unknown[]; follow: boolean; msg: string;
  /** (Stage 12.4a, D631) The list rows' previews: each task's output end (the lists' tail, then its bg-output pieces), by
   *  task id (./requests.ts bgTailPiece). */
  tails?: Record<string, string>;
  /** Bumped when the output must be drawn whole again (a new buffer); `add`: the text a piece appended. */
  draw: { n: number; full: boolean };
};
export type BgData = { counts: Record<string, number>; session: { running?: number; limit?: number; tasks: Task[] } | null; info: { enabled: boolean | null; limit: number | null; heavy?: number | null } };

export const bg = createStore<BgData>(() => ({ counts: {}, session: null, info: { enabled: null, limit: null } }));
export const panel = createStore<BgPanel>(() => ({ ...sheetClosed(), view: "session", sid: null, tasks: [], all: [], selected: null, want: null, buf: null, loading: false, again: false, queue: [], follow: true, msg: "", draw: { n: 0, full: true } }));

type ApiError = Error & { code?: string; params?: Record<string, unknown> };
export const loggedOut = (err: unknown) => err instanceof Error && err.message === "unauthorized" && !(err as ApiError).code;
export const errText = (err: unknown) => { const e = err as ApiError; return requestErrorText(e?.code, e?.message, e?.params); };
const cur = () => page.currentSession() || "";

type Req = Pick<typeof import("./requests.ts"), "bgLoadCounts" | "bgLoadAll" | "bgLoadSession" | "bgLoadView" | "bgLoadOutput" | "bgPiece" | "bgTailPiece" | "bgStop" | "redrawExtensions" | "bgSaveLimit">;
let req: Req | null = null;
/** ./requests.ts, as it loads. */
export const plugRequests = (m: Req): void => { req = m; };
const waiting: ((m: Req) => void)[] = [];
/** `f` with ./requests.ts: now when it is here, else (in the order asked) once it came. */
export function withReq(f: (m: Req) => void): void {
  if (req && !waiting.length) { f(req); return; }
  waiting.push(f);
  if (waiting.length === 1) void chunk(import("./requests.ts")).then((m) => { req = m; for (const g of waiting.splice(0)) g(m); });
}
/** Every session's running counts read again (GET /api/background); settles once read. */
export const bgLoadCounts = (): Promise<void> => new Promise((done) => withReq((m) => void m.bgLoadCounts().then(done)));
/** The chosen task's output read (./requests.ts bgLoadOutput). */
export const bgLoadOutput = (fromEnd?: boolean): void => withReq((m) => void m.bgLoadOutput(fromEnd));
/** The panel's list for its view read again. */
const loadView = (): void => withReq((m) => m.bgLoadView());

/** The running tasks of the open session (its state's count, else the list's). */
export function pillCount(d: BgData, current: string): number {
  return current ? (d.session ? d.session.running || 0 : d.counts[current] || 0) : 0;
}

/** (Stage 11.6c, RV2 #9) The session view's tasks: a state is newer than the GETs asked before it (./requests.ts bgLoadSession). */
export const sessionTasks = latest();
/** The open session's state (hook state 193): its tasks; the panel's session view follows it. */
export function bgFromState(state: { background?: { running?: number; tasks?: Task[] } } | null): void {
  sessionTasks.bump();
  const b = state && state.background;
  const session = b && Array.isArray(b.tasks) ? (b as BgData["session"]) : null;
  const c = cur();
  bg.setState((d) => ({ session, counts: c ? bgCountsApply(d.counts, { id: c, running: session ? session.running || 0 : 0 }) : d.counts }));
  const p = panel.getState();
  if (p.open && p.sid === c && p.view === "session") panel.setState({ tasks: session ? session.tasks : [] });
}
/** Another session opens (hook sessionOpen 183): the panel follows it (a task asked for there is chosen). */
export function bgOpened(id: string): void {
  bg.setState({ session: null });
  const p = panel.getState();
  if (!p.open) return;
  const selected = p.want || null;
  panel.setState({ sid: id, tasks: [], selected, want: null, buf: null, ...(selected ? { view: "session" as const } : {}), draw: { n: p.draw.n + 1, full: true } });
  withReq((m) => void m.bgLoadSession());
  if (selected) bgLoadOutput();
}
/** No session shows (hook sessionClose 173). */
export function bgClosed(): void {
  bg.setState({ session: null });
  const p = panel.getState();
  if (p.open) panel.setState({ sid: null, selected: null, buf: null });
}

/**
 * (Stage 4.8g, D243) The `background` events heard (the newest per session, numbered): a GET /api/background on its way
 * meanwhile applies them to its counts again (./requests.ts).
 */
export const heard = { n: 0, map: new Map<string, { n: number; d: unknown }>() };
/** `event: background` {id, running}: a session's running tasks changed. */
export function onBgEvent(ev: { data: unknown }): void {
  let d: { id?: unknown; running?: unknown };
  try { d = JSON.parse(String(ev.data)); } catch { return; }
  if (d && typeof d.id === "string") heard.map.set(d.id, { n: ++heard.n, d });
  const before = bg.getState().counts, next = bgCountsApply(before, d);
  if (next === before || (next[d.id as string] || 0) === (before[d.id as string] || 0)) return;
  bg.setState({ counts: next });
  page.renderSessions();
  if (panel.getState().open && panel.getState().view === "all") withReq((m) => void m.bgLoadAll());
}
/** `event: bg-output` {id, task, from, to, text} on the session's stream. */
export function onBgOutput(ev: { data: unknown }): void {
  let d: { id?: string; task?: string };
  try { d = JSON.parse(String(ev.data)); } catch { return; }
  const p = panel.getState();
  if (p.open && d && d.id === p.sid) withReq((m) => m.bgTailPiece(d)); // (Stage 12.4a, D631: its row's preview)
  if (!p.open || !d || d.id !== p.sid || d.task !== p.selected) return;
  if (p.loading || !p.buf) { const queue = [...p.queue, d]; if (queue.length > 400) queue.shift(); panel.setState({ queue }); return; }
  withReq((m) => m.bgPiece(d)); // (a buffer is ./requests.ts's: it is here, so this runs now)
}

/** Opens the panel on `view` ("all" with no session); `task` of session `sid`: that task chosen (its session opened first). */
export function openBg(view: "session" | "all" = "session", sid?: string, task?: string): void {
  const c = cur();
  if (!panel.getState().open) openSheet(panel, { view: "session", sid: c || null, tasks: bg.getState().session ? bg.getState().session!.tasks : [], all: [], selected: null, want: null, buf: null, loading: false, again: false, queue: [], follow: true, msg: "" });
  panel.setState({ view: view === "all" || !c ? "all" : "session" });
  if (task && sid && sid !== c) { panel.setState({ want: task }); page.openSession(sid); }
  else if (task) { panel.setState((x) => ({ selected: task, buf: null, follow: true, draw: { n: x.draw.n + 1, full: true } })); bgLoadOutput(); }
  focusClose.next = true;
  loadView();
}
export function closeBg(refocus = false): void { closeSheet(panel, refocus); }
export function bgShow(view: "session" | "all"): void {
  if (!panel.getState().open) return;
  panel.setState({ view: view === "all" || !cur() ? "all" : "session" });
  loadView();
}
/** The panel's Close takes the focus once it is drawn after an opening. */
export const focusClose = { next: false };

