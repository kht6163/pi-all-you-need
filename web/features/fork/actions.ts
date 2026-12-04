// Fork and resend (Stage 8.6i; was app.d/fork.js forkFrom / resendFrom / editAndResend, Stage 2.3e–f; adapted from
// pi-pocket (MIT) sheets/message.js): POST /api/sessions/:id/fork makes a new session of the same project with this
// one's history through an answer; POST /resend sends a message (again, edited, with another model) in a new session.
// The new one opens at once. With the worktree option, a project that cannot have a worktree (400
// worktree_unavailable) gets a session without one, and an info notice says why (as postSession).
import { legacy, loggedOut, pageLib, type ApiError } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";
import { pageStores } from "../../core/stores.ts";
import { setFork } from "./store.ts";

type Row = { id: string; title?: unknown };
type Lent = {
  api: (path: string, init?: RequestInit) => Promise<any>;
  notice?: (msg: string | (() => string), kind?: string) => void;
  knownSessions?: () => Row[];
  sessionProjects?: Record<string, string>;
  sessionWorktrees?: Record<string, unknown>;
  setDrawer?: (open: boolean) => void;
  leaveSettings?: () => void;
  openSession?: (id: string, title?: string) => void;
  refreshSessions?: () => Promise<unknown>;
  uuid?: () => string;
  openCtxDialog?: (o: Record<string, unknown>) => void;
};
const L = () => legacy() as Lent;
const lib = () => pageLib() as { requestErrorText: (code?: string, msg?: string, params?: unknown) => string; sessionTitle: (raw: unknown) => string };
const errText = (err: unknown) => { const e = err as ApiError; return lib().requestErrorText(e.code, e.message, e.params); };

type Made = { id: unknown; projectId?: string; worktree?: unknown; forkedFrom?: { sessionId: string; entryId?: number }; skipped?: unknown[] };

/** What the page keeps of a session just made (its project, worktree, lineage), then it opens. */
function took(r: Made, title?: string): string {
  const id = String(r.id);
  // (the page's per-session objects, changed in place: app.js's own, read by its list code)
  if (r.projectId && L().sessionProjects) L().sessionProjects![id] = r.projectId;
  if (r.worktree && L().sessionWorktrees) L().sessionWorktrees![id] = r.worktree;
  if (r.forkedFrom) setFork(id, { ...r.forkedFrom });
  L().setDrawer?.(false); L().leaveSettings?.();
  L().openSession?.(id, title);
  return id;
}

/** Fork session `sid` at its answer `entryId` and open the fork (see the head). */
export async function forkFrom(sid: string, entryId: number, worktree: boolean): Promise<string | undefined> {
  const api = L().api, notice = L().notice;
  const body = (wt: boolean) => JSON.stringify(wt ? { entryId, worktree: true } : { entryId });
  let r: Made;
  try {
    try { r = await api(`/api/sessions/${sid}/fork`, { method: "POST", body: body(worktree) }); } catch (err) {
      if (!worktree || (err as ApiError).code !== "worktree_unavailable") throw err;
      notice?.(() => t("fork.fallback", { error: errText(err) }), "info");
      r = await api(`/api/sessions/${sid}/fork`, { method: "POST", body: body(false) });
    }
  } catch (err) {
    if (loggedOut(err)) return undefined;
    notice?.(() => t("fork.failed", { error: errText(err) }));
    return undefined;
  }
  // no title from here once the source is in no list: its row names it while listed; /state says otherwise
  const src = L().knownSessions?.().find((x) => x.id === sid);
  const id = took(r, src ? `${lib().sessionTitle(src.title)} (fork)` : undefined);
  if (Array.isArray(r.skipped) && r.skipped.length) notice?.(() => t("worktree.skipped", { count: r.skipped!.length }), "info");
  L().refreshSessions?.().catch(() => {});
  return id;
}

/**
 * POST /resend for session `sid` (body: entryId, text?, model?) and open the new session; one requestId per action (a
 * repeated request finds its fork). Errors are thrown.
 */
export async function resendFrom(sid: string, body: { entryId: number; text?: string; model?: { provider: string; modelId: string } }, worktree: boolean): Promise<string> {
  const api = L().api, notice = L().notice;
  const requestId = `resend:${L().uuid?.() ?? crypto.randomUUID()}`;
  const post = (wt: boolean) => api(`/api/sessions/${sid}/resend`, { method: "POST", body: JSON.stringify({ ...body, requestId, ...(wt ? { worktree: true } : {}) }) });
  let r: Made;
  try { r = await post(worktree); } catch (err) {
    if (!worktree || (err as ApiError).code !== "worktree_unavailable") throw err;
    notice?.(() => t("resend.fallback", { error: errText(err) }), "info");
    r = await post(false);
  }
  const id = took(r);
  if (Array.isArray(r.skipped) && r.skipped.length) notice?.(() => t("worktree.skipped", { count: r.skipped!.length }), "info");
  else notice?.(() => t("resend.opened"), "info");
  L().refreshSessions?.().catch(() => {});
  return id;
}

/** A resend from the menu: errors as a notice (a sign-out says nothing). */
export function resendNotice(sid: string, body: Parameters<typeof resendFrom>[1], worktree: boolean): void {
  resendFrom(sid, body, worktree).catch((err) => { if (!loggedOut(err)) L().notice?.(() => t("resend.failed", { error: errText(err) })); });
}

/**
 * Edit: the message's text in #ctx-dialog; its send makes the new session with the edited text (resendFrom). The
 * dialog's option is "Own git worktree" for this edit (starts as the new-session option, ownWorktree, as the menus).
 */
export function editAndResend(sid: string | null, entryId: unknown, text: string): void {
  if (!sid || typeof entryId !== "number") return;
  L().openCtxDialog?.({
    title: () => t("resend.editTitle"),
    lead: () => [["", t("resend.editLead")]],
    label: () => t("resend.edit"),
    ok: () => t("resend.editSend"),
    max: 200000, text: text || "",
    option: { label: () => t("fork.worktree"), hint: () => t("fork.worktreeHint"), checked: !!pageStores().ui.getState().ownWorktree },
    submit: async (value: string, worktree: boolean) => {
      try { await resendFrom(sid, { entryId, text: value }, worktree); } catch (err) { return () => errText(err); }
      return undefined;
    },
  });
}
