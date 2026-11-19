// The PiP window's geometry (Stage 3.6b, D126; amends D110's 3.4n steps): lib.d/pip.js PIP_GEO, pipGeoRead (3.4n's
// piayn.pip.size migrated), pipGeoText, pipGeoCss (the stylesheet sink, checked against adversarial input), pipGeoPlace,
// pipGeoDrag (moves, the eight edges, minimum sizes, the capped-axis rule, docked vs floating), pipGeoKey; the lint over
// every served file that only app.d/pip.js pipGeoSheet touches adopted / constructable stylesheets; app.d/pip.js's wiring (the head,
// the edge strips, the grip, #pip-dock, Esc, closePip, the storage event); css.d/pip.css (the docked rules' gate, the
// floating clamps, the handles); and the geometry functions run on a fake DOM (drags, thresholds, the sheet ignored, Esc
// cancelling, double clicks, another tab, Home). Browser-less (tests/e2e.d/pip.ts drives the window in Chrome).
// Run: bun test tests/ui-pip-window.test.ts
import { describe, expect, test } from "bun:test";
import { appSource, cssSource, fnBody, loadLib, publicSource, uiSources } from "./helpers/source.ts";

const UI = loadLib();
const app = appSource();
const frag = publicSource("app.d/pip.js");
const pcss = publicSource("css.d/pip.css");
const VIEW = { w: 1280, h: 900 };
/** The docked window's rect at 1280 x 900 (bottom-right, 16px in, 400 x 600). */
const DOCKED = { left: 864, top: 284, width: 400, height: 600 };
/** app.d/pip.js's geometry functions (the fake DOM below runs them). */
const geoFns = ["pipGeoApply", "pipGeoSave", "pipGeoSet", "pipGeoFrame", "pipGeoDown", "pipGeoMove", "pipGeoEnd", "pipGeoStop", "pipGeoCancel", "pipGeoKeyDown", "pipGeoDbl", "pipGeoDock", "pipGeoSync"];

describe("lib.d/pip.js: the window's geometry", () => {
  test("PIP_GEO; its top bar is app.css's", () => {
    expect(UI.PIP_GEO).toEqual({ minW: 320, minH: 360, defW: 400, defH: 600, max: 8192, gap: 8, topbar: 48, key: 20, slop: 4, dockSlop: 24 });
    expect(Object.isFrozen(UI.PIP_GEO)).toBe(true);
    expect(cssSource()).toContain(`--topbar:${UI.PIP_GEO.topbar}px`);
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
    expect(d(DOCKED, {}, "move", 0, -2000)).toMatchObject({ y: 56, ay: "t" });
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
    expect(UI.pipGeoDrag({ rect, geo }, "nw", -2000, -2000, VIEW)).toMatchObject({ w: 792, h: 544, x: 8, y: 56 });
    expect(UI.pipGeoDrag({ rect, geo }, "se", 2000, 2000, VIEW)).toMatchObject({ w: 872, h: 692 });
    // a screen narrower than 320 + 16 (or lower than 360 + 64): the minimum is what fits
    const small = { w: 300, h: 400 };
    expect(UI.pipGeoDrag({ rect: { left: 8, top: 56, width: 284, height: 336 }, geo: { w: 400, h: 600, x: 8, y: 56, ax: "l", ay: "t" } }, "nw", 500, 500, small)).toMatchObject({ w: 284, h: 336 });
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

describe("app.d/pip.js and css.d/pip.css: the window's geometry", () => {
  test("the stylesheet sink: adopted / constructable stylesheets only in pipGeoSheet, written only by pipGeoApply with pipGeoCss's text", () => {
    const sheet = fnBody(app, "pipGeoSheet");
    expect(app.split("function pipGeoSheet(").length).toBe(2);
    // every served file (each script with its fragments, the dictionaries, the stylesheet, the markup; comments too) but
    // that one function and the System view's dssSheet (Stage 4.2d; its own checks: tests/ui-design-system.test.ts): none
    // of the sink's names
    const sink = /adoptedStyleSheets|replaceSync|insertRule|deleteRule|CSSStyleSheet/;
    const served = uiSources();
    const dss = fnBody(app, "dssSheet");
    expect(served.map((f) => f.name)).toEqual(expect.arrayContaining(["app.js", "lib.js", "app.css", "index.html"]));
    for (const { name, src } of served) expect([name, sink.test(name === "app.js" ? src.replace(sheet, "").replace(dss, "") : src)]).toEqual([name, false]);
    expect(sink.test("root.PiaynLib.evil = () => { const s = new CSSStyleSheet(); }")).toBe(true); // (the check sees a planted one)
    expect(sheet).toContain("document.adoptedStyleSheets = [...document.adoptedStyleSheets, root, box];"); // (appended: another adopted sheet stays)
    expect(sheet).toContain("return { root: (text) => root.replaceSync(text), box: (text) => box.replaceSync(text) };");
    expect(sheet).toContain("return { root: () => {}, box: () => {} };"); // (no other way in when they are missing)
    expect(sheet.split("replaceSync(").length).toBe(3);
    // the writers: made once, called only in pipGeoApply, with pipGeoCss's text
    const apply = fnBody(frag, "pipGeoApply");
    expect(frag).toMatch(/^const pipGeoWrite = pipGeoSheet\(\);$/m);
    expect(app.split("pipGeoSheet(").length).toBe(3); // (its declaration and that one call)
    // (in every served file: a later script could reach app.js's top-level const)
    const writes = served.reduce((n, f) => n + f.src.split("pipGeoWrite").length - 1, 0);
    expect(writes).toBe(apply.split("pipGeoWrite").length - 1 + 1);
    expect(apply).toContain("const css = pipGeoCss(pipGeoLive), b = document.body.dataset;");
    expect(apply).toContain("pipGeoWrite.box(css.box);");
    expect(apply).toContain("if (commit) pipGeoWrite.root(pipGeoCss(pipGeoRest).root + pipRiseCss(pipRise));"); // (Stage 5.0s: the composer's lift with the room)
    expect(apply.split("pipGeoWrite.").length).toBe(3);
    // <body>'s corner only from pipGeoCss's checked letters
    expect(apply).toContain("if (css.ax) { b.pipAx = css.ax; b.pipAy = css.ay; } else { delete b.pipAx; delete b.pipAy; }");
  });

  test("wiring: the handles delegated on the panel, the grip's keys, #pip-dock, the edge strips, Esc, the texts, closePip, the top level", () => {
    const build = fnBody(frag, "pipBuild");
    for (const line of [
      'box.addEventListener("pointerdown", pipGeoDown);',
      'box.addEventListener("pointermove", pipGeoMove);',
      'for (const type of ["pointerup", "lostpointercapture"]) box.addEventListener(type, (e) => { if (pipGeoGrab && e.pointerId === pipGeoGrab.id) pipGeoStop(); });',
      'box.addEventListener("pointercancel", (e) => { if (pipGeoGrab && e.pointerId === pipGeoGrab.id) pipGeoCancel(); });',
      'box.addEventListener("dblclick", pipGeoDbl);',
      'grip.addEventListener("keydown", pipGeoKeyDown);',
      "dock.onclick = () => { pipGeoDock(); grip.focus(); }; // (docked hides the button: the focus stays in the panel, on the grip)",
      'if (e.key === "Escape" && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); e.stopPropagation(); if (pipGeoGrab) pipGeoCancel(); else if (pipModelOpen) pipModelClose(true); else closePip(true); }',
      "box.append(head, log, err, atts, form, foot, menu, ...edges, grip);",
      'const edges = ["n", "s", "e", "w", "ne", "se", "sw"].map((k) => { const s = el("span", "pip-edge"); s.dataset.edge = k; s.setAttribute("aria-hidden", "true"); return s; });',
      'grip.setAttribute("aria-keyshortcuts", "ArrowLeft ArrowRight ArrowUp ArrowDown Shift+ArrowLeft Shift+ArrowRight Shift+ArrowUp Shift+ArrowDown Home");',
      'const dock = btn("pip-dock", "home"), fresh = btn("pip-fresh", "rotate-ccw"), close = btn("pip-close", "x");',
      'dock.classList.add("pip-dock");',
      'head.append(icon("message", "pip-icon"), title, state, dock, fresh, close);',
    ]) expect([line, build.includes(line)]).toEqual([line, true]);
    // the grip and the strips: no listener of their own for a pointer (the box's delegate), the grip none of 3.4n's
    expect(build).not.toMatch(/grip\.addEventListener\("(pointer|dblclick)/);
    const texts = fnBody(frag, "pipTexts");
    for (const line of ['d.grip.setAttribute("aria-label", t("pip.resize"));', 'd.grip.title = t("pip.resizeHelp");', 'label(d.dock, "pip.dock");']) expect([line, texts.includes(line)]).toEqual([line, true]);
    expect(fnBody(frag, "closePip")).toContain("pipGeoCancel();");
    expect(frag).toMatch(/^pipGeoApply\(true\);$/m);
    expect(frag).toMatch(/^onViewportResize\(pipGeoStop\);/m); // (Stage 4.8g: a resize that changed the size; see the test below)
    expect(frag).not.toMatch(/addEventListener\("resize"/);
    expect(frag).toMatch(/^addEventListener\("storage", pipGeoSync\);/m);
    expect(frag).toMatch(/^let pipGeoRest = pipGeoRead\(pipGet\("local", PIP_GEO_KEY\), pipGet\("local", "piayn\.pip\.size"\)\);$/m);
    // 3.4n's key migrated once: the new key from it unless there is one, the old one removed
    expect(frag).toContain('if (pipGet("local", "piayn.pip.size") !== null) {');
    expect(frag).toContain('  if (pipGet("local", PIP_GEO_KEY) === null) pipGeoSave();\n  pipPut("local", "piayn.pip.size", null);\n}');
    expect(frag).toMatch(/^const PIP_GEO_KEY = "piayn\.pip\.geo";$/m);
  });

  test("the geometry functions: storage only through pipGet / pipPut, no inline style, the drawn rect read on a press or a key only, the pointer captured by the pressed handle", () => {
    for (const fn of geoFns) {
      const body = fnBody(frag, fn);
      expect([fn, /localStorage|sessionStorage|\.style\b|setProperty|cssText|insertAdjacent|innerHTML/.test(body)]).toEqual([fn, false]);
      expect([fn, /\bbuttons\b/.test(body)]).toEqual([fn, false]); // (CDP moves carry no buttons: the capture marks the drag)
      expect([fn, body.includes("getBoundingClientRect")]).toEqual([fn, fn === "pipGeoDown" || fn === "pipGeoKeyDown"]);
    }
    // (and the composer's top in pipRiseMeasure, Stage 5.0s: never the window's)
    expect(frag.split("getBoundingClientRect").length - 1).toBe(3);
    expect(fnBody(frag, "pipRiseMeasure")).toContain('document.querySelector(".main > .composer-wrap")');
    expect(fnBody(frag, "pipRiseMeasure")).toContain("Math.ceil(innerHeight - w.getBoundingClientRect().top)");
    expect(fnBody(frag, "pipGeoDown")).toContain("try { node.setPointerCapture(e.pointerId); } catch {}");
    expect(frag).not.toMatch(/box\.setPointerCapture|pipDom\.box\.setPointerCapture/); // (a capture on the box sends click and dblclick to the box: no reset fires)
    for (const fn of ["pipGeoStop", "pipGeoCancel"]) expect([fn, fnBody(frag, fn).includes("const g = pipGeoGrab;\n  if (!g) return;\n  pipGeoGrab = null;")]).toEqual([fn, true]);
    for (const fn of ["pipGeoDown", "pipGeoKeyDown", "pipGeoDbl", "pipGeoDock"]) expect([fn, /if \((?:e\.button !== 0 \|\| )?!pipShown \|\| pipShown\.sheet\b/.test(fnBody(frag, fn))]).toEqual([fn, true]);
    // 3.4n's names gone from the served script and stylesheet
    for (const old of ["PIP_SIZE", "pipSize", "pipGrip", "pip-resizing", "data-pip-w", "pipW"]) {
      expect([old, app.includes(old), cssSource().includes(old)]).toEqual([old, false, false]);
    }
  });

  test("CSS: the docked rules gated on no corner, the floating clamps under the top bar, the minimum, the handles, the sheet untouched", () => {
    expect(pcss).toContain("body.pip-window:not(.files-open):is(:not([data-pip-ax]), .pip-hold) .main > :is(.find-bar, .log, .empty, .composer-wrap){ padding-right:calc(min(var(--pip-pw, 400px), var(--pip-max)) + var(--s-4) + var(--s-3)); }");
    expect(pcss).toContain("body.pip-window:not(.files-open):not([data-pip-ax]) .pip[data-form=window]{ bottom:var(--s-4); height:min(var(--pip-h, 600px), calc(100vh - 2 * var(--s-6))); }");
    expect(pcss).not.toContain("body.pip-window:not(.files-open) .main >");
    expect(pcss).not.toContain("body.pip-window:not(.files-open) .pip[data-form=window]");
    expect(pcss).toContain("load-bearing"); // (the gate's reason, in its comment)
    for (const rule of [
      "body.pip-window[data-pip-ax] .pip[data-form=window]{ --pip-fw:min(var(--pip-w, 400px), calc(100vw - 2 * var(--s-2)));\n  --pip-fh:min(var(--pip-h, 600px), calc(100vh - var(--topbar) - 2 * var(--s-2))); width:var(--pip-fw); height:var(--pip-fh); }",
      "body.pip-window[data-pip-ax=l] .pip[data-form=window]{ right:auto; left:clamp(var(--s-2), var(--pip-x, 0px), calc(100vw - var(--s-2) - var(--pip-fw))); }",
      "body.pip-window[data-pip-ax=r] .pip[data-form=window]{ left:auto; right:clamp(var(--s-2), var(--pip-x, 0px), calc(100vw - var(--s-2) - var(--pip-fw))); }",
      "body.pip-window[data-pip-ay=t] .pip[data-form=window]{ bottom:auto; top:clamp(calc(var(--topbar) + var(--s-2)), var(--pip-y, 0px), calc(100vh - var(--s-2) - var(--pip-fh))); }",
      "body.pip-window[data-pip-ay=b] .pip[data-form=window]{ top:auto; bottom:clamp(var(--s-2), var(--pip-y, 0px), calc(100vh - var(--topbar) - var(--s-2) - var(--pip-fh))); }",
      ".pip[data-form=window]{ min-width:min(320px, calc(100vw - 2 * var(--s-2))); min-height:min(160px, calc(100vh - var(--topbar) - 2 * var(--s-2))); }",
      "body:not([data-pip-ax]) .pip-edge:is([data-edge=s], [data-edge=e], [data-edge=ne], [data-edge=se], [data-edge=sw]){ display:none; }",
      "body:not([data-pip-ax]) .pip-dock{ display:none; }",
      ".pip[data-form=sheet] :is(.pip-grip, .pip-edge, .pip-dock){ display:none; }",
      "body.pip-dragging{ user-select:none; -webkit-user-select:none; }",
      ".pip[data-form=window] .pip-head{ cursor:grab; touch-action:none;",
    ]) expect([rule, pcss.includes(rule)]).toEqual([rule, true]);
    for (const e of ["n", "s", "e", "w", "ne", "sw", "se"]) expect(pcss).toContain(`.pip-edge[data-edge=${e}]{`);
    // 3.4n's steps gone; the stored values only in the window form (no sheet rule reads them)
    expect(pcss).not.toMatch(/body\[data-pip-[wh]=/);
    for (const rule of pcss.split("}").filter((r) => r.includes("[data-form=sheet]"))) expect([rule, /--pip-|data-pip-a/.test(rule)]).toEqual([rule, false]);
  });
});

describe("the geometry on a fake DOM", () => {
  /** A node with classes, a parent, closest() over ".class" / tag selectors, pointer capture that fires lostpointercapture on release. */
  class Node {
    cls: Set<string>;
    dataset: Record<string, string> = {};
    caps = new Set<number>();
    constructor(public tag: string, cls: string, public parent: Node | null = null) { this.cls = new Set(cls.split(" ").filter(Boolean)); }
    get classList() { return { contains: (c: string) => this.cls.has(c), add: (...c: string[]) => c.forEach((x) => this.cls.add(x)), remove: (...c: string[]) => c.forEach((x) => this.cls.delete(x)) }; }
    closest(sel: string): Node | null {
      const parts = sel.split(",").map((s) => s.trim());
      for (let n: Node | null = this; n; n = n.parent) if (parts.some((p) => (p.startsWith(".") ? n!.cls.has(p.slice(1)) : n!.tag === p))) return n;
      return null;
    }
    contains(x: Node | null): boolean { for (let n = x; n; n = n.parent) if (n === this) return true; return false; }
    setPointerCapture(id: number) { this.caps.add(id); world.log.push(`capture ${this.tag}.${[...this.cls].join(".")}`); }
    hasPointerCapture(id: number) { return this.caps.has(id); }
    releasePointerCapture(id: number) { this.caps.delete(id); world.log.push("release"); world.lost({ pointerId: id }); }
    focus() { world.doc.activeElement = this; }
  }
  const world: any = { log: [] };
  const handler = /box\.addEventListener\(type, (\(e\) => \{ if \(pipGeoGrab && e\.pointerId === pipGeoGrab\.id\) pipGeoStop\(\); \})\);/.exec(fnBody(frag, "pipBuild"))![1];

  function harness() {
    const body = new Node("body", "");
    const doc = { body, activeElement: body as Node };
    const box = new Node("aside", "pip", body), head = new Node("div", "pip-head", box), title = new Node("h2", "pip-title", head);
    const fresh = new Node("button", "icon-btn", head), grip = new Node("button", "pip-grip", box), text = new Node("textarea", "pip-text", box);
    const edge = (k: string) => { const n = new Node("span", "pip-edge", box); n.dataset.edge = k; return n; };
    const edges = Object.fromEntries(["n", "s", "e", "w", "ne", "se", "sw"].map((k) => [k, edge(k)]));
    let rect = { ...DOCKED };
    (box as any).getBoundingClientRect = () => rect;
    const store = new Map<string, string>(), puts: [string, string | null][] = [], roots: string[] = [], boxes: string[] = [], frames: (() => void)[] = [];
    const pipGet = (_k: string, key: string) => store.get(key) ?? null;
    const pipPut = (_k: string, key: string, v: string | null) => { puts.push([key, v]); if (v === null) store.delete(key); else store.set(key, v); };
    world.doc = doc;
    world.log = [];
    const h = new Function("PIP_GEO", "pipGeoRead", "pipGeoText", "pipGeoCss", "pipRiseCss", "pipGeoDrag", "pipGeoKey", "document", "pipDom", "pipGet", "pipPut", "pipGeoWrite", "innerWidth", "innerHeight", "requestAnimationFrame", "cancelAnimationFrame",
      `"use strict";\nconst PIP_GEO_KEY = "piayn.pip.geo";\nlet pipShown = { sheet: false }, pipGeoRest = {}, pipGeoLive = pipGeoRest, pipGeoGrab = null, pipGeoQueued = 0, pipRise = null;\n${geoFns.map((n) => `${fnBody(frag, n)}\n}\n`).join("")}` +
      `const up = ${handler};\nreturn { up, pipGeoDown, pipGeoMove, pipGeoStop, pipGeoCancel, pipGeoKeyDown, pipGeoDbl, pipGeoDock, pipGeoSync, set(g) { pipGeoRest = pipGeoLive = g; }, get rest() { return pipGeoRest; }, get live() { return pipGeoLive; }, get grab() { return pipGeoGrab; }, sheet(s) { pipShown = s ? { sheet: true } : { sheet: false }; } };`)(
      UI.PIP_GEO, UI.pipGeoRead, UI.pipGeoText, UI.pipGeoCss, UI.pipRiseCss, UI.pipGeoDrag, UI.pipGeoKey, doc, { box, text, grip }, pipGet, pipPut,
      { root: (t: string) => roots.push(t), box: (t: string) => boxes.push(t) }, VIEW.w, VIEW.h,
      (f: () => void) => (frames.push(f), frames.length), () => { frames.length = 0; });
    world.lost = (e: object) => h.up(e);
    const flush = () => frames.splice(0).forEach((f) => f());
    let prevented = 0;
    const ev = (target: Node, x: number, y: number, o: object = {}) => ({ button: 0, pointerId: 1, clientX: x, clientY: y, target, preventDefault: () => { prevented++; }, ...o });
    const key = (k: string, o: object = {}) => ({ key: k, preventDefault: () => { prevented++; }, ...o });
    return { h, body, doc, box, head, title, fresh, grip, text, edges, store, puts, roots, boxes, frames, flush, ev, key, setRect: (r: typeof rect) => { rect = r; }, get prevented() { return prevented; } };
  }

  test("a) the head moves it: past 24px from docked it floats, the column's room kept while dragging (no :root write), one sheet write per frame; saved on release", () => {
    const w = harness(), { h, body } = w;
    h.pipGeoDown(w.ev(w.title, 900, 300));
    expect(h.grab).toMatchObject({ kind: "move", docked: true, moved: false });
    expect(world.log).toEqual(["capture div.pip-head"]); // (the pressed handle, not the box)
    expect(w.doc.activeElement).toBe(w.text); // (an Esc during the drag reaches the panel)
    h.pipGeoMove(w.ev(w.title, 910, 300)); // (10px: under the docked threshold)
    expect([body.cls.has("pip-dragging"), w.frames.length]).toEqual([false, 0]);
    const [r0, b0] = [w.roots.length, w.boxes.length];
    h.pipGeoMove(w.ev(w.title, 850, 270));
    h.pipGeoMove(w.ev(w.title, 820, 260));
    h.pipGeoMove(w.ev(w.title, 800, 250));
    expect([body.cls.has("pip-dragging"), body.cls.has("pip-hold"), body.dataset.pipDrag]).toEqual([true, true, "move"]);
    expect(w.boxes.length).toBe(b0); // (nothing written before the frame)
    w.flush();
    expect(w.boxes.length).toBe(b0 + 1); // (three moves, one write)
    expect(w.boxes.at(-1)).toBe(".pip{--pip-w:400px;--pip-h:600px;--pip-x:116px;--pip-y:66px;}");
    expect([body.dataset.pipAx, body.dataset.pipAy]).toEqual(["r", "b"]);
    expect(w.roots.length).toBe(r0); // (the main column's room is not written while dragging)
    expect(w.store.get("piayn.pip.geo")).toBeUndefined();
    h.up({ pointerId: 1 });
    expect(h.grab).toBeNull();
    expect(w.roots.length).toBe(r0 + 1);
    expect(w.store.get("piayn.pip.geo")).toBe('{"x":116,"y":66,"ax":"r","ay":"b"}');
    expect([body.cls.has("pip-dragging"), body.cls.has("pip-hold"), body.dataset.pipDrag]).toEqual([false, false, undefined]);
    expect(world.log.at(-1)).toBe("release");
    expect(w.head.caps.size).toBe(0);
  });

  test("b) a press on a head button or another pointer's events: no drag", () => {
    const w = harness(), { h } = w;
    h.pipGeoDown(w.ev(w.fresh, 900, 300));
    expect([h.grab, w.prevented, world.log]).toEqual([null, 0, []]);
    h.pipGeoDown(w.ev(w.title, 900, 300, { button: 2 }));
    expect(h.grab).toBeNull();
    h.pipGeoDown(w.ev(w.title, 900, 300));
    h.pipGeoMove(w.ev(w.title, 500, 100, { pointerId: 2 }));
    h.up({ pointerId: 2 });
    expect(h.grab).toMatchObject({ moved: false });
    h.up({ pointerId: 1 });
    expect([h.grab, w.puts]).toEqual([null, []]);
  });

  test("c) docked: the left strip resizes it in place (still docked, the width stored)", () => {
    const w = harness(), { h, body } = w;
    h.pipGeoDown(w.ev(w.edges.w!, 866, 500));
    expect(h.grab).toMatchObject({ kind: "w" });
    h.pipGeoMove(w.ev(w.edges.w!, 806, 500));
    expect([body.cls.has("pip-dragging"), body.cls.has("pip-hold"), body.dataset.pipDrag]).toEqual([true, true, "w"]);
    h.up({ pointerId: 1 });
    expect([body.dataset.pipAx, w.store.get("piayn.pip.geo"), w.roots.at(-1)]).toEqual([undefined, '{"w":460}', ":root{--pip-pw:460px}"]);
  });

  test("d) under the thresholds (20px moving a docked window, 3px resizing): nothing stored, nothing drawn differently; past the resize one (6px) it resizes", () => {
    const w = harness(), { h } = w;
    const first = w.boxes.length ? w.boxes.at(-1) : "";
    h.pipGeoDown(w.ev(w.title, 900, 300));
    h.pipGeoMove(w.ev(w.title, 880, 300));
    h.up({ pointerId: 1 });
    h.pipGeoDown(w.ev(w.edges.n!, 1000, 285));
    h.pipGeoMove(w.ev(w.edges.n!, 1000, 282));
    h.up({ pointerId: 1 });
    expect([w.puts, w.frames.length, w.boxes.length ? w.boxes.at(-1) : ""]).toEqual([[], 0, first]);
    expect(w.body.cls.has("pip-dragging")).toBe(false);
    // 6px on a docked window's top strip: the 4px resize threshold, not the 24px one of a docked move
    h.pipGeoDown(w.ev(w.edges.n!, 1000, 285));
    h.pipGeoMove(w.ev(w.edges.n!, 1000, 279));
    expect(w.body.cls.has("pip-dragging")).toBe(true);
    h.up({ pointerId: 1 });
    expect(w.store.get("piayn.pip.geo")).toBe('{"h":606}');
  });

  test("d2) a floating window: the head moves it past 4px (not 24px), and the main column's room is not held (no pip-hold)", () => {
    const w = harness(), { h, body } = w;
    h.set({ w: 400, h: 600, x: 100, y: 100, ax: "l", ay: "t" });
    w.setRect({ left: 100, top: 100, width: 400, height: 600 });
    h.pipGeoDown(w.ev(w.title, 300, 110));
    expect(h.grab).toMatchObject({ kind: "move", docked: false });
    h.pipGeoMove(w.ev(w.title, 306, 110));
    expect([body.cls.has("pip-dragging"), body.cls.has("pip-hold"), body.dataset.pipDrag]).toEqual([true, false, "move"]);
    h.up({ pointerId: 1 });
    expect(w.store.get("piayn.pip.geo")).toBe('{"x":106,"y":100,"ax":"l","ay":"t"}');
    expect([body.cls.has("pip-dragging"), body.cls.has("pip-hold")]).toEqual([false, false]);
  });

  test("e) the phone's sheet: presses, double clicks and keys do nothing", () => {
    const w = harness(), { h } = w;
    h.set({ w: 500, x: 10, y: 10, ax: "l", ay: "t" });
    h.sheet(true);
    h.pipGeoDown(w.ev(w.title, 100, 100));
    h.pipGeoDbl({ target: w.title });
    h.pipGeoDbl({ target: w.grip });
    h.pipGeoDock();
    h.pipGeoKeyDown(w.key("Home"));
    h.pipGeoKeyDown(w.key("ArrowLeft"));
    expect([h.grab, w.puts, w.prevented, w.roots, w.boxes]).toEqual([null, [], 0, [], []]);
    expect(h.rest).toEqual({ w: 500, x: 10, y: 10, ax: "l", ay: "t" });
  });

  test("f) Esc during a drag (pipGeoCancel): back where it was, nothing stored, the pointer let go, the marks gone", () => {
    const w = harness(), { h, body } = w;
    h.pipGeoDown(w.ev(w.title, 900, 300));
    h.pipGeoMove(w.ev(w.title, 700, 200));
    w.flush();
    expect(body.dataset.pipAx).toBe("r");
    h.pipGeoCancel();
    expect([h.grab, w.puts, h.live === h.rest, body.dataset.pipAx, body.cls.has("pip-dragging"), body.cls.has("pip-hold"), w.head.caps.size, w.frames.length]).toEqual([null, [], true, undefined, false, false, 0, 0]);
    expect(w.boxes.at(-1)).toBe("");
    h.up({ pointerId: 1 }); // (the release after it: nothing more)
    expect(w.puts).toEqual([]);
  });

  test("g) double clicks: the grip gives the default size (the place kept), the head puts it back docked (the size kept), as #pip-dock", () => {
    const w = harness(), { h } = w;
    h.set({ w: 520, h: 640, x: 100, y: 40, ax: "r", ay: "b" });
    h.pipGeoDbl({ target: w.grip });
    expect([h.rest, w.store.get("piayn.pip.geo")]).toEqual([{ x: 100, y: 40, ax: "r", ay: "b" }, '{"x":100,"y":40,"ax":"r","ay":"b"}']);
    h.set({ w: 520, h: 640, x: 100, y: 40, ax: "r", ay: "b" });
    h.pipGeoDbl({ target: w.title });
    expect([h.rest, w.store.get("piayn.pip.geo"), w.body.dataset.pipAx]).toEqual([{ w: 520, h: 640 }, '{"w":520,"h":640}', undefined]);
    h.set({ w: 520, x: 100, y: 40, ax: "l", ay: "t" });
    h.pipGeoDbl({ target: w.fresh }); // (a head button: nothing)
    expect(h.rest).toMatchObject({ ax: "l" });
    h.pipGeoDock();
    expect([h.rest, w.store.get("piayn.pip.geo")]).toEqual([{ w: 520 }, '{"w":520}']);
    h.set({});
    h.pipGeoDbl({ target: w.grip });
    expect([h.rest, w.store.has("piayn.pip.geo")]).toEqual([{}, false]);
  });

  test("h) the release inside pipGeoStop fires lostpointercapture: still saved once", () => {
    const w = harness(), { h } = w;
    h.pipGeoDown(w.ev(w.grip, 866, 286));
    expect(world.log).toEqual(["capture button.pip-grip"]);
    expect(w.doc.activeElement).toBe(w.grip);
    h.pipGeoMove(w.ev(w.grip, 846, 266));
    h.up({ pointerId: 1 });
    expect(w.puts).toEqual([["piayn.pip.geo", '{"w":420,"h":620}']]);
    expect(world.log).toEqual(["capture button.pip-grip", "release"]);
  });

  test("i) another tab (the storage event): its key or a clear read again; other keys and a held handle ignore it", () => {
    const w = harness(), { h, body } = w;
    w.store.set("piayn.pip.geo", '{"w":500,"h":500,"x":40,"y":80,"ax":"l","ay":"t"}');
    h.pipGeoSync({ key: "piayn.pip.draft" });
    expect(h.rest).toEqual({});
    h.pipGeoSync({ key: "piayn.pip.geo" });
    expect([h.rest, body.dataset.pipAx, w.boxes.at(-1), w.roots.at(-1)]).toEqual([{ w: 500, h: 500, x: 40, y: 80, ax: "l", ay: "t" }, "l", ".pip{--pip-w:500px;--pip-h:500px;--pip-x:40px;--pip-y:80px;}", ":root{--pip-pw:500px}"]);
    expect(w.puts).toEqual([]); // (not written back)
    w.store.clear();
    h.pipGeoDown(w.ev(w.title, 100, 100));
    h.pipGeoSync({ key: null });
    expect(h.rest).toMatchObject({ ax: "l" }); // (held: this tab's commit wins)
    h.pipGeoCancel();
    h.pipGeoSync({ key: null });
    expect([h.rest, body.dataset.pipAx]).toEqual([{}, undefined]);
  });

  test("j) the grip's keys: an arrow resizes from the drawn rect and stores it, Shift+arrow floats it, Home clears it all; Esc and others pass", () => {
    const w = harness(), { h } = w;
    h.pipGeoKeyDown(w.key("ArrowLeft"));
    expect(w.store.get("piayn.pip.geo")).toBe('{"w":420}');
    w.setRect({ left: 844, top: 284, width: 420, height: 600 });
    h.pipGeoKeyDown(w.key("ArrowUp"));
    expect([w.store.get("piayn.pip.geo"), w.body.dataset.pipAx]).toEqual(['{"w":420,"h":620}', undefined]);
    w.setRect({ left: 844, top: 264, width: 420, height: 620 });
    h.pipGeoKeyDown(w.key("ArrowUp", { shiftKey: true }));
    expect([h.rest, w.body.dataset.pipAx, w.body.dataset.pipAy]).toEqual([{ w: 420, h: 620, x: 16, y: 36, ax: "r", ay: "b" }, "r", "b"]);
    const before = w.prevented;
    h.pipGeoKeyDown(w.key("Escape"));
    h.pipGeoKeyDown(w.key("ArrowLeft", { altKey: true }));
    expect(w.prevented).toBe(before); // (not taken: Esc closes the panel, Alt+Left is the browser's Back)
    h.pipGeoKeyDown(w.key("Home"));
    expect([w.store.has("piayn.pip.geo"), h.rest, w.boxes.at(-1), w.roots.at(-1), w.body.dataset.pipAx]).toEqual([false, {}, "", "", undefined]);
  });
});

describe("Stage 4.8g: a drag ends on a resize that changed the window's size only", () => {
  test("the top-level resize registration, as served, with app.js's onViewportResize: a same-size resize leaves the drag on", () => {
    // Chrome also sends a resize with the window's size as it was (D241, app.js onViewportResize): it ended a drag under the finger
    const line = frag.split("\n").find((l) => /^\S.*\bpipGeoStop\b/.test(l) && /resize|Resize/.test(l));
    expect(line).toBeDefined();
    const listeners: (() => void)[] = [];
    const win = { innerWidth: 1280, innerHeight: 800 };
    let stops = 0;
    const env = { addEventListener: (type: string, f: () => void) => { if (type === "resize") listeners.push(f); }, pipGeoStop: () => { stops++; }, win };
    new Function("env", `with (env.win) { with (env) {\n${fnBody(app, "onViewportResize")}\n}\n${line}\n} }`)(env);
    const resize = (w: number, h: number) => { win.innerWidth = w; win.innerHeight = h; for (const f of listeners) f(); };
    resize(1280, 800);
    expect(stops).toBe(0); // (the old `addEventListener("resize", pipGeoStop)`: 1)
    resize(1100, 800);
    expect(stops).toBe(1);
    resize(1100, 800);
    resize(1100, 760);
    expect(stops).toBe(2);
  });
});
