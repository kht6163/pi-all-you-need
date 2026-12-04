// One shared clock for "N s ago" texts (Stage 8.1d, D415): a single interval while any component listens, none
// otherwise (app.js's tickFns do the same for the vanilla parts).
import { useSyncExternalStore } from "react";

export const TICK_MS = 1000;
const subs = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;
let clock: () => number = Date.now;
let now = clock();

/** The page's clock: Date.now(), or the one a test fixed (setClock). */
export const clockNow = (): number => clock();
/**
 * (Stage 8.8y2) Tests: a fixed clock (`null`: Date.now again). The shared tick takes it at once and its listeners draw
 * again, so a text a component draws and the one a test works out read the same time (call it inside act).
 */
export function setClock(f: (() => number) | null): void {
  clock = f ?? Date.now;
  now = clock();
  for (const g of [...subs]) g();
}

function subscribe(f: () => void): () => void {
  subs.add(f);
  if (!timer) {
    now = clock();
    timer = setInterval(() => { now = clock(); for (const g of [...subs]) g(); }, TICK_MS);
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
