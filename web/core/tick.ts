// One shared clock for "N s ago" texts (Stage 8.1d, D415): a single interval while any component listens, none
// otherwise (app.js's tickFns do the same for the vanilla parts).
import { useSyncExternalStore } from "react";

export const TICK_MS = 1000;
/**
 * A shared clock: `tick` runs as the first listener subscribes and every `ms` after, then every listener is called; one
 * interval while any listens, none otherwise (the sidebar's minute clock is one too).
 */
export function every(ms: number, tick: () => void) {
  const subs = new Set<() => void>();
  let timer: ReturnType<typeof setInterval> | null = null;
  return {
    subs,
    subscribe(f: () => void): () => void {
      subs.add(f);
      if (!timer) { tick(); timer = setInterval(() => { tick(); for (const g of [...subs]) g(); }, ms); }
      return () => { subs.delete(f); if (!subs.size && timer) { clearInterval(timer); timer = null; } };
    },
  };
}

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
  for (const g of [...sec.subs]) g();
}

const sec = every(TICK_MS, () => { now = clock(); });

/** Date.now(), refreshed every TICK_MS while the component is mounted. */
export function useNow(): number {
  return useSyncExternalStore(sec.subscribe, () => now, () => now);
}

/** How many components listen (tests). */
export const tickListeners = (): number => sec.subs.size;
