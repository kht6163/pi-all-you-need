// The log's keyed rows (Stage 8.6d; design 8.5 §4.3 T1): one row per item key, drawn again only when its signature
// changed (memo on `sig`: the locale, the day and the item's JSON, as the vanilla reconcile had it). Each row is a React
// view (registerTranscriptView, web/features/transcript/views.ts; the basic types' in items.tsx): its own element, the row
// node itself. Every row node is a direct child of `container` with data-key (web/styles/shell.css #col > [data-key]:
// content-visibility; find and the context panel read data-eid / __entryId / __item on them); React keeps them in the
// rows' order (keyed) and removes the nodes of rows that went. (Stage 8.8a: the DOM islands of vanilla item types, and
// the list's own order and removal pass they needed, are gone.)
import { createElement, memo, type ComponentType, type ReactNode } from "react";
import { createPortal } from "react-dom";

export type Row = { key: string; item: any; sig: string };
/** A React view of a row: renders its root element with `rowRef` and `data-key` (the row node). */
export type RowView = ComponentType<{ item: any; rowKey: string; rowRef: (n: HTMLElement | null) => void }>;

/**
 * (RV6 #1) An item's JSON, made once per object: a state's items are new objects only where they changed (a delta keeps
 * the rest, web/lib/device-cache.ts; nothing changes an item in place). The rows' signatures and a group's members.
 */
const jsonOf = new WeakMap<object, string>();
export const json = (it: any): string => {
  let s = jsonOf.get(it);
  if (s === undefined) jsonOf.set(it, (s = JSON.stringify(it)));
  return s;
};

const noRef = (): void => {};
const ViewRow = memo(function ViewRow({ rowKey, item, view }: { rowKey: string; item: any; sig: string; view: RowView }): ReactNode {
  return createElement(view, { item, rowKey, rowRef: noRef });
}, (a, b) => a.sig === b.sig && a.rowKey === b.rowKey && a.view === b.view);

/**
 * The rows of `rows` in `container`, in their order. `views(item)`: its React view (none: the row draws nothing). The
 * rows go into `container` through a portal (the log's root is #col itself; #hist is elsewhere).
 */
export function KeyedRows({ container, rows, views }: { container: Element; rows: readonly Row[]; views: (item: any) => RowView | undefined }): ReactNode {
  return createPortal(rows.map((r) => {
    const v = views(r.item);
    return v ? createElement(ViewRow, { key: r.key, rowKey: r.key, item: r.item, sig: r.sig, view: v }) : null;
  }), container);
}
