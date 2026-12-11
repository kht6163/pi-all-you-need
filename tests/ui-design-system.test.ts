// The design canvas's System view (Stage 4.2d, D201): lib.d/design-system.js under no DOM, on a system loaded by the
// server's own src/design/system.ts loadSystem (grouping by type, a token's value per mode — alias, "same as default", the
// resolved value —, the contrast badge, the client's CSS value check against break-outs, the sheet text, the picker's
// row); its CSS and its keys in every locale. The view itself (React since Stage 8.3k): tests/web-design-system.test.tsx. The browser flow: tests/e2e.d/design-system.ts.
// Run: bun test tests/ui-design-system.test.ts
import { beforeAll, describe, expect, test } from "bun:test";
import { loadSystem, type DesignSystem } from "../src/design/system.ts";
import { I18N_LOCALES } from "../src/static.ts";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./helpers/env.ts";
import { loadLib, publicSource, withLocale } from "./helpers/source.ts";
import { decls, hasRule } from "./helpers/sheet.ts";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("./helpers/i18n.ts");
const UI = loadLib();
const I18N = (globalThis as any).PiaynI18n;
const VIEW = join(ROOT, "web", "features", "design-system");
const frag = readdirSync(VIEW).map((f) => readFileSync(join(VIEW, f), "utf8")).join("\n");
const lib = publicSource("lib.d/design-system.js");

const FILES: Record<string, string> = {
  "tokens.json": JSON.stringify({
    color: {
      $type: "color",
      ink: { $value: "#111111" },
      paper: { $value: "#ffffff" },
      text: { $value: "{color.ink}", $extensions: { piayn: { contrast: { on: "{color.paper}", min: 4.5 } } } },
      muted: { $value: "#999999", $extensions: { piayn: { contrast: { on: "{color.paper}", min: 4.5, exempt: "decorative" } } } },
      brand: { $value: "#1a73e8" },
    },
    font: { body: { $type: "fontFamily", $value: ["Inter", "sans-serif"] }, bold: { $type: "fontWeight", $value: "bold" } },
    space: { $type: "dimension", s: { $value: "8px" }, l: { $value: "2rem" }, pct: { $value: "50%" } },
    ratio: { $type: "number", $value: 1.5 },
    shadow: { card: { $type: "shadow", $value: { color: "{color.ink}", offsetX: "0", offsetY: "2px", blur: "8px", spread: "0" } } },
    motion: { fast: { $type: "duration", $value: "120ms" }, ease: { $type: "cubicBezier", $value: [0.2, 0, 0, 1] } },
    odd: { $type: "spacing", $value: "x" },
  }),
  "tokens.dark.json": JSON.stringify({ color: { ink: { $value: "#f5f5f5" }, paper: { $value: "#121212" } } }),
  "guidelines.md": "# Rules\n<b>not markup</b>",
};
let sys: DesignSystem;
beforeAll(async () => {
  sys = (await loadSystem({ read: async (n) => FILES[n], list: async () => Object.keys(FILES) }))!;
});
const tok = (name: string) => sys.tokens.find((x) => x.name === name)!;

describe("lib.d/design-system.js", () => {
  test("the sections by type, in order, with their tokens; the modes", () => {
    const g = UI.designSystemGroups(sys);
    expect(g.map((x: any) => [x.key, x.tokens.map((t: any) => t.name)])).toEqual([
      ["colors", ["color.ink", "color.paper", "color.text", "color.muted", "color.brand"]],
      ["type", ["font.body", "font.bold"]],
      ["space", ["space.s", "space.l", "space.pct", "ratio"]],
      ["borders", []],
      ["shadows", ["shadow.card"]],
      ["motion", ["motion.fast", "motion.ease"]],
    ]);
    expect(UI.designSystemGroups(null).every((x: any) => x.tokens.length === 0)).toBe(true);
    expect(UI.designSystemModes(sys)).toEqual(["default", "dark"]);
    expect([UI.designSystemMode(sys, "dark"), UI.designSystemMode(sys, "nope"), UI.designSystemMode(sys, undefined)]).toEqual(["dark", "default", "default"]);
    expect(Object.isFrozen(UI.DESIGN_SYSTEM_SECTIONS)).toBe(true);
  });

  test("a token's value per mode: the alias, the resolved value, same as default when unchanged", () => {
    expect(UI.designTokenValue(sys, tok("color.ink"), "default")).toEqual({ css: "#111111", alias: "", resolved: "#111111", same: false });
    expect(UI.designTokenValue(sys, tok("color.ink"), "dark")).toEqual({ css: "#f5f5f5", alias: "", resolved: "#f5f5f5", same: false });
    // an alias: its target's name, resolved through it (a mode that changes the target changes it)
    expect(UI.designTokenValue(sys, tok("color.text"), "dark")).toEqual({ css: "var(--color-ink)", alias: "color.ink", resolved: "#f5f5f5", same: false });
    expect(UI.designTokenValue(sys, tok("color.brand"), "dark")).toEqual({ css: "#1a73e8", alias: "", resolved: "#1a73e8", same: true });
    expect(UI.designTokenValue(sys, tok("color.brand"), "default").same).toBe(false); // (the default is never "same")
    // a composite's references resolved inside it
    expect(UI.designResolve(sys, tok("shadow.card"), "dark")).toBe("0 2px 8px 0 #f5f5f5");
    expect(UI.designResolve(sys, tok("font.body"), "default")).toBe('"Inter", sans-serif');
    // a reference that does not resolve: ""
    const broken = { ...sys, tokens: [{ name: "a", cssVar: "--a", type: "color", path: ["a"], modes: { default: { css: "var(--gone)" } } }] };
    expect(UI.designResolve(broken, broken.tokens[0], "default")).toBe("");
    const loop = { ...sys, tokens: [{ name: "a", cssVar: "--a", type: "color", path: ["a"], modes: { default: { css: "var(--a)" } } }] };
    expect(UI.designResolve(loop, loop.tokens[0], "default")).toBe("");
  });

  test("the contrast badge: the ratio and its level, below the minimum, exempt, not measured; none without a pair", () => {
    withLocale("en", () => {
      expect(UI.designContrastBadge(tok("color.text"), "default")).toEqual({ status: "pass", text: "18.88:1 AAA" });
      expect(UI.designContrastBadge({ contrast: { on: "x", min: 4.5, ratios: { default: 4.8 } } }, "default")).toEqual({ status: "pass", text: "4.8:1 AA" });
      expect(UI.designContrastBadge({ contrast: { on: "x", min: 3, ratios: { default: 3.2 } } }, "default")).toEqual({ status: "pass", text: "3.2:1 AA large" });
      expect(UI.designContrastBadge({ contrast: { on: "x", min: 4.5, ratios: { default: 3.1 } } }, "default")).toEqual({ status: "fail", text: "3.1:1 · below 4.5:1" });
      expect(UI.designContrastBadge(tok("color.muted"), "default")).toEqual({ status: "exempt", text: "2.85:1 · exempt (decorative)" });
      expect(UI.designContrastBadge({ contrast: { on: "x", min: 4.5, ratios: { default: null } } }, "default")).toEqual({ status: "unknown", text: "contrast not measured" });
      expect(UI.designContrastBadge(tok("color.brand"), "default")).toBe(null);
    });
    // in dark: the server's ratio for that mode
    expect(UI.designContrastBadge(tok("color.text"), "dark").status).toBe("pass");
  });

  test("designCssValueOk: each type's strict pattern; never ; } { < > \\ @ ! a comment, url( or var(", () => {
    const ok = UI.designCssValueOk;
    for (const [type, v] of [["color", "#1a73e8"], ["color", "rgb(0 0 0 / 0.5)"], ["color", "oklch(0.7 0.1 200)"], ["color", "rebeccapurple"], ["dimension", "1.5rem"], ["dimension", "0"], ["fontWeight", "700"], ["fontFamily", '"Inter", sans-serif'], ["shadow", "0 2px 8px 0 #000"], ["shadow", "inset 0 1px 2px 0 rgba(0, 0, 0, 0.2), 0 0 0 1px #fff"], ["duration", "120ms"], ["cubicBezier", "cubic-bezier(0.2, 0, 0, 1)"], ["number", "1.5"]] as const)
      expect([type, v, ok(type, v)]).toEqual([type, v, true]);
    const bad: [string, unknown][] = [
      ["color", "red;background:url(x)"], ["color", "#fff}body{color:red"], ["color", "red}"], ["color", "url(https://x/a.png)"], ["color", "<script>"],
      ["color", "rgb(0,0,0)/* x */"], ["color", "var(--x)"], ["color", "red !important"], ["color", "\\72 ed"], ["color", "@import"], ["color", ""], ["color", 5],
      ["color", "image-set(x)"], ["dimension", "10px;"], ["dimension", "calc(1px + 2px)"], ["fontFamily", 'Inter"; x'], ["fontFamily", "'Inter'"], ["fontFamily", '"a{b}"'],
      ["shadow", "0 0 0 0 red; color: blue"], ["shadow", "0 0 0 0 url(x)"], ["shadow", "0 0 0 0 rgb(0,0,0"], ["shadow", "0 0 0 red"], ["fontWeight", "bold"], ["fontWeight", "1001"],
      ["nope", "red"], ["color", "x".repeat(301)], ["color", "red\nx"],
    ];
    for (const [type, v] of bad) expect([type, v, ok(type, v)]).toEqual([type, v, false]);
    // the bar: px / rem from 0, capped
    expect([UI.designBarWidth("8px"), UI.designBarWidth("2rem"), UI.designBarWidth("0"), UI.designBarWidth("50%"), UI.designBarWidth("-1px"), UI.designBarWidth("9000px"), UI.designBarWidth("1em")]).toEqual(["8px", "2rem", "0px", "", "", "", ""]);
  });

  test("designSystemSheet: a rule per row, the selector from an integer, the kind's one property; anything that fails left out", () => {
    const rows = [
      { i: 0, kind: "swatch", css: "#111111" },
      { i: 1, kind: "family", css: '"Inter", sans-serif' },
      { i: 2, kind: "weight", css: "700" },
      { i: 3, kind: "bar", css: "2rem" },
      { i: 4, kind: "shadow", css: "0 2px 8px 0 #000" },
      { i: 5, kind: "swatch", css: "red;}body{display:none" },
      { i: 6, kind: "bar", css: "50%" },
      { i: "7", kind: "swatch", css: "#fff" },
      { i: 8, kind: "evil", css: "#fff" },
      { i: 9, kind: "swatch", css: "url(x)" },
      { i: 10, kind: "family", css: "700" },
      { i: 1.5, kind: "swatch", css: "#fff" },
    ];
    expect(UI.designSystemSheet(rows)).toBe([
      '.dss-p[data-dss-i="0"]{background-color:#111111}',
      '.dss-p[data-dss-i="1"]{font-family:"Inter", sans-serif}',
      '.dss-p[data-dss-i="2"]{font-weight:700}',
      '.dss-p[data-dss-i="3"]{width:min(100%, 2rem)}',
      '.dss-p[data-dss-i="4"]{box-shadow:0 2px 8px 0 #000}',
    ].join("\n"));
    expect(UI.designSystemSheet([])).toBe("");
    expect(UI.designSystemSheet(null)).toBe("");
    // every value of the loaded system that is drawn passes
    for (const t of sys.tokens.filter((x) => ["color", "fontFamily", "fontWeight", "shadow"].includes(x.type)))
      for (const m of sys.modes) expect([t.name, m, UI.designCssValueOk(t.type, UI.designResolve(sys, t, m))]).toEqual([t.name, m, true]);
  });

  test("(Stage 4.6d) composites: their sections, the client's patterns (the server's CSS of each passes; break-outs and loads do not), their samples' rules", async () => {
    const files: Record<string, unknown> = {
      "tokens.json": {
        color: { $type: "color", a: { $value: "#ff0000" }, b: { $value: "rgb(0 0 255 / 0.5)" } },
        font: { sans: { $type: "fontFamily", $value: ["Inter", "sans-serif"] } },
        stroke: { dash: { $type: "strokeStyle", $value: "dashed" } },
        border: { thin: { $type: "border", $value: { width: "1px", style: "{stroke.dash}", color: "{color.a}" } } },
        motion: { fade: { $type: "transition", $value: { duration: "200ms", timingFunction: [0.2, 0, 0, 1], delay: "50ms" } } },
        grad: { brand: { $type: "gradient", $value: [{ color: "{color.a}", position: 0 }, { color: "{color.b}", position: 1 }] }, css: { $type: "gradient", $value: "conic-gradient(from 90deg, oklch(0.6 0.2 250) 0%, #fff 100%)" } },
        type: { body: { $type: "typography", $value: { fontFamily: "{font.sans}", fontSize: "16px", fontWeight: "bold", lineHeight: 1.5 } } },
      },
    };
    const s = (await loadSystem({ read: async (n) => (n in files ? JSON.stringify(files[n]) : undefined), list: async () => Object.keys(files) }))!;
    expect(s.errors).toEqual([]);
    expect(UI.designSystemGroups(s).map((x: any) => [x.key, x.tokens.map((t: any) => t.name)])).toEqual([
      ["colors", ["color.a", "color.b", "grad.brand", "grad.css"]], ["type", ["font.sans", "type.body"]], ["space", []], ["borders", ["stroke.dash", "border.thin"]], ["shadows", []], ["motion", ["motion.fade"]],
    ]);
    const res = (n: string) => UI.designResolve(s, s.tokens.find((t) => t.name === n), "default");
    expect([res("border.thin"), res("grad.brand"), res("type.body"), res("motion.fade")]).toEqual(["1px dashed #ff0000", "linear-gradient(to right, #ff0000 0%, rgb(0 0 255 / 0.5) 100%)", '700 16px/1.5 "Inter", sans-serif', "200ms cubic-bezier(0.2, 0, 0, 1) 50ms"]);
    for (const t of s.tokens) expect([t.name, UI.designCssValueOk(t.type, res(t.name))]).toEqual([t.name, true]);
    for (const [type, v] of [["border", "1px solid red; color: blue"], ["border", "1px wavy red"], ["border", "1px solid url(x)"], ["transition", "200ms ease 1px"], ["transition", "fast ease"], ["gradient", "linear-gradient(url(x), red)"], ["gradient", "linear-gradient(var(--a), red)"],
      ["gradient", "linear-gradient(calc(1px), red)"], ["gradient", "element(#x)"], ["typography", '700 16px "In"ter"'], ["typography", "16px"], ["typography", '16px "Inter"; color: red'], ["strokeStyle", "wavy"], ["strokeStyle", "dashed;"]] as const)
      expect([type, v, UI.designCssValueOk(type, v)]).toEqual([type, v, false]);
    expect(UI.designSystemSheet([{ i: 0, kind: "gradient", css: res("grad.brand") }, { i: 1, kind: "font", css: res("type.body") }, { i: 2, kind: "border", css: res("border.thin") }, { i: 3, kind: "stroke", css: "dashed" }, { i: 4, kind: "border", css: "1px solid red}x{" }, { i: 5, kind: "font", css: "16px x;" }])).toBe([
      '.dss-p[data-dss-i="0"]{background-image:linear-gradient(to right, #ff0000 0%, rgb(0 0 255 / 0.5) 100%)}',
      '.dss-p[data-dss-i="1"]{font:700 16px/1.5 "Inter", sans-serif}',
      '.dss-p[data-dss-i="2"]{border:1px dashed #ff0000}',
      '.dss-p[data-dss-i="3"]{border-style:dashed}',
    ].join("\n"));
  });

  test("the problems' lines and the picker's row", () => {
    expect(UI.designIssueText({ file: "tokens.json", token: "odd", message: "left out" })).toBe("tokens.json odd: left out");
    expect(UI.designIssueText({ file: "tokens.dark.json", message: "not JSON" })).toBe("tokens.dark.json: not JSON");
    expect(sys.warnings.map(UI.designIssueText)).toContain("tokens.json odd: $type spacing is not compiled here: left out");
    withLocale("en", () => expect(UI.designSystemOption(sys)).toEqual({ value: "@system", label: "Design system", hint: `.pi/design · ${sys.tokens.length} tokens`, icon: "sparkle" }));
    expect(UI.DESIGN_SYSTEM_ROW).toBe("@system");
    expect(/^[ha]-/.test(UI.DESIGN_SYSTEM_ROW)).toBe(false); // (never a design id)
  });
});

describe("the System view's CSS and keys (the view: React since Stage 8.3k, tests/web-design-system.test.tsx)", () => {
  test("CSS: the view replaces the panel and the version row; no horizontal overflow under 900 px", () => {
    // (Stage 11.7e, D585: the stylesheet parsed) selector -> the declarations it must have
    const want: [string, Record<string, string>][] = [
      [".dsn[data-sys=on] .dsn-stage", { "grid-template-columns": "minmax(0, 1fr)" }],
      [".dsn[data-sys=on] .dsn-stage > .dsn-side", { display: "none" }],
      [".dsn[data-sys=on] > .dsn-versions", { display: "none" }],
      [".dss", { height: "100%", overflow: "auto" }],
      [".dss-guide", { "white-space": "pre-wrap", "overflow-wrap": "anywhere" }],
      [".dss-bar", { width: "0", "max-width": "100%" }],
    ];
    for (const [s, d] of want) {
      const got = decls(s) ?? {};
      expect([s, Object.fromEntries(Object.keys(d).map((k) => [k, got[k]]))]).toEqual([s, d]);
    }
    const narrow = { wrap: "@media (max-width: 899px)" };
    expect([hasRule(".dss", narrow), decls(".dss-list", narrow)?.["grid-template-columns"]]).toEqual([true, "minmax(0, 1fr)"]);
  });

  test("its keys in every locale (real translations, the same placeholders)", () => {
    const L = (globalThis as any).PiaynLocales;
    const keys = Object.keys(L.ko).filter((k) => k.startsWith("design.sys."));
    expect(keys.length).toBeGreaterThanOrEqual(30);
    const ph = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    for (const l of I18N_LOCALES) for (const k of keys) expect([l, k, typeof L[l][k] === "string" && ph(L[l][k]).join()]).toEqual([l, k, ph(L.ko[k]).join()]);
    for (const k of keys.filter((x) => !["design.sys.alias", "design.sys.pass"].includes(x))) {
      const by = Object.fromEntries(I18N_LOCALES.map((l: string) => [l, withLocale(l, () => I18N.t(k, { count: 2, modes: 2, name: "n", ratio: "4.5", min: "3", level: "AA", why: "w" }))]));
      for (const l of ["ko", "ja", "zh-CN"]) expect([k, l, by[l] === by.en]).toEqual([k, l, false]);
    }
    // every key the view and the lib use exists
    for (const m of `${frag}\n${lib}`.matchAll(/t\("(design\.sys\.[\w.]+)"/g)) expect([m[1], m[1]! in L.ko]).toEqual([m[1], true]);
  });
});
