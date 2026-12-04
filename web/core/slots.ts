// Slots (Stage 8.1d, D415; design 8.0 §3.5): a host UI names a place, features contribute to it from their own
// folder at an order (the visible order: menu lines, tabs). Replaces App.on list hooks as hosts become React.
// 8.1 has no React host yet; the registry and its runtime list (tests read slots.list, not source regexes) come first.
import { createElement, Fragment, type ComponentType, type ReactNode } from "react";

export type Contribution<P> = { order: number; Component: ComponentType<P>; id?: string; props?: (host: HTMLElement) => object };

const slots = new Map<string, Contribution<any>[]>();
// (Stage 8.9e, D438) a change counter and its listeners: web/core/places.tsx draws a place's parts again when one is added
let version = 0;
const listeners = new Set<() => void>();
const changed = () => { version++; for (const f of [...listeners]) f(); };

/** The registry's change count (useSyncExternalStore's snapshot). */
export const slotsVersion = (): number => version;
/** Calls `fn` after each contribute / reset; returns its unsubscribe. */
export function subscribeSlots(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** Adds a part to slot `name` at `order` (ascending; an equal order keeps registration order). */
export function contribute<P>(name: string, c: Contribution<P>): void {
  if (!Number.isFinite(c.order)) throw new Error(`slot ${name}: order must be a number`);
  const list = slots.get(name) ?? [];
  if (c.id && list.some((x) => x.id === c.id)) throw new Error(`slot ${name}: ${c.id} contributed twice`);
  let i = list.length;
  while (i > 0 && list[i - 1]!.order > c.order) i--;
  list.splice(i, 0, c);
  slots.set(name, list);
  changed();
}

/** The parts of slot `name` in order (a copy). */
export function list<P = unknown>(name: string): Contribution<P>[] {
  return [...(slots.get(name) ?? [])];
}

/** Every slot name with a part. */
export const names = (): string[] => [...slots.keys()].sort();

/** Renders slot `name`'s parts in order with `props`. */
export function Slot<P extends object>({ name, props }: { name: string; props: P }): ReactNode {
  return createElement(Fragment, null, ...list<P>(name).map((c, i) => createElement(c.Component, { key: c.id ?? i, ...props })));
}

/** Test only: forget every slot. */
export function resetSlots(): void { slots.clear(); changed(); }
