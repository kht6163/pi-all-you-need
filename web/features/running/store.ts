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
import { api } from "../../core/api.ts";
import { type ApiError } from "../../core/globals.ts";
import { page } from "../../core/page-ref.ts";
import { stores } from "../../core/store.ts";
import { t } from "../../core/i18n.ts";
import { sheetClosed, type SheetState } from "../../core/sheet.tsx";
import { peekOpen } from "../peek/store.ts";
import { requestErrorText } from "../../lib/core.ts";
import { runningTake, runningView } from "../../lib/running-first.ts";
import { boardGrid, boardMove, boardNeeds, boardNeedsList, boardRows, boardView } from "../../lib/subagents-board-first.ts";

const errText = (e: unknown) => { const x = e as ApiError; return requestErrorText(x.code || "", x.message, x.params); };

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
const stop = (p: Poll) => { clearTimeout(p.timer || undefined); p.timer = 0; p.due = 0; };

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
const rnInitial = (): RnState => ({ ...sheetClosed(), tab: "", away: false, view: null, offset: 0, fresh: false, error: "", msg: "", lit: "", stopping: [], focus: { seq: 0, to: "" }, count: 0, needs: 0 });
export const rnStore = createStore<RnState>(() => rnInitial());
const rs = () => rnStore.getState();
const rset = (p: Partial<RnState> | ((s: RnState) => Partial<RnState>)) => rnStore.setState(p as Partial<RnState>);

type RnPoll = Poll & { asked: number; inflight: number; again: boolean };
/** While it shows: Running now's asks. */
let rp: RnPoll | null = null;
/** Every request is numbered; the board kept for the next opening is the newest request's answer ({seq, value: {view, offset}}). */
let rnSeq = 0, rnKept: { seq: number; value: { view: any; offset: number } } | null = null;

/** Asks the focus for `to` once drawn. */
export function focusSoon(to: string): void { rset((s) => ({ focus: { seq: s.focus.seq + 1, to } })); }

/**
 * Opens the board on `tab` ("sessions", the default, or "subagents"); open already: shows that tab. Drawn before it
 * returns (the last board shows at once while it asks again).
 */
export function openRunning(tab: Tab = "sessions"): void {
  if (rs().open) { showTab(tab); return; }
  const opener = page.sheetOpener() ?? null;
  const kept = rnKept && rnKept.value;
  rp = { timer: 0, due: 0, asked: 0, inflight: 0, again: false };
  flushSync(() => {
    rset({ open: true, opener, refocus: false, tab: "", away: false, view: kept ? kept.view : null, offset: kept ? kept.offset : 0, fresh: false, error: "", msg: "", lit: "", stopping: [] });
    showTab(tab);
    // (a phone's keyboard comes up only when asked for: the subagents tab's search takes the focus on a wide screen)
    focusSoon(rs().tab === "subagents" && (page.desktop() ?? true) ? '#sb-board [data-ui-key="sb-q"]' : "#rn-close");
  });
  if (rs().tab === "sessions") void loadRunning();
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
    if (rp) stop(rp);
    boardShow();
    return;
  }
  boardHide();
  const back = s.away;
  rset({ tab: to, away: false });
  if (back) void loadRunning(); // (the first showing asks from openRunning, after the focus is placed)
}
/** The tab the board shows: "sessions", "subagents", or "" when it is closed. */
export const runningTab = (): Tab => (rs().open ? rs().tab : "");
/** Closes it; refocus: the focus goes back to where it was opened from. The registry's close is the quiet one. */
export function closeRunning(refocus = false): void {
  if (!rs().open) return;
  if (rp) stop(rp);
  rp = null;
  boardEnd(); // (the subagents tab's state goes with it)
  rset({ open: false, refocus, tab: "", msg: "", lit: "", stopping: [] });
}

/** Ask for the board (one request at a time, unless the one on its way is older than RN_STALE_MS), then again by the timer. */
export async function loadRunning(): Promise<void> {
  const me = rp;
  if (!me || !rs().open) return;
  if (rs().away) { stop(me); return; } // (another tab shows: showTab asks when this one does)
  if (me.inflight && Date.now() - me.inflight < RN_STALE_MS) { me.again = true; return; }
  stop(me);
  // a hidden tab asks nothing (the next timer, or the tab shown again, asks)
  if (document.hidden) { pollLater(me, RN_IDLE_MS, loadRunning); return; }
  const seq = ++rnSeq;
  me.asked = seq;
  me.inflight = Date.now();
  let view: any = null, failed: unknown = null;
  try { view = runningView(await api("/api/running")); } catch (err) { failed = err; }
  if (view) rnKept = runningTake(rnKept, seq, { view, offset: view.now ? view.now - Date.now() : 0 });
  if (rp !== me || me.asked !== seq) return; // the board closed, or a newer request of it passed this one
  me.inflight = 0;
  if (view) {
    const stopping = rs().stopping.filter((id) => view.sessions.some((s: { id: string; busy?: boolean }) => s.id === id && s.busy));
    rset({ view, offset: view.now ? view.now - Date.now() : 0, error: "", fresh: true, stopping });
  } else rset({ error: errText(failed) });
  if (me.again) { me.again = false; void loadRunning(); return; }
  // (Stage 4.8g, D243) an ask an event set while this request was on its way (runningSoon) stays
  if (me.due || rs().away) return;
  pollLater(me, rs().view && rs().view.sessions.some((s: { busy?: boolean; linked?: boolean }) => s.busy || s.linked) ? RN_EVERY_MS : RN_IDLE_MS, loadRunning);
}
/** Ask again soon (an event said something changed): one waiting ask, never put off by the next event. */
export function runningSoon(): void { pollSoon(rp, loadRunning); }

/** Stop a session's run (its Stop pill); the board asks again soon. */
export async function rnStop(id: string): Promise<void> {
  const me = rp;
  if (!me || rs().stopping.includes(id)) return;
  rset((s) => ({ stopping: [...s.stopping, id], msg: "" }));
  try { await api(`/api/sessions/${encodeURIComponent(id)}/abort`, { method: "POST" }); }
  catch (err) {
    if (rp !== me) return;
    rset((s) => ({ stopping: s.stopping.filter((x) => x !== id), msg: t("rn.stopFailed", { error: errText(err) }) }));
    return;
  }
  runningSoon();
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
export function onRunningActivity(): void { syncCount(); if (rs().open && !rs().away) runningSoon(); }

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
const sbInitial = (): SbState => ({ on: false, view: null, offset: 0, error: "", filter: "all", query: "", selected: null, unpicked: false, unfolded: [], away: false, msg: "", dismissing: null, focusCell: { seq: 0, id: "" } });
export const sbStore = createStore<SbState>(() => sbInitial());
const ss = () => sbStore.getState();
const sset = (p: Partial<SbState> | ((s: SbState) => Partial<SbState>)) => sbStore.setState(p as Partial<SbState>);
type SbPoll = Poll & { loading: boolean; again: boolean };
let bp: SbPoll | null = null;
/** The last click on a square ({id, at}): a second one soon after opens it. */
let lastClick: { id: string; at: number } | null = null;

/** The board's rows (lib boardRows). */
export const sbRows = (s: SbState = ss()): any[] => (s.view ? boardRows(s.view) : []);
/** The selected subagent (null when none, or it left the board). */
export function sbChosen(s: SbState = ss()): any {
  for (const r of sbRows(s)) for (const a of r.agents) if (a.id === s.selected) return a;
  return null;
}
/** The first that needs you, else the first square, when none is selected (or the selected one left). */
function autoPick(): void {
  const s = ss();
  if (!s.view || s.unpicked || sbChosen(s)) return;
  const rows = sbRows(s), first = boardNeedsList(rows)[0] || (rows[0] && rows[0].agents[0]);
  sset({ selected: first ? first.id : null });
}

/** The subagents tab shows: its state made once per opening of the board, drawn and asked for. */
export function boardShow(): void {
  if (!ss().on) { sbStore.setState(sbInitial()); sset({ on: true }); bp = { timer: 0, due: 0, loading: false, again: false }; lastClick = null; }
  sset({ away: false });
  void loadBoard();
}
/** Another tab shows: nothing is asked meanwhile (its timer stops); what it shows stays for when it shows again. */
export function boardHide(): void {
  if (!ss().on) return;
  sset({ away: true });
  if (bp) stop(bp);
}
/** The board closed: the tab's state goes. */
export function boardEnd(): void {
  if (!ss().on) return;
  if (bp) stop(bp);
  bp = null;
  sbStore.setState(sbInitial());
}
/** The board on its subagents tab (open already: that tab shows). */
export function openBoard(): void { openRunning("subagents"); }

/** Fetch the board (one request at a time: one asked meanwhile runs after it), then the next by the timer. */
export async function loadBoard(): Promise<void> {
  const me = bp;
  if (!me || !ss().on) return;
  if (ss().away) { stop(me); return; } // (another tab shows: boardShow asks when this one does)
  if (me.loading) { me.again = true; return; }
  stop(me);
  // a hidden tab asks nothing (the next timer, or the stream's events once it shows, ask again)
  if (document.hidden) { pollLater(me, 15000, loadBoard); return; }
  me.loading = true;
  try {
    const data = await api("/api/subagents/board");
    if (bp !== me) return;
    const view = boardView(data);
    sset((s) => ({ view, offset: view.now ? view.now - Date.now() : 0, error: "", dismissing: s.dismissing ? null : s.dismissing }));
    autoPick();
  } catch (err) {
    if (bp !== me) return;
    sset({ error: errText(err) });
  } finally {
    me.loading = false;
  }
  if (me.again) { me.again = false; void loadBoard(); return; }
  if (me.due || ss().away) return; // (Stage 4.8g, D243) an event's ask set while this one was on its way stays
  const working = !!ss().view && ss().view.sessions.some((s: { agents: { state: string }[] }) => s.agents.some((a) => a.state === "working"));
  pollLater(me, working ? 3000 : 15000, loadBoard);
}
/** Fetch again soon (an event said something changed): one waiting fetch, never put off by the next event. */
export function boardSoon(): void { pollSoon(bp, loadBoard); }
/** Every session's busy changed, or a stream (re)opened: fetch again soon (its tab shown). */
export function onBoardActivity(): void { if (ss().on && !ss().away) boardSoon(); }

/** Select a subagent (a square, a sub-tile, a Needs you row); the second click in a moment opens it. */
export function sbPick(id: string): void {
  const now = Date.now();
  if (lastClick && lastClick.id === id && now - lastClick.at < SB_DOUBLE_MS) { lastClick = null; sbGo(id); return; }
  lastClick = { id, at: now };
  sset((s) => ({ msg: s.selected !== id ? "" : s.msg, selected: id, unpicked: false }));
}
/** Moves the selection by an arrow key (the focus goes with it); false when the key moves nothing. */
export function sbMove(key: string): boolean {
  const s = ss();
  const to = boardMove(boardGrid(boardRows(s.view || { sessions: [] })), s.selected, key);
  if (!to) return false;
  sset((x) => ({ selected: to, unpicked: false, msg: "", focusCell: { seq: x.focusCell.seq + 1, id: to } }));
  return true;
}
/** A phone's card closed: nothing selected (nor picked again until a pick). */
export function sbUnpick(): void { sset({ selected: null, unpicked: true, msg: "" }); }
export function sbFilter(k: string): void { sset((s) => ({ filter: s.filter === k ? "all" : k })); }
export function sbQuery(q: string): void { sset({ query: q }); }
export function sbUnfold(id: string): void { sset((s) => ({ unfolded: s.unfolded.includes(id) ? s.unfolded.filter((x) => x !== id) : [...s.unfolded, id] })); }

/** Open a subagent (a square's second click, Enter): its preview over the board (the open session: the board closes). */
export function sbGo(id: string): void {
  if (id === (stores().session.getState().sid || "")) { closeRunning(false); return; }
  let a: any = null;
  for (const r of sbRows()) a = a || r.agents.find((x: { id: string }) => x.id === id) || null;
  peekOpen(id, { label: a ? a.name : "", kind: a && a.workflow ? "workflow" : "subagent", opener: document.activeElement });
}

/** The card's Stop: a workflow node's cancels the node (its run follows, Stage 5.2l), else the subagent's work. */
export async function boardStop(): Promise<void> {
  const a = sbChosen();
  if (!a || a.state !== "working") return;
  try {
    await (a.workflow
      ? api(`/api/sessions/${a.sid}/workflows/${a.workflow.run}/cancel`, { method: "POST", body: JSON.stringify({ nodes: [a.workflow.node] }) })
      : api(`/api/sessions/${a.id}/abort`, { method: "POST" }));
    sset({ msg: "" });
  } catch (err) {
    if (!ss().on) return;
    sset({ msg: t("sb.stopFailed", { error: errText(err) }) });
    return;
  }
  void loadBoard();
}
/** The card's Dismiss: a failure nobody needs to see again (a newer failure meanwhile: it stays, and says so). */
export async function boardDismiss(): Promise<void> {
  const a = sbChosen();
  if (!a || !boardNeeds(a)) return;
  sset({ dismissing: `${a.id}:${a.answeredAt}` });
  let r: any;
  try { r = await api("/api/subagents/dismiss", { method: "POST", body: JSON.stringify({ parent: a.sid, name: a.name, at: a.answeredAt }) }); }
  catch (err) { if (!ss().on) return; sset({ dismissing: null, msg: t("sb.dismissFailed", { error: errText(err) }) }); return; }
  if (!ss().on) return;
  if (r && r.newer) sset({ dismissing: null, msg: t("sb.notDismissed", { name: a.name }) });
  void loadBoard();
}

/** Test only: closed, nothing kept. */
export function resetRunning(): void {
  if (rp) stop(rp);
  if (bp) stop(bp);
  rp = bp = null;
  rnSeq = 0;
  rnKept = null;
  lastClick = null;
  rnStore.setState(rnInitial());
  sbStore.setState(sbInitial());
}
