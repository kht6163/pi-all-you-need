// Fork and resend (Stage 8.6i; was app.d/fork.js forkFrom / resendFrom / editAndResend, Stage 2.3e–f; adapted from
// pi-pocket (MIT) sheets/message.js): POST /api/sessions/:id/fork makes a new session of the same project with this
// one's history through an answer; POST /resend sends a message (again, edited, with another model) in a new session.
// The new one opens at once. With the worktree option, a project that cannot have a worktree (400
// worktree_unavailable) gets a session without one, and an info notice says why (as postSession).
import { api as coreApi } from "../../core/api.ts";
import { loggedOut, type ApiError } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";
import { madeNotes, projectEnv } from "../new-session/model.ts";
import { setFork } from "./store.ts";
import { page } from "../../core/page-ref.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { sessionTitle } from "../../lib/core-sessions.ts";

/** The page's api (a 401 shows the login): JSON of any shape. */
const api = coreApi as (path: string, init?: RequestInit) => Promise<any>;
const errText = (err: unknown) => { const e = err as ApiError; return requestErrorText(e.code, e.message, e.params); };

type Made = { id: unknown; projectId?: string; worktree?: unknown; forkedFrom?: { sessionId: string; entryId?: number }; skipped?: unknown[]; setup?: unknown };

/** What the page keeps of a session just made (its project, worktree, lineage), then it opens. */
function took(r: Made, title?: string): string {
  const id = String(r.id);
  // (the page's per-session objects, changed in place: app.js's own, read by its list code)
  const projects = page.sessionProjects, worktrees = page.sessionWorktrees;
  if (r.projectId && projects) projects[id] = r.projectId;
  if (r.worktree && worktrees) worktrees[id] = r.worktree;
  if (r.forkedFrom) setFork(id, { ...r.forkedFrom });
  page.setDrawer(false); page.leaveSettings();
  page.openSession(id, title);
  return id;
}

/** Fork session `sid` at its answer `entryId` and open the fork (see the head). */
export async function forkFrom(sid: string, entryId: number, worktree: boolean): Promise<string | undefined> {
  const body = (wt: boolean) => JSON.stringify(wt ? { entryId, worktree: true } : { entryId });
  let r: Made;
  try {
    try { r = await api(`/api/sessions/${sid}/fork`, { method: "POST", body: body(worktree) }); } catch (err) {
      if (!worktree || (err as ApiError).code !== "worktree_unavailable") throw err;
      page.notice?.(() => t("fork.fallback", { error: errText(err) }), "info");
      r = await api(`/api/sessions/${sid}/fork`, { method: "POST", body: body(false) });
    }
  } catch (err) {
    if (loggedOut(err)) return undefined;
    page.notice?.(() => t("fork.failed", { error: errText(err) }));
    return undefined;
  }
  // no title from here once the source is in no list: its row names it while listed; /state says otherwise
  const src = page.knownSessions()?.find((x) => x.id === sid);
  const id = took(r, src ? `${sessionTitle(src.title)} (fork)` : undefined);
  madeNotes(r); // (too big to carry; Stage 10.3e: the fork's setup command, the server's 10.3f)
  page.refreshSessions()?.catch(() => {});
  return id;
}

/**
 * POST /resend for session `sid` (body: entryId, text?, model?) and open the new session; one requestId per action (a
 * repeated request finds its fork). Errors are thrown.
 */
export async function resendFrom(sid: string, body: { entryId: number; text?: string; model?: { provider: string; modelId: string } }, worktree: boolean): Promise<string> {
  const requestId = `resend:${page.uuid() ?? crypto.randomUUID()}`;
  const post = (wt: boolean) => api(`/api/sessions/${sid}/resend`, { method: "POST", body: JSON.stringify({ ...body, requestId, ...(wt ? { worktree: true } : {}) }) });
  let r: Made;
  try { r = await post(worktree); } catch (err) {
    if (!worktree || (err as ApiError).code !== "worktree_unavailable") throw err;
    page.notice?.(() => t("resend.fallback", { error: errText(err) }), "info");
    r = await post(false);
  }
  const id = took(r);
  const s = r.setup as { status?: string; code?: number } | undefined;
  if ((Array.isArray(r.skipped) && r.skipped.length) || (s && !(s.status === "done" && s.code === 0))) madeNotes(r);
  else page.notice?.(() => t("resend.opened"), "info");
  page.refreshSessions()?.catch(() => {});
  return id;
}

/** A resend from the menu: errors as a notice (a sign-out says nothing). */
export function resendNotice(sid: string, body: Parameters<typeof resendFrom>[1], worktree: boolean): void {
  resendFrom(sid, body, worktree).catch((err) => { if (!loggedOut(err)) page.notice(() => t("resend.failed", { error: errText(err) })); });
}

/**
 * Edit: the message's text in #ctx-dialog; its send makes the new session with the edited text (resendFrom). The
 * dialog's option is "Own git worktree" for this edit (starts on when the session's project gives its new sessions a worktree, Stage 10.3d, as the menu).
 */
export function editAndResend(sid: string | null, entryId: unknown, text: string): void {
  if (!sid || typeof entryId !== "number") return;
  page.openCtxDialog({
    title: () => t("resend.editTitle"),
    lead: () => [["", t("resend.editLead")]],
    label: () => t("resend.edit"),
    ok: () => t("resend.editSend"),
    max: 200000, text: text || "",
    option: { label: () => t("fork.worktree"), hint: () => t("fork.worktreeHint"), checked: projectEnv(page.sessionProjects?.[sid]) === "worktree" },
    submit: async (value: string, worktree: boolean) => {
      try { await resendFrom(sid, { entryId, text: value }, worktree); } catch (err) { return () => errText(err); }
      return undefined;
    },
  });
}
