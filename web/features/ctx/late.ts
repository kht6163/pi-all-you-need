// The session's context, first-chunk side (Stage 10.9c): what must run before anyone opens the context dialog — a
// pending compaction's end and a new failure told from the open session's state (watchCompaction, hook state 160;
// Stop's stopCompaction), the dialog's caps and request error text, the store the #ctx-dialog part draws from, and the
// way to the rest. The dialog (./dialog.ts), the instructions / compact / reset flows (./flows.ts) and the overview's
// breakdown (./panel.ts) are lazy chunks: the dialog's and the flows' are fetched at the first idle after boot
// (web/core/after-boot.ts), so an opening after it is as before; one before it opens when they came. The breakdown
// is the overview's (a lazy chunk itself): its state hook (191) is plugged in when ./panel.ts loads (before that no
// breakdown is watched, so the hook had nothing to do).
import type { ComponentType } from "react";
import { createStore } from "zustand/vanilla";
import { afterBoot } from "../../core/after-boot.ts";
import { chunk } from "../../core/chunk.ts";
import { type ApiError } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";
import { page } from "../../core/page-ref.ts";
import { stores } from "../../core/store.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import type { CtxDialogOpts } from "./dialog.ts";

/** The caps the dialog counts against: agent.ts MAX_INSTRUCTIONS / MAX_HANDOFF. */
export const CX_MAX = { instructions: 8000, compact: 8000, reset: 20000 } as const;

/** The error of a request made from the dialog (a 401 already showed the login form: the dialog closed with it). */
export const cxFailed = (err: ApiError) => (): string => requestErrorText(err.code, err.message, err.params);

/** (Stage 8.9f, D438; design 8.9 S1 §2.5) #ctx-dialog's inside once its chunk came: the part (./index.ts) draws it. */
export const ctxDialogDrawn = createStore<{ C: ComponentType | null }>(() => ({ C: null }));

type Dialog = Pick<typeof import("./dialog.ts"), "openCtxDialog" | "closeCtxDialog" | "renderCtxDialog" | "ctxKeys">;
type Flows = typeof import("./flows.ts");
/** ./dialog.ts's moves once it loaded (it plugs them in itself: plugDialog), ./flows.ts once its chunk came (null before). */
export let D: Dialog | null = null, F: Flows | null = null;
export const plugDialog = (d: Dialog): void => { D = d; };
let got: Promise<Flows> | null = null;
/** ./flows.ts (and ./dialog.ts, which it imports), asked for once. */
export const flows = (): Promise<Flows> => (got ??= chunk(import("./flows.ts")).then((f) => (F = f)));
afterBoot(flows);
const withFlows = <R>(f: (m: Flows) => R): R | Promise<R> => (F ? f(F) : flows().then(f));

/** Opens the dialog (./dialog.ts openCtxDialog; before its chunk came: when it comes). */
export function openCtxDialog(o: CtxDialogOpts): void { if (D) D.openCtxDialog(o); else void flows().then(() => D!.openCtxDialog(o)); }
/** Closes it (nothing is open before ./dialog.ts came). */
export function closeCtxDialog(): void { D?.closeCtxDialog(); }
/** The open dialog drawn again. */
export function renderCtxDialog(): void { D?.renderCtxDialog(); }
/** The dialog's keys (on #ctx-dialog: a native listener). */
export function ctxKeys(e: KeyboardEvent): void { D?.ctxKeys(e); }
export const editInstructions = (id: string): Promise<void> => Promise.resolve(withFlows((m) => m.editInstructions(id)));
export function compactDialog(id: string): void { void withFlows((m) => m.compactDialog(id)); }
export function resetDialog(id: string): void { void withFlows((m) => m.resetDialog(id)); }
export const runCompact = (id: string, text: string, started?: () => void): Promise<(() => string) | undefined> => Promise.resolve(withFlows((m) => m.runCompact(id, text, started)));
export const runReset = (id: string, text: string): Promise<(() => string) | undefined> => Promise.resolve(withFlows((m) => m.runReset(id, text)));

/** (./panel.ts, as it loads) the breakdown's reread on the open session's state (hook state 191). */
export let panelState: ((state: any) => void) | null = null;
export const plugPanel = (f: (state: any) => void): void => { panelState = f; };

export const compactPending = new Map<string, number>(); // session id -> compaction task id still summarizing
const seenFailures = new Map<string, number | null>(); // session id -> the compactionFailure taskId already known
/** (Stage 12.3h) session id -> what a compaction just asked for does once the session's state shows one running. */
export const startWaits = new Map<string, () => void>();

/** Stop aborted session `id`'s compaction: its pending one is forgotten (app.js's composer env). */
export const stopCompaction = (id: string): boolean => compactPending.delete(String(id));

/** The open session's state (hook state 160): a pending compaction's end, a new failure, each told once. */
export function watchCompaction(state: any): void {
  const cur = stores().session.getState().sid;
  if (!cur || !state) return;
  const started = state.compacting ? startWaits.get(cur) : undefined;
  if (started) { startWaits.delete(cur); started(); }
  if (compactPending.has(cur)) compactEnded(cur, compactPending.get(cur)!, state);
  const f = state.compactionFailure, known = seenFailures.get(cur); // (after compactEnded: it may have told f)
  const fid = f && typeof f.taskId === "number" ? f.taskId : null;
  // the first state of a session only learns the failure that is already there (it was shown before, or never ours)
  if (known === undefined) seenFailures.set(cur, fid);
  else if (fid !== null && fid !== known) {
    seenFailures.set(cur, fid);
    page.notice(() => t("ctx.compactFailed", { error: f.error || "" }));
  }
}

/** Whether pending compaction `task` of session `id` has ended in `state` (then told once and forgotten). */
export function compactEnded(id: string, task: number, state: any): boolean {
  const f = state.compactionFailure;
  if (f && f.taskId === task) {
    compactPending.delete(id);
    if (seenFailures.get(id) !== task) { seenFailures.set(id, task); page.notice(() => t("ctx.compactFailed", { error: f.error || "" })); }
    return true;
  }
  if (state.compacting) return false;
  compactPending.delete(id);
  page.notice(() => t("ctx.compacted"), "info");
  return true;
}

/** Test only: the pending compactions and known failures forgotten. */
export function resetFlows(): void { compactPending.clear(); seenFailures.clear(); startWaits.clear(); }
