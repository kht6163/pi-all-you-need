// Settings > Projects' state and its actions (Stage 2.2b; 2.4d models; 6.0k worktrees; React since Stage 8.5k): in the
// first chunk, because the project menu's "Default model" and "Delete" (headMenu 10, 30) and the folder picker's "add"
// reach them while the tab is closed. Every project (GET /api/projects?counts=1) with its color, name (renamed in
// place), path, session counts and status; a color choice; the project's default model; delete (with its sessions,
// after the #confirm dialog; never the default - there is none).
import { createStore } from "zustand/vanilla";
import { api } from "../../core/api.ts";
import { legacy, loggedOut, pageLib, type ApiError } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";
import { pageList } from "../../core/list.ts";
import { stores } from "../../core/store.ts";

export type SpRow = {
  id: string; path?: string; name?: string; display?: string; color?: string; colorAuto?: boolean; available?: boolean;
  host?: { id: string; name: string } | null; reason?: string; sessions?: { active?: number; archived?: number };
  defaultModel?: { provider: string; modelId: string; thinkingLevel?: string } | null; defaultModelState?: string;
  [k: string]: unknown;
};
/** What keeps the keyboard after a draw: the row and the control ("rename", "color", "model", "c:<color>", "m:<key>", "l:<level>", "q:"). */
export type SpFocus = { id: string; act: string; n: number };

export type SpState = {
  /** GET /api/projects?counts=1's rows (null before the first); whether every count is known. */
  rows: SpRow[] | null;
  complete: boolean;
  msg: { fn: () => string; kind: string } | null;
  /** The project renamed in place, whose palette / model list is open (one at a time). */
  edit: string | null;
  color: string | null;
  model: string | null;
  modelBusy: boolean;
  /** The open model list's search. */
  query: string;
  focus: SpFocus | null;
};
export const sp = createStore<SpState>(() => ({ rows: null, complete: true, msg: null, edit: null, color: null, model: null, modelBusy: false, query: "", focus: null }));

const L = () => pageLib();
type Lent = {
  renderSessions?: () => void; refreshSessions?: () => Promise<void>; syncReady?: () => void; refreshSessionModel?: () => void;
  forgetSession?: (id: string, render: boolean) => void; setDeleting?: (id: string | null) => void; deletingNow?: () => string | null;
  confirmDanger?: (o: Record<string, unknown>) => Promise<boolean>; notice?: (fn: () => string, kind?: string) => void;
  currentSession?: () => string; currentProjectId?: () => string; openSettings?: (tab: string) => void; loadModels?: (force?: boolean) => Promise<void>;
  modelRows?: unknown[] | null;
};
const lent = () => legacy() as Lent;
const bridged = (name: string, ...a: unknown[]): any => { const f = (globalThis as any).PiaynBridge?.provided?.[name]; return typeof f === "function" ? f(...a) : undefined; };
export const pkErr = (err: ApiError): string => L().requestErrorText(err.code || "", err.message, err.params);
const shownHere = () => { const u = stores().ui.getState(); return u.page === "settings" && u.settingsTab === "projects"; };

export function setSpMsg(fn: (() => string) | null, kind = ""): void { sp.setState({ msg: fn ? { fn, kind } : null }); }
/** The keyboard to `act` of row `id` after the next draw. */
export function spFocus(id: string, act: string): void { sp.setState({ focus: { id, act, n: (sp.getState().focus?.n ?? 0) + 1 } }); }

/** The page's projects follow a row list (the sidebar, the send gate). */
function takeProjects(rows: SpRow[], unreadable?: boolean): void {
  const st = stores().list;
  st.setState({ projects: rows as never, ...(unreadable === undefined ? {} : { projectsUnreadable: unreadable }), projectsLoaded: true });
  lent().renderSessions?.();
}

/** GET /api/projects?counts=1 (never under an open rename): the rows, and the page's project list with them. */
export async function loadSettingsProjects(): Promise<void> {
  if (sp.getState().edit) return;
  try {
    const r = await api("/api/projects?counts=1") as { projects?: SpRow[]; countsComplete?: boolean; unreadable?: boolean };
    if (sp.getState().edit) return;
    const rows = Array.isArray(r.projects) ? r.projects : [];
    sp.setState({ rows, complete: r.countsComplete !== false });
    takeProjects(rows, !!r.unreadable);
    lent().syncReady?.();
  } catch (err) {
    if (loggedOut(err)) return;
    setSpMsg(() => t("project.loadFailed", { error: pkErr(err as ApiError) }), "error");
  }
}

/** A row changed on the server (rename, recolor, model): patched in place in both lists (new arrays). */
export function patchProject(row: SpRow): void {
  const patch = (list: SpRow[] | null) => list && list.map((x) => (x.id === row.id ? { ...x, ...row } : x));
  sp.setState({ rows: patch(sp.getState().rows) });
  takeProjects(patch(stores().list.getState().projects as SpRow[])!);
}

/** The folder picker's "add" (opened from this tab): said, the lists again. */
export function projectAdded(id: string, added: SpRow | null): void {
  setSpMsg(() => t("settings.projects.added", { name: added ? L().projectLabel(added) : id }), "ok");
  void loadSettingsProjects();
  lent().renderSessions?.();
}

/** The project menu's "Default model": this tab with that project's model list open. */
export function openProjectModel(p: SpRow): void {
  sp.setState({ color: null, model: p.id, query: "" });
  lent().openSettings?.("projects");
  spFocus(p.id, "m:");
  lent().loadModels?.().then(() => { if (shownHere() && sp.getState().model === p.id) spFocus(p.id, "m:"); }).catch(() => {});
}

/**
 * Saves a project's default model ({provider, modelId, thinkingLevel?} or {model: null}); the row is patched, the open
 * session's chip follows when it is in that project. `focus`: what keeps the keyboard after the draw.
 */
export async function setProjectModel(p: SpRow, body: Record<string, unknown>, focus: string, pinned: boolean): Promise<void> {
  if (sp.getState().modelBusy || pinned) return;
  sp.setState({ modelBusy: true });
  const name = L().projectLabel(p);
  try {
    const row = await api(`/api/projects/${encodeURIComponent(p.id)}/model`, { method: "POST", body: JSON.stringify(body) }) as SpRow;
    patchProject({ defaultModelState: undefined, ...row });
    const d = row.defaultModel, rows = lent().modelRows;
    setSpMsg(() => (d ? t("project.model.saved", { name, model: L().modelRefLabel(d, rows) }) : t("project.model.cleared", { name })), "ok");
    if (lent().currentSession?.() && lent().currentProjectId?.() === p.id) lent().refreshSessionModel?.();
    lent().syncReady?.(); // with no session open, the chip and the send gate follow the target project's default
  } catch (err) {
    if (!loggedOut(err)) { const e = err as ApiError; setSpMsg(() => t("model.change_failed", { error: L().errText(e.code, e.message, e.params) }), "error"); }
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
 * deleted) with the fresh counts, and the confirmation is asked again with them.
 */
export async function deleteProject(p: SpRow, from: "settings" | "sidebar"): Promise<void> {
  const inSettings = from === "settings", name = L().projectLabel(p), x = lent();
  const say = (fn: () => string, kind: string) => { if (inSettings) setSpMsg(fn, kind); else x.notice?.(fn, kind); };
  const failed = (err: unknown) => { if (!loggedOut(err)) say(() => t("project.deleteFailed", { error: pkErr(err as ApiError) }), "error"); };
  let c: { active?: number; archived?: number };
  const wt = bridged("cleanupProjectAsk", p.id);
  try {
    const r = await api("/api/projects?counts=1") as { projects?: SpRow[] };
    const row = (Array.isArray(r.projects) ? r.projects : []).find((y) => y.id === p.id);
    if (!row) { failed(Object.assign(new Error(""), { code: "no_such_project" })); x.refreshSessions?.().catch(() => {}); return; }
    c = row.sessions || { active: 0, archived: 0 };
  } catch (err) { failed(err); return; }
  if (wt) await bridged("cleanupSoon", wt);
  let r: { deleted?: unknown[] } | undefined, changed = false;
  for (;;) {
    const active = Number(c.active) || 0, archived = Number(c.archived) || 0, total = active + archived;
    const was = changed;
    const ok = await x.confirmDanger?.({
      title: () => t("project.deleteTitle", { name }),
      body: () => [
        ...(was ? [["cf-warn", t("err.project_changed", { active, archived })]] : []),
        total ? ["cf-warn", t("project.deleteSessions", { total, active, archived })] : ["", t("project.deleteNoSessions")],
        ...((total && wt && bridged("cleanupProjectLines", wt)) || []),
        ["cf-note", t("project.deleteKeeps")],
      ],
      ok: () => t("project.deleteYes"),
      cancel: () => t("project.deleteCancel"),
    });
    if (!ok) { if (changed) { x.refreshSessions?.().catch(() => {}); if (inSettings) void loadSettingsProjects(); } return; }
    const cur = x.currentSession?.() || "";
    const open = cur && x.currentProjectId?.() === p.id ? cur : null;
    if (open) x.setDeleting?.(open);
    try { r = await api(`/api/projects/${encodeURIComponent(p.id)}/remove`, { method: "POST", body: JSON.stringify({ sessions: "delete", expect: { active, archived } }) }) as { deleted?: unknown[] }; break; }
    catch (err) {
      const e = err as ApiError;
      if (e.code === "project_changed" && e.params) { c = e.params as typeof c; changed = true; continue; }
      failed(err);
      x.refreshSessions?.().catch(() => {}); // project_delete_failed: the sessions deleted before the failure are gone
      if (inSettings) void loadSettingsProjects();
      return;
    } finally { if (open && x.deletingNow?.() === open) x.setDeleting?.(null); }
  }
  const ids = Array.isArray(r.deleted) ? r.deleted.map(String) : [];
  for (const id of ids) x.forgetSession?.(id, false);
  pageList().dropProject(p.id); // (the list, its own list, its folded mark)
  const rows = sp.getState().rows;
  if (rows) sp.setState({ rows: rows.filter((y) => y.id !== p.id) });
  x.renderSessions?.();
  say(() => t("project.deleted", { name, count: ids.length }), inSettings ? "ok" : "info");
  if (inSettings) { document.getElementById("sp-add")?.focus(); void loadSettingsProjects(); }
  else { const n = document.getElementById("new"); if (n && n.getClientRects().length && !n.closest("[inert]")) n.focus(); } // its ⋯ is gone
  await x.refreshSessions?.().catch(() => {});
}
