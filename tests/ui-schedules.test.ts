// Scheduled messages in the UI (Stage 2.5k): lib.js scheduleWhen / scheduleCount, /schedule in the command registry,
// the sched.* / err.* / note.schedule_* texts in every language, and source checks of index.html / app.js / app.css
// (#sched-chip, the session ⋯ menu entry, the list in #ctx-dialog, the mark on a scheduled message). Browser-less.
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { I18N_LOCALES } from "../src/static.ts";
import { appSource, cssSource, fnBody, hookFns, htmlSource, loadLib, menuEntries, menuEntry, withLocale } from "./helpers/source.ts";

const ROOT = join(import.meta.dir, "..");
for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const UI = loadLib();
const I18N = (globalThis as any).PiaynI18n;
// English for one check, then the locale before it: bun runs every test file in one process, so a locale left set here
// changes what later files see (unit-uploads.test.ts and unit-ui-lib.test.ts check the default ko texts).

describe("lib.js schedule helpers", () => {
  // Monday, October 5, 2026, 08:00 in Seoul (Sunday 23:00 UTC)
  const next = Date.UTC(2026, 9, 4, 23, 0);
  test("scheduleWhen: the next time in the schedule's zone and language; a repeat as a key and params", () => {
    const once = UI.scheduleWhen({ next, zone: "Asia/Seoul" }, "en");
    expect(once.repeat).toBeUndefined();
    expect(once.next).toContain("08:00");
    expect(once.next).toContain("Mon");
    expect(UI.scheduleWhen({ next, zone: "UTC" }, "en").next).toContain("23:00");
    expect(UI.scheduleWhen({ next, zone: "Asia/Seoul" }, "ko").next).toContain("08:00");
    // an unknown zone falls back to the browser's
    expect(typeof UI.scheduleWhen({ next, zone: "Nowhere/Land" }, "en").next).toBe("string");
    // a time past the largest Date does not throw (the list and the dialog still render)
    expect(UI.scheduleWhen({ next: 8.64e17, zone: "UTC" }, "en").next).toBe(String(8.64e17));
    const rep = (every: any) => UI.scheduleWhen({ next, zone: "UTC", every }, "en").repeat;
    expect([rep({ minutes: 30 }), rep({ minutes: 120 }), rep({ minutes: 2880 }), rep({ minutes: 1440 })]).toEqual([
      { key: "sched.everyMinutes", params: { count: 30 } }, { key: "sched.everyHours", params: { count: 2 } },
      { key: "sched.everyDays", params: { count: 2 } }, { key: "sched.everyDays", params: { count: 1 } }]);
    expect([rep({ at: "08:00" }), rep({ at: "08:00", days: [1, 2, 3, 4, 5] }), rep({ at: "10:30", days: [0, 6] })]).toEqual([
      { key: "sched.daily", params: { at: "08:00" } }, { key: "sched.weekdays", params: { at: "08:00" } }, { key: "sched.weekends", params: { at: "10:30" } }]);
    expect(rep({ at: "09:00", days: [1, 4] })).toEqual({ key: "sched.days", params: { days: "Mon, Thu", at: "09:00" } });
    // (Stage 4.9n, D258) only inside a time window: the repeat and the window worded in the UI language
    const win = (w: any) => UI.scheduleWhen({ next, zone: "UTC", every: { minutes: 30, window: w } }, "en").repeat;
    expect(withLocale("en", () => [win({ from: "09:00", to: "17:00", days: [1, 2, 3, 4, 5] }), win({ from: "22:00", to: "02:00" }), win({ from: "09:00", to: "17:00", days: [1, 4] })]))
      .toEqual([{ key: "sched.windowed", params: { repeat: "every 30 minutes", window: "09:00 to 17:00 on weekdays" } }, { key: "sched.windowed", params: { repeat: "every 30 minutes", window: "22:00 to 02:00" } },
        { key: "sched.windowed", params: { repeat: "every 30 minutes", window: "09:00 to 17:00 on Mon, Thu" } }]);
    expect(withLocale("ko", () => I18N.t("sched.windowed", win({ from: "09:00", to: "17:00", days: [0, 6] }).params))).toBe("주말 09:00–17:00에 30분마다");
    // (Stage 4.9m, D257) a repeat that skipped turns: how many and the last one's time; none (or a one-time one): no field
    const sk = UI.scheduleWhen({ next, zone: "Asia/Seoul", every: { minutes: 30 }, skipped: 2, skippedAt: next - 30 * 60_000 }, "en");
    expect([sk.repeat.key, sk.skipped.count, sk.skipped.at.includes("07:30")]).toEqual(["sched.everyMinutes", 2, true]);
    expect([UI.scheduleWhen({ next, zone: "UTC", every: { minutes: 30 }, skipped: 0 }, "en").skipped, UI.scheduleWhen({ next, zone: "UTC", skipped: 2 }, "en").skipped]).toEqual([undefined, undefined]);
    expect(withLocale("en", () => [I18N.t("sched.skipped", { count: 1, at: "x" }), I18N.t("note.schedule_skipped", { count: 3, text: "ping" })]))
      .toEqual(["Skipped 1 time · last x", 'Skipped the scheduled message "ping" 3 times: its last one still waits in the queue.']);
  });

  test("scheduleCount; the repeat texts read well", () => {
    expect([UI.scheduleCount(null), UI.scheduleCount({}), UI.scheduleCount({ schedules: [{}, {}] })]).toEqual([0, 0, 2]);
    expect(withLocale("en", () => [I18N.t("sched.everyMinutes", { count: 30 }), I18N.t("sched.everyHours", { count: 1 }), I18N.t("sched.chipTitle", { count: 1 })]))
      .toEqual(["every 30 minutes", "every 1 hour", "1 scheduled message waits. Click to see or cancel them."]);
  });

  test("/schedule is a session command with an argument; the refusals have texts", () => {
    expect(UI.COMMANDS.find((c: any) => c.name === "schedule")).toEqual({ name: "schedule", args: true, session: true });
    expect(UI.parseCommand("/schedule in 30m check the build")).toMatchObject({ name: "schedule", arg: "in 30m check the build" });
    for (const code of ["bad_schedule", "bad_zone", "bad_when", "when_too_often", "when_too_far", "when_passed", "when_ambiguous", "schedule_text_required", "too_many_schedules", "no_such_schedule",
      "when_window_bad", "when_window_same", "when_window_days", "when_window_clock", "when_window_long"]) {
      expect([code, UI.requestErrorText(code, "x", { min: 10, max: 50, at: "07:00" })]).not.toEqual([code, "x"]);
    }
    expect(withLocale("en", () => UI.requestErrorText("when_too_often", "x", { min: 10 }))).toBe("A schedule can repeat at most every 10 minutes");
  });
});

describe("scheduled messages in the page", () => {
  test("every language has the texts, with the same placeholders as English", () => {
    const dicts: Record<string, Record<string, string>> = (globalThis as any).PiaynLocales;
    const keys = Object.keys(dicts.en).filter((k) => k.startsWith("sched.") || k === "menu.schedules" || k.startsWith("cmd.schedule") || k.startsWith("note.schedule_") || /^err\.(bad_schedule|bad_zone|bad_when|when_|schedule_text|too_many_schedules|no_such_schedule)/.test(k));
    expect(keys.length).toBeGreaterThanOrEqual(39); // (39 as of Stage 3.0k; a later sched.* key is checked by the loop below too)
    const holes = (s: string) => [...new Set([...s.matchAll(/\{(\w+)/g)].map((m) => m[1]))].sort();
    for (const l of Object.keys(dicts)) for (const k of keys) {
      expect([l, k, typeof dicts[l][k]]).toEqual([l, k, "string"]);
      expect([l, k, holes(dicts[l][k])]).toEqual([l, k, holes(dicts.en[k])]);
    }
  });

  const html = htmlSource();
  const app = appSource();
  const css = cssSource();

  test("index.html: the header chip, the menu entry after the goal, the list in #ctx-dialog", () => {
    expect(html).toContain('<button id="sched-chip" class="pill sched-chip" type="button" aria-haspopup="dialog" hidden>');
    // the session menu's entry, after the goal's (Stage 3.0o: an App.on("sessionMenu", ...) line, built when the menu opens)
    const acts = menuEntries(app, "sessionMenu").map((e) => e.act);
    expect(acts.indexOf("schedules")).toBeGreaterThan(acts.indexOf("goal"));
    const dlg = html.slice(html.indexOf('<div id="ctx-dialog"'), html.indexOf("</form>", html.indexOf('<div id="ctx-dialog"')));
    expect(dlg).toContain('<ul id="cx-list" class="cx-list" hidden></ul>');
    expect(css).toContain(".cx-list[hidden]{ display:none; }");
    expect(css).toContain(".sched-mark{");
  });

  test("app.js: the menu, the chip and /schedule open the list; it posts the browser's zone; Cancel deletes", () => {
    expect(menuEntry(app, "sessionMenu", "schedules")).toBe('(menu) => menu.item({ act: "schedules", icon: "clock", label: "menu.schedules", run: (s) => editSchedules(s.id) })');
    expect(app).toContain('$("sched-chip").onclick = () => { if (current) editSchedules(current); };');
    expect(app).toContain("if (!String(arg ?? \"\").trim()) { editSchedules(sid); return; }");
    expect(fnBody(app, "postSchedule")).toContain("JSON.stringify({ when: text, ...(zone ? { zone } : {}) })");
    expect(fnBody(app, "scheduleRow")).toContain('{ method: "DELETE" }');
    expect(fnBody(app, "scheduleRow")).toContain('t("sched.skipped", w.skipped)'); // (Stage 4.9m)
    expect(hookFns(app, "state")).toContain("syncSchedules");
    // the list follows the stream's state while open; a language switch re-renders it (signature includes the locale)
    expect(fnBody(app, "syncSchedules")).toContain("cx.o.schedulesOf === current");
    expect(fnBody(app, "renderCtxDialog")).toContain("I18N.locale()");
    // a scheduled message's bubble has the mark
    expect(fnBody(app, "fillUser")).toContain('if (item.scheduled) { const mk = el("div", "sched-mark");');
    // the chip is hidden when a session is left or another opened
    expect(app.match(/\$\("sched-chip"\)\.hidden = true;/g)?.length).toBe(2);
  });
});
