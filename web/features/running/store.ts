// Running now and the subagents board (Stage 4.5a, D208; 3.8i, D152; one modal with two tabs since Stage 5.6b, D291;
// React since Stage 8.4b): their state, their opening, tabs and closing, and their asks (the first chunk's part: the
// streams' events and the sidebar's count reach them while the screens are not loaded yet).
//   Running now: GET /api/running, asked while its tab shows: on the `sessions` event, when a stream (re)opens, and on
// a timer (5 s while one works, 15 s otherwise; none while the browser tab is hidden). Each request is numbered: an
// answer a newer request passed is not shown, and the board kept for the next opening (shown at once while it asks
// again) is the answer to the newest request (lib runningTake). A request with no answer after RN_STALE_MS stops
// holding the next.
//   The subagents board: GET /api/subagents/board, one request at a time (one asked meanwhile runs after it), 3 s while
// one works, 15 s otherwise; its filter, search and pick are kept while the other tab shows, gone when the modal closes.
// Only the tab shown asks (the other's timer stops: `away`). An event's ask while a request is on its way stays (4.8g).
import { flushSync } from "react-dom";
import { createStore } from "zustand/vanilla";
import { chunk } from "../../core/chunk.ts";
import { page } from "../../core/page-ref.ts";
import { sheetClosed, type SheetState } from "../../core/sheet.tsx";
import { asideOpen, closeAside } from "../aside/aside.ts";

/** How often Running now asks again while one works / otherwise; how long an answer may take before the next ask goes anyway. */
export const RN_EVERY_MS = 5000, RN_IDLE_MS = 15000, RN_STALE_MS = 15000;
/** Two clicks (or taps) on the same square or sub-tile this close together open it (pi-pocket DOUBLE_MS). */
export const SB_DOUBLE_MS = 350;

// ---- the asks' timers (app.js pollLater / pollSoon, Stage 5.5y)
export type Poll = { timer: ReturnType<typeof setTimeout> | 0; due: number };
/** The next ask of `p` `ms` from now (`at`: that moment), calling `load`. */
export function pollLater(p: Poll, ms: number, load: () => unknown, at = Date.now() + ms): void {
  clearTimeout(p.timer || undefined);
  p.due = at;
  p.timer = setTimeout(load, ms);
}
/** Ask again soon (an event said something changed): one waiting ask in 400 ms, never put off by the next event. */
export function pollSoon(p: Poll | null, load: () => unknown): void {
  if (!p) return;
  const at = Date.now() + 400;
  if (p.due && p.due <= at) return;
  pollLater(p, 400, load, at);
}
export const stop = (p: Poll) => { clearTimeout(p.timer || undefined); p.timer = 0; p.due = 0; };

// ---- the modal and Running now's tab
export type Tab = "" | "sessions" | "subagents";
export type RnState = SheetState & {
  tab: Tab;
  /** Running now's tab not shown: it asks nothing. */
  away: boolean;
  view: any;
  /** The server's clock minus this browser's (ms). */
  offset: number;
  /** An answer came since it opened. */
  fresh: boolean;
  error: string;
  /** A failed Stop's line. */
  msg: string;
  /** A session picked on the timeline. */
  lit: string;
  /** Sessions whose Stop was sent. */
  stopping: string[];
  /** What takes the focus after the next drawing (a selector), and a counter that asks for it. */
  focus: { seq: number; to: string };
  /** The sidebar button's and the tabs' counts: the listed sessions at work; the subagents that need you. */
  count: number;
  needs: number;
};
export const rnInitial = (): RnState => ({ ...sheetClosed(), tab: "", away: false, view: null, offset: 0, fresh: false, error: "", msg: "", lit: "", stopping: [], focus: { seq: 0, to: "" }, count: 0, needs: 0 });
export const rnStore = createStore<RnState>(() => rnInitial());
export const rs = () => rnStore.getState();
export const rset = (p: Partial<RnState> | ((s: RnState) => Partial<RnState>)) => rnStore.setState(p as Partial<RnState>);

/** The board kept for the next opening: the newest request's answer ({seq, value: {view, offset}}; ./requests.ts sets it). */
export const keep: { v: { seq: number; value: { view: any; offset: number } } | null } = { v: null };

// (Stage 8.8w3, D432) The asks (GET /api/running and /api/subagents/board), Stop / Dismiss and the board's picks are
// ./requests.ts, a lazy chunk: the modal's opening asks for it, and its calls run in order once it is here (at once after).
type Req = typeof import("./requests.ts");
let req: Req | null = null;
/** ./requests.ts sets itself here as it loads. */
export const plugRequests = (m: Req): void => { req = m; };
const waiting: ((m: Req) => void)[] = [];
/** `f` with ./requests.ts: now when it is here, else (in the order asked) once it came. */
export function withReq(f: (m: Req) => void): void {
  if (req && !waiting.length) { f(req); return; }
  waiting.push(f);
  if (waiting.length === 1) void chunk(import("./requests.ts")).then((m) => { req = m; for (const g of waiting.splice(0)) g(m); });
}
/** Asks the focus for `to` once drawn. */
export function focusSoon(to: string): void { rset((s) => ({ focus: { seq: s.focus.seq + 1, to } })); }

/**
 * Opens the board on `tab` ("sessions", the default, or "subagents"); open already: shows that tab. Drawn before it
 * returns (the last board shows at once while it asks again).
 */
export function openRunning(tab: Tab = "sessions"): void {
  if (rs().open) { showTab(tab); return; }
  const opener = page.sheetOpener() ?? null;
  const kept = keep.v && keep.v.value;
  flushSync(() => {
    rset({ open: true, opener, refocus: false, tab: "", away: false, view: kept ? kept.view : null, offset: kept ? kept.offset : 0, fresh: false, error: "", msg: "", lit: "", stopping: [] });
    showTab(tab);
    // (a phone's keyboard comes up only when asked for: the subagents tab's search takes the focus on a wide screen)
    focusSoon(rs().tab === "subagents" && (page.desktop() ?? true) ? '#sb-board [data-ui-key="sb-q"]' : "#rn-close");
  });
  withReq((m) => m.sessionsStart(rs().tab === "sessions"));
}
/**
 * Shows tab `tab` of the open board: its tab chosen, its pane shown, the other's asks stopped (its view kept for when it
 * shows again), this one's asked for. No history: the board is one layer.
 */
export function showTab(tab: Tab): void {
  const s = rs();
  if (!s.open) return;
  const to: Tab = tab === "subagents" ? "subagents" : "sessions";
  if (s.tab === to) return;
  if (to === "subagents") {
    rset({ tab: to, away: true });
    withReq((m) => { m.sessionsPause(); m.boardShow(); });
    return;
  }
  withReq((m) => m.boardHide());
  const back = s.away;
  rset({ tab: to, away: false });
  if (back) withReq((m) => m.loadRunning()); // (the first showing asks from openRunning, after the focus is placed)
}
/** The tab the board shows: "sessions", "subagents", or "" when it is closed. */
export const runningTab = (): Tab => (rs().open ? rs().tab : "");
/** Closes it; refocus: the focus goes back to where it was opened from. The registry's close is the quiet one. */
export function closeRunning(refocus = false): void {
  if (!rs().open) return;
  withReq((m) => { m.sessionsEnd(); m.boardEnd(); }); // (the subagents tab's state goes with it)
  rset({ open: false, refocus, tab: "", msg: "", lit: "", stopping: [] });
}

/** A pin picked: its session's row is lit (again: not). */
export function rnLight(sid: string): void { rset((s) => ({ lit: s.lit === sid ? "" : sid })); }

let countQueued = false;
/** The sidebar button's count and the tabs': the listed sessions at work (a run of their own, or their linked sessions'); the subagents that need you (every row's failedAgents). Once per task. */
export function syncCount(now = false): void {
  if (countQueued && !now) return;
  countQueued = true;
  const run = () => {
    countQueued = false;
    const shown = ((page.knownSessions() ?? []) as any[]).filter((s) => s && !s.archived);
    const count = new Set(shown.filter((s) => s.busy || s.linkedBusy).map((s) => s.id)).size;
    const needs = new Set(shown.flatMap((s) => (Array.isArray(s.failedAgents) ? s.failedAgents.map((a: string) => `${s.id}:${a}`) : []))).size;
    if (rs().count !== count || rs().needs !== needs) rset({ count, needs });
  };
  if (now) run(); else queueMicrotask(run);
}
/** A session started or stopped working, or a stream (re)opened: the counts, and the tab shown asks again soon. */
export function onRunningActivity(): void { syncCount(); if (rs().open && !rs().away) withReq((m) => m.runningSoon()); }

// ---- the subagents board's tab
export type SbState = {
  /** Made once per opening of the board (kept while another tab shows). */
  on: boolean;
  view: any;
  offset: number;
  error: string;
  filter: string;
  query: string;
  selected: string | null;
  /** A phone's detail bar closed: nothing is picked again until a pick. */
  unpicked: boolean;
  /** Rows showing every sub-tile. */
  unfolded: string[];
  away: boolean;
  /** The card's line (Stop or Dismiss refused, failed again). */
  msg: string;
  /** "<id>:<answeredAt>" asked. */
  dismissing: string | null;
  /** The square to take the focus after the next drawing (the arrows), and a counter. */
  focusCell: { seq: number; id: string };
};
export const sbInitial = (): SbState => ({ on: false, view: null, offset: 0, error: "", filter: "all", query: "", selected: null, unpicked: false, unfolded: [], away: false, msg: "", dismissing: null, focusCell: { seq: 0, id: "" } });
export const sbStore = createStore<SbState>(() => sbInitial());
export const ss = () => sbStore.getState();
export const sset = (p: Partial<SbState> | ((s: SbState) => Partial<SbState>)) => sbStore.setState(p as Partial<SbState>);
/** The board on its subagents tab (open already: that tab shows). */
export function openBoard(): void { openRunning("subagents"); }

/** Every session's busy changed, or a stream (re)opened: fetch again soon (its tab shown). */
export function onBoardActivity(): void { if (ss().on && !ss().away) withReq((m) => m.boardSoon()); }

// ---- (Stage 10.0c, D470) the board view: the sidebar's "List | Board" (place side.toggle) shows it in the main
// place (main.board) over the log, the sidebar its filter; not kept (a reload shows the list). Opening a session
// (the session store's sid changes) goes back to the list. Its body (BoardView.tsx) is a lazy chunk; while it shows,
// the sidebar's list and view radios are hidden and what is under it in .main too (running.css :has rules).
export type BvState = { on: boolean; project: string; expand: boolean };
export const bvInitial = (): BvState => ({ on: false, project: "", expand: true });
export const bvStore = createStore<BvState>(() => bvInitial());
/** The board view shown (true) or the list (false). */
export function showBoardView(on: boolean): void {
  if (bvStore.getState().on === on) return;
  // (Stage 10.1r, review R100 fix 2) the board needs the main place's whole width: a right panel open (the open
  // session's overview or Changes) closes, the focus staying where it is (the Board tab), not going back to the panel's opener
  if (on && asideOpen() !== null) {
    const at = document.activeElement;
    closeAside();
    if (at instanceof HTMLElement && at.isConnected && document.activeElement !== at) at.focus({ preventScroll: true });
  }
  bvStore.setState({ on });
}

/** Test only: closed, nothing kept. */
export function resetRunning(): void {
  showBoardView(false);
  bvStore.setState(bvInitial());
  req?.reset();
  keep.v = null;
  rnStore.setState(rnInitial());
  sbStore.setState(sbInitial());
}
