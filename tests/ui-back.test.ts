// Mobile back stack + PWA manifest (Stage 2.5t): public/lib.js layerStack driven by a fake history (entries, an
// asynchronous go(n) that lands with a popstate, end-of-task writes), the app.js wiring of every layer (drawer, menus,
// dialogs, viewer, Changes, find, picker) and of settings, and the manifest: served by src/static.ts, linked from
// index.html with the home-screen metas.
// Run: bun test tests/ui-back.test.ts
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { I18N_LOCALES, loadStatic } from "../src/static.ts";
import { appSource, fnBody, headSource, htmlSource, loadLib, missingFrom, overlayNames, sessionsSource } from "./helpers/source.ts";

const ROOT = join(import.meta.dir, "..");
for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("./helpers/i18n.ts");
const UI = loadLib();

/** A browser history in miniature: pushState drops the forward entries, go(n) lands later (run()) with a popstate. */
function fakeHistory(url = "http://x/#5") {
  const entries: { state: any; url: string }[] = [{ state: null, url }];
  let i = 0;
  const tasks: (() => void)[] = [];
  const timers = new Map<number, () => void>();
  let tid = 0;
  const log: string[] = [];
  let stack: any;
  const h = {
    state: () => entries[i].state, href: () => entries[i].url,
    push: (state: any, u: string) => { entries.splice(i + 1); entries.push({ state, url: u }); i++; log.push(`push ${state && state.piaynLayers}`); },
    replace: (state: any, u: string) => { entries[i] = { state, url: u }; log.push(`replace ${state && state.piaynLayers}`); },
    go: (n: number) => { log.push(`go ${n}`); tasks.push(() => { i = Math.max(0, Math.min(entries.length - 1, i + n)); stack.onPop(); }); },
    defer: (f: () => void) => { tasks.push(f); },
    later: (f: () => void) => { timers.set(++tid, f); return tid; }, clear: (id: number) => { timers.delete(id); },
  };
  stack = UI.layerStack(h);
  return {
    stack, entries, log, timers,
    get index() { return i; },
    /** The app's own synchronous replaceState of the current entry (syncHash: history.state kept). */
    route: (u: string) => { entries[i] = { state: entries[i].state, url: u }; },
    /** The person's Back: the traversal lands, popstate. */
    back: () => { i = Math.max(0, i - 1); stack.onPop(); },
    /** Runs the next queued task only. */
    step: () => { tasks.shift()!(); },
    /** Drops the next queued task (a traversal that never lands). */
    drop: () => { tasks.shift(); },
    /** The person edits the URL: a new entry with no state, popstate. */
    navigate: (u: string) => { entries.splice(i + 1); entries.push({ state: null, url: u }); i++; stack.onPop(); },
    /** Runs the queued tasks (deferred writes, landed traversals) until none is left. */
    run: () => { let n = 0; while (tasks.length) { tasks.shift()!(); if (++n > 100) throw new Error("loop"); } },
  };
}

describe("layerStack (lib.js)", () => {
  test("open pushes an entry per layer at the end of the task; Back closes the newest layer only", () => {
    const H = fakeHistory(), closed: string[] = [];
    H.stack.open("drawer", () => closed.push("drawer"));
    expect(H.entries.length).toBe(1); // nothing written yet: a swap in the same task writes nothing
    H.run();
    expect(H.entries.map((e) => e.state && e.state.piaynLayers)).toEqual([null, 1]);
    expect(H.entries[1]).toEqual({ state: { piaynLayers: 1, piaynUrl: "http://x/#5" }, url: "http://x/#5" }); // the same URL
    H.stack.open("menu", () => closed.push("menu"));
    H.stack.open("menu", () => closed.push("again")); // open again: nothing
    H.run();
    expect([H.entries.length, H.index, H.stack.size()]).toEqual([3, 2, 2]);
    H.back();
    expect([closed, H.stack.size(), H.stack.has("drawer"), H.stack.has("menu")]).toEqual([["menu"], 1, true, false]);
    H.back();
    expect([closed, H.stack.size()]).toEqual([["menu", "drawer"], 0]);
    H.run();
    expect(H.index).toBe(0); // nothing re-pushed
    H.back(); // Back with no layer: nothing to close (the route's own hashchange handles it)
    expect(closed.length).toBe(2);
  });

  test("the app closing a layer takes its entry off (go(-1)); the promise settles when the traversal lands", async () => {
    const H = fakeHistory(), closed: string[] = [];
    H.stack.open("picker", () => closed.push("picker"));
    H.run();
    let settled = false;
    const p = H.stack.close("picker").then(() => { settled = true; });
    expect(H.stack.close("picker")).toBeInstanceOf(Promise); // closed twice: nothing more
    H.run(); // the deferred write: go(-1), then the traversal lands
    await p;
    expect([settled, H.index, closed, H.timers.size]).toEqual([true, 0, [], 0]); // the close function is not called again; no timer left
    expect(H.log).toEqual(["push 1", "go -1"]);
  });

  test("several closes in one task net into one go(-n); a layer swapped for another writes nothing", () => {
    const H = fakeHistory();
    for (const k of ["drawer", "menu", "dialog"]) H.stack.open(k, () => {});
    H.run();
    expect(H.index).toBe(3);
    H.log.length = 0;
    H.stack.close("dialog"); H.stack.close("menu"); H.stack.close("drawer"); // showLogin: everything at once
    H.run();
    expect([H.log, H.index]).toEqual([["go -3"], 0]);
    H.stack.open("menu", () => {});
    H.run();
    H.log.length = 0;
    H.stack.close("menu"); H.stack.open("dialog", () => {}); // a menu item that opens a dialog
    H.run();
    expect([H.log, H.index, H.stack.size()]).toEqual([[], 1, 1]);
  });

  test("the route moved under a closing layer (a session opened from the drawer): the entry stays as the new route's", async () => {
    const H = fakeHistory();
    H.stack.open("drawer", () => {});
    H.run();
    H.stack.close("drawer").then(() => {});
    H.route("http://x/#7"); // syncHash in the same task
    H.run();
    expect(H.log).toEqual(["push 1", "replace 0"]); // no traversal: Back would land on #5 and reopen it
    expect([H.index, H.entries[1].url, H.entries[1].state.piaynLayers]).toEqual([1, "http://x/#7", 0]);
    H.back(); // Back now goes to the previous session, not to the drawer
    expect([H.index, H.entries[0].url]).toEqual([0, "http://x/#5"]);
    await H.stack.close("none");
  });

  test("a layer opened while the app's own go(-n) is under way stays open and is written once it lands; a lost one times out", () => {
    const H = fakeHistory(), closed: string[] = [];
    H.stack.open("menu", () => closed.push("menu"));
    H.run();
    H.stack.close("menu");
    H.step(); // the deferred write: go(-1) queued, not landed
    expect([H.log.at(-1), H.timers.size]).toEqual(["go -1", 1]);
    H.stack.open("dialog", () => closed.push("dialog"));
    H.step(); // its deferred write waits for the traversal
    expect(H.entries.length).toBe(2);
    H.step(); // landed (depth 0): the dialog is not closed by it, its entry is pushed now
    expect([closed, H.index, H.entries[1].state.piaynLayers, H.stack.size(), H.timers.size]).toEqual([[], 1, 1, 1, 0]);
    // a traversal that never lands: the timer writes on (the entry stays; the promise settles)
    const G = fakeHistory();
    G.stack.open("menu", () => {});
    G.run();
    let settled = false;
    G.stack.close("menu").then(() => { settled = true; });
    G.step();
    G.drop(); // the traversal is lost
    expect(G.timers.size).toBe(1);
    for (const f of [...G.timers.values()]) f();
    return Promise.resolve().then(() => expect(settled).toBe(true));
  });

  test("a timed-out go(-n) that lands late is still ours: a layer opened meanwhile stays (a person's Back still closes it)", () => {
    const H = fakeHistory(), closed: string[] = [];
    H.stack.open("menu", () => closed.push("menu"));
    H.run();
    H.stack.close("menu");
    H.step(); // go(-1) queued
    const lateLanding = () => H.step();
    for (const f of [...H.timers.values()]) f(); // the timer gives up waiting (slow phone, background tab)
    H.stack.open("dialog", () => closed.push("dialog"));
    H.step(); // the dialog's write: the entry under it is still the menu's (depth 1), nothing to add
    lateLanding(); // the traversal lands after all (depth 0): not a Back, the dialog stays and gets its entry
    expect([closed, H.stack.size(), H.index, H.entries[H.index].state.piaynLayers]).toEqual([[], 1, 1, 1]);
    H.back(); // the person's Back now closes it
    expect([closed, H.stack.size()]).toEqual([["dialog"], 0]);
  });

  test("whenIdle: a route write made while our go(-n) is under way waits for the landing (drawer -> New session)", () => {
    const H = fakeHistory(), ran: string[] = [];
    H.stack.whenIdle(() => ran.push("now"));
    expect([ran, H.stack.idle()]).toEqual([["now"], true]);
    H.stack.open("drawer", () => {});
    H.run();
    H.stack.close("drawer");
    H.step(); // go(-1) queued, not landed
    expect(H.stack.idle()).toBe(false);
    // the awaited POST /api/sessions answers now: openSession -> syncHash
    H.stack.whenIdle(() => { ran.push("write"); H.route("http://x/#7"); });
    expect([ran, H.entries[1].url]).toEqual([["now"], "http://x/#5"]); // the drawer's entry is not renamed
    H.step(); // landed on #5: the write goes to it
    expect([ran, H.index, H.entries[0].url, H.stack.idle()]).toEqual([["now", "write"], 0, "http://x/#7", true]);
    // a lost traversal: the timer runs the waiting writes too
    const G = fakeHistory();
    G.stack.open("m", () => {});
    G.run();
    G.stack.close("m");
    G.step(); G.drop();
    let late = false;
    G.stack.whenIdle(() => { late = true; });
    for (const f of [...G.timers.values()]) f();
    expect(late).toBe(true);
  });

  test("an edited URL (a popstate on an entry with no depth) closes every layer, newest first", () => {
    const H = fakeHistory(), closed: string[] = [];
    for (const k of ["drawer", "menu"]) H.stack.open(k, () => closed.push(k));
    H.run();
    H.navigate("http://x/#9"); // the person typed #9: a new entry, popstate then hashchange
    expect([closed, H.stack.size(), H.log.filter((l) => l.startsWith("go")).length]).toEqual([["menu", "drawer"], 0, 0]);
  });

  test("an entry from before a reload (depth 1, no layer open) is reused by the next layer", () => {
    const S = fakeHistory();
    S.entries[0] = { state: { piaynLayers: 1, piaynUrl: "http://x/#5" }, url: "http://x/#5" };
    S.stack.open("drawer", () => {});
    S.run();
    expect([S.entries.length, S.log]).toEqual([1, []]);
  });

  test("a history write that throws is swallowed; the close still settles", async () => {
    const h = { state: () => null, href: () => "http://x/", push: () => { throw new Error("SecurityError"); }, replace: () => {}, go: () => {}, defer: (f: () => void) => f(), later: () => 0, clear: () => {} };
    const s = UI.layerStack(h);
    s.open("x", () => {});
    expect(s.size()).toBe(1);
    await s.close("x");
    expect(UI.LAYER_POP_MS).toBe(1000);
  });
});

describe("app.js wiring", () => {
  const app = appSource();

  test("one stack, made before any close function runs; popstate goes to it", () => {
    // (Stage 8.8e, D429) the page head (web/core/page-head.ts) makes it: app.js's first line takes it
    const head = headSource(), made = app.indexOf("const { $, I18N, backStack, App: AppAny, hub, api,");
    expect(made).toBeGreaterThan(-1);
    expect(made).toBeLessThan(app.indexOf("function setDrawer(")); // (the drawer itself: web/features/frame since Stage 8.7i, tests/web-frame.test.tsx)
    expect(head.indexOf("const backStack = L.layerStack({")).toBeLessThan(head.indexOf("const App: any = L.hookRegistry(["));
    expect(head).toContain('addEventListener("popstate", () => backStack.onPop());');
    expect(app.match(/addEventListener\("popstate"/g)!.length).toBe(1); // (appSource holds the head since Stage 8.8m)
    expect(head).toContain("go: (n: number) => history.go(n)");
    expect(app).not.toContain("pickerPopWait");
  });

  test("every layer registers on open and comes off on close", () => {
    const pairs: [string, string, string][] = [
      // (Stage 8.7i: the drawer's layer "drawer" and the confirmation's "confirm", web/features/frame: tests/web-frame.test.tsx)
      // (Stage 8.5g: the session and head menus' layers "session-menu" / "head-menu", web/features/menus useLayer: tests/web-menus.test.tsx)
      // (Stage 8.6i: the fork menu's layer "fork-menu" and find's "find", web/features/fork and find useLayer: tests/web-fork.test.tsx, web-find.test.tsx)
      // (Stage 8.7d: the model and thinking menus' layers "model-menu" / "think-menu", web/features/model-chip useLayer: tests/web-model-chip.test.tsx)
      // (Stage 8.7e: the context dialog's layer "ctx-dialog" and the context panel's "cxp", web/features/ctx: tests/web-ctx.test.tsx)
      // (the picker's layer: web/features/picker/store.ts since Stage 8.5j, tests/web-picker.test.tsx)
    ];
    for (const [name, code] of pairs) expect([name, fnBody(app, name).includes(code)]).toEqual([name, true]);
    // (a close takes the layer off only when it was open: the model menu and the confirmation are React since Stage 8.7d / 8.7i, useLayer)
    // (Stage 8.5i: the project chooser's layer "project-menu": web/features/menus/ProjectMenu.tsx useLayer, tests/web-menus.test.tsx)
  });

  test("settings stays a route: its entry carries the depth under it and takes over a layer entry just left", () => {
    // (Stage 8.7g, D426) the dialog's moves are web/features/settings/frame.ts (behaviour: tests/web-settings.test.tsx)
    const frame = readFileSync(join(ROOT, "web", "features", "settings", "frame.ts"), "utf8");
    const f = fnBody(frame, "openSettings");
    expect(f).toContain('call("closeOverlays", "open:settings");');
    expect(missingFrom(overlayNames(app, "open:settings"), ["drawer", "model-menu"])).toEqual([]); // (Stage 3.0s; 8.5g: "session-menu" is web/features/menus')
    expect(f).toContain("reuse = !!(st && st.piaynLayers > n) && (!stack || stack.idle());");
    // the session route is written once our own go(-n) has landed (not onto the layer entry being left)
    const hash = fnBody(frame, "syncHash");
    expect(hash).toContain("if (location.hash !== want) history.replaceState(history.state, ");
    expect(hash).toContain("if (stack?.whenIdle) stack.whenIdle(run); else run();");
    expect(f).toContain("const entry = { piaynSettings: 1, piaynLayers: n };");
    expect(f).toMatch(/if \(reuse\) history\.replaceState\(entry, "", `#settings\/\$\{tab\}`\); else history\.pushState\(entry, "", `#settings\/\$\{tab\}`\);/);
    expect(fnBody(frame, "closeSettings")).toContain("if (history.state && history.state.piaynSettings) { history.back(); return; }");
    // route rewrites keep the entry's state (its depth), never null
    expect(app).not.toMatch(/replaceState\(null, "", location\.pathname/);
    expect(sessionsSource()).toContain("else if (r === \"missing\" && current()) call(\"syncHash\"); // no such session"); // (the #hash route: web/core/page/sessions.ts onHashChange, Stage 8.8j)
    // every route write after the load goes through syncHash (whenIdle) or openSettings (pushed only while idle): one
    // made while our go(-n) is under way would rename the layer entry being left (a tab switch, a dropped #id)
    expect(app.match(/history\.(replaceState|pushState)\(/g)!.length).toBe(3); // the stack's push and replace (the page head) and the load's (web/core/boot.ts): appSource holds both since Stage 8.8m
    expect(readFileSync(join(import.meta.dir, "..", "web/core/boot.ts"), "utf8").match(/history\.(replaceState|pushState)\(/g)!.length).toBe(1); // the load's (web/core/boot.ts)
    expect(headSource().match(/history\.(replaceState|pushState)\(/g)!.length).toBe(2); // the stack's push and replace (the page head)
    expect(frame.match(/history\.(replaceState|pushState)\(/g)!.length).toBe(3); // syncHash, openSettings (2)
    expect(fnBody(frame, "selectTab")).toContain("syncHash();");
    expect(fnBody(sessionsSource(), "refreshSessions")).not.toContain("history."); // (Stage 8.8j: web/core/page/sessions.ts)
    expect(sessionsSource()).not.toContain("history.");
    expect(f.indexOf("if (stack && !stack.idle()) { stack.whenIdle(() => openSettings(tab)); return; }")).toBeLessThan(f.indexOf('call("closeOverlays", "open:settings");'));
    expect(f.indexOf('call("closeOverlays", "open:settings");')).toBeLessThan(f.indexOf("const st = history.state"));
    // the hashchange handler still closes the picker first (Stage 3.0s: its occasion, tests/ui-overlays.test.ts; the
    // viewer's and the Changes view's registrations are React's since Stage 8.3d / 8.3e: tests/web-viewer.test.tsx,
    // tests/web-changes.test.tsx)
    // (Stage 8.8j: the handler is web/core/page/sessions.ts onHashChange, app.js adds it)
    expect(app).toContain('addEventListener("hashchange", onHashChange);');
    expect(fnBody(sessionsSource(), "onHashChange")).toMatch(/^function onHashChange\(\): void \{\n  head\(\)\.App\.closeOverlays\("hashchange"\);/);
    // (the picker's hashchange 10: web/features/picker since Stage 8.5j, tests/web-picker.test.tsx)
  });
});

describe("PWA manifest", () => {
  const html = htmlSource();
  const serve = loadStatic(join(ROOT, "public"));
  const get = (path: string, init: RequestInit = {}) => serve(new Request(`http://x${path}`, init), path)!;

  test("served with its type, an ETag (304) and no-cache; parses; its icons are served", async () => {
    const r = get("/manifest.webmanifest", { headers: { "accept-encoding": "gzip, br" } });
    expect([r.status, r.headers.get("content-type"), r.headers.get("cache-control"), r.headers.get("content-encoding")]).toEqual([200, "application/manifest+json; charset=utf-8", "no-cache", null]);
    expect(r.headers.get("content-security-policy")).toContain("default-src 'self'"); // manifest-src falls back to it
    const m = await r.json();
    expect(m).toMatchObject({ name: "piayn", short_name: "piayn", start_url: "/", scope: "/", display: "standalone", theme_color: "#0a0a0a", background_color: "#0a0a0a" });
    expect(m.share_target).toBeUndefined(); // (no share route)
    expect(m.icons.length).toBeGreaterThan(0);
    for (const ic of m.icons) {
      const i = get(ic.src);
      expect([ic.src, i.status, i.headers.get("content-type")]).toEqual([ic.src, 200, ic.type]);
    }
    // iOS and some launchers take only a raster icon: 192 and 512 px PNGs next to the SVG
    expect(m.icons.map((ic: any) => `${ic.sizes} ${ic.type}`)).toEqual(["any image/svg+xml", "192x192 image/png", "512x512 image/png"]);
    const etag = r.headers.get("etag")!;
    expect(get("/manifest.webmanifest", { headers: { "if-none-match": etag } }).status).toBe(304);
    expect(get("/manifest.webmanifest", { method: "HEAD" }).status).toBe(200);
    expect(get("/manifest.webmanifest", { method: "POST" })).toBeUndefined();
    // the theme color is index.html's dark one (app.js setTheme writes the same)
    expect(html).toContain('<meta name="theme-color" content="#0a0a0a">');
  });

  test("index.html links it, with the home-screen metas; no service worker", () => {
    const head = html.slice(0, html.indexOf("</head>"));
    for (const s of ['<link rel="manifest" href="/manifest.webmanifest">', '<meta name="mobile-web-app-capable" content="yes">', '<meta name="apple-mobile-web-app-capable" content="yes">', '<meta name="apple-mobile-web-app-title" content="piayn">', '<meta name="apple-mobile-web-app-status-bar-style" content="black">', '<link rel="apple-touch-icon" href="/apple-touch-icon.png">']) expect(head).toContain(s);
    const touch = get("/apple-touch-icon.png"); // a PNG (iOS ignores an SVG one), 180 x 180
    expect([touch.status, touch.headers.get("content-type")]).toEqual([200, "image/png"]);
    const app = appSource();
    expect(app).not.toContain("serviceWorker");
  });
});
