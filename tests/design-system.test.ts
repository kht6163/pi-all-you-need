// The design system (Stage 4.2b, D200; src/design/system.ts): .pi/design/ token files read through a SystemFs, checked
// (types, references, cycles, modes, contrast pairs, values that could break or load) and compiled to CSS variables;
// the summary the design tool answers with; a page's ds/tokens.css link replaced by the CSS. Unit, no server; the tool
// over HTTP: tests/design-tool.test.ts.
// Run: bun test tests/design-system.test.ts
import { describe, expect, test } from "bun:test";
import { compileCss, contrastRatio, cssSafe, inlineSystem, linksSystem, loadSystem, parseColor, systemSummary, type SystemFs } from "../src/design/system.ts";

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
  border: { thin: { $type: "border", $value: { width: "1px", style: "solid", color: "#000" } } },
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
    expect(s.skipped).toBe(1); // border
    expect(s.warnings.map((w) => w.token)).toEqual(["border.thin"]);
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
    expect(s.css).not.toContain("border");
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
