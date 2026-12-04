// A component in its own lazy chunk (Stage 8.8d, D432): a dialog or a part not on the first screen. The feature's
// index.ts keeps the registration (registerIsland, contribute, the hub's handlers); only the component's code waits for
// its chunk (web/core/chunk.ts: a failed import says "a new version"). It draws nothing until the chunk is there, so
// what the component shows (its box's hidden = false, the layer, the focus) comes after it has drawn.
//   registerIsland("ssh:ask", lazyPart(() => import("./AskDialog.tsx").then((m) => m.AskDialog)));
import { createElement, lazy, Suspense, type ComponentType } from "react";
import { chunk } from "./chunk.ts";

export function lazyPart<P extends object>(load: () => Promise<ComponentType<P>>): ComponentType<P> {
  const Part = lazy(() => chunk(load()).then((C) => ({ default: C as ComponentType<any> })));
  return function LazyPart(p: P) { return createElement(Suspense, { fallback: null }, createElement(Part, p)); };
}
