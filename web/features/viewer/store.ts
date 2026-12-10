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


/**
 * Opens `path` of the open session (none: nothing); `line` > 1: the text scrolled to it. `near` (a path in the log,
 * Stage 11.1n): the folders its answer names, where a bare name missing in the session's folder is looked for next.
 */
export function openViewer(path: string, line = 0, near?: string[]): void {
  const sid = stores().session.getState().sid ?? "";
  if (!sid || !path) return;
  const was = viewer.getState();
  const a = document.activeElement;
  page.closeOverlays("open:overlay");
  const opener = was.open ? was.opener : a && a !== document.body ? a : null;
  const seq = was.seq + 1;
  viewer.setState({ open: true, seq, sid, path, line, view: null, error: null, source: false, opener, focus: was.open ? "body" : "close" });
  void load(seq, sid, path, near);
}

/** A name with no folder in it (`plan.md`, `plan.md` of `plan.md:12`): the only kind looked for elsewhere. */
const bare = (p: string) => p !== "" && p !== "." && p !== ".." && !p.includes("/") && !p.includes("\\");
/** How many paths a several-named error lists. */
const MANY_SHOWN = 3;

/**
 * (Stage 11.1n) Where a bare name missing in the session's folder is: the first of `near`'s folders that has it (in
 * their order), else the project's one file of that name (GET /files?q=, the @ list: the session's folder, confined as
 * the view route is; &fresh=1, Stage 11.1s: made now — the kept list may be older than a file the agent just wrote). {view} found; {many} several files of that name and no folder of `near` has it; {} none.
 */
async function findBare(sid: string, name: string, near: string[]): Promise<{ path?: string; view?: FileView; many?: string[] }> {
  const look = async (path: string) => {
    try { return (await api(viewUrl(sid, path))) as FileView; } catch (e) { if (loggedOut(e)) throw e; return undefined; }
  };
  for (const dir of near) {
    const path = `${dir}/${name}`, v = await look(path);
    if (v) return { path, view: v };
  }
  let files: string[] = [];
  try {
    const r = (await api(`/api/sessions/${encodeURIComponent(sid)}/files?q=${encodeURIComponent(name)}&fresh=1`)) as { files?: unknown };
    if (Array.isArray(r?.files)) files = r.files.filter((f): f is string => typeof f === "string" && (f === name || f.endsWith(`/${name}`)));
  } catch (e) { if (loggedOut(e)) throw e; }
  if (files.length > 1) return { many: files };
  const v = files.length === 1 ? await look(files[0]!) : undefined;
  return v ? { path: files[0]!, view: v } : {};
}

async function load(seq: number, sid: string, path: string, near?: string[]): Promise<void> {
  const stale = () => viewer.getState().seq !== seq || !viewer.getState().open;
  try {
    const v = (await api(viewUrl(sid, path))) as FileView;
    if (stale()) return;
    viewer.setState({ view: v });
  } catch (err) {
    if (stale()) return;
    if (loggedOut(err)) return; // the login form closed the viewer
    const e = err as ApiError;
    // (Stage 11.1n) a bare name of an answer (`plan.html` in a table, its folder named above): as written it is the
    // session's folder's file (that one wins: what the name says); missing there, looked for where the answer points
    if (near && e.code === "no_such_file" && bare(path)) {
      let found: Awaited<ReturnType<typeof findBare>>;
      try { found = await findBare(sid, path, near); } catch { return; } // (logged out: the login form closed it)
      if (stale()) return;
      if (found.view) { viewer.setState({ path: found.path!, view: found.view }); return; }
      const many = found.many;
      if (many) {
        const paths = many.slice(0, MANY_SHOWN).join(", ") + (many.length > MANY_SHOWN ? ", …" : "");
        viewer.setState({ error: () => t("viewer.manyNamed", { name: path, count: many.length, paths }) });
        return;
      }
    }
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
