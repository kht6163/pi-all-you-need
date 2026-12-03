// Background tasks in the UI (Stage 3.9v, D180), browser-less: lib.d/background.js (the badge, a group's title line
// (Stage 4.6f, D217), the duration, the live buffer's merge by byte offsets and its bound, the running counts) and its
// error texts; app.d/background.js's registrations (the hooks, the SSE handlers, the overlay, the item type and its
// group box, the extCard hook emitted by Settings > Extensions); the texts in every language. tests/e2e.d/background.ts runs it in Chrome. Run: bun test tests/ui-background.test.ts
import { describe, expect, test } from "bun:test";
import { I18N_LOCALES } from "../src/static.ts";
import { appSource, fnBody, hookFns, itemTypeRegs, loadLib, overlayRegs, sseRegs, withLocale } from "./helpers/source.ts";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const UI = loadLib();
const app = appSource();

describe("lib.d/background.js", () => {
  test("bgBadge: running, the exit code's tone, errors and interruptions", () => {
    expect(UI.bgBadge({ status: "running" })).toEqual({ key: "bg.status.running", params: {}, tone: "running" });
    expect(UI.bgBadge({ status: "exited", code: 0 })).toEqual({ key: "bg.status.exited", params: { code: 0 }, tone: "done" });
    expect(UI.bgBadge({ status: "exited", code: 3 }).tone).toBe("error");
    expect(["runaway", "failed"].map((s) => UI.bgBadge({ status: s }).tone)).toEqual(["error", "error"]);
    // (Stage 4.9k) stopped for printing nothing; the quiet limit's choices (the saved one too)
    expect(UI.bgBadge({ status: "quiet" })).toEqual({ key: "bg.status.quiet", params: {}, tone: "interrupted" });
    // (Stage 4.9l) a person's stop says so; the agent's is plain "stopped"
    expect([UI.bgBadge({ status: "stopped", by: "person" }).key, UI.bgBadge({ status: "stopped" }).key]).toEqual(["bg.status.stoppedByPerson", "bg.status.stopped"]);
    expect([UI.bgQuietChoices(60), UI.bgQuietChoices(45), UI.bgQuietChoices(-1)]).toEqual([[0, 15, 30, 60, 120, 240, 480], [0, 15, 30, 45, 60, 120, 240, 480], [0, 15, 30, 60, 120, 240, 480]]);
    expect(hookFns(appSource(), "extCard")).toEqual(expect.arrayContaining(["bgLimitCard"]));
    // (Stage 5.6d) the quiet limit is the "No progress" card's (tests/ui-no-progress.test.ts): the card keeps the task count
    expect([fnBody(appSource(), "bgLimitCard").includes("bg-quiet"), fnBody(appSource(), "bgLimitCard").includes('t("bg.limit")')]).toEqual([false, true]);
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
    for (const code of ["bad_background", "background_limit", "no_such_task", "bad_background_limit", "background_off", "background_remote"]) expect([code, UI.requestErrorText(code, "x") !== "x"]).toEqual([code, true]);
  });
});

describe("app.d/background.js", () => {
  test("its hooks, SSE handlers, overlay and item type are registered at their orders", () => {
    expect(hookFns(app, "state")).toContain("bgFromState");
    expect(hookFns(app, "sessionOpen")).toContain("bgOpened");
    expect(hookFns(app, "extCard")).toContain("bgLimitCard");
    expect(app).toContain(`App.on("sessionRow", (s, line) => { const n = bgCounts[s.id]; if (n > 0) line.append(bgMark(n)); }, 23);`);
    const sse = sseRegs(app).filter((r) => ["background", "bg-output"].includes(r.event) || r.order === 173);
    expect(sse.map((r) => [r.event, r.stream, r.order])).toEqual([["background", "both", 153], ["open", "both", 173], ["bg-output", "session", 163]]);
    expect(overlayRegs(app).find((o) => o.name === "background")?.closeOn).toEqual({ login: 83, hashchange: 43, "open:overlay": 43, "open:launcher": 53, "open:settings": 63, settings: 53 });
    expect(itemTypeRegs(app).find((r: any) => r.type === "background")).toMatchObject({ make: "makeBgCard", fill: "fillBgCard" });
    // (Stage 4.6f) the first card of a group in a box with the title line; the box leaves the entry's marks to its card
    expect(fnBody(app, "makeBgCard")).toContain('if (!bgGroupHead(item)) return card;');
    expect(fnBody(app, "fillBgCard")).toContain('if (n.classList.contains("bg-group")) {');
    expect(fnBody(app, "fillBgCard")).toContain("fillItem(n.lastElementChild, item);");
    // Settings > Extensions lets a feature add its own setting to its card
    expect(app).toContain(`extCard: (row, card) => App.emit("extCard", row, card),`); // (Stage 8.2b: the React card calls it, tests/web-extensions.test.tsx)
  });

  test("server strings go in as text only", () => {
    const frag = app.slice(app.indexOf("// ---- background tasks (Stage 3.9v"), app.indexOf("// ---- background tasks (Stage 3.9v") + 40000);
    expect(frag).not.toContain("innerHTML");
    expect(frag).not.toContain("fillMarkdown");
    expect(frag).not.toContain(".style.");
  });

  test("the texts (its keys are there; every language's keys, placeholders and plurals: unit-ui-lib's parity, Stage 5.4m)", () => {
    const dicts: Record<string, Record<string, string>> = (globalThis as any).PiaynLocales;
    const keys = Object.keys(dicts.en!).filter((k) => k.startsWith("bg.") || k === "ext.background.title" || k === "ext.background.desc");
    expect(keys.length).toBeGreaterThan(30);
  });
});
