// The file viewer's state (Stage 2.4a; React since Stage 8.3d): which file of which session it shows (GET
// /api/sessions/:id/view?path=, src/view.ts FileView), its answer or error, Source or rendered, where it was opened from.
// open: the viewer shows; a second open while it shows moves inside it (an entry, the parent, a path in a viewed
// Markdown file) and keeps the first opener. `seq` numbers the openings: an answer for an older one is dropped.
import { createStore } from "zustand/vanilla";
import { api } from "../../core/api.ts";
import { legacy, loggedOut, pageLib, type ApiError } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";

/** src/view.ts FileView, as the viewer reads it. */
export type FileView = {
  kind: "text" | "image" | "dir" | "binary" | "too_large";
  path: string;
  display: string;
  size: number;
  lang?: string;
  text?: string;
  preview?: boolean;
  download?: boolean;
  parent?: string | null;
  entries?: { name: string; dir?: boolean; link?: boolean; masked?: boolean }[];
  truncated?: boolean;
};

export type ViewerState = {
  open: boolean;
  seq: number;
  sid: string;
  /** The path as asked (relative to the session's folder, or absolute). */
  path: string;
  line: number;
  view: FileView | null;
  error: (() => string) | null;
  source: boolean;
  opener: Element | null;
  /** Where the focus goes when the panel draws for this opening: the close button (opened) or the body (moved inside). */
  focus: "close" | "body";
};

export const viewer = createStore<ViewerState>(() => ({ open: false, seq: 0, sid: "", path: "", line: 0, view: null, error: null, source: false, opener: null, focus: "close" }));

type Lent = { currentSession?: () => string; closeOverlays?: (o: string) => void };

/** Opens `path` of the open session (none: nothing); `line` > 1: the text scrolled to it. */
export function openViewer(path: string, line = 0): void {
  const sid = (legacy() as Lent).currentSession?.() ?? "";
  if (!sid || !path) return;
  const was = viewer.getState();
  const a = document.activeElement;
  (legacy() as Lent).closeOverlays?.("open:overlay");
  const opener = was.open ? was.opener : a && a !== document.body ? a : null;
  const seq = was.seq + 1;
  viewer.setState({ open: true, seq, sid, path, line, view: null, error: null, source: false, opener, focus: was.open ? "body" : "close" });
  void load(seq, sid, path);
}

async function load(seq: number, sid: string, path: string): Promise<void> {
  try {
    const v = (await api(pageLib().viewUrl(sid, path))) as FileView;
    if (viewer.getState().seq !== seq || !viewer.getState().open) return;
    viewer.setState({ view: v });
  } catch (err) {
    if (viewer.getState().seq !== seq || !viewer.getState().open) return;
    if (loggedOut(err)) return; // the login form closed the viewer
    const e = err as ApiError;
    viewer.setState({ error: () => t("viewer.failed", { error: pageLib().requestErrorText(e.code, e.message, e.params) }) });
  }
}

/** Closes it (closed: nothing); the focus goes back to where it was opened from. */
export function closeViewer(): void {
  if (!viewer.getState().open) return;
  viewer.setState({ open: false, view: null, error: null });
}

/** Source and rendered (Markdown, an HTML preview). */
export function toggleSource(): void {
  const s = viewer.getState();
  if (s.open) viewer.setState({ source: !s.source });
}

/**
 * The open viewer's opener (closed: null); given a node, it becomes the opener (app.d/files.js: the tree's row was built
 * again while the viewer showed its file, so the focus goes back to the new row).
 */
export function viewerOpener(n?: Element): Element | null {
  const s = viewer.getState();
  if (!s.open) return null;
  if (n) viewer.setState({ opener: n });
  return viewer.getState().opener;
}

/** What the vanilla page reads of the open viewer (app.d/design.js's Open in Design): null while closed. */
export function viewerNow(): { sid: string; view: FileView | null } | null {
  const s = viewer.getState();
  return s.open ? { sid: s.sid, view: s.view } : null;
}
