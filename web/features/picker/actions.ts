// The folder picker's requests (Stage 3.0j; React since Stage 8.5j; the lazy chunk with the panel): GET /api/fs (a
// folder's subfolders; ?host= on an SSH host, Stage 3.9f), POST /api/fs/mkdir, and Open: POST /api/projects (an existing
// one is used as is), then the project list again and either a session in it ("new") or the settings list ("add").
// (Stage 6.5i, D354) A folder inside $PIAYN_HOME is refused (400, its error shows); a folder holding it (~, /) is warned
// about first (409 project_holds_piayn_home) and a second Open of that same folder adds it (holdsHome: true).
import { api } from "../../core/api.ts";
import { chunk } from "../../core/chunk.ts";
import { loggedOut, type ApiError } from "../../core/globals.ts";
import { page } from "../../core/page-ref.ts";
import { t } from "../../core/i18n.ts";
import { pageList } from "../../core/list.ts";
import { closePicker, pk, type PkDir, type PkListing } from "./store.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { pushRecent } from "../../lib/core-pane.ts";

/** (Stage 8.9i, D438: imported, was PiaynBridge.provided.projectAdded) What "add" tells: web/features/projects' lazy store (a test puts a stand-in). */
export const pickerTells = {
  added: (id: string, added: Parameters<typeof import("../projects/store.ts").projectAdded>[1]): void => { void chunk(import("../projects/store.ts")).then((m) => m.projectAdded(id, added)); },
};

export const PK_RECENT = "piayn.pickerRecent", PK_HIDDEN = "piayn.pickerHidden";
const ls = (): Storage | null => { try { return localStorage; } catch { return null; } };
/** The recent folders (this machine's; newest first). */
export function pkRecent(): string[] {
  try { return pushRecent(JSON.parse(ls()?.getItem(PK_RECENT) || "[]"), ""); } catch { return []; }
}
export const hiddenShown = (): boolean => ls()?.getItem(PK_HIDDEN) === "1";
export function setHiddenShown(on: boolean): void {
  try { ls()?.setItem(PK_HIDDEN, on ? "1" : "0"); } catch {}
  const L0 = pk.getState().listing;
  if (L0) void pickerGo(L0.path);
}
export const pkErr = (err: ApiError): string => requestErrorText(err.code || "", err.message, err.params);
const setMsg = (fn: (() => string) | null, kind = "", create?: string) => pk.setState({ msg: fn ? { fn, kind, create } : null });

/** Shows `r` (an answer for the open picker): the selection and the typed text start over; a typed path's field closes. */
function showListing(r: PkListing, typed: boolean, focus = typed): void {
  const s = pk.getState();
  if (!s.host) { try { ls()?.setItem(PK_RECENT, JSON.stringify(pushRecent(pkRecent(), r.path))); } catch {} }
  pk.setState({ listing: r, sel: null, msg: null, loading: false, home: s.host ? s.home : r.home || s.home, ...(typed ? { pathOpen: false } : {}), ...(focus ? { focusList: s.focusList + 1 } : {}) });
}

/** Show a folder (null: the server's default, home). A newer request drops an older answer (asked). */
export async function pickerGo(path: string | null, opts: { typed?: boolean; focus?: boolean } = {}): Promise<void> {
  const s = pk.getState();
  if (!s.open) return;
  const gen = s.gen, my = s.asked + 1;
  pk.setState({ asked: my, loading: true, homeAck: null }); // (Stage 6.5i) another folder shown: warned again
  const q = new URLSearchParams();
  if (s.host) q.set("host", s.host);
  if (path) q.set("path", path);
  if (hiddenShown()) q.set("hidden", "1");
  const mine = () => { const n = pk.getState(); return n.open && n.gen === gen && n.asked === my; };
  try {
    const r = await api(`/api/fs?${q}`) as PkListing;
    if (mine()) showListing(r, !!opts.typed, !!(opts.typed || opts.focus));
  } catch (e) {
    const err = e as ApiError;
    if (!mine()) return;
    pk.setState({ loading: false });
    if (loggedOut(err)) return; // the login closed the picker
    setMsg(() => pkErr(err), "error", opts.typed && err.code === "path_missing" ? String(path) : undefined);
    if (opts.typed) pk.setState({ focusPath: pk.getState().focusPath + 1 });
  }
}

/** Show `path` on this machine (`host` null) or on an SSH host: another machine starts with no listing and no selection. */
export function pickerAt(host: { id: string; name: string } | null, path: string): void {
  const s = pk.getState();
  if (!s.open) return;
  if ((s.host || null) !== (host ? host.id : null)) pk.setState({ host: host ? host.id : null, hostName: host ? host.name : "", listing: null, sel: null });
  void pickerGo(path);
}

/** A click (or Space) on a folder: selects it; on the selected one, clears it (Open uses the shown folder). */
export function pickerSelect(path: string): void {
  const s = pk.getState(), d = s.listing && (s.listing.dirs || []).find((x) => x.path === path);
  if (!d) return;
  pk.setState({ sel: s.sel && s.sel.path === d.path ? null : d });
}

/** The folder Open would use: the selected one, else the shown one. */
export const pickerTarget = (): PkDir | PkListing | null => { const s = pk.getState(); return s.sel || s.listing; };

export async function pickerMkdir(path: string): Promise<void> {
  const s = pk.getState();
  if (!s.open || s.busy) return;
  const gen = s.gen;
  pk.setState({ busy: true });
  const mine = () => { const n = pk.getState(); return n.open && n.gen === gen; };
  try {
    const r = await api("/api/fs/mkdir", { method: "POST", body: JSON.stringify(s.host ? { host: s.host, path } : { path }) }) as PkListing;
    if (!mine()) return;
    pk.setState({ asked: pk.getState().asked + 1, newOpen: false }); // an earlier browse must not replace the new folder
    showListing(r, true);
  } catch (e) {
    if (!mine() || loggedOut(e)) return;
    setMsg(() => pkErr(e as ApiError), "error");
  } finally { if (mine()) pk.setState({ busy: false }); }
}

/** The new folder field's name under the shown folder (a Windows host's folder: backslashes). */
export function newFolderPath(name: string): string | null {
  const L0 = pk.getState().listing;
  if (!name || !L0) return null;
  const win = /^[A-Za-z]:\\/.test(L0.path); // (Stage 3.9f) a Windows host's folder
  return win ? `${L0.path.replace(/\\$/, "")}\\${name}` : `${L0.path === "/" ? "" : L0.path}/${name}`;
}

/**
 * Open: the target folder becomes a project (POST /api/projects; an existing one: used), the project list loads again,
 * the picker closes; then "add" tells the settings list, "new" starts a session there (and attaches what was dropped or
 * pasted before there was a project).
 */
export async function pickerOpenTarget(): Promise<void> {
  const s = pk.getState(), tg = pickerTarget();
  if (!s.open || !tg || s.busy) return;
  const gen = s.gen;
  const mine = () => { const n = pk.getState(); return n.open && n.gen === gen; };
  pk.setState({ busy: true });
  let id = tg.projectId, row: { id: string } | null = null;
  // (Stage 6.5i, D354) a folder that holds piayn's data folder: the first Open says so, a second Open of it adds it
  const holdsHome = !s.host && s.homeAck === tg.path;
  try {
    if (!id) {
      row = await api("/api/projects", { method: "POST", body: JSON.stringify(s.host ? { host: s.host, path: tg.path } : { path: tg.path, ...(holdsHome ? { holdsHome: true } : {}) }) }) as { id: string };
      id = row.id;
    }
  } catch (e) {
    const err = e as ApiError;
    if (err.code === "project_exists" && err.params && typeof err.params.id === "string") id = err.params.id; // already one: use it
    else if (err.code === "project_holds_piayn_home" && mine()) {
      pk.setState({ homeAck: tg.path, busy: false });
      setMsg(() => t("picker.holdsHome"), "warn");
      return;
    } else {
      if (mine()) pk.setState({ busy: false });
      if (loggedOut(err)) return;
      if (mine()) setMsg(() => pkErr(err), "error");
      return;
    }
  }
  if (!mine() || !id) return;
  const list = pageList();
  list.projectsWritten(); // (Stage 11.6c, RV2 #3) a GET on its way may not hold it: asked anew
  await list.loadProjects().catch(() => {});
  const added = list.projectById(id) || row, mode = s.mode, pending = s.pending;
  list.setClosed(id, false);
  await closePicker();
  if (mode === "add") pickerTells.added(id, added); // (Settings > Projects' line and lists)
  else {
    const sid = await page.newSession(id);
    if (sid && pending && page.currentSession() === sid) page.addFiles(pending.files, pending.pasted); // dropped / pasted before there was a project
  }
}
