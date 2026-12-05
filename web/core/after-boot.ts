// After the first screen (Stage 9.1f, D442): chunks of UI not on the first screen (Settings > General's pane, the menus'
// inside, the fork menu, the Usage sheet's code) are fetched once the page has shown — at the first idle moment after
// the boot's showApp (web/core/boot-run.ts), once. So the first screen does not carry them, and a later first opening
// does not wait a round trip for them (an opening before they came waits: its frame stays hidden until the chunk is here).
//   afterBoot(() => import("./Menus.tsx"));   // a feature's index.ts or a lazy part's loader: fetched at that idle
// A loader registered after that idle runs at once. A failed chunk is the loader's (web/core/chunk.ts chunk: "a new
// version"); a throwing loader is skipped.

const waiting: (() => unknown)[] = [];
let started = false, ran = false;

const call = (f: () => unknown) => { try { void Promise.resolve(f()).catch(() => {}); } catch {} };

/** Runs `load` at the first idle moment after the boot showed the page (already past it: now). */
export function afterBoot(load: () => unknown): void {
  if (ran) call(load);
  else waiting.push(load);
}

/** (web/core/boot-run.ts, once the page has shown) Starts the wait for the idle moment; again: nothing. */
export function startAfterBoot(): void {
  if (started) return;
  started = true;
  const go = () => { ran = true; for (const f of waiting.splice(0)) call(f); };
  const idle = (globalThis as { requestIdleCallback?: (f: () => void, o?: { timeout: number }) => unknown }).requestIdleCallback;
  if (typeof idle === "function") idle(go, { timeout: 4000 });
  else setTimeout(go, 0);
}
