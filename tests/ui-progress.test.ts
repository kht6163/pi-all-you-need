// Stage 5.2d (D274): plan progress's page code (lib.d/progress.js, css.d/progress.css; the chip, rows and card:
// web/features/progress since Stage 8.6h, tests/web-cards.test.tsx): the state's progress made safe to draw, Running
// now's pill, the chip's place in the head, the error code, and the four languages. The browser flow: tests/e2e.d/progress.ts.
// Run: bun test tests/ui-progress.test.ts
import { describe, expect, test } from "bun:test";
import { I18N_LOCALES } from "../src/static.ts";
import { loadLib, missingKeys, withLocale } from "./helpers/source.ts";
import { callsOf, code } from "./helpers/code-ast.ts";
import { hasRule, pageDoc } from "./helpers/sheet.ts";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("./helpers/i18n.ts");
const UI = loadLib();
const I18N = (globalThis as any).PiaynI18n;
describe("plan progress (Stage 5.2d)", () => {
  test("progressOf: only well-formed numbers make a list; steps with a known state, at most 50", () => {
    expect(UI.progressOf({ progress: { done: 1, total: 3, blocked: 1, now: "b", source: "answer", steps: [{ text: "a", state: "done" }, { text: "b", state: "open" }, { text: 5, state: "open" }, { text: "c", state: "weird" }, null] } })).toEqual({
      done: 1, total: 3, blocked: 1, now: "b", nowBlocked: false, source: "answer", steps: [{ text: "a", state: "done" }, { text: "b", state: "open" }],
    });
    expect(UI.progressOf({ progress: { done: 2, total: 2, source: "tool", nowBlocked: true } })).toMatchObject({ now: "", source: "tool", nowBlocked: true, steps: [] });
    for (const bad of [undefined, {}, { progress: null }, { progress: { done: 3, total: 2 } }, { progress: { done: 0, total: 0 } }, { progress: { done: -1, total: 2 } }, { progress: { done: 1, total: 2, blocked: 2 } }, { progress: { done: "1", total: 2 } }]) {
      expect(UI.progressOf(bad)).toBeNull();
    }
    expect(UI.progressOf({ progress: { done: 0, total: 60, steps: Array.from({ length: 60 }, (_, i) => ({ text: `s${i}`, state: "open" })) } }).steps.length).toBe(50);
  });

  test("applyProgress: named rows take their numbers (0: none any more), the others keep theirs; the ids that changed", () => {
    const rows: any[] = [{ id: "1", progress: { done: 1, total: 2 } }, { id: "2" }, { id: "3", progress: { done: 1, total: 3 } }];
    const changed = UI.applyProgress(rows, { progress: { 1: [2, 2, 0], 2: [0, 4, 1], 9: [1, 1, 0], 3: [1, 3, 0] } });
    expect([...changed].sort()).toEqual(["1", "2"]);
    expect(rows.map((r) => r.progress)).toEqual([{ done: 2, total: 2 }, { done: 0, total: 4, blocked: 1 }, { done: 1, total: 3 }]);
    expect([...UI.applyProgress(rows, { progress: { 1: 0, 3: [9, 3, 0] } })]).toEqual(["1", "3"]);
    expect([rows[0].progress, rows[2].progress]).toEqual([undefined, undefined]);
    expect([...UI.applyProgress(rows, { busy: [] })]).toEqual([]);
    expect(UI.progressRowOf({ progress: { done: 1, total: 2, blocked: 1 } })).toEqual({ done: 1, total: 2, blocked: 1 });
    expect(UI.progressRowOf({})).toBeNull();
  });

  test("Running now: a session's progress read safely, only when it has one", () => {
    const v = UI.runningView({ sessions: [{ id: "1", title: "A", busy: true, checklist: { done: 1, total: 2, now: "b" } }, { id: "2", title: "B", busy: true, checklist: { done: 5, total: 2 } }] });
    expect(v.sessions[0].checklist).toEqual({ done: 1, total: 2, blocked: 0, now: "b", nowBlocked: false });
    expect("checklist" in v.sessions[1]).toBe(false);
    // the row's "checklist" pill in the progress.rn text (React since Stage 8.4b; parsed, Stage 11.7e, D585 — weak: named, not drawn)
    const frag = code(["web/features/running/Sessions.tsx"]);
    expect([frag.strings.has("checklist"), callsOf(frag, "t", "progress.rn").length]).toEqual([true, 1]);
  });

  // (Stage 8.6h) the chip, the popover, the row's mark, the card's line, the row patches: web/features/progress,
  // tests/web-cards.test.tsx
  test("the chip sits in the head before #sched-chip; the error code; its CSS", () => {
    // (Stage 11.7e, D585) the page and the stylesheet parsed (tests/helpers/sheet.ts)
    const doc = pageDoc(), chip = doc.getElementById("goal-chip")!;
    expect([chip.tagName, chip.className, chip.hidden, chip.compareDocumentPosition(doc.getElementById("sched-chip")!) & 4]).toEqual(["SPAN", "work-wrap", true, 4]);
    expect(UI.requestErrorText("bad_progress", "x")).not.toBe("x");
    expect(hasRule(".progress-chip")).toBe(true);
  });

  // (Stage 5.6i, D292) one chip for the work: the progress and the goal (set, checking, met or given up)
  test("workChipOf: progress only, goal only, both, checking, met and given up; none without them", () => {
    const progress = { done: 3, total: 7, now: "c", source: "answer", steps: [] };
    const goal = { command: "bun test", tries: 2, max: 5, at: 1 };
    expect([UI.workChipOf(null), UI.workChipOf({}), UI.workChipOf({ goal: { command: "" }, goalEnd: { event: "set" } })]).toEqual([null, null, null]);
    const p = UI.workChipOf({ progress });
    expect([p.goal, p.end, p.progress.done, UI.workGoalState(p)]).toEqual([null, null, 3, ""]);
    expect(UI.workChipOf({ goal })).toEqual({ progress: null, goal: { command: "bun test", tries: 2, max: 5, checking: false, key: "goal.chipTries" }, end: null });
    expect(UI.workChipOf({ goal: { ...goal, tries: 0 } }).goal.key).toBe("goal.chip");
    const both = UI.workChipOf({ progress, goal });
    expect([both.progress.total, both.goal.tries, UI.workGoalState(both)]).toEqual([7, 2, "set"]);
    // checking only while the session works (goalChip's rule)
    expect(UI.workGoalState(UI.workChipOf({ busy: true, goal: { ...goal, checking: 9 } }))).toBe("checking");
    expect(UI.workGoalState(UI.workChipOf({ busy: false, goal: { ...goal, checking: 9 } }))).toBe("set");
    // ended: met / given up, alone or beside the progress; a goal set again wins over an old end
    expect(UI.workChipOf({ goalEnd: { event: "met", tries: 2, max: 5, at: 3 } })).toEqual({ progress: null, goal: null, end: { event: "met", tries: 2, max: 5 } });
    expect(UI.workGoalState(UI.workChipOf({ progress, goalEnd: { event: "gave_up", tries: 5, max: 5 } }))).toBe("gave_up");
    expect(UI.workChipOf({ goal, goalEnd: { event: "met", tries: 1, max: 5 } }).end).toBeNull();
    expect(UI.workChipOf({ goalEnd: { event: "met", tries: "x" } }).end).toEqual({ event: "met", tries: 0, max: 5 });
  });

  test("every progress key in the four languages, a real translation each", () => {
    expect(missingKeys(["progress.goalHead", "progress.goalTries", "progress.goalMet", "progress.goalGaveUp", "progress.goalState", "progress.goalChecking", "progress.goalMetState", "progress.goalGaveUpState", "progress.goalNone", "progress.goalChange", "progress.goalDrop", "progress.goalSet", "progress.goalFailed", "progress.hideEndTitle"])).toEqual([]);
    const keys = ["progress.title", "progress.now", "progress.blockedNow", "progress.blocked", "progress.allDone", "progress.fromAnswer", "progress.fromTool", "progress.more", "progress.state.open", "progress.state.done", "progress.state.blocked", "progress.hide", "progress.hideTitle", "progress.failed", "progress.row", "progress.rn", "progress.err.bad", "progress.card", "progress.cardCleared", "ext.progress.title", "ext.progress.desc"];
    for (const k of keys) for (const l of I18N_LOCALES) expect([l, k, withLocale(l, () => I18N.t(k, { step: "s", count: 2, done: 1, total: 2, error: "e" }))]).not.toEqual([l, k, k]);
    expect(withLocale("en", () => I18N.t("progress.chip", { done: 4, total: 10 }))).toBe("4/10");
    expect(withLocale("en", () => I18N.t("progress.more", { count: 1 }))).toBe("+1 more step");
    expect(withLocale("ko", () => I18N.t("progress.now", { step: "테스트" }))).toBe("지금: 테스트");
  });
});
