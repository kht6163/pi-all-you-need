// What the reader opened or closed by hand in the log (Stage 8.6e): kept by the open session and the row's key, not on
// a node, so a card that moves into a tool group (a new React element there) or is drawn again keeps it until a reload.
//   cards: a tool card's or a thinking block's own summary toggled (was the node's dataset.user);
//   groups: a group's line toggled (was app.js groupChoice); whole: a long group shown whole (groupWhole, Stage 3.8d);
//   unfolded: a long user message opened (its text: a refill keeps it open while its text is the same, Stage 2.5n).
// `rev` changes on each write: the rows that read them select it (their signature does not carry it).
import { createStore } from "zustand/vanilla";
import { legacy } from "../../core/globals.ts";
import { stores } from "../../core/store.ts";

type Folds = { cards: Map<string, boolean>; groups: Map<string, boolean>; whole: Set<string>; unfolded: Map<string, string>; rev: number };
export const foldStore = createStore<Folds>(() => ({ cards: new Map(), groups: new Map(), whole: new Set(), unfolded: new Map(), rev: 0 }));

/** The open session's key for row `key` (app.js groupChoiceKey's). */
export const foldKey = (key: string): string => `${stores().session.getState().sid}\u0000${key}`;
const bump = () => foldStore.setState((s) => ({ rev: s.rev + 1 }));

export const cardChoice = (key: string): boolean | undefined => foldStore.getState().cards.get(foldKey(key));
export function setCardChoice(key: string, open: boolean): void { foldStore.getState().cards.set(foldKey(key), open); bump(); }
export const groupChoice = (key: string): boolean | undefined => foldStore.getState().groups.get(foldKey(key));
export function setGroupChoice(key: string, open: boolean): void { foldStore.getState().groups.set(foldKey(key), open); bump(); }
export const groupWholeHas = (k: string): boolean => foldStore.getState().whole.has(k);
export const isWhole = (key: string): boolean => groupWholeHas(foldKey(key));
export function setWhole(key: string): void { foldStore.getState().whole.add(foldKey(key)); bump(); }
export const unfoldedText = (key: string): string | undefined => foldStore.getState().unfolded.get(foldKey(key));
export function setUnfolded(key: string, text: string | null): void {
  const m = foldStore.getState().unfolded;
  if (text === null) m.delete(foldKey(key)); else m.set(foldKey(key), text);
  bump();
}
/** By the full key (app.js groupChoiceKey: the session and the row key) for the vanilla page (find, the context panel). */
export const groupChoiceByKey = (k: string): boolean | undefined => foldStore.getState().groups.get(k);
export function setGroupChoiceByKey(k: string, open: boolean): void { foldStore.getState().groups.set(k, open); bump(); }
/** Settings > General > Keep activity folded (app.js's foldActivity, Stage 3.9z2). */
export const foldActivity = (): boolean => !!(legacy().foldActivity as (() => boolean) | undefined)?.();
/** The setting changed: what the reader did not choose folds or opens again. */
export const foldsChanged = (): void => bump();
