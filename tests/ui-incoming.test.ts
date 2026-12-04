// A session's "Incoming automation" sheet (Stage 5.6l, D295; review R7 G7): lib.d/incoming.js incomingView (the
// session's schedules, PR watches and webhooks from its state, GET /api/webhooks and GET /api/extensions) and the texts;
// the sheet itself is React since Stage 8.5i (web/features/incoming: tests/web-incoming.test.tsx). The PR watch dialog's
// session menu entry is the sheet's button now (tests/ui-pr-watch.test.ts). tests/e2e.d/incoming.ts opens it in Chrome.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./helpers/env.ts";
import { FakeEl, fakeDoc } from "./helpers/fakedom.ts";
import { appSource, cssSource, fnBody, hooks, loadLib, menuEntries, menuEntry, missingKeys, overlayRegs, publicSource, withLocale } from "./helpers/source.ts";
import { I18N_LOCALES } from "../src/static.ts";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("./helpers/i18n.ts");
const I18N = (globalThis as any).PiaynI18n;
const UI = loadLib();
const app = appSource();

const NEXT = Date.UTC(2026, 10, 27, 9, 30);
const sched = (id: number, extra: object = {}) => ({ id, text: `message ${id}\n second line`, next: NEXT + id * 60_000, zone: "UTC", createdAt: 1, runs: 0, ...extra });
const hook = (id: string, session: string, extra: object = {}) => ({ id, name: `hook ${id}`, kind: "generic", session, sessionTitle: "", instructions: "", events: [], createdAt: 1, count: 0, lastAt: 0, ...extra });
const watch = (id: number, extra: object = {}) => ({ id, number: 6 + id, repo: "o/n", url: `https://github.com/o/n/pull/${6 + id}`, status: "watching", checks: "passed", sent: 0, max: 10, createdAt: id, ...extra });
const on = (ids: Record<string, boolean>) => ({ extensions: Object.entries(ids).map(([id, v]) => ({ id, on: v, default: false })) });

describe("lib.d/incoming.js incomingView", () => {
  test("schedules: five in the state's order, the rest counted; the time and repeat worded; one line of text; paused", () => withLocale("en", () => {
    const v = UI.incomingView({ state: { schedules: [sched(1, { paused: true }), sched(2, { every: { minutes: 120 } }), sched(3), sched(4), sched(5), sched(6)] }, hooks: undefined, switches: null, sid: "12", lang: "en" });
    expect(v.schedules.items.map((s: any) => s.id)).toEqual(["1", "2", "3", "4", "5"]);
    expect(v.schedules.more).toBe(1);
    expect(v.schedules.items[0]).toMatchObject({ text: "message 1 second line", paused: true, skipped: false });
    expect(v.schedules.items[0].when).toBe(I18N.t("sched.whenOnce", { next: UI.scheduleWhen(sched(1), "en").next }));
    expect(v.schedules.items[1].when).toContain(I18N.t("sched.everyHours", { count: 2 }));
    expect(UI.incomingView({ state: { schedules: [sched(1, { every: { minutes: 60 }, skipped: 2 })] }, sid: "1", lang: "en" }).schedules.items[0].skipped).toBe(true);
    // a long message is cut to a glance (the schedules sheet shows the whole)
    expect(UI.incomingView({ state: { schedules: [sched(1, { text: "x".repeat(400) })] }, sid: "1", lang: "en" }).schedules.items[0].text.length).toBe(160);
    // no state (not known yet): nothing listed; malformed rows left out
    expect(UI.incomingView({ state: null, sid: "1", lang: "en" }).schedules).toEqual({ items: [], more: 0 });
    expect(UI.incomingView({ state: { schedules: [null, { id: 1 }, "x", sched(2)] }, sid: "1", lang: "en" }).schedules.items.map((s: any) => s.id)).toEqual(["2"]);
  }));

  test("PR watch: the watches (prWatchViews); off by its switch; a subagent's parent watches; none", () => {
    const st = { prWatches: [watch(1), watch(2, { status: "merged" })] };
    expect(UI.incomingView({ state: st, switches: on({ "pr-watch": true }), sid: "1" }).prw.mode).toBe("list");
    expect(UI.incomingView({ state: st, switches: on({ "pr-watch": true }), sid: "1" }).prw.items.map((w: any) => [w.number, w.status])).toEqual([[7, "watching"], [8, "merged"]]);
    // the switch off: the watches wait (still listed); its GET failed (null) or no such row: not "off"
    expect([UI.incomingView({ state: st, switches: on({ "pr-watch": false }), sid: "1" }).prw.mode, UI.incomingView({ state: st, switches: null, sid: "1" }).prw.mode, UI.incomingView({ state: st, switches: on({}), sid: "1" }).prw.mode]).toEqual(["off", "list", "list"]);
    // (Stage 5.9g, D325) not answered yet (undefined): neither on nor off - the watches listed, the place held (before,
    // "list" / "none": drawn as on, then "off" a moment later when the switch is off)
    expect([UI.incomingView({ state: st, switches: undefined, sid: "1" }).prw, UI.incomingView({ state: {}, sid: "1" }).prw]).toEqual([{ mode: "wait", items: UI.prWatchViews(st) }, { mode: "wait", items: [] }]);
    expect(UI.incomingView({ state: { subagentOf: "3" }, sid: "1" }).prw).toEqual({ mode: "sub", items: [] });
    expect(UI.incomingView({ state: {}, switches: on({ "pr-watch": true }), sid: "1" }).prw).toEqual({ mode: "none", items: [] });
    for (const st2 of [{ prWatchRefused: "prw_subagent", prWatches: [watch(1)] }, { subagentOf: "3" }]) expect(UI.incomingView({ state: st2, switches: on({ "pr-watch": false }), sid: "1" }).prw).toEqual({ mode: "sub", items: [] });
  });

  test("webhooks: only the ones posting to this session, without the session part; loading, failed, off", () => withLocale("en", () => {
    const body = { enabled: true, hooks: [hook("aaaaaaaa", "12", { count: 2, lastAt: 5 }), hook("bbbbbbbb", "13"), hook("cccccccc", "12", { kind: "github", events: ["push"] })] };
    const v = UI.incomingView({ state: {}, hooks: body, sid: "12", when: (at: number) => `at ${at}` });
    expect(v.hooks.mode).toBe("list");
    expect(v.hooks.items.map((h: any) => h.id)).toEqual(["aaaaaaaa", "cccccccc"]);
    const meta = v.hooks.items[0].meta;
    expect(meta).toBe([I18N.t("hook.kindGeneric"), I18N.t("hook.posts", { count: 2, when: "at 5" })].join(" · "));
    expect(meta).not.toContain(I18N.t("hook.session", { title: "" }).trim().slice(0, 4));
    expect(v.hooks.items[1].meta).toContain(I18N.t("hook.eventsOnly", { list: "push" }));
    // the settings card's line keeps its session part
    expect(UI.webhookMeta(UI.webhookView(body).hooks[0], "now")).toContain(I18N.t("hook.session", { title: UI.webhookSessionName("", "12") }));
    expect([UI.incomingView({ sid: "12", hooks: undefined }).hooks.mode, UI.incomingView({ sid: "12", hooks: null }).hooks.mode, UI.incomingView({ sid: "13", hooks: body }).hooks.items.length]).toEqual(["loading", "failed", 1]);
    expect(UI.incomingView({ sid: "14", hooks: body }).hooks).toEqual({ mode: "none", items: [] });
    // the switch off: every address answers 404 (the hooks still listed)
    expect(UI.incomingView({ sid: "12", hooks: { ...body, enabled: false } }).hooks.mode).toBe("off");
  }));
});

// (Stage 8.5i) the sheet, its registrations and its groups are React (web/features/incoming): tests/web-incoming.test.tsx
describe("web/features/incoming", () => {
  test("the texts (its keys are there; every language's: unit-ui-lib's parity); the fragment's keys all known", () => {
    const frag = readFileSync(join(ROOT, "web/features/incoming/Body.tsx"), "utf8") + readFileSync(join(ROOT, "web/features/incoming/index.ts"), "utf8") + readFileSync(join(ROOT, "web/lib/incoming.ts"), "utf8");
    const used = [...frag.matchAll(/t\("((?:inc|sched|prw|hook)\.[\w.-]+)"/g)].map((m) => m[1]!);
    expect(used.length).toBeGreaterThan(10);
    expect(missingKeys([...new Set(used)])).toEqual([]);
    expect(withLocale("en", () => [I18N.t("inc.menu"), I18N.t("inc.sched.more", { count: 2 })])).toEqual(["Incoming automation…", "2 more in the scheduled messages"]);
    expect(withLocale("ko", () => I18N.t("inc.lead"))).toEndWith("요.");
  });
});
