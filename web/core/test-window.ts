// (Stage 8.1j, D416; TypeScript since Stage 8.8m, D429, was public/app.d/x-piayn-window.js) The browser e2e steps' one
// window into the app: window.__piayn. A step (tests/e2e.d/*.ts) runs JS in the page; here are exactly the names the
// steps use (tests/lint-e2e-internals.test.ts reads this file: each key used, each a name of the page object or what a
// feature provides), each read when asked (a getter: the page object's store-backed names and its render binding are
// read at that moment, never copied) and, for the few a step assigns (a stub list, a test double of render), a setter
// that assigns the page's own binding. Always in the bundle, production too (wave 8.8 decision 5, D416): nothing secret,
// only what the page already holds. P(): the page (web/core/page/app.ts, made by web/core/page-start.ts); pv(): what the React features
// expose (expose below, window.PiaynBridge.provided — read here only, wave 8.8 decision 6).
// (Stage 8.8o, D433) window.PiaynLib, which lib.js made before, so the steps' E2E_LIB names stay where they read them
// (tests/web-page-app.test.ts checks each is there). (Stage 8.8v) Only those names, imported from their modules: the
// page no longer loads web/lib/index.ts (the object of every helper).
import { COMMANDS } from "../lib/core-composer.ts";
import { requestErrorText } from "../lib/core-errors.ts";
import { filterSessions, newSessionTarget, sessionWords } from "../lib/core-sessions.ts";
import { rankLauncher } from "../lib/core-ui.ts";
import { ENDPOINT_LEVELS, endpointStatus } from "../lib/endpoints-first.ts";
import { panelsGet } from "../lib/panels.ts";
import { runningZoneName } from "../lib/running-first.ts";
import { SEND_IDS_KEY } from "../lib/send-id.ts";
import { subagentGroupCounts, subagentGroupText } from "../lib/subagents.ts";

/** The web/lib names the e2e steps read from window.PiaynLib (tests/e2e.test.ts, tests/e2e.d/*.ts). */
export const E2E_LIB = ["COMMANDS", "ENDPOINT_LEVELS", "SEND_IDS_KEY", "endpointStatus", "filterSessions", "newSessionTarget", "panelsGet", "rankLauncher", "requestErrorText", "runningZoneName", "sessionWords", "subagentGroupCounts", "subagentGroupText"] as const;
const PiaynLib: Record<(typeof E2E_LIB)[number], unknown> = { COMMANDS, ENDPOINT_LEVELS, SEND_IDS_KEY, endpointStatus, filterSessions, newSessionTarget, panelsGet, rankLauncher, requestErrorText, runningZoneName, sessionWords, subagentGroupCounts, subagentGroupText };

const g = () => globalThis as unknown as Record<string, any>;
const P = (): any => g().__piaynPage;

// (Stage 8.9e, D438) What the features expose to the e2e (window.PiaynBridge.provided keeps its name and shape:
// tests/e2e.test.ts, tests/e2e.d/ext-switches.ts read it); since Stage 8.9i window.PiaynBridge is only { provided }.
const reg: Record<string, unknown> = {};
/** A feature's value under `name` for window.__piayn and the e2e (a name once: a second throws). */
export function expose(name: string, value: unknown): void {
  if (name in reg) throw new Error(`${name} provided twice`);
  reg[name] = value;
}
/** The registry itself (window.PiaynBridge.provided). */
export const exposed = (): Record<string, unknown> => reg;
/** Test only: forget every exposed name. */
export function resetExposed(): void { for (const k of Object.keys(reg)) delete reg[k]; }

const pv = (): any => reg;

/** Puts window.__piayn on the page (web/core/boot.ts, once the features are in). */
export function installTestWindow(): void {
  if (g().__piayn) return;
  g().PiaynBridge = Object.freeze({ provided: reg }); // (Stage 8.9i, D438: the e2e's window into the exposed names, nothing else)
  g().PiaynLib ??= PiaynLib; // (a test's own stays)
  g().__piayn = Object.freeze(testWindow);
}

const testWindow = {
  // the page (web/core/page/app.ts)
  get App() { return P().App; },
  get busy() { return P().busy; },
  get closeModelMenu() { return P().closeModelMenu; },
  get closeSettings() { return P().closeSettings; },
  get current() { return P().current; },
  get currentProjectId() { return P().currentProjectId; },
  get earlier() { return P().earlier; },
  get events() { return P().hub.session; }, // (Stage 8.5c: the SSE hub's streams)
  get find() { return pv().find.state; }, // (web/features/find since Stage 8.6i: the one object, changed in place)
  get knownSessions() { return P().knownSessions; },
  get lastMe() { return P().lastMe; }, set lastMe(v) { P().lastMe = v; },
  get lastState() { return P().lastState; },
  get listEvents() { return P().hub.list; },
  get listOrder() { return P().listOrder; },
  get loadProjects() { return P().loadProjects; },
  // (Stage 8.6d) when a person last touched the log: web/features/transcript/scroll.ts
  get logTouchedAt() { return pv().logTouched.get(); }, set logTouchedAt(v) { pv().logTouched.set(v); },
  // (Stage 8.5a, D421) the seen marks are in the list store: lib's signature kept for the steps, the store's copy changed
  get markSeen() { return (_storage: unknown, _seen: unknown, id: string, at?: number) => P().LIST.markSeen(id, at); },
  get markUnread() { return (_storage: unknown, _marked: unknown, id: string, on: boolean) => P().LIST.markUnread(id, on); },
  get marked() { return P().marked; },
  get meDefault() { return P().meDefault; },
  get modelRows() { return P().modelRows; }, set modelRows(v) { P().modelRows = v; },
  get modelsAt() { return P().modelsAt; }, set modelsAt(v) { P().modelsAt = v; },
  get modelsLoading() { return P().modelsLoading; },
  get newSession() { return P().newSession; },
  get openSession() { return P().openSession; },
  get openSettings() { return P().openSettings; },
  get ownWorktree() { return P().ownWorktree; }, set ownWorktree(v) { P().ownWorktree = v; },
  get projectById() { return P().projectById; },
  get projectLabel() { return P().projectLabel; },
  get projectOfSession() { return P().projectOfSession; },
  get projects() { return P().projects; },
  get refreshMe() { return P().refreshMe; },
  get refreshSessionModel() { return P().refreshSessionModel; },
  get refreshSessions() { return P().refreshSessions; },
  get render() { return P().render; }, set render(v) { P().render = v; },
  get renderChip() { return P().renderChip; },
  get renderSessions() { return P().renderSessions; },
  get resetEarlier() { return P().resetEarlier; },
  get seen() { return P().seen; },
  get sending() { return P().sending; },
  get sessionInfo() { return P().sessionInfo; }, set sessionInfo(v) { P().sessionInfo = v; },
  get sessionList() { return P().sessionList; },
  get sessionProjects() { return P().sessionProjects; },
  get setBusyMode() { return P().setBusyMode; }, // (Stage 9.9c: the queue bar's mode buttons went; e2e queue-modes)
  get setDrawer() { return P().setDrawer; },
  get showApp() { return P().showApp; },
  get showLogin() { return P().showLogin; },
  get stick() { return P().stick; },
  get store() { return P().store; },
  get syncHash() { return P().syncHash; },
  get syncHeader() { return P().syncHeader; },
  get syncRowStates() { return P().syncRowStates; },
  // web/features/agent-defs (React since Stage 8.2i): PiaynBridge.provided
  get agScope() { const p = pv().agentDefs; return p && p.agScope; }, // (React since Stage 8.2i)
  // web/core/attachments.ts (Stage 8.7b; addFiles, putInComposer: app.js's adapters)
  get addFiles() { return P().addFiles; },
  get putInComposer() { return P().putInComposer; },
  // web/features/background
  get openBg() { return pv().openBg; }, // (React since Stage 8.2l)
  // web/features/changes (React since Stage 8.3e: what it provides)
  get changeLooks() { return pv().changeLooks; },
  get refreshChangeCount() { return pv().refreshChangeCount; },
  // web/features/composer/commands.ts (Stage 8.7c: app.js's adapters; the registry's names: web/core/commands.ts)
  get closeCommands() { return P().closeCommands; },
  get updateCommands() { return P().updateCommands; },
  get commandNames() { return pv().commandNames; },
  // app.js (the dialogs' session name; was app.d/ctx-dialog.js's)
  get sessionName() { return P().sessionName; },
  // web/features/design (React since Stage 8.3l: what it provides)
  get dsn() { const p = pv().design; return p ? p.dsn : null; },
  get dsnClose() { const p = pv().design; return p && p.dsnClose; },
  get dsnLoad() { const p = pv().design; return p && p.dsnLoad; },
  get dsnOn() { const p = pv().design; return p ? p.dsnOn : null; },
  set dsnOn(v) { const p = pv().design; if (p) p.dsnOn = v; },
  get openDesign() { return pv().openDesign; },
  // the device cache (web/core/device-cache.ts since Stage 8.6b, D425: the page's one, DC in app.js; the same names)
  get dcBooted() { return P().DC.booted; }, set dcBooted(v) { P().DC.booted = v; },
  get dcClear() { return P().DC.clear; },
  get dcCtx() { return P().DC.ctx; },
  get dcDiagram() { return P().DC.diagram; },
  get dcFlushAll() { return P().DC.flushAll; },
  get dcGrown() { return P().DC.grown; },
  get dcIndexRead() { return P().DC.indexRead; },
  get dcMem() { return P().DC.mem; },
  get dcNoHave() { return P().DC.noHave; },
  get dcOpen() { return P().DC.open; },
  get dcOpening() { return P().DC.opening; },
  get dcPushed() { return P().DC.pushed; },
  get dcRead() { return P().DC.read; },
  get dcResumed() { return P().DC.resumed; },
  get dcSaw() { return P().DC.saw; },
  get dcSignedOut() { return P().DC.signedOut; },
  get dcTimers() { return P().DC.timers; },
  // app.d/extensions.js
  get extSwitchesLoad() { const f = pv().extSwitchesLoad; return f ? f() : null; }, // (web/features/extensions/shared.ts since Stage 8.7g)
  get openExtension() { return pv().openExtension; }, // (web/features/extensions/shared.ts)
  // the Files tile (React since Stage 8.3f, web/features/files: what it provides)
  get closeFiles() { return pv().filesClose; },
  get openFiles() { return pv().filesOpen; },
  // web/features/find (React since Stage 8.6i): PiaynBridge.provided.find
  get closeFind() { return pv().find.close; },
  get findGo() { return pv().find.go; },
  get findNode() { return pv().find.node; },
  get openFind() { return pv().find.open; },
  // web/features/launcher (React since Stage 8.5h): PiaynBridge.provided.launcher
  get closeLauncher() { return pv().launcher.close; },
  get launcherItems() { return pv().launcher.items; },
  get ln() { return pv().launcher.ln; },
  get openLauncher() { return pv().launcher.open; },
  // web/features/menus (React since Stage 8.5g): the open session or project header menu { kind, arg, button, at } or null
  get menu() { const f = pv().menuState; return f ? f() : null; },
  // web/features/peek (React since Stage 8.4a): PiaynBridge.provided.peek
  get peekOpen() { const p = pv().peek; return p && p.open; },
  // web/features/pip (React since Stage 8.3a, D419): PiaynBridge.provided.pip (its store and the actions a step calls)
  get openPip() { const p = pv().pip; return p && p.openPip; },
  get pipModelFill() { const p = pv().pip; return p && p.modelFill; },
  get pipModelLoad() { const p = pv().pip; return p && p.modelLoad; },
  get pipNow() { const p = pv().pip; return p && p.store.getState().now; },
  get pipSending() { const p = pv().pip; return p && p.store.getState().sending; },
  get pipSetErr() { const p = pv().pip; return p && p.setErr; },
  get pipShown() { const p = pv().pip; return p && p.store.getState().shown; },
  // web/features/pr-comment (Stage 9.3m): the proposal whose decision is under way (0: none; no card takes a click then)
  get prcBusy() { return pv().prComment.busy; },
  // web/features/push (React since Stage 8.3g): the switch as last seen
  get pushOn() { return pv().push.on; }, set pushOn(v) { pv().push.on = v; },
  // web/features/rich (React since Stage 8.6k, was app.d/render.js): what it provides
  get renderTheme() { return pv().renderTheme; },
  // web/features/schedules
  get openSchedules() { return pv().openSchedules; }, // (React since Stage 8.2k)
  // web/features/session-tags (React since Stage 8.5e): PiaynBridge.provided.sessionTags (the switch in its store)
  get tagRowOf() { return pv().sessionTags.tagRowOf; },
  get tagsOn() { return pv().sessionTags.store.getState().on; }, set tagsOn(v) { pv().sessionTags.store.setState({ on: v }); },
  // app.d/settings-projects.js
  get deleteProject() { return pv().deleteProject; }, // (web/features/projects since Stage 8.5k)
  // web/features/spend (React since Stage 8.7f, was app.d/spend.js): the Usage dialog and the switch as last seen
  get spDlg() { return pv().spend.store.getState().dlg; },
  get spendOn() { return pv().spend.store.getState().on; }, set spendOn(v) { pv().spend.store.setState({ on: v }); },
  // web/features/ssh-warm (React side since Stage 8.5i): PiaynBridge.provided.sshWarm
  get sshWarmSession() { return pv().sshWarm.session; },
  get sshWarmedAt() { return pv().sshWarm.warmedAt; },
  // the SSE hub's rest of the session's stream (Stage 5.7f2; app.d/stream-park.js until 8.5c)
  get streamPark() { return P().hub.park; },
  get streamParked() { return P().hub.parked; },
  // web/features/subagent-models (React since Stage 8.2g): its store (PiaynBridge.provided); render: a no-op, React draws on a change
  get smlRender() { const p = pv().subagentModels; return p && p.render; },
  get smlState() { const p = pv().subagentModels; return p && p.store.getState().state; }, set smlState(v) { pv().subagentModels.store.setState({ state: v }); },
  // web/features/running (React since Stage 8.4b): PiaynBridge.provided
  get openBoard() { return pv().openBoard; },
  // web/features/subagents (React since Stage 8.4c): PiaynBridge.provided.subagents
  get lpRoomy() { return pv().subagents.lpRoomy; },
  get openSubagents() { return pv().subagents.openSubagents; },
  get saChildren() { return pv().subagents.children; }, set saChildren(v) { pv().subagents.children = v; },
  get saFolded() { return pv().subagents.saFolded; },
  get saGroupCards() { return pv().subagents.saGroupCards; },
  get saSyncCards() { return pv().subagents.saSyncCards; },
  get saSyncParent() { return pv().subagents.saSyncParent; },
  get saUnfolded() { return pv().subagents.saUnfolded; },
  // the thinking menu (web/features/model-chip since Stage 8.7d)
  // web/features/viewer (React since Stage 8.3d): what it provides
  get openFileViewer() { return pv().viewerOpen; },
  // web/features/memory (React since Stage 8.2e: what it provides)
  get memCalls() { const m = pv().memory; return m && m.memCalls; },
  get memCallsLoad() { const m = pv().memory; return m && m.memCallsLoad; },
  get memCallsRender() { const m = pv().memory; return m && m.memCallsRender; },
  // web/features/webhooks (React since Stage 8.2d: what it provides)
  get loadWebhooks() { const w = pv().webhooks; return w && w.load; },
  get renderWebhooks() { const w = pv().webhooks; return w && w.render; },
  get whDraft() { const w = pv().webhooks; return w && w.draft; },
};
