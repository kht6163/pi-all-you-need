// PR watch's state and requests (Stage 3.3j, 3.4k; React since Stage 8.3g; src/pr-watch.ts): the open session's
// watches (the state's `prWatches`, oldest first: the header pill, the dialog) and the dialog's frame and what it shows.
// In the first chunk: the pill's watches and the dialog's opening and closing; its requests (./actions.ts) and body
// (./Body.tsx) are lazy chunks.
import { createStore } from "zustand/vanilla";
import { chunk } from "../../core/chunk.ts";
import { page } from "../../core/page-ref.ts";
import { closeSheet, openSheet, sheetClosed, type SheetState } from "../../core/sheet.tsx";
import { prWatchViews } from "../../lib/pr-watch.ts";

export type View = { id: number; number: number; repo: string; host?: string; url?: string; title?: string; status: string; checks?: string; sent: number; max: number; branch?: string; by?: string; unchecked?: boolean; ignored?: number; note?: string };
export type Dlg = {
  /** Each opening's number: an answer for an older one is dropped. */
  n: number; sid: string; loading: boolean; failed: boolean; enabled: boolean; refused: string; maxSent: number; maxPerSession: number; busy: boolean;
  msg: { fn: () => string; kind?: string } | null;
  /** The watch whose Stop asks (in its row), 0: none. */
  asking: number;
};
export const prw = createStore<SheetState & { ws: View[]; dlg: Dlg | null }>(() => ({ ...sheetClosed(), ws: [], dlg: null }));

export const cur = (): string => page.currentSession() || "";
/** Whether the open session works for another one (a subagent, a team member: its parent watches; the server refuses: prw_subagent). */
export const prwIsSub = (): boolean => { const s = page.lastState(); return !!(s && (s.prWatchRefused || s.subagentOf)); };

/** Where the focus goes after the dialog's next draw: a selector in it, "first" (the first thing to use), or null. */
export const focus = { next: null as string | null };
/** The dialog's field's text (uncontrolled: kept across a redraw that drops the field). */
export const field = { typed: "" };

let opened = 0;
/** Opens the dialog for the open session (the pill, the launcher, /watch list, the incoming sheet's button). */
export function openPrWatch(): void {
  const sid = cur();
  if (prw.getState().open || !sid) return;
  if (!openSheet(prw)) return;
  const d: Dlg = { n: ++opened, sid, loading: true, failed: false, enabled: true, refused: "", maxSent: 10, maxPerSession: 5, busy: false, msg: null, asking: 0 };
  prw.setState({ dlg: d });
  void chunk(import("./actions.ts")).then((m) => m.prwLoad(d));
}
/** Closes it; refocus: the focus goes back to where it was opened from (the registry's close is the quiet one). */
export function closePrWatch(refocus = false): void {
  if (!prw.getState().open) return;
  closeSheet(prw, refocus, { dlg: null });
}

/** The open session's state: its watches (the pill, an open dialog of this session unless a request is under way). */
export function syncPrWatch(state: unknown): void {
  const ws: View[] = cur() ? prWatchViews(state) : [];
  const s = prw.getState();
  if (JSON.stringify(ws) === JSON.stringify(s.ws)) return;
  prw.setState({ ws });
}
/** Another session opened, or none: the dialog closes, the pill hides. */
export function resetPrWatch(): void { closePrWatch(); prw.setState({ ws: [] }); }
