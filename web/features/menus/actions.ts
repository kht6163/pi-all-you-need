// The session menu's own actions (Stage 8.5g; were app.js archive / exportSession / removeSession / removeWorktree,
// Stage 2.2f, 2.3b, 2.5q, 3.4b): archive (an info notice with Undo for ARCHIVE_UNDO_MS), export as a Markdown file,
// delete after a confirmation (the deleteConfirm hook's lines), remove a session's own git worktree.
import { legacy, loggedOut, pageLib, type ApiError } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";
import { pageList } from "../../core/list.ts";
import { pageStores } from "../../core/stores.ts";

export type Row = { id: string; title?: unknown; archived?: boolean; worktree?: { branch?: string } | null; [k: string]: unknown };
type Action = { label: () => string; run: () => void };
type Lent = {
  api: (path: string, init?: RequestInit) => Promise<any>;
  notice: (msg: string | (() => string), kind?: string, action?: Action) => void;
  noticeAction?: () => unknown;
  refreshSessions: () => Promise<unknown>;
  renderSessions: () => void;
  forgetSession: (id: string, render?: boolean) => void;
  confirmDanger: (o: Record<string, unknown>) => Promise<boolean>;
  emit: (name: string, ...a: unknown[]) => void;
  setDeleting: (id: string | null) => void;
  currentSession: () => string;
  sessionBusy?: () => boolean;
  dropWorktree?: (id: string) => void;
  showLogin?: () => void;
};
const L = () => legacy() as unknown as Lent;
const lib = () => pageLib() as { sessionTitle: (raw: unknown) => string; requestErrorText: (code?: string, message?: string, params?: unknown) => string; exportFileName: (title: unknown, id: string) => string };
const errText = (err: ApiError) => lib().requestErrorText(err.code, err.message, err.params);

/** How long the archive notice (with its Undo) stays. */
export const ARCHIVE_UNDO_MS = 6000;
let undoTimer: ReturnType<typeof setTimeout> | undefined;

/** Archives (or brings back) session `s`; archiving says so in an info notice whose Undo brings it back. */
export async function archive(s: Row, archived: boolean, undo = true): Promise<void> {
  try {
    await L().api(`/api/sessions/${s.id}/archive`, { method: "POST", body: JSON.stringify({ archived }) });
  } catch (err) { L().notice(() => t(archived ? "archive.failed" : "unarchive.failed", { error: errText(err as ApiError) })); return; }
  // the archived list is refreshed only while it is shown: keep the cache in step for the archived pill
  const list = pageStores().list, had = list.getState().archived;
  list.setState({ archived: archived ? [{ ...s, archived: true } as never, ...had.filter((x) => x.id !== s.id)] : had.filter((x) => x.id !== s.id) });
  if (archived) pageList().patchProjLists(s.id); // the per-project lists hold active sessions only
  await L().refreshSessions().catch(() => {}); // an archived current session stays open (the header shows the archived pill)
  if (!archived || !undo) return;
  const action: Action = { label: () => t("archive.undo"), run: () => { void archive(s, false, false); } };
  L().notice(() => t("archive.done", { title: lib().sessionTitle(s.title) }), "info", action);
  clearTimeout(undoTimer);
  undoTimer = setTimeout(() => { if (L().noticeAction?.() === action) L().notice(""); }, ARCHIVE_UNDO_MS);
}

/**
 * GET /api/sessions/:id/export (the whole transcript as Markdown, display-masked) saved as a file named after the
 * session through a blob link; fetched, so a failure shows as a notice instead of a page.
 */
export async function exportSession(s: Row): Promise<void> {
  try {
    const res = await fetch(`/api/sessions/${s.id}/export`, { credentials: "same-origin" });
    if (res.status === 401) { L().showLogin?.(); return; }
    if (!res.ok) { const body = await res.json().catch(() => ({})) as { error?: string }; throw new Error(body.error || res.statusText); }
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement("a");
    a.href = url;
    a.download = lib().exportFileName(s.title, s.id);
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  } catch (err) { L().notice(() => t("export.failed", { error: (err as Error).message })); }
}

/**
 * Deletes session `s` after the confirmation; this tab's own `gone` event then shows no notice (setDeleting). What
 * features add to its text (hook deleteConfirm, Stage 3.4b): add(p) during the emit, each a function () => [class, text]
 * (called at each render: a language switch redraws it) or the promise of one, waited for at most 1.5 s; with none added
 * the confirmation opens at once.
 */
export async function removeSession(s: Row): Promise<void> {
  const more: unknown[] = [];
  try { L().emit("deleteConfirm", s, (p: unknown) => { more.push(p); }); } catch {} // (a throwing handler: the lines added so far, the rest skipped)
  const extra = more.length ? (await Promise.all(more.map((p) => Promise.race([Promise.resolve(p), new Promise((r) => setTimeout(() => r(null), 1500))]).catch(() => null)))).filter((f): f is () => unknown => typeof f === "function") : [];
  const ok = await L().confirmDanger({
    title: () => t("delete.title"),
    body: () => [["cf-warn", t(s.id === L().currentSession() && L().sessionBusy?.() ? "delete.confirmBusy" : "delete.confirm", { title: lib().sessionTitle(s.title) })], ...extra.flatMap((f) => { try { const l = f(); return Array.isArray(l) ? [l] : []; } catch { return []; } })],
    ok: () => t("menu.delete"),
    cancel: () => t("ctx.cancel"),
  });
  if (!ok) return;
  L().setDeleting(s.id);
  try { await L().api(`/api/sessions/${s.id}/delete`, { method: "POST" }); } catch (err) { L().notice(() => t("delete.failed", { error: (err as Error).message })); return; } finally { L().setDeleting(null); }
  L().forgetSession(s.id);
  await L().refreshSessions().catch(() => {});
}

/**
 * Removes the session's git worktree (DELETE /api/sessions/:id/worktree) after a confirmation: the folder goes with any
 * uncommitted changes in it; the branch stays. The answer's row replaces the session's in every list.
 */
export async function removeWorktree(s: Row): Promise<void> {
  const branch = s.worktree && s.worktree.branch ? s.worktree.branch : "";
  const ok = await L().confirmDanger({
    title: () => t("worktree.removeTitle"),
    body: () => [["cf-warn", t("worktree.removeConfirm", { title: lib().sessionTitle(s.title), branch })]],
    ok: () => t("worktree.removeYes"),
    cancel: () => t("ctx.cancel"),
  });
  if (!ok) return;
  let r: { session?: never; branch?: string };
  try { r = await L().api(`/api/sessions/${s.id}/worktree`, { method: "DELETE" }); } catch (err) {
    if (loggedOut(err)) return;
    L().notice(() => t("worktree.removeFailed", { error: errText(err as ApiError) }));
    return;
  }
  L().dropWorktree?.(s.id);
  if (r.session) pageList().patchRow(s.id, r.session);
  L().renderSessions();
  L().notice(() => t("worktree.removed", { branch: r.branch || branch }), "info");
}
