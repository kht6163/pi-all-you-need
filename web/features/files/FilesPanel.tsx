// The Files tile's inside (Stage 3.1d, after pi-pocket (MIT) web/files-panel.js; React since Stage 8.3f; a lazy chunk):
// the open session's folder (its worktree when it has one) as a tree, read a folder at a time (GET
// /api/sessions/:id/tree?path=, src/tree.ts; lib treeRows), with a "Go to file" filter that ranks the @ mention list
// (GET /files, lib prepareFiles / suggestFiles). A file opens in the viewer (a relative path from the session's
// folder); a folder opens and closes in place (the open ones are remembered per session in this browser:
// piayn.files.open.<sid>). Hidden and git-ignored entries stay out unless "Show hidden" is on (piayn.files.all).
// Stage 3.2d: changed files carry the Changes view's mark (M / A / R / U; GET /tree/status, one git status per tree load,
// not per folder), a folder holding a change a dot, deleted files (no row) a count that opens the Changes view; when a
// run of the open session ends or its branch changes (the store's `reload`), the open tree is listed again in place
// (open folders, scroll and focus kept). The rows are keyed by path, so a row the viewer was opened from stays the same
// node through every draw (the viewer gives the focus back to it).
// The filter (#ft-q) is not a controlled input: a value set by a script followed by an "input" event (the e2e) is read
// from a native listener, which React 19's controlled inputs would miss.
import { memo, useEffect, useLayoutEffect, useMemo, useReducer, useRef, type KeyboardEvent as RKey, type MouseEvent as RMouse } from "react";
import { api } from "../../core/api.ts";
import { useDomIsland } from "../../core/dom-island.ts";
import { loggedOut, type ApiError } from "../../core/globals.ts";
import { tabStops } from "../../core/host-modal.ts";
import { useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { Icon } from "../../ui/controls.tsx";
import { openChanges } from "../changes/store.ts";
import { openViewer } from "../viewer/store.ts";
import { filesPhone } from "./FilesHost.tsx";
import { closeFiles, files } from "./store.ts";
import { page } from "../../core/page-ref.ts";
import { prepareFiles, suggestFiles } from "../../lib/core-composer.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { markedText } from "../../lib/core-pane.ts";
import { CHANGE_STATUS } from "../../lib/core-paths.ts";
import { projectLabel } from "../../lib/core-sessions.ts";
import { readOpenFolders, readTreeMarks, treeMarksNotes, treeParents, treeRows, treeStatusUrl, treeUrl, treeWanted, writeOpenFolders } from "../../lib/files.ts";

const FT_FOUND_MAX = 50;
const FT_LIST_RECHECK_MS = 5000;
/** The most folder listings asked for at once (each one is a git check-ignore the server runs); the rest wait. */
export const FT_TREE_PARALLEL = 4;
/** The deepest indent drawn (web/features/files/files.css data-depth rules; CSP: no inline styles); deeper rows stay at it. */
const FT_DEPTH_MAX = 12;

type Folder = { entries?: any[]; truncated?: boolean; hidden?: number; git?: boolean; loading?: boolean; stale?: boolean; error?: () => string };
type Marks = { files: Map<string, string>; dirs: Set<string>; deleted: number; more: number } | null;
type Hit = { path: string; name: string; parent: string; dir?: boolean; nameHits?: unknown; parentHits?: unknown };
/**
 * (12.1g, W6) A Map / Set that counts its changes (`n`): the tree's rows are made again only when the folders or the
 * open ones changed, not at every draw (a key moving the focus draws again). (`n | 0`: the constructor's own adds run
 * before the field is set.)
 */
class CountedMap<K, V> extends Map<K, V> {
  n = 0;
  override set(k: K, v: V): this { this.n = (this.n | 0) + 1; return super.set(k, v); }
  override delete(k: K): boolean { this.n++; return super.delete(k); }
  override clear(): void { this.n++; super.clear(); }
}
class CountedSet<T> extends Set<T> {
  n = 0;
  override add(v: T): this { this.n = (this.n | 0) + 1; return super.add(v); }
  override delete(v: T): boolean { this.n++; return super.delete(v); }
  override clear(): void { this.n++; super.clear(); }
}
/** One session's tile: replaced when another session opens (a late answer for the old one is dropped). */
type Ft = {
  sid: string; folders: CountedMap<string, Folder>; open: CountedSet<string>; query: string;
  list: unknown; listVersion: string | null; listAt: number; listLoading: boolean; listFailed: boolean;
  found: Hit[]; focus: string | null; reveal: string | null; treeBusy: number;
  marks: Marks; marksAt: number; marksBusy: boolean; marksAgain: boolean;
};

const storage = (): Storage | null => { try { return localStorage; } catch { return null; } };
let ftAll = false;
try { ftAll = localStorage.getItem("piayn.files.all") === "1"; } catch {}
/** The focus requests (the store's focusN) already served: a panel drawn again for a quiet open does not take the focus. */
let focusSeen = 0;
const coarse = () => typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;

function ftState(sid: string): Ft {
  return { sid, folders: new CountedMap(), open: new CountedSet(readOpenFolders(storage(), sid) as Set<string>), query: "", list: null, listVersion: null, listAt: 0, listLoading: false, listFailed: false, found: [], focus: null, reveal: null, treeBusy: 0, marks: null, marksAt: 0, marksBusy: false, marksAgain: false };
}

/** How many times a tree row was drawn (tests: a key moving the focus draws only the two rows whose Tab stop moved). */
export const ftRowDraws = { n: 0 };
/**
 * A tree row (an entry): drawn again only when its row (the same object while the tree is unchanged), its change mark
 * or whether it is the tree's Tab stop changed (12.1g, W6).
 */
const TreeRow = memo(function TreeRow({ r, st, dot, focus }: { r: any; st: string; dot: boolean; focus: boolean }) {
  ftRowDraws.n++;
  const t = useT();
  const depth = String(Math.min(r.depth, FT_DEPTH_MAX));
  const stTitle = st ? t(CHANGE_STATUS[st]!) : "";
  return (
    <button type="button" className={`ft-row ${r.dir ? "dir" : "file"}${r.ignored ? " ignored" : ""}${st ? " changed" : ""}`} role="treeitem" aria-level={r.depth + 1}
      data-path={r.path} data-depth={depth} aria-expanded={r.dir && !r.masked ? r.open : undefined} aria-disabled={r.masked ? true : undefined}
      // a name that holds a known secret comes masked (src/tree.ts): no path to ask for
      title={r.masked ? t("viewer.maskedName") : r.path} tabIndex={focus ? 0 : -1}>
      {r.dir ? <Icon name="chevron-down" cls={`ft-chev${r.open ? " open" : ""}`} /> : <span className="ft-chev" />}
      <Icon name={r.link ? "link" : r.dir ? "folder" : "file"} cls="ft-kind" />
      <span className="ft-name">{r.name}</span>
      {st ? <span className={`ft-st ${st === "??" ? "new" : st}`} title={stTitle} aria-label={stTitle}>{st === "??" ? "U" : st}</span> : null}
      {dot ? <span className="ft-dot" title={t("files.dirChanged")} aria-label={t("files.dirChanged")} /> : null}
    </button>
  );
});

/** A match's name and parent, their hits marked (lib markedText: text as text). */
function Marked({ cls, text, hits }: { cls: string; text: string; hits: unknown }) {
  const ref = useDomIsland<HTMLSpanElement>(() => [markedText(document, text, hits)], [text, hits]);
  return <span ref={ref} className={cls} />;
}

export default function FilesPanel({ host }: { host: HTMLElement }) {
  const t = useT();
  const sid = useStore(files, (s) => s.sid);
  const focusN = useStore(files, (s) => s.focusN);
  const reload = useStore(files, (s) => s.reload);
  const [, bump] = useReducer((n: number) => n + 1, 0);
  const ftRef = useRef<Ft | null>(null);
  if (!ftRef.current || ftRef.current.sid !== sid) ftRef.current = ftState(sid);
  const ft = ftRef.current;
  const qRef = useRef<HTMLInputElement>(null), treeRef = useRef<HTMLDivElement>(null), foundRef = useRef<HTMLDivElement>(null), closeRef = useRef<HTMLButtonElement>(null);
  /** The tree had the focus when the draw was asked for (its row may be gone after it: the focus goes to the kept one). */
  const treeHad = useRef(false);
  const live = (st: Ft) => ftRef.current === st && files.getState().open;

  function draw(): void {
    treeHad.current = !!treeRef.current?.contains(document.activeElement);
    bump();
  }
  const rowEl = (path: string | null) => (path === null || !treeRef.current ? null : [...treeRef.current.querySelectorAll<HTMLElement>(".ft-row")].find((b) => b.dataset.path === path) || null);

  /** Lists the folders the tree shows open but has not asked for, FT_TREE_PARALLEL at a time (each answer starts the next). */
  function load(st: Ft): void {
    if (!live(st)) return;
    if (!st.marksAt && !st.marksBusy) void marks(st);
    for (const p of treeWanted(st.folders, st.open) as string[]) { if (st.treeBusy >= FT_TREE_PARALLEL) break; void list(st, p); }
  }
  async function list(st: Ft, path: string): Promise<void> {
    // (a refresh or the Hidden switch asks again meanwhile: only the newest answer for the folder is kept; a folder asked
    // for again after a run keeps showing what it had until the answer comes)
    const had = st.folders.get(path);
    const mark: Folder = had && had.entries ? { entries: had.entries, truncated: had.truncated, hidden: had.hidden, git: had.git, loading: true } : { loading: true };
    st.folders.set(path, mark);
    const stale = () => !live(st) || st.folders.get(path) !== mark;
    st.treeBusy++;
    let r: any, err: unknown;
    try { r = await api(treeUrl(st.sid, path, ftAll)); } catch (e) { err = e; } finally { st.treeBusy--; }
    if (stale()) { load(st); return; } // (its slot is free again: the next waiting folder)
    if (!err) st.folders.set(path, { entries: Array.isArray(r.entries) ? r.entries : [], truncated: !!r.truncated, hidden: Number(r.hidden) || 0, git: !!r.git });
    else {
      if (loggedOut(err)) return; // the login form closed the tile
      const e = err as ApiError;
      // a remembered folder that is gone (or is no folder now): forgotten, not an error row
      if (path && ["no_such_file", "not_a_folder", "outside_project"].includes(e.code ?? "")) {
        st.folders.delete(path);
        st.open.delete(path);
        writeOpenFolders(storage(), st.sid, st.open);
      } else if (mark.entries) st.folders.set(path, { entries: mark.entries, truncated: mark.truncated, hidden: mark.hidden, git: mark.git }); // (a reload that failed: as it was)
      else st.folders.set(path, { error: () => requestErrorText(e.code, e.message, e.params) });
    }
    draw();
    load(st);
  }
  /** The marks are to be asked for again (now, or after the answer under way). */
  const marksStale = (st: Ft) => { if (st.marksBusy) st.marksAgain = true; else st.marksAt = 0; };
  /** The change marks of the session's folder (GET /tree/status): kept for the tree load, not asked per folder. */
  async function marks(st: Ft): Promise<void> {
    st.marksBusy = true;
    st.marksAgain = false;
    let m = st.marks;
    try { m = readTreeMarks(await api(treeStatusUrl(st.sid))); } catch {} // (a failure: the marks it had)
    st.marksBusy = false;
    if (!live(st)) return;
    st.marks = m;
    st.marksAt = Date.now();
    if (st.marksAgain) void marks(st); // a run ended while it was asked: its files may be newer
    draw();
  }
  function refresh(): void {
    ft.folders.clear();
    ft.listAt = 0;
    marksStale(ft);
    draw();
    load(ft);
    if (ft.query) loadList(ft);
  }
  /** The open tree listed again in place (Stage 3.2d): every folder keeps its rows until its answer comes; the marks again. */
  function reloadTree(st: Ft): void {
    for (const [p, f] of [...st.folders]) {
      if (f.entries) st.folders.set(p, { entries: f.entries, truncated: f.truncated, hidden: f.hidden, git: f.git, stale: true });
      else st.folders.delete(p); // (still loading, or failed: asked for again)
    }
    st.listAt = 0;
    marksStale(st);
    load(st);
  }
  function toggle(path: string, open: boolean): void {
    if (open) ft.open.add(path); else ft.open.delete(path);
    writeOpenFolders(storage(), ft.sid, ft.open);
    draw();
    load(ft);
  }
  /** "Go to file": the typed text ranks the session's file list as the @ popup does. */
  function query(q: string): void {
    ft.query = q.trim() ? q.trim() : "";
    if (ft.query) loadList(ft);
    draw();
  }
  function loadList(st: Ft): void {
    if (st.listLoading || (st.list && Date.now() - st.listAt < FT_LIST_RECHECK_MS)) return;
    st.listLoading = true;
    const since = st.listVersion ? `?since=${encodeURIComponent(st.listVersion)}` : "";
    api(`/api/sessions/${encodeURIComponent(st.sid)}/files${since}`).then((r: any) => {
      if (!r.same) { st.list = prepareFiles(Array.isArray(r.files) ? r.files : []); st.listVersion = r.version || null; }
      st.listFailed = false;
    }, () => { st.listFailed = !st.list; }).finally(() => {
      st.listLoading = false;
      st.listAt = Date.now();
      if (live(st)) draw();
    });
  }
  /** A match picked: a file opens in the viewer; a folder is shown open in the tree (its parents too), the filter emptied. */
  function pick(i: number): void {
    const it = ft.found[i];
    if (!it) return;
    if (!it.dir) { openViewer(it.path); return; }
    const path = it.path.replace(/\/+$/, "");
    for (const p of [...(treeParents(path) as string[]), path]) ft.open.add(p);
    writeOpenFolders(storage(), ft.sid, ft.open);
    ft.reveal = path;
    if (qRef.current) qRef.current.value = "";
    query("");
    load(ft);
  }
  /** A tree row clicked (or Enter / Space on it): a folder opens or closes, a file (or a link) opens in the viewer. */
  function activate(path: string): void {
    const r = (treeRows(ft.folders, ft.open) as any[]).find((x) => x.kind === "entry" && x.path === path);
    if (!r || r.masked) return;
    ft.focus = path;
    if (r.dir) toggle(path, !r.open);
    else openViewer(path);
  }

  // a new session's tile (and the first): its folder asked for, the filter emptied
  useEffect(() => {
    if (qRef.current) qRef.current.value = "";
    load(ft);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ft]);
  const reloadSeen = useRef(reload);
  useEffect(() => {
    if (reloadSeen.current === reload) return;
    reloadSeen.current = reload;
    reloadTree(ft);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reload]);
  // the focus into the tile when a person opened it: the close button on a phone (its keyboard would cover the tree), else the filter
  useLayoutEffect(() => {
    if (focusSeen === focusN) return;
    focusSeen = focusN;
    if (filesPhone() || coarse()) closeRef.current?.focus(); else qRef.current?.focus();
  }, [focusN]);
  // (12.1g, W6) the listeners below are added once; they call this draw's query (its tile's state)
  const latest = useRef(query);
  latest.current = query;
  // the filter: a native listener (see the head)
  useEffect(() => {
    const q = qRef.current;
    if (!q) return;
    const onInput = () => latest.current(q.value);
    q.addEventListener("input", onInput);
    return () => q.removeEventListener("input", onInput);
  }, []);
  // Esc (the filter's first Esc empties it) closes; on a phone (a full-screen sheet) Tab stays inside
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.isComposing) {
        e.preventDefault();
        e.stopPropagation();
        const q = qRef.current;
        if (e.target === q && q && q.value) { q.value = ""; latest.current(""); return; }
        closeFiles(true);
      } else if (e.key === "Tab" && filesPhone()) {
        const stops = tabStops(host);
        if (!stops.length) return;
        const i = stops.indexOf(document.activeElement as HTMLElement);
        e.preventDefault();
        stops[(i + (e.shiftKey ? -1 : 1) + stops.length) % stops.length]!.focus();
      }
    };
    host.addEventListener("keydown", key);
    return () => host.removeEventListener("keydown", key);
  }, [host]);

  // ---- what shows (12.1g, W6: the rows and the matches made again only when what they come from changed)
  const fv = ft.folders.n, ov = ft.open.n;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const rows = useMemo(() => treeRows(ft.folders, ft.open) as any[], [ft, fv, ov]);
  const entries = useMemo(() => rows.filter((r) => r.kind === "entry"), [rows]);
  if (ft.reveal && entries.some((r) => r.path === ft.reveal)) ft.focus = ft.reveal;
  if (!entries.some((r) => r.path === ft.focus)) ft.focus = entries.length ? entries[0].path : null;
  const on = !!ft.query;
  const found = useMemo(() => (on && ft.list ? (suggestFiles(ft.list, ft.query, FT_FOUND_MAX) as Hit[]) : []), [on, ft.list, ft.query]);
  ft.found = found;
  let meta = "";
  if (on) meta = !ft.list ? t(ft.listFailed ? "files.listFailed" : "files.listing") : ft.found.length ? t("files.found", { count: ft.found.length }) : t("files.noMatch");
  else {
    const top = ft.folders.get("");
    if (top && top.entries && top.hidden && !ftAll) meta = t(top.git ? "files.hiddenGit" : "files.hidden", { count: top.hidden });
  }
  // deleted files, and changes left unmarked past the server's cap: a line that opens the Changes view (it lists them)
  const notes = on ? [] : (treeMarksNotes(ft.marks) as [string, Record<string, unknown>][]);
  const project = page.projectById(page.currentProjectId() ?? "");

  // after a draw: a revealed folder takes the focus; a focused row that went: the kept one
  useLayoutEffect(() => {
    const want = ft.reveal ? rowEl(ft.reveal) : null;
    if (want) { ft.reveal = null; want.focus(); want.scrollIntoView({ block: "nearest" }); }
    else if (treeHad.current && !treeRef.current?.contains(document.activeElement)) rowEl(ft.focus)?.focus();
    treeHad.current = false;
  });

  const qKey = (e: RKey<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (ft.query) foundRef.current?.querySelector<HTMLElement>(".ft-hit")?.focus();
      else (treeRef.current?.querySelector<HTMLElement>('.ft-row[tabindex="0"]') || treeRef.current?.querySelector<HTMLElement>(".ft-row"))?.focus();
    } else if (e.key === "Enter" && ft.query) { e.preventDefault(); pick(0); }
  };
  /** The tree's keys, as in an editor's: ↑/↓, Home/End; → opens a folder (then goes into it), ← closes it or goes up. */
  const treeKey = (e: RKey<HTMLDivElement>) => {
    if (e.nativeEvent.isComposing || !treeRef.current) return;
    const all = [...treeRef.current.querySelectorAll<HTMLElement>(".ft-row")], i = all.indexOf(document.activeElement as HTMLElement);
    if (i < 0) return;
    const r = all[i]!, path = r.dataset.path!, dir = r.hasAttribute("aria-expanded"), isOpen = r.getAttribute("aria-expanded") === "true";
    const go = (n: number) => { e.preventDefault(); all[Math.max(0, Math.min(all.length - 1, n))]?.focus(); };
    if (e.key === "ArrowDown") go(i + 1);
    else if (e.key === "ArrowUp") go(i - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(all.length - 1);
    else if (e.key === "ArrowRight") { e.preventDefault(); if (dir && !isOpen) toggle(path, true); else if (dir) go(i + 1); }
    else if (e.key === "ArrowLeft") {
      e.preventDefault();
      if (dir && isOpen) { toggle(path, false); return; }
      if (path.includes("/")) rowEl(path.slice(0, path.lastIndexOf("/")))?.focus();
    }
  };
  const foundKey = (e: RKey<HTMLDivElement>) => {
    const hits = [...(foundRef.current?.querySelectorAll<HTMLElement>(".ft-hit") ?? [])], i = hits.indexOf(document.activeElement as HTMLElement);
    if (i < 0 || e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const n = i + (e.key === "ArrowDown" ? 1 : -1);
      if (n < 0) qRef.current?.focus(); else hits[n]?.focus();
    } else if (e.key === "Home" || e.key === "End") { e.preventDefault(); hits[e.key === "Home" ? 0 : hits.length - 1]!.focus(); }
  };
  // the row that has the focus is the tree's one Tab stop (a click, the arrows, a draw)
  const treeFocus = (e: React.FocusEvent<HTMLDivElement>) => {
    const b = (e.target as HTMLElement).closest?.(".ft-row") as HTMLElement | null;
    if (!b || ft.focus === b.dataset.path) return;
    ft.focus = b.dataset.path!;
    bump();
  };
  const treeClick = (e: RMouse<HTMLDivElement>) => { const b = (e.target as HTMLElement).closest(".ft-row") as HTMLElement | null; if (b) activate(b.dataset.path!); };
  const foundClick = (e: RMouse<HTMLDivElement>) => { const b = (e.target as HTMLElement).closest(".ft-hit") as HTMLElement | null; if (b) pick(Number(b.dataset.i)); };
  const btn = (id: string, ic: string, key: string, run: () => void, ref?: React.Ref<HTMLButtonElement>) => (
    <button ref={ref} type="button" className="icon-btn" id={id} title={t(key)} aria-label={t(key)} onClick={run}><Icon name={ic} /></button>
  );

  return (
    <>
      <div className="ft-head">
        <Icon name="folder" cls="ft-icon" />
        <h2 className="ft-title" id="ft-title"><span className="ft-label">{t("files.title")}</span><span className="ft-sub">{project ? projectLabel(project) : ""}</span></h2>
        {btn("ft-fold", "shrink", "files.fold", () => { ft.open.clear(); writeOpenFolders(storage(), ft.sid, ft.open); draw(); })}
        {btn("ft-refresh", "rotate-ccw", "files.refresh", refresh)}
        {btn("ft-close", "x", "files.close", () => closeFiles(true), closeRef)}
      </div>
      <div className="ft-bar">
        <input ref={qRef} className="ft-q" id="ft-q" type="search" autoComplete="off" spellCheck={false} maxLength={256} autoCapitalize="off" enterKeyHint="go"
          aria-controls="ft-found" placeholder={t("files.goTo")} aria-label={t("files.goTo")} onKeyDown={qKey} />
        <label className="ft-all">
          <input type="checkbox" id="ft-all" checked={ftAll} onChange={(e) => {
            ftAll = e.target.checked;
            try { localStorage.setItem("piayn.files.all", ftAll ? "1" : "0"); } catch {}
            refresh();
          }} />
          <span>{t("files.showHidden")}</span>
        </label>
      </div>
      <div className="ft-meta" id="ft-meta" aria-live="polite">{meta}</div>
      <button type="button" className="ft-gone" id="ft-gone" hidden={!notes.length} title={notes.length ? t("files.deletedOpen") : ""} onClick={() => openChanges()}>
        {notes.map(([key, params]) => t(key, params)).join(" · ")}
      </button>
      <div ref={treeRef} className="ft-tree" id="ft-tree" role="tree" aria-labelledby="ft-title" hidden={on} onClick={treeClick} onKeyDown={treeKey} onFocus={treeFocus}>
        {rows.map((r) => {
          if (r.kind !== "entry") {
            const text = r.kind === "loading" ? t("files.loading") : r.kind === "empty" ? t("files.empty") : r.kind === "more" ? t("files.more", { count: r.count }) : t("files.failed", { error: r.error() });
            return <div key={`${r.kind}:${r.path}:${r.depth}`} className={`ft-note${r.kind === "error" ? " err" : ""}`} data-depth={String(Math.min(r.depth, FT_DEPTH_MAX))}>{text}</div>;
          }
          // its change, as the Changes view marks it (a nested repository is a folder with one); a folder holding one: a dot
          const st = (ft.marks && ft.marks.files.get(r.path)) || "";
          const dot = !!(!st && r.dir && ft.marks && ft.marks.dirs.has(r.path));
          return <TreeRow key={r.path} r={r} st={st} dot={dot} focus={r.path === ft.focus} />;
        })}
      </div>
      <div ref={foundRef} className="ft-found" id="ft-found" role="listbox" hidden={!on} aria-label={t("files.matches")} onClick={foundClick} onKeyDown={foundKey}>
        {ft.found.map((it, i) => (
          <button key={`${i}:${it.path}`} type="button" className="ft-hit" role="option" data-i={i} title={it.path}>
            <Icon name={it.dir ? "folder" : "file"} cls="ft-kind" />
            <Marked cls="ft-name" text={it.dir ? `${it.name}/` : it.name} hits={it.nameHits} />
            <Marked cls="ft-parent" text={it.parent} hits={it.parentHits} />
          </button>
        ))}
      </div>
    </>
  );
}
