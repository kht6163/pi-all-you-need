// The page's small roots, an exception to its one React root (Stage 8.9e, D438; design 8.9 S1 §2.4): a part inside a
// node the page's lib DOM builds (a tool card's body in the log, made again whenever its entry changes) is drawn with a
// root of its own there. Each is drawn before domRoot returns (the page fills such a node and then measures or reads
// it at once: reconcile, find, the e2e). Roots in nodes the page dropped end after the task that made a new one
// (Stage 8.2j, D418: the vanilla code that made its node has put it in the page by then). When the cards are JSX
// (a later wave) this module goes.
import { createElement, type ComponentType } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";

const roots = new Map<Element, Root>();

/** Renders `C` with `props` into `el` (again: new props, the same root); drawn by React's scheduler. */
export function domRender<P extends object>(el: Element, C: ComponentType<P>, props?: P): void {
  let root = roots.get(el);
  if (!root) {
    root = createRoot(el);
    roots.set(el, root);
    sweepSoon();
  }
  root.render(createElement(C as ComponentType<any>, props ?? {}));
}

/** domRender, drawn before it returns. Not from inside a render. */
export function domRoot<P extends object>(el: Element, C: ComponentType<P>, props?: P): void {
  flushSync(() => domRender(el, C, props));
}

/** Ends the root in `el` (none: nothing). */
export function domUnmount(el: Element): void {
  const root = roots.get(el);
  if (!root) return;
  roots.delete(el);
  root.unmount();
}

/** How many such roots live (tests). */
export const domRootCount = (): number => roots.size;

let sweeping = false;
function sweepSoon(): void {
  if (sweeping) return;
  sweeping = true;
  queueMicrotask(() => {
    sweeping = false;
    for (const old of [...roots.keys()]) if (!old.isConnected) domUnmount(old);
  });
}

/** Test only: end every such root. */
export function domUnmountAll(): void {
  for (const el of [...roots.keys()]) domUnmount(el);
}
