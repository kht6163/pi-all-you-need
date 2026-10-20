// "Done when" goals in the UI (Stage 2.5j): lib.js goalChip, /until in the command registry, the goal.* / note.goal_*
// texts in every language, and source checks of index.html / app.js / app.css (#goal-chip, the session ⋯ menu entry, the
// goal editor in #ctx-dialog, a check note's output folded). Browser-less.
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { I18N_LOCALES } from "../src/static.ts";
import { appSource, cssSource, fnBody, hookFns, htmlSource, loadLib, menuEntries, menuEntry } from "./helpers/source.ts";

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
  test("every language has the goal texts, with the same placeholders as English", () => {
    const dicts: Record<string, Record<string, string>> = (globalThis as any).PiaynLocales;
    const keys = ["menu.goal", "cmd.until", "cmd.until.args", "goal.chip", "goal.chipTries", "goal.chipChecking", "goal.chipTitle", "goal.title", "goal.lead", "goal.leadDrop", "goal.leadStop", "goal.label", "goal.placeholder", "goal.save", "goal.set", "goal.dropped", "err.bad_goal", "err.goal_secret", "err.goal_masked", "note.goal_set", "note.goal_dropped", "note.goal_met", "note.goal_gave_up", "note.goal_failed", "note.goal_cut_off", "note.goal_output"];
    const holes = (s: string) => [...s.matchAll(/\{(\w+)/g)].map((m) => m[1]).sort();
    const locales = Object.keys(dicts);
    expect(locales.length).toBe(I18N_LOCALES.length);
    for (const l of locales) for (const k of keys) {
      expect([l, k, typeof dicts[l][k]]).toEqual([l, k, "string"]);
      expect([l, k, holes(dicts[l][k])]).toEqual([l, k, holes(dicts.en[k])]);
    }
    // the server's note params fill them
    expect(dicts.en["note.goal_failed"]).toContain("{code}");
  });

  const html = htmlSource();
  const app = appSource();
  const css = cssSource();

  test("index.html: the header chip, the menu entry after plan mode, the icon", () => {
    expect(html).toContain('<button id="goal-chip" class="pill goal-chip" type="button" aria-haspopup="dialog" hidden>');
    expect(html).toContain('id="goal-chip-text"');
    // the session menu's entry, after plan mode's (Stage 3.0o: an App.on("sessionMenu", ...) line, built when the menu opens)
    const acts = menuEntries(app, "sessionMenu").map((e) => e.act);
    expect(acts.indexOf("goal")).toBeGreaterThan(acts.indexOf("plan"));
    expect(html).toContain('<symbol id="i-target"');
  });

  test("app.js: the state drives the chip; the editor posts {command} or {clear}; /until, the chip and the menu open it", () => {
    expect(hookFns(app, "state")).toContain("syncGoal");
    const sync = fnBody(app, "syncGoal");
    expect(sync).toContain("goalChip(state)");
    expect(sync).toContain('chip.classList.toggle("checking"');
    const post = fnBody(app, "postGoal");
    expect(post).toContain("/api/sessions/${sid}/goal");
    expect(fnBody(app, "editGoal")).toContain("text.trim() ? { command: text } : { clear: true }");
    // another session's goal is fetched first (its menu entry); the display-masked command sent back unchanged is not posted
    expect(fnBody(app, "editGoal")).toContain("(await api(`/api/sessions/${id}/state`)).goal");
    expect(fnBody(app, "editGoal")).toContain("if (g && text.trim() === g.command) return;");
    expect(menuEntry(app, "sessionMenu", "goal")).toBe('(menu) => menu.item({ act: "goal", icon: "target", label: "menu.goal", run: (s) => editGoal(s.id) })');
    expect(app).toContain('\nApp.command("until", async (arg, sid) => {\n');
    expect(app).toContain('$("goal-chip").onclick = () => { if (current) editGoal(current); };');
    // switching sessions hides it until the new state arrives
    expect(app.split('$("goal-chip").hidden = true;').length).toBe(3);
    // a check note's output is folded like a compaction's summary
    expect(app).toContain('if (item.type === "note" && typeof item.output === "string" && item.output) {');
    expect(app).toContain('el("div", "summary-text check-output", item.output)');
    expect(css).toContain(".goal-chip{");
    expect(css).toContain(".goal-chip.checking{");
  });
});
