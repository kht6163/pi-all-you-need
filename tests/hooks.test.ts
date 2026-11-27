// Stage 3.0i: the UI hooks. lib.js hookRegistry runs; app.js's hub functions only emit, and every handler is a one-line
// top-level App.on(...) next to its feature, whose run order (by order number) is pinned here: the order the hub
// functions called them in before the hooks. The lists are checked as ordered subsequences, so a later feature that
// registers a handler (at a free number between the ones it must follow and precede) does not touch this file: its own
// test checks its registration (hookFns from tests/helpers/source.ts). Stage 3.0o added the lists' hooks (launcher, the
// menus, submit), Stage 3.0p the session's end (sessionForget, sessionClose); the login form's overlaysClose (3.0p) became
// the overlay registry's "login" occasion in Stage 3.0s (tests/ui-overlays.test.ts).
import { describe, expect, test } from "bun:test";
import { HOOK_LINE, appSource, between, fnBody, hookFns, hooks, htmlSource, loadLib, menuEntries, menuEntry, missingFrom } from "./helpers/source.ts";

const { hookRegistry } = loadLib();
const app = appSource();

describe("hookRegistry", () => {
  test("runs by order, not by registration; equal orders in registration order; the default order is 50", () => {
    const h = hookRegistry(["a"]), seen: string[] = [];
    h.on("a", () => seen.push("30"), 30);
    h.on("a", () => seen.push("10"), 10);
    h.on("a", () => seen.push("50"));
    h.on("a", () => seen.push("30b"), 30);
    h.on("a", () => seen.push("5"), 5);
    h.emit("a");
    expect(seen).toEqual(["5", "10", "30", "30b", "50"]);
    expect(h.orders("a")).toEqual([5, 10, 30, 30, 50]);
  });

  test("passes the arguments; a nested emit runs; a handler added during an emit runs from the next one", () => {
    const h = hookRegistry(["a", "b"]), seen: unknown[] = [];
    h.on("b", (x: unknown) => seen.push(["b", x]), 10);
    h.on("a", (x: unknown, y: unknown) => { seen.push(["a", x, y]); h.emit("b", x); h.on("a", () => seen.push("late"), 99); }, 10);
    h.emit("a", 1, 2);
    expect(seen).toEqual([["a", 1, 2], ["b", 1]]);
    seen.length = 0;
    h.emit("b", 3);
    expect(seen).toEqual([["b", 3]]);
  });

  test("a throwing handler stops the rest (as one function body did); unknown names, non-functions and bad orders throw", () => {
    const h = hookRegistry(["a"]), seen: number[] = [];
    h.on("a", () => seen.push(1), 1);
    h.on("a", () => { throw new Error("boom"); }, 2);
    h.on("a", () => seen.push(3), 3);
    expect(() => h.emit("a")).toThrow("boom");
    expect(seen).toEqual([1]);
    expect(() => h.on("nope", () => {})).toThrow("unknown hook: nope");
    expect(() => h.emit("nope")).toThrow("unknown hook: nope");
    expect(() => h.on("a", null)).toThrow("not a function");
    expect(() => h.on("a", () => {}, NaN)).toThrow("order must be a number");
    expect(() => h.on("a", () => {}, "1" as any)).toThrow("order must be a number");
  });

  test("first (Stage 3.0o): runs in order until a handler returns something truthy, returns it (not awaited); the rest do not run", () => {
    const h = hookRegistry(["a"]), seen: string[] = [];
    expect(h.first("a", 1)).toBeUndefined(); // no handler
    h.on("a", (x: string) => { seen.push(`20:${x}`); return x === "take" && Promise.resolve("took"); }, 20);
    h.on("a", (x: string) => { seen.push(`10:${x}`); return x === "ten" ? 10 : 0; }, 10);
    h.on("a", (x: string) => { seen.push(`30:${x}`); return ""; }, 30);
    expect(h.first("a", "msg")).toBeUndefined(); // none took it: every handler ran
    expect(seen).toEqual(["10:msg", "20:msg", "30:msg"]);
    seen.length = 0;
    const p = h.first("a", "take");
    expect(p).toBeInstanceOf(Promise);
    expect(seen).toEqual(["10:take", "20:take"]); // 30 never ran
    seen.length = 0;
    expect(h.first("a", "ten")).toBe(10);
    expect(seen).toEqual(["10:ten"]);
    h.on("a", () => { throw new Error("boom"); }, 5);
    expect(() => h.first("a", "x")).toThrow("boom");
    expect(() => h.first("nope")).toThrow("unknown hook: nope");
  });
});

describe("app.js registrations", () => {
  test("every App.on( is a one-line top-level registration of a declared hook; one order per handler", () => {
    const names = /hookRegistry\((\[[^\]]*\])\)/.exec(app)!;
    const declared: string[] = JSON.parse(names[1]);
    const all = app.split("\n").filter((l) => l.includes("App.on(") && !/^\s*(\/\/|\/\*|\*)/.test(l)); // (comments left out)
    const parsed = [...app.matchAll(HOOK_LINE)];
    expect(parsed.length).toBe(all.length); // none the parser would miss (indented, split over lines, ...)
    for (const m of parsed) expect(declared).toContain(m[1]);
    for (const name of declared) {
      const orders = hooks(app, name).map((h) => h.order);
      expect(new Set(orders).size).toBe(orders.length); // the order never depends on where a registration sits
    }
  });

  test("relocalize: only emits; the handlers run in the old body's order", () => {
    expect(fnBody(app, "relocalize")).toBe('function relocalize() {\n  App.emit("relocalize");');
    expect(app).toContain("I18N.onChange(relocalize);");
    expect(missingFrom(hookFns(app, "relocalize"), [
      "syncLangPickers",
      "syncSideView",
      "() => closeProjectMenu(false)",
      "() => setStatus(statusKey, busy)",
      "hideEscHint",
      "() => { if (lastMe) applyMe(lastMe); }",
      "renderSessions",
      '() => { if (!current) $("title").textContent = t("session.new"); }',
      "() => { for (const list of drafts.values()) for (const a of list) a.li = null; renderAttachments(); }",
      "() => { if (current && lastState) render(lastState); }",
      "syncComposer",
      '() => { if (!provider) return; const shown = pvErrorMsg; pvSig = ""; renderProvider(); if (!pvBusy) showPvError(shown); }',
      "relocalizeProviders",
      "() => { if (pk) { renderPlaces(); renderPicker(); } }",
      '() => { if (page === "settings" && settingsTab === "projects") renderSettingsProjects(); }',
      "() => { if (spMsg) setSpMsg(spMsg.fn, spMsg.kind); }",
      "() => { if (restartMsg) setRestartMsg(restartMsg.fn, restartMsg.kind); }",
      "renderAbout",
      "renderConfirm",
      "renderCtxDialog",
      "() => { syncLaunchBtn(); relocalizeLauncher(); }",
      "renderFileViewer",
      "() => { renderChanges(); syncChangesBtn(); }",
      "() => { if (mention) renderMention(fileLists.get(mention.sid)); }",
      "() => { if (cmdPop) renderCommands(); }",
      "() => { if (loginErrorKey) setLoginError(loginErrorKey); }",
      "() => { if (noticeMsg) notice(noticeMsg, noticeKind, noticeAction); }",
    ])).toEqual([]);
  });

  test("state: render reconciles the log, then emits; the handlers run in the old body's order", () => {
    const r = fnBody(app, "render");
    expect(r).toContain("reconcile($(\"col\"), shown.keys");
    expect(r.trimEnd().endsWith('App.emit("state", state);')).toBe(true);
    expect(r.indexOf("reconcile(")).toBeLessThan(r.indexOf('App.emit("state"'));
    expect(missingFrom(hookFns(app, "state"), [
      "syncEarlier",
      "syncForked",
      "syncDayTimer",
      "syncHeader",
      "(state) => setView(!state.items.length && !working(state))", // (was setView(items.length === 0): no item, no working row)
      "syncLiveTimer",
      '() => { if (stick) $("log").scrollTop = $("log").scrollHeight; }',
      "syncJump",
      "syncOwnRow",
      "syncChangesAfter",
      "syncBusy",
      "(state) => renderMeter(state.usage)",
      '(state) => { $("instr-chip").hidden = !state.instructions; }',
      "syncSchedules", // (Stage 5.6i: syncGoal went, the work chip is app.d/progress.js progState)
      "watchCompaction",
      "syncTitleTip",
      "syncComposer",
    ])).toEqual([]);
    // busy is set before what reads it (the Esc hint, the status word, the composer's Stop) and after what ran before
    expect(fnBody(app, "syncBusy")).toContain("busy = !!state.busy;\n  // (compacting is set in render)");
  });

  test("sessionOpen: openSession parks the composer text, emits, then opens the stream; the handlers run in the old order", () => {
    const o = fnBody(app, "openSession");
    expect(o.indexOf("shownFor = id;\n")).toBeLessThan(o.indexOf('App.emit("sessionOpen", id);'));
    expect(o.indexOf('App.emit("sessionOpen", id);')).toBeLessThan(o.indexOf("if (opened && desktop()) text.focus();"));
    expect(o.indexOf("if (opened && desktop()) text.focus();")).toBeLessThan(o.indexOf("openStream(id);")); // (Stage 5.7r)
    expect(fnBody(app, "openStream")).toContain("events = new EventSource(");
    expect(missingFrom(hookFns(app, "sessionOpen"), [
      "closeMention",
      "closeCommands",
      "(id) => { for (const sid of fileLists.keys()) if (sid !== id) fileLists.delete(sid); }",
      "(id) => { if (ch && ch.sid !== id) closeChanges(); changesSeen = null; changesBusy = false; syncChangesBtn(); refreshChangeCount(id); }",
      "syncHash",
      "markOpenRow",
      "syncRowStates",
      "() => { if (events) events.close(); lastState = null; queuedCount = 0; setInterrupt(false); }", // (3.8b: an unused Interrupt goes)
      "hideEscHint",
      "renderAttachments",
      '() => $("col").replaceChildren()',
      "resetEarlier",
      "() => syncForked()",
      "() => { liveSeen = undefined; syncLiveTimer(); }",
      "() => { stick = true; setView(true); }",
      '() => { $("meter").hidden = true; }',
      '() => { $("instr-chip").hidden = true; }',
      '() => { $("goal-chip").hidden = true; }',
      '() => { $("sched-chip").hidden = true; }',
      "refreshSessionModel",
    ])).toEqual([]);
  });

  test("launcher (Stage 3.0o): launcherItems only emits; the entries run in the old list's order", () => {
    expect(fnBody(app, "launcherItems")).toContain('App.emit("launcher", { add: (item) => items.push(item), act: (label, icon, run, more = {}) => items.push({ kind: "action", label, icon, run, ...more }) });');
    // (each as a piece of its handler; the open session's ones only with a session open)
    const fns = hookFns(app, "launcher");
    const want = ["launcherSessions", 't("session.new")', 'if (current) L.act(t("find.open")', 'if (current) L.act(t("changes.open")', 'if (current) L.act(t("menu.export")',
      'if (current) L.act(t("menu.instructions")', 't("project.newSession"', 't("project.add")', 't("settings.appearance")', "for (const tab of SETTINGS_TABS)", 't("keys.title")', 'kind: "project"'];
    expect(missingFrom(fns, want, (f, w) => f.includes(w))).toEqual([]);
  });

  test("sessionMenu / headMenu (Stage 3.0o): the menus are built when they open (fillMenu); the entries in index.html's old order", () => {
    expect(fnBody(app, "openMenu")).toContain('fillMenu(m, "sessionMenu", s);');
    expect(fnBody(app, "openHeadMenu")).toContain('fillMenu(m, "headMenu", p);');
    const html = htmlSource();
    expect(html).toContain('<div id="session-menu" class="menu" role="menu" data-i18n-aria-label="menu.label" hidden></div>');
    expect(html).toContain('<div id="project-head-menu" class="menu" role="menu" data-i18n-aria-label="project.menuLabel" hidden></div>');
    const acts = menuEntries(app, "sessionMenu").map((e) => e.act);
    expect(missingFrom(acts, ["rename", "archive", "find", "export", "changes", "worktree", "-", "instructions", "plan", "goal", "schedules", "compact", "reset", "-", "delete"])).toEqual([]);
    const items = acts.filter((a) => a !== "-");
    expect([items.at(-1), new Set(items).size]).toEqual(["delete", items.length]); // delete stays last; no act twice
    const head = menuEntries(app, "headMenu").map((e) => e.act);
    expect(missingFrom(head, ["model", "settings", "delete"])).toEqual([]);
    expect(head.at(-1)).toBe("delete");
    // the click runs the opened entry's run after the menu closed; rename keeps the focus it places (refocus: false)
    // (Stage 3.3e: a menu opened from a card's ⋯ has no row, `rowless`: the header's title, or the sidebar row, else hidden)
    const rename = menuEntry(app, "sessionMenu", "rename");
    expect(rename).toStartWith('(menu, s) => menu.item({ act: "rename", icon: "pencil", label: "menu.rename", ');
    expect(rename).toContain("run: (x, row) => row ? renameInRow(x, row) : ");
    expect(rename).toEndWith(", refocus: false })");
    const click = between(app, '$("session-menu").addEventListener("click"', "\n});\n");
    expect(click).toContain("closeMenu(!r || r.refocus);");
    expect(click.indexOf("closeMenu(")).toBeLessThan(click.indexOf("r.run(s, row)"));
    const hclick = between(app, '$("project-head-menu").addEventListener("click"', "\n});\n");
    expect(hclick.indexOf("closeHeadMenu(true);")).toBeLessThan(hclick.indexOf("r.run(p)"));
    expect(fnBody(app, "fillMenu")).toContain('if (runs.has(act)) throw new Error(`${hook}: ${act} twice`);');
  });

  test("submit (Stage 3.0o): the composer asks the handlers first; slash commands are one; none took it: the message", () => {
    const sub = between(app, '$("form").onsubmit = async (e) => {', "\n};\n");
    expect(sub).toContain('const took = App.first("submit", { value: text.value, full: expandPastes(text.value, pastesOf(current)) });\n  if (took) { await took; return; }');
    expect(sub.indexOf("App.first(")).toBeLessThan(sub.indexOf("if (sending) { notice(stillSendingText, \"info\"); return; }")); // (/stop while a message is on its way)
    expect(hookFns(app, "submit")).toContain("submitCommand");
    expect(fnBody(app, "submitCommand")).toContain("return command ? runCommand(command, value) : false;");
  });

  test("sessionForget / sessionClose (Stage 3.0p): forgetSession only emits; the handlers run in the old body's order", () => {
    // the session's data goes for any session; the rest only when it was the open one (render false: the caller renders)
    expect(fnBody(app, "forgetSession").split("\n").slice(1).join("\n")).toBe('  App.emit("sessionForget", id);\n  if (current !== id) { if (render) renderSessions(); return; }\n  App.emit("sessionClose", id);');
    expect(missingFrom(hookFns(app, "sessionForget"), [
      "(id) => { sessionList = sessionList.filter((x) => x.id !== id); archivedList = archivedList.filter((x) => x.id !== id); patchProjLists(id); delete extraTitle[id]; }",
      "(id) => { for (const a of drafts.get(id) || []) { a.removed = true; if (a.xhr) a.xhr.abort(); } drafts.delete(id); }",
      '(id) => { texts.delete(id); if (draftFor === id) { clearTimeout(draftTimer); draftFor = undefined; } writeDraft(store(), id, ""); }',
      "(id) => { if (current === id) setPastes(null, pastesOf(id)); setPastes(id, {}); }",
    ])).toEqual([]);
    expect(missingFrom(hookFns(app, "sessionClose"), [
      "() => { if (events) events.close(); events = null; current = null; lastState = null; shownFor = null; }",
      "syncHash",
      "() => { busy = false; compacting = false; queuedCount = 0; }",
      "hideEscHint",
      '() => setStatus("status.idle", false)',
      "renderAttachments",
      '() => { $("title").textContent = t("session.new"); }',
      '() => $("col").replaceChildren()',
      "() => resetEarlier(null)",
      "() => syncForked()",
      "() => { liveSeen = undefined; syncLiveTimer(); }",
      '() => { $("meter").hidden = true; }',
      '() => { $("instr-chip").hidden = true; }',
      '() => { $("goal-chip").hidden = true; }',
      '() => { $("sched-chip").hidden = true; }',
      "(id) => { changeCounts.delete(id); if (ch && ch.sid === id) closeChanges(); syncChangesBtn(); }",
      "() => setView(true)",
      "renderSessions",
      "syncListFeed",
    ])).toEqual([]);
    // current is cleared first (syncHash, renderSessions and syncListFeed read it); the list's feed opens last
    expect(hooks(app, "sessionClose")[0]!.fn).toContain("current = null;");
    expect(hookFns(app, "sessionClose").at(-1)).toBe("syncListFeed");
  });

  test("a handler named by itself takes the hook's arguments as its own: only one whose parameters match them", () => {
    // state handlers get (state), sessionOpen ones (id), relocalize ones nothing, launcher ones (L), the menus' (menu, s)
    // / (menu, p), submit ones ({ value, full }), sessionForget / sessionClose ones (id), settingsTab ones (tab),
    // sessionRow ones (s, line, row), deleteConfirm ones (s, add) (Stage 3.4b): a
    // named function must take that (or a prefix of it) or none. Every
    // declared hook is listed, so a new one gets its parameters here too.
    const params = (name: string) => /^\(([^)]*)\)/.exec(fnBody(app, name).replace(/^(async )?function \w+/, ""))![1];
    const ok: Record<string, string[]> = {
      state: ["", "state"], sessionOpen: ["", "id", "sid"], relocalize: [""], launcher: ["", "L"],
      sessionMenu: ["", "menu", "menu, s"], headMenu: ["", "menu", "menu, p"], submit: ["", "{ value }", "{ value, full }"],
      sessionForget: ["", "id", "sid"], sessionClose: ["", "id", "sid"],
      toolCard: ["", "n", "n, item", "n, item, body"], // (Stage 3.2f)
      userCard: ["", "n", "n, item"], // (Stage 3.3i)
      settingsTab: ["", "tab"], // (Stage 3.4b)
      sessionRow: ["", "s", "s, line", "s, line, row"], // (Stage 3.4b)
      sessionTree: ["", "list", "list, ctx"], // (Stage 3.6a)
      deleteConfirm: ["", "s", "s, add"], // (Stage 3.4b)
      modelChip: ["", "c", "c, m"], // (Stage 3.6i)
      sessionFilter: [""], sessionCreated: ["", "id", "sid"], // (Stage 3.8h)
      pickerPlaces: ["", "add"], // (Stage 3.9f)
      mentionItems: ["", "{ sid, m }"], // (Stage 3.9l)
      extCard: ["", "row", "row, card"], // (Stage 3.9v)
      fileViewer: ["", "v", "v, head"], // (Stage 4.0b)
      composeText: ["", "x"], // (Stage 4.1h)
      sessionView: ["", "view", "view, ctx"], // (Stage 4.1e)
      sessionStream: ["", "id", "sid"], // (Stage 4.5c)
      projectRow: ["", "p", "p, txt", "p, txt, acts"], // (Stage 4.7c)
      projectChip: ["", "p", "p, chip"], pickerFoot: ["", "tg", "tg, pk", "tg, pk, why"], // (Stage 4.7g)
      notAPage: ["", "id", "id, state"], // (Stage 4.7z)
      quoteOffer: ["", "row", "row, passage"], // (Stage 5.0u)
      quoteStrips: ["", "row", "row, sid", "row, sid, count"], // (Stage 5.6n)
      streamOpen: ["", "source", "source, stream"], // (Stage 6.0f)
    };
    const declared = JSON.parse(/const App = window\.PiaynLib\.hookRegistry\((\[[^\]]*\])\);/.exec(app)![1]!);
    expect(Object.keys(ok).sort()).toEqual([...declared].sort());
    for (const hook of Object.keys(ok)) {
      for (const fn of hookFns(app, hook).filter((f) => /^\w+$/.test(f))) expect([hook, fn, ok[hook]!.includes(params(fn))]).toEqual([hook, fn, true]);
    }
  });

  test("App is made before any top-level code that registers (the hooks' list is declared once)", () => {
    const made = app.indexOf("const App = window.PiaynLib.hookRegistry(");
    expect(made).toBeGreaterThan(0);
    expect(app.search(HOOK_LINE)).toBeGreaterThan(made);
    expect(app.split("hookRegistry(").length).toBe(2);
  });
});
