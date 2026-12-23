// The design system draft from the project's styles (Stage 4.4a, D207; src/design/scan.ts): reading (skipped folders,
// links, caps), parsing (comments, strings, interpolation, nesting, <style> blocks), the mode of a declaration, the
// collected literals, the inferred draft (types from system.ts's grammar, references, modes, suggestions, what is left
// out), the draft passing loadSystem, the size cut and the answer. Pure: an in-memory ScanFs, no server.
// Run: bun test tests/design-scan.test.ts
import { describe, expect, test } from "bun:test";
import { asType, collect, inferDraft, inferType, normColor, parseStyles, pathOf, placeOf, readStyles, SCAN_LIMITS, scanStyles, scanSummary, styleBlocks, type ScanFs } from "../src/design/scan.ts";
import { loadSystem } from "../src/design/system.ts";
import { createDesignTool, NOT_OPENED, scanFsOf } from "../src/design/tool.ts";
import { registerSecret } from "../src/mask.ts";
import { maskingOn } from "./helpers/masking.ts";

/** A folder from {path: text}; `links` are listed as symlinks. */
function memFs(files: Record<string, string>, links: string[] = []): ScanFs & { reads: string[] } {
  const reads: string[] = [];
  return {
    reads,
    async list(dir) {
      const pre = dir ? `${dir}/` : "";
      const out = new Map<string, { name: string; kind: string; size: number }>();
      for (const p of [...Object.keys(files), ...links]) {
        if (!p.startsWith(pre)) continue;
        const rest = p.slice(pre.length), i = rest.indexOf("/");
        const name = i < 0 ? rest : rest.slice(0, i);
        out.set(name, { name, kind: i >= 0 ? "directory" : links.includes(p) ? "symlink" : "file", size: i < 0 && !links.includes(p) ? files[p]!.length : 0 });
      }
      return [...out.values()];
    },
    async read(p) { reads.push(p); return files[p]; },
  };
}
const sysOf = (files: Record<string, string>) => loadSystem({ read: async (n) => files[n], list: async () => Object.keys(files) });

describe("parsing", () => {
  test("declarations with their line and blocks; comments, strings, parentheses and interpolation do not end anything", () => {
    const css = `/* a; { */\n:root {\n  --a: #fff; /* x */\n  --b: url("x;y{");\n}\n@media (prefers-color-scheme: dark) {\n  :root { --a: #000 }\n}\n.x { color: red !important; }`;
    expect(parseStyles(css).map((d) => [d.prop, d.value, d.line, d.context.join(" | ")])).toEqual([
      ["--a", "#fff", 3, ":root"], ["--b", 'url("x;y{")', 4, ":root"],
      ["--a", "#000", 7, "@media (prefers-color-scheme: dark) | :root"], ["color", "red", 9, ".x"],
    ]);
    const scss = `// line; comment {\n$c: #123456 !default;\n.a { &:hover { color: $c; } width: calc(#{$w} + 1px); background: url(//cdn/x.png); }`;
    expect(parseStyles(scss, "scss").map((d) => [d.prop, d.value, d.line, d.context.join(" | ")])).toEqual([
      ["$c", "#123456", 2, ""], ["color", "$c", 3, ".a | &:hover"], ["width", "calc(#{$w} + 1px)", 3, ".a"], ["background", "url(//cdn/x.png)", 3, ".a"],
    ]);
    // an ordinary declaration outside any block is not one (a stray "a: b;")
    expect(parseStyles("a: b;")).toEqual([]);
  });

  test("<style> blocks of markup: line and language", () => {
    const html = `<template>\n</template>\n<style lang="scss" scoped>\n$x: 1px;\n</style>\n<style>\nb { color: #fff }\n</style>`;
    const blocks = styleBlocks(html);
    expect(blocks.map((b) => [b.line, b.lang])).toEqual([[3, "scss"], [6, "css"]]);
    expect(parseStyles(blocks[0]!.css, blocks[0]!.lang, blocks[0]!.line).map((d) => [d.prop, d.line])).toEqual([["$x", 4]]);
  });

  test("the mode and globality of a place", () => {
    expect(placeOf([":root"])).toEqual({ mode: "default", global: true });
    expect(placeOf(["@theme"])).toEqual({ mode: "default", global: true });
    expect(placeOf(["@layer base", "html, body"])).toEqual({ mode: "default", global: true });
    expect(placeOf(['[data-theme="dark"]'])).toEqual({ mode: "dark", global: true });
    expect(placeOf(["html[data-theme=sepia]"])).toEqual({ mode: "sepia", global: true });
    expect(placeOf([":root.dark"])).toEqual({ mode: "dark", global: true });
    expect(placeOf(["[data-bs-theme=light]"])).toEqual({ mode: "default", global: true });
    expect(placeOf(["@media (prefers-color-scheme: dark)", ":root"])).toEqual({ mode: "dark", global: true });
    expect(placeOf([".dark", ".card"])).toEqual({ mode: "dark", global: false });
    expect(placeOf([".darkness"])).toEqual({ mode: "default", global: false });
    expect(placeOf(["@include phone"])).toEqual({ mode: "default", global: false });
    expect(placeOf(["@font-face"])).toBeUndefined();
    expect(placeOf(["@keyframes spin", "from"])).toBeUndefined();
  });
});

describe("collecting and inferring", () => {
  test("literal values with counts, roles and examples; colors in one spelling; other modes' colors not counted", () => {
    const f = collect([{ path: "a.css", text: `.a { color: #FFF; background: #ffffff; border: 1px solid rgb(0 0 0 / 10%); padding: 8px 1rem; margin: 0 -4px; border-radius: 6px; font: inherit; font-family: Inter, sans-serif; font-weight: bold; font-size: 14px; box-shadow: 0 1px 2px #0003; transition: color .2s, opacity 150ms; }\n.dark .a { color: #000 }\n.b { color: var(--x, #abc); }\n@font-face { font-family: X; font-weight: 300 }` }]);
    expect([...f.colors.values()].map((u) => [u.value, u.count, u.roles, u.at])).toEqual([
      ["#ffffff", 2, { text: 1, bg: 1 }, ["a.css:1", "a.css:1"]], ["rgb(0 0 0/10%)", 1, { border: 1 }, ["a.css:1"]],
    ]);
    expect(f.modeColors).toBe(1);
    expect([[...f.spaces.keys()], [...f.radii.keys()], [...f.fonts.keys()], [...f.weights.keys()], [...f.fontSizes.keys()], [...f.shadows.keys()], [...f.durations.keys()]])
      .toEqual([["8px", "1rem"], ["6px"], ["Inter, sans-serif"], ["700"], ["14px"], ["0 1px 2px #0003"], [".2s", "150ms"]]);
    expect([normColor("#AbC"), normColor("RGBA( 1 , 2 , 3 , .5 )")]).toEqual(["#aabbcc", "rgba(1, 2, 3, .5)"]);
  });

  test("types from the value (and the name) with system.ts's grammar; names to paths", () => {
    const cases: [string, string, unknown][] = [
      ["color-bg", "#fff", { type: "color", value: "#fff" }], ["brand", "oklch(0.6 0.2 250)", { type: "color", value: "oklch(0.6 0.2 250)" }],
      ["space-2", "8px", { type: "dimension", value: "8px" }], ["leading", "1.5", { type: "number", value: 1.5 }],
      ["font-weight-bold", "700", { type: "fontWeight", value: 700 }], ["font-sans", "'Inter', system-ui, sans-serif", { type: "fontFamily", value: ["Inter", "system-ui", "sans-serif"] }],
      ["fast", "150ms", { type: "duration", value: "150ms" }], ["ease-out", "cubic-bezier(0.2, 0, 0, 1)", { type: "cubicBezier", value: [0.2, 0, 0, 1] }],
      ["shadow-md", "0 1px 2px rgba(0,0,0,.1), inset 0 0 0 1px #fff", { type: "shadow", value: [{ color: "rgba(0,0,0,.1)", offsetX: "0", offsetY: "1px", blur: "2px", spread: "0" }, { color: "#fff", offsetX: "0", offsetY: "0", blur: "0", spread: "1px", inset: true }] }],
      ["gutter", "calc(1rem + 2px)", undefined], ["hero", "linear-gradient(red, blue)", { type: "gradient", value: "linear-gradient(red, blue)" }], ["hero-2", "linear-gradient(var(--a), blue)", undefined], // (Stage 4.6d) ["bg", "url(x.png)", undefined],
      ["solid", "solid", undefined], ["font-x", "a;b", undefined],
    ];
    for (const [name, value, want] of cases) expect([name, inferType(name, value)]).toEqual([name, want as any]);
    expect(asType("color", "#fff;}")).toBeUndefined();
    expect([pathOf("color-bg-surface"), pathOf("radius"), pathOf("-x"), pathOf("a.b")]).toEqual([["color", "bg-surface"], ["radius"], ["-x"], undefined]);
  });

  test("the draft: variables as tokens with references and a dark mode, the rest left out with why; it loads without errors", async () => {
    const f = collect([
      { path: "src/app.css", text: `:root {\n --color-bg: #fff;\n --color-text: #111;\n --color-accent: var(--brand);\n --brand: #1a73e8;\n --gutter: calc(1rem + 2px);\n --color-ghost: var(--nothing);\n}\n[data-theme="dark"] { --color-bg: #000; --color-text: var(--brand); --only-dark: #333; --brand: 5px; }\n.card { --card-pad: 4px; }` },
      { path: "src/t.scss", text: `$brand: #f00;\n$brand-dark: $brand;\n$size: 2px;` },
    ]);
    const d = await inferDraft(f);
    expect(d.modes).toEqual(["default", "dark"]);
    expect(JSON.parse(d.files["tokens.json"]!)).toEqual({
      color: { bg: { $type: "color", $value: "#fff" }, text: { $type: "color", $value: "#111" }, accent: { $type: "color", $value: "{brand}" } },
      brand: { $type: "color", $value: "#1a73e8" },
      size: { $type: "dimension", $value: "2px" },
    });
    expect(JSON.parse(d.files["tokens.dark.json"]!)).toEqual({ color: { bg: { $value: "#000" }, text: { $value: "{brand}" } } });
    expect(d.dropped.first).toEqual([
      "--gutter: calc(1rem + 2px) (not a value the system takes)",
      "--only-dark: only in a mode (dark), not in the default",
      "$brand: the name is taken",
      "$brand-dark: clashes with the token brand (a token cannot also be a group)",
      "--color-ghost: refers to nothing, which is not a token here",
      "brand in mode dark: 5px (not a color)",
    ]);
    expect([f.varDecls.scoped, d.fromVars, d.suggested]).toEqual([1, 5, 0]);
    // what the answer offers passes system.ts as it is
    const sys = await sysOf(d.files);
    expect([sys!.errors, sys!.tokens.length, sys!.modes]).toEqual([[], 5, ["default", "dark"]]);
    // what only system.ts finds (a cycle in a mode) is left out and named too (Stage 11.8z: the loop read the map's
    // entries as names, matched none, and left the tokens out uncounted)
    const cyc = await inferDraft(collect([{ path: "a.css", text: `:root { --c: #fff; --a: var(--c); --b: var(--c); }\n.dark { --a: var(--b); --b: var(--a); }` }]));
    expect([cyc.tokens.map((t) => t.path.join(".")), cyc.dropped]).toEqual([["c"], { count: 2, first: ["b: a circular reference: b → a → b", "a: a circular reference: a → b → a"] }]);
  });

  test("few variables: the most used literals suggested with neutral names, none twice, a token's value not again", async () => {
    const css = `:root { --space-1: 8px; }\nbody { color: #222; background: #fafafa; font-family: "Inter", sans-serif }\n.a { color: #222; border: 1px solid #ddd; padding: 8px 16px; border-radius: 4px; fill: #f60 }\n.b { color: #555; padding: 16px; margin: 24px; font-weight: 600; font-size: 14px; transition: all .2s }\ncode { font-family: Menlo, monospace }`;
    const d = await inferDraft(collect([{ path: "a.css", text: css }]));
    const t = JSON.parse(d.files["tokens.json"]!);
    expect(t.color).toEqual({ text: { $type: "color", $value: "#222222" }, bg: { $type: "color", $value: "#fafafa" }, border: { $type: "color", $value: "#dddddd" }, c1: { $type: "color", $value: "#ff6600" }, "text-2": { $type: "color", $value: "#555555" } });
    expect(t.space).toEqual({ 1: { $type: "dimension", $value: "8px" }, 2: { $type: "dimension", $value: "16px" }, 3: { $type: "dimension", $value: "24px" } });
    expect([t.font.sans.$value, t.font.mono.$value, t.font["weight-600"].$value, t.font["size-1"].$value, t.radius["1"].$value, t.motion["duration-1"].$value])
      .toEqual([["Inter", "sans-serif"], ["Menlo", "monospace"], 600, "14px", "4px", ".2s"]);
    expect([d.fromVars, d.suggested]).toEqual([1, 13]);
    expect((await sysOf(d.files))!.errors).toEqual([]);
  });

  test("the size cut keeps the files whole and within the answer's size", async () => {
    const css = `:root {\n${Array.from({ length: 400 }, (_, i) => ` --color-c${i}: #${(i * 4099).toString(16).padStart(6, "0").slice(0, 6)};`).join("\n")}\n}`;
    const d = await inferDraft(collect([{ path: "a.css", text: css }]), 4096);
    const size = Object.values(d.files).reduce((s, x) => s + x.length, 0);
    expect(size).toBeLessThanOrEqual(4096);
    expect(d.cut).toBeGreaterThan(300);
    expect(d.tokens.length + d.cut).toBe(400);
    expect(Object.keys(JSON.parse(d.files["tokens.json"]!).color).length).toBe(d.tokens.length);
  });
});

describe("reading the folder", () => {
  test("skips node_modules, build output, hidden folders and links; stylesheets before markup; notes a Tailwind config", async () => {
    const fs = memFs({
      "b.html": "<style>a{color:#fff}</style>", "a.css": ":root{--x:#fff}", "x.min.css": "a{}", "src/c.scss": "$y: 1px;", "src/v.vue": "<style>b{}</style>",
      "node_modules/p/a.css": "", "dist/a.css": "", ".git/a.css": "", ".pi/a.css": "", "vendor/a.css": "", "tailwind.config.js": "module.exports = {}", "notes.txt": "",
    }, ["linked.css"]);
    const r = await readStyles(fs);
    expect(r.files.map((f) => f.path)).toEqual(["a.css", "src/c.scss", "b.html", "src/v.vue"]);
    expect([r.configs, r.capped, r.bytes]).toEqual([["tailwind.config.js"], [], r.files.reduce((s, f) => s + f.text.length, 0)]);
    expect(fs.reads).not.toContain("linked.css");
  });

  test("caps: files, a file's size, the total, the depth", async () => {
    const many = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`s${String(i).padStart(2, "0")}.css`, "a{}"]));
    const lim = { ...SCAN_LIMITS, files: 5, fileBytes: 50, totalBytes: 1000, depth: 2 };
    const r = await readStyles(memFs({ ...many, "big.css": "x".repeat(60), "a/b/c/deep.css": "a{}", "a/b/ok.css": "a{}" }), lim);
    expect([r.files.length, r.tooBig, r.capped]).toEqual([5, 1, ["depth (at most 2 folders down)", "files (at most 5)"]]);
    const t = await readStyles(memFs({ "a.css": "x".repeat(40), "b.css": "x".repeat(40) }), { ...lim, totalBytes: 60 });
    expect([t.files.length, t.capped]).toEqual([1, [`bytes (at most ${60 / 1024 / 1024} MiB)`]]);
  });
});

describe("the answer", () => {
  test("the summary: what was read and found, the draft as JSON, nothing written; an empty project; an existing system", async () => {
    const r = await scanStyles(memFs({ "src/app.css": `:root { --color-bg: #fff; }\n.dark { --color-bg: #000; }\nbody { color: #111; }`, "tailwind.config.ts": "" }));
    const text = scanSummary(r);
    expect(text).toStartWith("Design system draft from the project's styles (a static read of the files; nothing was written).\nRead: 1 files (1 .css), ");
    expect(text).toContain("Tailwind config (not read: a JS config is not run): tailwind.config.ts.");
    expect(text).toContain("Most used colors: #111111 (1×, text, e.g. src/app.css:3).");
    expect(text).toContain("Draft: 2 tokens (1 from variables, 1 suggested from the most used literal values); modes: default, dark.");
    expect(text).toContain('.pi/design/tokens.json:\n```json\n{\n  "color": {\n    "bg": {"$type":"color","$value":"#fff"},\n    "text": {"$type":"color","$value":"#111111"}\n  }\n}\n```');
    expect(text).toContain('.pi/design/tokens.dark.json:\n```json\n{\n  "color": {\n    "bg": {"$value":"#000"}\n  }\n}\n```');
    expect(text).toContain("Only after they agree, write .pi/design/tokens.json and tokens.dark.json with your file tools, then call design({action: \"system\"})");
    expect(text).not.toContain("already exists");
    expect(scanSummary(r, true)).toContain("Note: .pi/design/tokens.json already exists");
    const none = scanSummary(await scanStyles(memFs({ "README.md": "" })));
    expect(none).toContain("No stylesheets (.css, .scss, .less), <style> blocks (.html, .vue, .svelte) or Figma files with tokens (.fig) were found");
    expect(none).not.toContain("```");
  });

  test("the tool's action scan: through the call's env (listDir \".\", relative paths), masked, refused where design mode is not open", async () => {
    maskingOn();
    const SECRET = "scan-secret-value-0123456789abcdef";
    registerSecret(SECRET, "test");
    const files: Record<string, string> = { "src/a.css": `:root { --color-bg: #fff; --api: ${SECRET}; }` };
    const calls: string[] = [];
    const env = {
      async listDir(p: string) { calls.push(`list ${p}`); const fs = memFs(files); return { ok: true, value: (await fs.list(p === "." ? "" : p))!.map((e) => ({ ...e, path: e.name, mtimeMs: 0 })) }; },
      async readTextFile(p: string) { calls.push(`read ${p}`); return p in files ? { ok: true, value: files[p] } : { ok: false, error: new Error("not found") }; },
    };
    expect(await scanFsOf({ env }, {}).list("")).toEqual([{ name: "src", kind: "directory", size: 0 }]);
    calls.length = 0;
    let opened = true;
    const tool: any = createDesignTool({ store: {} as any, checker: { check: async () => undefined as any }, opened: async () => opened });
    const r = await tool.execute({ action: "scan" }, { env, conversationId: "1" }, {});
    const text = r.output[0].text as string;
    expect([r.isError, r.details]).toEqual([undefined, { designScan: { files: 1, tokens: 1, modes: ["default"] } }]);
    expect(text).toContain("- left out: --api: [REDACTED] (not a value the system takes)");
    expect(text).not.toContain(SECRET);
    expect(calls).toEqual(["list .", "list src", "read src/a.css", "read .pi/design/tokens.json"]);
    opened = false;
    expect((await tool.execute({ action: "scan" }, { env, conversationId: "1" }, {})).output[0].text).toBe(NOT_OPENED);
  });
});
