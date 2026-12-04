// What the page lends the React parts by name (Stage 8.8m, D429; was public/app.d/bridge.js's PiaynBridge.legacy, Stage
// 8.1d, D415): web/core/globals.ts legacy() reads a test's stand-in (globalThis.PiaynBridge.legacy) first, else this
// object of the page (web/core/page/app.ts makes it: pageMade().lent). The names are the same as before, so the ~640
// callers and the tests' stand-ins live on; B1–B3 turn them into imports folder by folder. Functions and getters read the
// page when called (its store-backed names, the render binding the e2e replaces, window.copyText).
import { bridgeCall } from "./me.ts";

/** The legacy object over page object `p` (web/core/page/app.ts). */
export function pageLent(p: Record<string, any>): Record<string, unknown> {
  const App = p.App, hub = p.hub, $ = p.$;
  return {
    api: p.api, backStack: p.backStack, on: App.on, projects: () => p.projects, notice: p.notice, onSse: App.onSse,
    confirmDanger: (o: unknown) => p.confirmDanger(o), openSettings: p.openSettings, copyText: (s: string) => p.copyText(s),
    currentSession: () => p.current || "", currentProjectId: () => (p.current ? p.currentProjectId() : ""),
    afterProviderChange: p.afterProviderChange,
    // (Stage 8.2c) Settings > MCP: its listbox closes the other overlays
    closeOverlays: (occasion: string) => App.closeOverlays(occasion),
    // (Stage 8.2g) the model list (GET /api/models) for Settings > Subagents & team: getters, read when asked
    loadModels: (force?: boolean) => p.loadModels(force), get modelRows() { return p.modelRows; }, get modelsLoading() { return p.modelsLoading; },
    // (Stage 8.2j, D418) the sheets
    overlay: App.overlay,
    renderConfirm: () => bridgeCall("renderConfirm"), sheetOpener: () => p.sheetOpener(), focusBack: (n: unknown) => p.focusBack(n), syncInert: () => p.syncInert(), leaveSettings: p.leaveSettings,
    forgetSession: p.forgetSession, renderSessions: p.renderSessions,
    refreshSessions: p.refreshSessions, projectById: p.projectById, setDeleting: p.setDeleting, deletingNow: p.deletingNow,
    // (Stage 8.2e) memory and SSH
    loadProjects: () => (p.projectsLoaded ? Promise.resolve() : p.loadProjects()),
    extEventBody: (ev: unknown) => bridgeCall("extEventBody", ev) ?? null, extSwitches: () => bridgeCall("extSwitches") || Promise.reject(new Error("unavailable")), openExtension: (id: string) => bridgeCall("openExtension", id),
    // (Stage 8.2b) a feature's own setting on its switch's card; the switches that read a GET's or save's answer
    extCard: (row: unknown, card: unknown) => App.emit("extCard", row, card),
    extListTaken: (body: unknown) => {
      bridgeCall("spendFromExtList", body); // the "spend" switch (web/features/spend)
      bridgeCall("pushFromExtList", body); // the "push" switch (web/features/push)
      bridgeCall("tagsFromExtList", body); // the "session-tags" switch (web/features/session-tags)
    },
    // (Stage 8.3k) the design canvas's System view: Ask Pi to scan's request
    putInComposer: (sid: string, o: unknown) => p.putInComposer(sid, o),
    // (Stage 8.2l) background tasks
    projectOfSession: p.projectOfSession,
    knownSessions: p.knownSessions, openSession: p.openSession,
    // (Stage 8.2k) scheduled messages
    command: App.command, sessionName: p.sessionName, lastState: () => p.lastState,
    setLastSchedules: (items: unknown[]) => { const ls = p.lastState; if (!ls) return; const { schedules: _s, ...rest } = ls; p.lastState = items.length ? { ...rest, schedules: items } : rest; },
    // (Stage 8.2f) SSH: whether the folder picker is open
    pickerOpen: () => !!p.pk,
    // (Stage 8.5j) the folder picker's Open: a session in the new project, what was dropped meanwhile
    addFiles: (files: File[], pasted?: boolean) => p.ATTS.add(files, pasted),
    // (Stage 8.5k) Settings > Projects: the send gate after its list, the open session's chip after a project's model
    syncReady: p.syncReady, refreshSessionModel: p.refreshSessionModel, get mePinned() { return p.mePinned; },
    // (Stage 8.5l) a new session (web/features/new-session): the page's per-session objects (changed there in place)
    get sessionProjects() { return p.sessionProjects; }, get sessionWorktrees() { return p.sessionWorktrees; }, get sessionPrepares() { return p.sessionPrepares; }, get wtHeard() { return p.wtHeard; },
    get sessionsLoading() { return p.loadingSessions(); }, get noticeMsg() { return p.noticeNow().msg; }, closeProjectMenu: (refocus?: boolean) => p.closeProjectMenu(refocus),
    openSessionAs: p.openSession, sessionGone: p.sessionGone, syncHeader: p.syncHeader,
    get sending() { return p.sending; }, get sendHold() { return p.sendHold; },
    reloadProjects: () => { p.loadProjects().then(p.renderSessions).catch(() => {}); },
    // (Stage 8.3a, D419) the PiP panel
    auxStream: (kind: string, h: unknown) => App.auxStream(kind, h), openAux: (kind: string, id: string) => App.openAux(kind, id),
    emit: (name: string, ...a: unknown[]) => App.emit(name, ...a), syncHash: p.syncHash, setDrawer: (open: boolean) => p.setDrawer(open),
    unknownBusy: (id: string) => p.unknownBusy.add(id), get lastActivity() { return p.LIST.lastActivity; }, get listEvents() { return p.listOrder.events; },
    get busyMode() { return p.busyMode; }, setBusyMode: p.setBusyMode, // (Stage 8.6g: the queue bar)
    // (Stage 8.6h) plan mode, goals and limits
    cxFailed: (err: unknown) => p.cxFailed(err), clearNotice: p.clearNotice, stop: p.stop,
    get uploadMax() { return p.uploadMax; }, nextAttKey: () => p.ATTS.nextKey(), enqueueUpload: (sid: string, a: unknown, after: unknown) => p.ATTS.enqueue(sid, a, after),
    // (Stage 8.7c) the / popup: "/thinking <level>"'s rows, a sign-out
    thinkingArgs: p.thinkingArgs, loggedOut: (err: unknown) => p.loggedOut(err),
    // (Stage 8.7c) "!cmd" (web/features/shell): the session it runs in, made first when none is open
    ensureSession: (title?: string) => p.ensureSession(title), askedForProject: (err: unknown) => p.askedForProject(err),
    openCtxDialog: (o: unknown) => p.openCtxDialog(o), get cxMax() { const pr = (globalThis as any).PiaynBridge?.provided; return pr && pr.cxMax; },
    get favoritesState() { return p.favoritesState; }, get meDefault() { return p.meDefault; }, get meSeq() { return p.meSeq; },
    onViewportResize: (fn: () => void, keyboard?: () => void) => p.onViewportResize(fn, keyboard), uuid: () => p.uuid(),
    // (Stage 8.3f, 8.3l) a person's open and close recorded for the session's panels (web/features/panels)
    pnlNote: (sid: string, k: string, v: unknown) => bridgeCall("pnlNote", sid, k, v),
    // (Stage 8.5g) the menus: a menu next to its opener, the page's size
    followOpener: (btn: Element, place: () => void, close: () => void) => p.followOpener(btn, place, close), coarse: () => p.coarse.matches,
    // (Stage 8.5h) the launcher's entries and its close; the open session's row (a stand-in when it is in none)
    newTarget: () => p.newTarget(), syncNewTarget: () => p.syncNewTarget(), fetchProjects: () => p.loadProjects(), projectLabel: (x: unknown) => (globalThis as any).PiaynLib.projectLabel(x), openPicker: (mode: string, o: unknown) => p.openPicker(mode, o), showProject: (pid: string) => bridgeCall("showProject", pid),
    focusComposer: () => { if (p.page !== "settings" && !p.mobile.matches) $("text").focus(); },
    currentRow: () => p.knownSessions().find((s: any) => s.id === p.current) || { id: p.current, title: p.TOPBAR.title() },
    noticeAction: () => p.noticeNow().action, dropWorktree: (id: string) => { delete p.sessionWorktrees[id]; }, showLogin: () => p.showLogin(),
    // (Stage 8.3g) PR comment: a call waiting for a decision opens its tool group (unless the reader folded it)
    openToolGroup: (gr: any) => { if (!gr.classList.contains("open") && p.groupChoice.get(p.groupChoiceKey(gr)) === undefined) p.groupChoice.set(p.groupChoiceKey(gr), true); },
    foldActivity: () => p.foldActivity,
    // (Stage 8.4a) the session preview's focus on open
    desktop: () => p.desktop(),
    // (Stage 8.4c) the subagents' cards: the session menu at a button, a team's Continue
    openMenu: (s: unknown, btn: unknown, at: unknown) => p.openMenu(s, btn, at), teamResume: (b: unknown) => bridgeCall("teamResume", b),
    // (Stage 8.5b, D422) the project header's menu; web/core/host-slot.tsx: a hook's vanilla handlers
    openHeadMenu: (x: unknown, btn: unknown) => p.openHeadMenu(x, btn), handlers: (name: string) => App.handlers(name),
    setOwnTitle: (id: string, raw: unknown) => { p.LIST.setTitle(id, (globalThis as any).PiaynLib.rawTitle(raw)); p.syncHeader(); },
    // (Stage 8.5d) the sidebar's list: a feature's filter, a project's "+" and its busy mark, a row's rename, the tab's marks
    first: (name: string, ...a: unknown[]) => App.first(name, ...a), newSession: (pid: string) => p.newSession(pid), newBusy: (pid: string) => p.newPending.has(pid),
    renameSession: p.renameSession, syncRowStates: () => p.syncRowStates(),
    // (Stage 8.5e) session tags' editor in the shared context dialog: drawn again after a Remove
    renderCtxDialog: () => p.renderCtxDialog(),
    // (Stage 8.6i) find in session: the log's folds it opens for a match
    groupReveal: (eid: string) => { for (const gr of $("log").querySelectorAll(".tool-group")) if (gr.__item && (globalThis as any).PiaynLib.groupHides(gr.__item, p.groupWhole.has(p.groupChoiceKey(gr)), eid)) p.showGroupWhole(gr, false); },
    groupUnfold: (node: any) => { for (let n = node.parentElement; n && n !== $("log"); n = n.parentElement) if (n.classList.contains("tool-group") && !n.classList.contains("open")) p.groupChoice.set(p.groupChoiceKey(n), true); },
    // (Stage 8.6i) the fork menu: the session's model for Resend's "this model" and whether it is pinned
    chipRef: p.chipRef,
    setUserFold: (u: unknown, open: boolean) => p.setUserFold(u, open), showFullOutput: (b: unknown) => p.showFullOutput(b), landLog: (f: unknown) => p.landLog(f), loadEarlier: () => p.loadEarlier(),
    // (Stage 8.7g, 8.7h) the settings dialog, Settings > Providers and Models: the send gate, the model list's cache, the chip
    get providerReady() { return p.providerReady; }, modelsStale: () => { p.modelsAt = 0; }, renderChip: p.renderChip,
    refreshMe: () => p.refreshMe().catch(() => {}), hideEscHint: p.hideEscHint,
    // (Stage 8.7i) the choices themselves: web/core/prefs.ts
    setTheme: (v: string) => p.setTheme(v), setAppearance: (k: string, v: unknown) => p.setAppearance(k, v), setShowThinking: (on: boolean) => p.setShowThinking(on), setFoldActivity: (on: boolean) => p.setFoldActivity(on),
    // (Stage 8.7i) the frame: the login form ends the session's stream, then the list's feed follows
    closeStream: () => { hub.session?.close(); }, syncList: () => hub.syncList(),
    // (Stage 8.7j) the top bar: its title button edits the title in place
    editTitle: () => p.editHeaderTitle(),
    branchPickable: p.branchPickable, openInWorktree: p.openInWorktree, branchSwitched: p.branchSwitched, sessionBusy: () => !!p.busy,
  };
}
