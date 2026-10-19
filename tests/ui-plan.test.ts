// Plan mode in the UI (Stage 2.5f): lib.js planToggle / planProposed / latestAnswerAt, the plan.* texts in every
// language, and source checks of index.html / app.js / app.css (#plan-bar, #plan-chip, the session ⋯ menu entry, /plan,
// Approve plan / Keep planning). Browser-less.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { I18N_LOCALES } from "../src/static.ts";

const ROOT = join(import.meta.dir, "..");
for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
require("../public/lib.js");
const UI = (globalThis as any).PiaynLib;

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
  test("every text in every language, placeholders kept", () => {
    for (const l of I18N_LOCALES) for (const k of KEYS) {
      expect([l, k, typeof dicts[l][k]]).toEqual([l, k, "string"]);
      if (k.endsWith("Failed") || k === "plan.failed") expect([l, k, dicts[l][k].includes("{error}")]).toEqual([l, k, true]);
    }
  });

  const html = readFileSync(join(ROOT, "public/index.html"), "utf8");
  const app = readFileSync(join(ROOT, "public/app.js"), "utf8");
  const css = readFileSync(join(ROOT, "public/app.css"), "utf8");
  const fn = (name: string) => { const i = app.indexOf(`function ${name}(`); expect(i).toBeGreaterThan(-1); return app.slice(i, app.indexOf("\n}\n", i)); };

  test("index.html: the bar above the composer, the chip beside the model chip, the menu entry, the icon", () => {
    expect(html).toContain('<div id="plan-bar" class="plan-bar" hidden>');
    for (const id of ["plan-text", "plan-off", "plan-keep", "plan-approve"]) expect(html).toContain(`id="${id}"`);
    expect(html.indexOf('id="plan-bar"')).toBeLessThan(html.indexOf('<form id="form"'));
    expect(html.indexOf('id="plan-chip"')).toBeGreaterThan(html.indexOf('id="model-chip"'));
    expect(html).toContain('data-act="plan"');
    expect(html).toContain('<symbol id="i-list-checks"');
  });

  test("app.js: the state drives the bar; approve posts {approve, requestId}; /plan, the chip and the menu toggle", () => {
    expect(fn("syncHeader")).toContain("syncPlan();");
    const sync = fn("syncPlan");
    expect(sync).toContain("planProposed(st, planKept.get(current))");
    expect(sync).toContain('$("plan-approve").hidden = !ready;');
    expect(app).toContain("JSON.stringify({ approve: true, requestId: uuid() })");
    expect(fn("setPlan")).toContain("JSON.stringify({ on })");
    expect(app).toContain('else if (b.dataset.act === "plan") setPlan(s.id, !planOn(s.id))');
    expect(app).toContain("plan: async (arg, sid) => {");
    expect(app).toContain("planKept.set(current, latestAnswerAt(lastState.items));");
    // declared before anything that may call syncHeader
    expect(app.indexOf("const planKept = new Map();")).toBeLessThan(app.indexOf("function syncHeader("));
    expect(css).toContain(".plan-bar{");
    expect(css).toContain(".plan-chip.on{");
    // a phone-width model chip leaves room for the plan chip only while that one is shown
    expect(css).toContain(".composer:has(#plan-chip:not([hidden])) .model-chip{ max-width:calc(100% - 7em); }");
    // an approval that finds plan mode off already (an earlier one went through) says nothing
    expect(app).toContain('if (err.code === "plan_off") return;');
  });
});
