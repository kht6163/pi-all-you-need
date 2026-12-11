// related: whole-tree web/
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
import { callsOf, code, pageFiles, tsFiles } from "./helpers/code-ast.ts";
import { loadLib, missingFrom } from "./helpers/source.ts";
import { pageRegistries } from "./helpers/web-registries.ts";

const lib = loadLib();
// (Stage 8.9d) the page's overlays as the page registers them (its own and the React layers': one registry), at runtime
const REG = pageRegistries();
const regs: { name: string; closeOn: Record<string, number> }[] = [];
for (const [occ, held] of Object.entries(REG.overlays)) for (const h of held) {
  let r = regs.find((x) => x.name === h.who);
  if (!r) regs.push((r = { name: h.who, closeOn: {} }));
  r.closeOn[occ] = h.order;
}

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
// the known overlays (each one's close, as the occasions call it, the quiet one: its feature's web test)
const KNOWN = ["drawer", "session-menu", "project-menu", "model-menu", "fork-menu", "ctx-dialog", "confirm", "launcher", "keys"];

describe("the page's registrations (at runtime: tests/helpers/web-registries.ts; Stage 8.9d)", () => {
  test("the registry is the page head's; one order per occasion; the 3.0p hook is gone", () => {
    // (registered without throwing, made before the page's first App.overlay, no order twice in an occasion:
    // tests/web-registries.test.ts "the page loads" and "no number is held twice")
    expect(Object.keys(REG.overlays)).toEqual(expect.arrayContaining(Object.keys(TODAY)));
    for (const [o, held] of Object.entries(REG.overlays)) expect([o, new Set(held.map((h) => h.order)).size]).toEqual([o, held.length]);
    // one way to close with the login form (an AST lint: comments and strings do not count)
    expect(code(pageFiles()).names.has("overlaysClose")).toBe(false);
    // no close list left in openSettings / showSettings (web/core/page/me.ts): only the occasion
    expect(["closeMenu", "closeProjectMenu", "closeModelMenu"].flatMap((n) => callsOf(code(["web/core/page/me.ts"]), n))).toEqual([]);
  });

  test("every occasion closes what its place closed before the registry, in the same order", () => {
    for (const [occasion, want] of Object.entries(TODAY)) {
      // exact for the known overlays: one that gains or loses an occasion, or moves within one, fails (a feature's
      // overlay, an unknown name, stays free). Each close's own behavior: its feature's web test (web-menus, web-frame,
      // web-launcher, web-ctx, web-fork, web-model-chip)
      expect([occasion, (REG.overlays[occasion] ?? []).map((h) => h.who).filter((n) => KNOWN.includes(n))]).toEqual([occasion, want]);
    }
    // the occasions registered for are the ones some place closes, and the other way round (a typo closes nothing):
    // every closeOverlays("<occasion>") / call("closeOverlays", "<occasion>") in web/ (AST: comments left out)
    const web = code(tsFiles("web"));
    const called = new Set([...callsOf(web, "closeOverlays").map((c) => c.args[0]), ...callsOf(web, "call", "closeOverlays").map((c) => c.args[1])].filter((o): o is string => !!o));
    const named = new Set(Object.keys(REG.overlays));
    expect([...named].filter((o) => !called.has(o))).toEqual([]);
    expect([...called].filter((o) => !named.has(o))).toEqual([]);
    expect(Object.keys(TODAY).filter((o) => !called.has(o))).toEqual([]); // (a feature's new occasion is free: no exact list)
    // where each place calls its occasion: the hashchange handler first (tests/web-page-sessions.test.ts "closeOverlays",
    // "hashchange"), the openers in their features' web tests (web-frame, web-find, web-fork, web-ctx, web-launcher, web-settings)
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
