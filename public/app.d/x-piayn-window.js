// (Stage 8.1j, D416) The browser e2e steps' one window into the app: window.__piayn. A step (tests/e2e.d/*.ts) runs JS in
// the page and used to read app.js's top-level names directly (`current`, `lastState`, `refreshSessions()`), which only
// a classic script that shares its scope with the page allows; once the frontend is a bundle (wave 8.x, React) they are
// gone. Here are exactly the names the steps use (tests/lint-e2e-internals.test.ts fails on one used bare), each read
// when asked (a getter: a `let` is read at that moment, never copied) and, for the few a step assigns (a stub list, a
// test double of render), a setter that assigns the app's own binding. When an area moves to React only its getters
// change (to read the store); the steps stay. Nothing secret: only what the page already holds. Grouped by the file
// that declares the name, then by name. Named to come after the app's fragments ("x-"): it names theirs, and a
// fragment's own tests check that nothing of it comes before it (ui-subagent-models); "zz-" stays for test stand-ins.
window.__piayn = Object.freeze({
  // app.js
  get App() { return App; },
  get busy() { return busy; },
  get closeModelMenu() { return closeModelMenu; },
  get closeSettings() { return closeSettings; },
  get current() { return current; },
  get currentProjectId() { return currentProjectId; },
  get earlier() { return earlier; },
  get events() { return hub.session; }, // (Stage 8.5c: the SSE hub's streams)
  get find() { return window.PiaynBridge.provided.find.state; }, // (web/features/find since Stage 8.6i: the one object, changed in place)
  get knownSessions() { return knownSessions; },
  get lastMe() { return lastMe; }, set lastMe(v) { lastMe = v; },
  get lastState() { return lastState; },
  get listEvents() { return hub.list; },
  get listOrder() { return listOrder; },
  get loadProjects() { return loadProjects; },
  // (Stage 8.6d) when a person last touched the log: web/features/transcript/scroll.ts
  get logTouchedAt() { return window.PiaynBridge.provided.logTouched.get(); }, set logTouchedAt(v) { window.PiaynBridge.provided.logTouched.set(v); },
  // (Stage 8.5a, D421) the seen marks are in the list store: lib's signature kept for the steps, the store's copy changed
  get markSeen() { return (_storage, _seen, id, at) => LIST.markSeen(id, at); },
  get markUnread() { return (_storage, _marked, id, on) => LIST.markUnread(id, on); },
  get marked() { return marked; },
  get meDefault() { return meDefault; },
  get modelRows() { return modelRows; }, set modelRows(v) { modelRows = v; },
  get modelsAt() { return modelsAt; }, set modelsAt(v) { modelsAt = v; },
  get modelsLoading() { return modelsLoading; },
  get newSession() { return newSession; },
  get openSession() { return openSession; },
  get openSettings() { return openSettings; },
  get ownWorktree() { return ownWorktree; }, set ownWorktree(v) { ownWorktree = v; },
  get projectById() { return projectById; },
  get projectLabel() { return projectLabel; },
  get projectOfSession() { return projectOfSession; },
  get projects() { return projects; },
  get refreshMe() { return refreshMe; },
  get refreshSessionModel() { return refreshSessionModel; },
  get refreshSessions() { return refreshSessions; },
  get render() { return render; }, set render(v) { render = v; },
  get renderChip() { return renderChip; },
  get renderSessions() { return renderSessions; },
  get resetEarlier() { return resetEarlier; },
  get seen() { return seen; },
  get sending() { return sending; },
  get sessionInfo() { return sessionInfo; }, set sessionInfo(v) { sessionInfo = v; },
  get sessionList() { return sessionList; },
  get sessionProjects() { return sessionProjects; },
  get setDrawer() { return setDrawer; },
  get showApp() { return showApp; },
  get showLogin() { return showLogin; },
  get stick() { return stick; },
  get store() { return store; },
  get syncHash() { return syncHash; },
  get syncHeader() { return syncHeader; },
  get syncRowStates() { return syncRowStates; },
  // web/features/agent-defs (React since Stage 8.2i): PiaynBridge.provided
  get agScope() { const p = window.PiaynBridge.provided && window.PiaynBridge.provided.agentDefs; return p && p.agScope; }, // (React since Stage 8.2i)
  // web/core/attachments.ts (Stage 8.7b; addFiles, putInComposer: app.js's adapters)
  get addFiles() { return addFiles; },
  get putInComposer() { return putInComposer; },
  // web/features/background
  get openBg() { return window.PiaynBridge.provided.openBg; }, // (React since Stage 8.2l)
  // web/features/changes (React since Stage 8.3e: what it provides)
  get changeLooks() { return window.PiaynBridge.provided && window.PiaynBridge.provided.changeLooks; },
  get refreshChangeCount() { return window.PiaynBridge.provided && window.PiaynBridge.provided.refreshChangeCount; },
  // web/features/composer/commands.ts (Stage 8.7c: app.js's adapters; the registry's names: web/core/commands.ts)
  get closeCommands() { return closeCommands; },
  get updateCommands() { return updateCommands; },
  get commandNames() { return window.PiaynBridge.provided && window.PiaynBridge.provided.commandNames; },
  // app.js (the dialogs' session name; was app.d/ctx-dialog.js's)
  get sessionName() { return sessionName; },
  // web/features/design (React since Stage 8.3l: what it provides)
  get dsn() { const p = window.PiaynBridge.provided && window.PiaynBridge.provided.design; return p ? p.dsn : null; },
  get dsnClose() { const p = window.PiaynBridge.provided && window.PiaynBridge.provided.design; return p && p.dsnClose; },
  get dsnLoad() { const p = window.PiaynBridge.provided && window.PiaynBridge.provided.design; return p && p.dsnLoad; },
  get dsnOn() { const p = window.PiaynBridge.provided && window.PiaynBridge.provided.design; return p ? p.dsnOn : null; },
  set dsnOn(v) { const p = window.PiaynBridge.provided && window.PiaynBridge.provided.design; if (p) p.dsnOn = v; },
  get openDesign() { return window.PiaynBridge.provided && window.PiaynBridge.provided.openDesign; },
  // the device cache (web/core/device-cache.ts since Stage 8.6b, D425: the page's one, DC in app.js; the same names)
  get dcBooted() { return DC.booted; }, set dcBooted(v) { DC.booted = v; },
  get dcClear() { return DC.clear; },
  get dcCtx() { return DC.ctx; },
  get dcDiagram() { return DC.diagram; },
  get dcFlushAll() { return DC.flushAll; },
  get dcGrown() { return DC.grown; },
  get dcIndexRead() { return DC.indexRead; },
  get dcMem() { return DC.mem; },
  get dcNoHave() { return DC.noHave; },
  get dcOpen() { return DC.open; },
  get dcOpening() { return DC.opening; },
  get dcPushed() { return DC.pushed; },
  get dcRead() { return DC.read; },
  get dcResumed() { return DC.resumed; },
  get dcSaw() { return DC.saw; },
  get dcSignedOut() { return DC.signedOut; },
  get dcTimers() { return DC.timers; },
  // app.d/extensions.js
  get extSwitchesLoad() { const f = window.PiaynBridge.provided && window.PiaynBridge.provided.extSwitchesLoad; return f ? f() : null; }, // (web/features/extensions/shared.ts since Stage 8.7g)
  get openExtension() { return window.PiaynBridge.provided.openExtension; }, // (web/features/extensions/shared.ts)
  // the Files tile (React since Stage 8.3f, web/features/files: what it provides)
  get closeFiles() { return window.PiaynBridge.provided.filesClose; },
  get openFiles() { return window.PiaynBridge.provided.filesOpen; },
  // web/features/find (React since Stage 8.6i): PiaynBridge.provided.find
  get closeFind() { return window.PiaynBridge.provided.find.close; },
  get findGo() { return window.PiaynBridge.provided.find.go; },
  get findNode() { return window.PiaynBridge.provided.find.node; },
  get openFind() { return window.PiaynBridge.provided.find.open; },
  // web/features/launcher (React since Stage 8.5h): PiaynBridge.provided.launcher
  get closeLauncher() { return window.PiaynBridge.provided.launcher.close; },
  get launcherItems() { return window.PiaynBridge.provided.launcher.items; },
  get ln() { return window.PiaynBridge.provided.launcher.ln; },
  get openLauncher() { return window.PiaynBridge.provided.launcher.open; },
  // web/features/menus (React since Stage 8.5g): the open session or project header menu { kind, arg, button, at } or null
  get menu() { const f = window.PiaynBridge.provided && window.PiaynBridge.provided.menuState; return f ? f() : null; },
  // web/features/peek (React since Stage 8.4a): PiaynBridge.provided.peek
  get peekOpen() { const p = window.PiaynBridge.provided && window.PiaynBridge.provided.peek; return p && p.open; },
  // web/features/pip (React since Stage 8.3a, D419): PiaynBridge.provided.pip (its store and the actions a step calls)
  get openPip() { const p = window.PiaynBridge.provided && window.PiaynBridge.provided.pip; return p && p.openPip; },
  get pipModelFill() { const p = window.PiaynBridge.provided && window.PiaynBridge.provided.pip; return p && p.modelFill; },
  get pipModelLoad() { const p = window.PiaynBridge.provided && window.PiaynBridge.provided.pip; return p && p.modelLoad; },
  get pipNow() { const p = window.PiaynBridge.provided && window.PiaynBridge.provided.pip; return p && p.store.getState().now; },
  get pipSending() { const p = window.PiaynBridge.provided && window.PiaynBridge.provided.pip; return p && p.store.getState().sending; },
  get pipSetErr() { const p = window.PiaynBridge.provided && window.PiaynBridge.provided.pip; return p && p.setErr; },
  get pipShown() { const p = window.PiaynBridge.provided && window.PiaynBridge.provided.pip; return p && p.store.getState().shown; },
  // web/features/push (React since Stage 8.3g): the switch as last seen
  get pushOn() { return window.PiaynBridge.provided.push.on; }, set pushOn(v) { window.PiaynBridge.provided.push.on = v; },
  // web/features/rich (React since Stage 8.6k, was app.d/render.js): what it provides
  get renderTheme() { return window.PiaynBridge.provided.renderTheme; },
  // web/features/schedules
  get openSchedules() { return window.PiaynBridge.provided.openSchedules; }, // (React since Stage 8.2k)
  // web/features/session-tags (React since Stage 8.5e): PiaynBridge.provided.sessionTags (the switch in its store)
  get tagRowOf() { return window.PiaynBridge.provided.sessionTags.tagRowOf; },
  get tagsOn() { return window.PiaynBridge.provided.sessionTags.store.getState().on; }, set tagsOn(v) { window.PiaynBridge.provided.sessionTags.store.setState({ on: v }); },
  // app.d/settings-projects.js
  get deleteProject() { return window.PiaynBridge.provided.deleteProject; }, // (web/features/projects since Stage 8.5k)
  // web/features/spend (React since Stage 8.7f, was app.d/spend.js): the Usage dialog and the switch as last seen
  get spDlg() { return window.PiaynBridge.provided.spend.store.getState().dlg; },
  get spendOn() { return window.PiaynBridge.provided.spend.store.getState().on; }, set spendOn(v) { window.PiaynBridge.provided.spend.store.setState({ on: v }); },
  // web/features/ssh-warm (React side since Stage 8.5i): PiaynBridge.provided.sshWarm
  get sshWarmSession() { return window.PiaynBridge.provided.sshWarm.session; },
  get sshWarmedAt() { return window.PiaynBridge.provided.sshWarm.warmedAt; },
  // the SSE hub's rest of the session's stream (Stage 5.7f2; app.d/stream-park.js until 8.5c)
  get streamPark() { return hub.park; },
  get streamParked() { return hub.parked; },
  // web/features/subagent-models (React since Stage 8.2g): its store (PiaynBridge.provided); render: a no-op, React draws on a change
  get smlRender() { const p = window.PiaynBridge.provided && window.PiaynBridge.provided.subagentModels; return p && p.render; },
  get smlState() { const p = window.PiaynBridge.provided && window.PiaynBridge.provided.subagentModels; return p && p.store.getState().state; }, set smlState(v) { window.PiaynBridge.provided.subagentModels.store.setState({ state: v }); },
  // web/features/running (React since Stage 8.4b): PiaynBridge.provided
  get openBoard() { return window.PiaynBridge.provided && window.PiaynBridge.provided.openBoard; },
  // web/features/subagents (React since Stage 8.4c): PiaynBridge.provided.subagents
  get lpRoomy() { return window.PiaynBridge.provided.subagents.lpRoomy; },
  get openSubagents() { return window.PiaynBridge.provided.subagents.openSubagents; },
  get saChildren() { return window.PiaynBridge.provided.subagents.children; }, set saChildren(v) { window.PiaynBridge.provided.subagents.children = v; },
  get saFolded() { return window.PiaynBridge.provided.subagents.saFolded; },
  get saGroupCards() { return window.PiaynBridge.provided.subagents.saGroupCards; },
  get saSyncCards() { return window.PiaynBridge.provided.subagents.saSyncCards; },
  get saSyncParent() { return window.PiaynBridge.provided.subagents.saSyncParent; },
  get saUnfolded() { return window.PiaynBridge.provided.subagents.saUnfolded; },
  // the thinking menu (web/features/model-chip since Stage 8.7d)
  get tcClose() { return window.PiaynBridge.provided.thinkMenuClose; },
  // web/features/viewer (React since Stage 8.3d): what it provides
  get openFileViewer() { return window.PiaynBridge.provided.viewerOpen; },
  // web/features/memory (React since Stage 8.2e: what it provides)
  get memCalls() { const m = window.PiaynBridge.provided && window.PiaynBridge.provided.memory; return m && m.memCalls; },
  get memCallsLoad() { const m = window.PiaynBridge.provided && window.PiaynBridge.provided.memory; return m && m.memCallsLoad; },
  get memCallsRender() { const m = window.PiaynBridge.provided && window.PiaynBridge.provided.memory; return m && m.memCallsRender; },
  // web/features/webhooks (React since Stage 8.2d: what it provides)
  get loadWebhooks() { const w = window.PiaynBridge.provided && window.PiaynBridge.provided.webhooks; return w && w.load; },
  get renderWebhooks() { const w = window.PiaynBridge.provided && window.PiaynBridge.provided.webhooks; return w && w.render; },
  get whDraft() { const w = window.PiaynBridge.provided && window.PiaynBridge.provided.webhooks; return w && w.draft; },
});
