// Plan mode in the UI (Stage 2.5f): lib.js planToggle / planProposed / latestAnswerAt, the plan.* texts in every
// language, and source checks of index.html / app.css (#plan-bar, #plan-chip's place, /plan). The chip, the bar and the
// menu entry are web/features/plan since Stage 8.6h: tests/web-cards.test.tsx. Browser-less.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { I18N_LOCALES } from "../src/static.ts";
import { cssSource, htmlSource, loadLib, missingKeys, pageSource, spriteSource } from "./helpers/source.ts";

const ROOT = join(import.meta.dir, "..");
for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("./helpers/i18n.ts");
const UI = loadLib();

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
  const KEYS = ["menu.planOn", "menu.planOff", "cmd.plan", "cmd.plan.args", "cmd.planArgs", "plan.chip", "plan.chipTitle", "plan.on", "plan.ready", "plan.turnOff", "plan.keep", "plan.approve", "plan.keepHint", "plan.turnedOn", "plan.turnedOff", "plan.failed", "plan.approveFailed", "err.plan_off"];
  test("every text (its keys are there; every language's keys, placeholders and plurals: unit-ui-lib's parity, Stage 5.4m); the failures name the error", () => {
    expect(missingKeys(KEYS)).toEqual([]);
    for (const k of KEYS) if (k.endsWith("Failed") || k === "plan.failed") expect([k, dicts.ko[k].includes("{error}")]).toEqual([k, true]);
  });

  const html = htmlSource();
  const css = cssSource();

  // (Stage 8.6h) the chip, the bar, its goal row, the menu entry and their requests: web/features/plan, tests/web-cards.test.tsx
  test("index.html: the bar above the composer, the chip's place beside the model chip, the icons; /plan; the CSS", () => {
    expect(html).toContain('<div id="plan-bar" class="plan-bar" hidden></div>');
    expect(html.indexOf('id="plan-bar"')).toBeLessThan(html.indexOf('<form id="form"'));
    expect(html.indexOf('id="plan-bar"')).toBeLessThan(html.indexOf('id="esc-hint-host"'));
    expect(html.indexOf('<span id="plan-chip-host" class="plan-chip-host"></span>')).toBeGreaterThan(html.indexOf('id="model-chip"'));
    expect(spriteSource()).toContain('<symbol id="i-list-checks"');
    expect(spriteSource()).toContain('<symbol id="i-map"'); // (Stage 5.6i: the chip's and the bar's own icon)
    expect(pageSource()).toContain('\n  command("plan", async (arg, sid) => {\n'); // (web/core/page/commands.ts since Stage 8.8i)
    expect(pageSource()).toContain('planToggle(arg, callPort("planOn", sid))');
    for (const rule of [".plan-goal{", ".plan-bar{", ".plan-chip.on{", ".plan-chip-host{ display:contents; }"]) expect([rule, css.includes(rule)]).toEqual([rule, true]);
    // (Stage 9.9c) the plan chip sits in the composer's tools row on every width (the phone's own line for it went)
    expect(css).not.toContain(".composer:has(#plan-chip");
    expect(missingKeys(["plan.goalCheck", "plan.goalHint", "plan.goalLabel"])).toEqual([]);
  });
  test("(Stage 9.9c, D466, F15) the chip is the word \"Plan\" as a toggle: no icon, no outline; on = the --active face and weight", () => {
    const chip = readFileSync(new URL("../web/features/plan/Plan.tsx", import.meta.url), "utf8");
    const body = chip.slice(chip.indexOf("export function PlanChip"), chip.indexOf("/** The goal row"));
    expect(body).not.toContain("<Icon");
    const rule = (sel: string) => (css.match(new RegExp(`(?:^|\\n)${sel.replace(/[.]/g, "\\.")}\\{([^}]*)\\}`)) ?? [])[1] ?? "";
    expect(rule(".plan-chip")).not.toContain("border:1px");
    expect([rule(".plan-chip.on").includes("background:var(--active)"), rule(".plan-chip.on").includes("font-weight:600")]).toEqual([true, true]);
  });
});
