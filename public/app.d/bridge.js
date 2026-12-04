// The vanilla side of the bridge to the React parts (Stage 8.1d, D415; design 8.0 §4.3; gone in 8.8 with app.js).
// window.PiaynBridge is made here, before the module bundle (web/main.tsx, a deferred module script after app.js)
// runs: web/core/bridge.ts fills it (stores, mount, unmount, hook) and resolves `ready` once every feature has
// registered. app.js's boot waits for `ready` before it applies /api/me and shows the page. DOMContentLoaded comes
// after every deferred and module script has run, so a page without the module script, or whose bundle failed to load
// or threw, resolves then (nothing of React shows; the vanilla page still works).
// What app.js lends the React side is `legacy` (typed in web/core/globals.ts; the list shrinks wave by wave).
window.PiaynBridge = (() => {
  let resolve;
  const ready = new Promise((r) => { resolve = r; });
  document.addEventListener("DOMContentLoaded", () => resolve(), { once: true });
  // (Stage 8.2a) projects: the list as it is when called; notice: the line above the composer
  // (Stage 8.2d) the settings tabs moved to React call these: functions read when called (app.js's own bindings)
  const legacy = {
    api, backStack, on: App.on, projects: () => projects, notice, onSse: App.onSse,
    confirmDanger: (o) => confirmDanger(o), openSettings: (tab) => openSettings(tab), copyText: (s) => copyText(s),
    currentSession: () => current || "", currentProjectId: () => (current ? currentProjectId() : ""),
    afterProviderChange: () => afterProviderChange(),
    // (Stage 8.2c) Settings > MCP: its listbox closes the other overlays (its off banner's link: openExtension, 8.2e)
    closeOverlays: (occasion) => App.closeOverlays(occasion),
    // (Stage 8.2g) app.js's model list (GET /api/models) for Settings > Subagents & team: getters, read when asked
    loadModels: (force) => loadModels(force), get modelRows() { return modelRows; }, get modelsLoading() { return modelsLoading; },
    // (Stage 8.2j, D418) the sheets moved to React
    overlay: App.overlay, itemType: App.itemType,
    renderConfirm: () => bridgeCall("renderConfirm"), sheetOpener: () => sheetOpener(), focusBack: (n) => focusBack(n), syncInert: () => syncInert(), leaveSettings: () => leaveSettings(),
    forgetSession: (id, render) => forgetSession(id, render), renderSessions: () => renderSessions(),
    refreshSessions: (pre) => refreshSessions(pre), projectById: (id) => projectById(id), setDeleting: (id) => { deleting = id; }, deletingNow: () => deleting,
    // (Stage 8.2e) memory and SSH
    loadProjects: () => (projectsLoaded ? Promise.resolve() : loadProjects()),
    extEventBody: (ev) => extEventBody(ev), extSwitches: () => extSwitches(), openExtension: (id) => openExtension(id),
    // (Stage 8.2b) a feature's own setting on its switch's card (Stage 3.9v); the switches that read a GET's or save's
    // answer (spend: app.d/spend.js; push and session-tags: React) — were app.d/extensions.js's until Stage 8.7g
    extCard: (row, card) => App.emit("extCard", row, card),
    extListTaken: (body) => {
      if (typeof spendFromExtList === "function") spendFromExtList(body); // the "spend" switch (Stage 3.5n; events reach spend.js itself)
      bridgeCall("pushFromExtList", body); // the "push" switch (Stage 3.7w; React since Stage 8.3g, web/features/push)
      bridgeCall("tagsFromExtList", body); // the "session-tags" switch (Stage 3.8h; React since Stage 8.5e, web/features/session-tags)
    },
    // (Stage 8.3k) the design canvas's System view: Ask Pi to scan's request
    putInComposer: (sid, o) => putInComposer(sid, o),
    // (Stage 8.2l) background tasks
    makeFoldCard: (item) => makeFoldCard(item), fillItem: (n, item) => fillItem(n, item), makeItem: (item, key, parent) => makeItem(item, key, parent), itemTypeKnown: (type) => App.itemTypes().includes(type), projectOfSession: (s) => projectOfSession(s),
    knownSessions: () => knownSessions(), openSession: (id, title) => openSession(id, title),
    // (Stage 8.2k) scheduled messages
    command: App.command, sessionName: (id) => sessionName(id), lastState: () => lastState,
    setLastSchedules: (items) => { if (!lastState) return; const { schedules: _s, ...rest } = lastState; lastState = items.length ? { ...rest, schedules: items } : rest; },
    // (Stage 8.2f) SSH: whether the folder picker is open (web/features/picker since 8.5j) and the sidebar's projects
    pickerOpen: () => !!pk,
    // (Stage 8.5j) the folder picker's Open: a session in the new project, what was dropped meanwhile
    newSession: (pid) => newSession(pid), addFiles: (files, pasted) => ATTS.add(files, pasted),
    // (Stage 8.5k) Settings > Projects: the send gate after its list, the open session's chip after a project's model
    syncReady: () => syncReady(), refreshSessionModel: () => refreshSessionModel(), get mePinned() { return mePinned; },
    // (Stage 8.5l) a new session (web/features/new-session): the page's per-session objects (changed there in place), the
    // lists' requests on their way, the notice line, the open session, the header, the composer's send
    get sessionProjects() { return sessionProjects; }, get sessionWorktrees() { return sessionWorktrees; }, get sessionPrepares() { return sessionPrepares; }, get wtHeard() { return wtHeard; },
    get sessionsLoading() { return sessionsLoading; }, get noticeMsg() { return noticeNow().msg; }, closeProjectMenu: (refocus) => closeProjectMenu(refocus),
    openSessionAs: (id, title) => openSession(id, title), sessionGone: () => sessionGone(), syncHeader: (s) => syncHeader(s),
    get sending() { return sending; }, get sendHold() { return sendHold; },
    reloadProjects: () => { loadProjects().then(renderSessions).catch(() => {}); },
    // (Stage 8.3a, D419) the PiP panel: its aux stream, the hub's occasions and commands, the page's route, the shared
    // upload queue and chips, the context dialog, the composer's quotes, the model list and the default
    auxStream: (kind, h) => App.auxStream(kind, h), openAux: (kind, id) => App.openAux(kind, id), closeOverlays: (o) => App.closeOverlays(o),
    emit: (name, ...a) => App.emit(name, ...a), syncHash: () => syncHash(), setDrawer: (open) => setDrawer(open),
    unknownBusy: (id) => unknownBusy.add(id), get lastActivity() { return LIST.lastActivity; }, get listEvents() { return listOrder.events; },
    get busyMode() { return busyMode; }, setBusyMode: (m) => setBusyMode(m), // (Stage 8.6g: the queue bar, web/features/queue)
    // (Stage 8.6h) plan mode, goals and limits (web/features/plan, limits): the goal editor's error, the notice cleared, Stop
    cxFailed: (err) => cxFailed(err), clearNotice: () => clearNotice(), stop: () => stop(),
    get uploadMax() { return uploadMax; }, nextAttKey: () => ATTS.nextKey(), enqueueUpload: (sid, a, after) => ATTS.enqueue(sid, a, after), // (Stage 8.7b: web/core/attachments.ts)
    // (Stage 8.7c) the / popup (web/features/composer/commands.ts): "/thinking <level>"'s rows from the page's model state, a sign-out
    thinkingArgs: (partial, again) => thinkingArgs(partial, again), loggedOut: (err) => loggedOut(err),
    // (Stage 8.7c) "!cmd" (web/features/shell): the session it runs in, made first when none is open
    ensureSession: (title) => ensureSession(title), askedForProject: (err) => askedForProject(err),
    openCtxDialog: (o) => openCtxDialog(o), get cxMax() { return CX_MAX; },
    get favoritesState() { return favoritesState; }, get meDefault() { return meDefault; }, get meSeq() { return meSeq; },
    onViewportResize: (fn, keyboard) => window.PiaynLib.onViewportResize(fn, keyboard), uuid: () => uuid(),
    // (Stage 8.3f, 8.3l) the Files tile and the design canvas: a person's open and close recorded for the session's panels (app.d/panels.js)
    pnlNote: (sid, k, v) => bridgeCall("pnlNote", sid, k, v), // (web/features/panels since Stage 8.6b)
    // (Stage 8.5g) the session and project header menus (web/features/menus): app.js's menu helpers (kept: the project
    // chooser, the fork and model menus use them), the notice's action, a removed worktree's cache, the login form
    menuKeys: (e, items, close) => menuKeys(e, items, close), placeUnder: (m, r, align, w, h) => placeUnder(m, r, align, w, h),
    followOpener: (btn, place, close) => window.PiaynLib.followOpener(btn, place, close), coarse: () => coarse.matches,
    // (Stage 8.5h) the launcher's entries and its close (web/features/launcher); the open session's row from the lists
    // this tab has (a stand-in when it is in none)
    newTarget: () => newTarget(), syncNewTarget: () => syncNewTarget(), fetchProjects: () => loadProjects(), projectLabel: (p) => projectLabel(p), openPicker: (mode, o) => openPicker(mode, o), showProject: (pid) => bridgeCall("showProject", pid),
    focusComposer: () => { if (page !== "settings" && !mobile.matches) text.focus(); },
    currentRow: () => knownSessions().find((s) => s.id === current) || { id: current, title: TOPBAR.title() },
    noticeAction: () => noticeNow().action, dropWorktree: (id) => { delete sessionWorktrees[id]; }, showLogin: () => showLogin(),
    // (Stage 8.3g) PR comment: a call waiting for a decision opens its tool group (unless the reader folded it)
    openToolGroup: (g) => { if (!g.classList.contains("open") && groupChoice.get(groupChoiceKey(g)) === undefined) groupChoice.set(groupChoiceKey(g), true); },
    foldActivity: () => foldActivity,
    // (Stage 8.4a) the session preview's focus on open (its rows' Markdown: web/features/rich since Stage 8.6k)
    desktop: () => desktop(),
    // (Stage 8.4c) the subagents' cards, area and parent line: the session menu at a button (a rowless one), the open
    // session's row, a child's own title in the header, a team's Continue
    openMenu: (s, btn, at) => openMenu(s, btn, at), teamResume: (b) => bridgeCall("teamResume", b), // (web/features/teams since Stage 8.6j)
    // (Stage 8.5b, D422) web/core/menus.ts open: the project header's menu; web/core/host-slot.tsx: a hook's vanilla handlers
    openHeadMenu: (p, btn) => openHeadMenu(p, btn), handlers: (name) => App.handlers(name),
    setOwnTitle: (id, raw) => { LIST.setTitle(id, rawTitle(raw)); syncHeader(); },
    // (Stage 8.3g) the branch picker: app.d/branch.js's view of the open session and the session lists after a switch
    // (Stage 8.5d) the sidebar's list (web/features/sidebar): a feature's filter, a project's "+" and its busy mark, a
    // row's rename, the tab's marks
    first: (name, ...a) => App.first(name, ...a), newSession: (pid) => newSession(pid), newBusy: (pid) => newPending.has(pid),
    renameSession: (id, title) => renameSession(id, title), syncRowStates: () => syncRowStates(),
    // (Stage 8.5e) session tags' editor in the shared context dialog: drawn again after a Remove
    renderCtxDialog: () => renderCtxDialog(),
    // (Stage 8.6i) find in session (web/features/find): the log's folds it opens for a match (the log is app.js's until 8.6 T1)
    groupReveal: (eid) => { for (const g of $("log").querySelectorAll(".tool-group")) if (g.__item && groupHides(g.__item, groupWhole.has(groupChoiceKey(g)), eid)) showGroupWhole(g, false); },
    groupUnfold: (node) => { for (let p = node.parentElement; p && p !== $("log"); p = p.parentElement) if (p.classList.contains("tool-group") && !p.classList.contains("open")) { groupChoice.set(groupChoiceKey(p), true); showGroup(p, true); } },
    // (Stage 8.6i) the fork menu (web/features/fork): the session's model for Resend's "this model" and whether it is pinned
    chipRef: () => chipRef(),
    setUserFold: (u, open) => setUserFold(u, open), showFullOutput: (b) => showFullOutput(b), landLog: (f) => landLog(f), loadEarlier: () => loadEarlier(),
    // (Stage 8.7g, D426) the settings dialog (web/features/settings): /api/me again; the Esc-Esc hint.
    // Settings > General (web/features/general): the choices app.js applies and stores
    // (Stage 8.7h) Settings > Providers and Models (web/features/providers, models-tab): whether the next message can be
    // sent (after a first setup: "Start chatting"), the model list's cache dropped after a CLIProxyAPI save, the chip
    get providerReady() { return providerReady; }, modelsStale: () => { modelsAt = 0; }, renderChip: () => renderChip(),
    refreshMe: () => refreshMe().catch(() => {}), hideEscHint: () => hideEscHint(),
    // (Stage 8.7i) the choices themselves: web/core/prefs.ts (lib.js)
    setTheme: (v) => window.PiaynLib.setTheme(v), setAppearance: (k, v) => window.PiaynLib.setAppearance(k, v), setShowThinking: (on) => window.PiaynLib.setShowThinking(on), setFoldActivity: (on) => window.PiaynLib.setFoldActivity(on),
    // (Stage 8.7i) the frame (web/features/frame): the login form ends the session's stream, then the list's feed follows
    closeStream: () => { if (events) events.close(); }, syncList: () => hub.syncList(),
    // (Stage 8.7j) the top bar (web/features/topbar): its title button edits the title in place (#title-input stays this page's)
    editTitle: () => editHeaderTitle(),
    branchPickable: () => branchPickable(), openInWorktree: () => openInWorktree(), branchSwitched: (sid, res) => branchSwitched(sid, res), sessionBusy: () => !!busy,
  };
  return { ready, resolve: () => resolve(), legacy };
})();
/** (Stage 8.2d) Calls what a React feature provided (web/core/bridge.ts provide): a function by name; missing: undefined. */
function bridgeCall(name, ...args) {
  const f = window.PiaynBridge.provided && window.PiaynBridge.provided[name];
  return typeof f === "function" ? f(...args) : undefined;
}
// (Stage 8.7g) What app.d/extensions.js shared, now web/features/extensions/shared.ts: the names the vanilla fragments
// still call (spend.js, mcp.js) — they go with those fragments.
function extSwitches() { return bridgeCall("extSwitches") || Promise.reject(new Error("unavailable")); }
function extEventBody(ev) { return bridgeCall("extEventBody", ev) ?? null; }
function openExtension(id) { bridgeCall("openExtension", id); }
/** (Stage 8.3l) The design canvas's opening function for other parts and window.__piayn.App.design (web/features/design). */
App.design = { open: (want, sid) => bridgeCall("designOpen", want, sid) };
/** Writes to a React store once the bundle has made them (before that, and without the bundle: nothing). */
function bridgeSet(store, patch) {
  const s = window.PiaynBridge.stores;
  if (s && s[store]) s[store].setState(patch);
}
/** /api/me's answer for the React parts (applyMe). */
function bridgeMe(me) { bridgeSet("me", { me }); }
