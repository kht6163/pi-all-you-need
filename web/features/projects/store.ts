// Settings > Projects' state and its actions (Stage 2.2b; 2.4d models; 6.0k worktrees; React since Stage 8.5k): in the
// first chunk, because the project menu's "Default model" and "Delete" (headMenu 10, 30) and the folder picker's "add"
// reach them while the tab is closed. Every project (GET /api/projects?counts=1) with its color, name (renamed in
// place), path, session counts and status; a color choice; the project's default model; delete (with its sessions,
// after the #confirm dialog; never the default - there is none).
import { createStore } from "zustand/vanilla";
import { api, latest } from "../../core/api.ts";
import { loggedOut, type ApiError } from "../../core/globals.ts";
import { page } from "../../core/page-ref.ts";
import { t } from "../../core/i18n.ts";
import { pageList } from "../../core/list.ts";
import { stores } from "../../core/store.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { errText, modelRefLabel } from "../../lib/core-models.ts";
import { projectLabel } from "../../lib/core-sessions.ts";
import { cleanupProjectAsk, cleanupProjectLines, cleanupProjectOffline, cleanupSoon } from "../cleanup/lines.ts"; // (Stage 8.9h: imported, was the bridge)

export type SpRow = {
  id: string; path?: string; name?: string; display?: string; color?: string; colorAuto?: boolean; available?: boolean;
  host?: { id: string; name: string } | null; reason?: string; sessions?: { active?: number; archived?: number; trash?: number; left?: number };
  defaultModel?: { provider: string; modelId: string; thinkingLevel?: string } | null; defaultModelState?: string;
  [k: string]: unknown;
};
/** What keeps the keyboard after a draw: the row and the control ("rename", "color", "model", "c:<color>", "m:<key>", "l:<level>", "q:"). */
export type SpFocus = { id: string; act: string; n: number };

export type SpState = {
  /** GET /api/projects?counts=1's rows (null before the first). */
  rows: SpRow[] | null;
  /** (Stage 12.3w) How many times `rows` came from GET (a row's SYSTEM.md lines ask again at each). */
  rowsAt: number;
  msg: { fn: () => string; kind: string } | null;
  /** The project renamed in place, whose palette / model list is open (one at a time). */
  edit: string | null;
  color: string | null;
  model: string | null;
  /** (Stage 10.3d) The project whose Worktree group is open (web/features/worktree-setup). */
  wt: string | null;
  modelBusy: boolean;
  /** The open model list's search. */
  query: string;
  focus: SpFocus | null;
};
export const sp = createStore<SpState>(() => ({ rows: null, rowsAt: 0, msg: null, edit: null, color: null, model: null, wt: null, modelBusy: false, query: "", focus: null }));

export const pkErr = (err: ApiError): string => requestErrorText(err.code || "", err.message, err.params);
const shownHere = () => { const u = stores().ui.getState(); return u.page === "settings" && u.settingsTab === "projects"; };

export function setSpMsg(fn: (() => string) | null, kind = ""): void { sp.setState({ msg: fn ? { fn, kind } : null }); }
/** The keyboard to `act` of row `id` after the next draw. */
export function spFocus(id: string, act: string): void { sp.setState({ focus: { id, act, n: (sp.getState().focus?.n ?? 0) + 1 } }); }

/** The page's projects follow a row list (the sidebar, the send gate). */
function takeProjects(rows: SpRow[], unreadable?: boolean): void {
  const st = stores().list;
  st.setState({ projects: rows as never, ...(unreadable === undefined ? {} : { projectsUnreadable: unreadable }), projectsLoaded: true });
  page.renderSessions();
}

/** (Stage 11.6c, RV2 #3) The rows' GETs and writes: the newest only (the page's list has its own, pageList's). */
const rowsOrder = latest();
/** GET /api/projects?counts=1 (never under an open rename): the rows, and the page's project list with them. */
export async function loadSettingsProjects(): Promise<void> {
  if (sp.getState().edit) return;
  const fresh = rowsOrder.ask(), freshList = pageList().askProjects();
  try {
    const r = await api("/api/projects?counts=1") as { projects?: SpRow[]; unreadable?: boolean };
    if (sp.getState().edit || !fresh()) return;
    const rows = Array.isArray(r.projects) ? r.projects : [];
    sp.setState((s) => ({ rows, rowsAt: s.rowsAt + 1 }));
    if (freshList()) takeProjects(rows, !!r.unreadable);
    page.syncReady();
  } catch (err) {
    if (loggedOut(err)) return;
    setSpMsg(() => t("project.loadFailed", { error: pkErr(err as ApiError) }), "error");
  }
}

/** A row changed on the server (rename, recolor, model): patched in place in both lists (new arrays). */
export function patchProject(row: SpRow): void {
  const patch = (list: SpRow[] | null) => list && list.map((x) => (x.id === row.id ? { ...x, ...row } : x));
  rowsOrder.bump();
  pageList().projectsWritten();
  sp.setState({ rows: patch(sp.getState().rows) });
  takeProjects(patch(stores().list.getState().projects as SpRow[])!);
}

/** The folder picker's "add" (opened from this tab): said, the lists again. */
export function projectAdded(id: string, added: SpRow | null): void {
  setSpMsg(() => t("settings.projects.added", { name: added ? projectLabel(added) : id }), "ok");
  void loadSettingsProjects();
  page.renderSessions();
}

/** The project menu's "Default model": this tab with that project's model list open. */
export function openProjectModel(p: SpRow): void {
  sp.setState({ color: null, model: p.id, query: "" });
  page.openSettings("projects");
  spFocus(p.id, "m:");
  page.loadModels().then(() => { if (shownHere() && sp.getState().model === p.id) spFocus(p.id, "m:"); }).catch(() => {});
}

/**
 * Saves a project's default model ({provider, modelId, thinkingLevel?} or {model: null}); the row is patched, the open
 * session's chip follows when it is in that project. `focus`: what keeps the keyboard after the draw.
 */
export async function setProjectModel(p: SpRow, body: Record<string, unknown>, focus: string, pinned: boolean): Promise<void> {
  if (sp.getState().modelBusy || pinned) return;
  sp.setState({ modelBusy: true });
  const name = projectLabel(p);
  try {
    const row = await api(`/api/projects/${encodeURIComponent(p.id)}/model`, { method: "POST", body: JSON.stringify(body) }) as SpRow;
    patchProject({ defaultModelState: undefined, ...row });
    const d = row.defaultModel, rows = page.modelRows;
    setSpMsg(() => (d ? t("project.model.saved", { name, model: modelRefLabel(d, rows) }) : t("project.model.cleared", { name })), "ok");
    if (page.currentSession() && page.currentProjectId() === p.id) page.refreshSessionModel();
    page.syncReady(); // with no session open, the chip and the send gate follow the target project's default
  } catch (err) {
    if (!loggedOut(err)) { const e = err as ApiError; setSpMsg(() => t("model.change_failed", { error: errText(e.code, e.message, e.params) }), "error"); }
  }
  sp.setState({ modelBusy: false });
  spFocus(p.id, focus || "m:");
}

export async function recolorProject(p: SpRow, color: string | null): Promise<void> {
  try {
    const row = await api(`/api/projects/${encodeURIComponent(p.id)}/recolor`, { method: "POST", body: JSON.stringify({ color }) }) as SpRow;
    patchProject(row);
    setSpMsg(() => t("settings.projects.saved"), "ok");
  } catch (err) {
    if (loggedOut(err)) return;
    setSpMsg(() => pkErr(err as ApiError), "error");
  }
  spFocus(p.id, `c:${color || ""}`);
}

export async function renameProject(p: SpRow, name: string): Promise<void> {
  try {
    const row = await api(`/api/projects/${encodeURIComponent(p.id)}/rename`, { method: "POST", body: JSON.stringify({ name }) }) as SpRow;
    patchProject(row);
    setSpMsg(() => t("settings.projects.saved"), "ok");
  } catch (err) { if (!loggedOut(err)) setSpMsg(() => pkErr(err as ApiError), "error"); }
}

/**
 * Delete a project together with its sessions (the sidebar's project menu, settings > projects): count its sessions
 * (GET /api/projects?counts=1: every session, archived ones too, not the capped sidebar lists), confirm in #confirm,
 * then POST remove {sessions: "delete", expect}. The deleted sessions leave this tab's lists; an open one among them
 * closes as a deleted session does. The folder and its files stay (the confirmation says so), but the sessions'
 * worktrees go (Stage 6.0k, D333: what they hold that would be lost; web/features/cleanup). Sessions created,
 * unarchived or deleted elsewhere while the dialog was open make the server refuse (409 project_changed, nothing
 * deleted) with the fresh counts, and the confirmation is asked again with them. (Stage 13.1e, D672) Its sessions in the
 * trash go too (counted and checked the same way), and so do its memory notes and its own MCP servers: said when there
 * are some; one of these reads failing stops here, as the counts' does. (Stage 13.2a) Asked again after a delete that did
 * not end, it says how many of its deleted sessions are still being cleaned up, with what their worktrees would lose; the
 * answer's `left`, that something may have stayed on the disk.
 */
export async function deleteProject(p: SpRow, from: "settings" | "sidebar"): Promise<void> {
  const inSettings = from === "settings", name = projectLabel(p);
  const say = (fn: () => string, kind: string) => { if (inSettings) setSpMsg(fn, kind); else page.notice(fn, kind); };
  const failed = (err: unknown) => { if (!loggedOut(err)) say(() => t("project.deleteFailed", { error: pkErr(err as ApiError) }), "error"); };
  let c: { active?: number; archived?: number; trash?: number; left?: number }, notes = 0, mcp = 0;
  const wt = cleanupProjectAsk(p.id);
  try {
    const [r, mem, srv] = await Promise.all([api("/api/projects?counts=1"), api(`/api/memory/${encodeURIComponent(p.id)}`), api(`/api/mcp?project=${encodeURIComponent(p.id)}`)]) as [{ projects?: SpRow[] }, { notes?: unknown[] }, { servers?: { scope?: string; projectId?: string }[] }];
    notes = mem.notes?.length ?? 0;
    mcp = (srv.servers ?? []).filter((s) => s.scope === "project" && s.projectId === p.id).length;
    const row = (Array.isArray(r.projects) ? r.projects : []).find((y) => y.id === p.id);
    if (!row) { failed(Object.assign(new Error(""), { code: "no_such_project" })); page.refreshSessions().catch(() => {}); return; }
    c = row.sessions || { active: 0, archived: 0 };
  } catch (err) { failed(err); return; }
  await cleanupSoon(wt);
  let r: { deleted?: unknown[]; left?: number } | undefined, changed = false;
  for (;;) {
    const active = Number(c.active) || 0, archived = Number(c.archived) || 0, trash = Number(c.trash) || 0, left = Number(c.left) || 0, total = active + archived;
    const was = changed;
    const ok = await page.confirmDanger({
      title: () => t("project.deleteTitle", { name }),
      body: () => [
        ...(was ? [["cf-warn", t("err.project_changed", { active, archived, trash })]] : []),
        ...(total ? [["cf-warn", t("project.deleteSessions", { total, active, archived })]] : trash || left ? [] : [["", t("project.deleteNoSessions")]]),
        ...(trash ? [["cf-warn", t("project.deleteTrash", { count: trash })]] : []),
        ...(left ? [["cf-warn", t("project.deleteLeft", { count: left })]] : []),
        ...(total || trash || left ? cleanupProjectLines(wt) : []),
        ...(notes ? [["cf-warn", t("project.deleteNotes", { count: notes })]] : []),
        ...(mcp ? [["cf-warn", t("project.deleteMcp", { count: mcp })]] : []),
        ["cf-note", t(cleanupProjectOffline(wt) ? "project.deleteKeepsOffline" : "project.deleteKeeps")],
      ],
      ok: () => t("project.deleteYes"),
      cancel: () => t("project.deleteCancel"),
    });
    if (!ok) { if (changed) { page.refreshSessions().catch(() => {}); if (inSettings) void loadSettingsProjects(); } return; }
    const cur = page.currentSession() || "";
    const open = cur && page.currentProjectId() === p.id ? cur : null;
    if (open) page.setDeleting(open);
    try { r = await api(`/api/projects/${encodeURIComponent(p.id)}/remove`, { method: "POST", body: JSON.stringify({ sessions: "delete", expect: { active, archived, trash } }) }) as { deleted?: unknown[]; left?: number }; break; }
    catch (err) {
      const e = err as ApiError;
      if (e.code === "project_changed" && e.params) { c = e.params as typeof c; changed = true; continue; }
      failed(err);
      page.refreshSessions().catch(() => {}); // project_delete_failed: the sessions deleted before the failure are gone
      if (inSettings) void loadSettingsProjects();
      return;
    } finally { if (open && page.deletingNow() === open) page.setDeleting(null); }
  }
  const ids = Array.isArray(r.deleted) ? r.deleted.map(String) : [];
  for (const id of ids) page.forgetSession(id, false);
  pageList().dropProject(p.id); // (the list, its own list, its folded mark)
  const rows = sp.getState().rows;
  if (rows) sp.setState({ rows: rows.filter((y) => y.id !== p.id) });
  page.renderSessions();
  const left = Number(r.left) || 0;
  say(() => [t("project.deleted", { name, count: ids.length }), ...(left ? [t("project.deletedLeft", { count: left })] : [])].join(". "), inSettings ? "ok" : "info");
  if (inSettings) { document.getElementById("sp-add")?.focus(); void loadSettingsProjects(); }
  else { const n = document.getElementById("new"); if (n && n.getClientRects().length && !n.closest("[inert]")) n.focus(); } // its ⋯ is gone
  await page.refreshSessions().catch(() => {});
}
