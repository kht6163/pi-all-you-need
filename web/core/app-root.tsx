// The page's one React root (Stage 8.9e, D438; design 8.9 S1 §2.1, §2.7; was web/core/shell-start.ts + Shell.tsx
// drawShell): #root draws <App> = the frame (web/core/Shell.tsx, its hosts are web/core/places.tsx HostParts) and the
// layers (web/core/layers.ts Layers: the sheets, portaled into #layers and from there to the body's end as before).
// web/core/boot.ts: drawApp first (the page and the features find the frame's nodes by id), then the page and every
// feature (they register their parts), then drawParts (one commit fills every place). Places are held until then.
import { createElement, Fragment } from "react";
import { createPortal, flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { Shell } from "./Shell.tsx";
import { Layers } from "./layers.ts";
import { holdParts, releaseParts } from "./places.tsx";

let root: Root | null = null;
let rootEl: Element | null = null;

/** The frame and the layers (into #layers, when the page has it). */
export function App({ layers }: { layers: Element | null }) {
  return createElement(Fragment, null, createElement(Shell), layers ? createPortal(createElement(Layers), layers) : null);
}

/** Draws the frame into `el` (the page's #root) before it returns; its places stay empty until drawParts. */
export function drawApp(el: Element): Root {
  holdParts();
  root = createRoot(el);
  rootEl = el;
  const layers = typeof document !== "undefined" ? document.getElementById("layers") : null;
  flushSync(() => root!.render(createElement(App, { layers })));
  return root;
}

/** Every place draws its parts (one commit, before this returns): after every feature registered. */
export function drawParts(): void { releaseParts(); }

/** The app's root and its element (tests). */
export const appRoot = (): { root: Root | null; el: Element | null } => ({ root, el: rootEl });

/** Test only: unmount the app's root. */
export function unmountApp(): void {
  const r = root;
  root = null; rootEl = null;
  r?.unmount();
}
