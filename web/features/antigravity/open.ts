// Antigravity's run view, its door in the first chunk (Stage 9.5m, D451; design .wt/notes/9.5/design-agy.md §6.2): the
// view's code, its store and its stylesheet are one lazy chunk (./RunSheet.tsx), fetched the first time a run is opened
// (the background panel's and card's View steps, window.__piayn.openAgyRun). `gate.on`: the chunk was asked for, so the
// layers place draws the sheet (./index.ts); before that nothing of it is in the page.
import { createStore } from "zustand/vanilla";
import { chunk } from "../../core/chunk.ts";
import { withCss } from "../../core/css.ts";

type Run = typeof import("./RunSheet.tsx");
export const gate = createStore<{ on: boolean }>(() => ({ on: false }));
let mod: Run | null = null;
/** The chunk when it is here (the events' handlers do nothing before). */
export const runMod = (): Run | null => mod;
/** The chunk (fetched once). */
export const loadRun = (): Promise<Run> => chunk(withCss("antigravity", import("./RunSheet.tsx"))).then((m) => { mod = m; gate.setState({ on: true }); return m; });
/** Opens run `id` of session `sid` in the run view. */
export function openAgyRun(sid: string, id: string): void {
  void loadRun().then((m) => m.openRun(sid, id), () => {});
}
