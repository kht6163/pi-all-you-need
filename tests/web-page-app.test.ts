// The page itself (Stage 8.8m, D429; web/core/page/app.ts pageApp, was public/app.js with app.d): run in happy-dom as
// the page runs it (lib.js's web/lib and early.ts, index.html's body; no boot: fetch never answers), with
// window.__piayn (web/core/test-window.ts) on it. What a step assigns through __piayn reaches what the page calls (the
// render binding, /api/me's lastMe, the session's next model), the lent object reads the page when called, and
// /api/me's default model reaches the empty state's line and the title's tooltip (8.8i's `let lastModel` in app.js hid
// it: both read ""). The browser: tests/e2e (the whole page, boot's order).
// Run: bun test tests/web-page-app.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./helpers/env.ts";
import { htmlSource } from "./helpers/source.ts";
import { webEnv } from "./helpers/web.ts";

// (before webEnv's: the page's language listener stays on the process's i18n runtime, and webEnv's locale put back would
// relocalize a page whose React parts are not here)
afterAll(() => { const p = (globalThis as any).__piaynPage; if (p) p.App.emit = () => {}; });
await webEnv();
const g = globalThis as any;
const realFetch = g.fetch, realES = g.EventSource, realLib = g.PiaynLib;
g.PiaynLib = Object.assign({ ...realLib }, await import("../web/core/early.ts"));
g.fetch = () => new Promise(() => {}); // (nothing answers: the page's own requests wait)
g.EventSource = class { readyState = 0; close() {} addEventListener() {} };
document.body.innerHTML = /<body[^>]*>([\s\S]*)<\/body>/.exec(htmlSource())![1]!.replace(/<script[\s\S]*?<\/script>/g, "");
const P = g.PiaynLib.pageApp();
const { installTestWindow } = await import("../web/core/test-window.ts");
installTestWindow();
const W = g.__piayn;
const { meMade } = await import("../web/core/page/me.ts");
const { pageStores } = await import("../web/core/stores.ts");
const S = pageStores() as any;
afterAll(() => {
  g.fetch = realFetch; g.EventSource = realES; g.PiaynLib = realLib;
  for (const k of ["__piayn", "__piaynPage", "__piaynPageHead", "__piaynPageMe", "__piaynPageComposerPart", "copyText"]) delete g[k];
});

describe("web/core/page/app.ts and window.__piayn (Stage 8.8m)", () => {
  test("one page; a second call returns it; web/core/page-ref.ts reads its lent object", async () => {
    expect(g.PiaynLib.pageApp()).toBe(P);
    const { page } = await import("../web/core/page-ref.ts");
    expect([page.has("openSession"), (g.__piaynPage as any).lent === P.lent]).toEqual([true, true]);
    for (const n of ["openSession", "refreshSessions", "showApp", "showLogin", "applyMe", "LIST", "DC", "TOPBAR", "COMPOSER"]) expect([n, P[n] !== undefined]).toEqual([n, true]);
  });

  test("__piayn.render's setter is the binding the page calls (relocalize 100 draws the open session's state again)", () => {
    const drawn: unknown[] = [];
    const real = W.render;
    W.render = (state: unknown) => drawn.push(state);
    try {
      const state = { items: [] };
      S.session.setState({ sid: "7", state });
      P.App.handlers("relocalize").find((h: { order: number }) => h.order === 100).fn(); // (the page's own handler; the others draw React parts)
      expect(drawn).toEqual([state]);
      expect(P.render).toBe(W.render);
    } finally { W.render = real; S.session.setState({ sid: null, state: null }); }
    expect(P.render).toBe(real);
  });

  test("__piayn.lastMe and sessionInfo write what the page reads (me.ts's state, the me store)", () => {
    const me = { auth: "off", model: "a/b" };
    W.lastMe = me;
    expect([meMade()!.s.lastMe, P.lastMe, P.lent.meSeq === P.meSeq]).toEqual([me, me, true]);
    const info = { sid: "7", state: "ok" };
    W.sessionInfo = info;
    expect(S.me.getState().sessionModel).toBe(info);
    W.sessionInfo = null;
  });

  test("/api/me's model reaches the empty state's line and the title's tooltip (8.8i's app.js `let lastModel` hid it)", () => {
    meMade()!.s.lastModel = "prov/def";
    S.me.setState({ sessionModel: null });
    expect(P.lastModel).toBe("prov/def");
    // the empty state's line: the chip's model, else the default
    const ref = P.chipRef().ref;
    expect(P.readyModelText()).toBe(ref ? `${ref.provider}/${ref.modelId}` : "prov/def");
    // the tooltip names a session's last model only when it is not the default
    S.session.setState({ sid: "7" });
    try {
      P.TOPBAR.tip({ model: "prov/def" });
      expect(S.topbar.getState().tip).toBe("#7");
      P.TOPBAR.tip({ model: "other/x" });
      expect(S.topbar.getState().tip).toStartWith("#7 · ");
    } finally { S.session.setState({ sid: null }); }
  });

  test("the lent object and __piayn read the page when called (store-backed names, not copies)", () => {
    S.session.setState({ busy: true });
    expect([P.lent.sessionBusy(), W.busy]).toEqual([true, true]);
    S.session.setState({ busy: false });
    expect([P.lent.sessionBusy(), W.busy]).toEqual([false, false]);
    W.modelsAt = 5;
    expect(S.me.getState().modelsAt).toBe(5);
    P.lent.modelsStale();
    expect(W.modelsAt).toBe(0);
  });
});

describe("the page's glue (Stage 8.9d, D439: was tests/ui-* source checks of app.js)", () => {
  /** Runs `f` with the features' provides as recorders (web/core/page/me.ts bridgeCall reads PiaynBridge.provided). */
  const bridged = (names: string[], f: (seen: unknown[][]) => void): unknown[][] => {
    const seen: unknown[][] = [], was = g.PiaynBridge;
    g.PiaynBridge = { provided: Object.fromEntries(names.map((n) => [n, (...a: unknown[]) => { seen.push([n, ...a]); }])) };
    try { f(seen); } finally { g.PiaynBridge = was; }
    return seen;
  };
  const handler = (hook: string, order: number) => P.App.handlers(hook).find((h: { order: number }) => h.order === order).fn;

  test("a forgotten session's pastes go (sessionForget 40); closing a session syncs the hash (sessionClose 20)", () => {
    const real = P.COMPOSER.forgetPastes, got: unknown[] = [];
    P.COMPOSER.forgetPastes = (id: string) => got.push(id);
    try { handler("sessionForget", 40)("9"); } finally { P.COMPOSER.forgetPastes = real; }
    expect(got).toEqual(["9"]);
    expect(bridged(["syncHash"], () => handler("sessionClose", 20)())).toEqual([["syncHash"]]);
  });

  test("the adapters the features call: a user row's fold, the head menu, the composer's put", () => {
    const u = { dataset: { key: "k1" }, __text: "long text" };
    expect(bridged(["userFold"], () => { P.setUserFold(u, true); P.setUserFold(u, false); })).toEqual([["userFold", "k1", "long text"], ["userFold", "k1", null]]);
    const btn = document.createElement("button"), proj = { id: "p1" };
    expect(bridged(["menuOpen"], () => P.openHeadMenu(proj, btn))).toEqual([["menuOpen", "head", proj, btn]]);
    const real = P.COMPOSER.put, got: unknown[][] = [];
    P.COMPOSER.put = (...a: unknown[]) => got.push(a);
    try { P.putInComposer("s1", { text: "x" }); P.putInComposer("s2"); } finally { P.COMPOSER.put = real; }
    expect(got).toEqual([["s1", { text: "x" }], ["s2", {}]]);
  });

  test("the lent extListTaken hands Settings > Extensions' list to spend, push and session-tags", () => {
    const body = { extensions: [] };
    expect(bridged(["spendFromExtList", "pushFromExtList", "tagsFromExtList"], () => (P.lent as any).extListTaken(body)))
      .toEqual([["spendFromExtList", body], ["pushFromExtList", body], ["tagsFromExtList", body]]);
  });

  test("the page's listeners: #new and #new-top start a session, #log's click is the session's (a code block's copy), hashchange closes its overlays first", async () => {
    expect(bridged(["newSession"], () => { document.getElementById("new")!.click(); document.getElementById("new-top")!.click(); })).toEqual([["newSession", undefined], ["newSession", undefined]]);
    const log = document.getElementById("log")!;
    log.innerHTML = '<div class="codeblock"><pre><code>abc</code></pre><button class="cb-copy"><span>Copy</span></button></div>';
    let copied = "";
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async (s: string) => { copied = s; } }, configurable: true });
    Object.defineProperty(window, "isSecureContext", { value: true, configurable: true });
    (log.querySelector(".cb-copy") as HTMLElement).click();
    for (let i = 0; i < 5 && !copied; i++) await new Promise((r) => setTimeout(r, 0));
    expect(copied).toBe("abc");
    clearTimeout((log.querySelector(".cb-copy") as any).__t);
    log.innerHTML = "";
    const real = P.App.closeOverlays, occ: string[] = [];
    P.App.closeOverlays = (o: string) => { occ.push(o); };
    try { bridged(["showSettings", "hideSettings"], () => { location.hash = "#settings/general"; window.dispatchEvent(new Event("hashchange")); }); } finally { P.App.closeOverlays = real; location.hash = ""; }
    expect(occ[0]).toBe("hashchange");
  });

  test("the session menu's Rename (sessionMenu 10): a row's renames in it; rowless, the open one's header, another's shown row, else hidden", () => {
    const sessions = document.getElementById("sessions")!;
    const row = (id: string, rects = 1, at: Element = sessions) => { const r = document.createElement("div"); r.className = "s-row"; r.dataset.id = id; (r as any).getClientRects = () => ({ length: rects }); at.append(r); return r; };
    const shown = row("2"), drawer = document.createElement("div");
    drawer.setAttribute("inert", ""); sessions.append(drawer);
    row("4", 1, drawer); row("5", 0); // (the closed phone drawer is inert; a collapsed sidebar has no box)
    const entry = (s: Record<string, unknown>) => { let item: any; handler("sessionMenu", 10)({ item: (i: unknown) => { item = i; }, sep() {} }, s); return item; };
    S.session.setState({ sid: "1" });
    try {
      const fromRow = entry({ id: "9" }), open = entry({ id: "1", rowless: true }), other = entry({ id: "2", rowless: true }), none = entry({ id: "3", rowless: true });
      expect([fromRow.act, fromRow.refocus, fromRow.hidden, open.hidden, other.hidden, none.hidden, entry({ id: "4", rowless: true }).hidden, entry({ id: "5", rowless: true }).hidden]).toEqual(["rename", false, false, false, false, true, true, true]);
      expect(bridged(["renameRow"], () => { fromRow.run({ id: "9" }, shown); other.run({ id: "2", rowless: true }, null); none.run({ id: "3", rowless: true }, null); })).toEqual([["renameRow", "9"], ["renameRow", "2"]]);
    } finally { S.session.setState({ sid: null }); sessions.textContent = ""; }
  });
});

describe("one ESM bundle (Stage 8.8o, D433: lib.js and its early.ts copy went)", () => {
  test("boot's order: the i18n runtime first, then the page (web/lib's registrations, pageApp), then the features", () => {
    const imports = (f: string) => new Bun.Transpiler({ loader: f.endsWith(".tsx") ? "tsx" : "ts" }).scanImports(readFileSync(join(ROOT, f), "utf8")).map((i) => i.path);
    expect(imports("web/main.tsx")).toEqual(["./core/boot"]);
    const boot = imports("web/core/boot.ts");
    expect(boot.slice(0, 3)).toEqual(["./i18n-page.ts", "./shell-start.ts", "./page-start.ts"]); // (Stage 8.8t: the frame before the page)
    expect(boot.indexOf("virtual:features")).toBeGreaterThan(2);
    // (Stage 8.8v) web/lib's registrations (web/core/lib-setup.ts), not web/lib/index.ts; early.ts is the tests' since
    expect(imports("web/core/page-start.ts")).toEqual(["./lib-setup.ts", "./page/app.ts"]);
    // (one runtime: only boot imports i18n-page; nothing in web/ imports early.ts)
    const web = (readdirSync(join(ROOT, "web"), { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f)).map((f) => `web/${f}`);
    const by = (re: RegExp) => web.filter((f) => imports(f).some((p) => re.test(p))).sort();
    expect([by(/i18n-page(\.ts)?$/), by(/\/early(\.ts)?$/)]).toEqual([["web/core/boot.ts"], []]);
  });
  test("window.PiaynLib has every name the e2e steps read (test-window.ts E2E_LIB)", async () => {
    const { E2E_LIB } = await import("../web/core/test-window.ts");
    for (const n of E2E_LIB) expect([n, g.PiaynLib[n] !== undefined]).toEqual([n, true]);
    // (and each is a name the steps read: tests/e2e*.ts, tests/e2e.d/*.ts)
    const steps = [readFileSync(join(ROOT, "tests/e2e.test.ts"), "utf8"), ...readdirSync(join(ROOT, "tests/e2e.d")).map((f) => readFileSync(join(ROOT, "tests/e2e.d", f), "utf8"))].join("\n");
    const read = new Set([...steps.matchAll(/PiaynLib\??\.(\w+)/g)].map((m) => m[1]!));
    expect([...read].sort()).toEqual([...E2E_LIB].sort());
  });
});
