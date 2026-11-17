// Figma .fig files in the design system scan (Stage 4.7t, D232; src/design/fig.ts, src/design/scan-fig.ts, scan.ts):
// the container (a bare fig-kiwi container with deflate or zstd chunks, a ZIP holding canvas.fig), the kiwi schema and
// message (enums by name, no prototype), the variables (collections, modes, aliases), the styles, the draft (deeper
// paths, Figma first, no suggestions, it loads without errors), and the bounds that make a broken or hostile file a
// note: not a Figma file, cut short, a ZIP claim over the cap, a decompression bomb, a long list, deep nesting, too many
// values, the time. Every file is built by tests/helpers/fig.ts; none is downloaded. Pure: no server.
// Run: bun test tests/design-fig.test.ts
import { describe, expect, test } from "bun:test";
import { deflateRawSync, zstdCompressSync } from "node:zlib";
import { decodeFig, FigError, FIG_LIMITS, type FigLimits } from "../src/design/fig.ts";
import { figTokens, modeNameOf, nameFor, slug } from "../src/design/scan-fig.ts";
import { inferDraft, newFacts, scanStyles, scanSummary, type ScanFs } from "../src/design/scan.ts";
import { loadSystem } from "../src/design/system.ts";
import { color, DEFS, designNodes, guid, kiwiFile, messageBytes, schemaBytes, zipFile, type Def } from "./helpers/fig.ts";

/** A folder from {path: text | bytes}. */
function memFs(files: Record<string, string | Buffer>, o: { noBytes?: boolean } = {}): ScanFs & { byteReads: string[] } {
  const byteReads: string[] = [];
  return {
    byteReads,
    async list(dir) {
      const pre = dir ? `${dir}/` : "";
      const out = new Map<string, { name: string; kind: string; size: number }>();
      for (const p of Object.keys(files)) {
        if (!p.startsWith(pre)) continue;
        const rest = p.slice(pre.length), i = rest.indexOf("/");
        const name = i < 0 ? rest : rest.slice(0, i);
        out.set(name, { name, kind: i >= 0 ? "directory" : "file", size: i < 0 ? files[p]!.length : 0 });
      }
      return [...out.values()];
    },
    async read(p) { const f = files[p]; return typeof f === "string" ? f : f?.toString("utf8"); },
    ...(o.noBytes ? {} : { async readBytes(p: string) { byteReads.push(p); const f = files[p]; return f === undefined ? undefined : new Uint8Array(typeof f === "string" ? Buffer.from(f) : f); } }),
  };
}
const why = (f: () => unknown) => { try { f(); return "decoded"; } catch (e) { return e instanceof FigError ? e.message : `other: ${String(e)}`; } };
const sysOf = (files: Record<string, string>) => loadSystem({ read: async (n) => files[n], list: async () => Object.keys(files) });

describe("the container and the kiwi message", () => {
  test("a bare container (deflate), the same with a zstd data chunk, and a ZIP of canvas.fig (stored and deflate) decode alike", () => {
    const bare = decodeFig(kiwiFile(designNodes()));
    expect([bare.container, bare.nodes.length, bare.entries]).toEqual(["kiwi", designNodes().length, []]);
    // enums by their names, as Figma writes node types; objects without a prototype
    expect(bare.nodes.map((n) => n.type).slice(0, 4)).toEqual(["DOCUMENT", "FRAME", "SYMBOL", "VARIABLE_SET"]);
    expect(Object.getPrototypeOf(bare.nodes[0])).toBe(null);
    const z = decodeFig(kiwiFile(designNodes(), { zstd: true }));
    expect(JSON.stringify(z.nodes)).toBe(JSON.stringify(bare.nodes));
    for (const deflate of [false, true]) {
      const zip = decodeFig(zipFile({ "meta.json": Buffer.from("{}"), "canvas.fig": kiwiFile(designNodes()), "images/abc": Buffer.from("png") }, { deflate }));
      expect([zip.container, zip.entries, JSON.stringify(zip.nodes) === JSON.stringify(bare.nodes)]).toEqual(["zip", ["meta.json", "canvas.fig", "images/abc"], true]);
    }
    // a field named __proto__ is a plain key
    const defs: Def[] = [{ name: "Node", kind: "MESSAGE", fields: [["__proto__", "string"], ["type", "string"]] }, { name: "Message", kind: "MESSAGE", fields: [["nodeChanges", "Node", true]] }];
    const p = decodeFig(kiwiFile([], { defs, data: deflateRawSync(messageBytes({ nodeChanges: [JSON.parse('{"__proto__": "x", "type": "FRAME"}')] }, defs)) }));
    expect([p.nodes.length, Object.getPrototypeOf(p.nodes[0]), ({} as any).polluted]).toEqual([1, null, undefined]);
  });

  test("a broken or hostile file is a FigError with a reason, never decoded further", () => {
    const good = kiwiFile(designNodes());
    const small = (o: Partial<FigLimits>) => ({ ...FIG_LIMITS, ...o });
    expect(why(() => decodeFig(new Uint8Array()))).toBe("the file is empty");
    expect(why(() => decodeFig(Buffer.from("<html>not a figma file</html>")))).toContain("it is not a Figma file");
    expect(why(() => decodeFig(good.subarray(0, 40)))).toMatch(/a chunk claims \d+ bytes/);
    expect(why(() => decodeFig(good, small({ file: 100 })))).toMatch(/more than the 100 the scan reads/);
    expect(why(() => decodeFig(zipFile({ "other.txt": Buffer.from("x") })))).toBe("it is a ZIP with no canvas.fig in it");
    expect(why(() => decodeFig(Buffer.concat([Buffer.from("PK"), Buffer.alloc(40)])))).toBe("it is a ZIP without a central directory");
    // a ZIP entry that claims more than the cap is refused before it is inflated; one that inflates past its claim stops at it
    expect(why(() => decodeFig(zipFile({ "canvas.fig": good }, { deflate: true, claim: { "canvas.fig": 2 ** 31 } })))).toMatch(/claims 2147483648 bytes/);
    expect(why(() => decodeFig(zipFile({ "canvas.fig": good }, { deflate: true, claim: { "canvas.fig": 100 } })))).toMatch(/bigger than 100 bytes/);
    // decompression bombs: 64 MiB of zeros in a few KB (deflate and zstd), stopped at the ceiling, never made whole
    const zeros = Buffer.alloc(64 * 1024 * 1024);
    const t0 = Date.now();
    expect(why(() => decodeFig(kiwiFile([], { data: deflateRawSync(zeros) }), small({ raw: 4 * 1024 * 1024 })))).toMatch(/its data is not deflate or zstd, or it is bigger than/);
    expect(why(() => decodeFig(kiwiFile([], { data: zstdCompressSync(zeros) }), small({ raw: 4 * 1024 * 1024 })))).toMatch(/its data is zstd that does not decompress within/);
    expect(Date.now() - t0).toBeLessThan(5000);
    expect(why(() => decodeFig(kiwiFile([], { data: Buffer.from("not compressed at all") })))).toMatch(/not deflate or zstd/);
    // the schema: unknown kinds and types
    expect(why(() => decodeFig(kiwiFile([], { schema: deflateRawSync(Buffer.from([1, 0x41, 0, 7, 0])) })))).toBe("its schema has a definition of an unknown kind");
    // a list longer than the cap, the values cap, the time, the nesting
    const many = Array.from({ length: 300 }, (_, i) => ({ guid: guid(9, i), type: "FRAME", name: `f${i}` }));
    expect(why(() => decodeFig(kiwiFile(many), small({ list: 100 })))).toBe("its data claims a list of 300 values");
    expect(why(() => decodeFig(kiwiFile(many), small({ values: 1000 })))).toBe("it holds more than 1000 values, more than a design system needs");
    expect(why(() => decodeFig(kiwiFile(many), small({ ms: -1 })))).toMatch(/took longer than/);
    const deep: Def[] = [{ name: "N", kind: "MESSAGE", fields: [["n", "N"]] }, { name: "Message", kind: "MESSAGE", fields: [["nodeChanges", "N", true]] }];
    let nest: any = {};
    for (let i = 0; i < 40; i++) nest = { n: nest };
    expect(why(() => decodeFig(kiwiFile([], { defs: deep, data: deflateRawSync(messageBytes({ nodeChanges: [nest] }, deep)) })))).toBe("its data nests deeper than 32 levels");
    // a byte list that claims more than the data holds; a string without its end
    const blob = messageBytes({ type: 1, nodeChanges: [{ guid: guid(1, 1), blob: Buffer.from("abc") }] });
    const cut = Buffer.from(blob); cut[cut.indexOf(3, 4)] = 120;
    expect(why(() => decodeFig(kiwiFile([], { data: deflateRawSync(cut) })))).toMatch(/claims 120 bytes|ends in the middle/);
  });
});

describe("tokens from the file", () => {
  test("variables: collections, the dark mode, a mode of its own, an alias, numbers, a font; styles: typography, shadow, color; the rest counted", () => {
    const t = figTokens(decodeFig(kiwiFile(designNodes())), "brand/design.fig");
    const by = Object.fromEntries(t.tokens.map((x) => [x.path.join("."), [x.type, x.modes]]));
    expect(by).toEqual({
      "color.brand.primary": ["color", { default: "#1a73e8", dark: "#8ab4f8", "brand-x": "#ff0066" }],
      "color.text.default": ["color", { default: "#1f2328", dark: "#f0f0f0" }],
      "color.link": ["color", { default: "{color.brand.primary}" }],
      "space.sm": ["dimension", { default: "8px" }],
      "radius.card": ["dimension", { default: "12px" }],
      "font.body": ["fontFamily", { default: ["Inter"] }],
      "color.overlay": ["color", { default: "#00000080" }],
      "type.heading.h1": ["typography", { default: { fontFamily: "Inter", fontSize: "32px", fontWeight: 600, lineHeight: 1.2, letterSpacing: "-0.02em" } }],
      "shadow.card": ["shadow", { default: { color: "#00000033", offsetX: "0px", offsetY: "2px", blur: "8px", spread: "0px" } }],
      "color.surface": ["color", { default: "#ffffff" }],
    });
    expect(t.modes).toEqual(["dark", "brand-x"]);
    expect(t.line).toContain("Figma: read brand/design.fig: 1 collection, 9 variables (4 colors, 2 numbers, 2 texts), 3 styles (1 typography, 1 shadow, 1 color).");
    expect(t.line).toContain("Not imported: 3 layers (1 frame, 1 component) and no images.");
    expect(t.line).toContain("2 text or boolean variables made no token");
    expect(t.line).toContain("1 fill style made no token");
  });

  test("names: slashes to paths, group words dropped, unsafe characters and reserved names made safe; modes; a token that is also a group moves to .base", () => {
    expect([slug("Brand Primary!"), slug("Ünïcode/x"), slug("--"), modeNameOf("High Contrast (AA)"), modeNameOf("☃")]).toEqual(["brand-primary", "unicode-x", "", "high-contrast-aa", "mode"]);
    expect(nameFor("color", "Colours/Brand/Primary").path).toEqual(["color", "brand", "primary"]);
    expect(nameFor("number", "Spacing/lg")).toEqual({ path: ["space", "lg"], measure: "length" });
    expect(nameFor("number", "Font Weight/Bold")).toEqual({ path: ["font-weight", "bold"], measure: "weight" });
    expect([nameFor("color", "a/__proto__").path, nameFor("color", "a/Constructor").path]).toEqual([["color", "a", "proto"], ["color", "a", "constructor-token"]]);
    const L = guid(1, 1), D = guid(1, 2), set = { guid: guid(1, 10) };
    const v = (local: number, name: string, resolved: string, value: Record<string, unknown>, dark?: Record<string, unknown>) => ({ guid: guid(2, local), type: "VARIABLE", name, variableSetID: set, variableResolvedType: resolved, variableDataValues: { entries: [{ modeID: L, variableData: { value } }, ...(dark ? [{ modeID: D, variableData: { value: dark } }] : [])] } });
    const t = figTokens(decodeFig(kiwiFile([
      { guid: guid(1, 10), type: "VARIABLE_SET", name: "C", variableSetModes: [{ id: L, name: "Dark" }, { id: D, name: "Default" }] },
      v(1, "Colors/Brand", "COLOR", { colorValue: color("#111111") }, { colorValue: color("#222222") }),
      v(2, "Colors/Brand/Hover", "COLOR", { colorValue: color("#333333") }),
      v(3, "Colors/Brand/Hover", "COLOR", { colorValue: color("#444444") }),
      v(4, "Font Weight/Bold", "FLOAT", { floatValue: 700 }),
      v(5, "Colors/Gone", "COLOR", { alias: { guid: guid(9, 9) } }),
    ])), "x.fig");
    expect(t.tokens.map((x) => [x.path.join("."), x.type, x.modes])).toEqual([
      // (Stage 4.9h) a dark-first file: Dark is the default; a mode named Default is kept as a mode of its own, numbered
      ["color.brand.base", "color", { default: "#111111", "default-2": "#222222" }],
      ["color.brand.hover", "color", { default: "#333333" }],
      ["color.brand.hover-2", "color", { default: "#444444" }],
      ["font-weight.bold", "fontWeight", { default: 700 }],
    ]);
    // a dark-first file says so
    expect(t.modes).toEqual(["default-2"]);
    expect(t.line).toContain("The file's default modes are dark");
    expect(t.line).toContain("1 variable had no value the system takes in the default mode");
  });
});

// (Stage 4.9h) values a file's modes, names and aliases must not lose: each case after pi-pocket (MIT) 0.28.x
// test/design-fig.test.ts (eb5da82a, d9973142, 10186558, 30fe38a9, 184b214c, 9292a0f8, f0a5a9f6, 6c4cafa1), read
// through the draft and loaded as the system the person would save
describe("no value lost: modes, names, aliases", () => {
  type G = ReturnType<typeof guid>;
  const COLORS = guid(10, 1), [LIGHT, DARK, HC, M4] = [guid(10, 2), guid(10, 3), guid(10, 4), guid(10, 5)];
  const modeSet = (id: G, modes: [G, string][]) => ({ guid: id, type: "VARIABLE_SET", name: "Set", variableSetModes: modes.map(([m, name]) => ({ id: m, name })) });
  const variable = (id: G, name: string, resolved: string, values: [G, Record<string, unknown>][], set: G = COLORS) => ({
    guid: id, type: "VARIABLE", name, variableSetID: { guid: set }, variableResolvedType: resolved,
    variableDataValues: { entries: values.map(([modeID, value]) => ({ modeID, variableData: { value } })) },
  });
  const paint = (hex: string) => ({ colorValue: color(hex) });
  /** The system the draft of `nodes` loads as: a token's CSS in a mode, through its references. */
  async function systemOf(...nodes: Record<string, unknown>[]) {
    const draft = await inferDraft(newFacts(), undefined, [figTokens(decodeFig(kiwiFile(nodes)), "t.fig")]);
    const sys = (await sysOf(draft.files))!;
    const value = (name: string, mode = "default"): string | undefined => {
      const v = sys.tokens.find((t) => t.name === name)?.modes[mode];
      return v?.alias ? value(v.alias, mode) : v?.css;
    };
    return { draft, sys, value, names: sys.tokens.map((t) => t.name) };
  }

  test("a variable named like a group takes a free name, not another variable's (eb5da82a); a name is taken by its CSS variable (10186558, 9292a0f8)", async () => {
    const brand = guid(1, 2);
    const a = await systemOf(
      modeSet(COLORS, [[LIGHT, "Light"]]),
      variable(brand, "Colors/Brand", "COLOR", [[LIGHT, paint("#111111")]]),
      variable(guid(1, 3), "Colors/Brand/Default", "COLOR", [[LIGHT, paint("#222222")]]),
      variable(guid(1, 4), "Colors/Brand/Base", "COLOR", [[LIGHT, paint("#333333")]]),
      variable(guid(1, 5), "Colors/Text", "COLOR", [[LIGHT, { alias: { guid: brand } }]]),
    );
    expect([a.sys.errors, a.draft.dropped.count]).toEqual([[], 0]);
    expect(a.names.filter((n) => n.startsWith("color.brand")).map((n) => a.value(n)).sort()).toEqual(["#111111", "#222222", "#333333"]);
    expect(a.value("color.text")).toBe("#111111");
    // color.brand.primary and color.brand-primary are both --color-brand-primary; color.brand moved down is not color.brand-base's
    const b = await systemOf(
      modeSet(COLORS, [[LIGHT, "Light"]]),
      variable(guid(1, 2), "Colors/Brand/Primary", "COLOR", [[LIGHT, paint("#333333")]]),
      variable(guid(1, 3), "Colors/Brand-Primary", "COLOR", [[LIGHT, paint("#444444")]]),
      variable(guid(1, 4), "Colors/Ink", "COLOR", [[LIGHT, paint("#111111")]]),
      variable(guid(1, 5), "Colors/Ink/X", "COLOR", [[LIGHT, paint("#222222")]]),
      variable(guid(1, 6), "Colors/Ink-Base", "COLOR", [[LIGHT, paint("#555555")]]),
    );
    expect([b.sys.errors, b.draft.dropped.count]).toEqual([[], 0]);
    expect(b.names.map((n) => b.value(n)).sort()).toEqual(["#111111", "#222222", "#333333", "#444444", "#555555"]);
  });

  test("a mode keeps its values when another collection's first mode has its name (d9973142)", async () => {
    const sizes = guid(11, 1), [desk, mob] = [guid(11, 2), guid(11, 3)];
    const s = await systemOf(
      modeSet(sizes, [[desk, "Desktop"], [mob, "Mobile"]]),
      modeSet(COLORS, [[LIGHT, "Mobile"]]),
      variable(guid(1, 2), "Colors/Paper", "COLOR", [[LIGHT, paint("#ffffff")]]),
      variable(guid(2, 1), "Spacing/Base", "FLOAT", [[desk, { floatValue: 8 }], [mob, { floatValue: 4 }]], sizes),
    );
    expect([s.value("space.base"), s.value("space.base", "mobile")]).toEqual(["8px", "4px"]);
  });

  test("the plain Dark is the dark mode and another dark-named mode one of its own, in any order, light first or dark first (30fe38a9, 184b214c, 9292a0f8)", async () => {
    const paper = (...modes: [G, string][]) => systemOf(modeSet(COLORS, modes),
      variable(guid(1, 2), "Colors/Paper", "COLOR", [[LIGHT, paint("#ffffff")], [DARK, paint("#1a1b26")], [HC, paint("#000000")]]));
    const high: [G, string] = [HC, "Dark high contrast"];
    const at = async (p: ReturnType<typeof paper>) => { const s = await p; return ["default", "dark", "light", "dark-high-contrast"].map((m) => s.sys.modes.includes(m) ? s.value("color.paper", m) : undefined); };
    // light first: Light is the default
    expect(await at(paper([LIGHT, "Light"], [DARK, "Dark"], high))).toEqual(["#ffffff", "#1a1b26", undefined, "#000000"]);
    expect(await at(paper([LIGHT, "Light"], high, [DARK, "Dark"]))).toEqual(["#ffffff", "#1a1b26", undefined, "#000000"]);
    // dark first: the plain Dark is the default (tokens.json holds the dark values), Light a mode of its own
    expect(await at(paper([DARK, "Dark"], [LIGHT, "Light"], high))).toEqual(["#1a1b26", undefined, "#ffffff", "#000000"]);
    expect(await at(paper(high, [DARK, "Dark"], [LIGHT, "Light"]))).toEqual(["#1a1b26", undefined, "#ffffff", "#000000"]);
  });

  test("a collection's Light mode is the default and its Dark mode dark, whatever their order (9292a0f8)", async () => {
    const night = guid(12, 1), [bd, bl] = [guid(12, 2), guid(12, 3)];
    const s = await systemOf(
      modeSet(COLORS, [[LIGHT, "Light"], [DARK, "Dark"]]),
      modeSet(night, [[bd, "Brand Dark"], [bl, "Brand Light"]]),
      variable(guid(1, 2), "Colors/Ink", "COLOR", [[bd, paint("#eeeeee")], [bl, paint("#111111")]], night),
    );
    expect([s.value("color.ink"), s.value("color.ink", "dark")]).toEqual(["#111111", "#eeeeee"]);
  });

  test("two modes of one name in a collection stay two modes, and a long mode name is cut whole (9292a0f8)", async () => {
    const s = await systemOf(
      modeSet(COLORS, [[LIGHT, "Default"], [DARK, "Mobile"], [HC, "mobile"], [M4, `${"a".repeat(31)} b`]]),
      variable(guid(1, 2), "Colors/Ink", "COLOR", [[LIGHT, paint("#111111")], [DARK, paint("#222222")], [HC, paint("#333333")], [M4, paint("#444444")]]),
    );
    expect([s.value("color.ink"), s.value("color.ink", "mobile"), s.value("color.ink", "mobile-2"), s.value("color.ink", "a".repeat(31))]).toEqual(["#111111", "#222222", "#333333", "#444444"]);
  });

  test("an alias to a variable of another type copies its value, in each mode, through other collections (9292a0f8, f0a5a9f6, 6c4cafa1)", async () => {
    const numbers = guid(13, 1), [nl, nd] = [guid(13, 2), guid(13, 3)], scale = guid(14, 1), one = guid(14, 2);
    const four = guid(3, 1), gap = guid(3, 2);
    const s = await systemOf(
      modeSet(COLORS, [[LIGHT, "Light"], [DARK, "Dark"]]),
      modeSet(numbers, [[nl, "Light"], [nd, "Dark"]]),
      modeSet(scale, [[one, "Value"]]),
      variable(four, "Primitives/4", "FLOAT", [[nl, { floatValue: 4 }], [nd, { floatValue: 8 }]], numbers),
      variable(guid(3, 3), "Spacing/Small", "FLOAT", [[LIGHT, { alias: { guid: four } }], [DARK, { alias: { guid: four } }]]),
      // through a collection of one mode, and from one: the dark mode of what they read
      variable(gap, "Scale/Gap", "FLOAT", [[one, { alias: { guid: four } }]], scale),
      variable(guid(3, 4), "Spacing/Gap", "FLOAT", [[LIGHT, { alias: { guid: gap } }], [DARK, { alias: { guid: gap } }]]),
      variable(guid(3, 5), "Radius/Small", "FLOAT", [[one, { alias: { guid: four } }]], scale),
    );
    expect(s.sys.errors).toEqual([]);
    for (const name of ["space.small", "space.gap", "radius.small"]) expect([name, s.value(name), s.value(name, "dark")]).toEqual([name, "4px", "8px"]);
    // a reference of one type stays a reference
    expect(s.sys.tokens.find((t) => t.name === "number.scale.gap")?.modes.default?.alias).toBe("number.primitives.4");
  });
});

describe("the scan with Figma files", () => {
  test("a .fig beside stylesheets: its tokens first (their names win), deeper paths, its modes, no suggestions; the draft loads without errors", async () => {
    const fs = memFs({
      "design/tokens.fig": kiwiFile(designNodes()),
      "src/app.css": ":root { --color-link: #ff0000; --brand: #00ff00; }\n.a { color: #123456; padding: 4px; }",
    });
    const r = await scanStyles(fs);
    expect(fs.byteReads).toEqual(["design/tokens.fig"]);
    expect(r.figs).toEqual([{ path: "design/tokens.fig", line: expect.stringContaining("Figma: read design/tokens.fig"), tokens: 10 }]);
    expect([r.draft.fromFig, r.draft.fromVars, r.draft.suggested]).toEqual([10, 1, 0]);
    expect(r.draft.dropped.first).toContain("--color-link: the name is taken");
    expect(r.draft.modes).toEqual(["default", "dark", "brand-x"]);
    const sys = await sysOf(r.draft.files);
    expect(sys!.errors).toEqual([]);
    expect(sys!.modes).toEqual(["default", "brand-x", "dark"]);
    const tok = (n: string) => sys!.tokens.find((t) => t.name === n);
    expect([tok("color.brand.primary")?.modes.dark?.css, tok("color.link")?.modes.default?.css, tok("type.heading.h1")?.modes.default?.css, tok("shadow.card")?.cssVar, tok("brand")?.modes.default?.css])
      .toEqual(["#8ab4f8", "var(--color-brand-primary)", "600 32px/1.2 \"Inter\"", "--shadow-card", "#00ff00"]);
    // the files: one token per line, groups nested over lines
    expect(r.draft.files["tokens.json"]).toContain('  "color": {\n    "brand": {\n      "primary": {"$type":"color","$value":"#1a73e8"}');
    const text = scanSummary(r);
    expect(text).toContain("Figma: read design/tokens.fig: 1 collection");
    expect(text).toContain("Draft: 11 tokens (10 from Figma, 1 from variables)");
  });

  test("only a .fig: a draft from it alone; one that cannot be read is a note; more than four, the rest counted; no byte reader: noted", async () => {
    const only = await scanStyles(memFs({ "a.fig": kiwiFile(designNodes(), { zstd: true }) }));
    expect([only.read.files.length, only.draft.tokens.length]).toEqual([0, 10]);
    expect(scanSummary(only)).toContain(".pi/design/tokens.json:");
    const bad = await scanStyles(memFs({ "a.fig": Buffer.from("garbage bytes"), "b.css": ":root { --x: #fff; }" }));
    expect(bad.figs).toEqual([{ path: "a.fig", error: expect.stringContaining("it is not a Figma file"), tokens: 0 }]);
    expect(scanSummary(bad)).toContain("Figma: a.fig could not be read: it is not a Figma file");
    expect(bad.draft.tokens.map((t) => t.path.join("."))).toEqual(["x"]);
    const five: Record<string, Buffer> = {};
    for (let i = 1; i <= 5; i++) five[`f${i}.fig`] = Buffer.from("x");
    const many = await scanStyles(memFs(five));
    expect([many.figs.length, many.read.figsOver]).toEqual([4, 1]);
    expect(scanSummary(many)).toContain("Figma: 1 more .fig files not read");
    const none = await scanStyles(memFs({ "a.fig": kiwiFile(designNodes()) }, { noBytes: true }));
    expect(none.figs).toEqual([{ path: "a.fig", error: "not read here", tokens: 0 }]);
    // a file larger than the cap is not read at all
    const big = memFs({ "big.fig": Buffer.alloc(FIG_LIMITS.file + 1) });
    const r = await scanStyles(big);
    expect([big.byteReads, r.figs[0]!.error]).toEqual([[], `it is ${FIG_LIMITS.file + 1} bytes, more than the ${FIG_LIMITS.file} the scan reads`]);
  });
});

// (keeps the schema helper honest: the test's own schema reads back as written)
test("the test's schema writer round-trips through the reader's definitions", () => {
  const d = decodeFig(kiwiFile([{ guid: guid(1, 2), type: "STYLE", styleType: "FILL", name: "n" }]));
  expect([d.nodes[0]!.type, d.nodes[0]!.styleType, schemaBytes().length > 100, DEFS.length]).toEqual(["STYLE", "FILL", true, DEFS.length]);
});
