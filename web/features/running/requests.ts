// Running now's and the subagents board's asks, Stop, Dismiss and the board's picks (Stage 8.8w3, D432: split from
// ./store.ts, which keeps the state, the opening, the tabs and the count in the first chunk and calls these through
// withReq). See ./store.ts for the rules (numbered requests, one at a time, the timers, `away`).
import { api } from "../../core/api.ts";
import { type ApiError } from "../../core/globals.ts";
import { stores } from "../../core/store.ts";
import { t } from "../../core/i18n.ts";
import { peekOpen } from "../peek/store.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { runningTake, runningView } from "../../lib/running.ts";
import { boardGrid, boardMove, boardNeeds, boardNeedsList, boardRows, boardView } from "../../lib/subagents-board.ts";
import { closeRunning, keep, plugRequests, pollLater, pollSoon, RN_IDLE_MS, RN_EVERY_MS, RN_STALE_MS, rnStore, rs, rset, SB_DOUBLE_MS, sbInitial, sbStore, ss, sset, stop, type Poll, type SbState } from "./store.ts";

const errText = (e: unknown) => { const x = e as ApiError; return requestErrorText(x.code || "", x.message, x.params); };

type RnPoll = Poll & { asked: number; inflight: number; again: boolean };
/** While it shows: Running now's asks. */
let rp: RnPoll | null = null;
/** Every request is numbered; the board kept for the next opening is the newest request's answer ({seq, value: {view, offset}}). */
let rnSeq = 0;

/** The board opened: Running now's asks begin (`ask`: its tab shows). */
export function sessionsStart(ask: boolean): void {
  if (!rs().open) return;
  rp = { timer: 0, due: 0, asked: 0, inflight: 0, again: false };
  if (ask) void loadRunning();
}
/** The subagents tab shows: Running now's timer stops. */
export function sessionsPause(): void { if (rp) stop(rp); }
/** The board closed. */
export function sessionsEnd(): void { if (rp) stop(rp); rp = null; }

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
  if (view) keep.v = runningTake(keep.v, seq, { view, offset: view.now ? view.now - Date.now() : 0 });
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

/** Test only: nothing kept. */
export function reset(): void {
  if (rp) stop(rp);
  if (bp) stop(bp);
  rp = bp = null;
  rnSeq = 0;
  keep.v = null;
  lastClick = null;
}

plugRequests({ sessionsStart, sessionsPause, sessionsEnd, loadRunning, runningSoon, rnStop, boardShow, boardHide, boardEnd, loadBoard, boardSoon, sbRows, sbChosen, sbPick, sbMove, sbUnpick, sbFilter, sbQuery, sbUnfold, sbGo, boardStop, boardDismiss, reset });
