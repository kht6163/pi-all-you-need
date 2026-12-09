// Background tasks in the UI (Stage 3.9v, D180), browser-less: lib.d/background.js (the badge, a group's title line
// (Stage 4.6f, D217), the duration, the live buffer's merge by byte offsets and its bound, the running counts) and its
// error texts; the texts in every language. The panel, the pill, the card and their registrations are React since Stage
// 8.2l: tests/web-background.test.tsx. tests/e2e.d/background.ts runs it in Chrome. Run: bun test tests/ui-background.test.ts
import { describe, expect, test } from "bun:test";
import { I18N_LOCALES } from "../src/static.ts";
import { loadLib, withLocale } from "./helpers/source.ts";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("./helpers/i18n.ts");
const UI = loadLib();

describe("lib.d/background.js", () => {
  test("bgBadge: running, the exit code's tone, errors and interruptions", () => {
    expect(UI.bgBadge({ status: "running" })).toEqual({ key: "bg.status.running", params: {}, tone: "running" });
    // (Stage 10.9g, D542) a heavy task that waits for its turn
    expect([UI.bgBadge({ status: "starting", waiting: true }).key, UI.bgBadge({ status: "starting" }).key]).toEqual(["bg.status.waiting", "bg.status.running"]);
    expect(UI.bgBadge({ status: "exited", code: 0 })).toEqual({ key: "bg.status.exited", params: { code: 0 }, tone: "done" });
    expect(UI.bgBadge({ status: "exited", code: 3 }).tone).toBe("error");
    expect(["runaway", "failed"].map((s) => UI.bgBadge({ status: s }).tone)).toEqual(["error", "error"]);
    // (Stage 4.9k) stopped for printing nothing; the quiet limit's choices (the saved one too)
    expect(UI.bgBadge({ status: "quiet" })).toEqual({ key: "bg.status.quiet", params: {}, tone: "interrupted" });
    // (Stage 4.9l) a person's stop says so; the agent's is plain "stopped"
    expect([UI.bgBadge({ status: "stopped", by: "person" }).key, UI.bgBadge({ status: "stopped" }).key]).toEqual(["bg.status.stoppedByPerson", "bg.status.stopped"]);
    expect([UI.bgQuietChoices(60), UI.bgQuietChoices(45), UI.bgQuietChoices(-1)]).toEqual([[0, 15, 30, 60, 120, 240, 480], [0, 15, 30, 45, 60, 120, 240, 480], [0, 15, 30, 60, 120, 240, 480]]);
    // (Stage 5.6d) the quiet limit is the "No progress" card's (tests/ui-no-progress.test.ts); the card's task count: tests/web-background.test.tsx (React since Stage 8.2l)
    expect(["stopped", "killed", "lost"].map((s) => UI.bgBadge({ status: s }).tone)).toEqual(["interrupted", "interrupted", "interrupted"]);
  });

  test("(4.6f, D217) bgGroupHead: the first card of a group has the title line's numbers; a lone or later card none", () => {
    expect(UI.bgGroupHead({ group: 3, gi: 0, groupFailed: 1 })).toEqual({ count: 3, failed: 1 });
    expect(UI.bgGroupHead({ group: 2, gi: 0 })).toEqual({ count: 2, failed: 0 }); // (no groupFailed: none said)
    expect(UI.bgGroupHead({ group: 2, gi: 0, groupFailed: 9 })).toEqual({ count: 2, failed: 2 }); // (at most the group)
    expect([UI.bgGroupHead({ group: 3, gi: 1, groupFailed: 1 }), UI.bgGroupHead({ task: "bga1" }), UI.bgGroupHead({ group: 1, gi: 0 }), UI.bgGroupHead(null), UI.bgGroupHead({ group: "3", gi: 0 })]).toEqual([null, null, null, null, null]);
    const I18N = (globalThis as any).PiaynI18n;
    expect(withLocale("en", () => [I18N.t("bg.groupHead", { count: 3 }), I18N.t("bg.groupFailed", { count: 1 })])).toEqual(["3 background tasks ended", "1 failed"]);
  });

  test("bgDuration as the server's texts; bgRan counts to now while it runs", () => {
    expect([UI.bgDuration(7_400), UI.bgDuration(600_000), UI.bgDuration(3_723_000)]).toEqual(["7s", "10m 00s", "1h 02m 03s"]);
    expect(UI.bgRan({ startedAt: 1000, endedAt: 126_000 })).toBe("2m 05s");
    expect(UI.bgRan({ startedAt: 1000 }, 62_000)).toBe("1m 01s");
  });

  test("bgMerge: a piece at the end is appended; an old one changes nothing; a gap or a partial overlap asks for a read", () => {
    const buf = { from: 0, to: 6, text: "tick1\n", trimmed: false };
    const m = UI.bgMerge(buf, { from: 6, to: 12, text: "tick2\n" });
    expect([m.text, m.to, m.add, m.cut]).toEqual(["tick1\ntick2\n", 12, "tick2\n", false]);
    expect(UI.bgMerge(m, { from: 0, to: 6, text: "tick1\n" }).add).toBe("");
    expect(UI.bgMerge(m, { from: 20, to: 26, text: "tick9\n" })).toBeNull();
    expect(UI.bgMerge(m, { from: 8, to: 18, text: "x" })).toBeNull();
    expect(UI.bgMerge(m, { nope: 1 })).toBe(m);
  });

  test("the buffer is bounded: the oldest whole lines go, trimmed says so", () => {
    let buf: any = { from: 0, to: 0, text: "", trimmed: false };
    for (let i = 0; i < 100; i++) { const l = `line ${i}\n`; buf = UI.bgMerge(buf, { from: buf.to, to: buf.to + l.length, text: l }, 100); }
    expect(buf.text.length).toBeLessThanOrEqual(100);
    expect(buf.text.startsWith("line ")).toBe(true);
    expect(buf.text.endsWith("line 99\n")).toBe(true);
    expect(buf.trimmed).toBe(true);
  });

  test("the running counts: from the list, after an event; a bad event changes nothing", () => {
    expect(UI.bgCountsOf([{ sessionId: "3" }, { sessionId: "3" }, { sessionId: "5" }, null])).toEqual({ "3": 2, "5": 1 });
    const c = { "3": 2 };
    expect(UI.bgCountsApply(c, { id: "3", running: 0 })).toEqual({});
    expect(UI.bgCountsApply(c, { id: "7", running: 1 })).toEqual({ "3": 2, "7": 1 });
    expect(UI.bgCountsApply(c, { id: 7, running: 1 })).toBe(c);
    expect(UI.bgCountsApply(c, { id: "7", running: -1 })).toBe(c);
  });

  test("the server's codes have texts", () => {
    for (const code of ["bad_background", "background_limit", "no_such_task", "bad_background_limit", "bad_background_heavy", "background_off", "background_remote"]) expect([code, UI.requestErrorText(code, "x") !== "x"]).toEqual([code, true]);
  });
});

describe("the texts (the panel, pill, card and limit: React since Stage 8.2l, tests/web-background.test.tsx)", () => {
  test("the texts (its keys are there; every language's keys, placeholders and plurals: unit-ui-lib's parity, Stage 5.4m)", () => {
    const dicts: Record<string, Record<string, string>> = (globalThis as any).PiaynLocales;
    const keys = Object.keys(dicts.en!).filter((k) => k.startsWith("bg.") || k === "ext.background.title" || k === "ext.background.desc");
    expect(keys.length).toBeGreaterThan(30);
  });
});
