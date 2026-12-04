// A React feature's handler on the page hub's hooks (Stage 8.9e, D438; was web/core/bridge.ts hook): the page's head
// (web/core/page-head.ts App.on) when it is made, else (a component test) the stand-in page's on (web/core/page-ref.ts
// setPage). web/core/entries.ts entry and web/core/lifecycle.ts onState / onOpen / onClose / onForget stand on it.
import { headMade } from "./page-head.ts";
import { page } from "./page-ref.ts";

/** Adds `fn` to hook `name` at `order` (App.on's list: one numbering with the page's own handlers). */
export function hook(name: string, order: number, fn: (...a: any[]) => unknown): void {
  const on = headMade()?.App.on ?? (page.has("on") ? page.on : undefined);
  if (!on) throw new Error(`no vanilla hub for hook ${name}`);
  on(name, fn, order);
}
