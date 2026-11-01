// The System view's Edit mode (Stage 4.5d, D211): lib.d/design-system.js's designEdit* under no DOM, on a system and
// raw values read by the server's own readSystemState (a field's text and value per type and the file's form kept, the
// CSS an edited value makes, the view's system with the edits — an alias, a mode without its own value, contrast
// measured again as the server measures it —, the edits a save sends, Undo / revert / rebase), the fragment's wiring
// (the PUT and its answers, fields as app controls, the live view repainted only through dssPaint, text only as
// textContent) and its CSS. The browser flow: tests/e2e.d/design-system.ts. Run: bun test tests/ui-design-system-edit.test.ts
import { beforeAll, describe, expect, test } from "bun:test";
import { readSystemState, memoryFs, type SystemState } from "../src/design/system-edit.ts";
import { contrastRatio, parseColor, valueCss, type TokenType } from "../src/design/system.ts";
import { I18N_LOCALES } from "../src/static.ts";
import { cssSource, fnBody, loadLib, publicSource, withLocale } from "./helpers/source.ts";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const UI = loadLib();
const frag = publicSource("app.d/design-system.js");

const FILES = new Map(Object.entries({
  "tokens.json": JSON.stringify({
    color: {
      $type: "color",
      ink: { $value: "#111111" },
      paper: { $value: "#ffffff" },
      text: { $value: "{color.ink}", $extensions: { piayn: { contrast: { on: "{color.paper}", min: 4.5 } } } },
      brand: { $value: "#1a73e8" },
    },
    font: { body: { $type: "fontFamily", $value: ["Inter", "sans-serif"] }, bold: { $type: "fontWeight", $value: "bold" }, ref: { $type: "fontWeight", $value: "{font.bold}" } },
    space: { $type: "dimension", s: { $value: { value: 8, unit: "px" } }, l: { $value: "2rem" } },
    ratio: { $type: "number", $value: 1.5 },
    shadow: { card: { $type: "shadow", $value: { color: "{color.ink}", offsetX: "0", offsetY: "2px", blur: "8px", spread: "0" } } },
    motion: { fast: { $type: "duration", $value: "120ms" }, ease: { $type: "cubicBezier", $value: [0.2, 0, 0, 1] } },
  }),
  "tokens.dark.json": JSON.stringify({ color: { ink: { $value: "#f5f5f5" }, paper: { $value: "#121212" } } }),
}));
let st: SystemState;
const edit = (changes: any[] = []) => ({ state: { system: st.system, base: st.base, raw: st.raw }, changes, open: null, text: new Map(), bad: new Set(), problems: [], saving: false });
const tok = (sys: any, name: string) => sys.tokens.find((x: any) => x.name === name);
beforeAll(async () => { st = await readSystemState(memoryFs(FILES)); });

describe("lib.d/design-system.js: Edit mode", () => {
  test("a field's text of each type's $value, and the text parsed back (in the file's form where it had one)", () => {
    const text = (type: string, name: string) => UI.designEditText(type, st.raw.default![name], "fallback");
    expect([text("color", "color.ink"), text("color", "color.text"), text("fontFamily", "font.body"), text("fontWeight", "font.bold"), text("dimension", "space.s"), text("dimension", "space.l"), text("number", "ratio"), text("duration", "motion.fast"), text("cubicBezier", "motion.ease"), text("shadow", "shadow.card")])
      .toEqual(["#111111", "{color.ink}", "Inter, sans-serif", "bold", "8px", "2rem", "1.5", "120ms", "cubic-bezier(0.2, 0, 0, 1)", "0 2px 8px 0 {color.ink}"]);
    expect(UI.designEditText("color", { colorSpace: "srgb" }, "#abc")).toBe("#abc");
    const val = (type: string, s: string, old?: unknown) => UI.designEditValue(type, s, old);
    expect(val("color", " #222 ")).toEqual({ value: "#222" });
    expect(val("color", "{color.brand}")).toEqual({ value: "{color.brand}" });
    expect(val("dimension", "12px", { value: 8, unit: "px" })).toEqual({ value: { value: 12, unit: "px" } });
    expect(val("dimension", "1.5rem", "2rem")).toEqual({ value: "1.5rem" });
    expect(val("dimension", "0", { value: 8, unit: "px" })).toEqual({ value: "0" });
    expect([val("number", "2"), val("number", "2", "1.5")]).toEqual([{ value: 2 }, { value: "2" }]);
    expect([val("fontWeight", "600"), val("fontWeight", "semi-bold"), val("fontWeight", "1001"), val("fontWeight", "heavyish")]).toEqual([{ value: 600 }, { value: "semi-bold" }, null, null]);
    expect([val("fontFamily", "Geist, 'Inter', sans-serif", ["Inter"]), val("fontFamily", "Geist", "Inter"), val("fontFamily", 'Ge"ist')]).toEqual([{ value: ["Geist", "Inter", "sans-serif"] }, { value: "Geist" }, null]);
    expect([val("duration", "0.2s"), val("duration", "fast")]).toEqual([{ value: "0.2s" }, null]);
    expect([val("cubicBezier", "ease-out"), val("cubicBezier", "cubic-bezier(0.4, 0, 0.2, 1)"), val("cubicBezier", "0.4, 0, 0.2, 1"), val("cubicBezier", "2, 0, 0, 1")]).toEqual([{ value: "ease-out" }, { value: [0.4, 0, 0.2, 1] }, { value: [0.4, 0, 0.2, 1] }, null]);
    expect(val("shadow", "0 1px 2px {color.ink}", { color: "x" })).toEqual({ value: { color: "{color.ink}", offsetX: "0", offsetY: "1px", blur: "2px", spread: "0" } });
    expect(val("shadow", "inset 0 0 0 1px #fff, 0 2px 4px 0 rgba(0, 0, 0, 0.2)")).toEqual({ value: [{ color: "#fff", offsetX: "0", offsetY: "0", blur: "0", spread: "1px", inset: true }, { color: "rgba(0, 0, 0, 0.2)", offsetX: "0", offsetY: "2px", blur: "4px", spread: "0" }] });
    // never anything that could leave a declaration or load: the same characters as designCssValueOk refuses
    for (const [type, s] of [["color", "red;}x{"], ["color", "url(x)"], ["color", "#fff !important"], ["dimension", "1px;"], ["shadow", "0 0 0 0 url(x)"], ["shadow", "0 red"], ["shadow", "0 0 0 0 0 red"], ["color", ""], ["color", "{a}{b}"], ["number", "1e3"]])
      expect([type, s, val(type, s)]).toEqual([type, s, null]);
    // every field's text parses back to its value
    for (const x of st.system!.tokens) {
      const raw = st.raw.default![x.name];
      expect([x.name, UI.designEditValue(x.type, UI.designEditText(x.type, raw, ""), raw)]).toEqual([x.name, { value: raw }]);
    }
  });

  test("the view's system with the edits: the value, an alias following it, a mode without its own value, contrast again", () => {
    const sys = st.system;
    expect(UI.designEditPreview(sys, edit())).toBe(sys);
    const p = UI.designEditPreview(sys, edit([{ key: "default|color.ink", type: "color", value: "#777777" }, { key: "default|color.brand", type: "color", value: "{color.paper}" }, { key: "default|space.l", type: "dimension", value: "3rem" }, { key: "dark|shadow.card", type: "shadow", value: { color: "{color.paper}", offsetX: "0", offsetY: "1px", blur: "1px", spread: "0" } }]));
    expect(p).not.toBe(sys);
    expect(tok(sys, "color.ink").modes.default.css).toBe("#111111"); // (the system read stays as it was)
    expect([UI.designResolve(p, tok(p, "color.ink"), "default"), UI.designResolve(p, tok(p, "color.text"), "default"), UI.designResolve(p, tok(p, "color.ink"), "dark")]).toEqual(["#777777", "#777777", "#f5f5f5"]);
    expect([tok(p, "color.brand").modes.default, UI.designResolve(p, tok(p, "color.brand"), "dark")]).toEqual([{ css: "var(--color-paper)", alias: "color.paper" }, "#121212"]);
    expect([tok(p, "space.l").modes.dark.css, UI.designResolve(p, tok(p, "shadow.card"), "dark"), UI.designResolve(p, tok(p, "shadow.card"), "default")]).toEqual(["3rem", "0 1px 1px 0 #121212", "0 2px 8px 0 #777777"]);
    // contrast measured again, as the server measures it
    expect(tok(p, "color.text").contrast.ratios.default).toBe(contrastRatio(parseColor("#777777")!, parseColor("#ffffff")!));
    // (below its minimum while it is typed: the badge says so before a save would be refused)
    withLocale("en", () => expect(UI.designContrastBadge(tok(p, "color.text"), "default")).toEqual({ status: "fail", text: "4.48:1 · below 4.5:1" }));
    expect(UI.designEditValue("shadow", "0 0 red")).toEqual({ value: { color: "red", offsetX: "0", offsetY: "0", blur: "0", spread: "0" } }); // (CSS's short form, filled in)
    for (const [a, b] of [["#123", "#fff"], ["rgb(10 20 30 / 0.5)", "#eee"], ["hsl(200 50% 40%)", "white"], ["oklch(0.5 0.1 200)", "#fff"]] as const)
      expect([a, b, UI.designContrast(a, b)]).toEqual([a, b, parseColor(a) && parseColor(b) ? contrastRatio(parseColor(a)!, parseColor(b)!) : null]);
    expect([UI.designColorHex("#abc"), UI.designColorHex("rgba(255, 0, 0, 0.5)"), UI.designColorHex("oklch(0.5 0.1 200)")]).toEqual(["#aabbcc", "#ff0000", ""]);
    // a reference to nothing: no CSS (no sample)
    expect(UI.designEditCss(sys, "color", "{color.none}")).toEqual({ css: "" });
    expect(UI.designEditCss(sys, "fontWeight", "semi-bold")).toEqual({ css: "600" });
    expect(UI.designEditCss(sys, "fontWeight", "600")).toEqual({ css: "" }); // (as the server: a weight is a number or a name)
    expect(UI.designEditCss(sys, "fontFamily", ["Geist", "system-ui"])).toEqual({ css: '"Geist", system-ui' });
  });

  test("the edits a save sends; Undo, a row's revert, an open field's keystrokes as one change; a rebase keeps what still fits", () => {
    const ed = edit();
    UI.designEditPut(ed, "default|color.ink", "color", "#2");
    UI.designEditPut(ed, "default|color.ink", "color", "#222"); // (the same open field: one change)
    expect(ed.changes).toEqual([{ key: "default|color.ink", type: "color", value: "#222" }]);
    ed.open = null;
    UI.designEditPut(ed, "default|color.ink", "color", "#333");
    UI.designEditPut(ed, "dark|color.brand", "color", "#1a73e8"); // (dark has none of its own, the default's value: no edit)
    UI.designEditPut(ed, "dark|space.s", "dimension", { value: 4, unit: "px" });
    expect(UI.designEditList(ed)).toEqual([{ mode: "default", path: "color.ink", value: "#333" }, { mode: "dark", path: "space.s", value: { value: 4, unit: "px" } }]);
    expect(UI.designEditValueOf(ed, "dark|color.ink")).toEqual({ has: true, value: "#f5f5f5" });
    expect(UI.designEditValueOf(ed, "dark|space.l")).toEqual({ has: true, value: "2rem" }); // (the default's)
    expect(UI.designEditValueOf(ed, "dark|toString")).toEqual({ has: false, value: undefined }); // (own keys only)
    ed.text.set("dark|space.s", "4px");
    expect(UI.designEditUndo(ed)).toBe("dark|space.s");
    expect([ed.text.has("dark|space.s"), UI.designEditList(ed).length]).toEqual([false, 1]);
    UI.designEditPut(ed, "default|color.ink", "color", "#111111"); // back to the file's value: no edit
    expect(UI.designEditList(ed)).toEqual([]);
    UI.designEditPut(ed, "default|ratio", "number", 2);
    UI.designEditRevert(ed, "default|color.ink");
    expect(ed.changes.map((c: any) => c.key)).toEqual(["dark|color.brand", "default|ratio"]);
    // a rebase onto files that lost a mode and changed a token's type
    const now = { system: { ...st.system!, modes: ["default"], tokens: st.system!.tokens.map((x) => (x.name === "ratio" ? { ...x, type: "dimension" } : x)) }, base: {}, raw: {} };
    expect(UI.designEditRebase(ed, now)).toBe(2);
    expect([ed.changes, ed.state]).toEqual([[], now]);
  });
});

describe("lib.d/design-system.js: tokens added, removed, renamed (Stage 4.6c, D214)", () => {
  test("the actions' plan: an add (its default with it, a mode's own value an edit), a rename (the add's name, an original's op, references typed before it), a remove; the ops in a safe order", () => {
    const ed: any = edit();
    // a value typed before a rename refers to the old name: it follows
    UI.designEditPut(ed, "default|color.ink", "color", "{color.brand}");
    ed.open = null;
    const id = UI.designEditAdd(ed, "color.accent", "color", { default: "#ff0000", dark: "#00ff00" });
    expect([id, UI.designEditAdd({ changes: [], next: 4 }, "x", "color", { default: "#000" })]).toEqual(["+1", "+5"]);
    UI.designEditPut(ed, `default|${id}`, "color", "#ff1111");
    ed.open = null;
    UI.designEditOp(ed, "rename", id, "color.hot");
    UI.designEditOp(ed, "rename", "color.brand", "color.primary");
    UI.designEditOp(ed, "remove", "space.l");
    expect(UI.designEditOps(ed)).toEqual([
      { op: "remove", path: "space.l" },
      { op: "rename", path: "color.brand", to: "color.primary" },
      { op: "add", path: "color.hot", type: "color", value: "#ff1111" },
    ]);
    expect(UI.designEditList(ed)).toEqual([{ mode: "default", path: "color.ink", value: "{color.primary}" }, { mode: "dark", path: "color.hot", value: "#00ff00" }]);
    expect(UI.designEditCount(ed)).toBe(5);
    const p = UI.designEditPlan(ed);
    expect([p.toks.get(id), p.toks.get("space.l").removed, p.moved]).toEqual([{ id: "+1", name: "color.hot", type: "color", orig: null, added: true, removed: false }, true, [["color.brand", "color.primary"]]]);
    expect(UI.designEditPlan(ed)).toBe(p); // (kept while the actions stay the same)
    expect([UI.designEditValueOf(ed, `dark|${id}`), UI.designEditValueOf(ed, `default|${id}`), UI.designEditValueOf(ed, "dark|color.brand")]).toEqual([{ has: true, value: "#00ff00" }, { has: true, value: "#ff1111" }, { has: true, value: "#1a73e8" }]);
    // the files' references follow the renames (the server rewrites them): no edit for color.text's {color.ink}
    const r = edit();
    UI.designEditOp(r, "rename", "color.ink", "color.base");
    expect([UI.designEditList(r), UI.designEditOps(r), UI.designEditValueOf(r, "default|color.text")]).toEqual([[], [{ op: "rename", path: "color.ink", to: "color.base" }], { has: true, value: "{color.base}" }]);
    // a rename into a name another rename frees goes after that one; an add and its remove: nothing
    const c = edit();
    UI.designEditOp(c, "rename", "space.s", "space.l");
    UI.designEditOp(c, "rename", "space.l", "space.xl");
    const gone = UI.designEditAdd(c, "tmp.x", "number", { default: 1 });
    UI.designEditOp(c, "remove", gone);
    expect(UI.designEditOps(c)).toEqual([{ op: "rename", path: "space.l", to: "space.xl" }, { op: "rename", path: "space.s", to: "space.l" }]);
    expect(UI.designEditList(c)).toEqual([]);
  });

  test("the view's system: renamed variables, aliases and contrast pairs under the new name; an added token in every mode; a removed one kept, marked", () => {
    const ed: any = edit();
    UI.designEditOp(ed, "rename", "color.ink", "color.base");
    UI.designEditOp(ed, "rename", "color.paper", "color.bg");
    const id = UI.designEditAdd(ed, "color.new", "color", { default: "{color.base}" });
    UI.designEditOp(ed, "remove", "ratio");
    const p = UI.designEditPreview(st.system, ed);
    const base = tok(p, "color.base"), text = tok(p, "color.text"), added = tok(p, "color.new");
    expect([base.id, base.cssVar, base.was, text.modes.default.css, text.modes.default.alias, text.contrast.on, tok(p, "shadow.card").modes.default.css]).toEqual(["color.ink", "--color-base", "color.ink", "var(--color-base)", "color.base", "color.bg", "0 2px 8px 0 var(--color-base)"]);
    expect([UI.designResolve(p, text, "dark"), text.contrast.ratios, UI.designResolve(p, tok(p, "shadow.card"), "dark")]).toEqual(["#f5f5f5", tok(st.system, "color.text").contrast.ratios, "0 2px 8px 0 #f5f5f5"]);
    expect([added.id, added.added, added.modes, UI.designResolve(p, added, "dark")]).toEqual([id, true, { default: { css: "var(--color-base)", alias: "color.base" }, dark: { css: "var(--color-base)", alias: "color.base" } }, "#f5f5f5"]);
    expect([tok(p, "ratio").removed, tok(st.system, "color.ink").cssVar]).toEqual([true, "--color-ink"]); // (the system read stays as it was)
    // who refers to a token (an alias, a composite, a contrast pair), never a removed one; a free name
    expect([UI.designEditUsers(p, "color.base").sort(), UI.designEditUsers(p, "color.bg"), UI.designEditUsers(p, "color.brand"), UI.designEditUsers(p, "nope")]).toEqual([["color.new", "color.text", "shadow.card"], ["color.text"], [], []]);
    expect([UI.designEditNameTaken(p, "color.base"), UI.designEditNameTaken(p, "color"), UI.designEditNameTaken(p, "color.base.x"), UI.designEditNameTaken(p, "ratio"), UI.designEditNameTaken(p, "color.base", "color.ink"), UI.designEditNameTaken(p, "color.ink")])
      .toEqual([{ why: "taken" }, { why: "group" }, { why: "under", token: "color.base" }, null, null, null]);
    expect([UI.designEditName(" color.brand-2 "), UI.designEditName("a..b"), UI.designEditName("a b"), UI.designEditName("$a"), UI.designEditName(""), UI.designEditName("x".repeat(65)), UI.designEditName(Array(14).fill("a").join("."))]).toEqual(["color.brand-2", null, null, null, null, null, null]);
  });

  test("Undo takes back an op; a row's revert drops its ops (an added token: everything about it); a rebase keeps the ops that still fit", () => {
    const ed: any = edit();
    const id = UI.designEditAdd(ed, "color.new", "color", { default: "#123456" });
    UI.designEditPut(ed, `dark|${id}`, "color", "#654321");
    ed.text.set(`dark|${id}`, "#654321");
    ed.bad.add(`default|${id}`);
    ed.open = null;
    UI.designEditOp(ed, "rename", "color.brand", "color.primary");
    UI.designEditPut(ed, "default|color.brand", "color", "#000000");
    expect(UI.designEditUndo(ed)).toBe("default|color.brand");
    expect(UI.designEditUndo(ed)).toBe(null);
    expect(UI.designEditOps(ed).map((o: any) => o.op)).toEqual(["add"]);
    UI.designEditOp(ed, "rename", "color.brand", "color.primary");
    UI.designEditRevert(ed, "default|color.brand");
    expect(UI.designEditOps(ed).map((o: any) => o.op)).toEqual(["add"]);
    UI.designEditRevert(ed, `default|${id}`);
    expect([ed.changes, ed.text.size, ed.bad.size]).toEqual([[], 0, 0]);
    // a rebase: an add whose name the files now have goes; a rename of a token still there stays
    const r: any = edit();
    UI.designEditAdd(r, "color.brand2", "color", { default: "#000" });
    UI.designEditAdd(r, "color.free", "color", { default: "#111", dark: "#222" });
    UI.designEditOp(r, "rename", "color.brand", "color.primary");
    UI.designEditOp(r, "remove", "motion.fast");
    const now = { system: { ...st.system!, tokens: [...st.system!.tokens.filter((x) => x.name !== "motion.fast"), { ...tok(st.system, "color.brand"), name: "color.brand2", cssVar: "--color-brand2" }] }, base: {}, raw: st.raw };
    expect(UI.designEditRebase(r, now)).toBe(2);
    expect(UI.designEditOps(r)).toEqual([{ op: "rename", path: "color.brand", to: "color.primary" }, { op: "add", path: "color.free", type: "color", value: "#111" }]);
  });
});

describe("lib.d/design-system.js: composites (Stage 4.6d, D215)", () => {
  const VALUES: [string, unknown][] = [
    ["strokeStyle", "dotted"],
    ["border", { width: "1px", style: "dashed", color: "#000" }], ["border", { color: "{color.ink}", width: { value: 2, unit: "px" } }],
    ["transition", { duration: "200ms", timingFunction: [0.2, 0, 0, 1], delay: "50ms" }], ["transition", { duration: "200ms", delay: "{motion.fast}" }],
    ["gradient", [{ color: "#fff", position: 0 }, { color: "{color.ink}", position: 0.5 }, { color: "rgb(0 0 0 / 0.5)", position: 1 }]], ["gradient", "linear-gradient(45deg, #fff 0%, #000 100%)"],
    ["typography", { fontFamily: ["Inter", "sans-serif"], fontSize: "16px", fontWeight: 600, lineHeight: 1.5, letterSpacing: "0.01em" }], ["typography", { fontSize: "{space.l}", fontFamily: "Open Sans", lineHeight: "24px" }],
  ];
  test("a composite's text and value both ways (its file's key order kept); the CSS it makes is the server's", () => {
    for (const [type, v] of VALUES) {
      const text = UI.designEditText(type, v, "?");
      expect([type, text !== "?", UI.designEditValue(type, text, v)]).toEqual([type, true, { value: v }]);
      // (the same CSS as src/design/system.ts valueCss, a reference as var())
      expect([type, UI.designEditCss(st.system, type, v).css]).toEqual([type, valueCss(type as TokenType, v)]);
    }
    expect([UI.designEditText("border", { width: "1px", color: "#000" }), UI.designEditText("typography", { fontFamily: "Inter", fontSize: "1rem", fontWeight: "bold" }), UI.designEditText("gradient", [{ color: "#fff", position: 0.333 }, { color: "#000", position: 1 }])])
      .toEqual(["1px #000", "bold 1rem Inter", "#fff 33.3%, #000 100%"]);
    // the Add form's texts: no old value, the canonical member order
    expect([UI.designEditValue("border", "2px {color.ink}"), UI.designEditValue("transition", "150ms ease-out"), UI.designEditValue("gradient", "#1a73e8 0%, #7c3aed 100%"), UI.designEditValue("typography", "600 16px/1.5 Inter, sans-serif")]).toEqual([
      { value: { width: "2px", color: "{color.ink}" } }, { value: { duration: "150ms", timingFunction: "ease-out" } }, { value: [{ color: "#1a73e8", position: 0 }, { color: "#7c3aed", position: 1 }] }, { value: { fontFamily: ["Inter", "sans-serif"], fontSize: "16px", fontWeight: 600, lineHeight: 1.5 } },
    ]);
    for (const [type, s] of [["border", "1px"], ["border", "1px wavy #000"], ["border", "1px solid #000 x"], ["transition", "fast"], ["transition", "200ms ease 1px"], ["gradient", "#fff 0%"], ["gradient", "#fff 0%, #000 150%"], ["gradient", "linear-gradient(var(--x), red)"],
      ["gradient", "linear-gradient(url(x), red)"], ["typography", "16px"], ["typography", "16px/1.5/2 Inter"], ["typography", "16px In;ter"], ["strokeStyle", "wavy"]] as const)
      expect([type, s, UI.designEditValue(type, s)]).toEqual([type, s, null]);
    expect(UI.DESIGN_EDIT_TYPES).toEqual(["color", "dimension", "number", "fontFamily", "fontWeight", "duration", "cubicBezier", "shadow", "strokeStyle", "border", "transition", "gradient", "typography"]);
    for (const type of UI.DESIGN_EDIT_TYPES) expect([type, UI.designEditValue(type, UI.DESIGN_EDIT_EXAMPLES[type]) !== null]).toEqual([type, true]);
  });

  test("a composite's member fields: their texts, the value made again (optional members left out, the old key order kept), the members that are not one; a gradient's stops", () => {
    expect(UI.designEditParts("border", { width: "1px", color: "{color.ink}" })).toEqual([
      { part: "width", type: "dimension", optional: false, text: "1px" }, { part: "style", type: "strokeStyle", optional: true, text: "" }, { part: "color", type: "color", optional: false, text: "{color.ink}" },
    ]);
    expect([UI.designEditParts("border", "{border.x}"), UI.designEditParts("gradient", "linear-gradient(red, blue)"), UI.designEditParts("color", "#fff")]).toEqual([null, null, null]);
    expect(UI.designEditParts("gradient", [{ color: "#fff", position: 0 }, { color: "#000", position: 1 }], 3).map((p: any) => [p.part, p.text])).toEqual([["stops.0.color", "#fff"], ["stops.0.position", "0"], ["stops.1.color", "#000"], ["stops.1.position", "1"], ["stops.2.color", ""], ["stops.2.position", ""]]);
    const old = { lineHeight: 1.2, fontSize: "16px", fontFamily: "Inter" };
    expect(UI.designEditJoin("typography", { fontFamily: "Geist, sans-serif", fontSize: "{space.l}", fontWeight: "", lineHeight: "20px", letterSpacing: "0.02em" }, old)).toEqual({ value: { lineHeight: "20px", fontSize: "{space.l}", fontFamily: "Geist, sans-serif", letterSpacing: "0.02em" } });
    expect(UI.designEditJoin("typography", { fontFamily: "", fontSize: "big", lineHeight: "1.4" }, old)).toEqual({ bad: ["fontFamily", "fontSize"] });
    expect(UI.designEditJoin("transition", { duration: "200ms", timingFunction: "ease-out", delay: "" }, undefined)).toEqual({ value: { duration: "200ms", timingFunction: "ease-out" } });
    expect(UI.designEditJoin("gradient", { "stops.0.color": "#fff", "stops.0.position": "0", "stops.1.color": "{color.ink}", "stops.1.position": "1" })).toEqual({ value: [{ color: "#fff", position: 0 }, { color: "{color.ink}", position: 1 }] });
    expect(UI.designEditJoin("gradient", { "stops.0.color": "#fff", "stops.0.position": "2", "stops.1.color": "url(x)", "stops.1.position": "1" })).toEqual({ bad: ["stops.0.position", "stops.1.color"] });
    expect(UI.designEditJoin("gradient", { "stops.0.color": "#fff", "stops.0.position": "0" })).toEqual({ bad: ["stops"] });
    expect(UI.DESIGN_EDIT_STROKES).toEqual(["solid", "dashed", "dotted", "double", "groove", "ridge", "outset", "inset", "none", "hidden"]);
  });

  test("the view's system with a composite's change: its CSS with the references resolved; a sub-field's text and mark go with Undo and a revert", () => {
    const ed: any = edit();
    const id = UI.designEditAdd(ed, "line.thin", "border", { default: { width: "1px", color: "{color.ink}" } });
    const p = UI.designEditPreview(st.system, ed);
    expect([UI.designResolve(p, tok(p, "line.thin"), "default"), UI.designResolve(p, tok(p, "line.thin"), "dark")]).toEqual(["1px solid #111111", "1px solid #f5f5f5"]);
    UI.designEditPut(ed, `default|${id}`, "border", { width: "2px", color: "{color.ink}" });
    ed.text.set(`default|${id}#width`, "2px");
    ed.bad.add(`default|${id}#color`);
    expect(UI.designEditUndo(ed)).toBe(`default|${id}`);
    expect([ed.text.size, ed.bad.size]).toEqual([0, 0]);
    ed.text.set(`default|${id}#width`, "3px");
    UI.designEditRevert(ed, `default|${id}`);
    expect([ed.changes, ed.text.size]).toEqual([[], 0]);
  });
});

describe("the fragment (app.d/design-system.js): Edit mode", () => {
  test("the save: PUT …/design/system {base, edits}; 409 system_changed rebases, 422 system_invalid shows the problems; the saved state shown", () => {
    const save = fnBody(frag, "dssSave");
    expect(save).toContain('api(`${designListUrl(sid)}/system`, { method: "PUT", body: JSON.stringify({ base: ed.state.base, edits, ops }) })');
    expect(save).toContain("const edits = designEditList(ed), ops = designEditOps(ed);");
    expect(save).toContain('err.code === "system_token_in_use" && err.params && typeof err.params.token === "string" && Array.isArray(err.params.by)');
    expect(save).toContain("const dropped = designEditRebase(ed, now);");
    expect(save).toContain('err.code === "system_invalid" && err.params && Array.isArray(err.params.problems)');
    expect(save).toContain('notice(() => t("design.sys.edit.saved", { count: edits.length + ops.length }) + (ops.some((o) => o.op !== "add") ? ` ${t("design.sys.edit.savedNames")}` : ""), "info");');
    expect(save).toContain("if (!ed || ed.saving || ed.bad.size) return;");
    // the edit starts from GET's base and raw values; the switch off: read-only
    expect(fnBody(frag, "dssClick")).toContain("m.sysEdit = dssNewEdit(dsn.sysState);");
    expect(frag).toContain('const dssNewEdit = (state) => ({ state, changes: [], open: null, text: new Map(), bad: new Set(), problems: [], saving: false, adding: null, renaming: null, note: "", next: 0 });');
    expect(frag).toContain("const dssCanEdit = () => !!(dsn && dsn.sysState && dsn.sysState.base && (dsn.list ? dsn.list.on !== false : dsnOn !== false));");
    // the view while editing: the system the edit started from with its changes
    expect(fnBody(frag, "dssView")).toContain("const from = ed ? ed.state.system : sys, shown = ed ? designEditPreview(from, ed) : sys;");
  });

  test("fields: app controls (uiInput, mcpSelect for a weight, the native color input), text as textContent; the live view only through dssPaint", () => {
    const field = fnBody(frag, "dssField");
    expect(field).toContain('uiInput({ key: `dse:${key}`, value: text, oninput: (s) => dssInput(key, tok.type, s), mono: true, label, invalid: ed.bad.has(key), disabled: ed.saving || gone })');
    expect(field).toContain("box.append(mcpSelect({ key: `dse:${key}`");
    expect(field).toContain("onPick: (w) => { const n = Number(w); if (!Number.isInteger(n)) return; designEditPut(ed, key, tok.type, n);"); // (the listbox gives its value as text)
    expect(field).toContain('pick.type = "color";');
    expect(field).toContain('el("span", "dse-err", t("design.sys.edit.invalid", { type: tok.type }))');
    const live = fnBody(frag, "dssLive");
    expect(live).toContain("dssPaint(live.rows.map((r) => ({ i: r.i, kind: r.kind, css: byId.has(r.id) ? designResolve(sys, byId.get(r.id), live.mode) : \"\", id: r.id })));");
    expect(fnBody(frag, "dssInput")).toContain("const v = designEditValue(type, s, designEditValueOf({ state: ed.state, changes: [] }, key).value);");
    for (const src of [frag, publicSource("lib.d/design-system.js")]) expect(src).not.toMatch(/\.style\b|setAttribute\("style"|cssText|setProperty|innerHTML|outerHTML|insertAdjacentHTML|fillMarkdown/);
    // the bar's status: a live region written only when its text changes
    expect(fnBody(frag, "dssBarSync")).toContain("if (status.textContent !== text) status.textContent = text;");
  });

  test("(Stage 4.6c) no system: Ask Pi to scan puts the request in the composer (not sent); Add / rename / remove wiring; Enter and Escape in the form", () => {
    const blank = fnBody(frag, "dssBlank"), scan = fnBody(frag, "dssScan");
    expect(blank).toContain('if (dssOn()) card.append(dsnBtn("btn btn-primary dss-scan", "sparkle", t("design.sys.scan.ask"), "dss-scan")');
    expect(blank).toContain('dsnBtn("btn btn-sm btn-outline", "puzzle", t("design.openSwitch"), "switch")'); // (the switch off: the way to turn it on)
    expect(scan).toContain('putInComposer(dsn.sid, { text: t("design.sys.scan.prompt") });');
    expect(scan).not.toMatch(/requestSubmit|api\(|method:/); // (never sent: the person sends it)
    expect(fnBody(frag, "dssClick")).toContain('if (act === "dss-scan") { dssScan(); return; }');
    // a remove: refused while another token refers to it (the bar says which); the add and rename checked as the server does
    const remove = fnBody(frag, "dssRemove");
    expect(remove.indexOf("designEditUsers(sys, tok.name)") < remove.indexOf('designEditOp(ed, "remove", id)')).toBe(true);
    const add = fnBody(frag, "dssAddApply");
    for (const s of ["designEditNameTaken(sys, path)", 'designEditValue(a.type, a.text[mode] || "", undefined)', "designEditAdd(ed, path, a.type, values)"]) expect([s, add.includes(s)]).toEqual([s, true]);
    expect(fnBody(frag, "dssRenameApply")).toContain('designEditOp(ed, "rename", r.id, name);');
    const key = fnBody(frag, "dssKey");
    expect(key).toContain('if (e.key === "Enter") { e.preventDefault(); if (inAdd) dssAddApply(); else dssRenameApply(); }');
    expect(key).toContain("e.stopPropagation();"); // (Escape closes the form, not the canvas)
    // the row's tools by id; the form a <div> of app controls
    expect(fnBody(frag, "dssTools")).toContain("rename.dataset.id = remove.dataset.id = id;");
    const form = fnBody(frag, "dssAddForm");
    expect(form).toContain('const form = el("div", "dse-add");');
    expect(form).toContain('mcpSelect({ key: "dse:add:type", label: "", name: t("design.sys.edit.type"), options: DESIGN_EDIT_TYPES.map((x) => ({ value: x, label: x }))');
    expect(form).toContain("uiCheck(`dse:add:also:${mode}`");
  });

  test("(Stage 4.6d) a composite's member fields: the value made again from all of them (one change while open), a gradient's stops, a stroke style from the list, the samples per type", () => {
    const field = fnBody(frag, "dssField");
    expect(field).toContain("const parts = ed.text.has(key) ? null : dssPartsNow(ed, key, tok.type, now.value);");
    expect(field).toContain('options: DESIGN_EDIT_STROKES.map((x) => ({ value: x, label: x }))');
    const apply = fnBody(frag, "dssPartsApply");
    expect(apply).toContain("designEditJoin(type, Object.fromEntries(parts.map((p) => [p.part, p.text])), designEditValueOf({ state: ed.state, changes: [] }, key).value)");
    expect(apply).toContain("if (r.value !== undefined) designEditPut(ed, key, type, r.value);");
    expect(fnBody(frag, "dssPartInput")).toContain("ed.text.set(`${key}#${part}`, s);");
    const stops = fnBody(frag, "dssStops");
    expect(stops).toContain("if (add ? n >= 12 : n <= 2) return;");
    const parts = fnBody(frag, "dssParts");
    expect(parts).toContain("uiInput({ key: `dse:${k}`, value: p.text, oninput: (s) => dssPartInput(key, tok.type, p.part, s, input), mono: true");
    expect(parts).toContain('el("span", "dse-part-label", label)');
    const token = fnBody(frag, "dssToken");
    for (const s of ['paint(sample, tok.type === "fontWeight" ? "weight" : tok.type === "typography" ? "font" : "family", v.resolved, id)', 'paint(box, tok.type === "border" ? "border" : "stroke", v.resolved, id)'])
      expect([s, token.includes(s)]).toEqual([s, true]);
    expect(fnBody(frag, "dssClick")).toContain('else if (act === "dse-stop-add" || act === "dse-stop-remove") dssStops(ed, b.dataset.key, act === "dse-stop-add");');
    const css = cssSource();
    for (const s of [".dss-list > .dss-wide{ grid-column:1 / -1; }", ".dse-parts{ flex:1 1 100%; display:grid;", ".dse-parts[data-type=gradient]{ grid-template-columns:minmax(0, 2fr) minmax(0, 1fr); }", ".dss-stroke{ flex:none; width:64px; height:0;"])
      expect([s, css.includes(s)]).toEqual([s, true]);
  });

  test("CSS: the bar stays in sight, a changed row is marked, the fields wrap at 390 px; 44 px targets on touch", () => {
    const css = cssSource();
    for (const s of [".dse-bar{ position:sticky; top:0;", ".dse-field{ flex:1 1 100%; display:flex; flex-wrap:wrap;", ".dss-tok:not(.dse-changed) .dse-revert{ display:none; }", ".dss-tok:not(.dse-bad) .dse-err{ display:none; }", ".dse-color{ width:44px; height:44px; }",
      ".dss-tok.dse-removed .dss-var, .dss-tok.dse-removed .dss-val{ text-decoration:line-through; }", ".dse-tools{ display:flex;", ".dse-add-row > .dse-add-field{ flex:1 1 160px; }", ".dse-rename, .dse-remove, .dss-scan, .dse-add .btn, .dse-renaming .btn{ min-width:44px; min-height:44px; }"])
      expect([s, css.includes(s)]).toEqual([s, true]);
  });

  test("the error codes and their texts in every locale", () => {
    const L = (globalThis as any).PiaynLocales;
    const ph = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    for (const code of ["bad_system_edit", "system_changed", "system_invalid", "system_unwritable", "system_write_failed", "system_token_in_use"]) {
      for (const l of I18N_LOCALES) expect([code, l, withLocale(l, () => UI.requestErrorText(code, "x", { file: "tokens.json", token: "color.x" })).includes("{")]).toEqual([code, l, false]);
    }
    // (Stage 4.6c) the scan's request names the tool's action in every locale
    for (const l of I18N_LOCALES) expect([l, L[l]["design.sys.scan.prompt"].includes('design({action: "scan"})')]).toEqual([l, true]);
    for (const l of I18N_LOCALES) for (const k of Object.keys(L.en).filter((x) => x.startsWith("design.sys.edit") || x.startsWith("design.sys.err")))
      expect([l, k, ph(L[l][k] ?? "").join()]).toEqual([l, k, ph(L.en[k]).join()]);
  });
});
