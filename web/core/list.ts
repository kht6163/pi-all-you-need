// The sidebar's data actions (Stage 8.5a, D421; design 8.5 §2.3): the server calls and the order rules of the session
// and project lists, over the `list` store, with no DOM. app.js keeps what a list change does to the page (drawing,
// opening, streams) and reads and writes the data through its store-backed globals (STORE_VARS) and these actions; the
// React sidebar (wave 8.5 S1) subscribes to the same store and calls the same actions.
// The order rules moved here as they were (app.js since 4.8a-4.8g):
//  - D237: a list answer is taken only when no newer request's answer was taken (ask / takeActive / loadArchived).
//  - D242: a session forgotten after a list was asked is left out of that list's answer (forgotten / unforgotten).
//  - D240: the newest `sessions` event heard while a list was on its way is applied to it again (catchUp).
//  - D243: the `title` / `tags` patches heard meanwhile are replayed on it (heard / catchUp; a project's list too).
// One instance per page (pageList, shared by lib.js and the module bundle); a test makes its own with createList.
import type { StoreApi } from "zustand/vanilla";
import type { ListAnswer, ListProject, ListRow, ProjectListEntry, ProjectsAnswer } from "../../src/shared/list.ts";
import { pageStores, type ListState } from "./stores";
import { requestErrorText } from "../lib/core-errors.ts";
import { latest } from "./api.ts";
import { applyActivity as libApplyActivity, applyTitle as libApplyTitle, markSeen as libMarkSeen, markUnread as libMarkUnread, readSeen, readUnread, seenSince, sessionListFull, sideViewChoice } from "../lib/core-sessions.ts";
/** (Stage 8.8v) The web/lib names this part reads (env.lib, a test's, stands in for it). */
const LIB: Record<string, any> = { applyActivity: libApplyActivity, applyTitle: libApplyTitle, markSeen: libMarkSeen, markUnread: libMarkUnread, readSeen, readUnread, requestErrorText, seenSince, sessionListFull, sideViewChoice };

export type ListDeps = {
  /** A server call: the parsed JSON, or a thrown Error with .code / .params (app.js api: a 401 shows the login). */
  api: (path: string, init?: RequestInit) => Promise<unknown>;
  /** localStorage, or null when refused. */
  storage: () => Storage | null;
  /** web/lib: readSeen, markSeen, applyActivity, ... (default: its named imports, LIB, Stage 8.8v). */
  lib?: () => Record<string, any>;
  /** After the project list was taken (app.js syncReady). */
  onProjects?: () => void;
};

/** What a list request knew when it started: its number and the events heard and sessions forgotten by then. */
export type ListAsk = { n: number; heard: number; rowsHeard: number; mark: number };

const ROW_HEARD_MAX = 100;

export function createList(store: StoreApi<ListState>, deps: ListDeps) {
  const L = () => (deps.lib ? deps.lib() : LIB) as Record<string, any>;
  const get = () => store.getState();
  const set = (p: Partial<ListState>) => store.setState(p);
  // D237: the newest request started, the newest whose answer was used (the archived list's own pair); events: the
  // `sessions` events heard (D240)
  const order = { asked: 0, taken: 0, archivedAsked: 0, archivedTaken: 0, events: 0 };
  let lastActivity: unknown = null;
  const forgotten: string[] = [];
  const rowHeard: { n: number; patch: (rows: ListRow[]) => unknown }[] = [];
  let rowHeardN = 0, projListGen = 0;
  // (Stage 11.6c, RV2 #3) the projects' GETs and writes: an answer asked before a newer GET or a write (drop() too) is
  // not taken, and a GET on its way that is no longer fresh is not shared
  const projOrder = latest();
  let projectsLoading: { p: Promise<void>; fresh: () => boolean } | null = null;

  const unforgotten = (rows: ListRow[] | undefined, mark: number): ListRow[] => {
    if (!Array.isArray(rows)) return [];
    if (mark >= forgotten.length) return rows;
    const gone = new Set(forgotten.slice(mark));
    return rows.filter((s) => !gone.has(s.id));
  };
  const replay = (rows: ListRow[], since: number) => { for (const h of rowHeard) if (h.n > since) h.patch(rows); };
  const touch = () => set({ rev: get().rev + 1 });
  const knownSessions = (): ListRow[] => {
    const s = get();
    return [...s.sessions, ...s.archived, ...Object.values(s.projLists).flatMap((e) => (Array.isArray(e.rows) ? e.rows : []))];
  };
  const errorText = (err: any) => {
    const f = L().requestErrorText;
    return typeof f === "function" ? f(err.code || "", err.message, err.params) : String(err && err.message);
  };

  const list = {
    order,
    /** Every row this tab knows: the active list, the archived one, the projects' own. */
    knownSessions,
    /** Rows were patched in place: the parts that draw them follow. */
    touch,
    get lastActivity() { return lastActivity; },
    get forgottenCount() { return forgotten.length; },
    unforgotten,

    // ---- projects
    /**
     * GET /api/projects once at a time (a second call while a fresh one is on its way gets that one). `via`: another api
     * (boot's own, which shows no login on a 401). An answer after drop(), a write or a newer GET is not taken.
     */
    loadProjects(via?: (path: string) => Promise<unknown>): Promise<void> {
      if (projectsLoading?.fresh()) return projectsLoading.p;
      const fresh = projOrder.ask();
      const own = {
        fresh,
        p: (via ?? deps.api)("/api/projects")
          .then((r) => {
            if (!fresh()) return;
            const a = r as ProjectsAnswer;
            set({ projects: Array.isArray(a.projects) ? a.projects : [], projectsUnreadable: !!a.unreadable, projectsLoaded: true });
            deps.onProjects?.();
          })
          .finally(() => { if (projectsLoading === own) projectsLoading = null; }),
      };
      projectsLoading = own;
      return own.p;
    },
    /** Another GET of the projects starts now (Settings > Projects'): its answer is taken while this says so. */
    askProjects: (): (() => boolean) => projOrder.ask(),
    /** A write's answer was taken (rename, recolor, a project made): the GETs asked before it are not. */
    projectsWritten: (): void => projOrder.bump(),
    projectById: (id: string): ListProject | undefined => get().projects.find((p) => p.id === id),
    /** A project removed here: out of the list, its own list and its folded mark gone. */
    dropProject(id: string) {
      const s = get(), projLists = { ...s.projLists };
      delete projLists[id];
      projOrder.bump();
      set({ projects: s.projects.filter((p) => p.id !== id), projLists });
      list.setClosed(id, false);
    },

    // ---- the active and the archived list
    /** A request of the active list starts now: what it knows (D237, D240, D242, D243). */
    ask(): ListAsk { return { n: ++order.asked, heard: order.events, rowsHeard: rowHeardN, mark: forgotten.length }; },
    /** GET /api/sessions started now: its ask and its answer (`via`: boot's own api). */
    startActive(via?: (path: string) => Promise<unknown>): { ask: ListAsk; answer: Promise<ListAnswer> } {
      const ask = list.ask();
      return { ask, answer: (via ?? deps.api)("/api/sessions") as Promise<ListAnswer> };
    },
    /**
     * The active list's answer to `ask`: taken unless a newer request's answer was (then false). Also the seen marks'
     * start (the server's clock) and the projects' own lists (kept while the list is full, else dropped).
     */
    takeActive(ask: ListAsk, listed: ListAnswer): boolean {
      if (ask.n <= order.taken) return false;
      order.taken = ask.n;
      const sessions = unforgotten(listed.sessions, ask.mark), s = get();
      const patch: Partial<ListState> = { sessions, loaded: true, more: listed.more };
      if (s.since === null && typeof listed.now === "number") patch.since = L().seenSince(deps.storage(), listed.now);
      if (L().sessionListFull(sessions, listed.more)) projListGen++; else patch.projLists = {};
      set(patch);
      return true;
    },
    /** GET /api/sessions?archived=1, in the same order rule. */
    async loadArchived(): Promise<void> {
      const n = ++order.archivedAsked, mark = forgotten.length;
      const arch = (await deps.api("/api/sessions?archived=1")) as ListAnswer;
      if (n <= order.archivedTaken) return;
      order.archivedTaken = n;
      set({ archived: unforgotten(arch.sessions, mark), archivedMore: arch.more });
    },
    /** After the lists of `ask` were taken: the events heard since it started are applied to them again (D240, D243). */
    catchUp(ask: ListAsk) {
      const rows = knownSessions();
      if (lastActivity && order.events > ask.heard) L().applyActivity(rows, lastActivity);
      replay(rows, ask.rowsHeard);
      touch();
    },
    /** Boot met a 401: the answers on their way (the list, the projects) are not taken. */
    drop() { order.taken = order.asked; projOrder.bump(); },

    // ---- a project's own list (the Projects view while the active list is full)
    /** GET /api/sessions?project=<id>, once per list refresh; `done` runs when it settled (taken or not). */
    ensureProjectList(pid: string, done?: () => void) {
      const e = get().projLists[pid];
      if (e && (e.loading || e.gen === projListGen)) return;
      const gen = projListGen, heard = order.events, rowsHeard = rowHeardN, mark = forgotten.length;
      const slot: ProjectListEntry = { gen: e ? e.gen : -1, rows: e ? e.rows : null, loading: true, failed: false, error: "" };
      const put = (v: ProjectListEntry) => set({ projLists: { ...get().projLists, [pid]: v } });
      put(slot);
      deps.api(`/api/sessions?project=${encodeURIComponent(pid)}`).then((r) => {
        if (get().projLists[pid] !== slot) return;
        const a = r as ListAnswer, rows = Array.isArray(a.sessions) ? unforgotten(a.sessions, mark) : [];
        if (lastActivity && order.events > heard) L().applyActivity(rows, lastActivity); // (an event newer than the ask)
        replay(rows, rowsHeard);
        put({ gen, rows, loading: false, failed: false, error: "" });
      }, (err) => {
        if (get().projLists[pid] !== slot) return;
        // a removed project (404) has no sessions to show; any other failure is shown in its group (retried next refresh)
        const gone = err && err.code === "no_such_project";
        put({ gen, rows: gone ? [] : (e && e.rows) || null, loading: false, failed: !gone, error: errorText(err) });
      }).finally(() => done?.());
    },
    /** A row changed (`row`) or gone (none) in this tab: every list that holds it follows (until their next load). */
    patchRow(id: string, row?: ListRow) {
      const s = get();
      const fix = (rows: ListRow[]) => {
        const i = rows.findIndex((x) => x.id === id);
        if (i < 0) return rows;
        return row ? rows.map((x, k) => (k === i ? row : x)) : rows.filter((_, k) => k !== i);
      };
      const projLists: Record<string, ProjectListEntry> = {};
      for (const [k, e] of Object.entries(s.projLists)) projLists[k] = Array.isArray(e.rows) ? { ...e, rows: fix(e.rows) } : e;
      set({ sessions: fix(s.sessions), archived: fix(s.archived), projLists });
    },
    /** Only the projects' own lists (patchProjLists: the active and archived ones were set by the caller). */
    patchProjLists(id: string, row?: ListRow) {
      const s = get(), projLists: Record<string, ProjectListEntry> = {};
      for (const [k, e] of Object.entries(s.projLists)) {
        if (!Array.isArray(e.rows) || !e.rows.some((x) => x.id === id)) { projLists[k] = e; continue; }
        projLists[k] = { ...e, rows: row ? e.rows.map((x) => (x.id === id ? row : x)) : e.rows.filter((x) => x.id !== id) };
      }
      set({ projLists });
    },

    // ---- a session gone
    /** A deleted (or unknown) session: out of every list, its own title gone, and left out of the answers on their way. */
    forget(id: string) {
      const s = get(), titles = { ...s.titles };
      delete titles[id];
      set({ sessions: s.sessions.filter((x) => x.id !== id), archived: s.archived.filter((x) => x.id !== id), titles });
      list.patchProjLists(id);
      forgotten.push(id);
    },
    /** Only left out of the answers on their way (a #id the server does not know: it was in no list). */
    forgotten(id: string) { forgotten.push(id); },

    // ---- events
    /**
     * A `sessions` event: rows patched in place and the event kept for the lists on their way (D240). Returns lib
     * applyActivity's { changed, unknown } (unknown: working ids no row holds).
     */
    applyActivity(ev: any): { changed: boolean; unknown: string[] } {
      lastActivity = ev; order.events++;
      const r = L().applyActivity(knownSessions(), ev);
      if (get().since === null && ev && typeof ev.now === "number") set({ since: L().seenSince(deps.storage(), ev.now) });
      if (r.changed) touch(); // (RV6 #3: an event that changed no row draws no list)
      return r;
    },
    /** A patch of rows heard from an event (title, tags): replayed on a list asked before it (D243). */
    heard(patch: (rows: ListRow[]) => unknown) {
      rowHeard.push({ n: ++rowHeardN, patch });
      if (rowHeard.length > ROW_HEARD_MAX) rowHeard.shift();
    },
    /** `event: title` {id, title}: kept for the lists on their way, set in the rows. Whether a row changed. */
    applyTitle(ev: any): boolean {
      if (ev && typeof ev.id === "string") list.heard((rows) => L().applyTitle([rows], ev));
      const changed = !!L().applyTitle([knownSessions()], ev);
      if (changed) touch();
      return changed;
    },
    /** An opened session's own title outside the lists ("" none; undefined: dropped, its list row names it). */
    setTitle(id: string, title: string | undefined) {
      const titles = { ...get().titles };
      if (title === undefined) delete titles[id]; else titles[id] = title;
      set({ titles });
    },

    // ---- the sidebar's view and folded projects
    setView(v: string) { set({ view: v }); },
    /** Folds (true) or unfolds a project's group; stored (piayn.closedProjects). Whether it changed. */
    setClosed(id: string, on: boolean): boolean {
      const was = get().closed;
      if (was.has(id) === on) return false;
      const closed = new Set(was);
      if (on) closed.add(id); else closed.delete(id);
      set({ closed });
      try { deps.storage()?.setItem("piayn.closedProjects", JSON.stringify([...closed])); } catch {}
      return true;
    },

    // ---- seen and unread (this browser; a seen mark that moved is told to the server for the person's other devices,
    // Stage 10.9j, D546: src/features/seen.ts, their rows' seenAt)
    /** A session's finished run seen (lib markSeen on a copy). Whether the mark moved. */
    markSeen(id: string, at: number): boolean {
      const seen = { ...get().seen };
      const moved = !!L().markSeen(deps.storage(), seen, id, at);
      if (moved) { set({ seen }); deps.api(`/api/sessions/${id}/seen`, { method: "POST", body: JSON.stringify({ at: seen[id] }) }).catch(() => {}); } // (unchanged: no new object, the list is not drawn again)
      return moved;
    },
    /** Marked unread by hand (on) or not (lib markUnread on a copy). Whether it changed. */
    markUnread(id: string, on: boolean): boolean {
      const marked = new Set(get().marked);
      const changed = !!L().markUnread(deps.storage(), marked, id, on);
      if (changed) set({ marked });
      return changed;
    },
    /** The seen marks as stored (another tab's, a cleared storage). */
    readMarks() {
      const st = deps.storage(), s = get();
      set({ seen: L().readSeen(st), since: L().seenSince(st) ?? s.since, marked: L().readUnread(st) });
    },
    /** The first read at load: the stored view, folded projects and seen marks. */
    load() {
      const st = deps.storage();
      const patch: Partial<ListState> = { seen: L().readSeen(st), since: L().seenSince(st), marked: L().readUnread(st) };
      try { patch.view = L().sideViewChoice(st?.getItem("piayn.sideView")); } catch {}
      try {
        const v = JSON.parse(st?.getItem("piayn.closedProjects") || "[]");
        if (Array.isArray(v)) patch.closed = new Set(v.filter((x) => typeof x === "string").slice(0, 500));
      } catch {}
      set(patch);
    },
  };
  return list;
}

export type List = ReturnType<typeof createList>;

const KEY = "__piaynPageList";
/**
 * The page's one list (lib.js makes it for app.js, with app.js's api; the module bundle gets the same object). `deps`
 * is taken by the first call only.
 */
export function pageList(deps?: ListDeps): List {
  const g = globalThis as unknown as Record<string, List | undefined>;
  const had = g[KEY];
  if (had) return had;
  if (!deps) throw new Error("pageList: the page's list is not made yet");
  return (g[KEY] = createList(pageStores().list, deps));
}
