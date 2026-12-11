// related: whole-tree web/core/
// "Done when" goals in the UI (Stage 2.5j): lib.js goalChip, /until in the command registry, the goal.* / note.goal_*
// texts in every language, and source checks of index.html / app.js / app.css (#goal-chip, the session ⋯ menu entry, the
// goal editor in #ctx-dialog, a check note's output folded). Browser-less. (Stage 5.6i, D292: the header's goal part is
// the work chip's; Stage 8.6h: web/features/progress and plan, tests/web-cards.test.tsx; #goal-chip is its wrapper.)
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { I18N_LOCALES } from "../src/static.ts";
import { names, pageFiles } from "./helpers/ast-names.ts";
import { cssSource, htmlSource, itemsSource, libSource, loadLib, missingKeys, pageSource, spriteSource } from "./helpers/source.ts";

const ROOT = join(import.meta.dir, "..");
for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("./helpers/i18n.ts");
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
  const css = cssSource();

  // (Stage 8.6h) the editor, its POST, the menu entry (100, after plan mode's 90) and the work chip: web/features/plan and
  // web/features/progress, tests/web-cards.test.tsx
  test("index.html: the work chip's wrapper, the icon; /until; a check note's output folded; the CSS", () => {
    expect(html).toContain('<span id="goal-chip" class="work-wrap" hidden></span>');
    expect(spriteSource()).toContain('<symbol id="i-target"');
    expect(libSource()).toContain("const c = goalChip(state);"); // (Stage 8.8f: progress.ts imports core's goalChip)
    expect(names(pageFiles()).ids.has("syncGoal")).toBe(false); // (Stage 8.9c: the page's names, parsed)
    expect(pageSource()).toContain('\n  command("until", async (arg, sid) => {\n'); // (web/core/page/commands.ts since Stage 8.8i)
    expect(pageSource()).toContain('if (!String(arg ?? "").trim()) { callPort("editGoal", sid); return; }');
    // a check note's output is folded like a compaction's summary
    expect(itemsSource()).toContain('else if (note && typeof item.output === "string" && item.output) body = <><div>{shown}</div><Folded label={t("note.goal_output")} text={item.output} cls="summary-text check-output" /></>;'); // (Stage 8.6e: React)
    expect(css).toContain(".goal-chip-text{");
    expect(css).toContain(".progress-chip-goal[data-goal=checking]");
    expect(css).not.toContain(".goal-chip{");
  });
});
