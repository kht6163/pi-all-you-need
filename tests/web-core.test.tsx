// related: whole-tree web/core/
// The React side's core (Stage 8.1d, D415; design 8.0 §3.4-§3.7, §4.3): stores, slots, pipelines, the bridge both
// ways (web/core/ports.ts, page-ref.ts, test-window.ts; web/core/bridge.ts until Stage 8.9i), useT, useLayer and the shared tick.
// Run: bun test tests/web-core.test.tsx
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { mentions, names, pageFiles } from "./helpers/ast-names.ts";
import { ROOT } from "./helpers/env.ts";
import { htmlSource, templateSource } from "./helpers/source.ts";
import { webEnv } from "./helpers/web.ts";

const W = await webEnv();
const { act, render } = W;
const S = await import("../web/core/store.ts");
const slots = await import("../web/core/slots.ts");
const { pipeline, pipelineNames, resetPipelines } = await import("../web/core/pipelines.ts");
const { useT, t } = await import("../web/core/i18n.ts");
const { useLayer } = await import("../web/core/layers.ts");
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
    expect(s.ui.getState()).toEqual({ page: "chat", settingsTab: "providers", tabShown: 0, picker: false, homeEnv: null, themePref: "dark", showThinking: true, foldActivity: false, appearance: {}, drawer: false, occasion: { name: "", n: 0 } });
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

describe("Stage 8.1d: the page and the features (Stage 8.9i, D438: web/core/bridge.ts is gone)", () => {
  test("window.PiaynBridge is the test window's { provided } only: the exposed names, a name once", async () => {
    const TW = await import("../web/core/test-window.ts");
    const { installTestWindow } = await import("../web/core/test-window-late.ts");
    const was = g.__piayn;
    delete g.__piayn; delete g.PiaynBridge;
    const f = (a: number) => a + 1;
    try {
      TW.expose("e2e:inc", f);
      expect(() => TW.expose("e2e:inc", f)).toThrow("provided twice");
      installTestWindow();
      expect([Object.keys(g.PiaynBridge), g.PiaynBridge.provided === TW.exposed(), g.PiaynBridge.provided["e2e:inc"], Object.isFrozen(g.PiaynBridge)]).toEqual([["provided"], true, f, true]);
    } finally { TW.resetExposed(); delete g.PiaynBridge; if (was) g.__piayn = was; else delete g.__piayn; }
    expect(TW.exposed()).toEqual({});
  });

  test("hook goes to the vanilla App.on; without a hub it says so", async () => {
    const { hook } = await import("../web/core/hub.ts");
    const got: unknown[] = [];
    const fn = () => {};
    await withPage({ on: (...a: unknown[]) => got.push(a) }, () => hook("sessionMenu", 128, fn));
    expect(got).toEqual([["sessionMenu", fn, 128]]);
    expect(() => hook("sessionMenu", 128, fn)).toThrow("no vanilla hub");
  });

  test("(Stage 8.2d) sse goes to the vanilla App.onSse at its order (both streams by default); a port is filled once, callPort calls it (none: undefined, no fallback)", async () => {
    const { sse } = await import("../web/core/sse.ts");
    const Pt = await import("../web/core/ports.ts");
    const { expose, resetExposed } = await import("../web/core/test-window.ts");
    const got: unknown[] = [];
    const fn = () => {};
    await withPage({ onSse: (...a: unknown[]) => got.push(a) }, () => { sse("ssh", fn, 159); sse("x", fn, 9, "session"); });
    expect(got).toEqual([["ssh", fn, { stream: "both", order: 159 }], ["x", fn, { stream: "session", order: 9 }]]);
    expect(() => sse("ssh", fn, 159)).toThrow("no vanilla hub");
    const syncTab = () => 2;
    Pt.fill({ syncTab });
    expect(() => Pt.fill({ syncTab })).toThrow("port syncTab filled twice");
    expose("syncJump", () => 3); // (an exposed name is not a port: Stage 8.9i)
    g.PiaynBridge = { provided: { seeOpen: () => 4 } }; // (nor a stand-in window's)
    try {
      expect([Pt.callPort("syncTab"), Pt.callPort("syncJump"), Pt.callPort("seeOpen"), Pt.port("drawList")]).toEqual([2, undefined, undefined, undefined]);
    } finally { delete g.PiaynBridge; Pt.resetPorts(); resetExposed(); }
    expect(Pt.portsFilled()).toEqual([]);
  });

  test("api: a test's fake, else the page's api, else fetch (401: unauthorized); a component test's base throws (Stage 8.8p)", async () => {
    setApi(async (p) => `fake ${p}`);
    expect(await api("/a")).toBe("fake /a");
    setApi(null);
    expect(await withPage({ api: async (p: string) => `page ${p}` }, () => api("/b"))).toBe("page /b");
    // (Stage 11.7v) the session this tab deletes: nothing asked but its delete (another session's, a longer id's go)
    const asked: string[] = [];
    const del = { api: async (p: string) => { asked.push(p); return "ok"; }, deletingNow: () => "5" };
    const err = await withPage(del, () => api("/api/sessions/5/changes").catch((e) => e.code));
    expect([err, await withPage(del, () => Promise.all(["/api/sessions/5/delete", "/api/sessions/50/changes", "/api/sessions/6/ask"].map((p) => api(p)))), asked])
      .toEqual(["session_deleting", ["ok", "ok", "ok"], ["/api/sessions/5/delete", "/api/sessions/50/changes", "/api/sessions/6/ask"]]);
    await expect(api("/c")).rejects.toThrow("no fake api for /c"); // (tests/helpers/web.ts: never the network)
    setApiBase(null);
    const realFetch = g.fetch;
    g.fetch = async (p: string) => new Response(p === "/me" ? '{"ok":1}' : "", { status: p === "/me" ? 200 : 401 });
    try {
      expect(await api("/me")).toEqual({ ok: 1 });
      await expect(api("/x")).rejects.toThrow("unauthorized");
    } finally { g.fetch = realFetch; setApiBase(async (p) => { throw new Error(`no fake api for ${p} (tests/helpers/web.ts)`); }); }
  });

  test("(Stage 8.8m) the page's lent object (web/core/page/lent.ts over the page object), read through web/core/page-ref.ts (Stage 8.8p); a stand-in page first (Stage 8.8r: legacy() is gone)", async () => {
    const { pageLent } = await import("../web/core/page/lent.ts");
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
      const stand = { api: async () => 1 };
      // (Stage 8.8r) a window.PiaynBridge's `legacy` key is not read any more
      expect(await withShell({ legacy: { shellOnly: () => 1 } }, () => P.has("shellOnly"))).toBe(false);
      // (Stage 8.8p) the names through page-ref: the page's, or a stand-in page (whole: a name it lacks is missing)
      expect([P.projects(), P.currentSession(), P.backStack, P.has("on")]).toEqual([page.projects, "", backStack, true]);
      expect(await withPage(stand, () => [P.backStack, P.has("on"), P.currentSession(), P.has("api")])).toEqual([undefined, false, undefined, true]);
    } finally { delete g.__piaynPage; }
    expect([P.notice("x"), P.modelRows, P.has("on")]).toEqual([undefined, undefined, false]);
  });

  test("boot (web/core/boot.ts, Stage 8.8m) waits for the dictionary, not the bridge; applyMe writes the me store (the settings dialog its ui store: tests/web-settings.test.tsx)", () => {
    // (Stage 8.9e: the run is web/core/boot-run.ts bootRun, run with a stand-in page: tests/web-boot.test.ts)
    // (Stage 11.7d, D585: boot.ts parsed — its top-level statements in order, each an import's module or a call's names)
    const BOOT = ["web/core/boot.ts"];
    expect([...names(BOOT).chains].filter((c) => c.includes("PiaynBridge"))).toEqual([]);
    const sf = ts.createSourceFile("boot.ts", readFileSync(join(ROOT, BOOT[0]!), "utf8"), ts.ScriptTarget.Latest, true);
    const step = (s: ts.Statement): string => {
      if (ts.isImportDeclaration(s)) return s.importClause ? "" : (s.moduleSpecifier as ts.StringLiteral).text;
      const called: string[] = [];
      const v = (n: ts.Node): void => { if (ts.isCallExpression(n)) called.push(n.expression.kind === ts.SyntaxKind.ImportKeyword ? `import(${(n.arguments[0] as ts.StringLiteral).text})` : n.expression.getText(sf)); ts.forEachChild(n, v); };
      v(s);
      return called.join(" ");
    };
    // the page first, the features, then the parts, the highlighting grammars' import (Stage 9.1h, D442),
    // window.__piayn's lazy chunk (and window.PiaynBridge; Stage 11.4i) and the boot
    const steps = sf.statements.map(step);
    const at = ["./page-start.ts", "virtual:features", "drawParts", "loadHighlight", "import(./test-window-late.ts)", "bootRun"].map((w) => steps.findIndex((s) => s.split(" ").includes(w)));
    expect([at.every((i) => i >= 0), at.every((i, k) => k === 0 || i > at[k - 1]!)]).toEqual([true, true]);
    // (Stage 8.8i, D429: applyMe is web/core/page/me.ts's; its write to the bundle's me store once made, run:
    // tests/web-page-me.test.ts "applyMe: …" - Stage 8.9c)
    expect(mentions(pageFiles(), "bridgeTab")).toBe(false);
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

  test("useNow: one shared interval while mounted, none after", () => {
    function A() { return <u>{String(useNow() > 0)}</u>; }
    const r1 = render(<A />), r2 = render(<A />);
    expect(tickListeners()).toBe(2);
    r1.unmount();
    r2.unmount();
    expect(tickListeners()).toBe(0);
  });
});

describe("(Stage 11.7g, D585) the page's frame as markup: public/index.html with web/core/Shell.tsx's frame in #root", () => {
  // (was unit-ui-lib.test.ts's and supervise.test.ts's reads of the markup as text: the same checks on the parsed page)
  test("(Stage 11.7g) the page's frame as parsed: viewport-fit=cover; only same-origin assets, no address of another site; no data-i18n*; no restart card (Settings > General draws it)", () => {
    const doc = new DOMParser().parseFromString(htmlSource(), "text/html");
    const all = [...doc.querySelectorAll("*")];
    expect(all.length).toBeGreaterThan(100); // (the frame is in: Shell.tsx's markup inside #root)
    expect(doc.querySelector('meta[name="viewport"]')!.getAttribute("content")!.split(/,\s*/)).toContain("viewport-fit=cover");
    const attrs = all.flatMap((el) => [...el.attributes].map((a) => [el.tagName.toLowerCase(), a.name, a.value] as const));
    const urls = attrs.filter(([, n]) => /^(?:src|href|xlink:href)$/.test(n));
    expect(urls.length).toBeGreaterThan(5);
    expect(urls.filter(([, , v]) => !/^(\/|#|\{\{)/.test(v))).toEqual([]);
    expect([attrs.filter(([, , v]) => /https?:\/\//.test(v)), /https?:\/\//.test(doc.documentElement.textContent ?? "")]).toEqual([[], false]);
    // (Stage 8.8t, D430) the texts are t("key")'s: index.html and the frame carry no data-i18n* attribute
    const tpl = new DOMParser().parseFromString(templateSource(), "text/html");
    expect([...all, ...tpl.querySelectorAll("*")].flatMap((el) => [...el.attributes].map((a) => a.name)).filter((n) => n.startsWith("data-i18n"))).toEqual([]);
    expect(doc.getElementById("sg-restart-card")).toBeNull();
  });
});
