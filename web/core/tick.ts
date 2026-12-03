// One shared clock for "N s ago" texts (Stage 8.1d, D415): a single interval while any component listens, none
// otherwise (app.js's tickFns do the same for the vanilla parts).
import { useSyncExternalStore } from "react";

export const TICK_MS = 1000;
const subs = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;
let now = Date.now();

function subscribe(f: () => void): () => void {
  subs.add(f);
  if (!timer) {
    now = Date.now();
    timer = setInterval(() => { now = Date.now(); for (const g of [...subs]) g(); }, TICK_MS);
  }
  return () => {
    subs.delete(f);
    if (!subs.size && timer) { clearInterval(timer); timer = null; }
  };
}

/** Date.now(), refreshed every TICK_MS while the component is mounted. */
export function useNow(): number {
  return useSyncExternalStore(subscribe, () => now, () => now);
}

/** How many components listen (tests). */
export const tickListeners = (): number => subs.size;
