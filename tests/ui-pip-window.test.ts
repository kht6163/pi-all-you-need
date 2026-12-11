// The PiP window's geometry (Stage 3.6b, D126; amends D110's 3.4n steps): lib.d/pip.js PIP_GEO, pipGeoRead (3.4n's
// piayn.pip.size migrated), pipGeoText, pipGeoCss (the stylesheet sink, checked against adversarial input), pipGeoPlace,
// pipGeoDrag (moves, the eight edges, minimum sizes, the capped-axis rule, docked vs floating), pipGeoKey; css.d/pip.css
// (the docked rules' gate, the floating clamps, the handles). The window's wiring and the drags, thresholds, the sheet,
// Esc, double clicks, another tab and the keys run in happy-dom since Stage 8.3a (web/features/pip/geo.ts):
// tests/web-pip.test.tsx; tests/e2e.d/pip.ts drives the window in Chrome.
// Run: bun test tests/ui-pip-window.test.ts
import { describe, expect, test } from "bun:test";
import { loadLib, publicSource } from "./helpers/source.ts";
import { cssRules, decls } from "./helpers/sheet.ts";

const UI = loadLib();
// (Stage 11.7e, D585) pip.css parsed (tests/helpers/sheet.ts): what each selector gets where, not the rule's text
const PIP = "features/pip/pip.css";
const pd = (sel: string, wrap?: string) => decls(sel, { file: PIP, wrap });
const sels = () => cssRules(PIP).flatMap((r) => r.sels);
const VIEW = { w: 1280, h: 900 };
/** The docked window's rect at 1280 x 900 (bottom-right, 16px in, 400 x 600). */
const DOCKED = { left: 864, top: 284, width: 400, height: 600 };

describe("lib.d/pip.js: the window's geometry", () => {
  test("PIP_GEO; its top bar is app.css's", () => {
    expect(UI.PIP_GEO).toEqual({ minW: 320, minH: 360, defW: 400, defH: 600, max: 8192, gap: 8, topbar: 44, key: 20, slop: 4, dockSlop: 24 });
    expect(Object.isFrozen(UI.PIP_GEO)).toBe(true);
    expect(decls(":root")?.["--top-h"]).toBe(`${UI.PIP_GEO.topbar}px`);
  });

  test("pipGeoRead: fields one by one, sizes clamped, the place all or nothing, never merged; 3.4n's steps in px", () => {
    const r = UI.pipGeoRead;
    expect(r('{"w":520,"h":640,"x":100,"y":40,"ax":"r","ay":"b"}', null)).toEqual({ w: 520, h: 640, x: 100, y: 40, ax: "r", ay: "b" });
    expect(r('{"w":500}', null)).toEqual({ w: 500 });
    // a place in part: dropped (docked)
    expect(r('{"w":500,"x":3}', null)).toEqual({ w: 500 });
    expect(r('{"w":500,"x":3,"y":4,"ax":"x","ay":"t"}', null)).toEqual({ w: 500 });
    expect(r('{"w":500,"x":3,"ax":"l","ay":"t"}', null)).toEqual({ w: 500 });
    expect(r('{"x":3,"y":4,"ax":"l","ay":"q"}', null)).toEqual({});
    // clamped
    expect(r('{"w":100,"h":99999,"x":-5,"y":9000,"ax":"l","ay":"t"}', null)).toEqual({ w: 320, h: 8192, x: 0, y: 8192, ax: "l", ay: "t" });
    // not an integer: that field goes (1e400 is Infinity; 1e308 is an integer, clamped; -0 reads 0)
    expect(r('{"w":3.5,"h":"400"}', null)).toEqual({});
    expect(r('{"w":1e400,"h":1e308}', null)).toEqual({ h: 8192 });
    expect(JSON.stringify(r('{"x":-0,"y":0,"ax":"l","ay":"t"}', null))).toBe('{"x":0,"y":0,"ax":"l","ay":"t"}');
    // a parsed "__proto__" is an own field nobody reads: no place from it, no prototype touched
    const p = r('{"__proto__":{"ax":"l","x":5,"y":5,"ay":"t"},"w":500}', null);
    expect(p).toEqual({ w: 500 });
    expect(Object.getPrototypeOf(p)).toBe(Object.prototype);
    expect(({} as any).ax).toBeUndefined();
    for (const bad of [null, undefined, "", "{", "[1]", "7", '"x"', 5, "null"]) expect([bad, r(bad, null)]).toEqual([bad, {}]);
    // 3.4n's piayn.pip.size when there is no new key: 320 + 40k x 360 + 40k, steps clamped, integer axes only
    expect(r(null, '{"w":7,"h":8}')).toEqual({ w: 600, h: 680 });
    expect(r(null, '{"w":2,"h":6}')).toEqual({ w: 400, h: 600 });
    expect(UI.pipGeoText(r(null, '{"w":2,"h":6}'))).toBeNull();
    expect(r(null, '{"w":99,"h":-3}')).toEqual({ w: 720, h: 360 });
    expect(r(null, '{"w":7,"h":"8"}')).toEqual({ w: 600 });
    expect(r('{"w":500}', '{"w":7}')).toEqual({ w: 500 }); // (a new key: the old one is not read)
    expect(r("{}", '{"w":7}')).toEqual({});
    for (const bad of [null, "", "[7]", "{", "7"]) expect([bad, r(null, bad)]).toEqual([bad, {}]);
  });

  test("pipGeoText: fixed key order, the default size left out, the place only whole; null when nothing is left", () => {
    const tx = UI.pipGeoText;
    expect(tx({})).toBeNull();
    expect(tx({ w: 400, h: 600 })).toBeNull();
    expect(tx(null)).toBeNull();
    expect(tx({ h: 640, w: 520 })).toBe('{"w":520,"h":640}');
    expect(tx({ ay: "b", ax: "r", y: 40, x: 100, h: 640, w: 520 })).toBe('{"w":520,"h":640,"x":100,"y":40,"ax":"r","ay":"b"}');
    expect(tx({ w: 400, h: 600, x: 1, y: 2, ax: "l", ay: "t" })).toBe('{"x":1,"y":2,"ax":"l","ay":"t"}');
    expect(tx({ w: 500, x: 3 })).toBe('{"w":500}');
    expect(tx({ w: 5.5, h: "700", x: 1, y: 2, ax: "l", ay: "t" })).toBe('{"x":1,"y":2,"ax":"l","ay":"t"}');
    for (const g of [{ w: 520, h: 640, x: 100, y: 40, ax: "r", ay: "b" }, { w: 900 }, { h: 361, x: 0, y: 0, ax: "l", ay: "t" }]) expect(UI.pipGeoRead(tx(g), null)).toEqual(g);
  });

  test("pipGeoCss, the sink: exact text for good input; adversarial input never puts anything but integers in it", () => {
    const c = UI.pipGeoCss;
    expect(c({})).toEqual({ root: "", box: "", ax: null, ay: null });
    expect(c({ w: 520, h: 640 })).toEqual({ root: ":root{--pip-pw:520px}", box: ".pip{--pip-w:520px;--pip-h:640px;}", ax: null, ay: null });
    expect(c({ w: 520, h: 640, x: 100, y: 40, ax: "r", ay: "b" })).toEqual({ root: ":root{--pip-pw:520px}", box: ".pip{--pip-w:520px;--pip-h:640px;--pip-x:100px;--pip-y:40px;}", ax: "r", ay: "b" });
    expect(c({ x: -0, y: 0, ax: "l", ay: "t" })).toEqual({ root: "", box: ".pip{--pip-x:0px;--pip-y:0px;}", ax: "l", ay: "t" });
    // not through pipGeoRead: whatever a caller hands it
    let reads = 0;
    const flip = { get w() { return reads++ ? "1px}#app{display:none" : 500; }, get ax() { return reads++ > 1 ? "l;}" : "r"; }, ay: "b", x: 1, y: 1 };
    const evil: any[] = [
      { w: "1px}#app{display:none", h: NaN, x: "url(x)", y: 1e308, ax: "r", ay: "b" },
      { w: 1.5, h: -1, x: 0, y: 0, ax: "l;}", ay: "t" },
      { w: 520, ax: "r", ay: "b", x: 5 },
      { w: [520], h: "640", x: null, y: {}, ax: ["r"], ay: "b" },
      { w: 8193, h: Infinity, x: 1e308, y: -1, ax: "r", ay: "b" },
      { w: 400, x: 1, y: 2, ax: "r", ay: "b!important" },
      { w: 400, x: 1, y: 2, ax: "R", ay: "B" },
      Object.assign(Object.create({ w: 999, ax: "l" }), { h: 400 }),
      flip, null, undefined, "w:5", 7, [],
    ];
    for (const g of evil) {
      const o = c(g);
      expect([g, o.root]).toEqual([g, expect.stringMatching(/^(:root\{--pip-pw:\d+px\})?$/)]);
      expect([g, o.box]).toEqual([g, expect.stringMatching(/^(\.pip\{(--pip-w:\d+px;)?(--pip-h:\d+px;)?(--pip-x:\d+px;--pip-y:\d+px;)?\})?$/)]);
      expect(o.box).not.toBe(".pip{}");
      expect([null, "l", "r"]).toContain(o.ax);
      expect([null, "t", "b"]).toContain(o.ay);
      expect((o.ax === null) === (o.ay === null)).toBe(true);
      for (const s of [o.root.replace(/^:root\{|\}$/g, ""), o.box.replace(/^\.pip\{|\}$/g, "")]) expect(s).not.toMatch(/[}!]|url\(|;;/);
    }
    // inherited fields count as the object's (read like any property) but stay integers / known letters
    expect(c(evil[7]).box).toBe(".pip{--pip-w:999px;--pip-h:400px;}");
  });

  test("(5.0s) pipRiseCss, the same sink: an integer 0-4000 px rounded up to 8 px steps; anything else nothing", () => {
    const r = UI.pipRiseCss;
    expect([r(0), r(1), r(8), r(9), r(141), r(4000)]).toEqual([":root{--pip-rise:0px}", ":root{--pip-rise:8px}", ":root{--pip-rise:8px}", ":root{--pip-rise:16px}", ":root{--pip-rise:144px}", ":root{--pip-rise:4000px}"]);
    for (const v of [-1, 4001, 1.5, NaN, Infinity, "100", "1px}#app{display:none", null, undefined, {}, [8], { valueOf: () => 8 }]) expect([v, r(v)]).toEqual([v, ""]);
  });

  test("pipGeoPlace: the corner nearest the centre and the px from it; the exact middle is left / top; rounded, never below 0", () => {
    const v = { w: 1000, h: 800 };
    expect(UI.pipGeoPlace({ left: 10, top: 20, width: 100, height: 100 }, v)).toEqual({ x: 10, y: 20, ax: "l", ay: "t" });
    expect(UI.pipGeoPlace({ left: 800, top: 20, width: 100, height: 100 }, v)).toEqual({ x: 100, y: 20, ax: "r", ay: "t" });
    expect(UI.pipGeoPlace({ left: 10, top: 600, width: 100, height: 100 }, v)).toEqual({ x: 10, y: 100, ax: "l", ay: "b" });
    expect(UI.pipGeoPlace({ left: 800, top: 600, width: 100, height: 100 }, v)).toEqual({ x: 100, y: 100, ax: "r", ay: "b" });
    expect(UI.pipGeoPlace({ left: 450, top: 350, width: 100, height: 100 }, v)).toEqual({ x: 450, y: 350, ax: "l", ay: "t" });
    expect(UI.pipGeoPlace({ left: 10.6, top: 20.4, width: 100, height: 100 }, v)).toEqual({ x: 11, y: 20, ax: "l", ay: "t" });
    expect(UI.pipGeoPlace({ left: -50, top: -9, width: 100, height: 100 }, v)).toEqual({ x: 0, y: 0, ax: "l", ay: "t" });
    expect(UI.pipGeoPlace({ left: 950, top: 750, width: 100, height: 100 }, v)).toEqual({ x: 0, y: 0, ax: "r", ay: "b" });
  });

  test("pipGeoDrag: a move clamps under the top bar and keeps the stored size (from docked: the drawn one where capped)", () => {
    const d = (rect: object, geo: object, kind: string, dx: number, dy: number, view = VIEW) => UI.pipGeoDrag({ rect, geo }, kind, dx, dy, view);
    // docked at its default: a move floats it from the nearest corner
    expect(d(DOCKED, {}, "move", -100, -50)).toEqual({ w: 400, h: 600, x: 116, y: 66, ax: "r", ay: "b" });
    // clamped on all four sides: 8px from the screen's edges, 56px (the top bar + 8) from its top
    expect(d(DOCKED, {}, "move", -2000, 0)).toMatchObject({ x: 8, ax: "l" });
    expect(d(DOCKED, {}, "move", 2000, 0)).toMatchObject({ x: 8, ax: "r" });
    expect(d(DOCKED, {}, "move", 0, -2000)).toMatchObject({ y: 52, ay: "t" });
    expect(d(DOCKED, {}, "move", 0, 2000)).toMatchObject({ y: 8, ay: "b" });
    // from docked where the cap pressed it (drawn 480, stored 700): the drawn size is kept, so it does not jump
    expect(d({ left: 784, top: 284, width: 480, height: 600 }, { w: 700, h: 640 }, "move", -100, 0)).toMatchObject({ w: 480, h: 600 });
    // floating: the stored size stays whatever is drawn
    expect(d({ left: 100, top: 100, width: 480, height: 500 }, { w: 700, h: 500, x: 100, y: 100, ax: "l", ay: "t" }, "move", 10, 10)).toEqual({ w: 700, h: 500, x: 110, y: 110, ax: "l", ay: "t" });
  });

  test("pipGeoDrag: each of the eight edges moves only its sides; the minimum 320 x 360 (less on a small screen)", () => {
    const rect = { left: 400, top: 200, width: 400, height: 400 }, geo = { w: 400, h: 400, x: 400, y: 200, ax: "l", ay: "t" };
    // the drawn rect back from a floating geometry (not capped here: its stored size is what is drawn)
    const back = (g: any) => {
      const left = g.ax === "l" ? g.x : VIEW.w - g.x - g.w, top = g.ay === "t" ? g.y : VIEW.h - g.y - g.h;
      return [left, top, left + g.w, top + g.h];
    };
    for (const kind of ["n", "s", "e", "w", "ne", "nw", "se", "sw"]) {
      const g = UI.pipGeoDrag({ rect, geo }, kind, -30, -30, VIEW);
      const want = [400 - (kind.includes("w") ? 30 : 0), 200 - (kind.includes("n") ? 30 : 0), 800 - (kind.includes("e") ? 30 : 0), 600 - (kind.includes("s") ? 30 : 0)];
      expect([kind, back(g)]).toEqual([kind, want]);
      expect(Number.isInteger(g.w) && Number.isInteger(g.h)).toBe(true);
    }
    expect(UI.pipGeoDrag({ rect, geo }, "w", 500, 0, VIEW)).toMatchObject({ w: 320, h: 400 });
    expect(UI.pipGeoDrag({ rect, geo }, "e", -500, 0, VIEW)).toMatchObject({ w: 320, x: 400, ax: "l" });
    expect(UI.pipGeoDrag({ rect, geo }, "n", 0, 500, VIEW)).toMatchObject({ h: 360 });
    expect(UI.pipGeoDrag({ rect, geo }, "s", 0, -500, VIEW)).toMatchObject({ h: 360, y: 200, ay: "t" });
    // never past the screen's edges or above the top bar
    expect(UI.pipGeoDrag({ rect, geo }, "nw", -2000, -2000, VIEW)).toMatchObject({ w: 792, h: 548, x: 8, y: 52 });
    expect(UI.pipGeoDrag({ rect, geo }, "se", 2000, 2000, VIEW)).toMatchObject({ w: 872, h: 692 });
    // a screen narrower than 320 + 16 (or lower than 360 + 64): the minimum is what fits
    const small = { w: 300, h: 400 };
    expect(UI.pipGeoDrag({ rect: { left: 8, top: 56, width: 284, height: 336 }, geo: { w: 400, h: 600, x: 8, y: 56, ax: "l", ay: "t" } }, "nw", 500, 500, small)).toMatchObject({ w: 284, h: 340 });
  });

  test("pipGeoDrag: an axis the cap pressed keeps its stored size when widened; the axis not moved keeps its stored size; docked w / n / nw stays docked", () => {
    const capped = { left: 784, top: 284, width: 480, height: 600 };
    expect(UI.pipGeoDrag({ rect: capped, geo: { w: 700 } }, "w", -60, 0, VIEW)).toEqual({ w: 700, h: 600 });
    expect(UI.pipGeoDrag({ rect: capped, geo: { w: 700 } }, "w", 10, 0, VIEW)).toEqual({ w: 470, h: 600 });
    expect(UI.pipGeoDrag({ rect: capped, geo: { w: 500 } }, "w", -60, 0, VIEW)).toEqual({ w: 540, h: 600 }); // (widened past the stored size: the pointer's)
    expect(UI.pipGeoDrag({ rect: DOCKED, geo: {} }, "w", -60, 0, VIEW)).toEqual({ w: 460, h: 600 }); // (not capped: the pointer's)
    // the height capped (drawn 804, stored 900): a width drag leaves it at 900
    expect(UI.pipGeoDrag({ rect: { left: 864, top: 80, width: 400, height: 804 }, geo: { h: 900 } }, "w", -40, 0, VIEW)).toEqual({ w: 440, h: 900 });
    // the height's twin: the top strip up keeps the stored 900, down starts from the drawn 804
    expect(UI.pipGeoDrag({ rect: { left: 864, top: 80, width: 400, height: 804 }, geo: { h: 900 } }, "n", 0, -40, VIEW)).toEqual({ w: 400, h: 900 });
    expect(UI.pipGeoDrag({ rect: { left: 864, top: 80, width: 400, height: 804 }, geo: { h: 900 } }, "n", 0, 10, VIEW)).toEqual({ w: 400, h: 794 });
    // widening is the pointer's direction: a top already at (or above) the bar's line cannot rise, the stored size stays
    expect(UI.pipGeoDrag({ rect: { left: 864, top: 56, width: 400, height: 450 }, geo: { h: 700 } }, "n", 0, -20, VIEW)).toEqual({ w: 400, h: 700 });
    expect(UI.pipGeoDrag({ rect: { left: 864, top: 48, width: 400, height: 586 }, geo: {} }, "n", 0, -20, { w: 1366, h: 650 })).toEqual({ w: 400, h: 600 }); // (nothing stored: the default kept, not 578)
    expect(UI.pipGeoDrag({ rect: { left: 864, top: 48, width: 400, height: 586 }, geo: {} }, "n", 0, 10, { w: 1366, h: 650 })).toEqual({ w: 400, h: 576 }); // (narrowed: from the drawn top)
    for (const kind of ["w", "n", "nw"]) expect([kind, "ax" in UI.pipGeoDrag({ rect: DOCKED, geo: {} }, kind, -20, -20, VIEW)]).toEqual([kind, false]);
    for (const kind of ["e", "s", "se", "ne", "sw"]) expect([kind, UI.pipGeoDrag({ rect: DOCKED, geo: {} }, kind, -20, -20, VIEW).ax]).toEqual([kind, expect.stringMatching(/^[lr]$/)]);
  });

  test("pipGeoKey: arrows move the free edge (the table by corner), Shift+arrows move it, Home resets; anything else null", () => {
    const k = (key: string, o: object = {}) => ({ key, ...o });
    const E = (kind: string, dx: number, dy: number) => ({ kind, dx, dy });
    const table: [object, object[]][] = [
      [{}, [E("w", -20, 0), E("w", 20, 0), E("n", 0, -20), E("n", 0, 20)]],
      [{ ax: "r", ay: "b" }, [E("w", -20, 0), E("w", 20, 0), E("n", 0, -20), E("n", 0, 20)]],
      [{ ax: "l", ay: "b" }, [E("e", -20, 0), E("e", 20, 0), E("n", 0, -20), E("n", 0, 20)]],
      [{ ax: "r", ay: "t" }, [E("w", -20, 0), E("w", 20, 0), E("s", 0, -20), E("s", 0, 20)]],
    ];
    const arrows = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"];
    for (const [geo, want] of table) expect([geo, arrows.map((a) => UI.pipGeoKey(k(a), geo))]).toEqual([geo, want]);
    expect(arrows.map((a) => UI.pipGeoKey(k(a, { shiftKey: true }), {}))).toEqual([E("move", -20, 0), E("move", 20, 0), E("move", 0, -20), E("move", 0, 20)]);
    expect(UI.pipGeoKey(k("Home"), { w: 900 })).toBe("reset");
    expect(UI.pipGeoKey(k("ArrowUp"), null)).toEqual(E("n", 0, -20));
    for (const e of [k("Home", { shiftKey: true }), k("ArrowLeft", { altKey: true }), k("ArrowLeft", { ctrlKey: true }), k("ArrowUp", { metaKey: true }), k("ArrowUp", { isComposing: true }), k("ArrowUp", { keyCode: 229 }), k("End"), k("a"), k("Escape"), k("constructor"), k("__proto__"), null]) {
      expect([e, UI.pipGeoKey(e, {})]).toEqual([e, null]);
    }
  });
});

describe("css.d/pip.css: the window's geometry", () => {
  test("CSS: the docked rules gated on no corner, the floating clamps under the top bar, the minimum, the handles, the sheet untouched", () => {
    // the docked rules (from 1200px) gated on no corner: load-bearing, without the gate a floating window keeps them
    const W1200 = "@media (min-width: 1200px)";
    expect(pd("body.pip-window:not(.files-open):is(:not([data-pip-ax]), .pip-hold) .main > :is(.find-bar, .log, .empty, .composer-wrap)", W1200)).toEqual({ "padding-right": "calc(min(var(--pip-pw, 400px), var(--pip-max)) + var(--s-4) + var(--s-3))" });
    expect(pd("body.pip-window:not(.files-open):not([data-pip-ax]) .pip[data-form=window]", W1200)).toEqual({ bottom: "var(--s-4)", height: "min(var(--pip-h, 600px), calc(100vh - 2 * var(--s-6)))" });
    expect(sels().filter((s) => s.startsWith("body.pip-window:not(.files-open) .main >") || s.startsWith("body.pip-window:not(.files-open) .pip[data-form=window]"))).toEqual([]);
    for (const [sel, want] of [
      ["body.pip-window[data-pip-ax] .pip[data-form=window]", { "--pip-fw": "min(var(--pip-w, 400px), calc(100vw - 2 * var(--s-2)))", "--pip-fh": "min(var(--pip-h, 600px), calc(100vh - var(--top-h) - 2 * var(--s-2)))", width: "var(--pip-fw)", height: "var(--pip-fh)" }],
      ["body.pip-window[data-pip-ax=l] .pip[data-form=window]", { right: "auto", left: "clamp(var(--s-2), var(--pip-x, 0px), calc(100vw - var(--s-2) - var(--pip-fw)))" }],
      ["body.pip-window[data-pip-ax=r] .pip[data-form=window]", { left: "auto", right: "clamp(var(--s-2), var(--pip-x, 0px), calc(100vw - var(--s-2) - var(--pip-fw)))" }],
      ["body.pip-window[data-pip-ay=t] .pip[data-form=window]", { bottom: "auto", top: "clamp(calc(var(--top-h) + var(--s-2)), var(--pip-y, 0px), calc(100vh - var(--s-2) - var(--pip-fh)))" }],
      ["body.pip-window[data-pip-ay=b] .pip[data-form=window]", { top: "auto", bottom: "clamp(var(--s-2), var(--pip-y, 0px), calc(100vh - var(--top-h) - var(--s-2) - var(--pip-fh)))" }],
      [".pip[data-form=window]", { "min-width": "min(320px, calc(100vw - 2 * var(--s-2)))", "min-height": "min(160px, calc(100vh - var(--top-h) - 2 * var(--s-2)))" }],
      ["body:not([data-pip-ax]) .pip-edge:is([data-edge=s], [data-edge=e], [data-edge=ne], [data-edge=se], [data-edge=sw])", { display: "none" }],
      ["body:not([data-pip-ax]) .pip-dock", { display: "none" }],
      [".pip[data-form=sheet] :is(.pip-grip, .pip-edge, .pip-dock)", { display: "none" }],
      ["body.pip-dragging", { "user-select": "none", "-webkit-user-select": "none" }],
      [".pip[data-form=window] .pip-head", { cursor: "grab", "touch-action": "none" }],
    ] as const) expect([sel, pd(sel)]).toMatchObject([sel, want]);
    for (const e of ["n", "s", "e", "w", "ne", "sw", "se"]) expect([e, pd(`.pip-edge[data-edge=${e}]`)?.cursor]).toEqual([e, expect.stringMatching(/-resize$/)]);
    // 3.4n's steps gone; the stored values only in the window form (no sheet rule reads them)
    expect(sels().filter((s) => /body\[data-pip-[wh]=/.test(s))).toEqual([]);
    for (const r of cssRules(PIP).filter((r) => r.sels.some((s) => s.includes("[data-form=sheet]")))) expect([r.sels, /--pip-|data-pip-a/.test(r.sels.join() + JSON.stringify(r.decls))]).toEqual([r.sels, false]);
  });
});
