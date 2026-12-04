// Stage 3.0s: the overlay registry. lib.js overlayRegistry runs (order per occasion, bad registrations, a throwing
// close); app.js's places that close several overlays at once (showLogin, the hashchange handler, showSettings and the
// openers) only call App.closeOverlays("<occasion>"), and every overlay is a one-line top-level App.overlay(...) next to
// its close function that names its occasions with an order each. Each occasion still closes what its place closed
// before the registry, in the same order: exact for the 12 known overlays (one that gains, loses or moves in an
// occasion fails), while overlays with other names are left out, so a feature that registers one (at a free order)
// does not touch this file. Back and Esc are the back stack's (tests/ui-back.test.ts), not occasions.
// (+ fork-menu, Stage 3.4a: registered later on purpose, at #session-menu's occasions right after it, and on login and
// hashchange: before, it stayed open over another opener, the login form or another session's transcript)
// Browser-less; tests/e2e.test.ts registers an overlay from a fragment and sees it closed on its occasions.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./helpers/env.ts";
import { OVERLAY_LINE, appSource, fnBody, headSource, pageSource, loadLib, missingFrom, overlayCloses, overlayNames, overlayRegs, webOverlays, sessionsSource } from "./helpers/source.ts";

const lib = loadLib();
const app = appSource();
// (Stage 8.5g) app.js's registrations and the React layers' (web/features/<f>/index.ts overlay lines: the same registry)
const regs = [...overlayRegs(app), ...webOverlays()];

describe("overlayRegistry", () => {
  test("closes an occasion's overlays by their order in it, not by registration; equal orders in registration order", () => {
    const r = lib.overlayRegistry(), seen: string[] = [];
    const close = (name: string) => (...args: unknown[]) => seen.push(args.length ? `${name}(${args.length})` : name);
    r.overlay("a", { close: close("a"), closeOn: { login: 30, "open:x": 10 } });
    r.overlay("b", { close: close("b"), closeOn: { login: 10, "open:x": 20 } });
    r.overlay("c", { close: close("c"), closeOn: { login: 30 } });
    r.overlay("d", { close: close("d"), closeOn: { "open:x": 5, hashchange: 1 } });
    r.closeOverlays("login");
    expect(seen).toEqual(["b", "a", "c"]); // (called with no arguments)
    seen.length = 0;
    r.closeOverlays("open:x");
    expect(seen).toEqual(["d", "a", "b"]);
    expect([r.overlays("login"), r.overlays("open:x"), r.overlays("hashchange")]).toEqual([["b", "a", "c"], ["d", "a", "b"], ["d"]]);
    // an occasion nobody registered for: nothing to close (a new opener needs no list of occasions)
    seen.length = 0;
    r.closeOverlays("open:nothing");
    expect([seen, r.overlays("open:nothing")]).toEqual([[], []]);
  });

  test("a throwing close stops the rest (as one body of close calls did); later registrations close from then on", () => {
    const r = lib.overlayRegistry(), seen: number[] = [];
    r.overlay("one", { close: () => seen.push(1), closeOn: { login: 1 } });
    r.overlay("two", { close: () => { throw new Error("boom"); }, closeOn: { login: 2 } });
    r.overlay("three", { close: () => seen.push(3), closeOn: { login: 3 } });
    expect(() => r.closeOverlays("login")).toThrow("boom");
    expect(seen).toEqual([1]);
    r.overlay("zero", { close: () => seen.push(0), closeOn: { hashchange: 0 } });
    r.closeOverlays("hashchange");
    expect(seen).toEqual([1, 0]);
  });

  test("bad names, closes, occasions and orders throw and register nothing; a name twice throws", () => {
    const r = lib.overlayRegistry(), f = () => {};
    expect(() => r.overlay("", { close: f, closeOn: { login: 1 } })).toThrow("overlay: the name must be a non-empty string");
    expect(() => r.overlay(undefined, { close: f, closeOn: { login: 1 } })).toThrow("non-empty string");
    expect(() => r.overlay("a", { close: null, closeOn: { login: 1 } })).toThrow("overlay a: close must be a function");
    expect(() => r.overlay("a", { close: f })).toThrow("overlay a: closeOn must name an occasion");
    expect(() => r.overlay("a", { close: f, closeOn: {} })).toThrow("overlay a: closeOn must name an occasion");
    expect(() => r.overlay("a", { close: f, closeOn: { "": 1 } })).toThrow("overlay a: an occasion must be a non-empty string");
    expect(() => r.overlay("a", { close: f, closeOn: { login: 1, hashchange: NaN } })).toThrow("overlay a: the order of hashchange must be a number");
    expect(() => r.overlay("a", { close: f, closeOn: { login: "1" } })).toThrow("overlay a: the order of login must be a number");
    expect(() => r.overlay("a")).toThrow("overlay a: close must be a function");
    expect([r.overlays("login"), r.overlays("hashchange")]).toEqual([[], []]); // (the half-valid one left nothing behind)
    r.overlay("a", { close: f, closeOn: { login: 1 } });
    expect(() => r.overlay("a", { close: f, closeOn: { hashchange: 1 } })).toThrow("overlay a: registered twice");
    expect([r.overlays("login"), r.overlays("hashchange")]).toEqual([["a"], []]);
  });
});

// Today's occasions: what each place closed before the registry, in its order (the drawer only where it was closed
// unconditionally; openFind / openLauncher close it themselves, only while it is open)
const TODAY: Record<string, string[]> = {
  login: ["session-menu", "fork-menu", "confirm", "model-menu", "ctx-dialog", "launcher", "keys", "project-menu"], // showLogin (the viewer and the Changes view: React since Stage 8.3d / 8.3e) (3.5g: the session menu, its head menu and the model menu too) (the picker: React since Stage 8.5j, tests/web-picker.test.tsx)
  hashchange: ["fork-menu"],
  settings: ["session-menu", "fork-menu", "model-menu"], // showSettings
  "open:menu": ["session-menu", "fork-menu"], // openProjectMenu, openFind
  "open:overlay": ["session-menu", "fork-menu", "project-menu", "model-menu"], // (3.5g: the model menu too) openHeadMenu, openForkMenu / openResendMenu, openFileViewer, openChanges, confirmDanger, openKeys
  "open:ctx-dialog": ["confirm", "session-menu", "fork-menu", "project-menu"], // openCtxDialog (after its own close)
  "open:launcher": ["session-menu", "fork-menu", "project-menu", "model-menu"],
  "open:picker": ["project-menu", "session-menu", "fork-menu", "model-menu"],
  "open:settings": ["drawer", "session-menu", "fork-menu", "model-menu"], // openSettings
};
// each overlay's close as the occasions call it (the quiet one: no focus moved; Back's is its backStack.open closure)
const CLOSES: Record<string, string> = {
  drawer: "() => setDrawer(false)",
  "session-menu": "() => close(false)", // (Stage 8.5g: web/features/menus, the head menu with it)
  "project-menu": "() => closeChooser(false)", // (Stage 8.5i: web/features/menus)
  "model-menu": "() => closeModelMenu(false)",
  "fork-menu": "() => closeForkMenu(false)",
  "ctx-dialog": "closeCtxDialog", // (Stage 8.7e: web/features/ctx)
  confirm: "() => closeConfirm(false)",
  launcher: "() => closeLauncher(false)", // (Stage 8.5h: web/features/launcher, with keys)
  keys: "() => closeKeys()",
};

describe("app.js registrations", () => {
  test("every App.overlay( is a one-line top-level registration, after App gets the registry; one order per occasion", () => {
    const all = app.split("\n").filter((l) => l.includes("App.overlay(") && !/^\s*(\/\/|\/\*|\*)/.test(l)); // (comments left out)
    expect(overlayRegs(app).length).toBe(all.length); // none the parser would miss (indented, split over lines, ...)
    // (Stage 8.8e, D429) the registry is the page head's (web/core/page-head.ts), made with App before app.js's first line
    const head = headSource(), made = head.indexOf("\n  Object.assign(App, L.overlayRegistry());\n");
    expect(made).toBeGreaterThan(head.indexOf("\n  const hub = L.sseHub({\n"));
    expect(app.indexOf("} = pageHead({")).toBeLessThan(app.search(OVERLAY_LINE));
    expect([app.split("overlayRegistry(").length, head.split("overlayRegistry(").length]).toEqual([2, 2]); // (appSource holds the head since Stage 8.8m)
    const orders: Record<string, number[]> = {};
    for (const r of overlayRegs(app)) for (const [o, n] of Object.entries(r.closeOn)) (orders[o] ??= []).push(n);
    for (const [o, list] of Object.entries(orders)) expect([o, new Set(list).size]).toEqual([o, list.length]); // the order never depends on where a line sits
    // the 3.0p hook is gone: one way to close with the login form
    expect(app).not.toContain("overlaysClose");
  });

  test("every occasion closes what its place closed before the registry, in the same order, with the same closes", () => {
    for (const [occasion, want] of Object.entries(TODAY)) {
      // exact for the known overlays: one that gains or loses an occasion, or moves within one, fails (a fragment's
      // overlay, an unknown name, stays free)
      expect([occasion, overlayNames(app, occasion).filter((n) => n in CLOSES)]).toEqual([occasion, want]);
      for (const o of overlayCloses(app, occasion).filter((x) => want.includes(x.name))) expect([occasion, o.name, o.close]).toEqual([occasion, o.name, CLOSES[o.name]!]);
    }
    // the occasions registered for are the ones some place closes, and the other way round (a typo closes nothing)
    const code = `${app}\n${headSource()}\n${sessionsSource()}`.split("\n").filter((l) => !/^\s*(\/\/|\/\*|\*)/.test(l)).join("\n"); // (comments left out)
    const called = new Set([...code.matchAll(/App\.closeOverlays\("([^"]+)"\)/g)].map((m) => m[1]!));
    // (Stage 8.5j) the picker opens from React: its occasion is called there
    expect(readFileSync(join(ROOT, "web", "features", "picker", "store.ts"), "utf8")).toContain('legacy().closeOverlays?.("open:picker");');
    called.add("open:picker");
    // (Stage 8.5h) the launcher opens from React too: web/features/launcher/store.ts
    expect(readFileSync(join(ROOT, "web", "features", "launcher", "store.ts"), "utf8")).toContain('L().closeOverlays?.("open:launcher");');
    called.add("open:launcher");
    // (Stage 8.6i) find opens from React too (the project chooser since 8.5i): web/features/find/logic.ts
    expect(readFileSync(join(ROOT, "web", "features", "find", "logic.ts"), "utf8")).toContain('L().closeOverlays?.("open:menu");');
    called.add("open:menu");
    // (Stage 8.7g, D426) the settings dialog opens and closes from React: web/features/settings/frame.ts
    const frame = readFileSync(join(ROOT, "web", "features", "settings", "frame.ts"), "utf8");
    for (const o of ["settings", "open:settings"]) { expect(frame).toContain(`call("closeOverlays", "${o}");`); called.add(o); }
    // (Stage 8.7i) the login form and the confirmation are React's: web/features/frame
    expect(readFileSync(join(ROOT, "web", "features", "frame", "login.ts"), "utf8")).toContain('L().closeOverlays?.("login");');
    called.add("login");
    expect(readFileSync(join(ROOT, "web", "features", "frame", "confirm.ts"), "utf8")).toContain('L().closeOverlays?.("open:overlay");');
    // (Stage 8.7e) the context dialog opens from React: web/features/ctx/dialog.ts (its own close first, then the occasion)
    const ctx = readFileSync(join(ROOT, "web", "features", "ctx", "dialog.ts"), "utf8");
    expect(ctx).toContain('  closeCtxDialog();\n  L().closeOverlays?.("open:ctx-dialog");\n  const a = document.activeElement');
    called.add("open:ctx-dialog");
    const named = new Set(overlayRegs(app).flatMap((r) => Object.keys(r.closeOn)));
    for (const r of webOverlays()) if (r.name === "cxp" || r.name === "ctx-dialog") for (const o of Object.keys(r.closeOn)) named.add(o); // (8.7e: were app.d's)
    expect([...named].filter((o) => !called.has(o))).toEqual([]);
    expect([...called].filter((o) => !named.has(o))).toEqual([]);
    expect(Object.keys(TODAY).filter((o) => !called.has(o))).toEqual([]); // (a feature's new occasion is free: no exact list)
  });

  test("each place calls its occasion where it closed them before (the rest of the place unchanged)", () => {
    const at: [string, string, string][] = [
      // [function, the text around the call, what], the call where the close calls stood
      // (showLogin "login", confirmDanger "open:overlay": web/features/frame since Stage 8.7i, tests/web-frame.test.tsx)
      // (openFind "open:menu", openForkMenu / openResendMenu "open:overlay": web/features/find and fork since Stage 8.6i,
      // tests/web-find.test.tsx, tests/web-fork.test.tsx)
      // (openCtxDialog "open:ctx-dialog": web/features/ctx/dialog.ts since Stage 8.7e, tests/web-ctx.test.tsx)
      // (openKeys / openLauncher: web/features/launcher/store.ts since Stage 8.5h, tests/web-launcher.test.tsx; showSettings
      // and openSettings: web/features/settings/frame.ts since Stage 8.7g, tests/web-settings.test.tsx)
    ];
    for (const [fn, text, occasion] of at) {
      const body = fnBody(app, fn);
      expect([fn, body.includes(text)]).toEqual([fn, true]);
      expect([fn, body.split("App.closeOverlays(").length]).toEqual([fn, 2]); // one call
      expect(body).toContain(`App.closeOverlays("${occasion}")`);
    }
    // the hashchange handler: first, before the route is read
    // (Stage 8.8j: web/core/page/sessions.ts onHashChange, app.js adds it)
    expect(app).toContain('addEventListener("hashchange", onHashChange);');
    expect(sessionsSource()).toContain('function onHashChange(): void {\n  head().App.closeOverlays("hashchange"); // the picker, the viewer, the Changes view: an edited URL, a Back past their entry, another session\n  const h = location.hash.slice(1), tab = lib().settingsRoute(h);');
    // no close list left in these places: only the self-closes (a toggle, the dialog reopened) stay inline
    // (their adapters: web/core/page/me.ts since Stage 8.8i, one line each)
    for (const fn of ["openSettings", "showSettings"]) {
      const body = pageSource().split("\n").find((l) => l.includes(`const ${fn} = `))!;
      expect([fn, /closeMenu\(false\)|closeProjectMenu\(false\)|closeModelMenu\(false\)/.test(body)]).toEqual([fn, false]);
    }
  });

  test("each registration sits next to its overlay's close function", () => {
    const line = (name: string) => overlayRegs(app).find((r) => r.name === name)!.line;
    const next = (fn: string, name: string) => expect([name, app.slice(app.indexOf(`function ${fn}(`)).startsWith(fnBody(app, fn) + "\n}\n" + line(name))]).toEqual([name, true]);
    // (the context dialog's: web/features/ctx/index.ts since Stage 8.7e)
    // (the drawer's and the confirmation's: web/features/frame/index.ts since Stage 8.7i)
    // the menus' outside-click handlers are one-line functions right after their close (the session menu's: React's,
    // web/features/menus/MenuHost.tsx; its head menu opens with "open:overlay": web/core/menus.ts open)
    // (the model and thinking menus': web/features/model-chip since Stage 8.7d, their overlays in its index.ts)
    // (the fork menu's: web/features/fork/ForkMenu.tsx since Stage 8.6i, its overlay in web/features/fork/index.ts)
    const names = regs.map((r) => r.name);
    expect(Object.keys(CLOSES).filter((n) => !names.includes(n))).toEqual([]); // (a feature's new overlay is free: no exact list)
  });

  test("an overlay registered from outside (a fragment) is closed on its declared occasions only, at its order", () => {
    // the page's registry with app.js's registrations, plus one more (as a Files tile would add from its fragment)
    const r = lib.overlayRegistry(), seen: string[] = [];
    for (const x of regs) r.overlay(x.name, { close: () => seen.push(x.name), closeOn: x.closeOn });
    // (named so no feature's overlay takes the name: a Files tile's fragment may register "files" itself)
    r.overlay("outside-test", { close: () => seen.push("outside-test"), closeOn: { login: 45, hashchange: 15, "open:overlay": 5 } });
    r.closeOverlays("login");
    expect(missingFrom(seen, ["confirm", "ctx-dialog", "launcher", "outside-test", "keys", "project-menu"])).toEqual([]);
    expect(seen.filter((n) => n === "outside-test").length).toBe(1);
    for (const [occasion, want] of [["hashchange", ["outside-test"]], ["open:overlay", ["outside-test", "session-menu", "project-menu"]]] as const) {
      seen.length = 0;
      r.closeOverlays(occasion);
      expect([occasion, missingFrom(seen, want as unknown as string[])]).toEqual([occasion, []]);
    }
    // not on the occasions it did not name
    for (const occasion of ["settings", "open:menu", "open:ctx-dialog", "open:launcher", "open:picker", "open:settings"]) {
      seen.length = 0;
      r.closeOverlays(occasion);
      expect([occasion, seen.includes("outside-test"), seen.length > 0]).toEqual([occasion, false, true]);
    }
  });
});
