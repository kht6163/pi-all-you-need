// The file viewer's state (Stage 2.4a; React since Stage 8.3d): which file of which session it shows (GET
// /api/sessions/:id/view?path=, src/view.ts FileView), its answer or error, Source or rendered, where it was opened from.
// open: the viewer shows; a second open while it shows moves inside it (an entry, the parent, a path in a viewed
// Markdown file) and keeps the first opener. `seq` numbers the openings: an answer for an older one is dropped.
import { createStore } from "zustand/vanilla";
import { api } from "../../core/api.ts";
import { loggedOut, type ApiError } from "../../core/globals.ts";
import { page } from "../../core/page-ref.ts";
import { stores } from "../../core/store.ts";
import { t } from "../../core/i18n.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { viewUrl } from "../../lib/core-paths.ts";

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


/** Opens `path` of the open session (none: nothing); `line` > 1: the text scrolled to it. */
export function openViewer(path: string, line = 0): void {
  const sid = stores().session.getState().sid ?? "";
  if (!sid || !path) return;
  const was = viewer.getState();
  const a = document.activeElement;
  page.closeOverlays("open:overlay");
  const opener = was.open ? was.opener : a && a !== document.body ? a : null;
  const seq = was.seq + 1;
  viewer.setState({ open: true, seq, sid, path, line, view: null, error: null, source: false, opener, focus: was.open ? "body" : "close" });
  void load(seq, sid, path);
}

async function load(seq: number, sid: string, path: string): Promise<void> {
  try {
    const v = (await api(viewUrl(sid, path))) as FileView;
    if (viewer.getState().seq !== seq || !viewer.getState().open) return;
    viewer.setState({ view: v });
  } catch (err) {
    if (viewer.getState().seq !== seq || !viewer.getState().open) return;
    if (loggedOut(err)) return; // the login form closed the viewer
    const e = err as ApiError;
    viewer.setState({ error: () => t("viewer.failed", { error: requestErrorText(e.code, e.message, e.params) }) });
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

/** What the vanilla page reads of the open viewer (web/features/design's Open in Design): null while closed. */
export function viewerNow(): { sid: string; view: FileView | null } | null {
  const s = viewer.getState();
  return s.open ? { sid: s.sid, view: s.view } : null;
}
