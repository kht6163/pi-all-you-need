// Slots (Stage 8.1d, D415; design 8.0 §3.5): a host UI names a place, features contribute to it from their own
// folder at an order (the visible order: menu lines, tabs). Replaces App.on list hooks as hosts become React.
// 8.1 has no React host yet; the registry and its runtime list (tests read slots.list, not source regexes) come first.
import { createElement, Fragment, type ComponentType, type ReactNode } from "react";

export type Contribution<P> = { order: number; Component: ComponentType<P>; id?: string };

const slots = new Map<string, Contribution<any>[]>();

/** Adds a part to slot `name` at `order` (ascending; an equal order keeps registration order). */
export function contribute<P>(name: string, c: Contribution<P>): void {
  if (!Number.isFinite(c.order)) throw new Error(`slot ${name}: order must be a number`);
  const list = slots.get(name) ?? [];
  if (c.id && list.some((x) => x.id === c.id)) throw new Error(`slot ${name}: ${c.id} contributed twice`);
  let i = list.length;
  while (i > 0 && list[i - 1]!.order > c.order) i--;
  list.splice(i, 0, c);
  slots.set(name, list);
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
export function resetSlots(): void { slots.clear(); }
