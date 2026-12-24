// The page's head (Stage 8.8e, D429): web/core/page-head.ts pageHead, what app.js's first line takes (the back stack,
// the hub App with its hooks, overlays, commands and aux streams, the SSE hub, api and the DOM helpers), run in
// happy-dom on the page's lib (web/lib) with a recording page. The bridge's hook / sse / overlay register on
// the head when the page made one. Replaces the app.js source checks of ui-sheets (sheetOpener), ui-tick (App.tick,
// which nothing called, is gone) and the parts of web-sse / ui-aux-streams / ui-back that read app.js's head lines.
// Run: bun test tests/web-page-head.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { webEnv } from "./helpers/web.ts";

await webEnv();
const H = await import("../web/core/page-head.ts");
const B = { ...(await import("../web/core/hub.ts")), ...(await import("../web/core/sse.ts")), ...(await import("../web/core/layers.ts")) }; // (Stage 8.9i: was web/core/bridge.ts)
const { pageCommands } = await import("../web/core/commands.ts");
const { pageStores } = await import("../web/core/stores.ts");
const { declaredHooks } = await import("./helpers/orders.ts");
const g = globalThis as any;

const log: unknown[][] = [];
const env = {
  current: () => "s1", resume: (id: string) => { log.push(["resume", id]); return null; }, render: (s: unknown) => log.push(["render", s]),
  setStatus: (k: string, w: boolean) => log.push(["status", k, w]), showLogin: () => log.push(["login"]),
  probe: async (id: string) => { log.push(["probe", id]); return "ok"; }, setDrawer: (open: boolean) => log.push(["drawer", open]),
  me: (me: unknown) => log.push(["me", me]),
};
H.resetPageHead();
const head = H.pageHead(env);
afterAll(() => { H.resetPageHead(); delete g.events; delete g.listEvents; });

describe("pageHead", () => {
  test("one per page: a second call returns it, headMade sees it; the names app.js takes are all there", () => {
    expect(H.pageHead({ ...env, current: () => "other" })).toBe(head);
    expect(H.headMade()).toBe(head);
    expect(Object.keys(head).sort()).toEqual(["$", "App", "I18N", "api", "backStack", "el", "focusBack", "hub", "icon", "loggedOut", "root", "sheetOpener", "t", "uuid"].sort());
    expect([head.I18N, head.t, head.root]).toEqual([g.PiaynI18n, g.PiaynI18n.t, document.documentElement]);
    expect(["open", "close", "has", "onPop"].every((k) => typeof head.backStack[k] === "function")).toBe(true);
  });

  test("(Stage 11.7c) the back stack: a popstate goes to it (was ui-back's and ui-projects' source checks)", async () => {
    const real = head.backStack.onPop;
    let pops = 0;
    head.backStack.onPop = () => { pops++; };
    try { window.dispatchEvent(new PopStateEvent("popstate")); } finally { head.backStack.onPop = real; }
    expect(pops).toBe(1);
    // (Stage 11.7i: was ui-back's text check of go) the stack writes the page's history: a layer's open pushes an entry
    // (deferred: setTimeout 0), its close steps back with history.go(-1)
    const go = history.go, went: number[] = [];
    history.go = (n?: number) => { went.push(n ?? 0); };
    try {
      const len = history.length;
      head.backStack.open("jr-layer", () => {});
      await new Promise((r) => setTimeout(r, 10));
      const pushed = [history.length - len, history.state && history.state.piaynLayers];
      void head.backStack.close("jr-layer");
      await new Promise((r) => setTimeout(r, 10));
      expect([pushed, went]).toEqual([[1, 1], [-1]]);
    } finally { history.go = go; }
  });

  test("App: the declared hooks run in order, an unknown hook throws; App.tick is gone", () => {
    const names = declaredHooks();
    expect(names.length).toBe(23);
    const seen: string[] = [];
    head.App.on("sessionCreated", () => seen.push("b"), 20);
    head.App.on("sessionCreated", () => seen.push("a"), 10);
    head.App.emit("sessionCreated", "x");
    expect(seen).toEqual(["a", "b"]);
    expect(() => head.App.on("noSuchHook", () => {}, 1)).toThrow();
    expect(head.App.tick).toBeUndefined();
  });

  test("overlays: an occasion is noted in the ui store, then its overlays close by order; App.command is the page's registry", () => {
    const closed: string[] = [];
    head.App.overlay("t-two", { close: () => closed.push("two"), closeOn: { "open:t": 20 } });
    head.App.overlay("t-one", { close: () => closed.push("one"), closeOn: { "open:t": 10 } });
    const n = pageStores().ui.getState().occasion.n;
    head.App.closeOverlays("open:t");
    expect([closed, pageStores().ui.getState().occasion]).toEqual([["one", "two"], { name: "open:t", n: n + 1 }]);
    expect(head.App.command).toBe(pageCommands().command);
  });

  test("the SSE hub: App.onSse fills its table, window.events / listEvents read its streams, aux streams through App", () => {
    head.App.onSse("t-ev", () => {}, { stream: "session", order: 999 });
    expect(head.hub.handlers("session").some((h: { event: string }) => h.event === "t-ev")).toBe(true);
    expect(head.hub.handlers("list").some((h: { event: string }) => h.event === "t-ev")).toBe(false);
    expect([g.events, g.listEvents]).toEqual([head.hub.session, head.hub.list]);
    expect(head.App.auxList()).toEqual([]);
    expect(["auxStream", "openAux", "closeAux"].every((k) => typeof head.App[k] === "function")).toBe(true);
  });

  // (Stage 11.7d, D585: was web-sse's lines of page-head.ts) what the head hands the hub, run
  test("the hub's wiring: an aux stream opens with the window's EventSource as it is then; App.auxStream / openAux / closeAux are the hub's; visibilitychange and online reach it", () => {
    const was = g.EventSource, opened: string[] = [], calls: string[] = [];
    g.EventSource = class { url: string; constructor(u: string) { this.url = u; opened.push(u); } addEventListener() {} removeEventListener() {} close() {} };
    const hub = head.hub, vis = hub.visibility, onl = hub.online;
    try {
      head.App.auxStream("t-wire", { state: () => {} });
      const h = head.App.openAux("t-wire", "7");
      expect([opened.length, head.App.auxList().length]).toEqual([1, 1]);
      expect(opened[0]).toContain("7");
      h.close();
      expect(head.App.auxList()).toEqual([]);
      hub.visibility = () => calls.push("visibility");
      hub.online = () => calls.push("online");
      document.dispatchEvent(new Event("visibilitychange"));
      dispatchEvent(new Event("online"));
      expect(calls).toEqual(["visibility", "online"]);
    } finally { g.EventSource = was; hub.visibility = vis; hub.online = onl; }
  });

  test("(Stage 11.9i, D593) the tab shown again, a page stream open again after its error: each asks /api/me whether the server's web bundle is still this tab's", async () => {
    const was = g.EventSource, fetch0 = g.fetch, asked: string[] = [], made: any[] = [];
    g.EventSource = class { url: string; onerror: any = null; onopen: any = null; readyState = 0; constructor(u: string) { this.url = u; made.push(this); } addEventListener() {} removeEventListener() {} close() { this.readyState = 2; } };
    g.fetch = async (u: string) => { asked.push(u); return new Response(JSON.stringify({ ok: true })); };
    const box = document.createElement("div");
    box.innerHTML = `<script type="module" src="/assets/web/main-aaa.js"></script><div id="app"></div>`; // (parsed: happy-dom does not load it)
    const [script, app] = [...box.children];
    document.head.append(script!);
    document.body.append(app!);
    const ticks = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); };
    log.length = 0;
    try {
      document.dispatchEvent(new Event("visibilitychange"));
      await ticks();
      expect(asked).toEqual(["/api/me"]);
      head.hub.closeSession();
      head.hub.closeList();
      head.hub.syncList();
      const l = made.at(-1);
      await l.onerror();
      l.onopen();
      await ticks();
      expect(asked).toEqual(["/api/me", "/api/me", "/api/me"]); // (the error's sign-in check, then the open's)
      expect(log).toEqual([["me", { ok: true }], ["me", { ok: true }], ["me", { ok: true }]]); // (Stage 13.3g) each answer to the page (the storage closed, or open again)
    } finally { head.hub.closeList(); g.EventSource = was; g.fetch = fetch0; script!.remove(); app!.remove(); }
  });

  test("(Stage 11.7f) aux streams: App's three go to the hub's registry; a tab shown again and the network back go to the hub; none of it draws or emits (was ui-aux-streams' source checks)", () => {
    const aux = head.hub.aux, was = { auxStream: aux.auxStream, openAux: aux.openAux, closeAux: aux.closeAux, visibility: head.hub.visibility, online: head.hub.online };
    const seen: unknown[][] = [], before = log.length;
    Object.assign(aux, { auxStream: (...a: unknown[]) => seen.push(["auxStream", ...a]), openAux: (...a: unknown[]) => { seen.push(["openAux", ...a]); return "h"; }, closeAux: (...a: unknown[]) => seen.push(["closeAux", ...a]) });
    Object.assign(head.hub, { visibility: () => seen.push(["visibility"]), online: () => seen.push(["online"]) });
    const emits: unknown[] = [], emit = head.App.emit;
    head.App.emit = (...a: unknown[]) => { emits.push(a); return emit(...a); };
    try {
      head.App.auxStream("k", { x: 1 });
      expect(head.App.openAux("k", "7")).toBe("h");
      head.App.closeAux("why", "k");
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("online"));
    } finally { Object.assign(aux, { auxStream: was.auxStream, openAux: was.openAux, closeAux: was.closeAux }); Object.assign(head.hub, { visibility: was.visibility, online: was.online }); head.App.emit = emit; }
    expect(seen).toEqual([["auxStream", "k", { x: 1 }], ["openAux", "k", "7"], ["closeAux", "why", "k"], ["visibility"], ["online"]]);
    expect([log.slice(before), emits]).toEqual([[], []]); // (no render, status, resume or probe of the main view; no hook)
  });

  test("hook / sse / overlay (web/core/hub.ts, sse.ts, layers.ts) register on the head (no stand-in legacy needed)", () => {
    const was = g.PiaynBridge;
    g.PiaynBridge = undefined;
    try {
      const seen: string[] = [];
      B.hook("sessionCreated", 15, () => seen.push("bridge"));
      head.App.emit("sessionCreated", "y");
      expect(seen).toEqual(["bridge"]);
      B.sse("t-bridge", () => {}, 998, "list");
      expect(head.hub.handlers("list").some((h: { event: string }) => h.event === "t-bridge")).toBe(true);
      const closed: string[] = [];
      B.overlay("t-bridge", () => closed.push("x"), { "open:b": 5 });
      head.App.closeOverlays("open:b");
      expect(closed).toEqual(["x"]);
    } finally { g.PiaynBridge = was; }
  });

  // (api's answers — the JSON, a 2xx that is not JSON, 204, a failure's code and params, a 401 — are pageApi's:
  // tests/web-api.test.ts; here the head's api is that one with the page's login, and loggedOut tells a 401 from a failure)
  test("api: a 401 shows the page's login and is loggedOut; a failure with the server's code is not", async () => {
    const fetch0 = g.fetch;
    const answers: Record<string, Response> = {
      "/401": new Response("", { status: 401 }),
      "/bad": new Response(JSON.stringify({ error: "nope", code: "x_y", params: { n: 2 } }), { status: 400 }),
      "/text": new Response("not json", { status: 200 }),
    };
    g.fetch = async (p: string) => answers[p]!;
    try {
      log.length = 0;
      const e401 = await head.api("/401").catch((e: Error) => e);
      expect([e401.message, head.loggedOut(e401), log]).toEqual(["unauthorized", true, [["login"]]]);
      const bad = await head.api("/bad").catch((e: any) => e);
      expect([bad.message, bad.code, bad.params, head.loggedOut(bad)]).toEqual(["nope", "x_y", { n: 2 }, false]);
      const text = await head.api("/text").catch((e: any) => e);
      expect([text.code, head.loggedOut(text)]).toEqual(["bad_json", false]);
      // only the 401's own error: the same message with a code, or another failure with none, is not logged out
      expect([head.loggedOut(Object.assign(new Error("unauthorized"), { code: "bad_key" })), head.loggedOut(new Error("Not Found"))]).toEqual([false, false]);
    } finally { g.fetch = fetch0; }
  });

  test("sheetOpener: the open:overlay overlays close, then the drawer when it is open; the opener is where the focus was, never the body", () => {
    const closed: string[] = [];
    head.App.overlay("t-sheet", { close: () => closed.push("menu"), closeOn: { "open:overlay": 999 } });
    document.body.innerHTML = `<button id="b">b</button>`;
    const b = document.getElementById("b") as HTMLButtonElement;
    b.focus();
    log.length = 0;
    document.body.classList.add("drawer-open");
    expect(head.sheetOpener()).toBe(b);
    expect([closed, log]).toEqual([["menu"], [["drawer", false]]]);
    document.body.classList.remove("drawer-open");
    b.blur();
    log.length = 0;
    expect(head.sheetOpener()).toBe(null);
    expect(log).toEqual([]);
  });

  test("el, icon, uuid", () => {
    const n = head.el("span", "c", "x");
    expect([n.tagName, n.className, n.textContent]).toEqual(["SPAN", "c", "x"]);
    expect([head.el("i").className, head.el("i").textContent]).toEqual(["", ""]);
    expect(head.icon("check").outerHTML).toContain("#i-check");
    expect(head.uuid()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});
