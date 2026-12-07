// The design system (Stage 4.2b, D200; src/design/system.ts): .pi/design/ token files read through a SystemFs, checked
// (types, references, cycles, modes, contrast pairs, values that could break or load) and compiled to CSS variables;
// the summary the design tool answers with; a page's ds/tokens.css link replaced by the CSS. Unit, no server; the tool
// over HTTP: tests/design-tool.test.ts.
// Run: bun test tests/design-system.test.ts
// Stage 4.6d (D215): the composites (strokeStyle, border, transition, gradient, typography): members of their types or
// references to tokens of those types, the CSS shorthand per token and a typography's member variables, the refusals;
// the check runner's string keeps its regular expressions' backslashes.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { compileCss, contrastRatio, cssSafe, inlineSystem, linksSystem, loadSystem, parseColor, systemSummary, tokenCss, valueCss, type SystemFs } from "../src/design/system.ts";

const fsOf = (files: Record<string, unknown>): SystemFs => ({
  read: async (n) => (n in files ? (typeof files[n] === "string" ? (files[n] as string) : JSON.stringify(files[n])) : undefined),
  list: async () => Object.keys(files),
});
const BASE = {
  color: {
    $type: "color",
    blue: { 500: { $value: "#1a73e8" }, 300: { $value: "rgb(100 160 240)" } },
    gray: { 900: { $value: "#1f2328" }, 50: { $value: "#f6f8fa" } },
    bg: { surface: { $value: "{color.gray.50}", $description: "Page background" } },
    text: { default: { $value: "{color.gray.900}", $extensions: { piayn: { contrast: { on: "{color.bg.surface}", min: 4.5 } } } } },
    accent: { $value: "{color.blue.500}" },
  },
  space: { $type: "dimension", 2: { $value: "8px" }, 4: { $value: { value: 1, unit: "rem" } } },
  font: { body: { $type: "fontFamily", $value: ["Inter", "system-ui", "sans-serif"] }, bold: { $type: "fontWeight", $value: "bold" } },
  motion: { fast: { $type: "duration", $value: "120ms" }, ease: { $type: "cubicBezier", $value: [0.2, 0, 0, 1] } },
  shadow: { card: { $type: "shadow", $value: [{ color: "#0003", offsetX: "0", offsetY: "2px", blur: "8px", spread: "0" }, { color: "{color.blue.500}", offsetX: "0", offsetY: "0", blur: "1px", spread: "0", inset: true }] } },
  odd: { $type: "spacing", $value: "4px" },
};
const DARK = { color: { bg: { surface: { $value: "{color.gray.900}" } }, text: { default: { $value: "{color.gray.50}" } } } };

describe("the design system (src/design/system.ts)", () => {
  test("no tokens.json: no system", async () => {
    expect(await loadSystem(fsOf({ "guidelines.md": "x" }))).toBeUndefined();
  });

  test("tokens, references, modes and contrast compile to CSS variables", async () => {
    const s = (await loadSystem(fsOf({ "tokens.json": BASE, "tokens.dark.json": DARK, "guidelines.md": "Use roles." })))!;
    expect(s.errors).toEqual([]);
    expect(s.modes).toEqual(["default", "dark"]);
    expect(s.skipped).toBe(1); // (a Tokens Studio type)
    expect(s.warnings.map((w) => w.token)).toEqual(["odd"]);
    expect(s.guidelines).toBe("Use roles.");
    const by = Object.fromEntries(s.tokens.map((t) => [t.name, t]));
    expect(by["color.bg.surface"]!.modes).toEqual({ default: { css: "var(--color-gray-50)", alias: "color.gray.50", rgba: [246, 248, 250, 1] }, dark: { css: "var(--color-gray-900)", alias: "color.gray.900", rgba: [31, 35, 40, 1] } });
    expect(by["color.text.default"]!.contrast).toEqual({ on: "color.bg.surface", min: 4.5, ratios: { default: expect.any(Number), dark: expect.any(Number) } });
    expect(by["color.text.default"]!.contrast!.ratios.default).toBeGreaterThan(14);
    expect([by["space.4"]!.modes.default!.css, by["font.body"]!.modes.default!.css, by["font.bold"]!.modes.default!.css, by["motion.ease"]!.modes.default!.css])
      .toEqual(["1rem", '"Inter", system-ui, sans-serif', "700", "cubic-bezier(0.2, 0, 0, 1)"]);
    expect(by["shadow.card"]!.modes.default!.css).toBe("0 2px 8px 0 #0003, inset 0 0 1px 0 var(--color-blue-500)");
    expect(s.css).toContain(":root {\n  --color-blue-300: rgb(100 160 240);\n  --color-blue-500: #1a73e8;\n");
    expect(s.css).toContain("  --color-bg-surface: var(--color-gray-50);\n");
    // the dark block: the tokens it changes (and none else)
    const dark = s.css.slice(s.css.indexOf('[data-theme="dark"]'));
    expect(dark.startsWith('[data-theme="dark"] {\n  --color-bg-surface: var(--color-gray-900);\n  --color-text-default: var(--color-gray-50);\n}')).toBe(true);
    expect(s.css).toContain("@media (prefers-color-scheme: dark) {\n  :root:not([data-theme]) {\n    --color-bg-surface: var(--color-gray-900);");
    expect(s.css).not.toContain("--odd");
    // pure: the same files, the same bytes
    expect((await loadSystem(fsOf({ "tokens.json": BASE, "tokens.dark.json": DARK })))!.css).toBe(s.css);
  });

  test("a mode changes a primitive: the roles built on it are declared again in its scope", async () => {
    const s = (await loadSystem(fsOf({ "tokens.json": BASE, "tokens.brand.json": { color: { blue: { 500: { $value: "#7c3aed" } } } } })))!;
    const brand = s.css.slice(s.css.indexOf('[data-theme="brand"]'));
    expect(brand).toBe('[data-theme="brand"] {\n  --color-blue-500: #7c3aed;\n  --color-accent: var(--color-blue-500);\n  --shadow-card: 0 2px 8px 0 #0003, inset 0 0 1px 0 var(--color-blue-500);\n}\n');
  });

  test("errors: missing and circular references, wrong types, no type, mode tokens not in the default, low contrast; the rest still compiles", async () => {
    const s = (await loadSystem(fsOf({
      "tokens.json": {
        color: { $type: "color", a: { $value: "{color.b}" }, b: { $value: "{color.a}" }, c: { $value: "{color.nope}" }, d: { $value: "{space.1}" }, ok: { $value: "#fff" }, e: { $value: "{color.c}" },
          low: { $value: "#eeeeee", $extensions: { "com.pi-pocket": { contrast: { on: "{color.ok}", min: 4.5 } } } },
          faint: { $value: "#f0f0f0", $extensions: { piayn: { contrast: { on: "{color.ok}", min: 3, exempt: "disabled" } } } } },
        space: { 1: { $type: "dimension", $value: "4px" }, 2: { $value: "8px" } },
      },
      "tokens.dark.json": { color: { zzz: { $value: "#000" } }, space: { 1: { $type: "color", $value: "#000" } } },
      "tokens.Bad_Mode.json": {},
    })))!;
    const err = Object.fromEntries(s.errors.map((e) => [`${e.file} ${e.token}`, e.message]));
    expect(err["tokens.json color.a"]).toContain("circular reference");
    expect(err["tokens.json color.c"]).toContain("refers to color.nope, which is not a token");
    expect(err["tokens.json color.d"]).toContain("a dimension, not a color");
    expect(err["tokens.json space.2"]).toContain("has no $type");
    expect(err["tokens.dark.json color.zzz"]).toContain("not in tokens.json");
    expect(err["tokens.dark.json space.1"]).toContain("has $type color");
    expect(err["tokens.json color.low"]).toContain("contrast on color.ok is below 4.5:1");
    expect(s.warnings.map((w) => `${w.file} ${w.token ?? ""} ${w.message}`).join("\n")).toContain("tokens.Bad_Mode.json  not a mode file");
    expect(s.warnings.some((w) => w.token === "color.faint" && w.message.includes("exempt (disabled)"))).toBe(true);
    // left out: the broken ones and one that refers to a broken one; kept: the rest
    expect(s.tokens.map((t) => t.name).sort()).toEqual(["color.faint", "color.low", "color.ok", "space.1"]);
    expect(s.css).not.toContain("--color-a");
    expect(s.css).not.toContain("--color-e");
  });

  test("values that could break the CSS or load anything are refused", async () => {
    for (const v of ["red; } body { display: none", "url(https://x/y.png)", "#fff /* x */", "image-set('a.png' 1x)", "-webkit-image-set(a)", "rgb(0 0 0) !important", "<style>", "expression(alert(1))", "\\66 ff", "var(--x)"]) {
      const s = (await loadSystem(fsOf({ "tokens.json": { c: { $type: "color", $value: v } } })))!;
      expect([v, s.tokens.length, s.errors.length]).toEqual([v, 0, 1]);
    }
    for (const [t, v] of [["fontFamily", 'Inter"; } *{x:'], ["dimension", "calc(1px + url(x))"], ["shadow", { color: "url(x)", offsetX: "0", offsetY: "0", blur: "0", spread: "0" }], ["cubicBezier", [2, 0, 0, 1]]] as const) {
      const s = (await loadSystem(fsOf({ "tokens.json": { c: { $type: t, $value: v } } })))!;
      expect([t, s.tokens.length]).toEqual([t, 0]);
    }
    expect([cssSafe("oklch(70% 0.1 200)"), cssSafe("a;b"), cssSafe("x".repeat(301)), cssSafe("src(a)")]).toEqual([true, false, false, false]);
    // names: only letters, digits, _ and -
    const s = (await loadSystem(fsOf({ "tokens.json": { "a b": { $type: "color", $value: "#fff" }, "x:y": { c: { $type: "color", $value: "#fff" } } } })))!;
    expect([s.tokens.length, s.errors.length]).toEqual([0, 2]);
    // not JSON, too large
    expect((await loadSystem(fsOf({ "tokens.json": "{nope" })))!.errors[0]!.message).toStartWith("not JSON");
    expect((await loadSystem(fsOf({ "tokens.json": `{"a":"${"x".repeat(600 * 1024)}"}` })))!.errors[0]!.message).toContain("larger than 512 KiB");
  });

  test("(Stage 4.6d) composites: members of their types or references to them, the shorthand per token, a typography's member variables, a mode's change following", async () => {
    const s = (await loadSystem(fsOf({
      "tokens.json": {
        color: { $type: "color", line: { $value: "#d0d7de" }, a: { $value: "#ff0000" }, b: { $value: "rgb(0 0 255)" } },
        size: { $type: "dimension", hair: { $value: "1px" }, body: { $value: "16px" } },
        font: { sans: { $type: "fontFamily", $value: ["Inter", "sans-serif"] }, bold: { $type: "fontWeight", $value: "bold" }, lh: { $type: "number", $value: 1.5 } },
        stroke: { $type: "strokeStyle", dash: { $value: "dashed" }, dots: { $value: { dashArray: ["2px", "4px"], lineCap: "round" } } },
        border: { $type: "border", thin: { $value: { width: "{size.hair}", style: "{stroke.dash}", color: "{color.line}" } }, plain: { $value: { width: "2px", color: "#000" } } },
        motion: { $type: "transition", fade: { $value: { duration: "200ms", timingFunction: [0.2, 0, 0, 1], delay: "50ms" } }, quick: { $value: { duration: { value: 100, unit: "ms" } } } },
        grad: { $type: "gradient", brand: { $value: [{ color: "{color.a}", position: 0 }, { color: "{color.b}", position: 0.5 }, { color: "#fff", position: 1 }] }, css: { $value: "repeating-radial-gradient(circle at center, rgb(1 2 3) 0%, #fff 10%)" } },
        type: { $type: "typography", body: { $value: { fontFamily: "{font.sans}", fontSize: "{size.body}", fontWeight: "{font.bold}", lineHeight: "{font.lh}", letterSpacing: "0.01em" } }, mono: { $value: { fontFamily: ["Menlo"], fontSize: "12px", lineHeight: "18px" } }, alias: { $value: "{type.body}" } },
      },
      "tokens.dark.json": { color: { line: { $value: "#30363d" } } },
    })))!;
    expect([s.errors, s.warnings, s.skipped]).toEqual([[], [], 0]);
    const css = (n: string) => s.tokens.find((t) => t.name === n)!.modes.default!;
    expect(["stroke.dash", "stroke.dots", "border.thin", "border.plain", "motion.fade", "motion.quick", "grad.brand", "grad.css", "type.mono"].map((n) => css(n).css)).toEqual([
      "dashed", "dashed", "var(--size-hair) var(--stroke-dash) var(--color-line)", "2px solid #000", "200ms cubic-bezier(0.2, 0, 0, 1) 50ms", "100ms ease",
      "linear-gradient(to right, var(--color-a) 0%, var(--color-b) 50%, #fff 100%)", "repeating-radial-gradient(circle at center, rgb(1 2 3) 0%, #fff 10%)", '12px/18px "Menlo"',
    ]);
    expect([css("border.thin").refs, css("grad.brand").refs]).toEqual([["size.hair", "stroke.dash", "color.line"], ["color.a", "color.b"]]);
    expect(css("type.body")).toEqual({ css: "var(--font-bold) var(--size-body)/var(--font-lh) var(--font-sans)", refs: ["font.sans", "size.body", "font.bold", "font.lh"], parts: { "font-family": "var(--font-sans)", "font-size": "var(--size-body)", "font-weight": "var(--font-bold)", "line-height": "var(--font-lh)", "letter-spacing": "0.01em" } });
    expect(css("type.alias").parts).toEqual({ "font-family": "var(--type-body-font-family)", "font-size": "var(--type-body-font-size)", "font-weight": "var(--type-body-font-weight)", "line-height": "var(--type-body-line-height)", "letter-spacing": "var(--type-body-letter-spacing)" });
    // the CSS: a typography's member variables after its own; a mode's change of a color reaches the border built on it
    expect(s.css).toContain("  --type-mono: 12px/18px \"Menlo\";\n  --type-mono-font-family: \"Menlo\";\n  --type-mono-font-size: 12px;\n  --type-mono-line-height: 18px;\n");
    expect(s.css).toContain('[data-theme="dark"] {\n  --color-line: #30363d;\n  --border-thin: var(--size-hair) var(--stroke-dash) var(--color-line);\n}');
    expect(systemSummary(s)).toContain("Composite variables hold the CSS shorthand: border: var(--border-x);");
    // a mode that changes only a typography's letter spacing declares it again
    const ls = (await loadSystem(fsOf({ "tokens.json": { t: { $type: "typography", $value: { fontFamily: "Inter", fontSize: "1rem", letterSpacing: "0" } } }, "tokens.wide.json": { t: { $value: { fontFamily: "Inter", fontSize: "1rem", letterSpacing: "0.1em" } } } })))!;
    expect(ls.css).toContain('[data-theme="wide"] {\n  --t: 1rem "Inter";\n  --t-font-family: "Inter";\n  --t-font-size: 1rem;\n  --t-letter-spacing: 0.1em;\n}');
  });

  test("(Stage 4.6d) composites refused: a member reference to another type, a gradient with var() / url() / another function, members it lacks or does not have; a member variable that is another token's", async () => {
    const one = async (type: string, value: unknown, more: Record<string, unknown> = {}) => {
      const s = (await loadSystem(fsOf({ "tokens.json": { c: { $type: "color", $value: "#000" }, d: { $type: "dimension", $value: "1px" }, x: { $type: type, $value: value }, ...more } })))!;
      return s.errors.find((e) => e.token === "x")?.message ?? (s.tokens.some((t) => t.name === "x") ? "ok" : "left out");
    };
    expect(await one("border", { width: "{c}", color: "#000" })).toBe("refers to c, a color, not a dimension");
    expect(await one("typography", { fontFamily: "Inter", fontSize: "{d}", lineHeight: "{c}" })).toBe("refers to c, a color, not a number or dimension");
    expect(await one("gradient", [{ color: "{d}", position: 0 }, { color: "#fff", position: 1 }])).toBe("refers to d, a dimension, not a color");
    expect(await one("gradient", [{ color: "{nope}", position: 0 }, { color: "#fff", position: 1 }])).toBe("refers to nope, which is not a token");
    for (const [type, value] of [
      ["gradient", "linear-gradient(var(--c), red)"], ["gradient", "linear-gradient(url(x.png), red)"], ["gradient", "linear-gradient(calc(1px + 1px), red)"], ["gradient", "linear-gradient(red, blue); color: red"],
      ["gradient", "radial-gradient(image(x), red)"], ["gradient", "url(x)"], ["gradient", [{ color: "#fff", position: 0 }]], ["gradient", [{ color: "#fff", position: 0 }, { color: "#000", position: 2 }]],
      ["gradient", [{ color: "#fff", position: 0 }, { color: "#000", position: 1, x: 1 }]], ["border", { width: "1px", color: "#000", radius: "2px" }], ["border", { width: "1px" }], ["border", { width: "1px", color: "#000", style: "wavy" }],
      ["transition", { delay: "1s" }], ["transition", { duration: "1s", timingFunction: [2, 0, 0, 1] }], ["typography", { fontFamily: "Inter" }], ["typography", { fontFamily: 'In"ter', fontSize: "1rem" }],
      ["typography", { fontFamily: "Inter", fontSize: "1rem", fontStyle: "italic" }], ["strokeStyle", "wavy"], ["strokeStyle", { dashArray: ["url(x)"], lineCap: "round" }],
    ] as const) expect([type, value, (await one(type, value)).startsWith("a ")]).toEqual([type, value, true]);
    // a typography's member variable that is another token's: left out with a warning
    const clash = (await loadSystem(fsOf({ "tokens.json": { t: { $type: "typography", $value: { fontFamily: "Inter", fontSize: "1rem" } }, "t-font-size": { $type: "dimension", $value: "2rem" } } })))!;
    expect([clash.warnings.map((w) => w.message), clash.css.match(/--t-font-size:/g)!.length, clash.tokens.find((t) => t.name === "t")!.modes.default!.parts]).toEqual([["its member variable --t-font-size is also a token's variable: left out"], 1, { "font-family": '"Inter"' }]);
    // the scan's grammar (no references) and an edit's (references as var())
    expect([tokenCss("border", { width: "1px", color: "#000" }), tokenCss("border", { width: "{d}", color: "#000" }), valueCss("border", { width: "{d}", color: "{c}" }), valueCss("gradient", [{ color: "{c}", position: 0.25 }, { color: "#fff", position: 1 }])])
      .toEqual(["1px solid #000", undefined, "var(--d) solid var(--c)", "linear-gradient(to right, var(--c) 25%, #fff 100%)"]);
  });

  test("(Stage 4.6d) the check's page script keeps its regular expressions (a template literal: backslashes doubled; Stage 10.5h: src/design/check-probe.ts)", () => {
    const src = readFileSync(join(import.meta.dir, "..", "src", "design", "check-probe.ts"), "utf8");
    const measure = new Function(`return \`${/export const MEASURE = `([\s\S]*?)`;\n/.exec(src)![1]}\`;`)() as string;
    expect(measure).toContain("v.match(/rgba?\\([^)]*\\)/g)");
    expect(measure).toContain('probe("borderTop", "borderTopColor", n)');
    expect(measure).toContain('for (const v of colorsIn(st.backgroundImage)) shown.push(["background-image", v]);');
  });

  test("colors and contrast", () => {
    expect([parseColor("#fff"), parseColor("#1a73e880"), parseColor("rgb(255 0 0 / 50%)"), parseColor("hsl(0, 100%, 50%)"), parseColor("oklch(70% 0.1 200)")])
      .toEqual([[255, 255, 255, 1], [26, 115, 232, 0.502], [255, 0, 0, 0.5], [255, 0, 0, 1], undefined]);
    expect([contrastRatio([0, 0, 0, 1], [255, 255, 255, 1]), contrastRatio([255, 255, 255, 1], [255, 255, 255, 1])]).toEqual([21, 1]);
  });

  test("the summary, and a page's ds/tokens.css link replaced by the CSS", async () => {
    const s = (await loadSystem(fsOf({ "tokens.json": BASE, "tokens.dark.json": DARK, "guidelines.md": "g" })))!;
    const text = systemSummary(s);
    expect(text).toStartWith("Design system (.pi/design/): 14 tokens (1 of a type not compiled, left out); modes: default, dark.\nGroups: color 7, space 2, font 2, motion 2, shadow 1.");
    expect(text).toContain("- --color-bg-surface (color) var(--color-gray-50) [dark: var(--color-gray-900)] — Page background");
    expect(text).toContain('put <link rel="stylesheet" href="ds/tokens.css">');
    expect(text).toContain("Guidelines: .pi/design/guidelines.md");
    const page = '<html><head><LINK rel=stylesheet href="./ds/tokens.css"><link href="other.css" rel="stylesheet"></head><body></body></html>';
    expect([linksSystem(page), linksSystem('<link href="x/ds/tokens.css">'), linksSystem("<p>ds/tokens.css</p>")]).toEqual([true, false, false]);
    const out = inlineSystem(page, compileCss(s.modes, s.tokens));
    expect(out).toStartWith('<html><head><style data-ds="tokens">\n/* piayn design system');
    expect(out).toContain('</style><link href="other.css" rel="stylesheet">');
    expect(out.match(/</g)!.length).toBe(page.match(/</g)!.length + 1); // (the CSS adds no tag)
  });
});
