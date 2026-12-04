// A session's "Incoming automation" sheet (Stage 5.6l, D295; review R7 G7): lib.d/incoming.js incomingView (the
// session's schedules, PR watches and webhooks from its state, GET /api/webhooks and GET /api/extensions), app.d/
// incoming.js (the session ⋯ menu's entry, the launcher's, its hooks and overlay; its groups drawn on a fake DOM, each
// button going where the thing is changed), the texts, and what it never does (a timer, innerHTML). The PR watch dialog's
// session menu entry is the sheet's button now (tests/ui-pr-watch.test.ts). tests/e2e.d/incoming.ts opens it in Chrome.
import { describe, expect, test } from "bun:test";
import { FakeEl, fakeDoc } from "./helpers/fakedom.ts";
import { appSource, cssSource, fnBody, hooks, loadLib, menuEntries, menuEntry, missingKeys, overlayRegs, publicSource, withLocale } from "./helpers/source.ts";
import { I18N_LOCALES } from "../src/static.ts";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const I18N = (globalThis as any).PiaynI18n;
const UI = loadLib();
const app = appSource();

const NEXT = Date.UTC(2026, 10, 27, 9, 30);
const sched = (id: number, extra: object = {}) => ({ id, text: `message ${id}\n second line`, next: NEXT + id * 60_000, zone: "UTC", createdAt: 1, runs: 0, ...extra });
const hook = (id: string, session: string, extra: object = {}) => ({ id, name: `hook ${id}`, kind: "generic", session, sessionTitle: "", instructions: "", events: [], createdAt: 1, count: 0, lastAt: 0, ...extra });
const watch = (id: number, extra: object = {}) => ({ id, number: 6 + id, repo: "o/n", url: `https://github.com/o/n/pull/${6 + id}`, status: "watching", checks: "passed", sent: 0, max: 10, createdAt: id, ...extra });
const on = (ids: Record<string, boolean>) => ({ extensions: Object.entries(ids).map(([id, v]) => ({ id, on: v, default: false })) });

describe("lib.d/incoming.js incomingView", () => {
  test("schedules: five in the state's order, the rest counted; the time and repeat worded; one line of text; paused", () => withLocale("en", () => {
    const v = UI.incomingView({ state: { schedules: [sched(1, { paused: true }), sched(2, { every: { minutes: 120 } }), sched(3), sched(4), sched(5), sched(6)] }, hooks: undefined, switches: null, sid: "12", lang: "en" });
    expect(v.schedules.items.map((s: any) => s.id)).toEqual(["1", "2", "3", "4", "5"]);
    expect(v.schedules.more).toBe(1);
    expect(v.schedules.items[0]).toMatchObject({ text: "message 1 second line", paused: true, skipped: false });
    expect(v.schedules.items[0].when).toBe(I18N.t("sched.whenOnce", { next: UI.scheduleWhen(sched(1), "en").next }));
    expect(v.schedules.items[1].when).toContain(I18N.t("sched.everyHours", { count: 2 }));
    expect(UI.incomingView({ state: { schedules: [sched(1, { every: { minutes: 60 }, skipped: 2 })] }, sid: "1", lang: "en" }).schedules.items[0].skipped).toBe(true);
    // a long message is cut to a glance (the schedules sheet shows the whole)
    expect(UI.incomingView({ state: { schedules: [sched(1, { text: "x".repeat(400) })] }, sid: "1", lang: "en" }).schedules.items[0].text.length).toBe(160);
    // no state (not known yet): nothing listed; malformed rows left out
    expect(UI.incomingView({ state: null, sid: "1", lang: "en" }).schedules).toEqual({ items: [], more: 0 });
    expect(UI.incomingView({ state: { schedules: [null, { id: 1 }, "x", sched(2)] }, sid: "1", lang: "en" }).schedules.items.map((s: any) => s.id)).toEqual(["2"]);
  }));

  test("PR watch: the watches (prWatchViews); off by its switch; a subagent's parent watches; none", () => {
    const st = { prWatches: [watch(1), watch(2, { status: "merged" })] };
    expect(UI.incomingView({ state: st, switches: on({ "pr-watch": true }), sid: "1" }).prw.mode).toBe("list");
    expect(UI.incomingView({ state: st, switches: on({ "pr-watch": true }), sid: "1" }).prw.items.map((w: any) => [w.number, w.status])).toEqual([[7, "watching"], [8, "merged"]]);
    // the switch off: the watches wait (still listed); its GET failed (null) or no such row: not "off"
    expect([UI.incomingView({ state: st, switches: on({ "pr-watch": false }), sid: "1" }).prw.mode, UI.incomingView({ state: st, switches: null, sid: "1" }).prw.mode, UI.incomingView({ state: st, switches: on({}), sid: "1" }).prw.mode]).toEqual(["off", "list", "list"]);
    // (Stage 5.9g, D325) not answered yet (undefined): neither on nor off - the watches listed, the place held (before,
    // "list" / "none": drawn as on, then "off" a moment later when the switch is off)
    expect([UI.incomingView({ state: st, switches: undefined, sid: "1" }).prw, UI.incomingView({ state: {}, sid: "1" }).prw]).toEqual([{ mode: "wait", items: UI.prWatchViews(st) }, { mode: "wait", items: [] }]);
    expect(UI.incomingView({ state: { subagentOf: "3" }, sid: "1" }).prw).toEqual({ mode: "sub", items: [] });
    expect(UI.incomingView({ state: {}, switches: on({ "pr-watch": true }), sid: "1" }).prw).toEqual({ mode: "none", items: [] });
    for (const st2 of [{ prWatchRefused: "prw_subagent", prWatches: [watch(1)] }, { subagentOf: "3" }]) expect(UI.incomingView({ state: st2, switches: on({ "pr-watch": false }), sid: "1" }).prw).toEqual({ mode: "sub", items: [] });
  });

  test("webhooks: only the ones posting to this session, without the session part; loading, failed, off", () => withLocale("en", () => {
    const body = { enabled: true, hooks: [hook("aaaaaaaa", "12", { count: 2, lastAt: 5 }), hook("bbbbbbbb", "13"), hook("cccccccc", "12", { kind: "github", events: ["push"] })] };
    const v = UI.incomingView({ state: {}, hooks: body, sid: "12", when: (at: number) => `at ${at}` });
    expect(v.hooks.mode).toBe("list");
    expect(v.hooks.items.map((h: any) => h.id)).toEqual(["aaaaaaaa", "cccccccc"]);
    const meta = v.hooks.items[0].meta;
    expect(meta).toBe([I18N.t("hook.kindGeneric"), I18N.t("hook.posts", { count: 2, when: "at 5" })].join(" · "));
    expect(meta).not.toContain(I18N.t("hook.session", { title: "" }).trim().slice(0, 4));
    expect(v.hooks.items[1].meta).toContain(I18N.t("hook.eventsOnly", { list: "push" }));
    // the settings card's line keeps its session part
    expect(UI.webhookMeta(UI.webhookView(body).hooks[0], "now")).toContain(I18N.t("hook.session", { title: UI.webhookSessionName("", "12") }));
    expect([UI.incomingView({ sid: "12", hooks: undefined }).hooks.mode, UI.incomingView({ sid: "12", hooks: null }).hooks.mode, UI.incomingView({ sid: "13", hooks: body }).hooks.items.length]).toEqual(["loading", "failed", 1]);
    expect(UI.incomingView({ sid: "14", hooks: body }).hooks).toEqual({ mode: "none", items: [] });
    // the switch off: every address answers 404 (the hooks still listed)
    expect(UI.incomingView({ sid: "12", hooks: { ...body, enabled: false } }).hooks.mode).toBe("off");
  }));
});

describe("app.d/incoming.js", () => {
  test("registrations: the session menu's entry (after Scheduled messages), the launcher's, state, sessionForget, relocalize, the overlay", () => {
    expect(menuEntry(app, "sessionMenu", "incoming")).toBe('(menu) => menu.item({ act: "incoming", icon: "log-in", label: "inc.menu", run: (s) => openIncoming(s.id) })');
    const acts = menuEntries(app, "sessionMenu").map((e) => e.act);
    expect(acts.indexOf("incoming")).toBe(acts.indexOf("schedules") + 1); // (Stage 8.2k: Scheduled messages' entry, 110, is React's: menuEntries reads it since Stage 8.5g)
    const frag = publicSource("app.d/incoming.js");
    const mine = (hook: string) => hooks(frag, hook).map((h) => h.order);
    expect([mine("state"), mine("sessionForget"), mine("relocalize"), mine("sessionMenu"), mine("launcher")]).toEqual([[203], [73], [243], [113], [103]]);
    expect(hooks(frag, "launcher")[0]!.fn).toContain("if (current) L.act(t(\"inc.launcher\"), \"log-in\", () => { leaveSettings(); openIncoming(current); }");
    expect(overlayRegs(app).find((o) => o.name === "incoming")).toMatchObject({ close: "() => closeIncoming()", closeOn: { login: 63, hashchange: 53, "open:overlay": 53, "open:launcher": 63, "open:settings": 53, settings: 63 } });
    // a modal sheet as the others (Stage 5.5o): the frame, the opener, the layer and #app inert, the focus back
    const open = fnBody(app, "openIncoming");
    for (const s of ["sheetOpener()", 'sheetShow($("inc-sheet"), "incoming", () => closeIncoming(true));', "void incLoad(inc);"]) expect([s, open.includes(s)]).toEqual([s, true]);
    const close = fnBody(app, "closeIncoming");
    for (const s of ['sheetHide($("inc-sheet"), "incoming", ', "if (refocus) focusBack(opener);"]) expect([s, close.includes(s)]).toEqual([s, true]);
    // read only: no timer of its own (the chip counts down), text only, the switches from the shared GET
    expect(frag).not.toMatch(/setInterval|setTimeout|App\.tick|innerHTML|insertAdjacentHTML/);
    expect(fnBody(app, "incLoad")).toContain("extSwitches()");
    expect(fnBody(app, "incLoad")).not.toContain('api("/api/extensions")');
    // the open session's sheet follows its state; another's is a snapshot
    expect(fnBody(app, "incState")).toContain("if (inc && inc.sid === current && state)");
    // (the schedules sheet opened at a card focuses it: tests/web-schedules.test.tsx, Stage 8.2k)
    expect(cssSource()).toContain(".inc-pnl{ width:min(560px, 100%);");
  });

  // the groups on a fake DOM: what each shows and where each button goes
  const harness = (o: { sid: string; current: string; state?: any; stateErr?: any }) => {
    const calls: string[] = [];
    const el = (tag: string, cls?: string, text?: string) => { const n = fakeDoc.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
    const env: Record<string, unknown> = {
      el, icon: (name: string) => el("svg", `i i-${name}`), t: I18N.t, current: o.current,
      inc: { sid: o.sid, state: o.state === undefined ? {} : o.state, stateErr: o.stateErr ?? null },
      requestErrorText: (code: string, m: string) => `${code}: ${m}`, prWatchStatusKey: UI.prWatchStatusKey, prWatchChecksKey: UI.prWatchChecksKey,
      closeIncoming: (back: boolean) => calls.push(`close:${back}`),
      openPrWatch: () => calls.push("prwatch"), openExtension: (id: string) => calls.push(`ext:${id}`), bridgeCall: (name: string, arg: string, more?: string) => calls.push(name === "openWebhook" ? `hook:${arg}` : name === "openWebhookNew" ? `newhook:${arg}` : name === "openSchedules" ? `schedules:${arg}${more ? `:${more}` : ""}` : `${name}:${arg}`), // (Stage 8.2d: React provides them)
    };
    const fns = ["incGo", "incGroup", "incButton", "incActs", "incLine", "incStateLine", "incSchedules", "incPrw", "incHooks"].map((n) => `${fnBody(app, n)}\n}\n`).join("");
    const h = new Function(...Object.keys(env), `${fns}return { incSchedules, incPrw, incHooks };`)(...Object.values(env));
    const keys = (n: FakeEl): string[] => [n.dataset?.incKey, ...n.childNodes.flatMap((c: any) => (c.nodeName === "#text" ? [] : keys(c)))].filter(Boolean) as string[];
    const press = (n: FakeEl, key: string) => { const find = (x: any): any => (x.dataset?.incKey === key ? x : x.childNodes?.map(find).find(Boolean)); find(n).onclick(); };
    return { h, calls, keys, press };
  };

  test("schedules: a line per schedule opens the sheet at its card, the button the sheet; none: Schedule a message", () => withLocale("en", () => {
    const { h, calls, keys, press } = harness({ sid: "5", current: "1" });
    const v = UI.incomingView({ state: { schedules: [sched(1, { paused: true }), sched(2)] }, sid: "5", lang: "en" });
    const sec = h.incSchedules(v.schedules);
    expect([sec.nodeName, sec.dataset.inc, sec.attrs["aria-labelledby"], keys(sec)]).toEqual(["SECTION", "schedules", "inc-h-schedules", ["sched:1", "sched:2", "sched-open"]]);
    expect(sec.textContent).toContain(I18N.t("sched.paused"));
    expect(sec.textContent).toContain(I18N.t("inc.sched.open"));
    press(sec, "sched:2");
    press(sec, "sched-open");
    expect(calls).toEqual(["close:true", "schedules:5:2", "close:true", "schedules:5"]);
    expect(h.incSchedules(UI.incomingView({ state: {}, sid: "5" }).schedules).textContent).toContain(I18N.t("inc.sched.add"));
  }));

  test("PR watch: the open session's dialog, Open Extensions when off, a line for another session or a subagent", () => withLocale("en", () => {
    const st = { prWatches: [watch(1)] };
    let x = harness({ sid: "1", current: "1", state: st });
    const list = x.h.incPrw(UI.incomingView({ state: st, switches: on({ "pr-watch": true }), sid: "1" }).prw);
    expect(list.textContent).toContain(I18N.t("prw.pr", { number: 7, repo: "o/n" }));
    expect(list.textContent).toContain(`${I18N.t("prw.status.watching")} · ${I18N.t("prw.checks.passed")}`);
    x.press(list, "prw-open");
    expect(x.calls).toEqual(["close:true", "prwatch"]);
    // another session: no dialog for it here
    x = harness({ sid: "2", current: "1", state: {} });
    const other = x.h.incPrw(UI.incomingView({ state: {}, switches: on({ "pr-watch": true }), sid: "2" }).prw);
    expect([x.keys(other), other.textContent.includes(I18N.t("inc.prw.elsewhere")), other.textContent.includes(I18N.t("inc.prw.none"))]).toEqual([[], true, true]);
    // off: to the switch's card (no focus back first: settings takes it)
    x = harness({ sid: "1", current: "1", state: st });
    const off = x.h.incPrw(UI.incomingView({ state: st, switches: on({ "pr-watch": false }), sid: "1" }).prw);
    expect(x.keys(off)).toEqual(["prw-ext"]);
    x.press(off, "prw-ext");
    expect(x.calls).toEqual(["close:false", "ext:pr-watch"]);
    const sub = x.h.incPrw(UI.incomingView({ state: { subagentOf: "9" }, sid: "1" }).prw);
    expect([x.keys(sub), sub.textContent.includes(I18N.t("inc.prw.sub"))]).toEqual([[], true]);
    // (Stage 5.9g, D325) the switch not answered yet: the watches and a loading line, no button of either state (the open
    // session's dialog, Open Extensions) and no line of either (none, off, elsewhere)
    for (const [sid, state] of [["1", st], ["1", {}], ["2", {}]] as const) {
      x = harness({ sid, current: "1", state });
      const wait = x.h.incPrw(UI.incomingView({ state, switches: undefined, sid }).prw);
      const text = wait.textContent;
      expect([sid, x.keys(wait), text.endsWith(I18N.t("inc.loading")), text.includes(I18N.t("prw.pr", { number: 7, repo: "o/n" })),
        ["inc.prw.none", "inc.prw.off", "inc.prw.elsewhere"].filter((k) => text.includes(I18N.t(k)))]).toEqual([sid, [], true, state === st, []]);
    }
    // the sheet starts with the switches not answered (undefined), and a failed GET is null (not "off": the dialog says)
    expect(fnBody(app, "openIncoming")).toContain("hooks: undefined, switches: undefined };");
    expect(fnBody(app, "incLoad")).toContain("jobs.push(extSwitches().then((r) => take(() => { me.switches = r; }), (err) => { if (!loggedOut(err)) take(() => { me.switches = null; }); }));");
    // the state not known yet, or its GET failed
    x = harness({ sid: "2", current: "1", state: null, stateErr: { code: "no_such_session", message: "gone" } });
    expect(x.h.incPrw(UI.incomingView({ state: null, sid: "2" }).prw).textContent).toContain(I18N.t("inc.stateFailed", { error: "no_such_session: gone" }));
  }));

  test("webhooks: a hook's Show in settings, Make a webhook for this session, Open Extensions when off", () => withLocale("en", () => {
    const body = { enabled: true, hooks: [hook("aaaaaaaa", "5"), hook("bbbbbbbb", "6")] };
    let x = harness({ sid: "5", current: "1" });
    const sec = x.h.incHooks(UI.incomingView({ sid: "5", hooks: body }).hooks);
    expect(x.keys(sec)).toEqual(["hook:aaaaaaaa"]);
    expect(sec.textContent).toContain("hook aaaaaaaa");
    expect(sec.textContent).not.toContain("hook bbbbbbbb");
    x.press(sec, "hook:aaaaaaaa");
    expect(x.calls).toEqual(["close:false", "hook:aaaaaaaa"]);
    x = harness({ sid: "7", current: "1" });
    const none = x.h.incHooks(UI.incomingView({ sid: "7", hooks: { ...body, enabled: false } }).hooks);
    expect([x.keys(none), none.textContent.includes(I18N.t("inc.hooks.off")), none.textContent.includes(I18N.t("inc.hooks.none"))]).toEqual([["hooks-ext", "hooks-new"], true, true]);
    x.press(none, "hooks-new");
    x.press(none, "hooks-ext");
    expect(x.calls).toEqual(["close:false", "newhook:7", "close:false", "ext:webhooks"]);
    expect([x.h.incHooks(UI.incomingView({ sid: "7", hooks: undefined }).hooks).textContent, x.h.incHooks(UI.incomingView({ sid: "7", hooks: null }).hooks).textContent])
      .toEqual([I18N.t("inc.hooks.title") + I18N.t("inc.loading"), I18N.t("inc.hooks.title") + I18N.t("inc.hooks.failed")]);
  }));

  test("the texts (its keys are there; every language's: unit-ui-lib's parity); the fragment's keys all known", () => {
    const frag = publicSource("app.d/incoming.js") + publicSource("lib.d/incoming.js");
    const used = [...frag.matchAll(/t\("((?:inc|sched|prw|hook)\.[\w.-]+)"/g)].map((m) => m[1]!);
    expect(used.length).toBeGreaterThan(10);
    expect(missingKeys([...new Set(used)])).toEqual([]);
    expect(withLocale("en", () => [I18N.t("inc.menu"), I18N.t("inc.sched.more", { count: 2 })])).toEqual(["Incoming automation…", "2 more in the scheduled messages"]);
    expect(withLocale("ko", () => I18N.t("inc.lead"))).toEndWith("요.");
  });
});
