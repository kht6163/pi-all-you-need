// The bridge between the vanilla app and the React parts while both live (Stage 8.1d, D415; design 8.0 §4.3; gone
// in 8.8). public/app.d/bridge.js makes window.PiaynBridge before this bundle runs ({ ready, resolve, legacy }); boot
// fills it with install() and resolves `ready` once every feature is registered, and app.js's boot waits for it.
//   vanilla -> React: PiaynBridge.stores.me / .ui setState (applyMe, selectTab), PiaynBridge.mount(el, name, props)
//   React -> vanilla: legacy() (app.js's api, backStack, App.on), PiaynBridge.hook(name, order, fn)
import { createElement, type ComponentType } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { bridgeShell, legacy, type BridgeShell } from "./globals.ts";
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
 * is made; else (a component test) the stand-in page's legacy().on.
 */
export function hook(name: string, order: number, fn: (...a: any[]) => unknown): void {
  const on = headMade()?.App.on ?? legacy().on;
  if (!on) throw new Error(`no vanilla hub for hook ${name}`);
  on(name, fn, order);
}

/** A React feature's handler on a vanilla SSE event (App.onSse; stream "both" | "session" | "list"), at its order. */
export function sse(event: string, fn: (ev: { data: unknown }) => unknown, order: number, stream = "both"): void {
  const on = headMade()?.App.onSse ?? legacy().onSse;
  if (!on) throw new Error(`no vanilla hub for SSE ${event}`);
  on(event, fn, { stream, order });
}

/**
 * (Stage 8.2j, D418) A React layer in the vanilla overlay registry (App.overlay): `close` runs when the page closes the
 * overlays of an occasion in `closeOn` ("login", "hashchange", "open:overlay", ...), at that occasion's order.
 */
export function overlay(name: string, close: () => void, closeOn: Record<string, number>): void {
  const reg = (headMade()?.App.overlay ?? legacy().overlay) as ((n: string, o: { close: () => void; closeOn: Record<string, number> }) => void) | undefined; // (app.js App.overlay)
  if (!reg) throw new Error(`no vanilla hub for overlay ${name}`);
  reg(name, { close, closeOn });
}

const provided: Record<string, unknown> = {};
/**
 * (Stage 8.2d) What a React feature lends the vanilla app (and window.__piayn): PiaynBridge.provided[name]. The
 * vanilla side calls it through app.d/bridge.js bridgeCall(name, ...args) (missing: nothing happens).
 */
export function provide(name: string, value: unknown): void {
  if (name in provided) throw new Error(`${name} provided twice`);
  provided[name] = value;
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

/** Fills window.PiaynBridge (made by app.d/bridge.js; a page without it gets a fresh one). */
export function install(): Bridge {
  const g = globalThis as unknown as { PiaynBridge?: BridgeShell };
  let shell = bridgeShell();
  if (!shell) {
    let resolve = () => {};
    const ready = new Promise<void>((r) => { resolve = r; });
    shell = g.PiaynBridge = { ready, resolve, legacy: {} };
  }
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
