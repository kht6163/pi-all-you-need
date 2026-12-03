// Background tasks (Stage 3.9v, D180; React since Stage 8.2l): every session's running counts, the open session's
// state.background, the switch and its limit as last seen, and the panel's state. The vanilla page's streams write here
// through the bridge: `event: background` (153), a stream's `open` (173), `event: bg-output` (163, the session's), and
// its state (hook state 193; sessionOpen 183, sessionClose 173).
import { createStore } from "zustand/vanilla";
import { api } from "../../core/api.ts";
import { legacy } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";
import { closeSheet, openSheet, sheetClosed, type SheetState } from "../../core/sheet.tsx";

export type Task = { id: string; sessionId?: string; command?: string; status?: string; pid?: number; startedAt?: number; [k: string]: unknown };
export type Buf = { from: number; to: number; text: string; trimmed: boolean };
export type BgPanel = SheetState & {
  view: "session" | "all"; sid: string | null; tasks: Task[]; all: Task[]; selected: string | null; want: string | null;
  buf: Buf | null; loading: boolean; again: boolean; queue: unknown[]; follow: boolean; msg: string;
  /** Bumped when the output must be drawn whole again (a new buffer); `add`: the text a piece appended. */
  draw: { n: number; full: boolean };
};
export type BgData = { counts: Record<string, number>; session: { running?: number; limit?: number; tasks: Task[] } | null; info: { enabled: boolean | null; limit: number | null } };

export const bg = createStore<BgData>(() => ({ counts: {}, session: null, info: { enabled: null, limit: null } }));
export const panel = createStore<BgPanel>(() => ({ ...sheetClosed(), view: "session", sid: null, tasks: [], all: [], selected: null, want: null, buf: null, loading: false, again: false, queue: [], follow: true, msg: "", draw: { n: 0, full: true } }));

type ApiError = Error & { code?: string; params?: Record<string, unknown> };
type Lent = { currentSession?: () => string; renderSessions?: () => void; openSession?: (id: string) => void; knownSessions?: () => { id: string; title?: string; archived?: boolean }[] };
export const L = () => legacy() as Lent;
export const lib = (): any => (globalThis as any).PiaynLib ?? {};
export const loggedOut = (err: unknown) => err instanceof Error && err.message === "unauthorized" && !(err as ApiError).code;
export const errText = (err: unknown) => { const e = err as ApiError; return lib().requestErrorText(e?.code, e?.message, e?.params); };
const cur = () => L().currentSession?.() || "";

/** The running tasks of the open session (its state's count, else the list's). */
export function pillCount(d: BgData, current: string): number {
  return current ? (d.session ? d.session.running || 0 : d.counts[current] || 0) : 0;
}

/** The open session's state (hook state 193): its tasks; the panel's session view follows it. */
export function bgFromState(state: { background?: { running?: number; tasks?: Task[] } } | null): void {
  const b = state && state.background;
  const session = b && Array.isArray(b.tasks) ? (b as BgData["session"]) : null;
  const c = cur();
  bg.setState((d) => ({ session, counts: c ? lib().bgCountsApply(d.counts, { id: c, running: session ? session.running || 0 : 0 }) : d.counts }));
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
  void bgLoadSession();
  if (selected) void bgLoadOutput();
}
/** No session shows (hook sessionClose 173). */
export function bgClosed(): void {
  bg.setState({ session: null });
  const p = panel.getState();
  if (p.open) panel.setState({ sid: null, selected: null, buf: null });
}

/**
 * (Stage 4.8g, D243) GET /api/background answers in the order asked (an answer older than one taken is left out), and
 * the `background` events heard while it was on its way are applied to its counts again (the newest event per session,
 * numbered), as the open session's own state.
 */
let asked = 0, taken = 0, heardN = 0;
const heard = new Map<string, { n: number; d: unknown }>();
function countsTaken(r: { running?: unknown }, ask: number, h: number): Record<string, number> | null {
  if (ask < taken) return null;
  taken = ask;
  let next = lib().bgCountsOf(r.running);
  for (const { n, d } of heard.values()) if (n > h) next = lib().bgCountsApply(next, d);
  const s = bg.getState().session, c = cur();
  if (c && s) next = lib().bgCountsApply(next, { id: c, running: s.running || 0 });
  return next;
}
function countsChanged(next: Record<string, number>): void {
  if (JSON.stringify(next) === JSON.stringify(bg.getState().counts)) return;
  bg.setState({ counts: next });
  L().renderSessions?.();
}
/** `event: background` {id, running}: a session's running tasks changed. */
export function onBgEvent(ev: { data: unknown }): void {
  let d: { id?: unknown; running?: unknown };
  try { d = JSON.parse(String(ev.data)); } catch { return; }
  if (d && typeof d.id === "string") heard.set(d.id, { n: ++heardN, d });
  const before = bg.getState().counts, next = lib().bgCountsApply(before, d);
  if (next === before || (next[d.id as string] || 0) === (before[d.id as string] || 0)) return;
  bg.setState({ counts: next });
  L().renderSessions?.();
  if (panel.getState().open && panel.getState().view === "all") void bgLoadAll();
}
/** GET /api/background: every session's running tasks (a stream (re)opened, the switch's card). */
export async function bgLoadCounts(): Promise<void> {
  const ask = ++asked, h = heardN;
  try {
    const r = (await api("/api/background")) as { running?: Task[]; enabled?: boolean; limit?: number };
    const next = countsTaken(r, ask, h);
    if (!next) return;
    bg.setState({ info: { enabled: r.enabled === true, limit: r.limit ?? null } });
    if (panel.getState().open && panel.getState().view === "all") panel.setState({ all: Array.isArray(r.running) ? r.running : [] });
    countsChanged(next);
  } catch {}
}
export async function bgLoadAll(): Promise<void> {
  const ask = ++asked, h = heardN;
  try {
    const r = (await api("/api/background")) as { running?: Task[]; enabled?: boolean; limit?: number };
    if (!panel.getState().open) return;
    const next = countsTaken(r, ask, h);
    if (!next) return; // (a newer answer is shown)
    bg.setState({ info: { enabled: r.enabled === true, limit: r.limit ?? null } });
    panel.setState({ all: Array.isArray(r.running) ? r.running : [] });
    countsChanged(next);
  } catch (err) { if (panel.getState().open && !loggedOut(err)) panel.setState({ msg: t("bg.loadFailed", { error: errText(err) }) }); }
}
export async function bgLoadSession(): Promise<void> {
  const sid = panel.getState().open ? panel.getState().sid : null;
  if (!sid) return;
  try {
    const r = (await api(`/api/sessions/${sid}/background`)) as { tasks?: Task[]; enabled?: boolean; limit?: number };
    if (!panel.getState().open || panel.getState().sid !== sid) return;
    bg.setState({ info: { enabled: r.enabled === true, limit: r.limit ?? null } });
    panel.setState({ tasks: Array.isArray(r.tasks) ? r.tasks : [] });
  } catch (err) { if (panel.getState().open && !loggedOut(err)) panel.setState({ msg: t("bg.loadFailed", { error: errText(err) }) }); }
}

/** Reads the end of the chosen task's output (or from the buffer's end after a gap), then the pieces that came meanwhile. */
export async function bgLoadOutput(fromEnd?: boolean): Promise<void> {
  const p = panel.getState();
  if (!p.open || !p.selected || !p.sid) return;
  if (p.loading) { panel.setState({ again: true }); return; }
  const sid = p.sid, id = p.selected, from = fromEnd && p.buf ? p.buf.to : undefined;
  panel.setState({ loading: true });
  try {
    const r = (await api(`/api/sessions/${sid}/background/${encodeURIComponent(id)}${from !== undefined ? `?from=${from}` : ""}`)) as { from: number; to: number; text?: string; task?: Task };
    const q = panel.getState();
    if (!q.open || q.sid !== sid || q.selected !== id) return;
    if (from !== undefined && q.buf && r.from === q.buf.to) {
      const m = lib().bgMerge(q.buf, { from: r.from, to: r.to, text: r.text });
      if (m) panel.setState({ buf: m, draw: { n: q.draw.n + 1, full: !!m.cut } });
    } else panel.setState({ buf: lib().bgBound({ from: r.from, to: r.to, text: r.text || "", trimmed: r.from > 0 }), draw: { n: q.draw.n + 1, full: true } });
    // its view (status, bytes) from the answer
    if (r.task) panel.setState((x) => ({ tasks: x.tasks.map((k) => (k.id === id ? r.task! : k)) }));
    const queue = panel.getState().queue;
    panel.setState({ queue: [] });
    for (const piece of queue) bgPiece(piece);
  } catch (err) {
    if (panel.getState().open && !loggedOut(err)) panel.setState({ msg: t("bg.loadFailed", { error: errText(err) }) });
  } finally {
    if (panel.getState().open) { const again = panel.getState().again; panel.setState({ loading: false, again: false }); if (again) void bgLoadOutput(true); }
  }
}
/** One `bg-output` piece of the chosen task: appended, or the rest read again after a gap. */
function bgPiece(piece: unknown): void {
  const p = panel.getState();
  if (!p.open || !p.buf) return;
  const m = lib().bgMerge(p.buf, piece);
  if (!m) { void bgLoadOutput(true); return; }
  if (m.add || m.cut) panel.setState({ buf: m, draw: { n: p.draw.n + 1, full: !!m.cut } });
  else panel.setState({ buf: m });
}
/** `event: bg-output` {id, task, from, to, text} on the session's stream. */
export function onBgOutput(ev: { data: unknown }): void {
  let d: { id?: string; task?: string };
  try { d = JSON.parse(String(ev.data)); } catch { return; }
  const p = panel.getState();
  if (!p.open || !d || d.id !== p.sid || d.task !== p.selected) return;
  if (p.loading || !p.buf) { const queue = [...p.queue, d]; if (queue.length > 400) queue.shift(); panel.setState({ queue }); return; }
  bgPiece(d);
}

/** Opens the panel on `view` ("all" with no session); `task` of session `sid`: that task chosen (its session opened first). */
export function openBg(view: "session" | "all" = "session", sid?: string, task?: string): void {
  const c = cur();
  if (!panel.getState().open) openSheet(panel, { view: "session", sid: c || null, tasks: bg.getState().session ? bg.getState().session!.tasks : [], all: [], selected: null, want: null, buf: null, loading: false, again: false, queue: [], follow: true, msg: "" });
  panel.setState({ view: view === "all" || !c ? "all" : "session" });
  if (task && sid && sid !== c) { panel.setState({ want: task }); L().openSession?.(sid); }
  else if (task) { panel.setState((x) => ({ selected: task, buf: null, follow: true, draw: { n: x.draw.n + 1, full: true } })); void bgLoadOutput(); }
  focusClose.next = true;
  if (panel.getState().view === "all") void bgLoadAll(); else void bgLoadSession();
}
export function closeBg(refocus = false): void { closeSheet(panel, refocus); }
export function bgShow(view: "session" | "all"): void {
  if (!panel.getState().open) return;
  panel.setState({ view: view === "all" || !cur() ? "all" : "session" });
  if (panel.getState().view === "all") void bgLoadAll(); else void bgLoadSession();
}
/** The panel's Close takes the focus once it is drawn after an opening. */
export const focusClose = { next: false };

/** Stop a task; the list asks again. */
export async function bgStop(sid: string | null | undefined, id: string, btn?: HTMLButtonElement | null): Promise<void> {
  if (!sid || !id) return;
  if (btn) btn.disabled = true;
  try {
    await api(`/api/sessions/${sid}/background/stop`, { method: "POST", body: JSON.stringify({ id }) });
    if (panel.getState().open) panel.setState({ msg: t("bg.stopped") });
    if (panel.getState().open && panel.getState().view === "all") void bgLoadAll(); else void bgLoadSession();
  } catch (err) {
    if (btn) btn.disabled = false;
    if (!loggedOut(err) && panel.getState().open) panel.setState({ msg: t("bg.stopFailed", { error: errText(err) }) });
  }
}
