// The page's stores without React (Stage 8.5a, D421; design 8.5 §2.2–§2.3): the state types, a fresh set, and the
// page's one set. Loaded twice on a page - in lib.js (the classic IIFE of web/lib, which runs before app.js: web/lib/
// stores.ts) and in the module bundle (web/core/store.ts) - and both get the same objects through one globalThis key, so
// the vanilla app's store-backed globals (app.js STORE_VARS) and the React parts read and write one source.
// zustand's vanilla createStore: setState is synchronous (a write is read back at once), a listener runs on each write.
import { createStore, type StoreApi } from "zustand/vanilla";
import type { MeInfo } from "../../src/shared/me.ts";
import type { ListProject, ListRow, ProjectListEntry } from "../../src/shared/list.ts";

export type MeState = {
  /** /api/me's last answer (null before the first). */
  me: MeInfo | null;
};

export type UiState = {
  /** The page: the chat or the settings dialog. */
  page: "chat" | "settings";
  /** The settings tab last selected (kept when settings closes, as app.js's settingsTab). */
  settingsTab: string;
  /** Counts selectTab calls: a part that loads when its tab shows (the about card) reacts to each showing. */
  tabShown: number;
  /** (Stage 8.5j) The folder picker is open (web/features/picker; app.js's store-backed `pk`). */
  picker: boolean;
  /** (Stage 8.5l) "Own git worktree" for new sessions (web/features/new-session; app.js's store-backed `ownWorktree`). */
  ownWorktree: boolean;
  /** (Stage 8.6g) What a message sent while the agent works does, remembered [busyMode], and Interrupt chosen for the
   *  next one [sendInterrupt] (app.js setBusyMode / setInterrupt; the queue bar's buttons, web/features/queue). 8.7 C1
   *  moves both to the composer's store. */
  busyMode: "steer" | "followUp";
  sendInterrupt: boolean;
  /** (Stage 8.7g) Settings > General's choices, this browser's (app.js sets them: setTheme, setShowThinking,
   *  setFoldActivity, setAppearance — store-backed [themePref] [showThinking] [foldActivity] [appearance]). */
  themePref: string;
  showThinking: boolean;
  foldActivity: boolean;
  appearance: Record<string, string>;
};

/**
 * (Stage 8.5a, D421) The sidebar's data: the lists, the projects, the view, the seen marks. The vanilla names in
 * brackets are app.js's store-backed globals (STORE_VARS) that read and write the field. Rows are the server's objects:
 * a few events patch them in place (lib applyActivity, applyTitle) and then call the list's touch() (rev + 1), so a
 * part that draws rows selects `rev` as well as the array.
 */
export type ListState = {
  /** GET /api/sessions' rows [sessionList]; whether it stopped short [sessionMore]; answered once [sessionsLoaded]. */
  sessions: ListRow[];
  more: boolean | undefined;
  loaded: boolean;
  /** ?archived=1's rows, loaded while shown or looked up [archivedList], [archivedMore]. */
  archived: ListRow[];
  archivedMore: boolean | undefined;
  /** GET /api/projects [projects], answered once [projectsLoaded], projects.json unreadable [projectsUnreadable]. */
  projects: ListProject[];
  projectsLoaded: boolean;
  projectsUnreadable: boolean;
  /** The Projects view's own lists per project while the active list is full [projLists]. */
  projLists: Record<string, ProjectListEntry>;
  /** The sidebar's view: "recent" | "projects" | "archived" | a feature's ("priority") [sideView]. */
  view: string;
  /** Folded project groups [closedProjects] (a Set, replaced on each change; piayn.closedProjects). */
  closed: ReadonlySet<string>;
  /** Own titles of opened sessions outside the lists [extraTitle] (replaced on each change). */
  titles: Readonly<Record<string, string>>;
  /** Seen marks {id: endedAt} [seen], since when runs count [since], marked unread by hand [marked]. */
  seen: Readonly<Record<string, number>>;
  since: number | null;
  marked: ReadonlySet<string>;
  /** One more each time rows were patched in place (touch). */
  rev: number;
  /** (Stage 8.5d) The search box's text (trimmed), as the list was last drawn with it. */
  search: string;
  /** (Stage 8.5d) The session whose row is being renamed in place (its <input>), or null. */
  renaming: string | null;
};

/** The loaded earlier history above the live window [earlier] (Stage 2.3d; replaced on each change, never changed in place). */
export type EarlierState = { sid: string | null; items: any[]; hasMore: boolean; loading: boolean; anchor: number | undefined };

/**
 * (Stage 8.5a, D421; Stage 8.6a, D424) The open session. The vanilla names in brackets are app.js's store-backed globals
 * (STORE_VARS). web/core/session.ts has the actions (open, take, gone, ...).
 */
export type SessionState = {
  /** The open session's id [current]. */
  sid: string | null;
  /** One more on each open: an answer asked for an older open is dropped (session.ts fresh). */
  gen: number;
  /** The open session's last state from its stream [lastState] (not a device copy). */
  state: any | null;
  /** The state the log shows now, and whether it is the device's copy (drawn before the stream answered). */
  drawn: any | null;
  cached: boolean;
  /** The agent works [busy], a compaction runs [compacting], queued messages (not writes) [queuedCount]. */
  busy: boolean;
  compacting: boolean;
  queuedCount: number;
  /** The working row's clock (liveClock) [liveNow], when this tab first saw the row [liveSeen], whether the log shows
   *  progress above it [liveActive], the state the clock was taken from [liveFor]. */
  liveNow: any | null;
  liveSeen: number | undefined;
  liveActive: boolean;
  liveFor: any | null;
  /** The log follows new output (off while the reader has scrolled up) [stick]. */
  stick: boolean;
  earlier: EarlierState;
};

export type Stores = { me: StoreApi<MeState>; ui: StoreApi<UiState>; list: StoreApi<ListState>; session: StoreApi<SessionState> };

export const meInitial = (): MeState => ({ me: null });
export const uiInitial = (): UiState => ({
  page: "chat", settingsTab: "providers", tabShown: 0, picker: false, ownWorktree: false, busyMode: "steer", sendInterrupt: false,
  themePref: "dark", showThinking: true, foldActivity: false, appearance: {},
});
export const listInitial = (): ListState => ({
  sessions: [], more: undefined, loaded: false, archived: [], archivedMore: undefined,
  projects: [], projectsLoaded: false, projectsUnreadable: false, projLists: {},
  view: "recent", closed: new Set(), titles: {}, seen: {}, since: null, marked: new Set(), rev: 0,
  search: "", renaming: null,
});
export const earlierInitial = (sid: string | null = null): EarlierState => ({ sid, items: [], hasMore: true, loading: false, anchor: undefined });
export const sessionInitial = (): SessionState => ({
  sid: null, gen: 0, state: null, drawn: null, cached: false, busy: false, compacting: false, queuedCount: 0,
  liveNow: null, liveSeen: undefined, liveActive: false, liveFor: null, stick: true, earlier: earlierInitial(),
});

/** A fresh set of stores (the page has one; a test makes its own). */
export function createStores(): Stores {
  return {
    me: createStore<MeState>(() => meInitial()),
    ui: createStore<UiState>(() => uiInitial()),
    list: createStore<ListState>(() => listInitial()),
    session: createStore<SessionState>(() => sessionInitial()),
  };
}

const KEY = "__piaynPageStores";
/** The page's one set: made by the first caller (lib.js on a page, before app.js), the same objects after. */
export function pageStores(): Stores {
  const g = globalThis as unknown as Record<string, Stores | undefined>;
  return (g[KEY] ??= createStores());
}
