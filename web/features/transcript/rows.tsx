// The log's keyed rows (Stage 8.6d; design 8.5 §4.3 T1): one row per item key, drawn again only when its signature
// changed (memo on `sig`: the locale, the day and the item's JSON, as the vanilla reconcile had it). Two kinds of row:
//   - a React view (registerTranscriptView, web/features/transcript/views.ts): its own element, the row node itself;
//   - a DOM island for an item type still drawn by vanilla code (App.itemType's make / fill, through the bridge's legacy
//     makeItem / fillItem): the component draws nothing, its layout effect makes the node once (make(item, key,
//     container): any node — a <details>, a box around a card) and fills it again when the signature changes.
// Every row node is a direct child of `container` with data-key (app.css #col > [data-key]: content-visibility; find and
// the context panel read data-eid / __entryId / __item on them). The list's own layout effect (after its rows') puts the
// nodes in order with the fewest moves and removes the island nodes of rows that went; a row's own cleanup does not
// remove its node, since a tool group made in the same commit may have taken it into its body (adoptNodes: a card opened
// by hand stays the same node) — a node no longer in `container` is left where it went. React's own row nodes are
// removed by React only.
import { createElement, memo, useLayoutEffect, useRef, type ComponentType, type ReactNode } from "react";
import { createPortal } from "react-dom";

export type Row = { key: string; item: any; sig: string };
/** A React view of a row: renders its root element with `rowRef` and `data-key` (the row node). */
export type RowView = ComponentType<{ item: any; rowKey: string; rowRef: (n: HTMLElement | null) => void }>;
export type Island = { make: (item: any, key: string, parent: Element) => HTMLElement; fill: (n: HTMLElement, item: any) => void };

type Ctx = {
  container: Element;
  nodes: Map<string, HTMLElement>;
  islands: Set<HTMLElement>;
  island: Island;
};
type IslandNode = HTMLElement & { __sig?: string };

const IslandRow = memo(function IslandRow({ rowKey, item, sig, ctx }: { rowKey: string; item: any; sig: string; ctx: Ctx }): ReactNode {
  useLayoutEffect(() => {
    let n = ctx.nodes.get(rowKey) as IslandNode | undefined;
    if (!n) {
      n = ctx.island.make(item, rowKey, ctx.container) as IslandNode;
      n.dataset.key = rowKey;
      ctx.islands.add(n);
      ctx.nodes.set(rowKey, n);
    } else if (n.__sig !== sig) ctx.island.fill(n, item);
    n.__sig = sig;
    // (the item changes with the signature: an unchanged one is the same row)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);
  useLayoutEffect(() => () => { ctx.nodes.delete(rowKey); }, [ctx, rowKey]);
  return null;
}, (a, b) => a.sig === b.sig && a.ctx === b.ctx && a.rowKey === b.rowKey);

const ViewRow = memo(function ViewRow({ rowKey, item, view, ctx }: { rowKey: string; item: any; sig: string; view: RowView; ctx: Ctx }): ReactNode {
  const ref = useRef<(n: HTMLElement | null) => void>(null);
  ref.current ??= (n) => { if (n) ctx.nodes.set(rowKey, n); else ctx.nodes.delete(rowKey); };
  return createElement(view, { item, rowKey, rowRef: ref.current });
}, (a, b) => a.sig === b.sig && a.ctx === b.ctx && a.rowKey === b.rowKey && a.view === b.view);

/**
 * The rows of `rows` in `container`, in their order. `views(type)`: a type's React view (none: a DOM island through
 * `island`). The React rows go into `container` through a portal (the log's root is #col itself; #hist is elsewhere).
 */
export function KeyedRows({ container, rows, island, views }: { container: Element; rows: readonly Row[]; island: Island; views: (type: string) => RowView | undefined }): ReactNode {
  const ctx = useRef<Ctx | null>(null);
  if (!ctx.current || ctx.current.container !== container) ctx.current = { container, nodes: new Map(), islands: new Set(), island };
  const c = ctx.current;
  c.island = island;
  // after the rows' own effects: the order, the island nodes of rows that went
  useLayoutEffect(() => {
    const want: HTMLElement[] = [];
    for (const r of rows) { const n = c.nodes.get(r.key); if (n) want.push(n); }
    const keep = new Set(want);
    for (const n of c.islands) if (!keep.has(n)) { c.islands.delete(n); if (n.parentNode === container) n.remove(); }
    let cur = container.firstChild;
    for (const n of want) {
      if (n.parentNode !== container && n.parentNode) continue; // (taken elsewhere meanwhile)
      if (n === cur) cur = n.nextSibling;
      else container.insertBefore(n, cur);
    }
  });
  // gone (another session, no session): its island nodes go with it
  useLayoutEffect(() => () => { for (const n of c.islands) if (n.parentNode === container) n.remove(); c.islands.clear(); c.nodes.clear(); }, [c, container]);
  return createPortal(rows.map((r) => {
    const v = views(r.item?.type);
    return v
      ? createElement(ViewRow, { key: r.key, rowKey: r.key, item: r.item, sig: r.sig, view: v, ctx: c })
      : createElement(IslandRow, { key: r.key, rowKey: r.key, item: r.item, sig: r.sig, ctx: c });
  }), container);
}
