// The Files tile's frame state (Stage 3.1d; React since Stage 8.3f): open or not, on which session, where it was
// opened from, and two counters the lazy panel (FilesPanel.tsx, which holds the tree, the marks and Go to file) reacts
// to: `focusN` (a person opened it, or opened it again: the focus goes into it) and `reload` (a run of its session
// ended or its branch changed: the open tree is listed again in place). Kept small: this is the first chunk.
import { createStore } from "zustand/vanilla";
import { page } from "../../core/page-ref.ts";
import { pnlNote } from "../panels/note.ts";
import { treeRunEnded, writeOpenFolders } from "../../lib/files-first.ts";

export type FilesState = {
  open: boolean;
  sid: string;
  opener: Element | null;
  /** Counts the focus requests (the panel focuses when it changes). */
  focusN: number;
  /** Counts the reloads asked for (a run's end, a branch change). */
  reload: number;
  /** Closing gives the focus back to the opener (a person closed it, or the focus was inside). */
  back: boolean;
};

export const files = createStore<FilesState>(() => ({ open: false, sid: "", opener: null, focusN: 0, reload: 0, back: false }));
const cur = () => page.currentSession() ?? "";
const box = () => document.getElementById("files");
const storage = (): Storage | null => { try { return localStorage; } catch { return null; } };

/**
 * Opens the tile on the open session's folder (already open on it: the focus goes to it). `quiet` (Stage 5.0w: a
 * session's panels put back, app.d/panels.js): no focus and nothing recorded; else a person opened it (pnlNote).
 */
export function openFiles({ quiet = false }: { quiet?: boolean } = {}): void {
  const sid = cur();
  if (!sid) return;
  const s = files.getState();
  if (s.open && s.sid === sid) { if (!quiet) files.setState({ focusN: s.focusN + 1 }); return; }
  const a = document.activeElement, b = box();
  page.closeOverlays("open:overlay"); // the session and project menus
  files.setState({ open: true, sid, opener: a && a !== document.body && !(b && b.contains(a)) ? a : null, back: false, ...(quiet ? {} : { focusN: s.focusN + 1 }) });
  document.body.classList.add("files-open");
  if (!quiet) pnlNote(sid, "f", 1);
}

/** Closes the tile; `refocus` true: a person closed it (Esc, Back, the close button, Alt+E): recorded, the focus back. */
export function closeFiles(refocus?: unknown): void {
  const s = files.getState();
  if (!s.open) return;
  if (refocus === true) pnlNote(s.sid, "f", 0); // (Stage 5.0w)
  const b = box();
  files.setState({ open: false, back: refocus === true || !!(b && b.contains(document.activeElement)) });
  document.body.classList.remove("files-open");
}

/** Another session opened: the open tile shows its folder (the panel starts again on it). */
export function filesSessionOpen(id: string): void {
  const s = files.getState();
  if (s.open && s.sid !== id) files.setState({ sid: id });
}
/** The open session closed or deleted: the tile goes. */
export function filesSessionClose(id: string): void {
  if (files.getState().open && files.getState().sid === id) closeFiles(false);
}
/** A deleted session: its remembered open folders go. */
export function filesSessionForget(id: string): void {
  writeOpenFolders(storage(), id, null);
}

/** The open session's runs (Stage 3.2d, lib treeRunEnded): tracked while the tile is closed too (a tile opened mid-run). */
const run = {};
export function filesAfterRun(state: unknown): void {
  const id = cur();
  if (treeRunEnded(run, state, id) && files.getState().open && files.getState().sid === id) files.setState((s) => ({ reload: s.reload + 1 }));
}
