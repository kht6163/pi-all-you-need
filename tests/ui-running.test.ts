// The Running now board in the UI (Stage 4.5a, D208): lib.d/running.js — the server's answer read safely, the rows (at
// work first, a run of its own before only linked sessions, then idle ones by their soonest schedule), the header's
// counts (at work: not those with only a schedule), a repeat's times (every N minutes, a clock time in its own zone
// across a daylight saving change, the cap), the timeline (lanes, whole-percent pins, ticks, what goes out next), the
// snippet, the folder's end, the zone's name, the clock, how far ahead, the kept board (only a newer request's answer
// replaces it) — and app.d/running.js: its registrations (orders ending in 2), the seq guard of the requests, the
// sidebar's button, the rn.* texts in every language, CSS (the data-x steps, one column on a phone) and CSP.
// Browser-less (tests/e2e.d/running-now.ts opens it in Chrome). Run: bun test tests/ui-running.test.ts
import { describe, expect, test } from "bun:test";
import { appSource, cssSource, fnBody, hooks, htmlSource, loadLib, overlayRegs, publicSource, sseRegs } from "./helpers/source.ts";

for (const f of ["ko", "en", "ja", "zh-CN"]) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const UI = loadLib();
const app = appSource();
const frag = publicSource("app.d/running.js");
const H = 3_600_000;
const NOW = Date.UTC(2026, 10, 2, 10, 0); // a Monday, 10:00 UTC (05:00 in New York, EST)

describe("lib.d/running.js", () => {
  test("runningView: only well-formed sessions (once) and schedules of a listed session; repeats as when.ts writes them", () => {
    const v = UI.runningView({
      now: 5, more: { sessions: 2, schedules: -1 },
      sessions: [{ id: "1", title: "A", busy: true, linked: true, prompt: { text: "do", at: 9 }, folder: "/w", stalled: 7 }, { id: "1", title: "again" }, { id: "x" }, null, { id: "2", title: 3, linked: true, archived: true, asking: true, prompt: { text: 1 }, stalled: 8, stalledAgents: ["kid", 3, ""] }],
      schedules: [
        { sid: "2", id: "1", text: "t", next: 50, every: { minutes: 30 }, zone: "UTC", runs: 2, skipped: 3 }, { sid: "2", id: "2", next: 60, every: { at: "08:00", days: [5, 1, 1, 9] }, skipped: -1 },
        { sid: "2", id: "3", next: 70, every: { at: "25:00" } }, { sid: "9", id: "1", next: 1 }, { sid: "1", id: "x", next: 1 }, { sid: "1", id: "4", next: "soon" },
      ],
    });
    expect(v.sessions).toEqual([
      { id: "1", title: "A", folder: "/w", archived: false, busy: true, linked: false, limited: false, asking: false, stalled: 7, stalledAgents: [], prompt: { text: "do", at: 9 } },
      // (Stage 5.0j) its own stall only while it works; its subagents' names, strings only
      { id: "2", title: "", folder: "", archived: true, busy: false, linked: true, limited: false, asking: true, stalled: 0, stalledAgents: ["kid"], prompt: null },
    ]);
    expect(v.schedules.map((s: any) => [s.id, s.every, s.zone, s.runs, s.skipped])).toEqual([["1", { minutes: 30 }, "UTC", 2, 3], ["2", { at: "08:00", days: [1, 5] }, "", 0, 0], ["3", null, "", 0, 0]]);
    // (Stage 4.9n) a window as when.ts writes it; one that does not read so is left out (the repeat stays)
    expect([UI.runningRepeat({ minutes: 30, window: { from: "09:00", to: "17:00", days: [5, 1, 1, 9] } }), UI.runningRepeat({ minutes: 30, window: { from: "09:00", to: "09:00" } }), UI.runningRepeat({ minutes: 30, window: { from: "9", to: "17:00" } })])
      .toEqual([{ minutes: 30, window: { from: "09:00", to: "17:00", days: [1, 5] } }, { minutes: 30 }, { minutes: 30 }]);
    expect([v.now, v.more]).toEqual([5, { sessions: 2, schedules: 0 }]);
    expect([UI.runningView(null), UI.runningView({ sessions: "x" })]).toEqual([{ sessions: [], schedules: [], now: 0, more: { sessions: 0, schedules: 0 } }, { sessions: [], schedules: [], now: 0, more: { sessions: 0, schedules: 0 } }]);
  });

  // (Stage 5.2c, D273) a row's subagents and members by state, a busy one's run so far: read only when sent
  test("(5.2c) runningView: agents in the groups' order (zero and junk left out); a busy row's progress; the row draws them in place of the linked note", () => {
    const v = UI.runningView({ sessions: [
      { id: "1", busy: true, progress: { turns: 2, tools: 3, since: 50, now: { tool: "bash" } }, agents: { done: 2, working: 1, failed: 0, queued: "x" } },
      { id: "2", linked: true, progress: { turns: 1 }, agents: { stopped: 1, queued: 2 } }, { id: "3", linked: true, agents: "x" },
    ] });
    const [a, b, c] = v.sessions;
    expect([a.agents, a.progress, b.agents, b.progress, "agents" in c, "progress" in c]).toEqual([[{ status: "working", count: 1 }, { status: "done", count: 2 }], { turns: 2, tools: 3, more: false, since: 50, now: { tool: "bash" } }, [{ status: "queued", count: 2 }, { status: "stopped", count: 1 }], undefined, false, false]);
    const m = fnBody(app, "renderRunningMatrix");
    expect(m).toContain('} else if (r.linked && !r.agents) work.append(el("p", "rn-note", t("rn.linkedNote")));');
    expect(m).toContain("const parts = window.PiaynLib.subagentProgressText(r.progress, now, { coarse: true });");
    expect(m).toContain('a.append(el("span", "rn-label", t("rn.agents")), el("span", "rn-agents-text", window.PiaynLib.subagentGroupText(r.agents)));');
    expect(cssSource()).toMatch(/\.rn-progress-now\{[^}]*text-overflow:ellipsis/);
  });

  test("runningRows and runningCounts: at work first (a run before only linked ones), then idle by the soonest; at work counts no schedule-only row", () => {
    const v = UI.runningView({ sessions: [{ id: "1", linked: true }, { id: "2" }, { id: "3", busy: true }, { id: "4" }, { id: "5" }], schedules: [{ sid: "2", id: "1", next: 900 }, { sid: "4", id: "1", next: 300 }, { sid: "4", id: "2", next: 100 }, { sid: "3", id: "1", next: 50 }], more: { schedules: 3 } });
    const rows = UI.runningRows(v);
    expect(rows.map((r: any) => [r.id, r.work, r.schedules.map((s: any) => s.id)])).toEqual([["3", true, ["1"]], ["1", true, []], ["4", false, ["2", "1"]], ["2", false, ["1"]]]);
    expect(UI.runningCounts(rows, v)).toEqual({ work: 2, busy: 1, scheduled: 7 });
    expect(UI.runningCounts(rows)).toEqual({ work: 2, busy: 1, scheduled: 4 });
    expect(UI.runningRows(null)).toEqual([]);
  });

  test("runningTimes: once, every N minutes (from the window's start, at most the cap), a clock time on its own zone's clock", () => {
    expect(UI.runningTimes({ next: NOW + H }, NOW, NOW + 24 * H)).toEqual({ times: [NOW + H], more: false });
    expect(UI.runningTimes({ next: NOW + 30 * H }, NOW, NOW + 24 * H)).toEqual({ times: [], more: false });
    const half = UI.runningTimes({ next: NOW + 0.5 * H, every: { minutes: 30 } }, NOW, NOW + 24 * H);
    expect([half.times.length, half.times[1] - half.times[0], half.more]).toEqual([24, 0.5 * H, true]);
    expect(UI.runningTimes({ next: NOW + 2 * H, every: { minutes: 600 } }, NOW, NOW + 24 * H, 24)).toEqual({ times: [NOW + 2 * H, NOW + 12 * H, NOW + 22 * H], more: false });
    // (a next time already behind the window's start moves on by whole steps)
    expect(UI.runningTimes({ next: NOW - 90 * 60000, every: { minutes: 60 } }, NOW, NOW + 2 * H).times).toEqual([NOW + 0.5 * H, NOW + 1.5 * H]);
    // every weekday 08:00 in New York, over the week of 2026-11-02: Mon–Fri at 13:00 UTC (EST), not Sat / Sun
    const ny = UI.runningTimes({ next: NOW + 3 * H, every: { at: "08:00", days: [1, 2, 3, 4, 5] }, zone: "America/New_York" }, NOW, NOW + 7 * 24 * H);
    expect(ny.times.map((t: number) => new Date(t).toISOString())).toEqual(["2026-11-02T13:00:00.000Z", "2026-11-03T13:00:00.000Z", "2026-11-04T13:00:00.000Z", "2026-11-05T13:00:00.000Z", "2026-11-06T13:00:00.000Z"]);
    // across the end of daylight saving (New York, 2026-11-01 02:00): 09:00 stays 09:00 (13:00 UTC, then 14:00 UTC)
    const dst = UI.runningTimes({ next: Date.UTC(2026, 9, 31, 13, 0), every: { at: "09:00" }, zone: "America/New_York" }, Date.UTC(2026, 9, 31), Date.UTC(2026, 10, 2));
    expect(dst.times.map((t: number) => new Date(t).toISOString())).toEqual(["2026-10-31T13:00:00.000Z", "2026-11-01T14:00:00.000Z"]);
    // an unknown zone: its next time only
    expect(UI.runningTimes({ next: NOW + H, every: { at: "08:00" }, zone: "Nowhere/Here" }, NOW, NOW + 72 * H).times).toEqual([NOW + H]);
    // (Stage 4.9n) every 2h between 9:00 and 13:00 on weekdays in UTC: 9, 11 on Mon and Tue (not 13: the end is out)
    const win = UI.runningTimes({ next: Date.UTC(2026, 10, 2, 11), every: { minutes: 120, window: { from: "09:00", to: "13:00", days: [1, 2, 3, 4, 5] } }, zone: "UTC" }, NOW, Date.UTC(2026, 10, 3, 23));
    expect(win.times.map((t: number) => new Date(t).toISOString().slice(5, 13))).toEqual(["11-02T11", "11-03T09", "11-03T11"]);
    // a night window over a weekend's start (Fri 22:00 to 02:00): Fri 22, 23, Sat 0, 1, then the next Friday
    const night = UI.runningTimes({ next: Date.UTC(2026, 10, 6, 22), every: { minutes: 60, window: { from: "22:00", to: "02:00", days: [5] } }, zone: "UTC" }, NOW, NOW + 14 * 24 * H);
    expect(night.times.map((t: number) => new Date(t).toISOString().slice(8, 13))).toEqual(["06T22", "06T23", "07T00", "07T01", "13T22", "13T23", "14T00", "14T01"]);
  });

  test("runningTimeline: a lane per row with times, whole-percent pins (the first time wins its percent, the rest counted), ticks, the next one", () => {
    const rows = UI.runningRows(UI.runningView({ sessions: [{ id: "1", title: "A", busy: true }, { id: "2", title: "B" }, { id: "3", title: "C" }], schedules: [
      { sid: "2", id: "1", text: "every ten", next: NOW + H, every: { minutes: 10 }, zone: "UTC" },
      { sid: "2", id: "2", text: "once", next: NOW + 12 * H, zone: "UTC" },
      { sid: "3", id: "1", text: "too late", next: NOW + 30 * H, zone: "UTC" },
    ] }));
    const tl = UI.runningTimeline(rows, NOW);
    expect([tl.from, tl.to]).toEqual([NOW, NOW + UI.RUNNING_SPAN_MS]);
    expect(tl.lanes.map((l: any) => [l.id, l.more])).toEqual([["2", true]]);
    const pins = tl.lanes[0].pins;
    // 24 times every 10 minutes from +1 h: 4 h, at 0.69 % steps, so some share a percent
    expect(pins.reduce((n: number, p: any) => n + p.count, 0)).toBe(24 + 1);
    expect(pins[0]).toMatchObject({ x: 4, at: NOW + H, key: "2:1", sid: "2", id: "1", repeat: true, text: "every ten", zone: "UTC" });
    expect(pins.find((p: any) => p.id === "2")).toMatchObject({ x: 50, repeat: false, count: 1 });
    expect(pins.every((p: any, i: number) => Number.isInteger(p.x) && p.x >= 0 && p.x <= 100 && (i === 0 || p.x > pins[i - 1].x))).toBe(true);
    expect(tl.next).toEqual({ at: NOW + H, sid: "2", id: "1", text: "every ten", zone: "UTC" });
    expect(tl.ticks.length).toBeGreaterThanOrEqual(6);
    expect(tl.ticks.every((k: any) => k.x > 3 && k.x < 97 && (k.at - NOW) % (3 * H) === (tl.ticks[0].at - NOW) % (3 * H))).toBe(true);
    expect(UI.runningTimeline([], NOW)).toMatchObject({ lanes: [], next: null });
  });

  test("snippet, folder, zone name, clock, how far ahead", () => {
    expect([UI.runningSnippet("a \n b", 10), UI.runningSnippet("x".repeat(20), 10), UI.runningSnippet(`${"y".repeat(8)}😀z`, 10), UI.runningSnippet(null)]).toEqual(["a b", `${"x".repeat(9)}…`, `${"y".repeat(8)}…`, ""]);
    expect([UI.runningFolder("/a/b", 48), UI.runningFolder(`/home/me/${"long-name/".repeat(8)}project`, 30)]).toEqual(["/a/b", "…/long-name/long-name/project"]);
    expect([UI.runningZoneName("America/New_York", NOW, "Asia/Seoul"), UI.runningZoneName("UTC", NOW, "UTC"), UI.runningZoneName("", NOW, "UTC"), UI.runningZoneName("Nowhere/Here", NOW, "UTC")]).toEqual(["EST", "", "", "Nowhere/Here"]);
    expect([UI.runningClock(NOW + H, "UTC", "en-GB", NOW), UI.runningClock(NOW + 20 * H, "UTC", "en-GB", NOW), UI.runningClock(NOW + H, "America/New_York", "en-GB", NOW)]).toEqual(["11:00", "Tue 06:00", "06:00"]);
    expect([UI.runningIn(1000), UI.runningIn(45 * 60000), UI.runningIn(2.4 * H), UI.runningIn(72 * H)]).toEqual([[1, "minute"], [45, "minute"], [2, "hour"], [3, "day"]]);
  });

  test("runningTake: the kept board is the newest request's answer; a late answer to an older one never replaces it", () => {
    let kept = UI.runningTake(null, 2, "b2");
    kept = UI.runningTake(kept, 1, "late b1");
    expect(kept).toEqual({ seq: 2, value: "b2" });
    expect(UI.runningTake(kept, 3, "b3")).toEqual({ seq: 3, value: "b3" });
    expect(UI.runningTake(kept, 2, "same")).toBe(kept);
  });
});

describe("app.d/running.js", () => {
  test("registrations: orders ending in 2 (track 4.5a), the overlay's occasions, both streams' sessions and open events", () => {
    for (const [hook, order] of [["relocalize", 292], ["launcher", 72], ["sessionRow", 22]] as const) expect([hook, hooks(frag, hook).map((h) => h.order)]).toEqual([hook, [order]]);
    expect(hooks(frag, "launcher")[0].fn).toContain('L.act(t("rn.menu"), "activity", () => { leaveSettings(); openRunning(); }');
    const ov = overlayRegs(app).find((o) => o.name === "running-now");
    expect(ov).toMatchObject({ close: "() => closeRunning()", closeOn: { login: 82, hashchange: 42, "open:overlay": 42, "open:launcher": 52, "open:settings": 62, settings: 52 } });
    expect(sseRegs(frag).map((r) => [r.event, r.fn, r.stream, r.order])).toEqual([["sessions", "onRunningActivity", "both", 132], ["open", "onRunningActivity", "both", 142]]);
    const open = fnBody(app, "openRunning");
    for (const s of ["const opener = sheetOpener();", 'sheetShow($("rn-board"), "running-now", () => closeRunning(true));', "loadRunning();", "const kept = rnKept && rnKept.value;"]) expect([s, open.includes(s)]).toEqual([s, true]);
    const close = fnBody(app, "closeRunning");
    for (const s of ['sheetHide($("rn-board"), "running-now", ', "if (refocus) focusBack(opener);", "clearTimeout(rn.timer);", "clearInterval(rn.tick);"]) expect([s, close.includes(s)]).toEqual([s, true]);
    // (Stage 5.6b, D291) two tabs in one modal: a tablist, its panes (the subagents board fills #sb-board), one layer
    expect(frag).toContain('const RN_TABS = [["sessions", "rn-pane-sessions", "rn.tabSessions"], ["subagents", "sb-board", "rn.tabSubagents"]];');
    const build = fnBody(app, "buildRunning");
    for (const s of ['tabs.setAttribute("role", "tablist");', 'b.setAttribute("role", "tab");', 'b.setAttribute("aria-controls", pane);', 'sessions.setAttribute("role", "tabpanel");', 'agents.id = "sb-board";', "panel.append(head, sessions, agents);"]) expect([s, build.includes(s)]).toEqual([s, true]);
    expect(open).toContain("if (rn) { rnShowTab(tab); return; }");
    const show = fnBody(app, "rnShowTab");
    for (const s of ['b.setAttribute("aria-selected", String(on));', "b.tabIndex = on ? 0 : -1;", "$(pane).hidden = !on;", "rn.away = true;", "boardShow();", "boardHide();", "if (back) loadRunning();"]) expect([s, show.includes(s)]).toEqual([s, true]);
    expect([show.includes("backStack"), show.includes("sheetShow"), show.includes("syncHash")]).toEqual([false, false, false]); // (no history)
    expect(close).toContain("boardEnd();");
    expect(fnBody(app, "loadRunning")).toContain("if (me.away) { clearTimeout(me.timer); me.due = 0; return; }");
    expect(fnBody(app, "onRunningActivity")).toContain("if (rn && !rn.away) runningSoon();");
    // the arrows, Home and End move between the tabs; Tab stays in the panel, the tab not chosen out of its order
    const key = fnBody(app, "rnKey");
    expect(key).toContain(':is(button:not([disabled]), a[href], input:not([disabled])):not([tabindex="-1"])');
    expect(key).toContain("rnShowTab(to);");
    // the tabs' counts: the sessions at work (the button's), the subagents that need you (every row's failedAgents)
    const count = fnBody(app, "rnSyncCount");
    expect(count).toContain("const needs = new Set(shown.flatMap((s) => (Array.isArray(s.failedAgents) ? s.failedAgents.map((a) => `${s.id}:${a}`) : []))).size;");
    expect(count).toContain('rnTabCount("subagents", needs, ');
    // the sidebar's button beside its close; the sprite's activity icon
    expect(frag).toContain('$("side-close").before(b);');
    expect((htmlSource().match(/<symbol id="i-activity" /g) ?? []).length).toBe(1);
  });

  test("the requests: numbered, a late answer neither shown nor kept over a newer one, one at a time unless the one on its way is stale", () => {
    const load = fnBody(app, "loadRunning");
    for (const s of [
      'const seq = ++rnSeq;', "me.asked = seq;", 'await api("/api/running")',
      "if (view) rnKept = runningTake(rnKept, seq, { view, offset: view.now ? view.now - Date.now() : 0 });",
      "if (rn !== me || me.asked !== seq) return;", "if (me.inflight && Date.now() - me.inflight < RN_STALE_MS) { me.again = true; return; }",
      "if (document.hidden) { rnLater(me, RN_IDLE_MS); return; }", "rnLater(me, me.view && me.view.sessions.some((s) => s.busy || s.linked) ? RN_EVERY_MS : RN_IDLE_MS);",
    ]) expect([s, load.includes(s)]).toEqual([s, true]);
    expect(fnBody(app, "rnStop")).toContain("api(`/api/sessions/${encodeURIComponent(id)}/abort`, { method: \"POST\" })");
    expect(frag).toMatch(/const RN_EVERY_MS = 5000, RN_IDLE_MS = 15000, RN_STALE_MS = 15000;/);
    // server strings as text only; no inline styles (the pins' places are data-x)
    expect(frag).not.toMatch(/\.style\b|style=|setProperty|innerHTML|insertAdjacentHTML|fillMarkdown|adoptedStyleSheets|CSSStyleSheet/);
  });

  test("the rn.* texts in every language (the same keys); CSS: the 101 data-x steps, one column on a phone, 44 px on touch", () => {
    const keys = (loc: string) => Object.keys((globalThis as any).PiaynLocales[loc] ?? {}).filter((k) => k.startsWith("rn.")).sort();
    const en = keys("en");
    expect(en.length).toBeGreaterThan(30);
    for (const loc of ["ko", "ja", "zh-CN"]) expect([loc, keys(loc)]).toEqual([loc, en]);
    const used = [...frag.matchAll(/t\("(rn\.[\w.]+)"/g)].map((m) => m[1]);
    expect(used.filter((k) => !en.includes(k))).toEqual([]);
    // (Stage 5.6c, D291) the "No progress" pill says what the Priority view says (one text, lib.d/priority.js), no words of its own
    expect(frag).toContain('if (r.stalled || r.stalledAgents.length) pill("stalled", t("rn.stalled")).title = window.PiaynLib.priorityStalledText(r);');
    expect([en.includes("rn.stalledSince"), en.includes("rn.stalledAgents")]).toEqual([false, false]);
    const css = cssSource();
    for (const n of [0, 37, 100]) expect(css).toContain(`.rn-tl [data-x="${n}"]{ left:${n}%; }`);
    expect(css.match(/\.rn-tl \[data-x="\d+"\]\{ left:\d+%; \}/g)?.length).toBe(101);
    expect(css).toMatch(/@media \(max-width: 699px\)\{[^]*\.rn-row\{ grid-template-columns:minmax\(0, 1fr\);/);
    expect(css).toMatch(/@media \(pointer: coarse\)\{\n  \.rn-stop\{ min-height:44px;/);
  });
});
