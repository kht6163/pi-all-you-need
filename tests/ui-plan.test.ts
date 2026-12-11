// Plan mode in the UI (Stage 2.5f): lib.js planToggle / planProposed / latestAnswerAt, the plan.* texts in every
// language, and source checks of index.html / app.css (#plan-bar, #plan-chip's place, /plan). The chip, the bar and the
// menu entry are web/features/plan since Stage 8.6h: tests/web-cards.test.tsx. Browser-less.
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import ts from "typescript";
import { I18N_LOCALES } from "../src/static.ts";
import { ROOT } from "./helpers/env.ts";
import { loadLib, missingKeys } from "./helpers/source.ts";
import { callsOf, code } from "./helpers/code-ast.ts";
import { cssMentions, decls, hasRule, pageDoc, spriteIds } from "./helpers/sheet.ts";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("./helpers/i18n.ts");
const UI = loadLib();
/** The JSX tag names in function `fn` of `file` (root-relative), parsed. */
function jsxTagsOf(file: string, fn: string): string[] {
  const sf = ts.createSourceFile(file, ts.sys.readFile(join(ROOT, file)) ?? "", ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const out: string[] = [];
  const tags = (n: ts.Node): void => { if (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) out.push(n.tagName.getText(sf)); ts.forEachChild(n, tags); };
  const find = (n: ts.Node): void => { if (ts.isFunctionDeclaration(n) && n.name?.text === fn) tags(n); else ts.forEachChild(n, find); };
  find(sf);
  expect(out.length).toBeGreaterThan(0); // (the function is there)
  return out;
}

describe("lib.js plan helpers", () => {
  test("planToggle: '' toggles, on / off in any case, anything else is null", () => {
    expect([UI.planToggle("", false), UI.planToggle("", true), UI.planToggle(undefined, false)]).toEqual([true, false, true]);
    expect([UI.planToggle("on", true), UI.planToggle(" OFF ", true), UI.planToggle("Off", false)]).toEqual([true, false, false]);
    expect([UI.planToggle("approve", true), UI.planToggle("on please", false)]).toEqual([null, null]);
  });

  test("planProposed: on, idle, nothing queued, an answer after plan mode went on and after Keep planning", () => {
    const items = [{ type: "user", text: "plan it", at: 100 }, { type: "assistant", text: "1. a\n2. b", at: 200 }];
    const st = (o: any = {}) => ({ items, busy: false, plan: { on: true, at: 50 }, ...o });
    expect(UI.planProposed(st())).toBe(true);
    expect(UI.planProposed(st({ plan: undefined }))).toBe(false);
    expect(UI.planProposed(st({ plan: { on: true, at: 250 } }))).toBe(false); // turned on after that answer
    expect(UI.planProposed(st({ busy: true }))).toBe(false);
    expect(UI.planProposed(st({ compacting: true }))).toBe(false);
    expect(UI.planProposed(st({ items: [...items, { type: "user", text: "more", queued: true }] }))).toBe(false);
    expect(UI.planProposed(st(), 200)).toBe(false); // Keep planning on this answer
    expect(UI.planProposed(st({ items: [...items, { type: "assistant", text: "revised", at: 300 }] }), 200)).toBe(true);
    expect(UI.planProposed(st({ items: [{ type: "user", text: "x", at: 100 }] }))).toBe(false); // no answer yet
    expect([UI.planProposed(null), UI.planProposed({})]).toEqual([false, false]);
    expect([UI.latestAnswerAt(items), UI.latestAnswerAt([]), UI.latestAnswerAt([{ type: "assistant" }])]).toEqual([200, undefined, undefined]);
  });

  test("planProposed: a run that stopped partway is no plan (it must end with an answer's text; thinking aside)", () => {
    const user = { type: "user", text: "plan it", at: 100 }, text = { type: "assistant", text: "Let me look first.", at: 200 };
    const st = (items: any[]) => ({ items, busy: false, plan: { on: true, at: 50 } });
    expect(UI.planProposed(st([user, text, { type: "tool", name: "read", status: "aborted", at: 200 }]))).toBe(false);
    expect(UI.planProposed(st([user, text, { type: "note", code: "model_error", text: "Model error: x", at: 200 }]))).toBe(false);
    expect(UI.planProposed(st([user, text, { type: "note", code: "aborted", text: "Stopped.", at: 200 }]))).toBe(false);
    expect(UI.planProposed(st([user, text, { type: "note", code: "cut_off", text: "cut off", at: 200 }]))).toBe(false);
    expect(UI.planProposed(st([user, text, { type: "user", text: "again", at: 300 }]))).toBe(false);
    expect(UI.planProposed(st([user, text, { type: "thinking", text: "done", at: 200 }]))).toBe(true);
    expect(UI.latestAnswerAt([user, text, { type: "tool", name: "read", at: 200 }])).toBeUndefined();
  });

  test("plan_off is a known request error", () => {
    expect(UI.requestErrorText("plan_off", "x")).not.toBe("x");
  });
});

describe("plan mode texts and wiring", () => {
  const dicts = (globalThis as any).PiaynLocales;
  const KEYS = ["menu.planOn", "menu.planOff", "cmd.plan", "cmd.plan.args", "cmd.planArgs", "plan.chip", "plan.chipTitle", "plan.on", "plan.ready", "plan.turnOff", "plan.keep", "plan.approve", "plan.keepHint", "plan.turnedOn", "plan.turnedOff", "plan.failed", "plan.approveFailed"]; // (err.plan_off: tests/lint-error-texts.test.ts, Stage 11.7t)
  test("every text (its keys are there; every language's keys, placeholders and plurals: unit-ui-lib's parity, Stage 5.4m); the failures name the error", () => {
    expect(missingKeys(KEYS)).toEqual([]);
    for (const k of KEYS) if (k.endsWith("Failed") || k === "plan.failed") expect([k, dicts.ko[k].includes("{error}")]).toEqual([k, true]);
  });

  // (Stage 11.7e, D585) the page, the sprite and the stylesheet parsed (tests/helpers/sheet.ts); the code's calls parsed
  const doc = pageDoc();
  const before = (a: string, b: string) => (doc.getElementById(a)!.compareDocumentPosition(doc.getElementById(b)!) & 4) === 4;

  // (Stage 8.6h) the chip, the bar, its goal row, the menu entry and their requests: web/features/plan, tests/web-cards.test.tsx
  test("index.html: the bar above the composer, the chip's place beside the model chip, the icons; /plan; the CSS", () => {
    const bar = doc.getElementById("plan-bar")!, host = doc.getElementById("plan-chip-host")!;
    expect([bar.tagName, bar.className, bar.hidden, bar.childNodes.length]).toEqual(["DIV", "plan-bar", true, 0]);
    expect([before("plan-bar", "form"), before("plan-bar", "esc-hint-host")]).toEqual([true, true]);
    // (after #chip-host, where the model chip is drawn: #model-chip is not in the markup, so the old text check of its
    // place was always true)
    expect([host.tagName, host.className, host.childNodes.length, before("chip-host", "plan-chip-host")]).toEqual(["SPAN", "plan-chip-host", 0, true]);
    expect(["i-list-checks", "i-map"].filter((i) => !spriteIds().includes(i))).toEqual([]); // (Stage 5.6i: i-map the chip's and the bar's own icon)
    // /plan (web/core/page/commands.ts since Stage 8.8i; registered: tests/web-page-me.test.ts): planToggle over the port's planOn
    const cmds = code(["web/core/page/commands.ts"]);
    expect([callsOf(cmds, "command", "plan").length, callsOf(cmds, "planToggle").length, callsOf(cmds, "callPort", "planOn").length]).toEqual([1, 1, 1]);
    expect([".plan-goal", ".plan-bar", ".plan-chip.on"].filter((s) => !hasRule(s))).toEqual([]);
    expect(decls(".plan-chip-host")).toEqual({ display: "contents" });
    // (Stage 9.9c) the plan chip sits in the composer's tools row on every width (the phone's own line for it went)
    expect(cssMentions(".composer:has(#plan-chip")).toBe(false);
    expect(missingKeys(["plan.goalCheck", "plan.goalHint", "plan.goalLabel"])).toEqual([]);
  });
  test("(Stage 9.9c, D466, F15) the chip is the word \"Plan\" as a toggle: no icon, no outline; on = the --active face and weight", () => {
    // (Stage 11.7e, D585) no icon in PlanChip's JSX (parsed: tests/web-cards.test.tsx "plan mode" draws the chip); the stylesheet parsed
    expect(jsxTagsOf("web/features/plan/Plan.tsx", "PlanChip")).not.toContain("Icon");
    expect(Object.keys(decls(".plan-chip") ?? {}).filter((p) => p.startsWith("border") && p !== "border-radius")).toEqual([]);
    const on = decls(".plan-chip.on");
    expect([on?.background, on?.["font-weight"]]).toEqual(["var(--active)", "600"]);
  });
});
