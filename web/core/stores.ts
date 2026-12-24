// The page's stores without React (Stage 8.5a, D421; design 8.5 §2.2–§2.3): the state types, a fresh set, and the
// page's one set, kept on one globalThis key (read there by the page modules that take no stores argument). It was
// loaded twice on a page (lib.js's IIFE and the module bundle) until Stage 8.8o (D433): now once, in the module bundle,
// so the page's store-backed names (web/core/page/app.ts storeAccessors) and the React parts read and write one source.
// zustand's vanilla createStore: setState is synchronous (a write is read back at once), a listener runs on each write.
import { createStore, type StoreApi } from "zustand/vanilla";
import type { MeInfo } from "../../src/shared/me.ts";
import type { UpdateBadge } from "../../src/shared/update.ts";
import type { ListProject, ListRow, ProjectListEntry } from "../../src/shared/list.ts";

export type ModelRef = { provider: string; modelId: string };
/** What the next message uses (web/core/models.ts chipRef): its model, level, whether the session chose it (own), --model, a project's default. */
export type ChipRef = { ref: ModelRef | null; level: string; own: boolean; pinned: boolean; project: boolean };

export type MeState = {
  /** /api/me's last answer (null before the first). */
  me: MeInfo | null;
  /** (Stage 8.7d, D428) GET /api/models' rows (null: not loaded) [modelRows], when [modelsAt], the request on its way
   *  [modelsLoading], the starred models' keys [favoritesState] (web/core/models.ts). */
  models: any[] | null;
  modelsAt: number;
  modelsLoading: Promise<any[]> | null;
  favorites: string[];
  /** The open session's next model, GET / POST /api/sessions/:id/model's answer with its sid [sessionInfo]; one more per
   *  request (a stale answer is dropped) [sessionGen]. */
  sessionModel: any | null;
  sessionModelGen: number;
  /** What the chip and the menu show, as app.js last knew it (models.ts sync, was renderChip): the ref, the send gate's
   *  warning, /api/me's default, the default "Follow" names; rev: one more per sync. */
  chip: { c: ChipRef; warn: boolean; def: (ModelRef & { thinkingLevel?: string }) | null; follow: ModelRef | null; rev: number };
  /** The model menu's message line. */
  modelMsg: { fn: () => string; kind: string } | null;
  /** (Stage 10.9o, D548) The last SSE `update` event (none before one): Settings > General > About's block fetches again. */
  update?: UpdateBadge;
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
  /** (Stage 10.3d, D484) The home's environment chip: this tab's next session in project `pid` starts there (null: each
   *  project's own, its worktree settings' env; web/features/new-session envFor). Was the browser-wide ownWorktree. */
  homeEnv: { pid: string; env: "here" | "worktree"; opts?: import("../features/worktree-setup/store.ts").WtOpts } | null; // (opts: Stage 10.3e, the sheet's Apply)
  /** (Stage 8.7g) Settings > General's choices, this browser's (app.js sets them: setTheme, setShowThinking,
   *  setFoldActivity, setAppearance — store-backed [themePref] [showThinking] [foldActivity] [appearance]). */
  themePref: string;
  showThinking: boolean;
  foldActivity: boolean;
  appearance: Record<string, string>;
  /** (Stage 8.7i) A phone's sidebar drawer is open (web/features/frame/drawer.ts setDrawer). */
  drawer: boolean;
  /** (Stage 8.7j) The last overlay occasion (App.closeOverlays: "login", "hashchange", "open:<what>", ...) and its count:
   *  a React layer closes on one it names (web/core/layers.ts useOccasion). */
  occasion: { name: string; n: number };
};

/**
 * (Stage 8.7j) The top bar (web/core/topbar.ts has the actions; web/features/topbar draws it): the status word, the
 * open session's title and its tooltip, the project chip, the archived and branch pills.
 */
export type TopbarState = {
  /** The status word's dictionary key and whether its dot pulses (working, compacting). */
  status: { key: string; working: boolean };
  /** The open session's title (null: none open, "New session"). */
  title: string | null;
  tip: string;
  /** A session is open (the title button renames it). */
  canRename: boolean;
  /** Its title is being edited (app.js's #title-input shows; the title button hides). */
  editing: boolean;
  archived: boolean;
  /** The branch pill (null: hidden). */
  pill: { text: string; title: string; detached: boolean; preparing: boolean; step?: string; gone?: true } | null; // (step: Stage 10.3e, /state worktreeStep; gone: Stage 11.9w, its folder deleted outside piayn)
  /** The project chip (null: hidden). */
  chip: { pid: string; name: string; color: string; label: string; title: string; warn: boolean } | null;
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
export type EarlierState = { sid: string | null; items: any[]; hasMore: boolean; loading: boolean; anchor: number | undefined; /** (Stage 13.2h) A gap's fill failed, `fails` times in a row: not asked again before retryAt (ms). */ retryAt?: number; fails?: number };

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

/**
 * (Stage 8.7a, D427) The composer (web/core/composer.ts has the actions; web/features/composer draws it). The vanilla
 * names in brackets are app.js's store-backed globals (STORE_VARS). The box's own words are the textarea's (uncontrolled):
 * `value` is what it held at the last input or put, never written back into it.
 */
export type ComposerState = {
  /** A message (or a command, a !cmd) is on its way [sending]. */
  sending: boolean;
  /** (Stage 4.6b) That message: its session and the keys of its files; that session's box holds still [sendHold]. */
  hold: { sid: string | null; going: ReadonlySet<number> } | null;
  /** Whose text the box holds: a session id, null (none open) or undefined (none yet since the load) [shownFor]. */
  shownFor: string | null | undefined;
  /** ↑/↓ in progress: { index, draft, list } (the list as it was at the first ↑) [browsing]. */
  browsing: { index: number; draft: string; list: string[] } | null;
  /** (Stage 3.8b, D145; ui's until 8.7a) What a message sent while the agent works does, remembered [busyMode], and
   *  Interrupt chosen for the next one [sendInterrupt] (the queue bar's buttons, web/features/queue). */
  busyMode: "steer" | "followUp";
  sendInterrupt: boolean;
  /** The box's words at the last input / put, and whether they hold a long paste's token (the hint under the box). */
  value: string;
  pasteHint: boolean;
  /** The send's other conditions (app.js: the provider; the attachments until 8.7b). */
  gate: { ready: boolean; blocked: string; pending: boolean; failed: boolean; done: boolean };
  /** The notice line: its text (a function: drawn again in another language), kind ("info": neutral), a link button. */
  notice: { msg: string | (() => string); kind?: string; action: { label: () => string; run: () => void } | null };
  /** Esc twice's hint while the first Esc waits ("": hidden). */
  escHint: string;
  /** (Stage 8.7b) The open session's attachment chips: copies of web/core/attachments.ts's entries, made at each change. */
  atts: AttView[];
  /** (Stage 8.7b) The @ popup while it shows (web/features/composer/mentions.ts). */
  mention: MentionPop | null;
  /** (Stage 8.7c) The / popup while it shows (web/features/composer/commands.ts). */
  cmd: CmdPop | null;
};

/** (Stage 8.7c) The / popup: the commands matching "/name" (q), or "/thinking <level>"'s rows (arg: its head and note). */
export type CmdPop = {
  q: string | null; items: any[]; pick: number; key?: string;
  arg?: { head: string; note: { text: string; sub?: string; group?: string } | null };
  /** /help with no session open: every command, those needing a session marked off. */
  all: boolean; sid: string | null;
  /** (Stage 12.7b, D659) a "/name" typed elsewhere in the text: its offsets (the rows are skills; a pick replaces it). */
  span?: { from: number; to: number };
};

/** (Stage 8.7b) An attachment of a session's draft as its chip shows it. */
export type AttView = {
  key: number; sid: string; display: string; size: number; status: "reading" | "uploading" | "done" | "error";
  progress: number; name?: string; image?: boolean; code?: string; detail?: string; retry: boolean;
  /** (Stage 12.4p, D639) Its token in the draft's text ("[Image#1]"). */
  token?: string;
};
/** (Stage 8.7b) An @ popup row: a file (lib suggestFiles) or a feature's item (an agent definition, Stage 3.9l). */
export type MentionItem = {
  key?: string; name?: string; parent?: string; dir?: boolean; nameHits?: number[]; parentHits?: number[]; path?: string;
  /** A feature's item: its group's head, the words it puts in place of the @, what it shows. */
  label?: string; written?: string; agent?: { name: string; hits: number[]; description: string; scope: string };
};
export type MentionPop = {
  sid: string; m: { start: number; end: number; query: string }; items: MentionItem[]; files: MentionItem[]; extra: MentionItem[]; pick: number;
  /** The file list's state: loading (none yet), failed, truncated. */
  list: { loading: boolean; failed: boolean; truncated: boolean; has: boolean };
};

export type Stores = { me: StoreApi<MeState>; ui: StoreApi<UiState>; list: StoreApi<ListState>; session: StoreApi<SessionState>; composer: StoreApi<ComposerState>; topbar: StoreApi<TopbarState> };

export const meInitial = (): MeState => ({
  me: null, models: null, modelsAt: 0, modelsLoading: null, favorites: [], sessionModel: null, sessionModelGen: 0,
  chip: { c: { ref: null, level: "", own: false, pinned: false, project: false }, warn: false, def: null, follow: null, rev: 0 }, modelMsg: null,
});
export const uiInitial = (): UiState => ({
  page: "chat", settingsTab: "providers", tabShown: 0, picker: false, homeEnv: null,
  themePref: "dark", showThinking: true, foldActivity: false, appearance: {}, drawer: false, occasion: { name: "", n: 0 },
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

export const composerInitial = (): ComposerState => ({
  sending: false, hold: null, shownFor: undefined, browsing: null, busyMode: "steer", sendInterrupt: false,
  value: "", pasteHint: false, gate: { ready: true, blocked: "", pending: false, failed: false, done: false },
  notice: { msg: "", action: null }, escHint: "", atts: [], mention: null, cmd: null,
});

export const topbarInitial = (): TopbarState => ({
  status: { key: "status.idle", working: false }, title: null, tip: "", canRename: false, editing: false, archived: false, pill: null, chip: null,
});

/** A fresh set of stores (the page has one; a test makes its own). */
export function createStores(): Stores {
  return {
    me: createStore<MeState>(() => meInitial()),
    ui: createStore<UiState>(() => uiInitial()),
    list: createStore<ListState>(() => listInitial()),
    session: createStore<SessionState>(() => sessionInitial()),
    composer: createStore<ComposerState>(() => composerInitial()),
    topbar: createStore<TopbarState>(() => topbarInitial()),
  };
}

const KEY = "__piaynPageStores";
/** The page's one set: made by the first caller (the page, web/core/page-start.ts), the same objects after. */
export function pageStores(): Stores {
  const g = globalThis as unknown as Record<string, Stores | undefined>;
  return (g[KEY] ??= createStores());
}
