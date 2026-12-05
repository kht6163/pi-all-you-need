// The page's calls into the React features (Stage 8.9e, D438; design 8.9 S1 §2.6): the mirror of web/core/page-ref.ts
// (what the page lends the features). A feature fills its ports next to its own code (fill({ showSettings, ... })),
// once per name (a second fill of a name throws); the page (web/core/page/*, web/core/prefs.ts) calls
// callPort(name, ...) — a name no feature filled: nothing happens (undefined). Only web/core reads ports (a feature
// imports another feature; tests/lint-web-roots.test.ts). (Stage 8.9i) No fallback: what a feature exposes to the e2e
// (web/core/test-window.ts expose) is not a port.

/** Every port, one line each, by name: what the features fill (a fill of a name not here does not type-check). */
export type Ports = {
  askForProject(opts?: unknown): void;
  branchState(state: any, busy: boolean): void;
  catchUp(): void;
  changes: unknown;
  changesOpen(sid?: string): void;
  closeConfirm(answer: boolean): void;
  closeCtxDialog(): void;
  closePicker(): Promise<void>;
  closeProjectMenu(refocus?: boolean): void;
  closeSettings(): void;
  commandClearText(id: string | null, typed: string): void;
  commandKey(e: KeyboardEvent): boolean;
  commandsClose(): void;
  commandsUpdate(): boolean;
  compactDialog(id: string): void;
  confirmDanger(o: unknown): Promise<boolean>;
  cxFailed(err: unknown): () => string;
  designOpen(want: unknown, sid?: unknown): Promise<void>;
  drawList(): void;
  editGoal(id: string): Promise<void>;
  editInstructions(id: string): Promise<void>;
  editResend(sid: string | null, entryId: unknown, text: string): void;
  exportSession(s: unknown): void;
  extEventBody(ev: unknown): any;
  extSwitches(): Promise<unknown>;
  findClose(refocus?: boolean): void;
  flowActive(): boolean;
  foldsChanged(): void;
  forkClose(refocus?: boolean): void;
  forkOpen(btn: HTMLElement, entryId: unknown): void;
  groupChoiceGet(k: string): boolean | undefined;
  groupChoiceSet(k: string, open: boolean): void;
  groupShowWhole(key: string, focus: boolean): void;
  groupWholeHas(k: string): boolean;
  hideSettings(): void;
  landLog(scroll: unknown): void;
  leaveSettings(): void;
  loadEarlier(): Promise<void>;
  loadProviders(): void;
  mentionClose(): void;
  mentionKey(e: KeyboardEvent): boolean;
  mentionUpdate(): void;
  menuCloseRow(): string;
  menuKeepRow(id: string): void;
  menuOpen(kind: "session" | "head", arg: unknown, button?: unknown, at?: unknown): void;
  modelMenuClose(refocus?: boolean): void;
  modelMenuOpen(): void;
  modelMenuPicked(): void;
  modelMenuQuery(q: string): void;
  modelsTaken(r: { codeMode?: unknown; codeModePinned?: unknown; autoTitles?: unknown; } | null): void;
  newBusy(pid: string): boolean;
  newOnce(pid: string, make: () => Promise<string | undefined>): Promise<any>;
  newSession(projectId?: string): Promise<string | undefined>;
  newTarget(): string | null;
  noteServerClock(at: unknown): void;
  openCtxDialog(o: unknown): void;
  openCtxPanel(sid: string | null | undefined): void;
  openExtension(id: string): void;
  openPicker(mode: string, opts?: unknown): void;
  openSettings(tab: string): void;
  openSidebar(): void;
  pickerOpen(): boolean;
  planOn(sid: string): boolean;
  pnlNote(sid: string, k: string, v: unknown): void;
  postGoal(sid: string, body: { command?: string | undefined; clear?: boolean; }): Promise<any>;
  postSession(pid: string): Promise<any>;
  pushFromExtList(body: unknown): void;
  renameRow(id: string): void;
  renderConfirm(): void;
  renderCtxDialog(): void;
  resendOpen(btn: unknown, entryId: unknown, retry?: boolean): void;
  resetDialog(id: string): void;
  runCompact(id: string, text: string): Promise<(() => string) | undefined>;
  runReset(id: string, text: string): Promise<(() => string) | undefined>;
  seeOpen(): boolean;
  selectTab(tab: string, focus: boolean): void;
  setDrawer(open: boolean): void;
  setPlan(sid: string, on: boolean): Promise<void>;
  showApp(pre?: unknown): Promise<void>;
  showLogin(): void;
  showProject(pid: string): void;
  showSettings(tab: string): void;
  spendFromExtList(body: unknown): void;
  stopCompaction(id: string): boolean;
  syncHash(): void;
  syncInert(): void;
  syncJump(): void;
  syncNewTarget(): void;
  syncRowStates(): void;
  syncTab(): void;
  tagsFromExtList(body: unknown): void;
  targetReady(): Promise<unknown> | null;
  teamResume(b?: unknown): Promise<void>;
  tookSession(r: unknown, pid: string): boolean;
  transcriptDraw(take: () => unknown): boolean;
  userFold(key: string, text: string | null): void;
};

const filled: Partial<Ports> = {};

/** A feature's ports (each name once). */
export function fill(p: Partial<Ports>): void {
  for (const [k, v] of Object.entries(p)) {
    if (k in filled) throw new Error(`port ${k} filled twice`);
    (filled as Record<string, unknown>)[k] = v;
  }
}

/** The value under port `name` (none filled: undefined). */
export function port<K extends keyof Ports>(name: K): Ports[K] | undefined {
  return filled[name];
}

type Fn = (...a: any[]) => any;
type Args<K extends keyof Ports> = Ports[K] extends Fn ? Parameters<Ports[K]> : never;
type Ret<K extends keyof Ports> = Ports[K] extends Fn ? ReturnType<Ports[K]> : never;
/** Calls port `name` with `args` (not a function, or none: undefined). */
export function callPort<K extends keyof Ports>(name: K, ...args: Args<K>): Ret<K> | undefined {
  const f = filled[name];
  return typeof f === "function" ? (f as Fn)(...args) : undefined;
}

/** The names every feature filled (tests: each Ports member is filled once the features are in). */
export const portsFilled = (): string[] => Object.keys(filled).sort();

/** Test only: forget every port. */
export function resetPorts(): void { for (const k of Object.keys(filled)) delete (filled as Record<string, unknown>)[k]; }
