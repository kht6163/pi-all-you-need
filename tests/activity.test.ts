// Sidebar row status, tab title and favicon (Stage 2.5c): src/activity.ts (busyConversations over a task graph,
// SessionActivity's busy set / endedAt / coalesced pushes), the lib.js helpers (seen marks with a Map-backed and a
// throwing Storage, rowStatus, applyActivity, activityCounts, tabTitle, faviconFor), the texts in every language, source
// checks of app.js / index.html / app.css, and over HTTP: GET /api/sessions rows carry busy while a session works and
// endedAt after, with the server's `now`; an open session stream gets `event: sessions` for another session's start and
// end, and so does the list's own feed (GET /api/sessions/events, no session open); the favicon variants are served. Servers run with PIAYN_STUB=1 on 127.0.0.1 (random port) with a temp
// PIAYN_HOME and HOME. Run:
//   bun test tests/activity.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { busyConversations, ENDED_FIRST, ENDED_KEEP, PUSH_DELAY_MS, SessionActivity } from "../src/activity.ts";
import { I18N_LOCALES } from "../src/static.ts";
import { cleanEnv, ROOT, tmpHome } from "./helpers/env.ts";
import { MemStorage } from "./helpers/fakedom.ts";
import { sseEvents } from "./helpers/http.ts";
import { poll } from "./helpers/poll.ts";
import { startServer, type Srv } from "./helpers/server.ts";
import { cssSource, hookFns, htmlSource, loadLib, sseFns, sessionsSource } from "./helpers/source.ts";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("./helpers/i18n.ts");
const UI = loadLib();
const LOCALES = (globalThis as any).PiaynLocales;

cleanEnv();

const ROOT = join(import.meta.dir, "..");
const tmp = tmpHome("piayn-activity-");
const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });

const throwing = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("quota"); }, removeItem() { throw new Error("blocked"); }, get length() { throw new Error("blocked"); }, key() { throw new Error("blocked"); } };

const node = (conversationId: number, o: Record<string, unknown> = {}) => ({ id: "x", kind: "generation", conversationId, background: false, abortRequested: false, state: { status: "running", phase: "" }, conversations: [], ...o });
const graph = (...nodes: any[]) => ({ tasks: Object.fromEntries(nodes.map((n, i) => [String(i + 1), n])) });

describe("activity.ts", () => {
  test("busyConversations: non-background tasks' conversations, without the ones a task owns (subagents)", () => {
    expect([...busyConversations(undefined)]).toEqual([]);
    expect([...busyConversations({ tasks: {} })]).toEqual([]);
    const g = graph(node(5), node(5, { kind: "tool" }), node(7, { background: true }), node(9, { conversations: [11] }), node(11));
    expect([...busyConversations(g)].sort()).toEqual(["5", "9"]);
  });
  test("SessionActivity: busy while a task lives, endedAt when it left, coalesced pushes, snapshot and cap", async () => {
    let clock = 1000;
    const a = new SessionActivity(() => clock);
    let listener: (() => void) | undefined, disposed = false;
    const st: any = { value: graph(node(3)), subscribe: (fn: () => void) => { listener = fn; return () => { listener = undefined; }; }, dispose: () => { disposed = true; } };
    a.follow(st); // a run resumed at start counts at once
    expect(a.field("3")).toEqual({ busy: true, startedAt: 1000 });
    const events: any[] = [];
    a.onChange((e) => events.push(e));
    st.value = graph(node(3), node(3, { kind: "tool" }));
    listener!(); // same set: nothing to push
    clock = 2000;
    st.value = graph(node(4));
    listener!();
    st.value = graph(node(4), node(6));
    listener!();
    expect(a.field("3")).toEqual({ endedAt: 2000 });
    expect(a.field("4")).toEqual({ busy: true, startedAt: 2000 });
    expect(a.field("8")).toEqual({});
    expect(a.busyIds()).toEqual(a.snapshot().busy); // (Stage 11.4o) only the ids
    expect(a.busyIds()).toEqual(["4", "6"]);
    await Bun.sleep(PUSH_DELAY_MS + 50);
    expect(events).toEqual([{ busy: ["4", "6"], started: { "4": 2000, "6": 2000 }, ended: { "3": 2000 }, now: 2000 }]); // two changes, one push
    clock = 3000;
    st.value = graph();
    listener!();
    await Bun.sleep(PUSH_DELAY_MS + 50);
    expect(events[1]).toEqual({ busy: [], ended: { "4": 3000, "6": 3000 }, now: 3000 }); // only what ended since
    expect(a.snapshot()).toEqual({ busy: [], ended: { "3": 2000, "4": 3000, "6": 3000 }, now: 3000 });
    // the cap: the oldest endedAt goes first; a stream's first event carries the most recent ENDED_FIRST
    for (let i = 0; i < ENDED_KEEP + 5; i++) { st.value = graph(node(100 + i)); listener!(); }
    st.value = graph(); listener!();
    expect(a.field("3")).toEqual({});
    expect(Object.keys(a.snapshot().ended).length).toBe(ENDED_FIRST);
    expect(a.snapshot().ended[String(100 + ENDED_KEEP + 4)]).toBe(3000);
    a.close();
    expect([listener, disposed]).toEqual([undefined, true]);
  });

  test("(10.0e) since when a session works (a resumed run from its task's start), its changed lines, the plan's step now", async () => {
    let clock = 1000;
    const a = new SessionActivity(() => clock);
    let listener: (() => void) | undefined;
    const st: any = { value: graph(node(3, { id: 7 })), subscribe: (fn: () => void) => { listener = fn; return () => {}; } };
    const asked: unknown[] = [];
    a.follow(st, async (task) => { asked.push(task); return 400; }); // a run resumed at start: its task began at 400
    expect(a.field("3")).toEqual({ busy: true, startedAt: 1000 });
    await Bun.sleep(0);
    expect([asked, a.field("3")]).toEqual([[7], { busy: true, startedAt: 400 }]);
    const events: any[] = [];
    a.onChange((e) => events.push(e));
    clock = 2000;
    st.value = graph(node(3), node(4)); listener!();
    a.setDiff("3", [74, 25]);
    a.setDiff("9", [1, 0]);
    a.setProgress("3", { done: 1, total: 3, now: "lint" });
    await Bun.sleep(PUSH_DELAY_MS + 50);
    expect(events).toEqual([{ busy: ["3", "4"], started: { "3": 400, "4": 2000 }, diff: { "3": [74, 25], "9": [1, 0] }, ended: {}, now: 2000, progress: { "3": [1, 3, 0, "lint"] } }]);
    expect(a.field("4")).toEqual({ busy: true, startedAt: 2000 });
    expect(a.field("9")).toEqual({ diff: [1, 0] });
    // the same lines again: nothing to push; a session that stops: no start, its lines kept; unknown lines: [0, 0] once
    a.setDiff("3", [74, 25]);
    clock = 3000;
    st.value = graph(node(4)); listener!();
    a.setDiff("9", undefined);
    await Bun.sleep(PUSH_DELAY_MS + 50);
    expect(events[1]).toEqual({ busy: ["4"], started: { "4": 2000 }, diff: { "9": [0, 0] }, ended: { "3": 3000 }, now: 3000, progress: { "3": [1, 3, 0, "lint"] } });
    expect([a.field("3"), a.hasDiff("3"), a.hasDiff("9")]).toEqual([{ diff: [74, 25], endedAt: 3000 }, true, false]);
    expect(a.snapshot()).toMatchObject({ started: { "4": 2000 }, diff: { "3": [74, 25] } });
    a.close();
  });

  test("(5.0j) stalled sessions: their own row and a parent's for its subagents, in every event; gone at once when one stops working", async () => {
    const a = new SessionActivity(() => 1000);
    let listener: (() => void) | undefined;
    const st: any = { value: graph(node(3), node(4), node(5)), subscribe: (fn: () => void) => { listener = fn; return () => {}; } };
    a.follow(st);
    const events: any[] = [];
    a.onChange((e) => events.push(e));
    // 3 a team member (its own row), 4 and 5 subagents of 9; 7 does not work: left out
    a.setStalled([{ id: "3", since: 100 }, { id: "4", since: 200, parent: "9", name: "kid" }, { id: "5", since: 300, parent: "9", name: "other" }, { id: "7", since: 1 }]);
    expect([a.field("3"), a.field("4").stalled, a.field("9")]).toEqual([{ busy: true, startedAt: 1000, stalled: 100 }, 200, { stalledAgents: ["kid", "other"] }]);
    await Bun.sleep(PUSH_DELAY_MS + 50);
    expect(events.at(-1)).toMatchObject({ stalled: { "3": 100, "4": 200, "5": 300 }, stalledAgents: { "9": ["kid", "other"] } });
    expect(a.snapshot()).toMatchObject({ stalled: { "3": 100, "4": 200, "5": 300 } });
    // the same set again: nothing pushed
    const n = events.length;
    a.setStalled([{ id: "5", since: 300, parent: "9", name: "other" }, { id: "3", since: 100 }, { id: "4", since: 200, parent: "9", name: "kid" }]);
    await Bun.sleep(PUSH_DELAY_MS + 50);
    expect(events.length).toBe(n);
    // 4 stops working: no longer stalled, at once (not at the watch's next look)
    st.value = graph(node(3), node(5));
    listener!();
    expect([a.field("4").stalled, a.field("9")]).toEqual([undefined, { stalledAgents: ["other"] }]);
    await Bun.sleep(PUSH_DELAY_MS + 50);
    expect(events.at(-1)).toMatchObject({ stalled: { "3": 100, "5": 300 }, stalledAgents: { "9": ["other"] } });
    a.setStalled([]);
    await Bun.sleep(PUSH_DELAY_MS + 50);
    expect([events.at(-1).stalled, events.at(-1).stalledAgents, a.field("3")]).toEqual([undefined, undefined, { busy: true, startedAt: 1000 }]);
    a.close();
  });

  // (Stage 10.9j, D546) a look from one device at a run's end, shared with the person's other devices
  test("(10.9j) seen: a look at a run's end kept beside it (the larger wins, never past the end), in the row, the snapshot and the next event; forgotten", async () => {
    let clock = 1000;
    const a = new SessionActivity(() => clock);
    let listener: (() => void) | undefined;
    const st: any = { value: graph(node(3)), subscribe: (fn: () => void) => { listener = fn; return () => {}; } };
    a.follow(st);
    const events: any[] = [];
    a.onChange((e) => events.push(e));
    expect(a.setSeen("3", 500)).toBe(false); // no run of it ended in this process: nothing to have seen
    clock = 2000;
    st.value = graph();
    listener!();
    expect(a.setSeen("3", 1500)).toBe(true);
    expect(a.setSeen("3", 1200)).toBe(false); // an older look does not move it back
    expect(a.setSeen("3", 9e12)).toBe(true); // past the run's end: cut to it (a later run stays new)
    expect(a.setSeen("3", 2000)).toBe(false);
    expect(a.setSeen("4", 2000)).toBe(false);
    expect(a.field("3")).toEqual({ endedAt: 2000, seenAt: 2000 });
    await Bun.sleep(PUSH_DELAY_MS + 50);
    expect(events.map((e) => e.seen)).toEqual([{ "3": 2000 }]); // (one coalesced push with the run's end)
    expect(a.snapshot().seen).toEqual({ "3": 2000 });
    a.setLimited(["9"]);
    await Bun.sleep(PUSH_DELAY_MS + 50);
    expect(events.at(-1)).not.toHaveProperty("seen"); // only the looks that changed
    // a later run: new again until looked at
    clock = 3000;
    st.value = graph(node(3));
    listener!();
    st.value = graph();
    listener!();
    expect(a.field("3")).toEqual({ endedAt: 3000, seenAt: 2000 });
    a.forgetSeen("3"); // (the session deleted)
    expect([a.field("3"), a.snapshot()]).toEqual([{ endedAt: 3000 }, expect.not.objectContaining({ seen: expect.anything() })]);
    a.close();
  });

  // (Stage 5.3h) a list asks field() once per row: the parents' stalled subagents are gathered once per change, not per row
  test("stalled subagents by parent: gathered once for many rows, again after a change", () => {
    const a = new SessionActivity(() => 1000);
    let listener: (() => void) | undefined;
    const st: any = { value: graph(node(4), node(5), node(6)), subscribe: (fn: () => void) => { listener = fn; return () => {}; } };
    a.follow(st);
    a.setStalled([{ id: "4", since: 200, parent: "9", name: "kid" }, { id: "5", since: 300, parent: "9", name: "other" }, { id: "6", since: 400, parent: "8", name: "lone" }]);
    let walks = 0;
    const stalled: Map<string, unknown> = (a as any).stalled, values = stalled.values.bind(stalled);
    stalled.values = () => { walks++; return values(); };
    const rows = Array.from({ length: 200 }, (_, i) => a.field(String(i)));
    expect([walks, rows[9], rows[8], rows[7]]).toEqual([1, { stalledAgents: ["kid", "other"] }, { stalledAgents: ["lone"] }, {}]); // (was 200)
    rows[9]!.stalledAgents!.push("changed by a caller"); // a row's list is its own
    expect(a.field("9").stalledAgents).toEqual(["kid", "other"]);
    // 6 stops working: gathered again, without it
    st.value = graph(node(4), node(5));
    listener!();
    expect([a.field("8"), a.field("9").stalledAgents, walks]).toEqual([{}, ["kid", "other"], 2]);
    a.close();
  });
});

describe("row status helpers (lib.js)", () => {
  test("seen marks: read, since (stored once), markSeen only moves forward, prune; a refusing Storage never throws", () => {
    const s = new MemStorage();
    expect(UI.seenSince(s)).toBe(null);
    expect(UI.seenSince(s, 500)).toBe(500);
    expect(UI.seenSince(s, 900)).toBe(500); // the first one stays
    const seen = UI.readSeen(s);
    expect(seen).toEqual({});
    expect(UI.markSeen(s, seen, "7", 1200)).toBe(true);
    expect(UI.markSeen(s, seen, "7", 1100)).toBe(false); // an older end does not move it back
    s.setItem("piayn.seen.7", "1500"); // another tab looked later
    expect(UI.markSeen(s, seen, "7", 1300)).toBe(true);
    expect(seen["7"]).toBe(1500);
    expect(UI.markSeen(s, seen, "", 1)).toBe(false);
    expect(UI.markSeen(s, seen, "8", undefined)).toBe(false);
    UI.markSeen(s, seen, "9", 10);
    s.setItem("piayn.seen.bad", "x");
    expect(UI.readSeen(s)).toEqual({ "7": 1500, "9": 10 });
    expect(UI.pruneSeen(s, ["7", null])).toBe(2);
    expect([...s.m.keys()].sort()).toEqual(["piayn.seen.7", "piayn.seenSince"]);
    expect(UI.readSeen(throwing)).toEqual({});
    expect(UI.seenSince(throwing)).toBe(null);
    expect(UI.seenSince(throwing, 42)).toBe(42); // known for this page, not stored
    const mem: any = {};
    expect(UI.markSeen(throwing, mem, "1", 5)).toBe(true);
    expect(mem).toEqual({ "1": 5 });
    expect(UI.pruneSeen(throwing, [])).toBe(0);
    expect(UI.readSeen(null)).toEqual({});
  });
  test("rowStatus: busy first; unread when the run ended after both since and the seen mark", () => {
    expect(UI.rowStatus({ id: "1", busy: true, endedAt: 50 }, {}, 0)).toBe("busy");
    expect(UI.rowStatus({ id: "1", endedAt: 50 }, {}, 10)).toBe("unread");
    expect(UI.rowStatus({ id: "1", endedAt: 50 }, { "1": 50 }, 10)).toBe("");
    expect(UI.rowStatus({ id: "1", endedAt: 50 }, {}, 60)).toBe(""); // ended before this browser first asked
    expect(UI.rowStatus({ id: "1", endedAt: 50 }, {}, null)).toBe(""); // since unknown: nothing unread
    expect(UI.rowStatus({ id: "1" }, {}, 0)).toBe("");
    expect(UI.rowStatus(undefined, {}, 0)).toBe("");
  });
  test("(10.9j, D546) rowStatus counts a look from another device (row.seenAt); applyActivity raises it, never lowers it; a hand mark stays this browser's", () => {
    const row: any = { id: "1", endedAt: 100 };
    expect(UI.rowStatus(row, {}, 50, new Set())).toBe("unread");
    expect(UI.applyActivity([row], { busy: [], ended: {}, seen: { "1": 100, "2": 7 } }).changed).toBe(true);
    expect(row).toEqual({ id: "1", endedAt: 100, seenAt: 100 });
    expect(UI.rowStatus(row, {}, 50, new Set())).toBe("");
    expect(UI.rowStatus(row, {}, 50, new Set(["1"]))).toBe("unread");
    expect(UI.applyActivity([row], { busy: [], ended: {}, seen: { "1": 90 } }).changed).toBe(false);
    expect(UI.applyActivity([row], { busy: [], ended: {}, seen: { "1": "200" } }).changed).toBe(false);
    expect(row.seenAt).toBe(100);
    UI.applyActivity([row], { busy: [], ended: { "1": 300 } });
    expect(UI.rowStatus(row, {}, 50, new Set())).toBe("unread"); // a later run is new again
  });
  test("applyActivity: patches every list's row, reports ids no row holds", () => {
    const a = { id: "1" }, a2 = { id: "1" }, b: any = { id: "2", busy: true }, c: any = { id: "3", endedAt: 90 };
    const r = UI.applyActivity([a, a2, b, c], { busy: ["1", "5"], ended: { "2": 100, "3": 80 } });
    expect(r).toEqual({ changed: true, unknown: ["5"] });
    expect([a, a2, b, c]).toEqual([{ id: "1", busy: true }, { id: "1", busy: true }, { id: "2", endedAt: 100 }, { id: "3", endedAt: 90 }]);
    expect(UI.applyActivity([a], { busy: ["1"], ended: {} })).toEqual({ changed: false, unknown: [] });
    expect(UI.applyActivity([a], null)).toEqual({ changed: true, unknown: [] });
    expect(a).toEqual({ id: "1" });
    // (10.0e) a working row's start (gone when it stops), changed lines only where named ([0, 0] or bad: none)
    const w: any = { id: "1" }, x: any = { id: "2", diff: [5, 5] }, y: any = { id: "3", diff: [1, 1] };
    expect(UI.applyActivity([w, x, y], { busy: ["1"], started: { "1": 70, "2": 9 }, diff: { "1": [3, 4], "2": [0, 0], "9": [1, 1] }, ended: {} }).changed).toBe(true);
    expect([w, x, y]).toEqual([{ id: "1", busy: true, startedAt: 70, diff: [3, 4] }, { id: "2" }, { id: "3", diff: [1, 1] }]);
    expect(UI.applyActivity([w], { busy: ["1"], started: { "1": 70 }, ended: {} }).changed).toBe(false);
    UI.applyActivity([w], { busy: [], diff: { "1": ["x", 1] }, ended: {} });
    expect(w).toEqual({ id: "1" });
  });
  test("(10.0e) progressRow: the step now with the steps (cut to NOW_SHOWN), not a blocked one; the rows take it from an event", async () => {
    const { progressRow, NOW_SHOWN, stepText } = await import("../src/progress.ts");
    const steps = [{ text: "a", state: "done" }, { text: "x".repeat(200), state: "open" }] as any;
    expect(progressRow({ done: 1, total: 2, blocked: 0, steps })).toEqual({ done: 1, total: 2, now: stepText("x".repeat(200), NOW_SHOWN) });
    expect(stepText("x".repeat(200), NOW_SHOWN).length).toBeLessThanOrEqual(NOW_SHOWN);
    expect(progressRow({ done: 1, total: 2, blocked: 1, steps: [steps[0], { text: "b", state: "blocked" }] })).toEqual({ done: 1, total: 2, blocked: 1 });
    expect(progressRow({ done: 1, total: 2, blocked: 0 })).toEqual({ done: 1, total: 2 });
    const r: any = { id: "1" };
    expect([...UI.applyProgress([r], { progress: { "1": [1, 3, 0, "lint"] } })]).toEqual(["1"]);
    expect(r.progress).toEqual({ done: 1, total: 3, now: "lint" });
    UI.applyProgress([r], { progress: { "1": [1, 3, 0] } });
    expect(r.progress).toEqual({ done: 1, total: 3 });
  });
  test("activityCounts, tabTitle, faviconFor", () => {
    const rows = [{ id: "1", busy: true }, { id: "1", busy: true }, { id: "2", endedAt: 50 }, { id: "3", endedAt: 50 }, { id: "4" }];
    const c = UI.activityCounts(rows, { "3": 50 }, 0);
    expect(c).toEqual({ working: 1, unread: 1, asking: 0 });
    expect(UI.tabTitle("Fix the build", c)).toBe("(1) ● Fix the build");
    expect(UI.tabTitle("", { working: 2, unread: 0 })).toBe("● piayn");
    expect(UI.tabTitle("", { working: 0, unread: 3 })).toBe("(3) piayn");
    expect(UI.tabTitle("x", undefined)).toBe("x");
    expect(UI.faviconFor(c)).toBe("/favicon-unread.svg");
    expect(UI.faviconFor({ working: 1, unread: 0 })).toBe("/favicon-busy.svg");
    expect(UI.faviconFor({ working: 0, unread: 0 })).toBe("/favicon.svg");
    // (Stage 4.6e, D216) a session whose linked sessions work: working (its unread answer unread too; tests/priority.test.ts)
    expect(UI.activityCounts([{ id: "4", linkedBusy: true }, { id: "3", endedAt: 50, linkedBusy: true }], { "3": 50 }, 0)).toEqual({ working: 2, unread: 0, asking: 0 });
    // (Stage 4.1d) a session whose run waits on an Ask card: "asking" before busy, counted apart, "? " and the dot
    expect(UI.rowStatus({ id: "1", busy: true, asking: true }, {}, 0)).toBe("asking");
    const k = UI.activityCounts([{ id: "1", busy: true, asking: true }, { id: "2", busy: true }], {}, 0);
    expect(k).toEqual({ working: 1, unread: 0, asking: 1 });
    expect(UI.tabTitle("x", k)).toBe("? ● x");
    expect(UI.faviconFor(k)).toBe("/favicon-unread.svg");
    const r: any = { id: "1", busy: true };
    expect(UI.applyActivity([r], { busy: ["1"], ended: {}, asking: ["1"] }).changed).toBe(true);
    expect(r.asking).toBe(true);
    UI.applyActivity([r], { busy: ["1"], ended: {} });
    expect(r.asking).toBeUndefined();
  });
  test("every language has the row status texts", () => {
    for (const l of I18N_LOCALES) for (const k of ["sessions.working", "sessions.unread"]) expect([l, k, typeof LOCALES[l][k] === "string" && LOCALES[l][k].length > 0]).toEqual([l, k, true]);
  });
  test("source checks: the stream's sessions event, the row mark, the favicon link, the CSS", () => {
    const html = htmlSource();
    const css = cssSource();
    // (Stage 8.9b, D439) the sessions event on both streams: tests/web-sse.test.ts "the page's handlers: sessions, …";
    // onActivity's run: tests/web-page-sessions.test.ts "onActivity: the server's clock, the rows' busy marks …"
    // (Stage 4.3b: rowStatus, linked sessions too; the row: React since Stage 8.5d, drawn in tests/web-sidebar.test.tsx)
    expect(readFileSync(join(ROOT, "web/features/sidebar/List.tsx"), "utf8")).toContain('const mark = rowMark(s, l.seen, l.since, l.marked) || ""');
    // (the row's own state at 90, the tab shown again: web/features/sidebar since Stage 8.5f, tests/web-sidebar.test.tsx)
    const side = readFileSync(join(ROOT, "web/features/sidebar/index.ts"), "utf8");
    expect(side).toContain("onState(90, syncOwnRow);");
    expect(side).toContain('document.addEventListener("visibilitychange", () => { if (!document.hidden) syncRowStates(); });');
    expect(readFileSync(join(ROOT, "web/features/sidebar/marks.ts"), "utf8")).toContain('if (!sid || document.hidden || stores().ui.getState().page === "settings") return false;'); // a hidden tab (or settings over the session) never marks seen
    // leaving settings takes the mark the covered session missed (Stage 8.9b: run in tests/web-settings.test.tsx "closing: … the rows' marks seen …")
    // no session open: the list's own feed carries the events; it closes when a session stream opens or the app hides
    // (Stage 8.5c: the SSE hub's syncList, tests/web-sse.test.ts: opened with no session stream, closed when one opens)
    expect(sessionsSource()).toContain("if (!current()) head().hub.syncList();"); // (Stage 8.8j: web/core/page/sessions.ts refreshSessions)
    expect(readFileSync(join(ROOT, "web", "features", "frame", "login.ts"), "utf8")).toMatch(/if \(app\) app\.hidden = true;\n  page\.syncList\(\);/); // (after hiding: else it would reopen; showLogin: web/features/frame since Stage 8.7i)
    expect(html).toContain('<link rel="icon" id="favicon" href="/favicon.svg" type="image/svg+xml">');
    // (Stage 10.0a, D468) the row says it in words and the unread dot; the .s-state carries it for a screen reader
    expect(css).toContain("#sessions .s-state{ position:absolute;");
    expect(css).toContain(".s-line > .unread{");
  });
});

const SERVER_ENV = { HOME: testHome };

describe("busy / endedAt over HTTP and the sessions event", () => {
  const home = join(tmp, "home1");
  let s: Srv;
  const J = () => ({ "content-type": "application/json", origin: s.base });
  const list = async () => (await (await fetch(`${s.base}/api/sessions`)).json()) as any;
  let pid = "";
  const session = async () => {
    if (!pid) {
      const P = join(tmp, "proj");
      mkdirSync(P, { recursive: true });
      const p = await (await fetch(`${s.base}/api/projects`, { method: "POST", headers: J(), body: JSON.stringify({ path: P }) })).json() as any;
      pid = p.project?.id ?? p.id;
    }
    const r = await (await fetch(`${s.base}/api/sessions`, { method: "POST", headers: J(), body: JSON.stringify({ projectId: pid }) })).json() as any;
    return String(r.id);
  };
  /** The `sessions` events of a session's stream (or, id null, the list's own feed), each passed to `each`, until the signal aborts. */
  const sessionEvents = (id: string | null, signal: AbortSignal, each: (x: any) => void) =>
    sseEvents(id === null ? `${s.base}/api/sessions/events` : `${s.base}/api/sessions/${id}/events`, { signal, each: (e) => { if (e.event === "sessions") each(JSON.parse(e.data)); } });
  const until = (ok: () => boolean | Promise<boolean>, ms = 15000) => poll("the condition", ok, { ms, every: 50 });

  beforeAll(async () => { s = await startServer({ home, env: SERVER_ENV }); }, 40000);

  test("a run elsewhere: busy in the list and an event on the open stream; endedAt after", async () => {
    const a = await session(), b = await session();
    const l0 = await list();
    expect(typeof l0.now).toBe("number");
    expect(Math.abs(l0.now - Date.now())).toBeLessThan(5000);
    expect(l0.sessions.find((x: any) => x.id === b)).not.toHaveProperty("busy");
    expect(l0.sessions.find((x: any) => x.id === b)).not.toHaveProperty("endedAt");
    const ac = new AbortController(), got: any[] = [];
    const reading = sessionEvents(a, ac.signal, (x) => got.push(x));
    expect(await until(() => got.length > 0)).toBe(true); // the stream's first event: the current activity
    expect(got[0]).toMatchObject({ busy: [] });
    const t0 = Date.now();
    const r = await fetch(`${s.base}/api/sessions/${b}/messages`, { method: "POST", headers: J(), body: JSON.stringify({ text: "STUB_BASH:sleep 2" }) });
    expect(r.status).toBeLessThan(300);
    expect(await until(() => got.some((x) => x.busy.includes(b)))).toBe(true);
    expect((await list()).sessions.find((x: any) => x.id === b)).toMatchObject({ busy: true });
    // (10.0e) since when: in the row and in every event while it works (the server's clock)
    const since = (await list()).sessions.find((x: any) => x.id === b).startedAt;
    expect(since).toBeGreaterThanOrEqual(t0 - 1000);
    expect(got.find((x) => x.busy.includes(b)).started[b]).toBe(since);
    expect(await until(() => got.some((x) => typeof x.ended[b] === "number"))).toBe(true);
    const ev = got.find((x) => typeof x.ended[b] === "number");
    expect(ev.busy).not.toContain(b);
    expect(ev.ended[b]).toBeGreaterThanOrEqual(t0);
    const row = (await list()).sessions.find((x: any) => x.id === b);
    expect(row).not.toHaveProperty("busy");
    expect(row.endedAt).toBe(ev.ended[b]);
    expect((await list()).sessions.find((x: any) => x.id === a)).not.toHaveProperty("endedAt"); // the idle one never ran
    // a stream opened afterwards starts with the recent endedAt
    const ac2 = new AbortController(), got2: any[] = [];
    const reading2 = sessionEvents(a, ac2.signal, (x) => got2.push(x));
    expect(await until(() => got2.length > 0)).toBe(true);
    expect(got2[0].ended[b]).toBe(ev.ended[b]);
    // a rename answers the row with its status
    const rn = await (await fetch(`${s.base}/api/sessions/${b}/rename`, { method: "POST", headers: J(), body: JSON.stringify({ title: "renamed" }) })).json() as any;
    expect(rn.session.endedAt).toBe(ev.ended[b]);
    ac.abort(); ac2.abort();
    await reading; await reading2;
  }, 40000);

  test("no session open: GET /api/sessions/events sends the snapshot, then a run's start and end", async () => {
    const b = await session();
    const head = await fetch(`${s.base}/api/sessions/events`);
    expect([head.status, head.headers.get("content-type")]).toEqual([200, "text/event-stream; charset=utf-8"]);
    await head.body?.cancel();
    const ac = new AbortController(), got: any[] = [];
    const reading = sessionEvents(null, ac.signal, (x) => got.push(x));
    expect(await until(() => got.length > 0)).toBe(true);
    expect(got[0]).toMatchObject({ busy: [] });
    expect(typeof got[0].now).toBe("number");
    const r = await fetch(`${s.base}/api/sessions/${b}/messages`, { method: "POST", headers: J(), body: JSON.stringify({ text: "STUB_BASH:sleep 1" }) });
    expect(r.status).toBeLessThan(300);
    expect(await until(() => got.some((x) => x.busy.includes(b)))).toBe(true);
    expect(await until(() => got.some((x) => typeof x.ended[b] === "number"))).toBe(true);
    ac.abort();
    await reading;
    expect((await fetch(`${s.base}/api/sessions/events`, { method: "POST", headers: J() })).status).not.toBe(200);
  }, 40000);

  test("(10.9j, D546) POST /seen: a look at a run's end goes to every stream and the rows; the body checked; another session's id refused; forgotten on delete", async () => {
    const b = await session();
    const ac = new AbortController(), got: any[] = [];
    const reading = sessionEvents(null, ac.signal, (x) => got.push(x));
    expect(await until(() => got.length > 0)).toBe(true);
    const seen = (id: string, body: unknown, method = "POST") => fetch(`${s.base}/api/sessions/${id}/seen`, { method, headers: J(), ...(method === "POST" ? { body: typeof body === "string" ? body : JSON.stringify(body) } : {}) });
    const r0 = await seen(b, { at: 5 }); // no run of it ended yet: nothing kept
    expect([r0.status, await r0.json()]).toEqual([200, { ok: true, seenAt: null }]);
    expect((await fetch(`${s.base}/api/sessions/${b}/messages`, { method: "POST", headers: J(), body: JSON.stringify({ text: "STUB_BASH:true" }) })).status).toBeLessThan(300);
    expect(await until(() => got.some((x) => typeof x.ended[b] === "number"))).toBe(true);
    const ended = got.find((x) => typeof x.ended[b] === "number").ended[b];
    const r1 = await seen(b, { at: ended });
    expect([r1.status, await r1.json()]).toEqual([200, { ok: true, seenAt: ended }]);
    expect(await until(() => got.some((x) => x.seen?.[b] === ended))).toBe(true);
    expect((await list()).sessions.find((x: any) => x.id === b)).toMatchObject({ endedAt: ended, seenAt: ended });
    expect(await (await seen(b, { at: ended + 1e9 })).json()).toEqual({ ok: true, seenAt: ended }); // never past the run's end
    for (const bad of [{}, { at: "1" }, { at: -1 }, { at: 1.5 }, { at: 1, x: 2 }, [1], "nope"]) {
      const r = await seen(b, bad);
      expect([JSON.stringify(bad), r.status, ((await r.json()) as any).code]).toEqual([JSON.stringify(bad), 400, expect.stringMatching(/^bad_seen$|^bad_json_body$/)]);
    }
    expect((await seen(b, JSON.stringify({ at: 1, pad: "x".repeat(300) }))).status).toBe(413);
    expect((await seen(b, null, "GET")).status).toBe(405);
    expect((await seen("987654", { at: 1 })).status).toBe(404); // no such session
    // a stream opened afterwards starts with it; once the session is deleted it is gone
    const first = async () => { const c = new AbortController(), g: any[] = []; const rd = sessionEvents(null, c.signal, (x) => g.push(x)); await until(() => g.length > 0); c.abort(); await rd; return g[0]; };
    expect((await first()).seen?.[b]).toBe(ended);
    expect((await fetch(`${s.base}/api/sessions/${b}/delete`, { method: "POST", headers: J(), body: "{}" })).status).toBe(200);
    expect(await until(async () => (await first()).seen?.[b] === undefined)).toBe(true);
    ac.abort();
    await reading;
  }, 40000);

  test("the favicon variants are served", async () => {
    for (const n of ["favicon.svg", "favicon-busy.svg", "favicon-unread.svg"]) {
      const r = await fetch(`${s.base}/${n}`);
      expect([n, r.status, r.headers.get("content-type")]).toEqual([n, 200, "image/svg+xml"]);
      expect(await r.text()).toContain("<svg");
    }
  });

  afterAll(async () => { await s?.stop(); });
});
