// The Changes tab's places (Stage 9.9b, D481; design 9.8 §6.4a): where the later features (the commit 9.9e, the PR 9.9f,
// the line comments 9.9g) draw into the tab from their own folders, so none of them edits web/features/changes/*.
//   part("changes.rowLead", Check, { order: 12 })   // before a file row's button ({row, sid}); its own control, never
//                                                   // inside the row's button
//   part("changes.rowTail", Count, { order: 16 })   // after it ({row, sid})
//   part("changes.foot", CommitBar, { order: 22 })  // the band under the list (.pf; {sid, data, filter, file})
//   part("changes.diffParts", Notes, { order: 16 }) // in one file's diff ({sid, path, status, root, drawn}): portal into
//                                                   // the hosts a decorator put in `root`
//   onDiffDrawn((root, { sid, path, status }) => { …; return () => undo })   // after each draw of a diff's lines
//   const primary = useFootPrimary("commit", picked > 0 ? 20 : 0);             // the one filled button of the band
// A diff line (lib diffDom's .ln in the tab) carries data-side ("new" | "old"; a context line "new" with both numbers),
// data-ln-old / data-ln-new (the numbers it has), its number cells .no tabindex -1 (focus by a click or a script).
import { createElement, Fragment, useLayoutEffect, useSyncExternalStore, type ReactNode } from "react";
import { PartBoundary } from "../../core/places.tsx";
import { useSheetShown } from "../../core/sheet.tsx";
import { list, slotsVersion, subscribeSlots } from "../../core/slots.ts";
import type { ChangeList, ChangeRow } from "./store.ts";

export const ROW_LEAD = "changes.rowLead";
export const ROW_TAIL = "changes.rowTail";
export const FOOT = "changes.foot";
export const DIFF_PARTS = "changes.diffParts";

/** A file row's place props. */
export type RowProps = { row: ChangeRow; sid: string };
/** The band's place props (file: the open file's row, null on the list). */
export type FootProps = { sid: string; data: ChangeList | null; filter: "all" | "pi"; file: ChangeRow | null };
/** One file's diff: its lines' root (null before its first draw) and the draws' count. */
export type DiffProps = { sid: string; path: string; status: string; root: HTMLElement | null; drawn: number };
export type DiffInfo = { sid: string; path: string; status: string };
export type DiffDecorator = (root: HTMLElement, info: DiffInfo) => void | (() => void);

/** The place's parts (registered with places.tsx part(name, C, {order, id})) drawn with `props`, each in its boundary. */
export function ChangesPlace<P extends object>({ name, props }: { name: string; props: P }): ReactNode {
  useSyncExternalStore(subscribeSlots, slotsVersion, slotsVersion);
  const parts = list<P>(`place:${name}`);
  if (!parts.length) return null;
  return createElement(Fragment, null, ...parts.map((c, i) => createElement(PartBoundary, { key: c.id ?? i }, createElement(c.Component, props))));
}

/** Whether place `name` has a part (the band shows only with one). */
export function useHasParts(name: string): boolean {
  useSyncExternalStore(subscribeSlots, slotsVersion, slotsVersion);
  return list(`place:${name}`).length > 0;
}

// ---- the diff decorators
const decorators = new Set<DiffDecorator>();
/** Runs `fn` after each draw of a diff's lines (its cleanup before the next draw and when the diff goes); returns its removal. */
export function onDiffDrawn(fn: DiffDecorator): () => void {
  decorators.add(fn);
  return () => { decorators.delete(fn); };
}
/** (ChangesPanel) The decorators over a freshly drawn diff; returns their cleanups in one. */
export function decorateDiff(root: HTMLElement, info: DiffInfo): () => void {
  const undo: (() => void)[] = [];
  for (const f of [...decorators]) {
    try { const u = f(root, info); if (typeof u === "function") undo.push(u); } catch (e) { console.error(e); }
  }
  return () => { for (const u of undo) { try { u(); } catch (e) { console.error(e); } } };
}

type Line = { t: string; o?: number; n?: number };
/** (ChangesPanel) Marks lib diffDom's line rows (in `nodes`, the hunks' lines in order) with their side and numbers. */
export function markDiffLines(nodes: Node[], hunks: { numbered?: boolean; lines: Line[] }[]): void {
  const rows = nodes.filter((n): n is HTMLElement => (n as HTMLElement).classList?.contains("ln"));
  let i = 0;
  for (const h of hunks) for (const l of h.lines) {
    const el = rows[i++];
    if (!el || !h.numbered || l.t === "meta") continue;
    el.dataset.side = l.t === "del" ? "old" : "new";
    if (typeof l.o === "number") el.dataset.lnOld = String(l.o);
    if (typeof l.n === "number") el.dataset.lnNew = String(l.n);
    for (const no of el.querySelectorAll<HTMLElement>(":scope > .no")) no.tabIndex = -1;
  }
}

// ---- the band's one primary button (D458: one filled button on the screen)
const wants = new Map<string, number>();
const wantSubs = new Set<() => void>();
const wantsChanged = () => { for (const f of [...wantSubs]) f(); };
const subscribeWants = (f: () => void) => { wantSubs.add(f); return () => { wantSubs.delete(f); }; };
/** The id that is the band's primary now: the largest want above 0 (a tie: the one that asked first), or null. */
export function footPrimary(): string | null {
  let best: string | null = null, top = 0;
  for (const [id, w] of wants) if (w > top) { best = id; top = w; }
  return best;
}
/**
 * A band part's ask to be its primary button (want > 0; the largest wins): its button's classes — "btn btn-primary"
 * while it is, "btn btn-outline" while it is but a sheet shows over the band (Stage 10.8e, R104 #16: the sheet's own
 * filled button is the screen's one), else "btn".
 */
export function useFootLook(id: string, want: number): string {
  useLayoutEffect(() => {
    wants.set(id, want);
    wantsChanged();
  }, [id, want]);
  useLayoutEffect(() => () => { wants.delete(id); wantsChanged(); }, [id]);
  const primary = useSyncExternalStore(subscribeWants, () => footPrimary(), () => footPrimary());
  const covered = useSheetShown();
  return want > 0 && primary === id ? (covered ? "btn btn-outline" : "btn btn-primary") : "btn";
}
/** Whether the part's button is the band's filled one now (useFootLook). */
export const useFootPrimary = (id: string, want: number): boolean => useFootLook(id, want) === "btn btn-primary";
/** (Stage 10.1r, review R100 fix 3) Whether the band shows a primary button now: the composer's Send is outlined then. */
export const useFootHasPrimary = (): boolean => useSyncExternalStore(subscribeWants, () => footPrimary() !== null, () => false);
/** Test only: no decorators, no wants. */
export function resetChangesSlots(): void { decorators.clear(); wants.clear(); wantsChanged(); }
