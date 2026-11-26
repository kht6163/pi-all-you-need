// "Done when" goals in the UI (Stage 2.5j): lib.js goalChip, /until in the command registry, the goal.* / note.goal_*
// texts in every language, and source checks of index.html / app.js / app.css (#goal-chip, the session ⋯ menu entry, the
// goal editor in #ctx-dialog, a check note's output folded). Browser-less. (Stage 5.6i, D292: the header's goal part is
// the work chip's, app.d/progress.js: tests/ui-progress.test.ts; #goal-chip is its wrapper.)
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { I18N_LOCALES } from "../src/static.ts";
import { appSource, cssSource, fnBody, hookFns, htmlSource, libSource, loadLib, menuEntries, menuEntry, missingKeys } from "./helpers/source.ts";

const ROOT = join(import.meta.dir, "..");
for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const UI = loadLib();

describe("lib.js goal helpers", () => {
  test("goalChip: none without a goal; the command and checks; checking only while the session works", () => {
    const goal = { command: "bun test", tries: 0, max: 5, at: 1 };
    expect([UI.goalChip(null), UI.goalChip({}), UI.goalChip({ goal: { command: "" } })]).toEqual([null, null, null]);
    expect(UI.goalChip({ goal })).toEqual({ key: "goal.chip", params: { command: "bun test", tries: 0, max: 5 } });
    expect(UI.goalChip({ goal: { ...goal, tries: 2 } })).toEqual({ key: "goal.chipTries", params: { command: "bun test", tries: 2, max: 5 } });
    expect(UI.goalChip({ busy: true, goal: { ...goal, checking: 9 } })?.key).toBe("goal.chipChecking");
    // a checking stamp a restart left behind, in an idle session: not checking
    expect(UI.goalChip({ busy: false, goal: { ...goal, checking: 9 } })?.key).toBe("goal.chip");
  });

  test("/until is a session command with an argument; bad_goal and goal_secret have texts", () => {
    const until = UI.COMMANDS.find((c: any) => c.name === "until");
    expect(until).toEqual({ name: "until", args: true, session: true });
    expect(UI.parseCommand("/until bun test --bail")).toMatchObject({ name: "until", arg: "bun test --bail" });
    expect(UI.requestErrorText("goal_secret", "x")).not.toBe("x");
    expect(UI.requestErrorText("bad_goal", "x")).not.toBe("x");
    expect(UI.requestErrorText("goal_masked", "x")).not.toBe("x");
  });
});

describe("goals in the page", () => {
  test("the goal texts (its keys are there; every language's keys, placeholders and plurals: unit-ui-lib's parity, Stage 5.4m)", () => {
    const dicts: Record<string, Record<string, string>> = (globalThis as any).PiaynLocales;
    const keys = ["menu.goal", "cmd.until", "cmd.until.args", "goal.chip", "goal.chipTries", "goal.chipChecking", "goal.title", "goal.lead", "goal.leadDrop", "goal.leadStop", "goal.label", "goal.placeholder", "goal.save", "goal.set", "goal.dropped", "err.bad_goal", "err.goal_secret", "err.goal_masked", "note.goal_set", "note.goal_dropped", "note.goal_met", "note.goal_gave_up", "note.goal_failed", "note.goal_cut_off", "note.goal_output"];
    expect(missingKeys(keys)).toEqual([]);
    // the server's note params fill them
    expect(dicts.en["note.goal_failed"]).toContain("{code}");
  });

  const html = htmlSource();
  const app = appSource();
  const css = cssSource();

  test("index.html: the header chip, the menu entry after plan mode, the icon", () => {
    // (Stage 5.6i) the work chip's wrapper keeps the id; the goal's words are inside the chip
    expect(html).toContain('<span id="goal-chip" class="work-wrap" hidden><button id="progress-chip"');
    expect(html).toContain('id="goal-chip-text"');
    expect(html.indexOf('id="goal-chip-text"')).toBeLessThan(html.indexOf('id="progress-pop"'));
    // the session menu's entry, after plan mode's (Stage 3.0o: an App.on("sessionMenu", ...) line, built when the menu opens)
    const acts = menuEntries(app, "sessionMenu").map((e) => e.act);
    expect(acts.indexOf("goal")).toBeGreaterThan(acts.indexOf("plan"));
    expect(html).toContain('<symbol id="i-target"');
  });

  test("app.js: the state drives the chip; the editor posts {command} or {clear}; /until, the chip and the menu open it", () => {
    // (Stage 5.6i) the work chip draws the goal (app.d/progress.js progState; lib.d workChipOf reads it as goalChip does)
    expect(hookFns(app, "state")).not.toContain("syncGoal");
    expect(app).not.toContain("function syncGoal(");
    expect(libSource()).toContain("const c = api.goalChip(state);");
    const post = fnBody(app, "postGoal");
    expect(post).toContain("/api/sessions/${sid}/goal");
    expect(post).toContain("progState(lastState);");
    expect(post).toContain("rememberGoal(r.session && r.session.projectId, r.goal.command);");
    expect(fnBody(app, "editGoal")).toContain("text.trim() ? { command: text } : { clear: true }");
    // another session's goal is fetched first (its menu entry); the display-masked command sent back unchanged is not posted
    expect(fnBody(app, "editGoal")).toContain("(await api(`/api/sessions/${id}/state`)).goal");
    expect(fnBody(app, "editGoal")).toContain("if (g && text.trim() === g.command) return;");
    expect(menuEntry(app, "sessionMenu", "goal")).toBe('(menu) => menu.item({ act: "goal", icon: "target", label: "menu.goal", run: (s) => editGoal(s.id) })');
    expect(app).toContain('\nApp.command("until", async (arg, sid) => {\n');
    // (Stage 5.6i) a click opens the work chip's popover (its Change… the editor), not the editor itself
    expect(app).not.toContain('$("goal-chip").onclick');
    expect(fnBody(app, "workGoalEdit")).toContain("editGoal(sid);");
    // switching sessions hides it until the new state arrives
    expect(app.split('$("goal-chip").hidden = true;').length).toBe(3);
    // a check note's output is folded like a compaction's summary
    expect(app).toContain('if (item.type === "note" && typeof item.output === "string" && item.output) {');
    expect(app).toContain('el("div", "summary-text check-output", item.output)');
    expect(css).toContain(".goal-chip-text{");
    expect(css).toContain(".progress-chip-goal[data-goal=checking]");
    expect(css).not.toContain(".goal-chip{");
  });
});
