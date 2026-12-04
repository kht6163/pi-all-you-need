// The incoming-automation sheet's state (Stage 5.6l, D295; React since Stage 8.5i, was app.d/incoming.js `inc`): its
// frame (open, opener, refocus) and what it shows: the session, its state (null: not known yet; the open session's from
// its state hook, another's from GET /state), that GET's error, the webhooks (GET /api/webhooks: undefined loading, null
// failed) and the switches (GET /api/extensions, the same). Each opening has a number: an answer for an older one, or
// one that comes after it closed, is dropped.
import { flushSync } from "react-dom";
import { createStore } from "zustand/vanilla";
import { bridgeShell, legacy, loggedOut, type ApiError } from "../../core/globals.ts";
import { closeSheet, openSheet, sheetClosed, type SheetState } from "../../core/sheet.tsx";

export type IncState = SheetState & { run: number; sid: string; state: unknown; stateErr: ApiError | null; hooks: unknown; switches: unknown };
export const inc = createStore<IncState>(() => ({ ...sheetClosed(), run: 0, sid: "", state: null, stateErr: null, hooks: undefined, switches: undefined }));

type Lent = { api?: (p: string) => Promise<unknown>; currentSession?: () => string; lastState?: () => unknown; extSwitches?: () => Promise<unknown> };
const L = () => legacy() as Lent;

/** Session `id`'s sheet (open already: it shows this one, its opener kept); its state, the webhooks and the switches asked now. */
export function openIncoming(id: string): void {
  const sid = String(id), s = inc.getState();
  const mine = sid === L().currentSession?.() ? L().lastState?.() ?? null : null;
  const fresh = { run: s.run + 1, sid, state: mine, stateErr: null, hooks: undefined, switches: undefined };
  // (drawn in this task: the sheet's first frame, D325)
  const show = () => { if (s.open) inc.setState(fresh); else openSheet(inc, fresh); };
  try { flushSync(show); } catch { show(); }
  void load(inc.getState().run);
}
/** It closes; `refocus`: the focus back to where it was opened from. */
export function closeIncoming(refocus = false): void {
  // (drawn in this task: the focus is back on the opener before incGo's next sheet reads where the focus is)
  try { flushSync(() => closeSheet(inc, refocus)); } catch { closeSheet(inc, refocus); }
}

/** What opening `run` asks for (each answer drawn when it comes; a sheet closed or opened again meanwhile takes none). */
async function load(run: number): Promise<void> {
  const take = (patch: Partial<IncState>) => { const s = inc.getState(); if (s.open && s.run === run) inc.setState(patch); };
  const s = inc.getState(), jobs: Promise<unknown>[] = [];
  if (!s.state) jobs.push((L().api?.(`/api/sessions/${encodeURIComponent(s.sid)}/state`) ?? Promise.reject(new Error("no api"))).then((st) => take({ state: st }), (err) => { if (!loggedOut(err)) take({ stateErr: err as ApiError }); }));
  jobs.push((L().api?.("/api/webhooks") ?? Promise.reject(new Error("no api"))).then((r) => take({ hooks: r }), (err) => { if (!loggedOut(err)) take({ hooks: null }); }));
  jobs.push((L().extSwitches?.() ?? Promise.reject(new Error("no switches"))).then((r) => take({ switches: r }), (err) => { if (!loggedOut(err)) take({ switches: null }); }));
  await Promise.all(jobs);
}

/** The open session's sheet follows its state (a schedule sent or paused, a watch that ended): the state hook. */
export function incState(state: unknown): void {
  const s = inc.getState();
  if (s.open && state && s.sid === L().currentSession?.()) inc.setState({ state });
}

/** Leave the sheet for where a thing is changed: `back` gives the focus to the sheet's opener first (the next sheet's own opener then). */
export function incGo(back: boolean, run: () => void): void {
  closeIncoming(back);
  run();
}

/** What another React feature provided (PiaynBridge.provided[name]): called, or nothing. */
export function provided(name: string, ...a: unknown[]): unknown {
  const f = (bridgeShell()?.provided as Record<string, unknown> | undefined)?.[name];
  return typeof f === "function" ? (f as (...x: unknown[]) => unknown)(...a) : undefined;
}
