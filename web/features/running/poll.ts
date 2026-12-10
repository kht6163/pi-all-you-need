// GET /api/running while a view that shows it is drawn (Stage 10.0c's board, moved here in Stage 10.8i, D536, for the
// home's running rows too, design BL P-a): asked at once, then every 5 s while a session works, else 15 s; never while
// the browser tab is hidden. One request loop and one answer for every view that asks (the board and the home are
// never shown together); `run.view` the answer read safely (lib/running.ts runningView), `run.steps` its steps by
// session (steps.ts stepsView). Only lazy chunks import it (the board's, the home's): never the first screen's.
// (Stage 11.5e) A session that starts working while it is asked (the list's `sessions` event made its row busy) is asked
// for in 400 ms, not at the next 5 s / 15 s tick (its Running row had no steps until then: up to 15 s on an idle board);
// an ask due while one is on its way goes when that one lands (it was put off to the next tick).
import { useEffect, useState } from "react";
import { api } from "../../core/api.ts";
import { stores } from "../../core/store.ts";
import { runningView } from "../../lib/running.ts";
import { stepsView, type Steps } from "./steps.ts";

/** The last answer; `subs` are drawn again after each (the board's filter draws from it without asking). */
export const run: { view: any; steps: Map<string, Steps>; subs: Set<() => void> } = { view: null, steps: new Map(), subs: new Set() };
let timer: ReturnType<typeof setTimeout> | 0 = 0, due = 0, asking = false, again = false, askers = 0;
let working = new Set<string>(), off: (() => void) | null = null;
function later(ms: number): void {
  clearTimeout(timer || undefined);
  due = Date.now() + ms;
  timer = setTimeout(() => void ask(), ms);
}
/** One ask, then the next one's timer while anyone asks (the subscribers drawn again after each answer). */
async function ask(): Promise<void> {
  timer = 0; due = 0;
  if (!askers) return;
  if (asking) { again = true; return; }
  if (!document.hidden) {
    asking = true;
    try { const raw = await api("/api/running"); run.view = runningView(raw); run.steps = stepsView(raw); } catch {} finally { asking = false; }
    for (const g of [...run.subs]) g();
  }
  if (askers && !timer) later(again ? 0 : run.view && run.view.sessions.some((s: any) => s.busy || s.linked) ? 5000 : 15000);
  again = false;
}
/** The list's sessions at work (their own run or their linked ones'). */
const atWork = (): Set<string> => new Set((stores().list.getState().sessions as any[]).filter((s) => s && (s.busy || s.linkedBusy)).map((s) => String(s.id)));
/** A session started working: asked in 400 ms (unless an ask is due sooner). */
function listChanged(): void {
  const now = atWork(), started = [...now].some((id) => !working.has(id));
  working = now;
  if (started && askers && !(due && due <= Date.now() + 400)) later(400);
}
/** The answer, asked while `on` (a view drawn that needs it): the first asker starts the loop, the last one's leaving stops it. */
export function useRunning(on = true): any {
  const [, draw] = useState(0);
  useEffect(() => {
    if (!on) return;
    const f = () => draw((n) => n + 1);
    run.subs.add(f);
    if (!askers++) { working = atWork(); off = stores().list.subscribe(listChanged); void ask(); }
    return () => { run.subs.delete(f); if (!--askers) { off?.(); off = null; clearTimeout(timer || undefined); timer = 0; due = 0; } };
  }, [on]);
  return run.view;
}
