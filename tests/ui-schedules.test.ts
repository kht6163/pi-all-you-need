// Scheduled messages in the UI (Stage 2.5k): lib.js scheduleWhen / scheduleCount, /schedule in the command registry,
// the sched.* / err.* / note.schedule_* texts in every language, and source checks of index.html / app.js / app.css
// (#sched-chip, the session ⋯ menu entry, the mark on a scheduled message), and (Stage 5.0m) the sheet and its card editor
// (app.d / lib.d / css.d schedules). Browser-less.
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { I18N_LOCALES } from "../src/static.ts";
import { readFileSync } from "node:fs";
import { appSource, cssSource, fnBody, hookFns, htmlSource, loadLib, menuEntries, menuEntry, overlayRegs, withLocale } from "./helpers/source.ts";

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
  test("the texts (its keys are there; every language's keys, placeholders and plurals: unit-ui-lib's parity, Stage 5.4m)", () => {
    const dicts: Record<string, Record<string, string>> = (globalThis as any).PiaynLocales;
    const keys = Object.keys(dicts.en).filter((k) => k.startsWith("sched.") || k === "menu.schedules" || k.startsWith("cmd.schedule") || k.startsWith("note.schedule_") || /^err\.(bad_schedule|bad_zone|bad_when|when_|schedule_text|too_many_schedules|no_such_schedule)/.test(k));
    expect(keys.length).toBeGreaterThanOrEqual(39); // (39 as of Stage 3.0k)
  });

  const html = htmlSource();
  const app = appSource();
  const css = cssSource();

  test("index.html: the header chip; the menu entry after the goal; the CSS in css.d/schedules.css", () => {
    expect(html).toContain('<button id="sched-chip" class="pill sched-chip" type="button" aria-haspopup="dialog" hidden>');
    // the session menu's entry, after the goal's (Stage 3.0o: an App.on("sessionMenu", ...) line, built when the menu opens)
    const acts = menuEntries(app, "sessionMenu").map((e) => e.act);
    expect(acts.indexOf("schedules")).toBeGreaterThan(acts.indexOf("goal"));
    const own = readFileSync(join(ROOT, "public/css.d/schedules.css"), "utf8");
    for (const rule of [".sched-chip{", ".sched-mark{", ".sch-pnl{", ".sch-editing{", "@media (max-width: 599px){\n  .sch-board{ place-items:end stretch;"]) expect([rule, own.includes(rule)]).toEqual([rule, true]);
    expect(css).toContain(".sched-mark{");
    // (Stage 5.0l) Running now says paused
    expect(css).toContain(".rn-paused{");
  });

  test("app.d/schedules.js (Stage 5.0m): the menu, the chip, the launcher and /schedule open the sheet; quick add posts the browser's zone; the card editor", () => {
    expect(menuEntry(app, "sessionMenu", "schedules")).toBe('(menu) => menu.item({ act: "schedules", icon: "clock", label: "menu.schedules", run: (s) => editSchedules(s.id) })');
    expect(app).toContain('$("sched-chip").onclick = () => { if (current) editSchedules(current); };');
    expect(app).toContain("if (!String(arg ?? \"\").trim()) { editSchedules(sid); return; }");
    expect(fnBody(app, "editSchedules")).toContain("openSchedules(String(id))");
    expect(fnBody(app, "postSchedule")).toContain("JSON.stringify({ when: text, ...(zone ? { zone } : {}) })");
    expect(hookFns(app, "state")).toContain("syncSchedules");
    expect(hookFns(app, "launcher").some((f) => f.includes("editSchedules(current)"))).toBe(true);
    expect(fnBody(app, "syncSchedules")).toContain("sch.sid === current");
    // the sheet is an overlay: Back closes it, a login / another route / another overlay closes it
    expect(overlayRegs(app).find((r) => r.name === "schedules")).toBeDefined();
    expect(fnBody(app, "openSchedules")).toContain('sheetShow($("sched-sheet"), "schedules", () => closeSchedules(true));');
    expect(fnBody(app, "closeSchedules")).toContain('sheetHide($("sched-sheet"), "schedules", ');
    // a card: when, skipped, Paused, Pause / Resume; a paused one-time message past its time says Resume sends it now
    const card = fnBody(app, "schCard");
    for (const k of ['t("sched.skipped", w.skipped)', 't("sched.paused")', '"sched.resume" : "sched.pause"', 't("sched.resumeSendsNow")']) expect([k, card.includes(k)]).toEqual([k, true]);
    expect(fnBody(app, "schPause")).toContain("JSON.stringify({ paused })");
    // the editor: a 6-row message, When as aria-pressed buttons, the preview; Save sends the time (and the zone) only
    // when it changed, the revision it was opened from; the draft is not rebuilt by a state push (schRender keeps its node)
    const fill = fnBody(app, "schEditorFill");
    for (const k of ["ta.rows = 6;", "sched.ed.kind.${k}", "schDays(", 'uiCheck("sch-win"', "sch-q:${q}"]) expect([k, fill.includes(k)]).toEqual([k, true]);
    expect(fnBody(app, "schToggle")).toContain('b.setAttribute("aria-pressed", String(!!pressed));');
    const save = fnBody(app, "schSave");
    for (const k of ["schedTimeKey(d) !== e.key0", "revision: Number(e.base.revision) || 0", '{ method: "PUT", body: JSON.stringify(body) }', "zone ? { zone } : {}"]) expect([k, save.includes(k)]).toEqual([k, true]);
    expect(fnBody(app, "schRender")).toContain("e.id === String(s.id)) { out.push(e.node); continue; }");
    expect(fnBody(app, "schEditorSync")).toContain('e.state === "changed" ? t("sched.ed.changed")');
    expect(fnBody(app, "schDelete")).toContain("if (!e.del) { e.del = true;");
    // (Stage 6.0p, D335) a repeat's editor has Compact first; Save sends it (an edit: when it changed); the card says it
    expect(fill).toContain('if (d.kind !== "once") kids.push(uiCheck("sch-compact", t("sched.ed.compact"), t("sched.ed.compactHint"), d.compact,');
    for (const k of ["...(compact ? { compactBefore: true } : {})", "if (compact !== (e.base.compactBefore === true)) body.compactBefore = compact;", "body.compactBefore === undefined) {"]) expect([k, save.includes(k)]).toEqual([k, true]);
    expect(card).toContain('if (s.every && s.compactBefore) { const k = el("span", "sch-compacts", t("sched.compacts"));');
    // (Stage 5.0n) the server's clock from the session list and the sessions events; one timer, only while something counts down and the tab shows
    expect(fnBody(app, "refreshSessions")).toContain("noteServerClock(listed && listed.now);");
    expect(fnBody(app, "onActivity")).toContain("noteServerClock(ev && ev.now);");
    expect(fnBody(app, "schTick")).toContain("schTimer = App.tick(schTick);"); // (Stage 5.5s: App.tick does not tick a hidden tab)
    expect(fnBody(app, "syncSchedules")).toContain('"sched.chipPaused" : "sched.chip"');
    expect(html).toContain('<span id="sched-chip-count" class="sched-chip-count" hidden></span>');
    // a scheduled message's bubble has the mark
    expect(fnBody(app, "fillUser")).toContain('if (item.scheduled) { const mk = el("div", "sched-mark");');
    // the chip is hidden when a session is left or another opened
    expect(app.match(/\$\("sched-chip"\)\.hidden = true;/g)?.length).toBe(2);
  });
});

describe("lib.d/schedules.js (Stage 5.0m): the editor's draft and its time", () => {
  // Sunday, October 4, 2026, 10:17 on this machine's clock
  const now = new Date(2026, 9, 4, 10, 17).getTime();
  const local = (y: number, m: number, d: number, h: number, mi: number) => new Date(y, m - 1, d, h, mi).getTime();
  test("schedDraft: a new one (once, the next whole hour) and each kind from a schedule", () => {
    expect(UI.schedDraft(undefined, now)).toMatchObject({ text: "", kind: "once", date: "2026-10-04", time: "11:00", days: [1, 2, 3, 4, 5], amount: 1, unit: "hours", win: false, compact: false });
    expect(UI.schedDraft({ text: "x", next: now, every: { minutes: 90 }, compactBefore: true }, now).compact).toBe(true); // (Stage 6.0p)
    expect(UI.schedDraft({ text: "x", next: local(2026, 10, 5, 8, 30), zone: "UTC" }, now)).toMatchObject({ text: "x", kind: "once", date: "2026-10-05", time: "08:30" });
    expect(UI.schedDraft({ text: "x", next: now, every: { at: "09:15", days: [1, 3] }, zone: "UTC" }, now)).toMatchObject({ kind: "days", time: "09:15", days: [1, 3] });
    expect(UI.schedDraft({ text: "x", next: now, every: { at: "09:15" }, zone: "UTC" }, now).days).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(UI.schedDraft({ text: "x", next: now, every: { minutes: 90 } }, now)).toMatchObject({ kind: "every", amount: 90, unit: "minutes", win: false });
    expect(UI.schedDraft({ text: "x", next: now, every: { minutes: 2880, window: undefined } }, now)).toMatchObject({ amount: 2, unit: "days" });
    expect(UI.schedDraft({ text: "x", next: now, every: { minutes: 120, window: { from: "09:00", to: "17:00", days: [1, 2, 3, 4, 5] } } }, now)).toMatchObject({ amount: 2, unit: "hours", win: true, from: "09:00", to: "17:00", wdays: [1, 2, 3, 4, 5] });
  });

  test("schedDraftTime: the data the routes take, or an error key; schedTimeKey changes only with the time", () => {
    const d = UI.schedDraft(undefined, now);
    expect(UI.schedDraftTime({ ...d, date: "2026-10-05", time: "07:05" })).toEqual({ next: local(2026, 10, 5, 7, 5) });
    expect([UI.schedDraftTime({ ...d, date: "2026-13-05" }).error, UI.schedDraftTime({ ...d, time: "25:00" }).error]).toEqual(["sched.ed.badTime", "sched.ed.badTime"]);
    expect(UI.schedDraftTime({ ...d, kind: "days", time: "08:00", days: [5, 1, 1] })).toEqual({ every: { at: "08:00", days: [1, 5] } });
    expect(UI.schedDraftTime({ ...d, kind: "days", time: "08:00", days: [0, 1, 2, 3, 4, 5, 6] })).toEqual({ every: { at: "08:00" } });
    expect(UI.schedDraftTime({ ...d, kind: "days", time: "08:00", days: [] }).error).toBe("sched.ed.noDays");
    expect(UI.schedDraftTime({ ...d, kind: "every", amount: 3, unit: "hours" })).toEqual({ every: { minutes: 180 } });
    expect(UI.schedDraftTime({ ...d, kind: "every", amount: 30, unit: "minutes", win: true, from: "22:00", to: "02:00", wdays: [5] })).toEqual({ every: { minutes: 30, window: { from: "22:00", to: "02:00", days: [5] } } });
    expect([UI.schedDraftTime({ ...d, kind: "every", amount: 0 }).error, UI.schedDraftTime({ ...d, kind: "every", amount: 1.5 }).error, UI.schedDraftTime({ ...d, kind: "every", amount: 1, win: true, from: "09:00", to: "09:00" }).error])
      .toEqual(["sched.ed.badAmount", "sched.ed.badAmount", "sched.ed.badWindow"]);
    const base = UI.schedDraft({ text: "a", next: now, every: { at: "08:00", days: [1] } }, now);
    expect(UI.schedTimeKey({ ...base, text: "b" })).toBe(UI.schedTimeKey(base));
    expect(UI.schedTimeKey({ ...base, days: [1, 2] })).not.toBe(UI.schedTimeKey(base));
    expect(UI.schedTimeKey({ ...base, date: "2030-01-01" })).toBe(UI.schedTimeKey(base)); // a date does not belong to "on days"
  });

  test("schedPreview: the next times as the server would send them; a quick chip's moment; a paused schedule has no times", () => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    expect(UI.schedPreview({ next: now + 60_000 }, now, zone)).toEqual([now + 60_000]);
    expect(UI.schedPreview({ next: now - 1 }, now, zone)).toEqual([]);
    expect(UI.schedPreview({ every: { minutes: 30 } }, now, zone)).toEqual([now + 30 * 60_000, now + 60 * 60_000, now + 90 * 60_000]);
    expect(UI.schedPreview({ every: { at: "08:00" } }, now, zone, 2)).toEqual([local(2026, 10, 5, 8, 0), local(2026, 10, 6, 8, 0)]);
    expect(UI.schedPreview({ error: "sched.ed.badTime" }, now, zone)).toEqual([]);
    expect([UI.schedQuick("in30m", now), UI.schedQuick("in2h", now), UI.schedQuick("tomorrow9", now)]).toEqual([now + 30 * 60_000, now + 120 * 60_000, local(2026, 10, 5, 9, 0)]);
    expect(UI.schedQuickParts("tomorrow9", now)).toEqual({ date: "2026-10-05", time: "09:00" });
    expect(UI.runningTimes({ next: now + 60_000, paused: now }, now, now + 3_600_000, 3)).toEqual({ times: [], more: false });
    // (Stage 5.0n) the countdown: minutes:seconds under an hour, then hours and minutes, then days and hours
    expect(withLocale("en", () => [UI.schedCountdown(-5), UI.schedCountdown(724_000), UI.schedCountdown(3_599_000), UI.schedCountdown(2 * 3_600_000 + 15 * 60_000), UI.schedCountdown(3 * 86_400_000 + 4 * 3_600_000)]))
      .toEqual(["0:00", "12:04", "59:59", "2h 15m", "3d 4h"]);
    expect([UI.schedSoonest([{ next: 5 }, { next: 3, paused: 1 }, { next: 4 }]), UI.schedSoonest([{ next: 3, paused: 1 }]), UI.schedSoonest(null)]).toEqual([4, null, null]);
    expect(UI.runningView({ sessions: [{ id: "1" }], schedules: [{ sid: "1", id: "2", next: 5, paused: 9 }] }).schedules[0].paused).toBe(9);
  });
});
