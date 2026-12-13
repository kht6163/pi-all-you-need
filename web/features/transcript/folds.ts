// What the reader opened or closed by hand in the log (Stage 8.6e): kept by the open session and the row's key, not on
// a node, so a card that moves into a tool group (a new React element there) or is drawn again keeps it until a reload.
//   cards: a tool card's or a thinking block's own summary toggled (was the node's dataset.user);
//   groups: a group's line toggled (was app.js groupChoice); whole: a long group shown whole (groupWhole, Stage 3.8d);
//   unfolded: a long user message opened (its text: a refill keeps it open while its text is the same, Stage 2.5n).
// (Stage 12.1d, W1) A write by key raises that key's version (`vers`, by the full key) and `writes`: a row selects `rev`
// and its own key's version (useFolds), so a fold redraws that row alone, not the whole log. `rev` changes only on what
// every row reads (Keep activity folded, foldsChanged); `writes` on any change (what a caller with no key selects).
import { createStore } from "zustand/vanilla";
import { stores } from "../../core/store.ts";

type Folds = { cards: Map<string, boolean>; groups: Map<string, boolean>; whole: Set<string>; unfolded: Map<string, string>; vers: Map<string, number>; rev: number; writes: number };
export const foldStore = createStore<Folds>(() => ({ cards: new Map(), groups: new Map(), whole: new Set(), unfolded: new Map(), vers: new Map(), rev: 0, writes: 0 }));

/** The open session's key for row `key` (app.js groupChoiceKey's). */
export const foldKey = (key: string): string => `${stores().session.getState().sid}\u0000${key}`;
/** The row with full key `k` changed: its version, then the listeners (the rows' selectors). */
const touch = (k: string): void => {
  const v = foldStore.getState().vers;
  v.set(k, (v.get(k) ?? 0) + 1);
  foldStore.setState((s) => ({ writes: s.writes + 1 }));
};
/** What row `key` selects: the global revision and its own key's version (a string: equal while neither changed). */
export const foldVersion = (s: Folds, key: string): string => `${s.rev}:${s.vers.get(foldKey(key)) ?? 0}`;

export const cardChoice = (key: string): boolean | undefined => foldStore.getState().cards.get(foldKey(key));
export function setCardChoice(key: string, open: boolean): void { const k = foldKey(key); foldStore.getState().cards.set(k, open); touch(k); }
export const groupChoice = (key: string): boolean | undefined => foldStore.getState().groups.get(foldKey(key));
export function setGroupChoice(key: string, open: boolean): void { setGroupChoiceByKey(foldKey(key), open); }
export const groupWholeHas = (k: string): boolean => foldStore.getState().whole.has(k);
export const isWhole = (key: string): boolean => groupWholeHas(foldKey(key));
export function setWhole(key: string): void { const k = foldKey(key); foldStore.getState().whole.add(k); touch(k); }
export const unfoldedText = (key: string): string | undefined => foldStore.getState().unfolded.get(foldKey(key));
export function setUnfolded(key: string, text: string | null): void {
  const m = foldStore.getState().unfolded, k = foldKey(key);
  if (text === null) m.delete(k); else m.set(k, text);
  touch(k);
}
/** By the full key (app.js groupChoiceKey: the session and the row key) for the vanilla page (find, the context panel). */
export const groupChoiceByKey = (k: string): boolean | undefined => foldStore.getState().groups.get(k);
export function setGroupChoiceByKey(k: string, open: boolean): void { foldStore.getState().groups.set(k, open); touch(k); }
/** Settings > General > Keep activity folded (app.js's foldActivity, Stage 3.9z2). */
export const foldActivity = (): boolean => !!stores().ui.getState().foldActivity;
/** The setting changed: what the reader did not choose folds or opens again. */
export const foldsChanged = (): void => foldStore.setState((s) => ({ rev: s.rev + 1, writes: s.writes + 1 }));
