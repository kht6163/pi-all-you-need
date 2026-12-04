// Find in session's state (Stage 8.6i; was app.js's `let find` and app.d/find.js, Stage 2.5i). `find` is one object
// for the page's life, changed in place (window.__piayn.find: the e2e puts a match in it and calls findGo); the bar
// draws from `view` (one more `rev` per change). React-free: web/features/find/logic.ts writes, ./FindBar.tsx reads.
import { flushSync } from "react-dom";
import { createStore } from "zustand/vanilla";

/** A server match (GET /api/sessions/:id/search): its entry, the item's type and place, the masked snippet. */
export type Match = { entryId: number; type?: string; n?: number; name?: string; snippet?: string; from?: number; len?: number };
export type FindData = {
  /** The session the matches are of (null: none asked). */
  sid: string | null;
  /** The text they are of (trimmed). */
  q: string;
  matches: Match[];
  total: number;
  /** The match shown (-1: none chosen). */
  i: number;
  /** One more for each search (a late answer of an older one is dropped). */
  seq: number;
  loading: boolean;
  error: string;
  /** The typing's debounce (0: none waiting). */
  timer: ReturnType<typeof setTimeout> | 0;
};
export const find: FindData = { sid: null, q: "", matches: [], total: 0, i: -1, seq: 0, loading: false, error: "", timer: 0 };

export type FindView = {
  open: boolean;
  /** One more for each opening (the bar focuses its box once per opening). */
  opened: number;
  /** One more for each change of `find` (the bar draws again). */
  rev: number;
  /** The chosen match is not in the loaded history (Enter found no way to it). */
  notShown: boolean;
};
export const view = createStore<FindView>(() => ({ open: false, opened: 0, rev: 0, notShown: false }));

/** A view write drawn before it returns (the page reads the bar right after), unless called while React renders. */
export function now(f: () => void): void {
  try { flushSync(f); } catch { f(); }
}
/** `find` changed: the bar draws again (`notShown` as given). */
export function sync(notShown = false): void {
  now(() => view.setState((s) => ({ rev: s.rev + 1, notShown })));
}
