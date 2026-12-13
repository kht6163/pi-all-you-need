// The session menu's own actions (Stage 8.5g; were app.js archive / exportSession / removeSession / removeWorktree,
// Stage 2.2f, 2.3b, 2.5q, 3.4b): archive (an info notice with Undo for ARCHIVE_UNDO_MS), export as a Markdown file,
// delete after a confirmation (the deleteConfirm hook's lines), remove a session's own git worktree.
import { loggedOut, type ApiError } from "../../core/globals.ts";
import { page } from "../../core/page-ref.ts";
import { api } from "../../core/api.ts";
import { t } from "../../core/i18n.ts";
import { pageList } from "../../core/list.ts";
import { pageStores } from "../../core/stores.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { exportFileName } from "../../lib/core-pane.ts";
import { sessionTitle } from "../../lib/core-sessions.ts";
import type { ConfirmCheck } from "../frame/confirm.ts";

/** (Stage 11.2c, D567) A deleteConfirm handler's choice: the dialog's checkbox, and the delete body's field that says it. */
export type DeleteChoice = { check: ConfirmCheck; field: string };
export type Row = { id: string; title?: unknown; archived?: boolean; worktree?: { branch?: string } | null; [k: string]: unknown };
type Action = { label: () => string; run: () => void };
const errText = (err: ApiError) => requestErrorText(err.code, err.message, err.params);

/** How long the archive notice (with its Undo) stays. */
export const ARCHIVE_UNDO_MS = 6000;
let undoTimer: ReturnType<typeof setTimeout> | undefined;

/** Archives (or brings back) session `s`; archiving says so in an info notice whose Undo brings it back. */
export async function archive(s: Row, archived: boolean, undo = true): Promise<void> {
  try {
    await api(`/api/sessions/${s.id}/archive`, { method: "POST", body: JSON.stringify({ archived }) });
  } catch (err) { page.notice(() => t(archived ? "archive.failed" : "unarchive.failed", { error: errText(err as ApiError) })); return; }
  // the archived list is refreshed only while it is shown: keep the cache in step for the archived pill
  const list = pageStores().list, had = list.getState().archived;
  list.setState({ archived: archived ? [{ ...s, archived: true } as never, ...had.filter((x) => x.id !== s.id)] : had.filter((x) => x.id !== s.id) });
  if (archived) pageList().patchProjLists(s.id); // the per-project lists hold active sessions only
  await page.refreshSessions().catch(() => {}); // an archived current session stays open (the header shows the archived pill)
  if (!archived || !undo) return;
  const action: Action = { label: () => t("archive.undo"), run: () => { void archive(s, false, false); } };
  page.notice(() => t("archive.done", { title: sessionTitle(s.title) }), "info", action);
  clearTimeout(undoTimer);
  undoTimer = setTimeout(() => { if (page.noticeAction() === action) page.notice(""); }, ARCHIVE_UNDO_MS);
}

/**
 * GET /api/sessions/:id/export (the whole transcript as Markdown, display-masked) saved as a file named after the
 * session through a blob link; fetched, so a failure shows as a notice instead of a page.
 */
export async function exportSession(s: Row): Promise<void> {
  try {
    const res = await fetch(`/api/sessions/${s.id}/export`, { credentials: "same-origin" });
    if (res.status === 401) { page.showLogin(); return; }
    if (!res.ok) { const body = await res.json().catch(() => ({})) as { error?: string }; throw new Error(body.error || res.statusText); }
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement("a");
    a.href = url;
    a.download = exportFileName(s.title, s.id);
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  } catch (err) { page.notice(() => t("export.failed", { error: (err as Error).message })); }
}

/**
 * Deletes session `s` after the confirmation; this tab's own `gone` event then shows no notice (setDeleting). What
 * features add to its text (hook deleteConfirm, Stage 3.4b): add(p) during the emit, each a function () => [class, text]
 * (called at each render: a language switch redraws it) or the promise of one, waited for at most 1.5 s; with none added
 * the confirmation opens at once. (Stage 11.2c, D567) An added one may also be a choice, {check, field}
 * (web/features/frame/confirm.ts ConfirmCheck; the first one only): the dialog shows it, and the delete's body says
 * {[field]: on} (a lead's members: web/features/teams/marks.tsx).
 */
export async function removeSession(s: Row): Promise<void> {
  const more: unknown[] = [];
  try { page.emit("deleteConfirm", s, (p: unknown) => { more.push(p); }); } catch {} // (a throwing handler: the lines added so far, the rest skipped)
  const got = more.length ? await Promise.all(more.map((p) => Promise.race([Promise.resolve(p), new Promise((r) => setTimeout(() => r(null), 1500))]).catch(() => null))) : [];
  const extra = got.filter((f): f is () => unknown => typeof f === "function");
  const choice = got.find((x): x is DeleteChoice => !!x && typeof x === "object" && typeof (x as DeleteChoice).field === "string" && !!(x as DeleteChoice).check);
  const ok = await page.confirmDanger({
    title: () => t("delete.title"),
    body: () => [["cf-warn", t(s.id === page.currentSession() && page.sessionBusy() ? "delete.confirmBusy" : "delete.confirm", { title: sessionTitle(s.title) })], ...extra.flatMap((f) => { try { const l = f(); return Array.isArray(l) ? [l] : []; } catch { return []; } })],
    ok: () => t("menu.delete"),
    cancel: () => t("ctx.cancel"),
    ...(choice ? { check: choice.check } : {}),
  });
  if (!ok) return;
  page.setDeleting(s.id);
  try { await api(`/api/sessions/${s.id}/delete`, choice ? { method: "POST", body: JSON.stringify({ [choice.field]: choice.check.on === true }) } : { method: "POST" }); } catch (err) { page.notice(() => t("delete.failed", { error: (err as Error).message })); return; } finally { page.setDeleting(null); }
  page.forgetSession(s.id);
  await page.refreshSessions().catch(() => {});
}

/**
 * Removes the session's git worktree (DELETE /api/sessions/:id/worktree) after a confirmation: the folder goes with any
 * uncommitted changes in it; (Stage 11.9t, D601) its branch too when none of its commits is its own (the answer's
 * branchGone; the notice says which). The answer's row replaces the session's in every list. (D602) 409
 * nested_worktrees (worktrees inside it with something to lose, nothing removed): a second confirmation says what
 * they lose, and its Remove asks again with {nested: "discard"}.
 */
export async function removeWorktree(s: Row): Promise<void> {
  const branch = s.worktree && s.worktree.branch ? s.worktree.branch : "";
  const ok = await page.confirmDanger({
    title: () => t("worktree.removeTitle"),
    body: () => [["cf-warn", t("worktree.removeConfirm", { title: sessionTitle(s.title), branch })]],
    ok: () => t("worktree.removeYes"),
    cancel: () => t("ctx.cancel"),
  });
  if (!ok) return;
  let r: { session?: never; branch?: string; branchGone?: boolean };
  const remove = (discard: boolean) => api(`/api/sessions/${s.id}/worktree`, discard ? { method: "DELETE", body: JSON.stringify({ nested: "discard" }) } : { method: "DELETE" }) as Promise<typeof r>;
  try { r = await remove(false); } catch (err) {
    if (loggedOut(err)) return;
    const e = err as ApiError;
    if (e.code !== "nested_worktrees") { page.notice(() => t("worktree.removeFailed", { error: errText(e) })); return; }
    if (!await confirmNested(e.params)) return;
    try { r = await remove(true); } catch (err2) {
      if (loggedOut(err2)) return;
      page.notice(() => t("worktree.removeFailed", { error: errText(err2 as ApiError) }));
      return;
    }
  }
  page.dropWorktree(s.id);
  if (r.session) pageList().patchRow(s.id, r.session);
  page.renderSessions();
  page.notice(() => t(r.branchGone ? "worktree.removedGone" : "worktree.removed", { branch: r.branch || branch }), "info");
}
/** (Stage 11.9t, D602) The second confirmation of a removal refused for the worktrees inside it: what they lose. */
function confirmNested(p: unknown): Promise<boolean> {
  const q = (p && typeof p === "object" ? p : {}) as Record<string, unknown>, n = (v: unknown) => (Number.isSafeInteger(v) && (v as number) > 0 ? (v as number) : 0);
  const lines: [string, string][] = [["cf-warn", t("worktree.nestedConfirm", { count: n(q.count) })]];
  if (n(q.changes)) lines.push(["cf-warn", t("worktree.nestedChanges", { count: n(q.changes) })]);
  if (n(q.env)) lines.push(["cf-warn", t("worktree.nestedEnv", { count: n(q.env) })]);
  if (n(q.unknown)) lines.push(["cf-warn", t("worktree.nestedUnknown", { count: n(q.unknown) })]);
  if (n(q.locked)) lines.push(["cf-warn", t("worktree.nestedLocked", { count: n(q.locked) })]);
  return page.confirmDanger({ title: () => t("worktree.removeTitle"), body: () => lines, ok: () => t("worktree.nestedYes"), cancel: () => t("ctx.cancel") });
}
