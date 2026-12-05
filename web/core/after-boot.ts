// After the first screen (Stage 9.1f, D442): chunks of UI not on the first screen (Settings > General's pane, the menus'
// inside, the fork menu, the Usage sheet's code) are fetched once the page has shown — at the first idle moment after
// the boot's showApp (web/core/boot-run.ts), once. So the first screen does not carry them, and a later first opening
// does not wait a round trip for them (an opening before they came waits: its frame stays hidden until the chunk is here).
//   afterBoot(() => import("./Menus.tsx"));   // a feature's index.ts or a lazy part's loader: fetched at that idle
// A loader registered after that idle runs at once. A failed chunk is the loader's (web/core/chunk.ts chunk: "a new
// version"); a throwing loader is skipped.
// (Stage 9.3k) startAfterBoot's promise settles once every loader it ran settled: the early chunks are here (a lazy
// part's Suspense was told before it — a test's `await act(async () => { await startAfterBoot(); })` ends with them
// drawn). A failed chunk never settles (web/core/chunk.ts), and so neither does this promise.

const waiting: (() => unknown)[] = [];
let started: Promise<unknown> | undefined, ran = false;

const call = (f: () => unknown) => { try { return Promise.resolve(f()).catch(() => {}); } catch {} };

/** Runs `load` at the first idle moment after the boot showed the page (already past it: now). */
export function afterBoot(load: () => unknown): void {
  if (ran) call(load);
  else waiting.push(load);
}

/** (web/core/boot-run.ts, once the page has shown) Starts the wait for the idle moment; again: the same promise (settled
 *  once the loaders run at that moment settled). */
export function startAfterBoot(): Promise<unknown> {
  return started ??= new Promise((done) => {
    const go = () => { ran = true; done(Promise.all(waiting.splice(0).map(call))); };
    const idle = (globalThis as { requestIdleCallback?: (f: () => void, o?: { timeout: number }) => unknown }).requestIdleCallback;
    if (typeof idle === "function") idle(go, { timeout: 4000 });
    else setTimeout(go, 0);
  });
}
