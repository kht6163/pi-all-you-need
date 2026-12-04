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
const { api, setApi, setApiBase } = await import("../web/core/api.ts");
const { page: P, setPage } = await import("../web/core/page-ref.ts");

const g = globalThis as any;
/** Runs `f` with window.PiaynBridge set to `shell`, then removes it. */
async function withShell<T>(shell: any, f: () => T | Promise<T>): Promise<T> {
  g.PiaynBridge = shell;
  try { return await f(); } finally { delete g.PiaynBridge; }
}
/** (Stage 8.8p) Runs `f` with `stand` as the page (web/core/page-ref.ts setPage), then none. */
async function withPage<T>(stand: any, f: () => T | Promise<T>): Promise<T> {
  setPage(stand);
  try { return await f(); } finally { setPage(null); }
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
  test("install makes window.PiaynBridge (a test's stand-in is filled in place, its legacy kept; Stage 8.8m: no ready)", async () => {
    const legacy = { api: async () => ({}) };
    const shell = { legacy };
    await withShell(shell, () => {
      const b = B.install();
      expect(b).toBe(shell as any);
      expect(b.legacy).toBe(legacy);
      expect(b.stores).toBe(S.stores());
      expect([typeof b.mount, typeof b.unmount, typeof b.hook, typeof b.islands, typeof b.provided]).toEqual(["function", "function", "function", "function", "object"]);
    });
    // no shell (the page since Stage 8.8m: app.d/bridge.js is gone): a fresh one, no ready, no legacy of its own
    const b = B.install();
    try {
      expect(g.PiaynBridge).toBe(b);
      expect(["ready" in b, "resolve" in b, "legacy" in b]).toEqual([false, false, false]);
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
    await withPage({ on: (...a: unknown[]) => got.push(a) }, () => B.hook("sessionMenu", 128, fn));
    expect(got).toEqual([["sessionMenu", fn, 128]]);
    expect(() => B.hook("sessionMenu", 128, fn)).toThrow("no vanilla hub");
  });

  test("(Stage 8.2d) sse goes to the vanilla App.onSse at its order (both streams by default); provide lends a value once, bridgeCall calls it", async () => {
    const got: unknown[] = [];
    const fn = () => {};
    await withPage({ onSse: (...a: unknown[]) => got.push(a) }, () => { B.sse("ssh", fn, 159); B.sse("x", fn, 9, "session"); });
    expect(got).toEqual([["ssh", fn, { stream: "both", order: 159 }], ["x", fn, { stream: "session", order: 9 }]]);
    expect(() => B.sse("ssh", fn, 159)).toThrow("no vanilla hub");
    const f = (a: number) => a + 1;
    B.provide("e2e:inc", f);
    expect(() => B.provide("e2e:inc", f)).toThrow("provided twice");
    const shell = B.install();
    expect((shell.provided as any)["e2e:inc"]).toBe(f);
    const { bridgeCall } = await import("../web/core/page/me.ts"); // (Stage 8.8m: was app.d/bridge.js's)
    g.PiaynBridge = shell;
    expect([bridgeCall("e2e:inc", 1), bridgeCall("none", 1)]).toEqual([2, undefined]);
    delete g.PiaynBridge;
    B.resetBridge();
    expect(B.install().provided).toEqual({});
  });

  test("api: a test's fake, else the page's api, else fetch (401: unauthorized); a component test's base throws (Stage 8.8p)", async () => {
    setApi(async (p) => `fake ${p}`);
    expect(await api("/a")).toBe("fake /a");
    setApi(null);
    expect(await withPage({ api: async (p: string) => `page ${p}` }, () => api("/b"))).toBe("page /b");
    await expect(api("/c")).rejects.toThrow("no fake api for /c"); // (tests/helpers/web.ts: never the network)
    setApiBase(null);
    const realFetch = g.fetch;
    g.fetch = async (p: string) => new Response(p === "/me" ? '{"ok":1}' : "", { status: p === "/me" ? 200 : 401 });
    try {
      expect(await api("/me")).toEqual({ ok: 1 });
      await expect(api("/x")).rejects.toThrow("unauthorized");
    } finally { g.fetch = realFetch; setApiBase(async (p) => { throw new Error(`no fake api for ${p} (tests/helpers/web.ts)`); }); }
  });

  test("(Stage 8.8m) legacy(): a test's stand-in first, else the page's lent object (web/core/page/lent.ts over the page object); (Stage 8.8p) web/core/page-ref.ts's names read the same", async () => {
    const { pageLent } = await import("../web/core/page/lent.ts");
    const { legacy } = await import("../web/core/globals.ts");
    const on: unknown[] = [];
    const api = () => {}, backStack = {}, App = { on: (...a: unknown[]) => on.push(a), onSse() {}, overlay() {}, command() {} };
    const page: any = { App, hub: {}, $: () => null, api, backStack, projects: [{ id: "p1" }], notice: () => {}, openSession: () => "o", knownSessions: () => [], busy: true, current: "7" };
    const lent = pageLent(page) as any;
    expect([lent.api, lent.backStack, lent.projects(), lent.notice, lent.openSessionAs, lent.knownSessions]).toEqual([api, backStack, page.projects, page.notice, page.openSession, page.knownSessions]);
    lent.on("settingsTab", api, 18);
    expect(on).toEqual([["settingsTab", api, 18]]);
    expect([lent.sessionBusy(), lent.currentSession()]).toEqual([true, "7"]);
    page.busy = false; page.current = null; // (read when called: the page object's accessors)
    expect([lent.sessionBusy(), lent.currentSession()]).toEqual([false, ""]);
    g.__piaynPage = { lent };
    try {
      expect(legacy()).toBe(lent);
      const stand = { api: async () => 1 };
      expect(await withShell({ legacy: stand }, () => legacy())).toBe(stand);
      expect(await withPage(stand, () => legacy())).toBe(stand);
      // (Stage 8.8p) the names through page-ref: the page's, or a stand-in page (whole: a name it lacks is missing)
      expect([P.projects(), P.currentSession(), P.backStack, P.has("on")]).toEqual([page.projects, "", backStack, true]);
      expect(await withPage(stand, () => [P.backStack, P.has("on"), P.currentSession(), P.has("api")])).toEqual([undefined, false, undefined, true]);
    } finally { delete g.__piaynPage; }
    expect(legacy()).toEqual({});
    expect([P.notice("x"), P.modelRows, P.has("on")]).toEqual([undefined, undefined, false]);
  });

  test("boot (web/core/boot.ts, Stage 8.8m) waits for the dictionary, not the bridge; applyMe writes the me store (the settings dialog its ui store: tests/web-settings.test.tsx)", () => {
    const app = appSource(), boot = readFileSync(join(ROOT, "web/core/boot.ts"), "utf8");
    expect(boot).toContain("await P.I18N.ready();");
    expect(boot).not.toContain("PiaynBridge.ready");
    // the page first, the features, then the bridge, window.__piayn and the boot
    const at = (s: string) => boot.indexOf(s);
    expect([at('import "./page-start.ts";') < at('import "virtual:features";'), at('import "virtual:features";') < at("install();\ninstallTestWindow();\nboot();")]).toEqual([true, true]);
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
    await withPage({ backStack }, async () => {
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
