// The System view's edits of token values (Stage 4.5d, D211): src/design/system-edit.ts without a server (the request
// checked, the edits applied to the files' text by position — formatting, other keys and their order kept, a mode file
// given a token it did not have under its own groups —, refusals: a mode the system lacks, a path that is not a token,
// a type not edited here, a value not of the token's type; the errors an edit would add) and PUT …/design/system over
// HTTP (the route: the switch, Origin and 415, compare-and-swap on the files' sha256, a known secret, 422 for an error
// the edits would add, links and folders outside the project refused, the session at work, the file written and the
// new state answered). Stub server, real file helpers. Run: bun test tests/design-system-edit.test.ts
// Stage 4.6c (D214): ops — a token added (under its groups, $type unless the group gives it), removed (from every
// file, the groups it leaves empty pruned; refused while a token refers to it), renamed (in place within its group,
// moved with its bytes across groups, $type kept, every {reference} in every token file rewritten), over HTTP too.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { applySystemEdits, applySystemOps, hasToken, jsonInline, memoryFs, newErrors, readSystemState, sameBase, sha256Text, SystemEditError, systemEditsOf, tokensReferring } from "../src/design/system-edit.ts";
import { loadSystem } from "../src/design/system.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { gate } from "./helpers/gate.ts";
import { client } from "./helpers/http.ts";
import { maskingOn } from "./helpers/masking.ts";
import { startServer, waitLog, type Srv } from "./helpers/server.ts";

const H = (c: string) => c.repeat(64);
const BASE_TEXT = `{
  "color": {
    "$type": "color",
    "gray": {
      "100": { "$value": "#f6f8fa" },
      "50": { "$value": "#ffffff" },
      "900": { "$value": "#1f2328" }
    },
    "text": { "$value": "{color.gray.900}", "$extensions": { "piayn": { "contrast": { "on": "{color.gray.50}", "min": 4.5 } } } },
    "alias": { "$value": "{color.gray.100}" }
  },
  "space": { "$type": "dimension", "s": { "$value": { "value": 8, "unit": "px" }, "$description": "small" } },
  "font": { "body": { "$type": "fontFamily", "$value": ["Inter", "sans-serif"] }, "bold": { "$type": "fontWeight", "$value": "bold" } },
  "motion": { "ease": { "$type": "cubicBezier", "$value": [0.2, 0, 0, 1] }, "fast": { "$type": "duration", "$value": "120ms" } },
  "shadow": { "card": { "$type": "shadow", "$value": { "color": "{color.gray.900}", "offsetX": "0", "offsetY": "2px", "blur": "8px", "spread": "0" } } },
  "odd": { "$type": "spacing", "$value": "x" },
  "loose": { "$value": "{color.gray.50}" }
}
`;
const DARK_TEXT = "{\n\t\"color\": {\n\t\t\"gray\": {\n\t\t\t\"900\": { \"$value\": \"#f5f5f5\" }\n\t\t}\n\t}\n}\n";
const filesOf = (o: Record<string, string>) => new Map(Object.entries(o));
const sysOf = async (files: Map<string, string>) => (await loadSystem(memoryFs(files)))!;

// Stage 6.2p (D345, the review of 6.2l): src/design/system.ts's own clip cut the files' text raw into its messages (a
// JSON.parse error quotes the file; a name, a value), which reach the model through the design tool's answer: a known
// value across the cut showed its start
describe("src/design/system.ts messages (Stage 6.2p)", () => {
  test("a tokens file's JSON error quoting a known value across the 120 cut shows no part of it", async () => {
    maskingOn();
    const { registerSecret } = await import("../src/mask.ts");
    const K = "Q62pDesignTz4Wq8Lm7"; // synthetic, at most 42 characters (tests/shell.test.ts "5.9r" in a serial run); one word
    registerSecret(K, "design test value");
    const bad = `{"color": {"x": ${"y".repeat(65)}${K}} }`; // (an unquoted word: JSON.parse quotes it in its message)
    const s = await loadSystem(memoryFs(new Map([["tokens.json", bad]])));
    const msgs = JSON.stringify([...(s?.errors ?? []), ...(s?.warnings ?? [])]);
    expect([msgs.includes("not JSON"), msgs.includes(K.slice(0, 6))]).toEqual([true, false]);
  });
});

describe("src/design/system-edit.ts", () => {
  test("systemEditsOf: base and edits checked into new objects; bad shapes 400 bad_system_edit", () => {
    const ok = systemEditsOf({ base: { "tokens.json": H("a") }, edits: [{ mode: "default", path: "color.gray.900", value: "#000000" }] });
    expect(ok).toEqual({ base: { "tokens.json": H("a") }, edits: [{ mode: "default", path: "color.gray.900", value: "#000000" }], ops: [] });
    // (Stage 4.6c) ops alone, or with edits
    const ops = [{ op: "add", path: "color.new", type: "color", value: "#123456" }, { op: "remove", path: "color.alias" }, { op: "rename", path: "space.s", to: "space.small" }];
    expect(systemEditsOf({ base: { "tokens.json": H("a") }, ops })).toEqual({ base: { "tokens.json": H("a") }, edits: [], ops });
    const bad = (body: unknown) => { try { systemEditsOf(body); return "passed"; } catch (e) { return e instanceof SystemEditError ? `${e.status} ${e.code}` : String(e); } };
    const e1 = { mode: "default", path: "a.b", value: "#fff" };
    for (const [i, body] of [
      null, [], { edits: [e1] }, { base: {}, edits: [e1] }, { base: { "x.json": H("a") }, edits: [e1] }, { base: { "tokens.json": "abc" }, edits: [e1] },
      { base: { "tokens.json": H("a") }, edits: [] }, { base: { "tokens.json": H("a") }, edits: Array(201).fill(e1) },
      { base: { "tokens.json": H("a") }, edits: [{ ...e1, mode: "Dark" }] }, { base: { "tokens.json": H("a") }, edits: [{ ...e1, path: "a..b" }] },
      { base: { "tokens.json": H("a") }, edits: [{ ...e1, path: "a/b" }] }, { base: { "tokens.json": H("a") }, edits: [{ mode: "default", path: "a" }] },
      { base: { "tokens.json": H("a") }, edits: [{ ...e1, extra: 1 }] }, { base: { "tokens.json": H("a") }, edits: [e1, e1] },
      { base: { "tokens.json": H("a") }, edits: [{ ...e1, value: "x".repeat(501) }] }, { base: { "tokens.json": H("a") }, edits: [{ ...e1, value: { a: { b: { c: { d: { e: 1 } } } } } }] },
      { base: { "tokens.json": H("a") }, edits: [{ ...e1, value: JSON.parse('{"__proto__": 1}') }] }, { base: { "tokens.json": H("a") }, edits: [{ ...e1, value: null }] },
      // (Stage 4.6c) ops
      { base: { "tokens.json": H("a") }, ops: [] }, { base: { "tokens.json": H("a") }, edits: [], ops: [] }, { base: { "tokens.json": H("a") }, ops: {} },
      { base: { "tokens.json": H("a") }, ops: [{ op: "move", path: "a.b" }] }, { base: { "tokens.json": H("a") }, ops: [{ op: "remove", path: "a..b" }] },
      { base: { "tokens.json": H("a") }, ops: [{ op: "remove", path: "a.b", to: "c" }] }, { base: { "tokens.json": H("a") }, ops: [{ op: "add", path: "a.b", type: "spacing", value: "x" }] },
      { base: { "tokens.json": H("a") }, ops: [{ op: "add", path: "a.b", type: "color" }] }, { base: { "tokens.json": H("a") }, ops: [{ op: "add", path: "a.b", type: "color", value: "#fff", $type: "color" }] },
      { base: { "tokens.json": H("a") }, ops: [{ op: "rename", path: "a.b", to: "a.b" }] }, { base: { "tokens.json": H("a") }, ops: [{ op: "rename", path: "a.b", to: "a/c" }] },
      { base: { "tokens.json": H("a") }, ops: Array(51).fill({ op: "remove", path: "a.b" }) }, { base: { "tokens.json": H("a") }, edits: Array(160).fill(0).map((_, k) => ({ ...e1, path: `a.b${k}` })), ops: Array(41).fill({ op: "remove", path: "a.b" }) },
      { base: { "tokens.json": H("a") }, edits: [e1], extra: 1 }, { base: { "tokens.json": H("a") }, ops: [{ op: "remove", path: "x".repeat(65) }] },
    ].entries()) expect([i, bad(body)]).toEqual([i, "400 bad_system_edit"]);
    expect(jsonInline({ value: 16, unit: "px" })).toBe('{ "value": 16, "unit": "px" }');
    expect(jsonInline([0.2, 0, 0, 1])).toBe("[0.2, 0, 0, 1]");
  });

  test("readSystemState and sameBase: the sha256 of each token file read (not guidelines.md), the raw values per mode", async () => {
    const files = filesOf({ "tokens.json": BASE_TEXT, "tokens.dark.json": DARK_TEXT, "guidelines.md": "g", "tokens.Bad.json": "{}" });
    const st = await readSystemState(memoryFs(files));
    expect(st.base).toEqual({ "tokens.json": sha256Text(BASE_TEXT), "tokens.dark.json": sha256Text(DARK_TEXT) });
    expect([st.raw.default!["space.s"], st.raw.default!["color.gray.100"], st.raw.dark, Object.keys(st.raw)]).toEqual([{ value: 8, unit: "px" }, "#f6f8fa", { "color.gray.900": "#f5f5f5" }, ["default", "dark"]]);
    expect([sameBase(st.base, { ...st.base }), sameBase(st.base, { "tokens.json": st.base["tokens.json"] }), sameBase(st.base, { ...st.base, "tokens.dark.json": H("0") }), sameBase(st.base, null)]).toEqual([true, false, false, false]);
    expect(await readSystemState(memoryFs(filesOf({ "guidelines.md": "g" })))).toMatchObject({ system: null, base: {}, raw: {} });
  });

  test("applySystemEdits: the $value's text replaced, every other byte kept (formatting, key order with number-like keys)", async () => {
    const files = filesOf({ "tokens.json": BASE_TEXT, "tokens.dark.json": DARK_TEXT });
    const out = applySystemEdits(files, await sysOf(files), [
      { mode: "default", path: "color.gray.900", value: "#24292f" },
      { mode: "default", path: "space.s", value: { value: 12, unit: "px" } },
      { mode: "default", path: "motion.ease", value: [0.4, 0, 0.2, 1] },
      { mode: "default", path: "font.bold", value: 600 },
      { mode: "default", path: "color.alias", value: "{color.gray.900}" },
      { mode: "default", path: "loose", value: "{color.gray.100}" },
    ]);
    expect([...out.keys()]).toEqual(["tokens.json"]);
    const want = BASE_TEXT.replace('"900": { "$value": "#1f2328" }', '"900": { "$value": "#24292f" }')
      .replace('"$value": { "value": 8, "unit": "px" }', '"$value": { "value": 12, "unit": "px" }')
      .replace('"$value": [0.2, 0, 0, 1]', '"$value": [0.4, 0, 0.2, 1]')
      .replace('"bold": { "$type": "fontWeight", "$value": "bold" }', '"bold": { "$type": "fontWeight", "$value": 600 }')
      .replace('"alias": { "$value": "{color.gray.100}" }', '"alias": { "$value": "{color.gray.900}" }')
      .replace('"loose": { "$value": "{color.gray.50}" }', '"loose": { "$value": "{color.gray.100}" }');
    expect(out.get("tokens.json")).toBe(want);
    // ("100" stays before "50": the text is never re-serialized, as JSON.stringify of JSON.parse would order it)
    expect(want.indexOf('"100"') < want.indexOf('"50"')).toBe(true);
    // the shadow with a reference inside, a font list
    const s = applySystemEdits(files, await sysOf(files), [{ mode: "default", path: "shadow.card", value: [{ color: "{color.gray.100}", offsetX: "0", offsetY: "1px", blur: "2px", spread: "0", inset: true }] }, { mode: "default", path: "font.body", value: ["Geist", "system-ui"] }]);
    expect(JSON.parse(s.get("tokens.json")!).shadow.card.$value).toEqual([{ color: "{color.gray.100}", offsetX: "0", offsetY: "1px", blur: "2px", spread: "0", inset: true }]);
    expect(JSON.parse(s.get("tokens.json")!).font.body.$value).toEqual(["Geist", "system-ui"]);
  });

  test("a mode file: its token replaced, or added under its groups in the file's indentation (tabs, two spaces, one line, {})", async () => {
    const files = filesOf({ "tokens.json": BASE_TEXT, "tokens.dark.json": DARK_TEXT });
    const sys = await sysOf(files);
    expect(applySystemEdits(files, sys, [{ mode: "dark", path: "color.gray.900", value: "#eeeeee" }]).get("tokens.dark.json")).toBe(DARK_TEXT.replace("#f5f5f5", "#eeeeee"));
    // added in the deepest group the file has
    expect(applySystemEdits(files, sys, [{ mode: "dark", path: "color.gray.50", value: "#000000" }]).get("tokens.dark.json"))
      .toBe("{\n\t\"color\": {\n\t\t\"gray\": {\n\t\t\t\"900\": { \"$value\": \"#f5f5f5\" },\n\t\t\t\"50\": {\n\t\t\t\t\"$value\": \"#000000\"\n\t\t\t}\n\t\t}\n\t}\n}\n");
    // the missing groups made
    const sp = applySystemEdits(files, sys, [{ mode: "dark", path: "space.s", value: "4px" }]).get("tokens.dark.json")!;
    expect(sp).toBe("{\n\t\"color\": {\n\t\t\"gray\": {\n\t\t\t\"900\": { \"$value\": \"#f5f5f5\" }\n\t\t}\n\t},\n\t\"space\": {\n\t\t\"s\": {\n\t\t\t\"$value\": \"4px\"\n\t\t}\n\t}\n}\n");
    // a one-line file stays on one line; an empty one gets the token
    const one = filesOf({ "tokens.json": BASE_TEXT, "tokens.hc.json": '{"color":{"gray":{"900":{"$value":"#000"}}}}' });
    expect(applySystemEdits(one, await sysOf(one), [{ mode: "hc", path: "color.text", value: "#000000" }]).get("tokens.hc.json")).toBe('{"color":{"gray":{"900":{"$value":"#000"}}, "text": { "$value": "#000000" }}}');
    const empty = filesOf({ "tokens.json": BASE_TEXT, "tokens.hc.json": "{}" });
    const e = applySystemEdits(empty, await sysOf(empty), [{ mode: "hc", path: "color.gray.900", value: "#000000" }]).get("tokens.hc.json")!;
    expect(e).toBe('{"color": { "gray": { "900": { "$value": "#000000" } } }}');
    const two = filesOf({ "tokens.json": BASE_TEXT, "tokens.hc.json": "{\n}\n" });
    expect(applySystemEdits(two, await sysOf(two), [{ mode: "hc", path: "font.bold", value: 800 }]).get("tokens.hc.json")).toBe('{\n  "font": {\n    "bold": {\n      "$value": 800\n    }\n  }\n}\n');
    // every result loads, with the value in that mode
    const after = await sysOf(new Map([...files, ...applySystemEdits(files, sys, [{ mode: "dark", path: "space.s", value: "4px" }])]));
    expect([newErrors(sys, after), after.tokens.find((t) => t.name === "space.s")!.modes]).toEqual([[], { default: { css: "8px" }, dark: { css: "4px" } }]);
  });

  test("refusals: a mode the system lacks, not a token of tokens.json, a type not edited here, a value not of the token's type, groups in the way", async () => {
    const files = filesOf({ "tokens.json": BASE_TEXT, "tokens.dark.json": DARK_TEXT, "tokens.x.json": '{ "color": { "gray": "#000" } }' });
    const sys = await sysOf(files);
    const why = (mode: string, path: string, value: unknown) => {
      try { applySystemEdits(files, sys, [{ mode, path, value }]); return "applied"; } catch (e) { return e instanceof SystemEditError ? `${e.status} ${e.code} ${e.message}` : String(e); }
    };
    expect(why("night", "color.gray.900", "#000")).toBe("400 bad_system_edit the system has no mode night");
    expect(why("default", "color.gray", "#000")).toBe("400 bad_system_edit color.gray is not a token of tokens.json");
    expect(why("default", "color.gray.800", "#000")).toBe("400 bad_system_edit color.gray.800 is not a token of tokens.json");
    expect(why("default", "color.gray.900.x", "#000")).toBe("400 bad_system_edit color.gray.900.x is not a token of tokens.json");
    expect(why("default", "odd", "y")).toBe("400 bad_system_edit odd is a spacing token, not edited here");
    for (const [path, value] of [["color.gray.900", "red;}body{x"], ["color.gray.900", "url(x)"], ["color.gray.900", 5], ["color.gray.900", { hex: "#000", x: 1 }], ["space.s", "8 px"], ["space.s", { value: 8, unit: "px", x: 1 }], ["font.bold", "heavyish"], ["font.bold", 1001], ["motion.ease", [2, 0, 0, 1]], ["motion.fast", "fast"], ["font.body", 'a"b'], ["shadow.card", { color: "#000", offsetX: "0", offsetY: "0", blur: "0", spread: "0", glow: true }], ["shadow.card", "0 0 0 #000"], ["color.gray.900", "{not a ref}"]] as const)
      expect([path, value, why("default", path, value)]).toEqual([path, value, `400 bad_system_edit the value of ${path} is not a ${sys.tokens.find((t) => t.name === path)!.type}`]);
    // (an untyped reference takes its target's type: a color)
    expect(why("default", "loose", "#123456")).toBe("applied");
    expect(why("x", "color.gray.900", "#000")).toMatch(/^409 system_unwritable tokens\.x\.json: color\.gray is a value where a group or color\.gray\.900 should be$/);
  });

  test("newErrors: what the edits add (a reference to nothing, a contrast pair below its minimum), not what was there (numbers aside)", async () => {
    const files = filesOf({ "tokens.json": BASE_TEXT, "tokens.dark.json": DARK_TEXT });
    const before = await sysOf(files);
    const after = async (edits: any[]) => newErrors(before, await loadSystem(memoryFs(new Map([...files, ...applySystemEdits(files, before, edits)]))));
    expect(await after([{ mode: "default", path: "color.gray.100", value: "#eeeeee" }])).toEqual([]);
    expect((await after([{ mode: "default", path: "color.alias", value: "{color.gone}" }])).map((x) => [x.token, x.message])).toEqual([["color.alias", "refers to color.gone, which is not a token"]]);
    expect((await after([{ mode: "default", path: "color.gray.900", value: "#dddddd" }])).map((x) => x.token)).toEqual(["color.text"]);
    expect((await after([{ mode: "default", path: "color.alias", value: "{color.alias}" }])).map((x) => x.token)).toEqual(["color.alias"]);
    // an error already there, with another ratio after the edit: not new
    const low = filesOf({ "tokens.json": BASE_TEXT.replace('"#1f2328"', '"#cccccc"') });
    const lowSys = await sysOf(low);
    expect(lowSys.errors.map((x) => x.token)).toEqual(["color.text"]);
    expect(newErrors(lowSys, await loadSystem(memoryFs(new Map([...low, ...applySystemEdits(low, lowSys, [{ mode: "default", path: "color.gray.900", value: "#bbbbbb" }])]))))).toEqual([]);
  });

  test("(Stage 4.6d) a composite's value: replaced whole on one line, the file's other bytes kept; its shape and grammar checked (member references too)", async () => {
    const text = `{\n  "color": { "$type": "color", "line": { "$value": "#d0d7de" }, "a": { "$value": "#ff0000" } },\n  "size": { "$type": "dimension", "hair": { "$value": "1px" } },\n  "border": { "thin": { "$type": "border", "$value": {\n    "width": "{size.hair}",\n    "color": "{color.line}"\n  } } },\n  "motion": { "fade": { "$type": "transition", "$value": { "duration": "200ms" } } },\n  "grad": { "brand": { "$type": "gradient", "$value": [{ "color": "{color.a}", "position": 0 }, { "color": "#fff", "position": 1 }] } },\n  "type": { "body": { "$type": "typography", "$value": { "fontFamily": "Inter", "fontSize": "16px" } } }\n}\n`;
    const files = filesOf({ "tokens.json": text });
    const sys = await sysOf(files);
    expect(sys.errors).toEqual([]);
    const out = applySystemEdits(files, sys, [
      { mode: "default", path: "border.thin", value: { width: "2px", style: "dashed", color: "{color.a}" } },
      { mode: "default", path: "motion.fade", value: { duration: "150ms", timingFunction: "ease-out", delay: "{motion.none}" } },
      { mode: "default", path: "grad.brand", value: [{ color: "#000", position: 0 }, { color: "{color.line}", position: 0.5 }, { color: "#fff", position: 1 }] },
      { mode: "default", path: "type.body", value: { fontFamily: ["Geist", "sans-serif"], fontSize: "{size.hair}", fontWeight: 600, lineHeight: 1.4, letterSpacing: "0.02em" } },
    ]).get("tokens.json")!;
    expect(out).toBe(text
      .replace('{\n    "width": "{size.hair}",\n    "color": "{color.line}"\n  }', '{ "width": "2px", "style": "dashed", "color": "{color.a}" }')
      .replace('{ "duration": "200ms" }', '{ "duration": "150ms", "timingFunction": "ease-out", "delay": "{motion.none}" }')
      .replace('[{ "color": "{color.a}", "position": 0 }, { "color": "#fff", "position": 1 }]', '[{ "color": "#000", "position": 0 }, { "color": "{color.line}", "position": 0.5 }, { "color": "#fff", "position": 1 }]')
      .replace('{ "fontFamily": "Inter", "fontSize": "16px" }', '{ "fontFamily": ["Geist", "sans-serif"], "fontSize": "{size.hair}", "fontWeight": 600, "lineHeight": 1.4, "letterSpacing": "0.02em" }'));
    // (a reference to nothing inside a composite: the new error says so)
    expect(newErrors(sys, await loadSystem(memoryFs(new Map([["tokens.json", out]])))).map((x) => [x.token, x.message])).toEqual([["motion.fade", "refers to motion.none, which is not a token"]]);
    const why = (path: string, value: unknown) => { try { applySystemEdits(files, sys, [{ mode: "default", path, value }]); return "applied"; } catch (e) { return e instanceof SystemEditError ? `${e.status} ${e.code}` : String(e); } };
    for (const [path, value] of [["border.thin", { width: "1px", color: "#000", radius: "1px" }], ["border.thin", "1px solid #000"], ["border.thin", { width: "1px", color: 5 }], ["motion.fade", { duration: "fast" }], ["motion.fade", { duration: "1s", timingFunction: [1, 2] }],
      ["grad.brand", [{ color: "#000", position: "0" }, { color: "#fff", position: 1 }]], ["grad.brand", [{ color: "#000", position: 0 }]], ["grad.brand", "linear-gradient(var(--x), red)"], ["type.body", { fontFamily: "Inter" }], ["type.body", { fontFamily: "Inter", fontSize: "16px", lineHeight: true }]] as const)
      expect([path, value, why(path, value)]).toEqual([path, value, "400 bad_system_edit"]);
    expect(why("grad.brand", "linear-gradient(45deg, #fff 0%, oklch(0.5 0.1 200) 100%)")).toBe("applied");
  });

  // ---- Stage 4.6c (D214): ops
  const opsOn = async (files: Map<string, string>, ops: any[]) => applySystemOps(files, await sysOf(files), ops);
  const opWhy = async (files: Map<string, string>, ops: any[]) => { try { await opsOn(files, ops); return "applied"; } catch (e) { return e instanceof SystemEditError ? `${e.status} ${e.code} ${e.message}` : String(e); } };

  test("add: under its group in the file's layout (a pretty group, the root with new groups, a one-line group), $type unless the group gives it; refusals", async () => {
    const files = filesOf({ "tokens.json": BASE_TEXT, "tokens.dark.json": DARK_TEXT });
    const r = await opsOn(files, [
      { op: "add", path: "color.brand", type: "color", value: "#1a73e8" },
      { op: "add", path: "radius.m", type: "dimension", value: "4px" },
      { op: "add", path: "font.mono", type: "fontFamily", value: ["Menlo", "monospace"] },
    ]);
    expect(r.files.get("tokens.json")).toBe(BASE_TEXT
      .replace('"alias": { "$value": "{color.gray.100}" }\n  },', '"alias": { "$value": "{color.gray.100}" },\n    "brand": {\n      "$value": "#1a73e8"\n    }\n  },')
      .replace('"loose": { "$value": "{color.gray.50}" }\n}', '"loose": { "$value": "{color.gray.50}" },\n  "radius": {\n    "m": {\n      "$type": "dimension",\n      "$value": "4px"\n    }\n  }\n}')
      .replace('"$type": "fontWeight", "$value": "bold" } }', '"$type": "fontWeight", "$value": "bold" }, "mono": { "$type": "fontFamily", "$value": ["Menlo", "monospace"] } }'));
    expect([r.files.get("tokens.dark.json"), r.renamed, r.removed]).toEqual([DARK_TEXT, [], []]);
    const after = await sysOf(r.files);
    expect([newErrors(await sysOf(files), after), ["color.brand", "radius.m", "font.mono"].map((n) => after.tokens.find((t) => t.name === n)?.modes.default?.css)]).toEqual([[], ["#1a73e8", "4px", '"Menlo", monospace']]);
    // (the mode gets its own value by an edit of the same request: added under its groups there)
    expect(JSON.parse(applySystemEdits(r.files, after, [{ mode: "dark", path: "color.brand", value: "#8ab4f8" }]).get("tokens.dark.json")!).color).toEqual({ gray: { 900: { $value: "#f5f5f5" } }, brand: { $value: "#8ab4f8" } });
    for (const [op, want] of [
      [{ op: "add", path: "color.gray.100", type: "color", value: "#000" }, "400 bad_system_edit color.gray.100 is already a token"],
      [{ op: "add", path: "color.gray", type: "color", value: "#000" }, "400 bad_system_edit color.gray is a group of tokens"],
      [{ op: "add", path: "color.text.x", type: "color", value: "#000" }, "400 bad_system_edit color.text is a token: color.text.x cannot go under it"],
      [{ op: "add", path: "color.new", type: "color", value: "red;}" }, "400 bad_system_edit the value of color.new is not a color"],
      [{ op: "add", path: "space.m", type: "dimension", value: { value: 8, unit: "px", x: 1 } }, "400 bad_system_edit the value of space.m is not a dimension"],
    ] as const) expect([op, await opWhy(files, [op])]).toEqual([op, want]);
    // the same name twice in one request: the second is taken
    expect(await opWhy(files, [{ op: "add", path: "color.x", type: "color", value: "#000" }, { op: "add", path: "color.x", type: "color", value: "#111" }])).toBe("400 bad_system_edit color.x is already a token");
  });

  test("remove: from tokens.json and every mode file, the groups it leaves empty pruned (one with a $description kept); who refers to a token", async () => {
    const files = filesOf({ "tokens.json": BASE_TEXT, "tokens.dark.json": DARK_TEXT });
    const r = await opsOn(files, [{ op: "remove", path: "color.gray.900" }, { op: "remove", path: "color.alias" }, { op: "remove", path: "space.s" }]);
    expect(r.files.get("tokens.json")).toBe(BASE_TEXT
      .replace(',\n      "900": { "$value": "#1f2328" }', "")
      .replace(',\n    "alias": { "$value": "{color.gray.100}" }', "")
      .replace('  "space": { "$type": "dimension", "s": { "$value": { "value": 8, "unit": "px" }, "$description": "small" } },\n', ""));
    expect([r.files.get("tokens.dark.json"), r.removed]).toEqual(["{\n}\n", ["color.gray.900", "color.alias", "space.s"]]);
    const one = filesOf({ "tokens.json": '{"a": {"$description": "keep", "b": {"$type": "number", "$value": 1}}, "c": {"$type": "number", "d": {"$value": 2}}}' });
    expect((await opsOn(one, [{ op: "remove", path: "a.b" }, { op: "remove", path: "c.d" }])).files.get("tokens.json")).toBe('{"a": {"$description": "keep"}}');
    expect(await opWhy(files, [{ op: "remove", path: "color.gray" }])).toBe("400 bad_system_edit color.gray is not a token of tokens.json");
    expect(await opWhy(files, [{ op: "remove", path: "color.alias" }, { op: "remove", path: "color.alias" }])).toBe("400 bad_system_edit color.alias is not a token of tokens.json");
    // who refers to a token: a value, a composite's member, a contrast pair's on (every token file)
    expect([tokensReferring(files, "color.gray.900"), tokensReferring(files, "color.gray.50"), tokensReferring(files, "color.alias"), hasToken(files, "color.alias"), hasToken(r.files, "color.alias")])
      .toEqual([["color.text", "shadow.card"], ["color.text", "loose"], [], true, false]);
  });

  test("rename: in place within its group (key order kept), moved with its bytes across groups ($type kept, indented again), in every file; every reference rewritten; refusals", async () => {
    const files = filesOf({ "tokens.json": BASE_TEXT, "tokens.dark.json": DARK_TEXT });
    const inPlace = await opsOn(files, [{ op: "rename", path: "color.gray.100", to: "color.gray.lightest" }]);
    expect(inPlace.files.get("tokens.json")).toBe(BASE_TEXT.replace('"100": { "$value": "#f6f8fa" }', '"lightest": { "$value": "#f6f8fa" }').replace('"alias": { "$value": "{color.gray.100}" }', '"alias": { "$value": "{color.gray.lightest}" }'));
    expect(inPlace.renamed).toEqual([["color.gray.100", "color.gray.lightest"]]);
    // across groups: the group gives the same type; the mode file's value moves with it; references in values, a shadow's member
    const moved = await opsOn(files, [{ op: "rename", path: "color.gray.900", to: "color.ink" }]);
    expect(moved.files.get("tokens.json")).toBe(BASE_TEXT
      .replace(',\n      "900": { "$value": "#1f2328" }', "")
      .replace('"alias": { "$value": "{color.gray.100}" }\n  },', '"alias": { "$value": "{color.gray.100}" },\n    "ink": { "$value": "#1f2328" }\n  },')
      .replaceAll("{color.gray.900}", "{color.ink}"));
    expect(moved.files.get("tokens.dark.json")).toBe('{\n\t"color": {\n\t\t"ink": { "$value": "#f5f5f5" }\n\t}\n}\n');
    const msys = await sysOf(moved.files);
    expect([newErrors(await sysOf(files), msys), msys.tokens.find((t) => t.name === "color.ink")!.modes, msys.tokens.find((t) => t.name === "shadow.card")!.modes.default!.css])
      .toEqual([[], { default: { css: "#1f2328", rgba: [31, 35, 40, 1] }, dark: { css: "#f5f5f5", rgba: [245, 245, 245, 1] } }, "0 2px 8px 0 var(--color-ink)"]);
    // into a new group: the type it inherited written on it; the contrast pair's on rewritten
    const out = await opsOn(files, [{ op: "rename", path: "color.alias", to: "brand.alias" }, { op: "rename", path: "color.gray.50", to: "color.paper" }]);
    expect(out.files.get("tokens.json")).toBe(BASE_TEXT
      .replace(',\n    "alias": { "$value": "{color.gray.100}" }', "")
      .replace(',\n      "50": { "$value": "#ffffff" }', "")
      .replace('"min": 4.5 } } } }\n  },', '"min": 4.5 } } } },\n    "paper": { "$value": "#ffffff" }\n  },')
      .replace('"loose": { "$value": "{color.gray.50}" }\n}', '"loose": { "$value": "{color.gray.50}" },\n  "brand": {\n    "alias": { "$type": "color", "$value": "{color.gray.100}" }\n  }\n}')
      .replaceAll("{color.gray.50}", "{color.paper}"));
    expect(newErrors(await sysOf(files), await sysOf(out.files), out.renamed)).toEqual([]);
    // a token on lines of its own moved to another depth: its lines indented again, the group it leaves pruned
    const deep = filesOf({ "tokens.json": '{\n  "a": {\n    "$type": "color",\n    "x": {\n      "$value": "#000",\n      "$description": "d"\n    }\n  },\n  "b": {\n    "c": {\n      "$type": "color",\n      "y": { "$value": "#fff" }\n    }\n  }\n}\n' });
    expect((await opsOn(deep, [{ op: "rename", path: "a.x", to: "b.c.x" }])).files.get("tokens.json"))
      .toBe('{\n  "b": {\n    "c": {\n      "$type": "color",\n      "y": { "$value": "#fff" },\n      "x": {\n        "$value": "#000",\n        "$description": "d"\n      }\n    }\n  }\n}\n');
    expect((await opsOn(deep, [{ op: "rename", path: "b.c.y", to: "z" }])).files.get("tokens.json")).toContain('"z": { "$type": "color", "$value": "#fff" }');
    for (const [op, want] of [
      [{ op: "rename", path: "color.gray.100", to: "color.gray.50" }, "400 bad_system_edit color.gray.50 is already a token"],
      [{ op: "rename", path: "color.alias", to: "color.gray" }, "400 bad_system_edit color.gray is a group of tokens"],
      [{ op: "rename", path: "color.alias", to: "color.text.x" }, "400 bad_system_edit color.text is a token: color.text.x cannot go under it"],
      [{ op: "rename", path: "color.nope", to: "color.x" }, "400 bad_system_edit color.nope is not a token of tokens.json"],
    ] as const) expect([op, await opWhy(files, [op])]).toEqual([op, want]);
    // an error the token had is not new under its new name; renamed back and forth: the same file
    const low = filesOf({ "tokens.json": BASE_TEXT.replace('"#1f2328"', '"#cccccc"') });
    const lowSys = await sysOf(low), lr = await opsOn(low, [{ op: "rename", path: "color.text", to: "color.body" }]);
    expect([newErrors(lowSys, await sysOf(lr.files), lr.renamed), newErrors(lowSys, await sysOf(lr.files)).map((x) => x.token)]).toEqual([[], ["color.body"]]);
    expect((await opsOn(files, [{ op: "rename", path: "color.text", to: "color.body" }, { op: "rename", path: "color.body", to: "color.text" }])).files.get("tokens.json")).toBe(BASE_TEXT);
  });
});

cleanEnv();
const tmp = tmpHome("piayn-design-sysedit-");
const P = join(tmp, "proj"), OUT = join(tmp, "outside"), HOME = join(tmp, "home");
const SECRET = "design-sysedit-stub-secret-0123456789abcdef";
const DIR = join(P, ".pi", "design");

describe("PUT /api/sessions/<id>/design/system", () => {
  let s: Srv, c: ReturnType<typeof client>, pid = "", id = "";
  const ext = (on: boolean) => c.post("/api/extensions", { id: "design", on });
  const get = async () => (await c.get(`/api/sessions/${id}/design/system`)).j;
  const put = (body: unknown, headers: Record<string, string> = { origin: s.base, "content-type": "application/json" }) =>
    c.call(`/api/sessions/${id}/design/system`, { method: "PUT", headers, body: typeof body === "string" ? body : JSON.stringify(body) });
  const write = (files: Record<string, string>) => { rmSync(join(P, ".pi"), { recursive: true, force: true }); mkdirSync(DIR, { recursive: true }); for (const [n, t] of Object.entries(files)) writeFileSync(join(DIR, n), t); };
  const edit = (base: unknown, ...edits: unknown[]) => put({ base, edits });
  beforeAll(async () => {
    mkdirSync(P, { recursive: true });
    mkdirSync(OUT, { recursive: true });
    s = await startServer({ home: HOME, env: { HOME: join(tmp, "fake-home"), PIAYN_STUB_SECRET: SECRET } });
    c = client(s.base);
    const p = await c.post("/api/projects", { path: P });
    pid = p.j.project?.id ?? p.j.id;
    id = String((await c.post("/api/sessions", { projectId: pid })).j.id);
  }, 40_000);
  afterAll(() => s?.stop());

  test("off: 409 design_off; Origin required (403), JSON only (415), 64 KB; GET answers the base and the raw values", async () => {
    write({ "tokens.json": BASE_TEXT, "tokens.dark.json": DARK_TEXT });
    const st = await get();
    expect([st.base, st.raw.dark, st.system.modes]).toEqual([{ "tokens.json": sha256Text(BASE_TEXT), "tokens.dark.json": sha256Text(DARK_TEXT) }, { "color.gray.900": "#f5f5f5" }, ["default", "dark"]]);
    const one = { mode: "default", path: "color.gray.100", value: "#eeeeee" };
    expect((await edit(st.base, one)).j.code).toBe("design_off");
    expect((await ext(true)).status).toBe(200);
    expect((await put({ base: st.base, edits: [one] }, { "content-type": "application/json" })).status).toBe(403);
    expect((await put({ base: st.base, edits: [one] }, { origin: "http://evil.example", "content-type": "application/json" })).status).toBe(403);
    expect((await put({ base: st.base, edits: [one] }, { origin: s.base, "content-type": "text/plain" })).status).toBe(415);
    expect((await put("x".repeat(70_000))).status).toBe(413);
    expect((await put({ base: st.base, edits: [] })).j.code).toBe("bad_system_edit");
    expect((await c.post(`/api/sessions/${id}/design/system`, {})).status).toBe(405);
    expect(readFileSync(join(DIR, "tokens.json"), "utf8")).toBe(BASE_TEXT);
  }, 60000);

  test("a save: the files written in place (the rest of the text kept, atomically: no temporary file left), the new state answered", async () => {
    await ext(true);
    write({ "tokens.json": BASE_TEXT, "tokens.dark.json": DARK_TEXT, "guidelines.md": "rules" });
    const st = await get();
    const r = await edit(st.base, { mode: "default", path: "color.gray.100", value: "#eeeeee" }, { mode: "dark", path: "space.s", value: "4px" });
    expect([r.status, r.j.saved]).toEqual([200, ["tokens.json", "tokens.dark.json"]]);
    expect(readFileSync(join(DIR, "tokens.json"), "utf8")).toBe(BASE_TEXT.replace('"#f6f8fa"', '"#eeeeee"'));
    expect(JSON.parse(readFileSync(join(DIR, "tokens.dark.json"), "utf8")).space).toEqual({ s: { $value: "4px" } });
    expect(readdirSync(DIR).sort()).toEqual(["guidelines.md", "tokens.dark.json", "tokens.json"]);
    // the answer: the new state (the base of the next save), as GET answers it
    expect(r.j.system.tokens.find((t: any) => t.name === "space.s").modes.dark.css).toBe("4px");
    expect(r.j.base).toEqual((await get()).base);
    expect(r.j.base["tokens.json"]).toBe(sha256Text(readFileSync(join(DIR, "tokens.json"), "utf8")));
    await waitLog(s, `session ${id} design system: 2 values saved (tokens.json, tokens.dark.json)`);
    // the same value again: nothing written
    const again = await edit(r.j.base, { mode: "default", path: "color.gray.100", value: "#eeeeee" });
    expect([again.status, again.j.saved]).toEqual([200, []]);
  }, 60000);

  test("compare-and-swap: a file changed since it was read is 409 system_changed with the state now; nothing written", async () => {
    await ext(true);
    write({ "tokens.json": BASE_TEXT, "tokens.dark.json": DARK_TEXT });
    const st = await get();
    writeFileSync(join(DIR, "tokens.dark.json"), DARK_TEXT.replace("#f5f5f5", "#fafafa"));
    const r = await edit(st.base, { mode: "default", path: "color.gray.100", value: "#eeeeee" });
    expect([r.status, r.j.code, r.j.params.raw.dark["color.gray.900"], r.j.params.base["tokens.dark.json"]]).toEqual([409, "system_changed", "#fafafa", sha256Text(DARK_TEXT.replace("#f5f5f5", "#fafafa"))]);
    expect(readFileSync(join(DIR, "tokens.json"), "utf8")).toBe(BASE_TEXT);
    // a mode file added since: the base no longer names every file
    writeFileSync(join(DIR, "tokens.hc.json"), "{}");
    expect((await edit((await get()).base, { mode: "default", path: "color.gray.100", value: "#eeeeee" })).status).toBe(200);
    writeFileSync(join(DIR, "tokens.brand.json"), "{}");
    const r2 = await edit({ "tokens.json": sha256Text(readFileSync(join(DIR, "tokens.json"), "utf8")), "tokens.dark.json": sha256Text(readFileSync(join(DIR, "tokens.dark.json"), "utf8")), "tokens.hc.json": sha256Text("{}") }, { mode: "default", path: "color.gray.100", value: "#dddddd" });
    expect([r2.status, r2.j.code]).toEqual([409, "system_changed"]);
    // the system gone
    rmSync(join(DIR, "tokens.json"));
    const r3 = await edit(st.base, { mode: "default", path: "color.gray.100", value: "#eeeeee" });
    expect([r3.status, r3.j.code, r3.j.params]).toEqual([409, "system_changed", { system: null }]);
  }, 60000);

  test("422: an edit that adds an error (contrast below its minimum, a reference to nothing) with the problems; a known secret", async () => {
    await maskingOn(s);
    await ext(true);
    write({ "tokens.json": BASE_TEXT });
    const st = await get();
    const r = await edit(st.base, { mode: "default", path: "color.gray.900", value: "#dddddd" });
    expect([r.status, r.j.code, r.j.params.problems.map((x: any) => x.token)]).toEqual([422, "system_invalid", ["color.text"]]);
    expect((await edit(st.base, { mode: "default", path: "color.alias", value: "{color.none}" })).j.params.problems[0].message).toBe("refers to color.none, which is not a token");
    const leak = await edit(st.base, { mode: "default", path: "font.body", value: ["Inter", SECRET] });
    expect([leak.status, leak.j.code, JSON.stringify(leak.j).includes(SECRET)]).toEqual([422, "secret_in_file", false]);
    const leak2 = await edit(st.base, { mode: "default", path: "color.gray.900", value: `{${SECRET}}` });
    expect([leak2.status, leak2.j.code, JSON.stringify(leak2.j).includes(SECRET)]).toEqual([422, "secret_in_file", false]);
    expect(readFileSync(join(DIR, "tokens.json"), "utf8")).toBe(BASE_TEXT);
  }, 60000);

  test("links: a token file that is a link (even inside the project) or a .pi/design that is one is not written; a folder outside the project has no system", async () => {
    await ext(true);
    write({ "tokens.json": BASE_TEXT });
    mkdirSync(join(P, "elsewhere"), { recursive: true });
    writeFileSync(join(P, "elsewhere", "real.json"), BASE_TEXT);
    rmSync(join(DIR, "tokens.json"));
    symlinkSync(join(P, "elsewhere", "real.json"), join(DIR, "tokens.json"));
    const st = await get();
    expect(st.system.tokens.length).toBeGreaterThan(0); // (read through the link inside the project, as before)
    const r = await edit(st.base, { mode: "default", path: "color.gray.100", value: "#eeeeee" });
    expect([r.status, r.j.code, r.j.params]).toEqual([409, "system_unwritable", { file: "tokens.json" }]);
    expect(readFileSync(join(P, "elsewhere", "real.json"), "utf8")).toBe(BASE_TEXT);
    // .pi/design a link to a folder inside the project
    rmSync(join(P, ".pi"), { recursive: true, force: true });
    mkdirSync(join(P, ".pi"));
    mkdirSync(join(P, "ds"));
    writeFileSync(join(P, "ds", "tokens.json"), BASE_TEXT);
    symlinkSync(join(P, "ds"), DIR);
    const r2 = await edit((await get()).base, { mode: "default", path: "color.gray.100", value: "#eeeeee" });
    expect([r2.status, r2.j.code, r2.j.params]).toEqual([409, "system_unwritable", { file: ".pi/design" }]);
    expect(readFileSync(join(P, "ds", "tokens.json"), "utf8")).toBe(BASE_TEXT);
    // .pi a link out of the project: no system there (GET and a save alike)
    rmSync(join(P, ".pi"), { recursive: true, force: true });
    mkdirSync(join(OUT, "design"), { recursive: true });
    writeFileSync(join(OUT, "design", "tokens.json"), BASE_TEXT);
    symlinkSync(OUT, join(P, ".pi"));
    expect(await get()).toEqual({ system: null });
    const r3 = await edit({ "tokens.json": sha256Text(BASE_TEXT) }, { mode: "default", path: "color.gray.100", value: "#eeeeee" });
    expect([r3.status, r3.j.code]).toEqual([409, "system_changed"]);
    expect(readFileSync(join(OUT, "design", "tokens.json"), "utf8")).toBe(BASE_TEXT);
    rmSync(join(P, ".pi"));
    rmSync(join(P, "ds"), { recursive: true, force: true });
  }, 60000);

  test("(Stage 4.6c) ops: an add with a dark value; a remove refused while a token refers to it, saved with the referrer changed; a rename in both files; refusals", async () => {
    await maskingOn(s);
    await ext(true);
    write({ "tokens.json": BASE_TEXT, "tokens.dark.json": DARK_TEXT });
    let st = await get();
    const put2 = (ops: unknown[], edits?: unknown[]) => put({ base: st.base, ops, ...(edits ? { edits } : {}) });
    // an add and its dark value in one save
    const a = await put2([{ op: "add", path: "color.brand", type: "color", value: "#1a73e8" }], [{ mode: "dark", path: "color.brand", value: "#8ab4f8" }]);
    expect([a.status, a.j.saved, a.j.system.tokens.find((t: any) => t.name === "color.brand").modes]).toEqual([200, ["tokens.json", "tokens.dark.json"], { default: { css: "#1a73e8", rgba: [26, 115, 232, 1] }, dark: { css: "#8ab4f8", rgba: [138, 180, 248, 1] } }]);
    expect(readFileSync(join(DIR, "tokens.json"), "utf8")).toBe(BASE_TEXT.replace('"alias": { "$value": "{color.gray.100}" }\n  },', '"alias": { "$value": "{color.gray.100}" },\n    "brand": {\n      "$value": "#1a73e8"\n    }\n  },'));
    await waitLog(s, `session ${id} design system: 1 value and 1 token change saved (tokens.json, tokens.dark.json)`);
    st = a.j;
    // a remove while tokens refer to it: 422 with them, nothing written; with the referrer changed in the same save: done
    const before = readFileSync(join(DIR, "tokens.json"), "utf8");
    const used = await put2([{ op: "remove", path: "color.gray.50" }]);
    expect([used.status, used.j.code, used.j.params]).toEqual([422, "system_token_in_use", { token: "color.gray.50", by: ["color.text", "loose"] }]);
    expect(readFileSync(join(DIR, "tokens.json"), "utf8")).toBe(before);
    const gone = await put2([{ op: "remove", path: "color.gray.100" }], [{ mode: "default", path: "color.alias", value: "#eeeeee" }]);
    expect([gone.status, gone.j.saved, JSON.parse(readFileSync(join(DIR, "tokens.json"), "utf8")).color.gray]).toEqual([200, ["tokens.json"], { 50: { $value: "#ffffff" }, 900: { $value: "#1f2328" } }]);
    st = gone.j;
    // a rename: both files, every reference
    const rn = await put2([{ op: "rename", path: "color.gray.900", to: "color.ink" }]);
    expect([rn.status, rn.j.saved]).toEqual([200, ["tokens.json", "tokens.dark.json"]]);
    const doc = JSON.parse(readFileSync(join(DIR, "tokens.json"), "utf8"));
    expect([doc.color.ink, doc.color.text.$value, doc.shadow.card.$value.color, JSON.parse(readFileSync(join(DIR, "tokens.dark.json"), "utf8")).color]).toEqual([{ $value: "#1f2328" }, "{color.ink}", "{color.ink}", { brand: { $value: "#8ab4f8" }, ink: { $value: "#f5f5f5" } }]);
    expect(rn.j.system.errors).toEqual(st.system.errors); // (the dark contrast error the files had, nothing new)
    st = rn.j;
    // refusals: a name taken, a token that is not there, a secret in an added value; nothing written
    const now = readFileSync(join(DIR, "tokens.json"), "utf8");
    expect([(await put2([{ op: "rename", path: "color.ink", to: "color.brand" }])).j.code, (await put2([{ op: "remove", path: "color.nope" }])).j.params, (await put2([{ op: "add", path: "color.k", type: "fontFamily", value: ["Inter", SECRET] }])).j.code])
      .toEqual(["bad_system_edit", { token: "color.nope" }, "secret_in_file"]);
    // an add that would add an error (a reference to nothing): 422 system_invalid
    const inv = await put2([{ op: "add", path: "color.k", type: "color", value: "{color.none}" }]);
    expect([inv.status, inv.j.code, inv.j.params.problems.map((x: any) => x.token)]).toEqual([422, "system_invalid", ["color.k"]]);
    expect(readFileSync(join(DIR, "tokens.json"), "utf8")).toBe(now);
  }, 60000);

  test("409 session_busy while the session works; the save once it stopped", async () => {
    await ext(true);
    write({ "tokens.json": BASE_TEXT });
    const st = await get();
    // (Stage 7.8d) an answer held until Stop, not STUB_LONG:300 (the stub answers at once since Stage 7.8a: it could end
    // before the edit, a 200)
    const held = gate(join(tmp, "holds"), "busy");
    expect((await c.post(`/api/sessions/${id}/messages`, { text: held.hold })).status).toBe(202);
    const until = Date.now() + 10_000;
    while (!(await c.get(`/api/sessions/${id}/state`)).j.busy && Date.now() < until) await Bun.sleep(20);
    const r = await edit(st.base, { mode: "default", path: "color.gray.100", value: "#eeeeee" });
    expect([r.status, r.j.code]).toEqual([409, "session_busy"]);
    expect((await c.post(`/api/sessions/${id}/abort`, {})).status).toBe(200);
    while ((await c.get(`/api/sessions/${id}/state`)).j.busy && Date.now() < until + 10_000) await Bun.sleep(20);
    expect((await edit(st.base, { mode: "default", path: "color.gray.100", value: "#eeeeee" })).status).toBe(200);
    expect(statSync(join(DIR, "tokens.json")).isFile()).toBe(true);
    expect(existsSync(join(DIR, "tokens.json"))).toBe(true);
  }, 60000);
});
