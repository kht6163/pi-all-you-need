// The confirmation of a destructive action (#confirm; Stage 8.7i, app.js's confirmDanger until then): a modal over
// everything (#app inert behind it, like the folder picker). Cancel has the focus; Esc, the backdrop, Back and Cancel
// answer false, the red button true; Tab stays on the two buttons. The texts are functions (a language switch draws them
// again: Confirm.tsx's useT). Every confirmation goes through it (no window.confirm / alert / prompt, Stage 2.5q).
// confirmDanger(o) -> Promise<boolean>; app.js's confirmDanger and the React parts' confirmDanger (web/core/page-ref.ts) lead here.
import { flushSync } from "react-dom";
import { createStore } from "zustand/vanilla";
import { syncInert } from "./drawer.ts";
import { page } from "../../core/page-ref.ts";
import { OPEN_MODALS } from "../../core/host-modal.ts";

const $ = (id: string) => document.getElementById(id);

/**
 * (Stage 11.2c, D567) A choice under a confirmation's lines (#cf-check): its label, whether it is on (the dialog writes
 * `on` as the person changes it: the caller reads it once the answer came), and a line under it, drawn again as it
 * changes ([class, text], or null: none).
 */
export type ConfirmCheck = { label: () => string; on: boolean; note?: () => [string, string] | null };
/**
 * What a confirmation says: title, body lines [class, text], its two buttons; plain: nothing destructive (the primary
 * button). (Stage 11.2a, D565) `alt`: a third button between them (the destructive one when `plain`): it calls `pick`
 * and the confirmation answers false — the caller tells it from Cancel by what `pick` set. (Stage 11.2c) `check`: a
 * choice (none: buttons only).
 */
export type ConfirmText = { title: () => string; body: () => [string, string][]; ok: () => string; cancel: () => string; plain?: boolean; alt?: { text: () => string; pick: () => void }; check?: ConfirmCheck };
type Open = { o: ConfirmText; resolve: (yes: boolean) => void; opener: HTMLElement | null; again: string | null };

/** The open one (null: none), the texts shown (kept after it closes, until the next one), one more at each renderConfirm. */
export const confirmStore = createStore<{ open: Open | null; text: ConfirmText | null; rev: number }>(() => ({ open: null, text: null, rev: 0 }));

/** The open confirmation's texts drawn again (a body line that came later: web/features/cleanup imports it, Stage 9.0b). */
export let renderConfirm = (): void => {
  if (confirmStore.getState().open) flushSync(() => confirmStore.setState((s) => ({ rev: s.rev + 1 })));
};
let real: typeof renderConfirm | undefined;
/** A test's stand-in for renderConfirm (null: back to the real one; the binding reassigned, the setter not in the bundle). */
export function setRenderConfirmStandIn(f: typeof renderConfirm | null): void { real ??= renderConfirm; renderConfirm = f ?? real; }

/** Asks; true when the person said yes. One at a time: an open one answers no first. */
export function confirmDanger(o: ConfirmText): Promise<boolean> {
  closeConfirm(false);
  page.closeOverlays("open:overlay");
  const a = document.activeElement as HTMLElement | null;
  // a sidebar row's or project header's ⋯: a list redraw while the dialog is open (a new title, a locale switch) may
  // replace it, so closeConfirm finds the new one by this selector (Stage 3.5h)
  const row = a?.matches?.("#sessions .s-row .s-more") ? a.closest<HTMLElement>(".s-row") : null;
  const head = a && !row && a.matches?.("#sessions .proj-head .proj-more") ? a.closest<HTMLElement>(".proj-head") : null;
  const again = row ? `.s-row[data-id="${CSS.escape(row.dataset.id!)}"] .s-more` : head ? `.proj-head[data-project="${CSS.escape(head.dataset.project!)}"] .proj-more` : null;
  return new Promise((resolve) => {
    flushSync(() => confirmStore.setState({ text: o, open: { o, resolve, opener: a && a !== document.body ? a : null, again } })); // (drawn before its Cancel takes the focus)
    const box = $("confirm");
    if (box) box.hidden = false;
    page.backStack?.open("confirm", () => closeConfirm(false)); // Back answers no
    const app = $("app");
    if (app) app.inert = true;
    $("cf-cancel")?.focus();
  });
}

/** The open confirmation answers `answer` and closes (none open: nothing). */
export function closeConfirm(answer: boolean): void {
  const cur = confirmStore.getState().open;
  if (!cur) return;
  const { resolve, opener: o0, again } = cur;
  confirmStore.setState({ open: null });
  page.backStack?.close("confirm");
  const box = $("confirm");
  if (box) box.hidden = true;
  const app = $("app");
  if (app) app.inert = !!document.querySelector(OPEN_MODALS); // a confirmation over another modal: the app stays behind it (Stage 9.9b: Changes is #aside's tab, no modal)
  syncInert(); // the drawer / settings state of the sidebar and the chat
  const opener = o0 && !o0.isConnected && again ? $("sessions")?.querySelector<HTMLElement>(again) ?? null : o0; // its row drawn again (gone: none)
  page.focusBack(opener);
  resolve(answer);
}
