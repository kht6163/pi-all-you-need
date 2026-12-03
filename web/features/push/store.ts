// Push's first-chunk state (Stage 3.5e, D116; React since Stage 8.3g): the "push" switch as last seen (the session
// menu's entry and the launcher follow it), the dialog's frame (#psh-dialog: open, opener, refocus) and the link to
// the dialog's own module (./dialog.ts, a lazy chunk with its body: it sets `dlgLink` when it loads; before that no
// dialog was ever open).
import { createStore } from "zustand/vanilla";
import { sheetClosed, type SheetState } from "../../core/sheet.tsx";

/** The switch (null: not known yet); seq: an event or a newer GET leaves out a GET's late answer; loading: the GET under way's seq (0: none). */
export const sw = { on: null as boolean | null, seq: 0, loading: 0 };

/**
 * The dialog's frame; rev: bumped on each change of what it shows (the module's dialog object is mutable); phase: its
 * step (#psh-body's data-phase, drawn by the frame before the body's chunk is there).
 */
export const push = createStore<SheetState & { rev: number; phase: string }>(() => ({ ...sheetClosed(), rev: 0, phase: "" }));
export const draw = (phase: string): void => push.setState((s) => ({ rev: s.rev + 1, phase }));

/** What the dialog's module lends the first chunk once it has loaded. */
export const dlgLink: { close?: (refocus: boolean) => void; switched?: (on: boolean) => void } = {};
/** Closes the dialog (none open: nothing); refocus: the focus back to where it was opened from. */
export const closePush = (refocus = false): void => { dlgLink.close?.(refocus); };
