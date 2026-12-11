// related: whole-tree web/core/
// "Done when" goals in the UI (Stage 2.5j): the goal.* / note.goal_*
// texts in every language, and source checks of index.html / app.js / app.css (#goal-chip, the session ⋯ menu entry, the
// goal editor in #ctx-dialog, a check note's output folded). Browser-less. (Stage 5.6i, D292: the header's goal part is
// the work chip's; Stage 8.6h: web/features/progress and plan, tests/web-cards.test.tsx; #goal-chip is its wrapper.)
import { describe, expect, test } from "bun:test";
import { I18N_LOCALES } from "../src/static.ts";
import { names, pageFiles } from "./helpers/ast-names.ts";
import { missingKeys } from "./helpers/source.ts";
import { callsOf, code } from "./helpers/code-ast.ts";
import { hasRule, pageDoc, spriteIds } from "./helpers/sheet.ts";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("./helpers/i18n.ts");

// goalChip: through workChipOf, tests/ui-progress.test.ts "workChipOf: …"; /until (an argument, a session):
// tests/ui-commands.test.ts "the registry: …"; its err.* texts: "the goal texts" below and tests/lib-exports.test.ts
// "requestErrorText: a code with no entry …"
describe("goals in the page", () => {
  test("the goal texts (its keys are there; every language's keys, placeholders and plurals: unit-ui-lib's parity, Stage 5.4m)", () => {
    const dicts: Record<string, Record<string, string>> = (globalThis as any).PiaynLocales;
    const keys = ["menu.goal", "cmd.until", "cmd.until.args", "goal.chip", "goal.chipTries", "goal.chipChecking", "goal.title", "goal.lead", "goal.leadDrop", "goal.leadStop", "goal.label", "goal.placeholder", "goal.save", "goal.set", "goal.dropped", "err.bad_goal", "err.goal_secret", "err.goal_masked", "note.goal_set", "note.goal_dropped", "note.goal_met", "note.goal_gave_up", "note.goal_failed", "note.goal_cut_off", "note.goal_output"];
    expect(missingKeys(keys)).toEqual([]);
    // the server's note params fill them
    expect(dicts.en["note.goal_failed"]).toContain("{code}");
  });


  // (Stage 8.6h) the editor, its POST, the menu entry (100, after plan mode's 90) and the work chip: web/features/plan and
  // web/features/progress, tests/web-cards.test.tsx
  test("index.html: the work chip's wrapper, the icon; /until; a check note's output folded; the CSS", () => {
    // (Stage 11.7e, D585) the page, the sprite and the stylesheet parsed (tests/helpers/sheet.ts); the code's calls parsed
    const chip = pageDoc().getElementById("goal-chip")!;
    expect([chip.tagName, chip.className, chip.hidden, chip.childNodes.length]).toEqual(["SPAN", "work-wrap", true, 0]);
    expect(spriteIds()).toContain("i-target");
    // (Stage 8.8f: progress.ts's workChipOf reads core's goalChip: tests/ui-progress.test.ts "workChipOf: … goal only")
    expect(names(pageFiles()).ids.has("syncGoal")).toBe(false); // (Stage 8.9c: the page's names, parsed)
    // /until (web/core/page/commands.ts since Stage 8.8i; registered: tests/web-page-me.test.ts): no argument opens the editor
    const cmds = code(["web/core/page/commands.ts"]);
    expect([callsOf(cmds, "command", "until").length, callsOf(cmds, "callPort", "editGoal").length, callsOf(cmds, "callPort", "postGoal").length]).toEqual([1, 1, 1]);
    // a check note's output is folded like a compaction's summary (Stage 8.6e: React; weak — its parts named, not drawn)
    const items = code(["web/features/transcript/items.tsx"]);
    expect([callsOf(items, "t", "note.goal_output").length > 0, items.strings.has("summary-text check-output")]).toEqual([true, true]);
    expect([hasRule(".goal-chip-text"), hasRule(".progress-chip-goal[data-goal=checking]"), hasRule(".goal-chip", { wrap: null }), hasRule(".progress-chip")]).toEqual([true, true, false, true]);
  });
});
