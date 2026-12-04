// Log item views (Stage 8.6a, D424; design 8.5 §4.3): a React component that shows a log item type. A feature registers
// one next to its own code with registerItemView(type, Component, { tag?, row? }); the vanilla log (app.js makeItem /
// fillItem, until 8.6 T1's React log) looks it up before its own types (App.itemType) and mounts it in the row's node,
// drawn before fillItem returns (mountNow: reconcile, find and the e2e read the row at once), again with the new item
// on each refill. So a card moves to React inside the vanilla log, without waiting for the log host to.
//   row(n, item): the row node's own class and data-* (the log's CSS and find read them), before each mount.
//   Component props: { item, host: the row node, sid: the open session }.
// T1's React log uses the same registry (views(type)), so a view registered now draws there too.
import type { ComponentType } from "react";
import { mountComponentNow } from "./bridge.ts";
import { stores } from "./store.ts";

export type ItemViewProps<I = any> = { item: I; host: HTMLElement; sid: string | null };
export type ItemView = { Component: ComponentType<ItemViewProps>; tag: string; row?: (n: HTMLElement, item: any) => void };

const views = new Map<string, ItemView>();

/** Registers the view of log item `type` (once per type). */
export function registerItemView<I>(type: string, Component: ComponentType<ItemViewProps<I>>, opts: { tag?: string; row?: (n: HTMLElement, item: I) => void } = {}): void {
  if (views.has(type)) throw new Error(`item view ${type} registered twice`);
  views.set(type, { Component: Component as ComponentType<ItemViewProps>, tag: opts.tag ?? "div", row: opts.row as ItemView["row"] });
}

/** The view of `type` (undefined: none). */
export const itemViewOf = (type: string): ItemView | undefined => views.get(type);

/** Every type with a view (tests, the e2e). */
export const itemViewTypes = (): string[] => [...views.keys()].sort();

/**
 * What the vanilla log calls (PiaynBridge.itemView(type)): the row's tag and its fill, or undefined for a type with no
 * view. fill(n, item) sets the row's class and data (row), then draws the view in it.
 */
export function vanillaItemView(type: string): { tag: string; fill: (n: HTMLElement, item: unknown) => void } | undefined {
  const v = views.get(type);
  if (!v) return undefined;
  return {
    tag: v.tag,
    fill(n, item) {
      v.row?.(n, item);
      mountComponentNow(n, v.Component, { item, host: n, sid: stores().session.getState().sid });
    },
  };
}

/** Test only: forget every view. */
export function resetItemViews(): void { views.clear(); }
