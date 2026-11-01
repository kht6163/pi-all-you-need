// The System view's Edit mode (Stage 4.5d, D211): lib.d/design-system.js's designEdit* under no DOM, on a system and
// raw values read by the server's own readSystemState (a field's text and value per type and the file's form kept, the
// CSS an edited value makes, the view's system with the edits — an alias, a mode without its own value, contrast
// measured again as the server measures it —, the edits a save sends, Undo / revert / rebase), the fragment's wiring
// (the PUT and its answers, fields as app controls, the live view repainted only through dssPaint, text only as
// textContent) and its CSS. The browser flow: tests/e2e.d/design-system.ts. Run: bun test tests/ui-design-system-edit.test.ts
import { beforeAll, describe, expect, test } from "bun:test";
import { readSystemState, memoryFs, type SystemState } from "../src/design/system-edit.ts";
import { contrastRatio, parseColor } from "../src/design/system.ts";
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

describe("the fragment (app.d/design-system.js): Edit mode", () => {
  test("the save: PUT …/design/system {base, edits}; 409 system_changed rebases, 422 system_invalid shows the problems; the saved state shown", () => {
    const save = fnBody(frag, "dssSave");
    expect(save).toContain('api(`${designListUrl(sid)}/system`, { method: "PUT", body: JSON.stringify({ base: ed.state.base, edits }) })');
    expect(save).toContain("const dropped = designEditRebase(ed, now);");
    expect(save).toContain('err.code === "system_invalid" && err.params && Array.isArray(err.params.problems)');
    expect(save).toContain('notice(() => t("design.sys.edit.saved", { count: edits.length }), "info");');
    expect(save).toContain("if (!ed || ed.saving || ed.bad.size) return;");
    // the edit starts from GET's base and raw values; the switch off: read-only
    expect(fnBody(frag, "dssClick")).toContain("m.sysEdit = { state: dsn.sysState, changes: [], open: null, text: new Map(), bad: new Set(), problems: [], saving: false };");
    expect(frag).toContain("const dssCanEdit = () => !!(dsn && dsn.sysState && dsn.sysState.base && (dsn.list ? dsn.list.on !== false : dsnOn !== false));");
    // the view while editing: the system the edit started from with its changes
    expect(fnBody(frag, "dssView")).toContain("const from = ed ? ed.state.system : sys, shown = ed ? designEditPreview(from, ed) : sys;");
  });

  test("fields: app controls (uiInput, mcpSelect for a weight, the native color input), text as textContent; the live view only through dssPaint", () => {
    const field = fnBody(frag, "dssField");
    expect(field).toContain('uiInput({ key: `dse:${key}`, value: text, oninput: (s) => dssInput(key, tok.type, s), mono: true, label, invalid: ed.bad.has(key), disabled: ed.saving })');
    expect(field).toContain("box.append(mcpSelect({ key: `dse:${key}`");
    expect(field).toContain("onPick: (w) => { const n = Number(w); if (!Number.isInteger(n)) return; designEditPut(ed, key, tok.type, n);"); // (the listbox gives its value as text)
    expect(field).toContain('pick.type = "color";');
    expect(field).toContain('el("span", "dse-err", t("design.sys.edit.invalid", { type: tok.type }))');
    const live = fnBody(frag, "dssLive");
    expect(live).toContain("dssPaint(live.rows.map((r) => ({ i: r.i, kind: r.kind, css: byName.has(r.name) ? designResolve(sys, byName.get(r.name), live.mode) : \"\", name: r.name })));");
    expect(fnBody(frag, "dssInput")).toContain("const v = designEditValue(type, s, designEditValueOf({ state: ed.state, changes: [] }, key).value);");
    for (const src of [frag, publicSource("lib.d/design-system.js")]) expect(src).not.toMatch(/\.style\b|setAttribute\("style"|cssText|setProperty|innerHTML|outerHTML|insertAdjacentHTML|fillMarkdown/);
    // the bar's status: a live region written only when its text changes
    expect(fnBody(frag, "dssBarSync")).toContain("if (status.textContent !== text) status.textContent = text;");
  });

  test("CSS: the bar stays in sight, a changed row is marked, the fields wrap at 390 px; 44 px targets on touch", () => {
    const css = cssSource();
    for (const s of [".dse-bar{ position:sticky; top:0;", ".dse-field{ flex:1 1 100%; display:flex; flex-wrap:wrap;", ".dss-tok:not(.dse-changed) .dse-revert{ display:none; }", ".dss-tok:not(.dse-bad) .dse-err{ display:none; }", ".dse-color{ width:44px; height:44px; }"])
      expect([s, css.includes(s)]).toEqual([s, true]);
  });

  test("the error codes and their texts in every locale", () => {
    const L = (globalThis as any).PiaynLocales;
    const ph = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    for (const code of ["bad_system_edit", "system_changed", "system_invalid", "system_unwritable", "system_write_failed"]) {
      for (const l of I18N_LOCALES) expect([code, l, withLocale(l, () => UI.requestErrorText(code, "x", { file: "tokens.json" })).includes("{")]).toEqual([code, l, false]);
    }
    for (const l of I18N_LOCALES) for (const k of Object.keys(L.en).filter((x) => x.startsWith("design.sys.edit") || x.startsWith("design.sys.err")))
      expect([l, k, ph(L[l][k] ?? "").join()]).toEqual([l, k, ph(L.en[k]).join()]);
  });
});
