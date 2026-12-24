// The trash sheet's state (Stage 9.5g3, D449): its frame (open, opener, refocus) and what it shows — the items
// (undefined: asking, null: failed), the question (one session's "delete for good", or "all"), a request on its way and
// the last outcome's line. trashChanged: the page's streams said the trash changed (SSE `trash`, a stream's `open`);
// the sheet's body and Settings > Projects' card, while drawn, read it again (they are in lazy chunks: this file is
// what the first screen keeps of the feature).
import { createStore } from "zustand/vanilla";
import { closeSheet, openSheet, sheetClosed, type SheetState } from "../../core/sheet.tsx";

/** `left`: why worktrees were not removed (items.ts leftText), said after it. */
export type Line = { cls: string; key: string; params?: Record<string, unknown>; left?: unknown };
export type TrashSheetState = SheetState & {
  /** Each opening's number: an answer for an older one is dropped. */
  run: number;
  items: unknown;
  err: (Error & { code?: string; params?: Record<string, unknown> }) | null;
  /** The question asked in the sheet: a session's id, or "all". */
  ask: string | null;
  busy: boolean;
  note: Line | null;
};

const fresh = (): Omit<TrashSheetState, keyof SheetState | "run"> => ({ items: undefined, err: null, ask: null, busy: false, note: null });
export const trash = createStore<TrashSheetState>(() => ({ ...sheetClosed(), run: 0, ...fresh() }));

export function openTrash(): void { openSheet(trash, { ...fresh(), run: trash.getState().run + 1 }); }
/** It closes; `refocus`: the focus back to where it was opened from. */
export function closeTrash(refocus = false): void { closeSheet(trash, refocus); }

/** Where the focus goes after the next draw of the body (a selector in the sheet; none found: the panel). */
export const focus = { next: null as string | null };
/** The question about `ask` (a session's id, "all") or none: the focus on its Cancel, or back on the button that asked. */
export function trashAsk(ask: string | null): void {
  const was = trash.getState().ask;
  focus.next = ask !== null ? "#tr-no" : `#tr-body [data-tr-ask="${was ?? ""}"]`;
  trash.setState({ ask });
}

const watchers = new Set<() => void>();
/** `fn` on every change of the trash while it is watched; the returned function stops it. */
export function watchTrash(fn: () => void): () => void { watchers.add(fn); return () => { watchers.delete(fn); }; }
/** (SSE trash, open) The trash changed: whoever shows it reads it again. */
export function trashChanged(): void { for (const fn of [...watchers]) fn(); }
