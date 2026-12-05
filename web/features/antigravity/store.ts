// Antigravity's run view: its state and requests (Stage 9.5m, D451; the lazy chunk's: ./RunSheet.tsx imports it).
// GET /api/sessions/:id/antigravity/<bg>/steps?since&gen&tail (src/features/antigravity.ts): a fresh answer (a gen this
// view did not have) replaces the steps, a later one merges the steps that changed (by key, in their order). It is read
// again 300 ms after the open run printed (`bg-output`, ./index.ts 154), when the stream opened again (164: fresh), when
// the session's background tasks say the run's status changed (the background store), and for earlier steps. One
// request at a time; one asked meanwhile runs after it. Stop is the background route's; steer posts to the run's steer
// route only while the server says it has one (steer.route: 9.5k).
import { createStore } from "zustand/vanilla";
import { api } from "../../core/api.ts";
import { t } from "../../core/i18n.ts";
import { page } from "../../core/page-ref.ts";
import { closeSheet, openSheet, sheetClosed, type SheetState } from "../../core/sheet.tsx";
import { requestErrorText } from "../../lib/core-errors.ts";
import { bg } from "../background/store.ts";
import "./errors.ts"; // (Stage 9.5l) the agy_* request error codes' texts

export type Usage = { input: number; output: number; thinking: number; cacheRead: number; total: number };
export type Step = {
  key: string; seq: number; rev: number; kind: string; state: string; seconds?: number; text?: string; hasReport?: boolean; opening?: boolean;
  thinking?: number; usage?: Usage; name?: string; detail?: string; path?: string; args?: Record<string, unknown>; output?: string; exit?: number;
  outputCut?: number; error?: string; plan?: { status: string; title: string }[]; agents?: { type?: string; role?: string; prompt?: string }[];
};
export type Meta = {
  conversationId?: string; model?: string; agent?: string; mode?: string; usage?: Usage; steps?: number; report?: Record<string, unknown>; reportError?: string;
  result?: { status?: string; error?: string; finishedReason?: string; seconds?: number; turns?: number; usage?: Usage };
};
export type RunInfo = { id: string; status: string; outcome?: string; code?: number | null; startedAt?: number; endedAt?: number; folder?: string; mode?: string; model?: string; agent?: string; conversation?: string; resumedFrom?: string; resumedAs?: string; stopped?: string };
export type Steer = { route: boolean; can: boolean; reason?: string };
export type SentSteer = { ts: number; from: string; message: string; delivered: boolean };
export type RunView = SheetState & {
  sid: string | null; id: string | null; gen: string; rev: number; steps: Step[]; earlier: number; tail: number; gone: number; more: boolean;
  brief: string; meta: Meta | null; run: RunInfo | null; summary: string; steer: Steer | null; steers: SentSteer[]; msg: string; loaded: boolean; raw: string | null;
};

export const TAIL = 300;
const blank = () => ({ sid: null, id: null, gen: "", rev: 0, steps: [], earlier: 0, tail: TAIL, gone: 0, more: false, brief: "", meta: null, run: null, summary: "", steer: null, steers: [], msg: "", loaded: false, raw: null });
export const view = createStore<RunView>(() => ({ ...sheetClosed(), ...blank() }));

const live = (r: RunInfo | null) => !!r && (r.status === "running" || r.status === "starting");
const errText = (e: unknown) => { const x = e as Error & { code?: string; params?: Record<string, unknown> }; return requestErrorText(x?.code, x?.message, x?.params); };

let busy = false, again = false, timer: ReturnType<typeof setTimeout> | undefined;
/** The open run's steps read (`fresh`: all again). */
export async function load(fresh = false): Promise<void> {
  if (fresh) view.setState({ gen: "" });
  if (busy) { again = true; return; }
  const v = view.getState();
  if (!v.open || !v.sid || !v.id) return;
  busy = true;
  const { sid, id } = v;
  try {
    const q = `since=${v.gen ? v.rev : 0}${v.gen ? `&gen=${v.gen}` : ""}&tail=${v.tail}`;
    const d = (await api(`/api/sessions/${sid}/antigravity/${id}/steps?${q}`)) as { gen: string; rev: number; fresh: boolean; more: boolean; gone: number; earlier?: number; brief?: string; steps: Step[]; meta: Meta; run: RunInfo; summary: string; steer: Steer; steers?: SentSteer[] };
    const now = view.getState();
    if (!now.open || now.sid !== sid || now.id !== id) return;
    let steps: Step[];
    if (d.fresh || !now.gen) steps = d.steps;
    else {
      const by = new Map(now.steps.map((s) => [s.key, s]));
      for (const s of d.steps) by.set(s.key, s);
      steps = [...by.values()].sort((a, b) => a.seq - b.seq);
    }
    view.setState({
      gen: d.gen, rev: d.rev, steps, ...(d.fresh || !now.gen ? { earlier: d.earlier ?? 0, brief: d.brief ?? "" } : {}), gone: d.gone, more: d.more,
      meta: d.meta, run: d.run, summary: d.summary, steer: d.steer, steers: Array.isArray(d.steers) ? d.steers : [], loaded: true,
    });
    if (d.more) again = true;
  } catch (e) {
    if (view.getState().open) view.setState({ msg: t("agy.run.loadFailed", { error: errText(e) }), loaded: true });
  } finally {
    busy = false;
    if (again) { again = false; void load(); }
  }
}
/** Read again soon (output came: one read per 300 ms while it keeps coming — not put off by each piece). */
function soon(): void {
  if (timer !== undefined) return;
  timer = setTimeout(() => { timer = undefined; void load(); }, 300);
}

/** Opens run `id` of session `sid` (another run: from the start). */
export function openRun(sid: string, id: string): void {
  const v = view.getState();
  if (v.open && (v.sid !== sid || v.id !== id)) view.setState({ ...blank() });
  if (!openSheet(view, { ...(v.open ? {} : blank()), sid, id })) view.setState({ sid, id, msg: "" });
  void load(true);
}
export function closeRun(refocus = false): void {
  clearTimeout(timer);
  timer = undefined;
  closeSheet(view, refocus);
}
/** `event: bg-output` {id, task, …} of the session's stream: the open run printed. */
export function onOutput(ev: { data: unknown }): void {
  const v = view.getState();
  if (!v.open) return;
  let d: { id?: string; task?: string };
  try { d = JSON.parse(String(ev.data)); } catch { return; }
  if (d && d.id === v.sid && d.task === v.id) soon();
}
/** The session's stream opened again (events may have been missed). */
export function onReopen(): void { if (view.getState().open) void load(true); }
/** Earlier steps: the tail grows by TAIL, all again. */
export function showEarlier(): void {
  view.setState((v) => ({ tail: v.tail + TAIL }));
  void load(true);
}
/** The run's status the session's background tasks give changed: read again (its end). */
bg.subscribe((d) => {
  const v = view.getState();
  if (!v.open || !v.run || v.sid !== page.currentSession()) return;
  const task = d.session?.tasks.find((x) => x.id === v.id);
  if (task && task.status !== v.run.status) soon();
});

/** Stop (the background tasks' stop: a person's). */
export async function stopRun(btn?: HTMLButtonElement | null): Promise<void> {
  const { sid, id } = view.getState();
  if (!sid || !id) return;
  if (btn) btn.disabled = true;
  try {
    await api(`/api/sessions/${sid}/background/stop`, { method: "POST", body: JSON.stringify({ id }) });
    view.setState({ msg: t("agy.run.stopped") });
    soon();
  } catch (e) {
    if (btn) btn.disabled = false;
    view.setState({ msg: t("agy.run.stopFailed", { error: errText(e) }) });
  }
}
/** The raw output's end (the background task's), or back to the steps. */
export async function toggleRaw(): Promise<void> {
  const { sid, id, raw } = view.getState();
  if (raw !== null) { view.setState({ raw: null }); return; }
  try {
    const d = (await api(`/api/sessions/${sid}/background/${id}`)) as { text?: string };
    view.setState({ raw: String(d.text ?? "").slice(-20_000) });
  } catch (e) { view.setState({ msg: t("agy.run.loadFailed", { error: errText(e) }) }); }
}
/** (9.5k) Sends `message` to the running run (only while the server says it has the route). */
export async function steerRun(message: string): Promise<boolean> {
  const { sid, id, steer } = view.getState();
  if (!sid || !id || !steer?.route || !message.trim()) return false;
  try {
    await api(`/api/sessions/${sid}/antigravity/${id}/steer`, { method: "POST", body: JSON.stringify({ message }) });
    view.setState({ msg: t("agy.run.steerSent") });
    soon();
    return true;
  } catch (e) {
    view.setState({ msg: t("agy.run.steerFailed", { error: errText(e) }) });
    return false;
  }
}
export const runLive = live;
