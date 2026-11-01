// The System view's edits of token values (Stage 4.5d, D211): src/design/system-edit.ts without a server (the request
// checked, the edits applied to the files' text by position — formatting, other keys and their order kept, a mode file
// given a token it did not have under its own groups —, refusals: a mode the system lacks, a path that is not a token,
// a type not edited here, a value not of the token's type; the errors an edit would add) and PUT …/design/system over
// HTTP (the route: the switch, Origin and 415, compare-and-swap on the files' sha256, a known secret, 422 for an error
// the edits would add, links and folders outside the project refused, the session at work, the file written and the
// new state answered). Stub server, real sandbox. Run: bun test tests/design-system-edit.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { applySystemEdits, jsonInline, memoryFs, newErrors, readSystemState, sameBase, sha256Text, SystemEditError, systemEditsOf } from "../src/design/system-edit.ts";
import { loadSystem } from "../src/design/system.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client } from "./helpers/http.ts";
import { startServer, type Srv } from "./helpers/server.ts";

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
  "odd": { "$type": "gradient", "$value": "x" },
  "loose": { "$value": "{color.gray.50}" }
}
`;
const DARK_TEXT = "{\n\t\"color\": {\n\t\t\"gray\": {\n\t\t\t\"900\": { \"$value\": \"#f5f5f5\" }\n\t\t}\n\t}\n}\n";
const filesOf = (o: Record<string, string>) => new Map(Object.entries(o));
const sysOf = async (files: Map<string, string>) => (await loadSystem(memoryFs(files)))!;

describe("src/design/system-edit.ts", () => {
  test("systemEditsOf: base and edits checked into new objects; bad shapes 400 bad_system_edit", () => {
    const ok = systemEditsOf({ base: { "tokens.json": H("a") }, edits: [{ mode: "default", path: "color.gray.900", value: "#000000" }] });
    expect(ok).toEqual({ base: { "tokens.json": H("a") }, edits: [{ mode: "default", path: "color.gray.900", value: "#000000" }] });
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
    expect(why("default", "odd", "y")).toBe("400 bad_system_edit odd is a gradient token, not edited here");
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
  });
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
    expect(s.log()).toContain(`session ${id} design system: 2 values saved (tokens.json, tokens.dark.json)`);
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

  test("409 session_busy while the session works; the save once it stopped", async () => {
    await ext(true);
    write({ "tokens.json": BASE_TEXT });
    const st = await get();
    expect((await c.post(`/api/sessions/${id}/messages`, { text: "STUB_LONG:300" })).status).toBe(202);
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
