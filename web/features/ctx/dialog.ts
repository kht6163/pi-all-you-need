// The session's context dialog (#ctx-dialog; Stage 2.2d, React since Stage 8.7e: was app.d/ctx-dialog.js): a modal like
// #confirm with a text field. Esc / the backdrop / Cancel close it, Tab stays inside, Ctrl/⌘+Enter submits; the form's
// submit runs o.submit(text, checked), which returns an error text function to show (the dialog stays open, busy until
// the answer) or nothing (it closes). o.option {label, hint?, checked}: a checkbox under the text (its state is submit's
// `checked`); o.list (+ listSig): DOM rows the opener draws above the text (session tags' editor), refilled only when
// their signature changes. Every opener goes through openCtxDialog: the instructions, compact and reset flows
// (./flows.ts), the goal editor (web/features/plan), session tags, PiP's compaction and the fork menu's Edit; app.js's
// openCtxDialog / renderCtxDialog / closeCtxDialog / cxFailed / CX_MAX are one-line adapters.
// A write is drawn before it returns (flushSync). ./Dialog.tsx is its own chunk, loaded at the first opening (the dialog
// is not on the first screen): the box shows once it is drawn, with the field focused (the page and the e2e read both).
import type { ComponentType } from "react";
import { flushSync } from "react-dom";
import { createStore } from "zustand/vanilla";
import { type ApiError } from "../../core/globals.ts";
import { chunk } from "../../core/chunk.ts";
import { withCss } from "../../core/css.ts";
import { page } from "../../core/page-ref.ts";
import { requestErrorText } from "../../lib/core-errors.ts";

const $ = (id: string) => document.getElementById(id);

/** What an opener gives: the texts are functions (a language switch draws them again). */
export type CtxDialogOpts = {
  title: () => string;
  /** Lines under the title: [class, text]. */
  lead: () => [string, string][];
  label: () => string;
  placeholder?: () => string;
  ok: () => string;
  /** The text's cap (trimmed length); over it OK is disabled. */
  max: number;
  text?: string;
  option?: { label: () => string; hint?: () => string; checked?: boolean };
  list?: () => Node[];
  listSig?: () => unknown;
  submit: (text: string, checked: boolean) => Promise<(() => string) | void | undefined> | (() => string) | void | undefined;
  [k: string]: unknown;
};
type Open = { o: CtxDialogOpts; opener: HTMLElement | null; n: number };
export type CtxDialogState = {
  /** The open dialog (null: closed). */
  open: Open | null;
  /** The texts shown (kept after it closes, until the next one). */
  o: CtxDialogOpts | null;
  /** One more per opening: the field and the option start again from the opener's values. */
  n: number;
  busy: boolean;
  msg: (() => string) | null;
  /** The field's trimmed length. */
  count: number;
  /** One more at each renderCtxDialog (an opener's list changed). */
  rev: number;
};
export const ctxDialog = createStore<CtxDialogState>(() => ({ open: null, o: null, n: 0, busy: false, msg: null, count: 0, rev: 0 }));

/** The caps the dialog counts against: agent.ts MAX_INSTRUCTIONS / MAX_HANDOFF. */
export const CX_MAX = { instructions: 8000, compact: 8000, reset: 20000 } as const;

/** A store write drawn before it returns, unless called while React renders. */
export function now(f: () => void): void {
  try { flushSync(f); } catch { f(); }
}

/** The error of a request made from the dialog (a 401 already showed the login form: the dialog closed with it). */
export const cxFailed = (err: ApiError) => (): string => requestErrorText(err.code, err.message, err.params);

/** (Stage 8.9f, D438; design 8.9 S1 §2.5) #ctx-dialog's inside once its chunk came: the part (./index.ts) draws it. */
export const ctxDialogDrawn = createStore<{ C: ComponentType | null }>(() => ({ C: null }));
let drawn: Promise<void> | null = null;
/** #ctx-dialog's inside, loaded and drawn once (its chunk at the first opening). */
export function drawDialog(): Promise<void> {
  return (drawn ??= chunk(withCss("ctx", import("./Dialog.tsx"))).then((m) => { now(() => ctxDialogDrawn.setState({ C: m.CtxDialog })); }));
}

/** Opens the dialog (one open closes first); the other overlays close ("open:ctx-dialog"); the field takes the focus. */
export function openCtxDialog(o: CtxDialogOpts): void {
  closeCtxDialog();
  page.closeOverlays("open:ctx-dialog");
  const a = document.activeElement as HTMLElement | null;
  now(() => ctxDialog.setState((s) => ({ open: { o, opener: a && a !== document.body ? a : null, n: s.n + 1 }, o, n: s.n + 1, busy: false, msg: null, count: (o.text || "").trim().length })));
  page.backStack?.open("ctx-dialog", closeCtxDialog);
  const app = $("app");
  if (app) app.inert = true;
  const mine = ctxDialog.getState().open;
  const show = () => {
    if (ctxDialog.getState().open !== mine) return; // (closed meanwhile)
    const box = $("ctx-dialog");
    if (box) box.hidden = false;
    $("cx-text")?.focus();
  };
  void drawDialog().then(show, () => {});
}

/** Closes it (closed: nothing); the focus goes back to what opened it. */
export function closeCtxDialog(): void {
  const cur = ctxDialog.getState().open;
  if (!cur) return;
  now(() => ctxDialog.setState({ open: null, busy: false }));
  void page.backStack?.close("ctx-dialog");
  const box = $("ctx-dialog");
  if (box) box.hidden = true;
  const app = $("app");
  if (app) app.inert = false;
  page.syncInert();
  page.focusBack(cur.opener);
}

/** The open dialog drawn again (its list after a change; the typed text stays). */
export function renderCtxDialog(): void {
  if (ctxDialog.getState().open) now(() => ctxDialog.setState((s) => ({ rev: s.rev + 1 })));
}

/** The field changed: its count (OK disabled over the cap). */
export function ctxInput(value: string): void {
  const n = value.trim().length;
  if (ctxDialog.getState().count !== n) now(() => ctxDialog.setState({ count: n }));
}

/** The form's submit: the opener's submit with the field and the option; an error text keeps it open. */
export async function submitCtxDialog(): Promise<void> {
  const s = ctxDialog.getState(), mine = s.open;
  if (!mine || s.busy) return;
  const field = $("cx-text") as HTMLTextAreaElement | null, box = $("cx-opt-box") as HTMLInputElement | null;
  const value = field ? field.value : "";
  if (value.trim().length > mine.o.max) return;
  now(() => ctxDialog.setState({ busy: true, msg: null }));
  let err: (() => string) | void | undefined;
  try { err = await mine.o.submit(value, !!(box && box.checked)); } catch (x) { const e = x as ApiError; err = () => requestErrorText(e.code, e.message, e.params); }
  if (ctxDialog.getState().open !== mine) return; // closed meanwhile (login, Esc)
  if (err) {
    now(() => ctxDialog.setState({ busy: false, msg: err as () => string }));
    $("cx-text")?.focus();
    return;
  }
  now(() => ctxDialog.setState({ busy: false }));
  closeCtxDialog();
}

/** The dialog's keys (on the box: a native listener, so stopPropagation keeps Esc from settings and the drawer). */
export function ctxKeys(e: KeyboardEvent): void {
  if (!ctxDialog.getState().open) return;
  const composing = e.isComposing || e.keyCode === 229;
  if (e.key === "Escape" && !composing) { e.preventDefault(); e.stopPropagation(); closeCtxDialog(); }
  else if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !composing) { e.preventDefault(); ($("cx-form") as HTMLFormElement | null)?.requestSubmit(); }
  else if (e.key === "Tab") {
    // a list's buttons, the text field, the option when shown, and the two buttons (a disabled OK is skipped)
    const list = $("cx-list");
    const stops = [...(list ? list.querySelectorAll<HTMLElement>("button") : []), $("cx-text"), $("cx-opt-box"), $("cx-cancel"), $("cx-ok")]
      .filter((x): x is HTMLElement => !!x && !(x as HTMLButtonElement).disabled && !x.closest("[hidden]"));
    if (!stops.length) return;
    const i = stops.indexOf(document.activeElement as HTMLElement);
    e.preventDefault();
    stops[(i + (e.shiftKey ? -1 : 1) + stops.length) % stops.length]!.focus();
  }
}
