// The React side's core (Stage 8.1d, D415; design 8.0 §3.4-§3.7, §4.3): stores, slots, pipelines, the bridge both
// ways (web/core/bridge.ts and public/app.d/bridge.js), useT, useLayer, the hash route and the shared tick.
// Run: bun test tests/web-core.test.tsx
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { appSource, between, pageSource } from "./helpers/source.ts";
import { ROOT } from "./helpers/env.ts";
import { webEnv } from "./helpers/web.ts";

const W = await webEnv();
const { act, render } = W;
const S = await import("../web/core/store.ts");
const slots = await import("../web/core/slots.ts");
const { pipeline, pipelineNames, resetPipelines } = await import("../web/core/pipelines.ts");
const B = await import("../web/core/bridge.ts");
const { useT, t } = await import("../web/core/i18n.ts");
const { useLayer } = await import("../web/core/layers.ts");
const { parseHash, useHash } = await import("../web/core/router.ts");
const { useNow, tickListeners } = await import("../web/core/tick.ts");
const { api, setApi } = await import("../web/core/api.ts");

const g = globalThis as any;
/** Runs `f` with window.PiaynBridge set to `shell`, then removes it. */
async function withShell<T>(shell: any, f: () => T | Promise<T>): Promise<T> {
  g.PiaynBridge = shell;
  try { return await f(); } finally { delete g.PiaynBridge; }
}

describe("Stage 8.1d: stores", () => {
  test("me and ui start empty; useStore re-renders on its slice only", () => {
    const s = W.stores();
    expect(s.me.getState()).toEqual(S.meInitial()); // (Stage 8.7d: with the model list's fields, web/core/models.ts)
    expect(s.me.getState().me).toBe(null);
    expect(s.ui.getState()).toEqual({ page: "chat", settingsTab: "providers", tabShown: 0, picker: false, ownWorktree: false, themePref: "dark", showThinking: true, foldActivity: false, appearance: {}, drawer: false, occasion: { name: "", n: 0 } });
    let renders = 0;
    function Tab() { renders++; return <i id="tab">{S.useStore(S.stores().ui, (u) => u.settingsTab)}</i>; }
    render(<Tab />);
    expect(document.getElementById("tab")!.textContent).toBe("providers");
    act(() => s.ui.setState({ settingsTab: "mcp" }));
    expect(document.getElementById("tab")!.textContent).toBe("mcp");
    const n = renders;
    act(() => s.me.setState({ me: { model: "x" } })); // another store
    act(() => s.ui.setState({ tabShown: 5 })); // another slice
    expect(renders).toBe(n);
  });
});

describe("Stage 8.1d: slots and pipelines", () => {
  test("contribute orders by number (equal: registration order), list copies, Slot renders in order", () => {
    slots.resetSlots();
    const P = (label: string) => ({ s }: { s: string }) => <b>{`${label}${s}`}</b>;
    slots.contribute("menu", { order: 20, Component: P("b"), id: "b" });
    slots.contribute("menu", { order: 10, Component: P("a"), id: "a" });
    slots.contribute("menu", { order: 20, Component: P("c"), id: "c" });
    expect(slots.list("menu").map((c) => c.id)).toEqual(["a", "b", "c"]);
    slots.list("menu").pop();
    expect(slots.list("menu").length).toBe(3);
    expect(() => slots.contribute("menu", { order: 1, Component: P("x"), id: "a" })).toThrow("contributed twice");
    expect(() => slots.contribute("menu", { order: NaN, Component: P("x") })).toThrow("order");
    const r = render(<slots.Slot name="menu" props={{ s: "!" }} />);
    expect(r.container.textContent).toBe("a!b!c!");
    expect(slots.names()).toEqual(["menu"]);
    expect(render(<slots.Slot name="none" props={{}} />).container.textContent).toBe("");
    slots.resetSlots();
  });

  test("pipeline: steps by order, first = the first truthy answer (App.first), run calls all, remover, taken order", () => {
    resetPipelines();
    const p = pipeline<[number], string>("submit");
    expect(pipeline("submit")).toBe(p as any);
    const seen: string[] = [];
    p.use((n) => { seen.push(`30:${n}`); return "thirty"; }, 30);
    const off = p.use((n) => { seen.push(`10:${n}`); return ""; }, 10);
    p.use((n) => { seen.push(`20:${n}`); return undefined; }, 20);
    expect(p.orders()).toEqual([10, 20, 30]);
    expect(p.first(1)).toBe("thirty");
    expect(seen).toEqual(["10:1", "20:1", "30:1"]);
    seen.length = 0;
    p.run(2);
    expect(seen).toEqual(["10:2", "20:2", "30:2"]);
    off();
    expect(p.orders()).toEqual([20, 30]);
    expect(() => p.use(() => "x", 20)).toThrow("order 20 is taken");
    expect(pipeline<[], string>("empty").first()).toBeUndefined();
    expect(pipelineNames()).toEqual(["empty", "submit"]);
    resetPipelines();
  });
});

describe("Stage 8.1d: the bridge", () => {
  test("install fills the vanilla shell (stores, mount, unmount, hook) and keeps its ready and legacy", async () => {
    const legacy = { api: async () => ({}) };
    let resolved = false;
    const shell = { ready: new Promise<void>(() => {}), resolve: () => { resolved = true; }, legacy };
    await withShell(shell, () => {
      const b = B.install();
      expect(b).toBe(shell as any);
      expect(b.legacy).toBe(legacy);
      expect(b.stores).toBe(S.stores());
      expect([typeof b.mount, typeof b.unmount, typeof b.hook]).toEqual(["function", "function", "function"]);
      b.resolve();
      expect(resolved).toBe(true);
    });
    // no shell (a page without app.d/bridge.js): a fresh one whose resolve settles ready
    const b = B.install();
    try {
      b.resolve();
      await b.ready;
      expect(b.legacy).toEqual({});
    } finally { delete g.PiaynBridge; }
  });

  test("mount by name renders into the element, again with new props, unmount empties it; unknown or twice: Errors", () => {
    B.resetBridge();
    B.registerIsland("hello", ({ who }: { who: string }) => <p className="hi">{`hello ${who}`}</p>);
    expect(() => B.registerIsland("hello", () => null)).toThrow("twice");
    const el = document.createElement("div");
    document.body.append(el);
    act(() => B.mount(el, "hello", { who: "a" }));
    expect(el.innerHTML).toBe('<p class="hi">hello a</p>');
    const p = el.firstChild;
    act(() => B.mount(el, "hello", { who: "b" }));
    expect([el.textContent, el.firstChild === p]).toEqual(["hello b", true]); // the same root: the node stays
    act(() => B.unmount(el));
    expect(el.innerHTML).toBe("");
    B.unmount(el); // again: nothing
    expect(() => B.mount(el, "nope")).toThrow("unknown island: nope");
    expect(B.mountById("no-such-id", "hello")).toBe(false);
    el.remove();
    B.resetBridge();
  });

  test("hook goes to the vanilla App.on; without a hub it says so", async () => {
    const got: unknown[] = [];
    const fn = () => {};
    await withShell({ ready: Promise.resolve(), resolve() {}, legacy: { on: (...a: unknown[]) => got.push(a) } }, () => B.hook("sessionMenu", 128, fn));
    expect(got).toEqual([["sessionMenu", fn, 128]]);
    expect(() => B.hook("sessionMenu", 128, fn)).toThrow("no vanilla hub");
  });

  test("(Stage 8.2d) sse goes to the vanilla App.onSse at its order (both streams by default); provide lends a value once, bridgeCall calls it", async () => {
    const got: unknown[] = [];
    const fn = () => {};
    await withShell({ ready: Promise.resolve(), resolve() {}, legacy: { onSse: (...a: unknown[]) => got.push(a) } }, () => { B.sse("ssh", fn, 159); B.sse("x", fn, 9, "session"); });
    expect(got).toEqual([["ssh", fn, { stream: "both", order: 159 }], ["x", fn, { stream: "session", order: 9 }]]);
    expect(() => B.sse("ssh", fn, 159)).toThrow("no vanilla hub");
    const f = (a: number) => a + 1;
    B.provide("e2e:inc", f);
    expect(() => B.provide("e2e:inc", f)).toThrow("provided twice");
    const shell = B.install();
    expect((shell.provided as any)["e2e:inc"]).toBe(f);
    const src = readFileSync(join(ROOT, "public/app.d/bridge.js"), "utf8");
    const bridgeCall = new Function("window", `${src.slice(src.indexOf("function bridgeCall("), src.indexOf("\n}\n", src.indexOf("function bridgeCall(")) + 2)}\nreturn bridgeCall;`)({ PiaynBridge: shell });
    expect([bridgeCall("e2e:inc", 1), bridgeCall("none", 1)]).toEqual([2, undefined]);
    B.resetBridge();
    expect(B.install().provided).toEqual({});
  });

  test("api: a test's fake, else app.js's api, else fetch (401: unauthorized)", async () => {
    setApi(async (p) => `fake ${p}`);
    expect(await api("/a")).toBe("fake /a");
    setApi(null);
    expect(await withShell({ ready: Promise.resolve(), resolve() {}, legacy: { api: async (p: string) => `legacy ${p}` } }, () => api("/b"))).toBe("legacy /b");
    const realFetch = g.fetch;
    g.fetch = async (p: string) => new Response(p === "/me" ? '{"ok":1}' : "", { status: p === "/me" ? 200 : 401 });
    try {
      expect(await api("/me")).toEqual({ ok: 1 });
      await expect(api("/x")).rejects.toThrow("unauthorized");
    } finally { g.fetch = realFetch; }
  });

  test("public/app.d/bridge.js: the shell before the bundle, ready on DOMContentLoaded at the latest", async () => {
    const shell0 = (w: any) => w.PiaynBridge;
    const src = readFileSync(join(ROOT, "public", "app.d", "bridge.js"), "utf8");
    const on: unknown[] = [];
    const win: any = {}, listeners: Record<string, () => void> = {};
    const doc = { addEventListener: (ev: string, f: () => void) => { listeners[ev] = f; } };
    const api = () => {}, backStack = {}, App = { on: (...a: unknown[]) => on.push(a) };
    const projects = [{ id: "p1" }], notice = () => {};
    // (Stage 8.8i) the page's names it lends as they are (web/core/page/me.ts, composer.ts, commands.ts: made before it);
    // (Stage 8.8j) the session lists' and the open session's (web/core/page/sessions.ts) too
    const lent = ["openSettings", "afterProviderChange", "leaveSettings", "syncReady", "refreshSessionModel", "syncHash", "setBusyMode", "clearNotice", "stop", "thinkingArgs", "chipRef", "renderChip", "hideEscHint"];
    const page = ["forgetSession", "renderSessions", "refreshSessions", "projectById", "setDeleting", "deletingNow", "projectOfSession", "knownSessions", "openSession", "sessionName", "sessionGone", "syncHeader", "renameSession", "branchPickable", "openInWorktree", "branchSwitched"];
    const fake = page.map((n) => Object.assign(() => n, { n }));
    const run = new Function("window", "document", "api", "backStack", "App", "projects", "notice", ...lent, ...page, `${src}\nreturn {};`);
    run(win, doc, api, backStack, App, projects, notice, ...lent.map(() => () => {}), ...fake);
    expect([shell0(win).legacy.openSessionAs, shell0(win).legacy.knownSessions]).toEqual([fake[page.indexOf("openSession")], fake[page.indexOf("knownSessions")]]);
    const shell = win.PiaynBridge;
    expect(shell.legacy.api).toBe(api);
    expect(shell.legacy.backStack).toBe(backStack);
    expect([shell.legacy.projects(), shell.legacy.notice]).toEqual([projects, notice]); // (Stage 8.2a)
    shell.legacy.on("settingsTab", api, 18);
    expect(on).toEqual([["settingsTab", api, 18]]);
    let done = false;
    void shell.ready.then(() => { done = true; });
    listeners.DOMContentLoaded!();
    await shell.ready;
    expect(done).toBe(true);
    // (/api/me's write to the bundle's me store: web/core/page/me.ts applyMe since Stage 8.8i, tests/web-page-me.test.ts)
    // (Stage 8.7g, D426) the settings dialog writes the ui store itself (web/features/settings/frame.ts): no bridgeTab / bridgePage
    expect([src.includes("function bridgeTab("), src.includes("function bridgePage(")]).toEqual([false, false]);
  });

  test("app.js: boot waits for ready; applyMe writes the me store (the settings dialog its ui store: tests/web-settings.test.tsx)", () => {
    const app = appSource();
    expect(app).toContain("await Promise.all([I18N.ready(), window.PiaynBridge.ready]);");
    // (Stage 8.8i, D429: applyMe is web/core/page/me.ts's; the same write as bridgeMe, to the bundle's stores once made)
    expect(between(pageSource(), "function applyMe(")).toContain("{ const st = g().PiaynBridge && g().PiaynBridge.stores; if (st && st.me) st.me.setState({ me }); }");
    expect(app).not.toContain("bridgeTab(");
  });
});

describe("Stage 8.1d: i18n, layers, route, tick", () => {
  test("useT re-renders on a language switch; t outside React", () => {
    const prev = W.I18N.locale();
    try {
      act(() => { W.I18N.setLocale("en", { persist: false }); });
      function Title() { const tt = useT(); return <h1 id="ti">{tt("settings.about")}</h1>; }
      render(<Title />);
      expect(document.getElementById("ti")!.textContent).toBe("About");
      act(() => { W.I18N.setLocale("ja", { persist: false }); });
      expect(document.getElementById("ti")!.textContent).toBe(W.I18N.t("settings.about"));
      expect(document.getElementById("ti")!.textContent).not.toBe("About");
      expect(t("settings.about")).toBe(W.I18N.t("settings.about"));
    } finally { act(() => { W.I18N.setLocale(prev, { persist: false }); }); }
  });

  test("useLayer: open puts the layer on app.js's back stack, Back closes through it, closing takes it off", async () => {
    const log: string[] = [];
    let backClose: (() => void) | null = null;
    const backStack = {
      open: (key: string, close: () => void) => { log.push(`open ${key}`); backClose = close; },
      close: async (key: string) => { log.push(`close ${key}`); },
      has: () => false,
    };
    await withShell({ ready: Promise.resolve(), resolve() {}, legacy: { backStack } }, async () => {
      function Menu({ open, onClose }: { open: boolean; onClose: () => void }) { useLayer(open, "menu", onClose); return null; }
      let closed = 0;
      const r = render(<Menu open={false} onClose={() => closed++} />);
      expect(log).toEqual([]);
      r.rerender(<Menu open onClose={() => closed++} />);
      expect(log).toEqual(["open menu"]);
      backClose!(); // Back
      expect(closed).toBe(1);
      r.rerender(<Menu open={false} onClose={() => closed++} />);
      expect(log).toEqual(["open menu", "close menu"]);
      r.rerender(<Menu open onClose={() => closed++} />);
      r.unmount();
      expect(log).toEqual(["open menu", "close menu", "open menu", "close menu"]);
    });
  });

  test("parseHash names the routes as app.js does; useHash follows hashchange", () => {
    expect(parseHash("#42")).toEqual({ kind: "session", id: "42" });
    expect(parseHash("#settings/mcp")).toEqual({ kind: "settings", tab: "mcp" });
    expect(parseHash("#settings")).toEqual({ kind: "settings", tab: "providers" });
    expect(parseHash("#provider")).toEqual({ kind: "settings", tab: "providers" });
    for (const h of ["", "#", "#x1", "#settingsx"]) expect(parseHash(h)).toEqual({ kind: "home" });
    function H() { return <s id="h">{useHash()}</s>; }
    render(<H />);
    act(() => { location.hash = "#7"; dispatchEvent(new Event("hashchange")); });
    expect(document.getElementById("h")!.textContent).toBe("#7");
    act(() => { history.replaceState(null, "", "#settings/general"); dispatchEvent(new Event("popstate")); });
    expect(document.getElementById("h")!.textContent).toBe("#settings/general");
    act(() => { history.replaceState(null, "", "#"); });
  });

  test("useNow: one shared interval while mounted, none after", () => {
    function A() { return <u>{String(useNow() > 0)}</u>; }
    const r1 = render(<A />), r2 = render(<A />);
    expect(tickListeners()).toBe(2);
    r1.unmount();
    r2.unmount();
    expect(tickListeners()).toBe(0);
  });
});
