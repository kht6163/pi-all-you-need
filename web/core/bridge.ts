// The bridge between the page (web/core/page, lib.js) and the React parts (Stage 8.1d, D415; design 8.0 §4.3). Since
// Stage 8.8m (D429) web/core/boot.ts makes window.PiaynBridge with install() once every feature registered ({ islands,
// provided, stores, mount, ... }; no ready: the boot is the bundle's own), and the page lends its names as imports of
// web/core/page-ref.ts (Stage 8.8p; a test's stand-in page: setPage).
//   page -> React: PiaynBridge.stores.me / .ui setState (applyMe, selectTab), PiaynBridge.mount(el, name, props), provided
//   React -> page: web/core/page-ref.ts (the page's api, backStack, ...), hook / sse / overlay (the page head's registries)
import { createElement, type ComponentType } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import type { BridgeShell } from "./globals.ts";
import { page } from "./page-ref.ts";
import { headMade } from "./page-head.ts";
import { stores, type Stores } from "./store.ts";

const islands = new Map<string, ComponentType<any>>();
const roots = new Map<Element, Root>();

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

/** (Stage 8.6a, D424) Renders `C` into `el` (again: new props, the same root): an island without a name (host parts, a feature's own node). */
export function mountComponent<P extends object>(el: Element, C: ComponentType<P>, props?: P): void {
  let root = roots.get(el);
  if (!root) {
    root = createRoot(el);
    roots.set(el, root);
    sweepSoon();
  }
  root.render(createElement(C as ComponentType<any>, props ?? {}));
}

/** mountComponent, drawn before it returns (as mountNow). */
export function mountComponentNow<P extends object>(el: Element, C: ComponentType<P>, props?: P): void {
  flushSync(() => mountComponent(el, C, props));
}

let sweeping = false;
/**
 * (Stage 8.2j, D418) Islands in nodes the vanilla page dropped (a log row's card gone with its session) end: after the
 * task that mounted a new one (the vanilla code that made its node has put it in the page by then).
 */
function sweepSoon(): void {
  if (sweeping) return;
  sweeping = true;
  queueMicrotask(() => {
    sweeping = false;
    for (const old of [...roots.keys()]) if (!old.isConnected) unmount(old);
  });
}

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
export function unmount(el: Element): void {
  const root = roots.get(el);
  if (!root) return;
  roots.delete(el);
  root.unmount();
}

/**
 * A React feature's handler on a page hub hook (App.on). (Stage 8.8e) The page's head (web/core/page-head.ts) when it
 * is made; else (a component test) the stand-in page's on (web/core/page-ref.ts setPage).
 */
export function hook(name: string, order: number, fn: (...a: any[]) => unknown): void {
  const on = headMade()?.App.on ?? (page.has("on") ? page.on : undefined);
  if (!on) throw new Error(`no vanilla hub for hook ${name}`);
  on(name, fn, order);
}

/** A React feature's handler on a vanilla SSE event (App.onSse; stream "both" | "session" | "list"), at its order. */
export function sse(event: string, fn: (ev: { data: unknown }) => unknown, order: number, stream = "both"): void {
  const on = headMade()?.App.onSse ?? (page.has("onSse") ? page.onSse : undefined);
  if (!on) throw new Error(`no vanilla hub for SSE ${event}`);
  on(event, fn, { stream, order });
}

/**
 * (Stage 8.2j, D418) A React layer in the vanilla overlay registry (App.overlay): `close` runs when the page closes the
 * overlays of an occasion in `closeOn` ("login", "hashchange", "open:overlay", ...), at that occasion's order.
 */
export function overlay(name: string, close: () => void, closeOn: Record<string, number>): void {
  const reg = (headMade()?.App.overlay ?? (page.has("overlay") ? page.overlay : undefined)) as ((n: string, o: { close: () => void; closeOn: Record<string, number> }) => void) | undefined; // (the head's App.overlay)
  if (!reg) throw new Error(`no vanilla hub for overlay ${name}`);
  reg(name, { close, closeOn });
}

const provided: Record<string, unknown> = {};
/**
 * (Stage 8.2d) What a React feature lends the vanilla app (and window.__piayn): PiaynBridge.provided[name]. The
 * page calls it through web/core/page/me.ts bridgeCall(name, ...args) (missing: nothing happens); window.__piayn reads it.
 */
export function provide(name: string, value: unknown): void {
  if (name in provided) throw new Error(`${name} provided twice`);
  provided[name] = value;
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
export function unmountAll(): void {
  for (const el of [...roots.keys()]) unmount(el);
}

/** Test only: unmount every island and forget the registered names. */
export function resetBridge(): void {
  unmountAll();
  islands.clear();
  for (const k of Object.keys(provided)) delete provided[k];
}
