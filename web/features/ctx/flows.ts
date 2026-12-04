// The session's context by hand (Stage 2.2d; React side since Stage 8.7e: was app.d/ctx-dialog.js): its instructions,
// compact, a new context (POST /api/sessions/:id/instructions | compact | reset) in the context dialog (./dialog.ts).
// Opened from the session ⋯ menu (80, 120, 130), the launcher (60), the context panel's buttons (./panel.ts), the
// instructions chip and /instructions, /compact, /reset (app.d/commands.js through app.js's adapters). A manual
// compaction still summarizing when POST /compact answered (202 with its task id) is told from the session's state
// (watchCompaction, also for a session opened only later); Stop drops it (stopCompaction: its end reads as aborted).
import { api } from "../../core/api.ts";
import { loggedOut, type ApiError } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";
import { stores } from "../../core/store.ts";
import { CX_MAX, cxFailed, openCtxDialog } from "./dialog.ts";
import { page } from "../../core/page-ref.ts";
import { requestErrorText } from "../../lib/core-errors.ts";

const errText = (e: ApiError): string => requestErrorText(e.code, e.message, e.params);
const nameOf = (id: string): string => page.sessionName(id) ?? `#${id}`;
const session = () => stores().session.getState();

/** The instructions editor of session `id` (GET its instructions first; parts hidden by the display mask are said). */
export async function editInstructions(id: string): Promise<void> {
  let cur = "", masked = false;
  try { const r = (await api(`/api/sessions/${id}/instructions`)) as any; cur = String(r.text || ""); masked = r.masked === true; }
  catch (err) { const e = err as ApiError; if (!loggedOut(e)) page.notice(() => t("ctx.loadFailed", { error: errText(e) })); return; }
  const name = nameOf(id);
  openCtxDialog({
    title: () => t("ctx.instructionsTitle", { title: name }),
    // parts hidden by the display mask: saving them unchanged keeps them; an edit must retype or remove them (server)
    lead: () => [["", t("ctx.instructionsLead")], ...(masked ? [["cf-warn", t("ctx.instructionsMasked")] as [string, string]] : []), ["cf-note", t("ctx.instructionsNote")]],
    label: () => t("ctx.instructionsLabel"),
    placeholder: () => t("ctx.instructionsPlaceholder"),
    ok: () => t("ctx.save"),
    max: CX_MAX.instructions, text: cur,
    submit: (text) => saveInstructions(id, text),
  });
}

/** POST the session's instructions ("" clears them) and say so; the error's text when it failed (the dialog, /instructions). */
export async function saveInstructions(id: string, text: string): Promise<(() => string) | undefined> {
  const name = nameOf(id);
  try {
    const r = (await api(`/api/sessions/${id}/instructions`, { method: "POST", body: JSON.stringify({ text }) })) as any;
    page.notice(() => t(r.text ? "ctx.instructionsSaved" : "ctx.instructionsCleared", { title: name }), "info");
  } catch (err) { return cxFailed(err as ApiError); }
  return undefined;
}

const compactPending = new Map<string, number>(); // session id -> compaction task id still summarizing
const seenFailures = new Map<string, number | null>(); // session id -> the compactionFailure taskId already known

/** Stop aborted session `id`'s compaction: its pending one is forgotten (app.js's composer env). */
export const stopCompaction = (id: string): boolean => compactPending.delete(String(id));

/** The open session's state (hook state 160): a pending compaction's end, a new failure, each told once. */
export function watchCompaction(state: any): void {
  const cur = session().sid;
  if (!cur || !state) return;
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
function compactEnded(id: string, task: number, state: any): boolean {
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

/** The compaction dialog of session `id` (optional instructions for the summary). */
export function compactDialog(id: string): void {
  const name = nameOf(id);
  openCtxDialog({
    title: () => t("ctx.compactTitle", { title: name }),
    lead: () => [["", t("ctx.compactLead")], ["cf-note", t("ctx.compactNote")]],
    label: () => t("ctx.compactLabel"),
    placeholder: () => t("ctx.compactPlaceholder"),
    ok: () => t("ctx.compactOk"),
    max: CX_MAX.compact, text: "",
    submit: (text) => runCompact(id, text),
  });
}

/** POST /compact (optional instructions) and tell how it went; the error's text when the request failed (dialog, /compact). */
export async function runCompact(id: string, text: string): Promise<(() => string) | undefined> {
  let r: any;
  try { r = await api(`/api/sessions/${id}/compact`, { method: "POST", body: JSON.stringify(text.trim() ? { instructions: text } : {}) }); }
  catch (err) { return cxFailed(err as ApiError); }
  if (r.outcome === "started") {
    const sid = String(id);
    compactPending.set(sid, r.task);
    // the open session's state may already have ended it (in the time this answer took): told from that state
    const s = session();
    if (sid === s.sid && s.state && !s.state.compacting && compactEnded(sid, r.task, s.state)) return undefined;
    page.notice(() => t("ctx.compacting"), "info");
  }
  else if (r.outcome === "done") page.notice(() => t("ctx.compacted"), "info");
  else if (r.outcome === "nothing") page.notice(() => t("ctx.nothing"), "info");
  else if (r.outcome === "aborted") page.notice(() => t("ctx.compactAborted"), "info");
  else { const error = String(r.error || ""); page.notice(() => t("ctx.compactFailed", { error })); }
  return undefined;
}

/** The new-context dialog of session `id` (an optional handoff note; the earlier messages leave the view: said). */
export function resetDialog(id: string): void {
  const name = nameOf(id);
  openCtxDialog({
    title: () => t("ctx.resetTitle", { title: name }),
    lead: () => [["", t("ctx.resetLead")], ["cf-warn", t("ctx.resetWarn")], ["cf-note", t("ctx.resetNote")]],
    label: () => t("ctx.resetLabel"),
    placeholder: () => t("ctx.resetPlaceholder"),
    ok: () => t("ctx.resetOk"),
    max: CX_MAX.reset, text: "",
    submit: (text) => runReset(id, text),
  });
}

/** POST /reset (optional handoff note); the error's text when it failed (the dialog's submit, /reset). */
export async function runReset(id: string, text: string): Promise<(() => string) | undefined> {
  try { await api(`/api/sessions/${id}/reset`, { method: "POST", body: JSON.stringify(text.trim() ? { handoff: text } : {}) }); }
  catch (err) { return cxFailed(err as ApiError); }
  page.notice(() => t("ctx.resetDone"), "info");
  return undefined;
}

/** Test only: the pending compactions and known failures forgotten. */
export function resetFlows(): void { compactPending.clear(); seenFailures.clear(); }
