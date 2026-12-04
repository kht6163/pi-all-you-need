// What the page lends the React parts, by name and typed (Stage 8.8q, D429; was `legacy().x`, gone in Stage 8.8r).
// The page (web/core/page/app.ts) lives in lib.js, so its modules' state is one copy: a feature never imports them, it
// calls `page.x(...)`, which reads the page's object when called (web/core/page/lent.ts, globalThis.__piaynPage.lent). A
// test sets its own with setPage (as web/core/api.ts setApi): one object holding the names it stands in for. A name
// nobody lends: a function does nothing (an async one resolves), a value is undefined.
// Usage: import { page } from "../../core/page-ref.ts"; page.notice(() => t("x.failed")); page.modelRows ?? [].
// One member per line, by name (the B commits add theirs: a rebase keeps both; a value or async name: its list too).

type Lent = Record<string, any>;

let own: Lent | null = null;

/** A test's stand-in for the page's names (null: back to the page's). */
export function setPage(o: Lent | null): void { own = o; }
/** The test's stand-in, if one is set. */
export const pageOwn = (): Lent | null => own;

const lent = (): Lent => {
  const g = globalThis as unknown as { __piaynPage?: { lent: Lent } };
  return own ?? g.__piaynPage?.lent ?? {};
};

/** The names read as values (not called). */
const VALUES = /* @__PURE__ */ new Set(/* @__PURE__ */ "backStack busyMode cxMax favoritesState lastActivity listEvents meDefault mePinned meSeq modelRows modelsLoading noticeMsg providerReady sendHold sending sessionPrepares sessionProjects sessionWorktrees sessionsLoading uploadMax wtHeard".split(" "));
/** The names whose call returns a promise (one nobody lends: a resolved one). */
const ASYNC = /* @__PURE__ */ new Set(/* @__PURE__ */ "api confirmDanger copyText ensureSession extSwitches fetchProjects loadEarlier loadModels loadProjects newSession refreshMe refreshSessions renameSession showFullOutput".split(" "));

export type PageApi = {
  /** Whether the page (or a test's stand-in) lends function `name`: a feature registers on the hub only when it is there. */
  has(name: string): boolean;
  addFiles(files: File[], pasted?: boolean): void;
  afterProviderChange(): void;
  /** The page's api (web/core/page-head.ts; a 401 shows the login). A part calls web/core/api.ts api; this is for its fallback and for a part that asks only when a page is there. */
  api(path: string, init?: RequestInit): Promise<any>;
  askedForProject(err: unknown): boolean | undefined;
  auxStream(kind: string, h: Record<string, unknown>): void;
  backStack: { open(key: string, close: () => void): void; close(key: string): Promise<void>; has(key: string): boolean; whenIdle?(f: () => void): void } | undefined;
  branchPickable(): boolean | undefined;
  branchSwitched(sid: string, res: unknown): void;
  busyMode: string | undefined;
  chipRef(): any | undefined;
  clearNotice(): void;
  closeOverlays(occasion: string): void;
  closeProjectMenu(refocus?: boolean): void;
  closeStream(): void;
  coarse(): boolean | undefined;
  command(name: string, run: (arg: any, sid: string) => unknown): void;
  confirmDanger(o: Record<string, unknown>): Promise<boolean>;
  copyText(s: string): Promise<boolean>;
  currentProjectId(): string | undefined;
  currentRow(): any | undefined;
  currentSession(): string | undefined;
  cxFailed(err: unknown): any | undefined;
  cxMax: any | undefined;
  deletingNow(): string | null | undefined;
  desktop(): boolean | undefined;
  dropWorktree(id: string): void;
  editTitle(): void;
  emit(name: string, ...a: any[]): unknown | undefined;
  enqueueUpload(sid: string, a: unknown, after: unknown): void;
  ensureSession(title?: string): Promise<string | undefined>;
  extCard(row: unknown, card: Element): void;
  extEventBody(ev: unknown): any | undefined;
  extListTaken(body: unknown): void;
  extSwitches(): Promise<any>;
  favoritesState: any | undefined;
  fetchProjects(): Promise<void>;
  first(name: string, ...a: unknown[]): unknown | undefined;
  focusBack(n: Element | null | undefined): boolean | undefined;
  focusComposer(): void;
  followOpener(btn: Element | null | undefined, place: () => void, close: () => void): void;
  forgetSession(id: string, render?: boolean): void;
  groupReveal(eid: string | number): void;
  groupUnfold(node: Element): void;
  handlers(name: string): ((...a: any[]) => unknown)[] | undefined;
  knownSessions(): any[] | undefined;
  landLog(f?: unknown): void;
  lastActivity: any | undefined;
  lastState(): any | undefined;
  leaveSettings(): void;
  listEvents: number | undefined;
  loadEarlier(): Promise<unknown>;
  loadModels(force?: boolean): Promise<void>;
  loadProjects(): Promise<void>;
  loggedOut(err: unknown): boolean | undefined;
  meDefault: any | undefined;
  mePinned: boolean | undefined;
  meSeq: number | undefined;
  modelRows: any[] | undefined;
  modelsLoading: boolean | undefined;
  modelsStale(): void;
  newBusy(pid: string): boolean | undefined;
  newSession(pid?: string): Promise<string | undefined>;
  newTarget(): string | null | undefined;
  nextAttKey(): any | undefined;
  notice(msg: string | (() => string), kind?: string, action?: unknown): void;
  noticeAction(): unknown | undefined;
  noticeMsg: any | undefined;
  /** The page hub's App.on / onSse / overlay (web/core/bridge.ts hook / sse / overlay read them when the head is not made: a test's stand-in). */
  on(hook: string, fn: (...a: any[]) => unknown, order: number): void;
  onSse(event: string, fn: (ev: { data: unknown }) => unknown, o: { stream: string; order: number }): void;
  onViewportResize(f: () => void, keyboard?: () => void): void;
  openAux(kind: string, id: string): any | undefined;
  openCtxDialog(o: Record<string, unknown>): any | undefined;
  openExtension(id: string): void;
  openInWorktree(): unknown | undefined;
  openMenu(s: unknown, btn: Element | null | undefined, at?: unknown): void;
  openPicker(mode: string, o?: unknown): void;
  openSession(id: string, title?: string): any | undefined;
  openSessionAs(id: string, title?: string): any | undefined;
  openSettings(tab: string): void;
  openToolGroup(gr: Element): void;
  overlay(name: string, o: { close: () => void; closeOn: Record<string, number> }): void;
  pickerOpen(): boolean | undefined;
  pnlNote(sid: string, k: string, v: unknown): void;
  projectById(id: string | null | undefined): any | undefined;
  projectLabel(p: unknown): string | undefined;
  projectOfSession(s: unknown): any | undefined;
  projects(): { id: string; path: string; name?: string; [k: string]: unknown }[] | undefined;
  providerReady: boolean | undefined;
  putInComposer(sid: string, o: unknown): void;
  refreshMe(): Promise<void>;
  refreshSessionModel(): void;
  refreshSessions(pre?: unknown): Promise<void>;
  reloadProjects(): void;
  renameSession(id: string, title: string): Promise<unknown>;
  renderChip(): void;
  renderConfirm(): void;
  renderCtxDialog(): void;
  renderSessions(): void;
  sendHold: any | undefined;
  sending: boolean | undefined;
  sessionBusy(): boolean | undefined;
  sessionGone(): void;
  sessionName(id: string): string | undefined;
  sessionPrepares: Set<string> | undefined;
  sessionProjects: Record<string, any> | undefined;
  sessionWorktrees: Record<string, any> | undefined;
  sessionsLoading: Promise<unknown> | null | undefined;
  setAppearance(kind: string, v: string): void;
  setBusyMode(m: string): void;
  setDeleting(id: string | null): void;
  setDrawer(open: boolean): void;
  setFoldActivity(on: boolean): void;
  setOwnTitle(id: string, raw: unknown): void;
  setShowThinking(on: boolean): void;
  setTheme(v: string): void;
  setUserFold(u: unknown, open: boolean): void;
  sheetOpener(): Element | null | undefined;
  showLogin(): void;
  showFullOutput(b: unknown): Promise<unknown>;
  showProject(pid: string): void;
  stop(): void;
  syncHash(): void;
  syncHeader(cached?: unknown): void;
  syncInert(): void;
  syncList(): void;
  syncNewTarget(): void;
  syncReady(): void;
  syncRowStates(): void;
  thinkingArgs(...a: any[]): any;
  unknownBusy(id: string): void;
  uploadMax: number | undefined;
  uuid(): string | undefined;
  wtHeard: Map<string, any> | undefined;
};

/** The page's names (see the head). */
export const page: PageApi = /* @__PURE__ */ new Proxy({} as PageApi, {
  get(_, k: string) {
    const l = lent(), v = l[k];
    if (k === "has") return (name: string) => typeof l[name] === "function";
    if (VALUES.has(k)) return v;
    return typeof v === "function" ? v.bind(l) : ASYNC.has(k) ? () => Promise.resolve() : () => {};
  },
});
