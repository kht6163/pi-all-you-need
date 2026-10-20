// Stage 3.0i: the UI hooks. lib.js hookRegistry runs; app.js's hub functions only emit, and every handler is a one-line
// top-level App.on(...) next to its feature, whose run order (by order number) is pinned here: the order the hub
// functions called them in before the hooks. The lists are checked as ordered subsequences, so a later feature that
// registers a handler (at a free number between the ones it must follow and precede) does not touch this file: its own
// test checks its registration (hookFns from tests/helpers/source.ts).
import { describe, expect, test } from "bun:test";
import { HOOK_LINE, appSource, fnBody, hookFns, hooks, loadLib } from "./helpers/source.ts";

const { hookRegistry } = loadLib();
const app = appSource();

/** `want` is an ordered subsequence of `got`: what is not found, in order (empty when it is). */
function missingFrom(got: string[], want: string[]): string[] {
  let i = 0;
  for (const g of got) if (i < want.length && g === want[i]) i++;
  return want.slice(i);
}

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
      "syncGoal",
      "syncSchedules",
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
    expect(o.indexOf("if (opened && desktop()) text.focus();")).toBeLessThan(o.indexOf("events = new EventSource("));
    expect(missingFrom(hookFns(app, "sessionOpen"), [
      "closeMention",
      "closeCommands",
      "(id) => { for (const sid of fileLists.keys()) if (sid !== id) fileLists.delete(sid); }",
      "(id) => { if (ch && ch.sid !== id) closeChanges(); changesSeen = null; changesBusy = false; syncChangesBtn(); refreshChangeCount(id); }",
      "syncHash",
      "markOpenRow",
      "syncRowStates",
      "() => { if (events) events.close(); lastState = null; queuedCount = 0; }",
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

  test("a handler named by itself takes the hook's arguments as its own: only one whose parameters match them", () => {
    // state handlers get (state), sessionOpen ones (id), relocalize ones nothing: a named function must take that or none
    const params = (name: string) => /^\(([^)]*)\)/.exec(fnBody(app, name).replace(/^(async )?function \w+/, ""))![1];
    const ok: Record<string, string[]> = { state: ["", "state"], sessionOpen: ["", "id", "sid"], relocalize: [""] };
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
