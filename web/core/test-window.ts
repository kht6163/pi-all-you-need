// (Stage 8.9e, D438) What the features expose to the e2e: window.__piayn (web/core/test-window-late.ts, a lazy chunk
// since Stage 11.4i: the getters the steps read) and window.PiaynBridge.provided (its name and shape kept:
// tests/e2e.test.ts, tests/e2e.d/ext-switches.ts read it; since Stage 8.9i window.PiaynBridge is only { provided }).
// Only the registry is here, in the first chunk: every feature calls expose() as it registers.
const reg: Record<string, unknown> = {};
/** A feature's value under `name` for window.__piayn and the e2e (a name once: a second throws). */
export function expose(name: string, value: unknown): void {
  if (name in reg) throw new Error(`${name} provided twice`);
  reg[name] = value;
}
/** The registry itself (window.PiaynBridge.provided). */
export const exposed = (): Record<string, unknown> => reg;
/** Test only: forget every exposed name. */
export function resetExposed(): void { for (const k of Object.keys(reg)) delete reg[k]; }
