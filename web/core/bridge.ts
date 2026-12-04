// The bridge between the page (web/core/page, lib.js) and the React parts (Stage 8.1d, D415; design 8.0 §4.3). Since
// Stage 8.8m (D429) web/core/boot.ts makes window.PiaynBridge with install() once every feature registered ({ islands,
// provided, stores, mount, ... }; no ready: the boot is the bundle's own), and the page lends its names as imports of
// web/core/page-ref.ts (Stage 8.8p; a test's stand-in page: setPage).
//   page -> React: PiaynBridge.stores.me / .ui setState (applyMe, selectTab), PiaynBridge.mount(el, name, props), provided
//   React -> page: web/core/page-ref.ts (the page's api, backStack, ...), hook / sse / overlay (the page head's registries)
import type { ComponentType } from "react";
import { flushSync } from "react-dom";
import { domRender, domRoot, domUnmount, domUnmountAll } from "./dom-root.ts";
import type { BridgeShell } from "./globals.ts";
import { hook } from "./hub.ts";
import { sse } from "./sse.ts";
import { expose, exposed, resetExposed } from "./test-window.ts";
import { stores, type Stores } from "./store.ts";

const islands = new Map<string, ComponentType<any>>();

/** A component the vanilla app may mount by name (PiaynBridge.mount). A name is registered once. */
export function registerIsland<P>(name: string, Component: ComponentType<P>): void {
  if (islands.has(name)) throw new Error(`island ${name} registered twice`);
  islands.set(name, Component);
}

/** Renders island `name` into `el` (again: new props, the same root). Unknown name: an Error. */
export function mount<P extends object>(el: Element, name: string, props?: P): void {
  const C = islands.get(name);
  if (!C) throw new Error(`unknown island: ${name}`);
  mountComponent(el, C, props);
}

/** (Stage 8.6a, D424) Renders `C` into `el` (again: new props, the same root): an island without a name (host parts, a feature's own node).
 *  (Stage 8.9e) The roots are web/core/dom-root.ts's (one map, one sweep). */
export const mountComponent: <P extends object>(el: Element, C: ComponentType<P>, props?: P) => void = domRender;

/** mountComponent, drawn before it returns (as mountNow). */
export const mountComponentNow: <P extends object>(el: Element, C: ComponentType<P>, props?: P) => void = domRoot;

/**
 * (Stage 8.2j, D418) mount, drawn before it returns: a part of a node the vanilla page fills and then measures or reads
 * at once (a log row's card: reconcile, find, the e2e). Not from inside a React render.
 */
export function mountNow<P extends object>(el: Element, name: string, props?: P): void {
  flushSync(() => mount(el, name, props));
}

/** Mounts island `name` into the element with id `id` when the page has it (a page without it: nothing). */
export function mountById<P extends object>(id: string, name: string, props?: P): boolean {
  const el = typeof document !== "undefined" ? document.getElementById(id) : null;
  if (!el) return false;
  mount(el, name, props);
  return true;
}

/** Unmounts the island in `el` (none: nothing). */
export const unmount: (el: Element) => void = domUnmount;

// (Stage 8.9e, D438) hook, sse and overlay live in web/core/hub.ts, sse.ts and layers.ts; here until S1b (8.9f) moved
// every feature's import.
export { hook } from "./hub.ts";
export { sse } from "./sse.ts";
export { overlay } from "./layers.ts";

const provided: Record<string, unknown> = exposed(); // (Stage 8.9e: the test window's expose registry, one object)
/**
 * (Stage 8.2d) What a React feature lends the vanilla app (and window.__piayn): PiaynBridge.provided[name]. The
 * page calls it through web/core/page/me.ts bridgeCall(name, ...args) (missing: nothing happens); window.__piayn reads it.
 */
export function provide(name: string, value: unknown): void {
  expose(name, value);
}
/** (Stage 8.8r) What another React feature provided under `name` (window.PiaynBridge.provided: a test's stand-in shell's, else
 *  this page's; was globals.ts bridgeShell()). */
export function providedFn(name: string): unknown {
  const shell = (globalThis as unknown as { PiaynBridge?: { provided?: Record<string, unknown> } }).PiaynBridge;
  return (shell?.provided ?? provided)[name];
}

export type Bridge = BridgeShell & {
  stores: Stores;
  mount: typeof mount;
  unmount: typeof unmount;
  hook: typeof hook;
  sse: typeof sse;
  provided: Record<string, unknown>;
  islands: () => string[];
};

/** Makes window.PiaynBridge (a test's stand-in is filled in place): e2e reads its islands() and provided. */
export function install(): Bridge {
  const g = globalThis as unknown as { PiaynBridge?: BridgeShell };
  const shell = (g.PiaynBridge ??= {});
  return Object.assign(shell, { stores: stores(), mount, unmount, hook, sse, provided, islands: () => [...islands.keys()].sort() });
}

/** Test only: unmount every island (the names stay registered). */
export const unmountAll: () => void = domUnmountAll;

/** Test only: unmount every island and forget the registered names. */
export function resetBridge(): void {
  unmountAll();
  islands.clear();
  resetExposed();
}
