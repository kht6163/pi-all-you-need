// Places (Stage 8.9e, D438; design 8.9 S1 §2.2): the page has one React root (web/core/app-root.tsx) and a feature's
// part is drawn into a place of the frame (web/core/Shell.tsx) — part(place, Component) next to the feature's own code.
//   HostPart: the frame's host element (the same tag, id, class and attributes it had); its place's parts are drawn
//     INTO it with createPortal. A portal, not a plain child: React then listens on the host itself, so a part's
//     handlers run when an event reaches the host (before the native listeners of #form, #log, a modal host above it),
//     as when each part had its own root there. Never put a place's parts in as plain children.
//   Place: a place with no host element (a part draws its own element, e.g. a pill with HostPart in it: hostPart).
//   PartBoundary: each part alone: an error drops that part only (React reports it: console.error), and a part that
//     suspends (a lazy chunk) leaves only itself empty.
// The parts are drawn once every feature registered (drawParts, web/core/boot.ts; tests: tests/helpers/web.ts W.shell);
// a part added later (a test, a feature loaded later) is drawn at once.
import { Component, createElement, Fragment, memo, Suspense, useCallback, useState, useSyncExternalStore, type ComponentType, type ReactNode } from "react";
import { createPortal, flushSync } from "react-dom";
import { contribute, list, slotsVersion, subscribeSlots } from "./slots.ts";

const key = (place: string) => `place:${place}`;

export type PartOptions<P> = {
  /** Ascending in the place (an equal order keeps registration order: the features' import order). */
  order?: number;
  /** A name unique in the place (a second one with it throws). */
  id?: string;
  /** The part's props from its host element (default: { host }). */
  props?: (host: HTMLElement) => P;
};

/** Adds `C` to place `place` (drawn into its host element, or where a Place stands). */
export function part<P>(place: string, C: ComponentType<P>, o: PartOptions<P> = {}): void {
  contribute(key(place), { order: o.order ?? 0, Component: C as ComponentType<any>, ...(o.id ? { id: o.id } : {}), ...(o.props ? { props: o.props as (h: HTMLElement) => object } : {}) });
}

/** The parts registered for `place` (their components, in order): tests. */
export const partsOf = (place: string): ComponentType<any>[] => list(key(place)).map((c) => c.Component);

/**
 * A part that draws its own host element into `place` (a pill before #sched-chip, a panel at #app's end): `host` is the
 * element's tag and attributes (id, className, constant attributes), `C` is drawn into it as a HostPart's part.
 */
export function hostPart<P>(place: string, host: { tag: string } & Record<string, unknown>, C: ComponentType<P>, o: PartOptions<P> = {}): void {
  const inner = `${place}>${String(host.id ?? host.className ?? host.tag)}`;
  part(inner, C, { props: o.props });
  const Own = () => createElement(HostPart, { ...host, place: inner });
  part(place, Own, { order: o.order, id: inner });
}

// Held while the frame is drawn and the features register (web/core/app-root.tsx drawApp .. drawParts): one commit
// fills every place, not one per feature.
let held = false;
let releases = 0;
let heldAt = "";
const own = new Set<() => void>();
function subscribe(fn: () => void): () => void {
  own.add(fn);
  const off = subscribeSlots(() => { if (!held) fn(); });
  return () => { own.delete(fn); off(); };
}
const now = () => `${releases}:${slotsVersion()}`;
const snapshot = () => (held ? heldAt : now());

/** (web/core/app-root.tsx) Places draw nothing new until releaseParts. */
export function holdParts(): void { held = true; heldAt = now(); }
/** Every place draws its parts, before this returns. */
export function releaseParts(): void {
  held = false;
  releases++;
  flushSync(() => { for (const f of [...own]) f(); });
}

type BoundaryProps = { children?: ReactNode };
/** One part's error boundary (an error: the part draws nothing; React logs it) and its Suspense. */
export class PartBoundary extends Component<BoundaryProps, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  override render() {
    if (this.state.failed) return null;
    return createElement(Suspense, { fallback: null }, this.props.children);
  }
}

function useParts(place: string) {
  useSyncExternalStore(subscribe, snapshot, snapshot);
  return held ? [] : list(key(place));
}

/** A place's parts drawn into `host` (a portal each; tests draw a place into their own page's element with it). */
export const HostParts = memo(function HostParts({ place, host }: { place: string; host: HTMLElement }) {
  const parts = useParts(place);
  return createElement(Fragment, null, ...parts.map((c, i) => createPortal(
    createElement(PartBoundary, null, createElement(c.Component, c.props ? c.props(host) : { host })),
    host,
    c.id ?? i,
  )));
});

/**
 * A host element of the frame: `tag` (default div) with its attributes (as the markup had them); place `place` (default: its id)'s
 * parts are drawn into it (portals). With no part, nothing is drawn in it.
 * (Stage 11.2e) The portals are the host element's React children: an event in a part bubbles (React's bubbling follows
 * the React tree, not the DOM) through the host, so a handler of the host's (the phone's #lp-line onClick) runs for a
 * press on its part's words too — as siblings it ran only for a press on the host's padding.
 */
export const HostPart = memo(function HostPart({ tag = "div", place, ...attrs }: { tag?: string; place?: string; id?: string } & Record<string, unknown>) {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const ref = useCallback((n: HTMLElement | null) => { setEl(n); }, []);
  return createElement(tag, { ...attrs, ref }, el ? createElement(HostParts, { place: place ?? attrs.id!, host: el }) : null);
});

/** A place with no host element: its parts draw their own (plain children, in order). */
export const Place = memo(function Place({ name }: { name: string }) {
  const parts = useParts(name);
  return createElement(Fragment, null, ...parts.map((c, i) => createElement(PartBoundary, { key: c.id ?? i }, createElement(c.Component, {}))));
});
