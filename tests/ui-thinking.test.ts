// Stage 3.6h (D129): "/thinking <level>" in the composer lists the levels of the chip's model (lib.js thinkingArgQuery,
// thinkingOptions, reasoningModels; app.js showThinkingArgs / renderThinkingArgs / chooseArg). The browser path:
// tests/e2e.d/thinking.ts. Run: bun test tests/ui-thinking.test.ts
import { describe, expect, test } from "bun:test";
import { appSource, fnBody, loadLib, withLocale } from "./helpers/source.ts";

for (const f of ["ko", "en", "ja", "zh-CN"]) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const UI = loadLib();
const app = appSource();

describe("lib.js thinkingArgQuery", () => {
  test("the word after \"/thinking \" (lowercased), \"\" right after the space; null for anything else", () => {
    expect(UI.thinkingArgQuery("/thinking ")).toBe("");
    expect(UI.thinkingArgQuery("/thinking Hi")).toBe("hi");
    expect(UI.thinkingArgQuery("/THINKING\thigh")).toBe("high");
    for (const t of ["/thinking", "/thinkin ", "/thinking high ", "/thinking a b", "x /thinking ", "", null, undefined]) expect(UI.thinkingArgQuery(t)).toBe(null);
  });
});

describe("lib.js thinkingOptions", () => {
  const L = ["off", "low", "medium", "high"];
  test("all levels for \"\"; a prefix of the id or of the label in the UI language; no match: all of them", () => {
    expect(UI.thinkingOptions(L, "")).toEqual(L);
    expect(UI.thinkingOptions(L, "h")).toEqual(["high"]);
    expect(UI.thinkingOptions(L, "LO")).toEqual(["low"]);
    withLocale("ko", () => expect(UI.thinkingOptions(L, "me")).toEqual(["medium"])); // (labels are the ids: 3.6k)
    expect(UI.thinkingOptions(L, "zz")).toEqual(L);
  });
  test("junk in: only string levels, [] for no array", () => {
    expect(UI.thinkingOptions(["off", 3, "", null, "high"], "")).toEqual(["off", "high"]);
    expect(UI.thinkingOptions(null, "a")).toEqual([]);
  });
});

describe("lib.js reasoningModels", () => {
  const rows = [
    { provider: "a", id: "1", reasoning: true, thinkingLevels: ["off", "high"] },
    { provider: "b", id: "2", reasoning: false, thinkingLevels: ["off"] },
    { provider: "c", id: "3", reasoning: true, thinkingLevels: ["off"] }, // (one level: nothing to choose)
    { provider: "d", id: "4", reasoning: true, thinkingLevels: ["low", "high"] },
    { provider: "e", id: "5", reasoning: true, thinkingLevels: ["off", "low", "high"] },
  ];
  test("models with two levels or more, starred first, then the list's order, at most `limit`", () => {
    expect(UI.reasoningModels(rows, []).map((m: any) => m.id)).toEqual(["1", "4", "5"]);
    expect(UI.reasoningModels(rows, ["e/5"]).map((m: any) => m.id)).toEqual(["5", "1", "4"]);
    expect(UI.reasoningModels(rows, [], 2).map((m: any) => m.id)).toEqual(["1", "4"]);
    expect(UI.reasoningModels(null, null)).toEqual([]);
  });
});

describe("app.js \"/thinking\" list", () => {
  test("updateCommands takes \"/thinking <level>\" in a session (Esc keeps it closed for the same text); the list's rows and picks", () => {
    const u = fnBody(app, "updateCommands");
    expect(u).toContain("thinkingArgQuery(text.value)");
    expect(u).toContain("if (text.value === cmdClosedFor) { closeCommands(); return false; }");
    const s = fnBody(app, "showThinkingArgs");
    for (const want of ['fill: `/thinking ${lv}`', 't("cmd.noThinking", { model })', 'fill: `/model ${x.provider}/${x.id}`', 'if (c.pinned) note = { text: t("cmd.modelPinned") };', "items.findIndex((x) => x.now)"]) expect(s).toContain(want);
    expect(fnBody(app, "renderCommands")).toContain("if (cmdPop.arg) renderThinkingArgs(box);");
    const k = fnBody(app, "commandKey");
    expect(k).toContain("if (!n) return false;");
    expect(k).toContain("chooseArg(c, e.key === \"Enter\")");
  });
  test("every level has a hint in the four dictionaries", () => {
    const I18N = (globalThis as any).PiaynI18n;
    for (const loc of ["ko", "en", "ja", "zh-CN"]) withLocale(loc, () => {
      for (const lv of ["off", "minimal", "low", "medium", "high", "xhigh", "max"]) expect(I18N.t(`think.hint.${lv}`)).not.toBe(`think.hint.${lv}`);
      expect(I18N.t("think.listHead", { model: "M" })).toContain("M");
    });
  });
});

// ---- Stage 3.6i (D130): the thinking chip beside the model chip (lib.d/app.d/css.d think-chip, hook "modelChip")
describe("lib.d thinkBars", () => {
  test("a bar per level other than off, lit up to the chosen one; off or an unknown level: none lit", () => {
    expect(UI.thinkBars(["off", "low", "medium", "high"], "medium")).toEqual({ total: 3, on: 2 });
    expect(UI.thinkBars(["off", "low", "high"], "off")).toEqual({ total: 2, on: 0 });
    expect(UI.thinkBars(["low", "high"], "high")).toEqual({ total: 2, on: 2 });
    expect(UI.thinkBars(["off", "low"], "max")).toEqual({ total: 1, on: 0 });
    expect(UI.thinkBars(null, "low")).toEqual({ total: 0, on: 0 });
  });
});
describe("think-chip wiring", () => {
  const frag = require("node:fs").readFileSync(require("node:path").join(import.meta.dir, "../public/app.d/think-chip.js"), "utf8");
  const html = require("node:fs").readFileSync(require("node:path").join(import.meta.dir, "../public/index.html"), "utf8");
  test("renderChip emits modelChip (c, m) last; the fragment follows it and registers its menu as an overlay", () => {
    const r = fnBody(app, "renderChip");
    expect(r.trim().split("\n").at(-1)).toContain('App.emit("modelChip", c, m);');
    expect(frag.split("\n")).toContain('App.on("modelChip", tcRender, 10);');
    expect(frag).toContain('App.overlay("think-menu", { close: () => tcClose(false), closeOn: { login: 26');
    expect(frag).not.toMatch(/\.style\b|setProperty|cssText/);
  });
  test("the chip sits right after the model chip, a real button with the menu it controls; hidden until a model with levels", () => {
    const at = html.indexOf('id="model-chip"'), chip = html.indexOf('id="think-chip"'), plan = html.indexOf('id="plan-chip"');
    expect(at).toBeGreaterThan(0);
    expect(chip).toBeGreaterThan(at);
    if (plan > 0) expect(chip).toBeLessThan(plan);
    expect(html).toMatch(/<button type="button" id="think-chip" class="think-chip" aria-haspopup="menu" aria-expanded="false" aria-controls="think-menu" hidden>/);
    expect(html).toContain('<div id="think-menu" class="menu think-menu" role="menu" data-i18n-aria-label="tc.menu" hidden></div>');
  });
});
