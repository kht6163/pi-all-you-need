// GET /api/running while a view that shows it is drawn (Stage 10.0c's board, moved here in Stage 10.8i, D536, for the
// home's running rows too, design BL P-a): asked at once, then every 5 s while a session works, else 15 s; never while
// the browser tab is hidden. One request loop and one answer for every view that asks (the board and the home are
// never shown together); `run.view` the answer read safely (lib/running.ts runningView), `run.steps` its steps by
// session (steps.ts stepsView). Only lazy chunks import it (the board's, the home's): never the first screen's.
import { useEffect, useState } from "react";
import { api } from "../../core/api.ts";
import { runningView } from "../../lib/running.ts";
import { stepsView, type Steps } from "./steps.ts";

/** The last answer; `subs` are drawn again after each (the board's filter draws from it without asking). */
export const run: { view: any; steps: Map<string, Steps>; subs: Set<() => void> } = { view: null, steps: new Map(), subs: new Set() };
let timer: ReturnType<typeof setTimeout> | 0 = 0, asking = false, askers = 0;
/** One ask, then the next one's timer while anyone asks (the subscribers drawn again after each answer). */
async function ask(): Promise<void> {
  timer = 0;
  if (!askers) return;
  if (!document.hidden && !asking) {
    asking = true;
    try { const raw = await api("/api/running"); run.view = runningView(raw); run.steps = stepsView(raw); } catch {} finally { asking = false; }
    for (const g of [...run.subs]) g();
  }
  if (askers && !timer) timer = setTimeout(() => void ask(), run.view && run.view.sessions.some((s: any) => s.busy || s.linked) ? 5000 : 15000);
}
/** The answer, asked while `on` (a view drawn that needs it): the first asker starts the loop, the last one's leaving stops it. */
export function useRunning(on = true): any {
  const [, draw] = useState(0);
  useEffect(() => {
    if (!on) return;
    const f = () => draw((n) => n + 1);
    run.subs.add(f);
    if (!askers++) void ask();
    return () => { run.subs.delete(f); if (!--askers && timer) { clearTimeout(timer); timer = 0; } };
  }, [on]);
  return run.view;
}
