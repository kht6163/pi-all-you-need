// The chat's cards and lines as React (Stage 8.6h; was public/app.d/progress.js, plan.js, the chat half of limits.js and
// mcp.js's tool card — their source pins in tests/ui-progress, ui-plan, ui-goals, ui-mcp and run-failure went here):
//   - the work chip (Stage 5.2d, D274; 5.6i, D292): the progress and the goal in one pill, its label, its popover (the
//     steps, Hide, the goal's part: Change… / Drop / Set a goal…), Esc; a row's "3/7"; the progress tool's card line;
//     the rows' numbers from the open session's state and the `sessions` event kept as row patches (5.9c, D324);
//   - plan mode (Stage 2.5f; 5.6i): the chip turns it on and off, the bar (on, ready: Approve / Keep planning, the goal
//     row with the project's last goal), the session menu's Plan mode (90) and Goal (100), the goal editor's POST;
//   - a limit's waiting line in the working row (Stage 3.9u, D179; 4.7l): its words, Retry now, Stop, the row's mark,
//     the long wait's notice;
//   - a session's MCP tool card (Stage 3.7i, D142): the server icon, the tool's name, the badge after it, text only.
// The browser flows: tests/e2e.d/progress.ts, limits.ts, mcp.ts. Run: bun test tests/web-cards.test.tsx
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { setPage } from "../web/core/page-ref.ts";
import { webEnv } from "./helpers/web.ts";

const W = await webEnv();
const { act, fireEvent } = W;
const g = globalThis as any;
const App = W.lib.hookRegistry(["state", "sessionClose", "sessionMenu", "headMenu", "toolCard"]);
const rec = { notices: [] as string[], drawn: 0, synced: 0, stopped: 0, ctx: [] as any[], sse: {} as Record<string, (e: { data: unknown }) => void>, overlays: {} as Record<string, () => void>, refreshed: 0, cleared: 0 };
const stack = new Map<string, () => void>();
setPage({
  on: App.on, handlers: (n: string) => App.handlers(n), notice: (m: () => string) => rec.notices.push(typeof m === "function" ? m() : m),
  onSse: (event: string, fn: (e: { data: unknown }) => void) => { rec.sse[event] = fn; }, overlay: (name: string, o: { close: () => void }) => { rec.overlays[name] = o.close; },
  renderSessions: () => { rec.drawn++; }, syncRowStates: () => { rec.synced++; }, refreshSessions: async () => { rec.refreshed++; }, stop: () => { rec.stopped++; },
  uuid: () => "u-1", currentProjectId: () => "p1", clearNotice: () => { rec.cleared++; }, closeOverlays: () => {}, sessionName: () => "S",
  openCtxDialog: (o: any) => rec.ctx.push(o), cxFailed: (e: Error) => () => e.message,
  backStack: { open: (k: string, f: () => void) => stack.set(k, f), close: async (k: string) => { stack.delete(k); }, has: (k: string) => stack.has(k) },
});
const { setApi } = await import("../web/core/api.ts");
const { pageStores, stores } = await import("../web/core/store.ts");
const { pageList } = await import("../web/core/list.ts");
pageList({ api: async () => ({}), storage: () => null } as any);
const { domRoot, domUnmountAll } = await import("../web/core/dom-root.ts");
const slots = await import("../web/core/slots.ts");
await import("../web/features/limits/index.ts");
await import("../web/features/mcp/index.ts");
await import("../web/features/plan/index.ts");
await import("../web/features/progress/index.ts");
const { WorkChip } = await import("../web/features/progress/WorkChip.tsx");
const { progUi } = await import("../web/features/progress/store.ts");
const { PlanBar, PlanChip } = await import("../web/features/plan/Plan.tsx");
const { planUi, planGoal } = await import("../web/features/plan/store.ts");
const { limUi } = await import("../web/features/limits/Line.tsx");
const { setClock } = await import("../web/core/tick.ts");

const calls: [string, string, any][] = [];
let answer: (path: string, body: any) => unknown = () => ({});
const T = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);
const tick = () => act(async () => { for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0)); });
beforeEach(() => {
  act(() => { domUnmountAll(); progUi.setState({ open: false }); planUi.setState({ kept: {}, approving: false }); limUi.setState({ lim: null, busy: false }); });
  document.body.replaceChildren();
  calls.length = 0; rec.notices.length = 0; rec.ctx.length = 0; rec.drawn = rec.synced = rec.stopped = 0;
  answer = () => ({});
  setApi(async (path, init) => { const body = init?.body ? JSON.parse(String(init.body)) : null; calls.push([init?.method ?? "GET", path, body]); const v = answer(path, body); if (v instanceof Error) throw v; return v; });
  localStorage.clear();
});
/** Island `C` drawn now into a new element `tag#id` in the body. */
function host(id: string, C: any, tag = "span") {
  const el = document.createElement(tag);
  el.id = id;
  el.hidden = true;
  document.body.append(el);
  act(() => { domRoot(el, C, { host: el }); });
  return el;
}
const q = (sel: string) => document.querySelector<HTMLElement>(sel)!;

describe("the work chip", () => {
  const set = (state: unknown) => act(() => { stores().session.setState({ sid: "s1", state }); });
  test("the progress and the goal in one pill: its parts, marks and label for each case; hidden without either", () => {
    W.I18N.setLocale("en", { persist: false });
    const wrap = host("goal-chip", WorkChip);
    const chip = () => ({ wrap: !wrap.hidden, prog: !q("#progress-chip-prog").hidden, count: q("#progress-chip-count").textContent, now: q("#progress-chip-now").textContent, nowHidden: q("#progress-chip-now").hidden, goal: !q("#progress-chip-goal").hidden, goalState: q("#progress-chip-goal").dataset.goal, mark: q("#goal-chip-mark").textContent, text: q("#goal-chip-text").textContent });
    set({ progress: { done: 3, total: 7, now: "c", source: "answer", steps: [{ text: "a", state: "done" }] } });
    expect(chip()).toMatchObject({ wrap: true, prog: true, count: "3/7", now: "Now: c", nowHidden: false, goal: false });
    expect(q("#progress-chip").dataset.state).toBe("open");
    set({ progress: { done: 3, total: 7, now: "c", source: "answer", steps: [] }, goal: { command: "bun test", tries: 2, max: 5 } });
    expect(chip()).toMatchObject({ prog: true, count: "3/7", nowHidden: true, goal: true, goalState: "set", mark: "", text: "2/5" });
    expect([q("#progress-chip").title, q("#progress-chip").getAttribute("aria-label")]).toEqual(Array(2).fill("Plan progress: 3/7 · Now: c · Done when bun test: 2 of 5 checks used"));
    set({ goal: { command: "bun test", tries: 0, max: 5 } });
    expect(chip()).toMatchObject({ prog: false, goal: true, goalState: "set", text: "Until: bun test" });
    set({ busy: true, goal: { command: "bun test", tries: 1, max: 5, checking: 9 } });
    expect(chip()).toMatchObject({ goalState: "checking", text: "Checking: bun test" });
    set({ goalEnd: { event: "met", tries: 2, max: 5 } });
    expect(chip()).toMatchObject({ prog: false, goalState: "met", mark: "✓", text: "Goal met" });
    expect(q("#progress-chip").title).toBe("Done when: Passed after 2 of 5 checks");
    set({ progress: { done: 7, total: 7, now: "", source: "answer", steps: [] }, goalEnd: { event: "gave_up", tries: 5, max: 5 } });
    expect(chip()).toMatchObject({ prog: true, goalState: "gave_up", mark: "✗", text: "" });
    expect(q("#progress-chip").dataset.state).toBe("done");
    set({});
    expect(wrap.hidden).toBe(true);
    act(() => { stores().session.setState({ sid: null, state: { progress: { done: 1, total: 2, now: "b", source: "answer", steps: [] } } }); });
    expect(wrap.hidden).toBe(true); // (no session)
  });

  test("the progress part is one bar n/m (Stage 9.8f, D463): an SVG track and its fill by attributes, no icon, the count beside it", () => {
    W.I18N.setLocale("en", { persist: false });
    host("goal-chip", WorkChip);
    const bar = () => { const b = q("#progress-chip-prog .prog-bar"); return b ? [b.tagName.toLowerCase(), b.getAttribute("aria-hidden"), b.querySelector(".prog-bar-fill")!.getAttribute("width"), b.querySelector(".prog-bar-track")!.getAttribute("width"), q("#progress-chip-prog").querySelectorAll("svg.i").length, q("#progress-chip-count").textContent] : null; };
    set({ progress: { done: 3, total: 8, now: "c", source: "answer", steps: [] } });
    expect(bar()).toEqual(["svg", "true", "9", "24", 0, "3/8"]);
    set({ progress: { done: 8, total: 8, now: "", source: "answer", steps: [] } });
    expect(bar()).toEqual(["svg", "true", "24", "24", 0, "8/8"]);
  });

  test("the popover: the steps and where they come from, Hide, the goal's part by case; Esc closes it back to the chip; Back too", async () => {
    W.I18N.setLocale("en", { persist: false });
    host("goal-chip", WorkChip);
    const open = () => act(() => { fireEvent.click(q("#progress-chip")); });
    const pop = () => ({ goal: q(".pp-goal").dataset.goal, cmd: document.querySelector(".pp-goal-cmd")?.textContent ?? null, state: q(".pp-goal-state").textContent, buttons: [...q("#progress-pop").querySelectorAll("button")].map((b) => (b as HTMLElement).dataset.pp) });
    set({ goal: { command: "bun test", tries: 2, max: 5 } });
    open();
    expect([q("#progress-pop").hidden, q("#progress-chip").getAttribute("aria-expanded"), stack.has("progress-pop"), document.activeElement === q(".pp-goal-change")]).toEqual([false, "true", true, true]);
    expect(pop()).toEqual({ goal: "set", cmd: "bun test", state: "2 of 5 checks used", buttons: ["goal-change", "goal-drop"] });
    act(() => { fireEvent.keyDown(q(".pp-goal-change"), { key: "Escape" }); });
    expect([q("#progress-pop").hidden, document.activeElement === q("#progress-chip"), stack.has("progress-pop")]).toEqual([true, true, false]);
    set({ progress: { done: 1, total: 3, blocked: 1, now: "b", nowBlocked: true, source: "tool", steps: [{ text: "<b>a</b>", state: "done" }, { text: "b", state: "blocked" }] } });
    open();
    expect(pop()).toEqual({ goal: "none", cmd: null, state: "No goal: the agent stops when it thinks the work is done.", buttons: ["hide", "goal-set"] });
    expect([q(".pp-count").textContent, q(".pp-src").textContent, [...document.querySelectorAll(".pp-step")].map((n) => [(n as HTMLElement).dataset.state, n.querySelector(".pp-text")!.textContent]), q(".pp-more").textContent, document.querySelector("#progress-pop b")])
      .toEqual(["1/3 · " + T("progress.blocked", { count: 1 }), T("progress.fromTool"), [["done", "<b>a</b>"], ["blocked", "b"]], T("progress.more", { count: 1 }), null]);
    // Hide: POST /progress {clear}, aria-disabled on its way, closed after
    let release = () => {};
    answer = () => new Promise((r) => { release = () => r({}); });
    await act(async () => { fireEvent.click(q(".pp-hide")); });
    expect(q(".pp-hide").getAttribute("aria-disabled")).toBe("true");
    await act(async () => { release(); });
    await tick();
    expect([calls, q("#progress-pop").hidden]).toEqual([[["POST", "/api/sessions/s1/progress", { clear: true }]], true]);
    // Back closes it; Set a goal… opens the editor (closed first)
    open();
    act(() => { stack.get("progress-pop")!(); });
    expect(q("#progress-pop").hidden).toBe(true);
    open();
    await act(async () => { fireEvent.click(q(".pp-goal-set")); });
    await tick();
    expect([q("#progress-pop").hidden, rec.ctx.length, rec.ctx[0].text]).toEqual([true, 1, ""]);
    // the page's occasions close it (overlay "progress")
    open();
    act(() => { rec.overlays.progress!(); });
    expect(q("#progress-pop").hidden).toBe(true);
    // with no list, Hide clears how the goal ended (POST /goal {clear}); Drop the same; a refusal says why
    set({ goalEnd: { event: "gave_up", tries: 5, max: 5 } });
    open();
    expect(pop()).toEqual({ goal: "gave_up", cmd: null, state: "Given up after 5 failed checks", buttons: ["hide", "goal-set"] });
    answer = () => ({ changed: true });
    await act(async () => { fireEvent.click(q(".pp-hide")); });
    await tick();
    expect([calls.at(-1), rec.notices.at(-1)]).toEqual([["POST", "/api/sessions/s1/goal", { clear: true }], T("goal.dropped")]);
    set({ goal: { command: "x", tries: 0, max: 5 } });
    open();
    answer = () => Object.assign(new Error("e"), { code: "bad_goal" });
    await act(async () => { fireEvent.click(q(".pp-goal-drop")); });
    await tick();
    expect(rec.notices.at(-1)).toBe(T("progress.goalFailed", { error: W.lib.requestErrorText("bad_goal", "e") }));
  });

  test("a row's 3/7 (sessionRow 32) and the progress tool's card line (toolCard 52), first in the body", async () => {
    W.I18N.setLocale("en", { persist: false });
    const mark = slots.list("sessionRow").find((c) => c.order === 32)!;
    const el = document.createElement("div");
    document.body.append(el);
    const row = (r: unknown) => { act(() => { domRoot(el, mark.Component as any, { args: [r] }); }); return el.querySelector<HTMLElement>(".s-prog"); };
    expect(row({ id: "1" })).toBe(null);
    expect([row({ id: "1", progress: { done: 3, total: 7 } })!.textContent, el.querySelector<HTMLElement>(".s-prog")!.title, el.querySelector<HTMLElement>(".s-prog")!.dataset.state]).toEqual(["3/7", T("progress.row", { done: 3, total: 7 }), undefined]);
    expect([row({ id: "1", progress: { done: 7, total: 7 } })!.dataset.state, row({ id: "1", progress: { done: 1, total: 7, blocked: 1 } })!.dataset.state]).toEqual(["done", "blocked"]);
    const body = document.createElement("div");
    body.append(Object.assign(document.createElement("pre"), { className: "args" }));
    document.body.append(body);
    // (async: a removed host's root ends in a microtask, inside act)
    const fill = (item: unknown) => act(async () => { App.emit("toolCard", document.createElement("details"), item, body); });
    const line = () => body.querySelector<HTMLElement>(":scope > .prog-call-host > .prog-call");
    await fill({ name: "bash" });
    expect(body.querySelector(".prog-call-host")).toBe(null);
    await fill({ name: "progress", progress: { done: 2, total: 5, now: "c" } });
    expect([body.firstElementChild!.className, line()!.textContent, line()!.dataset.state]).toEqual(["prog-call-host", `${T("progress.card", { done: 2, total: 5 })} · ${T("progress.now", { step: "c" })}`, "open"]);
    await fill({ name: "progress", progress: { cleared: true } });
    expect([line()!.textContent, line()!.dataset.state]).toEqual([T("progress.cardCleared"), undefined]);
    await fill({ name: "progress" });
    expect(body.querySelector(".prog-call-host")).toBe(null);
  });

  test("(Stage 5.9c, D324) the rows' numbers from a `sessions` event and the open session's state, kept as row patches; the same numbers add none", () => {
    pageStores().list.setState({ sessions: [{ id: "1" }, { id: "2" }] as any, projLists: {}, archived: [] });
    const rows = () => pageStores().list.getState().sessions as any[];
    const list = pageList() as any, heard = list.heard, patches: ((rows: any[]) => void)[] = [];
    list.heard = (p: (rows: any[]) => void) => { patches.push(p); };
    try {
      rec.sse.sessions!({ data: JSON.stringify({ busy: ["1"], progress: { 1: [1, 3, 1] } }) });
      expect([rows()[0].progress, rec.drawn, patches.length]).toEqual([{ done: 1, total: 3, blocked: 1 }, 1, 1]);
      rec.sse.sessions!({ data: JSON.stringify({ busy: [], progress: { 1: [1, 3, 1] } }) }); // (every event carries the recent numbers)
      rec.sse.sessions!({ data: JSON.stringify({ busy: [] }) });
      rec.sse.sessions!({ data: "not json" });
      expect(patches.length).toBe(1);
      // the list the server made before that event (the row had no numbers then), taken after it: the patch puts them back
      const stale: any[] = [{ id: "1" }, { id: "2", progress: { done: 1, total: 2 } }];
      patches[0]!(stale);
      expect(stale.map((r) => r.progress)).toEqual([{ done: 1, total: 3, blocked: 1 }, { done: 1, total: 2 }]);
      rec.sse.sessions!({ data: JSON.stringify({ progress: { 1: 0 } }) }); // (numbers gone are a change too)
      expect([patches.length, rows()[0].progress]).toEqual([2, undefined]);
      // the open session's own state: its row's numbers, kept the same way (the same numbers again: no patch)
      act(() => { stores().session.setState({ sid: "2" }); });
      const state = { progress: { done: 2, total: 4, now: "c", source: "answer", steps: [] } };
      App.emit("state", state);
      App.emit("state", state);
      expect([rows()[1].progress, patches.length]).toEqual([{ done: 2, total: 4, now: "c" }, 3]); // (Stage 10.0e: the step now, the row's line)
      const stale2: any[] = [{ id: "2" }];
      patches[2]!(stale2);
      expect(stale2[0].progress).toEqual({ done: 2, total: 4, now: "c" });
    } finally { list.heard = heard; }
  });
});

describe("plan mode", () => {
  test("the chip turns it on and off (POST /plan {on}); the answer's plan shows at once; the session menu's Plan mode (90) and Goal (100)", async () => {
    act(() => { stores().session.setState({ sid: "s1", state: { items: [] } }); });
    const chipHost = document.createElement("span");
    document.body.append(chipHost);
    act(() => { domRoot(chipHost, PlanChip, {}); });
    expect([q("#plan-chip").hidden, q("#plan-chip").getAttribute("aria-pressed"), q("#plan-chip").title]).toEqual([false, "false", T("plan.chipTitle")]);
    answer = () => ({ plan: { on: true, at: 5 } });
    await act(async () => { fireEvent.click(q("#plan-chip")); });
    await tick();
    expect([calls, q("#plan-chip").className, q("#plan-chip").getAttribute("aria-pressed"), rec.notices]).toEqual([[["POST", "/api/sessions/s1/plan", { on: true }]], "plan-chip on", "true", [T("plan.turnedOn")]]);
    const items: any[] = [];
    App.emit("sessionMenu", { item: (o: any) => items.push(o) }, { id: "s1" });
    expect(items.map((i) => [i.act, i.icon, i.text ?? i.label])).toEqual([["plan", "list-checks", T("menu.planOff")], ["goal", "target", "menu.goal"]]);
    answer = () => ({});
    await act(async () => { items[0].run({ id: "s1" }); });
    await tick();
    expect([calls.at(-1), q("#plan-chip").getAttribute("aria-pressed")]).toEqual([["POST", "/api/sessions/s1/plan", { on: false }], "false"]);
    // Goal: the editor with the open session's command; an unchanged one is not posted, another one is
    act(() => { stores().session.setState({ state: { items: [], goal: { command: "bun test", tries: 0, max: 5 } } }); });
    await act(async () => { items[1].run({ id: "s1" }); });
    expect([rec.ctx.length, rec.ctx[0].text, rec.ctx[0].max]).toEqual([1, "bun test", 2000]);
    expect(await rec.ctx[0].submit("bun test")).toBe(undefined);
    answer = () => ({ goal: { command: "make", tries: 0, max: 5 }, session: { projectId: "p1" } });
    await act(async () => { await rec.ctx[0].submit("make"); });
    expect([calls.at(-1), localStorage.getItem("piayn.goalLast.p1"), stores().session.getState().state.goal.command]).toEqual([["POST", "/api/sessions/s1/goal", { command: "make" }], "make", "make"]);
    act(() => { stores().session.setState({ sid: null }); });
    expect(q("#plan-chip").hidden).toBe(true);
  });

  test("the bar: on (Turn off); once the agent answered, Approve and Keep planning; the goal row with the project's last goal, sent with the approval", async () => {
    const bar = host("plan-bar", PlanBar, "div");
    const items = [{ type: "user", at: 1 }, { type: "assistant", text: "the plan", at: 20 }];
    act(() => { stores().session.setState({ sid: "s1", state: { items: [], plan: { on: true, at: 10 } } }); });
    expect([bar.hidden, q("#plan-text").textContent, q("#plan-off").hidden, q("#plan-approve").hidden, q("#plan-goal").hidden]).toEqual([false, T("plan.on"), false, true, true]);
    localStorage.setItem("piayn.goalLast.p1", "bun test");
    planGoal.sid = null;
    act(() => { stores().session.setState({ state: { items, plan: { on: true, at: 10 } } }); });
    expect([q("#plan-text").textContent, q("#plan-off").hidden, q("#plan-approve").hidden, q("#plan-keep").hidden, q("#plan-goal").hidden]).toEqual([T("plan.ready"), true, false, false, false]);
    const box = q('#plan-goal [data-ui-key="plan-goal"]') as HTMLInputElement;
    expect([box.value, (q("#plan-goal input[type=checkbox]") as HTMLInputElement).checked]).toEqual(["bun test", false]);
    // checked, its words sent with the approval; the log follows again
    act(() => { stores().session.setState({ stick: false }); fireEvent.click(q("#plan-goal input[type=checkbox]")); });
    answer = () => ({ goal: { command: "bun test" } });
    const cleared = rec.cleared;
    await act(async () => { fireEvent.click(q("#plan-approve")); });
    await tick();
    expect([calls, stores().session.getState().stick, rec.notices, rec.cleared - cleared]).toEqual([[["POST", "/api/sessions/s1/plan", { approve: true, requestId: "u-1", goal: "bun test" }]], true, [T("goal.set", { command: "bun test" })], 1]); // (the approval clears the notice line first)
    // checked and empty: said, nothing sent; plan_off says nothing
    act(() => { fireEvent.change(box, { target: { value: " " } }); });
    await act(async () => { fireEvent.click(q("#plan-approve")); });
    expect([calls.length, rec.notices.at(-1)]).toEqual([1, T("err.bad_goal")]);
    act(() => { fireEvent.click(q("#plan-goal input[type=checkbox]")); });
    answer = () => Object.assign(new Error("off"), { code: "plan_off" });
    await act(async () => { fireEvent.click(q("#plan-approve")); });
    await tick();
    expect([calls.length, rec.notices.length]).toEqual([2, 2]);
    // Keep planning: the offer goes until the next answer
    act(() => { fireEvent.click(q("#plan-keep")); });
    expect([q("#plan-text").textContent, q("#plan-approve").hidden, rec.notices.at(-1)]).toEqual([T("plan.on"), true, T("plan.keepHint")]);
    act(() => { stores().session.setState({ state: { items: [...items, { type: "assistant", text: "v2", at: 30 }], plan: { on: true, at: 10 } } }); });
    expect(q("#plan-approve").hidden).toBe(false);
    // with a goal: no goal row; off: hidden
    act(() => { stores().session.setState({ state: { items, plan: { on: true, at: 10 }, goal: { command: "x" } } }); });
    act(() => { stores().session.setState({ state: { items: [...items, { type: "assistant", text: "v3", at: 40 }], plan: { on: true, at: 10 }, goal: { command: "x" } } }); });
    expect(q("#plan-goal").hidden).toBe(true);
    act(() => { stores().session.setState({ state: { items } }); });
    expect(bar.hidden).toBe(true);
  });
});

describe("a limit's waiting line", () => {
  afterEach(() => { act(() => { setClock(null); }); });
  test("in the working row: what it waits for, when it tries again, Retry now (POST /limit) and Stop; the row's mark; gone with the limit", async () => {
    pageStores().list.setState({ sessions: [{ id: "s1" }] as any, projLists: {}, archived: [] });
    act(() => { stores().session.setState({ sid: "s1" }); });
    const col = document.createElement("div");
    col.id = "col";
    const row = document.createElement("div");
    row.className = "thinking live";
    row.dataset.key = "working";
    col.append(row);
    document.body.append(col);
    // (Stage 8.6f) the working row is React (web/features/transcript/more.tsx): its slot "workingRow" holds the line
    const slotRoot = W.render(<slots.Slot name="workingRow" props={{}} />, { container: row });
    // (Stage 8.8y2) one fixed clock for the line and for the words worked out here: the line reads the shared tick
    // (refreshed each second) and this test read Date.now() later, so across a second's edge they said 2m 00s / 1m 59s
    const now = Date.now();
    act(() => { setClock(() => now); });
    act(() => { App.emit("state", { busy: true, limit: { kind: "rate", provider: "openai", until: now + 120_000, now, nextTry: now + 60_000 } }); });
    const box = row.querySelector<HTMLElement>(":scope > .live-limit")!;
    expect([!!box, box.querySelector(".live-limit-what")!.getAttribute("role"), box.querySelectorAll("button").length, (pageStores().list.getState().sessions[0] as any).limited, rec.synced]).toEqual([true, "status", 2, true, 1]);
    const v = W.lib.limitLine(limUi.getState().lim, now, limUi.getState().lim.off);
    expect([box.querySelector(".live-limit-what")!.textContent, box.querySelector(".live-limit-next")!.textContent]).toEqual([v.what, v.next]);
    const retry = box.querySelector<HTMLButtonElement>(".live-retry:not(.live-stop)")!;
    expect([retry.disabled, retry.title]).toEqual([v.retryIn > 0 || !!v.probing, v.retryIn > 0 ? T("limits.retryIn", { seconds: v.retryIn }) : T("limits.retryHint")]);
    act(() => { limUi.setState({ lim: { ...limUi.getState().lim, nextTry: now - 1, tried: 0 } }); });
    answer = () => ({ limit: { kind: "rate", until: now + 60_000, now } });
    await act(async () => { fireEvent.click(box.querySelector(".live-retry:not(.live-stop)")!); });
    await tick();
    expect(calls).toEqual([["POST", "/api/sessions/s1/limit", {}]]);
    act(() => { fireEvent.click(box.querySelector(".live-stop")!); });
    expect([rec.stopped, box.querySelector<HTMLElement>(".live-stop")!.title]).toEqual([1, T("limits.stopHint")]);
    // (Stage 11.7g, D585: was run-failure.test.ts's line of limits/Line.tsx) Stop is an outline button styled as Retry's
    expect(box.querySelector(".live-stop")!.className).toBe("btn btn-outline live-retry live-stop");
    // the limit gone: the line and the mark go
    act(() => { App.emit("state", { busy: true }); });
    expect([row.querySelector(".live-limit"), (pageStores().list.getState().sessions[0] as any).limited]).toEqual([null, undefined]);
    slotRoot.unmount();
    // a long wait somewhere: one notice
    rec.sse.limit!({ data: JSON.stringify({ id: "s1", kind: "rate", until: Date.now() + 3_600_000 }) });
    rec.sse.limit!({ data: "x" });
    expect(rec.notices.length).toBe(1);
  });

  test("(Stage 11.0i) a limit that arrives between the shared clock's ticks: read the clock afresh (the seconds left never more than the real ones), Retry free the moment its wait ends", async () => {
    pageStores().list.setState({ sessions: [{ id: "s1" }] as any, projLists: {}, archived: [] });
    act(() => { stores().session.setState({ sid: "s1" }); });
    const row = document.createElement("div");
    document.body.append(row);
    let at = Date.UTC(2026, 0, 2, 3, 4);
    act(() => { setClock(() => at); });
    const slotRoot = W.render(<slots.Slot name="workingRow" props={{}} />, { container: row });
    // another clock on the page (a sidebar row's): the shared tick runs before the line comes
    const { useNow } = await import("../web/core/tick.ts");
    const Other = () => <i>{useNow()}</i>;
    const other = W.render(<Other />, { container: document.body.appendChild(document.createElement("div")) });
    const retry = () => row.querySelector<HTMLButtonElement>(".live-retry:not(.live-stop)")!;
    // 0.9 s after the shared tick read the clock, the limit comes: 2 min to wait, Retry in 2 s (server and page agree)
    at += 900;
    act(() => { App.emit("state", { busy: true, limit: { kind: "rate", provider: "openai", until: at + 120_000, now: at, retryAt: at + 2000 } }); });
    const v = W.lib.limitLine(limUi.getState().lim, at, limUi.getState().lim.off);
    expect([v.retryIn, row.querySelector(".live-limit-next")!.textContent, retry().disabled, retry().title]).toEqual([2, v.next, true, T("limits.retryIn", { seconds: 2 })]);
    // a new limit whose Retry is free already: the button free at once (not 1 s later, at the next tick)
    at += 300;
    act(() => { App.emit("state", { busy: true, limit: { kind: "rate", provider: "openai", until: at + 60_000, now: at, retryAt: at } }); });
    expect([retry().disabled, retry().title]).toEqual([false, T("limits.retryHint")]);
    // Retry free in 50 ms: the clock moves there with no tick; the button frees itself then
    act(() => { App.emit("state", { busy: true, limit: { kind: "rate", provider: "openai", until: at + 60_000, now: at, retryAt: at + 50 } }); });
    expect(retry().disabled).toBe(true);
    // (its timer fires inside act: React draws the update when act ends; the shared tick, 1 s away, does not come)
    await act(async () => { at += 50; await new Promise((r) => setTimeout(r, 150)); });
    expect(retry().disabled).toBe(false);
    slotRoot.unmount();
    other.unmount();
    row.remove();
  });
});

describe("a session's MCP tool card (toolCard 57)", () => {
  function card(name: string) {
    const n = document.createElement("details");
    n.className = "tool";
    const s = document.createElement("summary");
    for (const [tag, cls, text] of [["svg", "i st"], ["svg", "i ti"], ["span", "verb", name], ["code", "target", '{"text":"e2e"}'], ["svg", "i chev"]] as [string, string, string?][]) {
      const e = tag === "svg" ? document.createElementNS("http://www.w3.org/2000/svg", "svg") : document.createElement(tag);
      e.setAttribute("class", cls);
      if (text !== undefined) e.textContent = text;
      s.append(e);
    }
    n.append(s);
    document.body.append(n);
    return { n, s, kids: () => [...s.children].map((x) => x.getAttribute("class")) };
  }
  const fill = (n: Element, item: unknown) => act(() => { App.emit("toolCard", n, item, document.createElement("div")); });
  test("the server icon, the server's own tool name, the badge after it, all text; once; HTTP without host; nothing without item.mcp", () => {
    W.I18N.setLocale("ko", { persist: false });
    const evil = "<img src=x onerror=alert(1)>";
    const a = card("mcp__e2e__echo");
    fill(a.n, { type: "tool", name: "mcp__e2e__echo", status: "done", mcp: { server: "e2e", transport: "stdio", scope: "global", tool: `echo${evil}` } });
    expect(a.kids()).toEqual(["i st", "i ti", "verb smc-tc-verb", "pill smc-tc", "target", "i chev"]);
    expect([a.s.children[1]!.querySelector("use")!.getAttribute("href"), a.s.children[2]!.textContent, a.s.querySelector("img")]).toEqual(["#i-server", `echo${evil}`, null]);
    const pill = a.s.children[3] as HTMLElement;
    expect([pill.textContent, [...pill.children].map((x) => [x.className, x.textContent]), pill.title, pill.dataset.host]).toEqual([
      T("mcp.card.host", { server: "e2e" }),
      [["smc-tc-a", T("mcp.card.name", { server: "e2e" })], ["smc-tc-b", T("mcp.card.host", { server: "e2e" }).slice(T("mcp.card.name", { server: "e2e" }).length)]],
      T("mcp.card.hostTitle", { server: "e2e" }), "1",
    ]);
    fill(a.n, { type: "tool", name: "mcp__e2e__echo", mcp: { server: "e2e", transport: "stdio" } });
    expect(a.s.querySelectorAll(".smc-tc").length).toBe(1);
    const h = card("mcp__gh__search");
    fill(h.n, { type: "tool", name: "mcp__gh__search", mcp: { server: "gh", transport: "http" } });
    expect([h.s.children[2]!.textContent, h.s.children[3]!.textContent, (h.s.children[3] as HTMLElement).dataset.host]).toEqual(["mcp__gh__search", "MCP · gh", "0"]);
    const run = card("mcp__playwright__browser_take_screenshot");
    fill(run.n, { name: "mcp__playwright__browser_take_screenshot", status: "running" });
    expect(run.kids()).toEqual(["i st", "i ti", "verb smc-tc-verb", "target", "i chev"]);
    const rd = card("read");
    const before = rd.s.outerHTML;
    fill(rd.n, { name: "read", args: { path: "a" } });
    expect(rd.s.outerHTML).toBe(before);
  });
});
