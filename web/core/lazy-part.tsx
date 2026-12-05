// A component in its own lazy chunk (Stage 8.8d, D432): a dialog or a part not on the first screen. The feature's
// index.ts keeps the registration (part, contribute, the hub's handlers); only the component's code waits for
// its chunk (web/core/chunk.ts: a failed import says "a new version"). It draws nothing until the chunk is there, so
// what the component shows (its box's hidden = false, the layer, the focus) comes after it has drawn.
//   part("plan-bar", lazyPart(() => import("./PlanBar.tsx").then((m) => m.PlanBar)));
// (Stage 9.1f, D442) `opts.frame`: drawn until the chunk is here — the empty, hidden element(s) the page finds by id (a
// menu's box: the e2e and the CSS find it; it shows only once the chunk drew it); `opts.early`: the chunk is fetched at
// the first idle after boot (web/core/after-boot.ts), so a later opening does not wait for it.
//   part("layers", lazyPart(() => import("./Menus.tsx").then((m) => m.Menus), { frame: MenuFrames, early: true }));
import { createElement, lazy, Suspense, type ComponentType } from "react";
import { afterBoot } from "./after-boot.ts";
import { chunk } from "./chunk.ts";

export function lazyPart<P extends object>(load: () => Promise<ComponentType<P>>, opts: { frame?: ComponentType<P>; early?: boolean } = {}): ComponentType<P> {
  let got: Promise<{ default: ComponentType<any> }> | null = null;
  const once = () => (got ??= chunk(load()).then((C) => ({ default: C as ComponentType<any> })));
  const Part = lazy(once);
  if (opts.early) afterBoot(once);
  const Frame = opts.frame;
  return function LazyPart(p: P) { return createElement(Suspense, { fallback: Frame ? createElement(Frame, p) : null }, createElement(Part, p)); };
}
