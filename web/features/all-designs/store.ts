// All designs' sheet state (Stage 4.5b, D209; React since Stage 8.3j, D418): its frame (open, opener, refocus) and
// what it shows: the server's answer read safely (lib allDesignsView; null while it is read), a failed read's words,
// the search, and each opening's number (an answer for an older or closed one is dropped).
import { createStore } from "zustand/vanilla";
import { api } from "../../core/api.ts";
import { loggedOut, type ApiError } from "../../core/globals.ts";
import { closeSheet, openSheet, sheetClosed, type SheetState } from "../../core/sheet.tsx";
import { openDesign } from "../design/store.ts";
import { allDesignsView, allDesignsWant } from "../../lib/all-designs-first.ts";
import { requestErrorText } from "../../lib/core-errors.ts";

export type AdDesign = { id: string; source: string; name: string; title: string; type: string; version: number; at: number; versions: number; pruned: number; open: number };
export type AdSession = { id: string; title?: string; projectId?: string; branch?: string; at: number; more: number; designs: AdDesign[] };
export type AdView = { sessions: AdSession[]; more: number; on: boolean; now: number };
export type AdState = SheetState & { view: AdView | null; error: string; query: string; run: number; seq: number };

export const ad = createStore<AdState>(() => ({ ...sheetClosed(), view: null, error: "", query: "", run: 0, seq: 0 }));

/** Reads the list (the newest read wins; one for a list closed meanwhile is dropped). */
export async function adLoad(): Promise<void> {
  const s = ad.getState();
  if (!s.open) return;
  const run = s.run, seq = s.seq + 1;
  ad.setState({ seq });
  const mine = () => { const x = ad.getState(); return x.open && x.run === run && x.seq === seq; };
  try {
    const data = await api("/api/design/all");
    if (!mine()) return;
    ad.setState({ view: allDesignsView(data), error: "" });
  } catch (err) {
    if (!mine() || loggedOut(err)) return;
    const e = err as ApiError;
    ad.setState({ error: requestErrorText(e.code || "", e.message, e.params) });
  }
}

/** Opens it (open already: reads it again). */
export function openAllDesigns(): void {
  if (!openSheet(ad, { view: null, error: "", query: "", run: ad.getState().run + 1 })) { void adLoad(); return; }
  void adLoad();
}
/** Closes it; `refocus`: the focus goes back to where it was opened from. */
export function closeAllDesigns(refocus = false): void { closeSheet(ad, refocus); }

/** A row's design: the list closes, then that session's canvas shows the design at its current version (a view, not a mark). */
export function adPick(sid: string, did: string): void {
  const v = ad.getState().view;
  const g = v ? v.sessions.find((s) => s.id === sid) : null;
  const d = g ? g.designs.find((x) => x.id === did) : null;
  if (!d) return;
  closeAllDesigns(false);
  void openDesign(sid, allDesignsWant(d));
}
