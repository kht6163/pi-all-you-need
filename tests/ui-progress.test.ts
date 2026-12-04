// Stage 5.2d (D274): plan progress's page code (app.d/progress.js, lib.d/progress.js, css.d/progress.css): the state's
// progress made safe to draw, a `sessions` event patching the rows' numbers, Running now's pill, the registrations (state,
// sessionOpen, sessionClose, relocalize, sessionRow, the `sessions` event, the popover overlay), the chip in the head
// before #sched-chip, text only, the error code, and the four languages. The browser flow: tests/e2e.d/progress.ts.
// Run: bun test tests/ui-progress.test.ts
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { I18N_LOCALES } from "../src/static.ts";
import { ROOT } from "./helpers/env.ts";
import { FakeEl, fakeDoc } from "./helpers/fakedom.ts";
import { appSource, cssSource, fnBody, hookFns, htmlSource, loadLib, missingKeys, overlayRegs, sseRegs, withLocale } from "./helpers/source.ts";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const UI = loadLib();
const I18N = (globalThis as any).PiaynI18n;
const app0 = appSource();

/**
 * (Stage 5.6i) app.d/progress.js's chip and popover on a fake DOM: its own progState, progPaint, progFill and helpers
 * (from the served page code), in English; `paint(state)` as a state push, `chip()` what the head shows, `label()` its
 * title, `pop(state)` the popover's goal part and its buttons.
 */
function workPage() {
  const ids = new Map<string, FakeEl>();
  for (const id of ["goal-chip", "progress-chip", "progress-chip-prog", "progress-chip-count", "progress-chip-now", "progress-chip-goal", "goal-chip-mark", "goal-chip-text", "progress-pop"]) {
    const n = new FakeEl("SPAN");
    n.hidden = id === "progress-pop";
    ids.set(id, n);
  }
  const el = (tag: string, cls?: string, text?: string) => { const n: any = fakeDoc.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const env: Record<string, unknown> = {
    $: (id: string) => ids.get(id), el, t: (k: string, p?: any) => withLocale("en", () => I18N.t(k, p)), document: { activeElement: null },
    progressOf: UI.progressOf, workChipOf: UI.workChipOf, workGoalState: UI.workGoalState, applyProgress: () => new Set(), knownSessions: () => [], progRows: () => {}, progHeardRows: () => {},
    progHide: () => {}, workGoalEdit: () => {}, workGoalDrop: () => {},
  };
  const fns = ["progState", "workGoalText", "workGoalLine", "progPaint", "ppButton", "progFill"].map((n) => `${fnBody(app0, n)}\n}\n`).join("");
  const h = new Function(...Object.keys(env), `let progNow = null, workNow = null, progKey = "", progBusy = false, current = "1";\nfunction progClose() {}\n${fns}return { progState, progFill };`)(...Object.values(env));
  const walk = (n: any, out: any[] = []): any[] => { for (const c of n.childNodes ?? []) { out.push(c); walk(c, out); } return out; };
  const $ = (id: string) => ids.get(id)!;
  return {
    paint: (state: any) => h.progState(state),
    chip: () => {
      const goal = !$("progress-chip-goal").hidden;
      return { wrap: !$("goal-chip").hidden, prog: !$("progress-chip-prog").hidden, count: $("progress-chip-count").textContent, now: $("progress-chip-now").textContent, nowHidden: !!$("progress-chip-now").hidden, goal, ...(goal ? { goalState: $("progress-chip-goal").dataset.goal, mark: $("goal-chip-mark").textContent, text: $("goal-chip-text").textContent } : {}) };
    },
    label: () => $("progress-chip").title,
    pop: (state: any) => {
      h.progState(state);
      h.progFill();
      const all = walk($("progress-pop")), g = all.find((n) => n.className === "pp-goal");
      return { goal: g.dataset.goal, cmd: all.find((n) => n.className === "pp-goal-cmd")?.textContent ?? null, state: all.find((n) => n.className === "pp-goal-state").textContent, buttons: all.filter((n) => n.nodeName === "BUTTON").map((b) => b.dataset.pp) };
    },
  };
}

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

  test("(Stage 5.9c, D324) numbers the rows took from a sessions event or the open session's state are kept as a row patch: a list the server made before them, taken after, gets them again; the same numbers add no patch", () => {
    const rows: any[] = [{ id: "1" }, { id: "2" }], heard: ((rows: any[]) => void)[] = [], drawn: string[][] = [];
    const env: Record<string, unknown> = { applyProgress: UI.applyProgress, knownSessions: () => rows, progRows: (ids: Set<string>) => drawn.push([...ids]), heardRows: (p: (rows: any[]) => void) => heard.push(p),
      progressOf: UI.progressOf, workChipOf: () => null, progPaint: () => {} };
    const fns = ["progHeardRows", "onProgressActivity", "progState"].map((n) => `${fnBody(app0, n)}\n}\n`).join("");
    const h = new Function(...Object.keys(env), `let progNow = null, workNow = null, current = "2";\nconst progHeard = { event: "", state: "" };\n${fns}return { on: onProgressActivity, state: progState };`)(...Object.values(env));
    h.on({ data: JSON.stringify({ busy: ["1"], progress: { 1: [1, 3, 1] } }) });
    expect([rows[0].progress, drawn, heard.length]).toEqual([{ done: 1, total: 3, blocked: 1 }, [["1"]], 1]);
    h.on({ data: JSON.stringify({ busy: [], progress: { 1: [1, 3, 1] } }) }); // (every event carries the recent numbers: the same, no patch)
    h.on({ data: JSON.stringify({ busy: [] }) });
    h.on({ data: "not json" });
    expect(heard.length).toBe(1);
    // the list the server made before that event (the row had no numbers then), taken after it: the patch puts them back
    const stale: any[] = [{ id: "1" }, { id: "2", progress: { done: 1, total: 2 } }];
    for (const p of heard) p(stale);
    expect(stale.map((r) => r.progress)).toEqual([{ done: 1, total: 3, blocked: 1 }, { done: 1, total: 2 }]);
    // numbers gone (0) are a change too
    h.on({ data: JSON.stringify({ progress: { 1: 0 } }) });
    expect([heard.length, rows[0].progress]).toEqual([2, undefined]);
    heard[1]!(stale);
    expect(stale[0].progress).toBeUndefined();
    // the open session's own state: its row's numbers, kept the same way (each push with the same numbers: no patch)
    const state = { progress: { done: 2, total: 4, now: "c", source: "answer", steps: [] } };
    h.state(state);
    h.state(state);
    expect([rows[1].progress, heard.length]).toEqual([{ done: 2, total: 4 }, 3]);
    const stale2: any[] = [{ id: "2" }];
    heard[2]!(stale2);
    expect(stale2[0].progress).toEqual({ done: 2, total: 4 });
  });

  test("Running now: a session's progress read safely, only when it has one", () => {
    const v = UI.runningView({ sessions: [{ id: "1", title: "A", busy: true, checklist: { done: 1, total: 2, now: "b" } }, { id: "2", title: "B", busy: true, checklist: { done: 5, total: 2 } }] });
    expect(v.sessions[0].checklist).toEqual({ done: 1, total: 2, blocked: 0, now: "b", nowBlocked: false });
    expect("checklist" in v.sessions[1]).toBe(false);
    const frag = readFileSync(join(ROOT, "web", "features", "running", "Sessions.tsx"), "utf8"); // (React since Stage 8.4b)
    expect(frag).toContain('pills.push(["checklist", t("progress.rn", { done: r.checklist.done, total: r.checklist.total }),');
  });

  test("registrations, the chip before #sched-chip, the popover's overlay, text only, the error code", () => {
    const app = appSource();
    expect(hookFns(app, "state")).toContain("progState");
    expect(hookFns(app, "sessionRow")).toContain("progRow");
    for (const hook of ["sessionOpen", "sessionClose"]) expect(hookFns(app, hook)).toContain("() => { progNow = null; workNow = null; progClose(false); progPaint(); }");
    expect(hookFns(app, "relocalize")).toContain('() => { progKey = ""; progPaint(); }');
    expect(sseRegs(app).find((r) => r.event === "sessions" && r.fn.includes("onProgressActivity"))).toMatchObject({ stream: "both", order: 162 });
    expect(overlayRegs(app).find((r) => r.name === "progress")?.closeOn).toMatchObject({ "open:menu": 22, login: 12, hashchange: 22 });
    const html = htmlSource();
    expect(html.indexOf('id="progress-chip"')).toBeGreaterThan(html.indexOf('id="goal-chip"'));
    expect(html.indexOf('id="progress-chip"')).toBeLessThan(html.indexOf('id="sched-chip"'));
    // (Stage 5.6i, D292) the work chip: inside #goal-chip (the header's pill, hidden by the hub on open / close), its
    // progress part then its goal part; the popover beside it
    const wrap = html.slice(html.indexOf('<span id="goal-chip" class="work-wrap" hidden>'), html.indexOf('id="sched-chip"'));
    const order = ["progress-chip", "progress-chip-prog", "progress-chip-count", "progress-chip-now", "progress-chip-goal", "goal-chip-mark", "goal-chip-text", "progress-pop"].map((id) => wrap.indexOf(`id="${id}"`));
    expect(order.every((x, i) => x > 0 && (i === 0 || x > order[i - 1]))).toBe(true);
    expect(wrap).not.toContain('class="pill progress-chip" type="button" aria-haspopup="dialog" aria-expanded="false" aria-controls="progress-pop" hidden');
    expect(fnBody(app, "progPaint")).toContain('$("goal-chip").hidden = !w;');
    const frag = readFileSync(join(ROOT, "public", "app.d", "progress.js"), "utf8");
    expect(frag).not.toMatch(/innerHTML|insertAdjacentHTML|\.style\.|fillMarkdown/);
    expect(UI.requestErrorText("bad_progress", "x")).not.toBe("x");
    expect(cssSource()).toContain(".progress-chip{");
    // (Stage 5.2e) the progress tool's card
    expect(hookFns(app, "toolCard")).toContain("progCallCard");
    expect(fnBody(app, "progCallCard")).toContain('if (item.name !== "progress") return;');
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

  test("the chip and the popover in a page (a fake DOM): the words and marks of each case, the goal's buttons", () => {
    const r = workPage();
    r.paint({ progress: { done: 3, total: 7, now: "c", source: "answer", steps: [{ text: "a", state: "done" }] } });
    expect(r.chip()).toEqual({ wrap: true, prog: true, count: "3/7", now: "Now: c", nowHidden: false, goal: false });
    r.paint({ progress: { done: 3, total: 7, now: "c", source: "answer", steps: [] }, goal: { command: "bun test", tries: 2, max: 5 } });
    expect(r.chip()).toMatchObject({ prog: true, count: "3/7", nowHidden: true, goal: true, goalState: "set", mark: "", text: "2/5" });
    expect(r.label()).toBe("Plan progress: 3/7 · Now: c · Done when bun test: 2 of 5 checks used");
    r.paint({ goal: { command: "bun test", tries: 0, max: 5 } });
    expect(r.chip()).toMatchObject({ prog: false, goal: true, goalState: "set", text: "Until: bun test" });
    r.paint({ busy: true, goal: { command: "bun test", tries: 1, max: 5, checking: 9 } });
    expect(r.chip()).toMatchObject({ goalState: "checking", text: "Checking: bun test" });
    r.paint({ goalEnd: { event: "met", tries: 2, max: 5 } });
    expect(r.chip()).toMatchObject({ prog: false, goalState: "met", mark: "✓", text: "Goal met" });
    expect(r.label()).toBe("Done when: Passed after 2 of 5 checks");
    r.paint({ progress: { done: 7, total: 7, now: "", source: "answer", steps: [] }, goalEnd: { event: "gave_up", tries: 5, max: 5 } });
    expect(r.chip()).toMatchObject({ prog: true, goalState: "gave_up", mark: "✗", text: "" });
    r.paint({});
    expect(r.chip().wrap).toBe(false);
    // the popover: the goal's part and its buttons by case
    expect(r.pop({ goal: { command: "bun test", tries: 2, max: 5 } })).toEqual({ goal: "set", cmd: "bun test", state: "2 of 5 checks used", buttons: ["goal-change", "goal-drop"] });
    expect(r.pop({ progress: { done: 1, total: 2, now: "b", source: "answer", steps: [] } })).toEqual({ goal: "none", cmd: null, state: "No goal: the agent stops when it thinks the work is done.", buttons: ["hide", "goal-set"] });
    expect(r.pop({ goalEnd: { event: "gave_up", tries: 5, max: 5 } })).toEqual({ goal: "gave_up", cmd: null, state: "Given up after 5 failed checks", buttons: ["hide", "goal-set"] });
    // Hide with no list clears how the goal ended (POST /goal {clear}); Change… the editor; Drop {clear}
    expect(fnBody(app0, "progHide")).toContain("else await postGoal(sid, { clear: true });");
    expect(fnBody(app0, "workGoalDrop")).toContain("await postGoal(sid, { clear: true });");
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
