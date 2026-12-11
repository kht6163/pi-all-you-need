// Running now and the subagents board (Stage 4.5a, D208; Stage 3.8i, D152; one modal since Stage 5.6b, D291; React
// since Stage 8.4b): web/features/running in happy-dom with a fake api and a fake vanilla side (the hub's hooks, SSE and
// overlay registries, the back stack, the sheet helpers, the session list). Replaces tests/ui-running.test.ts's and
// tests/ui-subagents-board.test.ts's source checks of app.d/running.js and app.d/subagents-board.js (registrations and
// orders, the tabs, the requests' guards, the button, Alt+B), tests/ui-stale-answers.test.ts's "the boards" and
// tests/ui-sheets.test.ts's pollLater / pollSoon. Chrome: tests/e2e.d/running-now.ts, tests/e2e.d/subagents-board.ts.
// Run: bun test tests/web-running.test.tsx
import { afterAll, describe, expect, test } from "bun:test";
import { webEnv } from "./helpers/web.ts";
import { setPage } from "../web/core/page-ref.ts";
import { stores as sessionStores } from "../web/core/store.ts";

const W = await webEnv();
const { act, waitFor, fireEvent } = W;
const g = globalThis as any;
const T = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);
const app = document.createElement("div"), head = document.createElement("div"), close = document.createElement("button");
app.id = "app";
head.className = "side-head";
close.id = "side-close";
head.append(close);
document.body.append(app, head);

const rec = {
  hooks: [] as [string, number, (...a: any[]) => any][], sse: [] as [string, string, number, (ev: any) => any][], overlays: [] as [string, () => void, Record<string, number>][],
  stack: [] as string[], stackClose: new Map<string, () => void>(), focused: [] as unknown[], left: 0, opened: [] as string[],
};
let sessions: any[] = [];
let state: any = null;
const V: Record<string, any> = {
  on: (name: string, fn: (...a: any[]) => any, order: number) => rec.hooks.push([name, order, fn]),
  onSse: (event: string, fn: (ev: any) => any, o: { stream: string; order: number }) => rec.sse.push([event, o.stream, o.order, fn]),
  overlay: (name: string, o: { close: () => void; closeOn: Record<string, number> }) => rec.overlays.push([name, o.close, o.closeOn]),
  backStack: { open: (k: string, c: () => void) => { rec.stack.push(k); rec.stackClose.set(k, c); }, close: async (k: string) => { rec.stack = rec.stack.filter((x) => x !== k); }, has: (k: string) => rec.stack.includes(k) },
  sheetOpener: () => { const a = document.activeElement; return a && a !== document.body ? a : null; },
  focusBack: (n: HTMLElement | null) => { rec.focused.push(n); n?.focus(); return !!n; },
  syncInert: () => {}, closeOverlays: () => {}, knownSessions: () => sessions, leaveSettings: () => { rec.left++; },
  desktop: () => true,
  openAux: (kind: string, id: string) => { rec.opened.push(`${kind}:${id}`); return { id, close() {} }; },
};
setPage(V);
afterAll(() => { setPage(null); });
// (Stage 8.8r) the open session and its state are the session store's (sid, state); the picker the ui store's
W.keep(() => sessionStores().session.setState({ sid: "5", state }));
await act(async () => { await import("../web/features/running/index.ts"); });
// (Stage 8.9h, D438) the button's part (place side.beforeClose: a box right before the close here) and the sheet's
const beforeClose = document.createElement("span"), layers = document.createElement("div");
close.before(beforeClose);
document.body.append(layers);
await W.partsKept("side.beforeClose", beforeClose);
await W.partsKept("layers", layers);
const S = await import("../web/features/running/store.ts");
// (Stage 8.8w3) the asks are a lazy chunk on the page; here loaded at once, so the store calls them synchronously as before
const RQ = await import("../web/features/running/requests.ts");
const P = await import("../web/features/peek/store.ts");
const { setApi } = await import("../web/core/api.ts");

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const q = (sel: string) => document.querySelector(sel) as HTMLElement;
const flush = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); });
/** The board's timers (400 ms soon, 3 / 5 / 15 s) are held, the rest as before; `delays()` what is waiting. */
function timers() {
  const real = g.setTimeout, realClear = g.clearTimeout, held = new Map<number, [number, () => void]>();
  let n = 1000;
  g.setTimeout = (fn: () => void, ms?: number, ...a: unknown[]) => { if (![400, 3000, 5000, 15000].includes(ms ?? 0)) return real(fn, ms, ...a); held.set(++n, [ms!, fn]); return n; };
  g.clearTimeout = (id: number) => { if (!held.delete(id)) realClear(id); };
  return {
    delays: () => [...held.values()].map(([ms]) => ms),
    fire(ms: number) { for (const [id, [d, fn]] of [...held]) if (d === ms) { held.delete(id); fn(); return; } throw new Error(`no ${ms} ms timer`); },
    done() { g.setTimeout = real; g.clearTimeout = realClear; },
  };
}
/** A fake api whose answers wait until released (`held`), or answer at once by `answer`. */
function holdApi(answer?: (path: string, body: any) => unknown) {
  const held: { path: string; body: any; go: (v: unknown) => void; fail: (e: unknown) => void }[] = [], posts: [string, any][] = [];
  setApi((path, init) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (init?.method === "POST") posts.push([path, body]);
    const v = answer?.(path, body);
    if (v !== undefined) return v instanceof Error ? Promise.reject(v) : Promise.resolve(v);
    return new Promise((go, fail) => held.push({ path, body, go, fail }));
  });
  return { held, posts };
}
async function fresh() {
  await act(async () => { S.closeRunning(false); S.resetRunning(); P.peekClose(false); P.resetPeek(); });
  Object.assign(rec, { stack: [], focused: [], left: 0, opened: [] });
  sessions = [];
  state = null;
  sessionStores().session.setState({ state });
}
const RUNNING = (now = Date.now()) => ({
  now,
  sessions: [{ id: "7", title: "Busy one", busy: true, folder: "/w/app", prompt: { text: "build it" } }, { id: "8", title: "Quiet one" }],
  schedules: [{ sid: "8", id: "1", text: "check the build", next: now + 2 * 3_600_000, every: { minutes: 120 }, zone: "UTC" }],
});
const ag = (id: string, st: string, more: Record<string, unknown> = {}) => ({ name: `n${id}`, id, state: st, ...more });
const BOARD = (now = Date.now()) => ({
  now,
  sessions: [
    { id: "7", title: "Busy one", agents: [ag("70", "working", { askedAt: now - 5000, progress: { turns: 2, tools: 3, since: now - 65_000 }, now: { tool: "bash", arg: "sleep 9" } }), ag("71", "done", { answeredAt: now - 1000 })], older: {} },
    { id: "9", title: "Broken", agents: [ag("90", "failed", { answeredAt: now - 50, error: "model said no", needs: true })], older: {} },
  ],
});

describe("registrations (index.ts)", () => {
  test("the hooks, the streams' events, the overlay's occasions: the orders as before, no relocalize; the button beside the sidebar's close; the frame in the body", () => {
    expect(rec.hooks.map(([n, o]) => `${n} ${o}`)).toEqual(["launcher 72", "launcher 85", "sessionMenu 85"]); // (the count follows the list store, not sessionRow 22, since Stage 8.5d)
    expect(rec.sse.map(([e, s, o]) => [e, s, o])).toEqual([["sessions", "both", 132], ["open", "both", 142], ["sessions", "both", 135], ["open", "both", 145]]);
    expect(rec.overlays.map(([n, , c]) => [n, c])).toEqual([["running-now", { login: 82, hashchange: 42, "open:overlay": 42, "open:launcher": 52, "open:settings": 62, settings: 52 }]]);
    expect([beforeClose.nextElementSibling === close && beforeClose.firstElementChild?.className, $("rn-btn").parentElement?.className, $("rn-board").parentElement === document.body, $("rn-board").hidden]).toEqual(["rn-btn-slot", "rn-btn-slot", true, true]);
  });

  test("the launcher's entries and the open session's menu entry (while it has subagents or is one)", async () => {
    await fresh();
    const acts: [string, string, () => void, any][] = [];
    for (const [n, , fn] of rec.hooks) if (n === "launcher") fn({ act: (label: string, icon: string, run: () => void, more: object) => acts.push([label, icon, run, more]) });
    expect(acts.map(([l, i, , m]) => [l, i, m.keys ?? ""])).toEqual([[T("rn.menu"), "activity", ""], [T("sb.menu"), "sparkle", "Alt B"]]);
    const items: any[] = [];
    const menu = rec.hooks.find(([n]) => n === "sessionMenu")![2];
    menu({ item: (o: any) => items.push(o) }, { id: "5" });
    state = { subagents: [{ name: "a", id: "6", status: "working" }] };
    sessionStores().session.setState({ state });
    menu({ item: (o: any) => items.push(o) }, { id: "5" });
    menu({ item: (o: any) => items.push(o) }, { id: "4" });
    expect(items.map((o) => [o.act, o.hidden])).toEqual([["subagents-board", true], ["subagents-board", false], ["subagents-board", true]]);
  });
});

describe("Running now", () => {
  test("the sidebar's count and its words; the tabs' counts (the subagents that need you)", async () => {
    await fresh();
    sessions = [{ id: "1", busy: true }, { id: "2", linkedBusy: true, failedAgents: ["x", "y"] }, { id: "3", busy: true, archived: true }, null];
    await act(async () => { S.syncCount(true); });
    expect([$("rn-btn-count").hidden, $("rn-btn-count").textContent, $("rn-btn").getAttribute("aria-label")]).toEqual([false, "2", T("rn.openCount", { count: 2 })]);
    holdApi(() => RUNNING());
    await act(async () => { $("rn-btn").click(); });
    await waitFor(() => expect($("rn-board").hidden).toBe(false));
    expect([rec.left, q("#rn-tab-sessions .rn-tab-n").textContent, q("#rn-tab-subagents .rn-tab-n").textContent, $("rn-tab-subagents").getAttribute("aria-label")])
      .toEqual([1, "2", "2", `${T("rn.tabSubagents")} · ${T("rn.tabNeeds", { count: 2 })}`]);
    sessions = [];
    // (the list's rows changed: index.ts's list store subscription, since Stage 8.5d; this file's stores are its own)
    await act(async () => { S.syncCount(); await Promise.resolve(); });
    expect([$("rn-btn-count").hidden, $("rn-btn").title, q("#rn-tab-subagents .rn-tab-n").hidden]).toEqual([true, T("rn.open"), true]);
  });

  test("opened: one layer, #app inert; the line, the busy row (folder, its message, Busy, Stop), the idle row's schedule, the timeline; a pin lights its row; Esc closes it, the focus back", async () => {
    await fresh();
    const now = Date.now();
    const { held } = holdApi();
    const opener = document.createElement("button");
    document.body.append(opener);
    opener.focus();
    await act(async () => { S.openRunning(); });
    await waitFor(() => expect($("rn-board").hidden).toBe(false));
    expect([rec.stack, app.inert, $("rn-board").dataset.tab, $("rn-board").dataset.fresh, $("rn-matrix").textContent, held.map((h) => h.path), document.activeElement === $("rn-close")])
      .toEqual([["running-now"], true, "sessions", "0", T("rn.loading"), ["/api/running"], true]);
    await act(async () => { held[0]!.go(RUNNING(now)); });
    expect([$("rn-board").dataset.fresh, $("rn-sub").textContent]).toEqual(["1", T("rn.sub", { work: 1, scheduled: 1 })]);
    const busy = q('#rn-matrix .rn-row[data-sid="7"]'), idle = q('#rn-matrix .rn-row[data-sid="8"]');
    expect([busy.dataset.state, busy.querySelector(".rn-folder")!.textContent, busy.querySelector(".rn-prompt-text")!.textContent, [...busy.querySelectorAll(".rn-pill")].map((p) => (p as HTMLElement).dataset.kind), !!busy.querySelector(".rn-stop:not([disabled])")])
      .toEqual(["busy", "/w/app", "build it", ["busy"], true]);
    const name = busy.querySelector(".rn-name") as HTMLElement;
    expect([name.getAttribute("href"), name.dataset.peek, name.dataset.peekName, name.dataset.peekKind]).toEqual(["#7", "7", "Busy one", "session"]);
    expect([idle.dataset.state, idle.querySelector(".rn-rep")!.textContent, idle.querySelector(".rn-text")!.textContent, !!idle.querySelector(".rn-stop")]).toEqual(["idle", T("sched.everyHours", { count: 2 }), "check the build", false]);
    const pin = q('#rn-tl .rn-track[data-sid="8"] .rn-pin');
    expect([pin.dataset.kind, pin.getAttribute("aria-label")!.startsWith("check the build"), !!q("#rn-tl .rn-tl-text")]).toEqual(["repeat", true, true]);
    await act(async () => { pin.click(); });
    expect([idle.dataset.lit, q('#rn-tl .rn-track[data-sid="8"]').dataset.lit]).toEqual(["1", "1"]);
    await act(async () => { fireEvent.keyDown(pin, { key: "Escape" }); });
    expect([$("rn-board").hidden, rec.stack, app.inert, document.activeElement === opener]).toEqual([true, [], false, true]);
    opener.remove();
  });

  test("(Stage 11.7f) a row's run so far, its subagents by state, a linked one's note (none with agents), the No progress pill's words (was ui-running's source checks)", async () => {
    await fresh();
    const now = Date.now(), at = now - 600_000;
    const answer = { now, schedules: [], sessions: [
      { id: "7", title: "A", busy: true, stalled: at, stalledAgents: ["kid"], progress: { turns: 2, tools: 3, since: now - 60_000, now: { tool: "bash" } }, agents: { working: 1, done: 2 } },
      { id: "8", title: "B", linked: true },
      { id: "9", title: "C", linked: true, agents: { queued: 1 } },
      { id: "10", title: "D", busy: true, checklist: { done: 1, total: 3, now: "b", blocked: 1, nowBlocked: true } },
      { id: "11", title: "E", busy: true, checklist: { done: 2, total: 2 } },
    ] };
    holdApi((path) => (path === "/api/running" ? answer : undefined));
    const { runningView } = await import("../web/lib/running.ts");
    const { subagentGroupText, subagentProgressText } = await import("../web/lib/subagents.ts");
    const { priorityStalledText } = await import("../web/lib/priority.ts");
    const v = runningView(answer).sessions;
    await act(async () => { S.openRunning(); });
    await waitFor(() => expect(q('#rn-matrix .rn-row[data-sid="9"]')).not.toBeNull());
    const row = (sid: string) => q(`#rn-matrix .rn-row[data-sid="${sid}"]`);
    const parts = subagentProgressText(v[0].progress, now, { coarse: true }) as { kind: string; text: string }[];
    expect(parts.length).toBeGreaterThan(0);
    expect([...row("7").querySelectorAll(".rn-progress > span")].map((s) => [s.className, s.textContent])).toEqual(parts.map((p) => [`rn-progress-${p.kind}`, p.text]));
    expect([row("7").querySelector(".rn-agents-text")!.textContent, row("7").querySelector(".rn-note"), row("8").querySelector(".rn-note")!.textContent, row("9").querySelector(".rn-note"), row("9").querySelector(".rn-agents-text")!.textContent])
      .toEqual([subagentGroupText(v[0].agents), null, T("rn.linkedNote"), null, subagentGroupText(v[2].agents)]);
    const pill = row("7").querySelector('.rn-pill[data-kind="stalled"]') as HTMLElement;
    expect([pill.textContent, pill.title, pill.title.includes("kid")]).toEqual([T("rn.stalled"), priorityStalledText(v[0]), true]);
    // (Stage 11.7u, was ui-progress' parsed names) a plan's progress: the checklist pill, its numbers; the step now (or all
    // done) as its title, after the busy pill; none without a checklist
    const ck = (sid: string) => row(sid).querySelector('.rn-pill[data-kind="checklist"]') as HTMLElement | null;
    expect([ck("10")!.textContent, ck("10")!.title, ck("11")!.title, ck("7"), [...row("10").querySelectorAll(".rn-pill")].map((p) => p.getAttribute("data-kind"))])
      .toEqual([T("progress.rn", { done: 1, total: 3 }), T("progress.blockedNow", { step: "b" }), T("progress.allDone"), null, ["busy", "checklist"]]);
    await act(async () => { S.closeRunning(false); });
  });

  test("Stop: its POST, held while on its way; a failure's line; the last board shows at once at the next opening while it asks again", async () => {
    await fresh();
    const now = Date.now();
    let fail = false;
    const { held, posts } = holdApi((path) => (path === "/api/running" ? RUNNING(now) : fail ? Object.assign(new Error("nope"), { code: "" }) : undefined));
    await act(async () => { S.openRunning(); });
    await waitFor(() => expect(q('#rn-matrix .rn-row[data-sid="7"] .rn-stop')).not.toBeNull());
    await act(async () => { q(".rn-stop").click(); });
    expect([posts, (q(".rn-stop") as HTMLButtonElement).disabled]).toEqual([[["/api/sessions/7/abort", undefined]], true]);
    held[0]!.go({});
    await flush();
    fail = true;
    await act(async () => { S.closeRunning(false); });
    // the last board at once: drawn before openRunning returns
    S.openRunning();
    expect([$("rn-board").hidden, !!q('#rn-matrix .rn-row[data-sid="8"]'), $("rn-board").dataset.fresh]).toEqual([false, true, "0"]);
    await flush();
    await act(async () => { (q(".rn-stop") as HTMLButtonElement).click(); });
    await waitFor(() => expect($("rn-msg").textContent).toBe(T("rn.stopFailed", { error: "nope" })));
    expect((q(".rn-stop") as HTMLButtonElement).disabled).toBe(false);
  });

  test("the requests: an event while one is on its way still asks again soon (not the 5-15 s timer); a late answer to an older request is neither shown nor kept", async () => {
    await fresh();
    const tm = timers();
    try {
      const { held } = holdApi();
      await act(async () => { S.openRunning(); });
      await act(async () => { rec.sse.find(([e, , o]) => e === "sessions" && o === 132)![3]({}); }); // (#7 stopped meanwhile)
      expect(tm.delays()).toEqual([400]);
      await act(async () => { held[0]!.go({ sessions: [{ id: "7", busy: true }], schedules: [], now: 1 }); });
      expect(tm.delays()).toEqual([400]); // (the old code: [5000], the board said "at work" for 5 s more)
      await act(async () => { tm.fire(400); });
      expect(held.length).toBe(2);
      await act(async () => { held[1]!.go({ sessions: [{ id: "7" }], schedules: [], now: 2 }); });
      expect([S.rnStore.getState().view.sessions[0].busy, tm.delays()]).toEqual([false, [15000]]);
      // a request on its way holds the next (the timer's ask comes again after its answer); the answers are numbered
      await act(async () => { tm.fire(15000); });
      expect(held.length).toBe(3);
      await act(async () => { void RQ.loadRunning(); });
      expect(held.length).toBe(3);
      await act(async () => { held[2]!.go({ sessions: [{ id: "8", title: "third" }], schedules: [], now: 3 }); });
      expect(held.length).toBe(4); // (the waiting one goes now)
    } finally { tm.done(); }
  });

  test("pollLater / pollSoon (Stage 5.5y): the next ask; an event's ask soon, never put off by the next event", () => {
    const tm = timers();
    try {
      const p: { timer: any; due: number } = { timer: 0, due: 0 }, load = () => {};
      S.pollLater(p, 15000, load);
      expect([tm.delays(), p.due > Date.now()]).toEqual([[15000], true]);
      S.pollSoon(p, load);
      expect(tm.delays()).toEqual([400]);
      const due = p.due;
      S.pollSoon(p, load);
      S.pollSoon(null, load);
      expect([tm.delays(), p.due]).toEqual([[400], due]);
    } finally { tm.done(); }
  });
});

describe("the tabs and the subagents board", () => {
  test("the tabs: a click, the arrows, Home, End show the other (one layer, no history); only the tab shown asks; Alt+B closed / on sessions / on subagents", async () => {
    await fresh();
    const { held } = holdApi();
    await act(async () => { S.openRunning(); });
    await waitFor(() => expect($("rn-tab-subagents")).not.toBeNull());
    await act(async () => { $("rn-tab-subagents").click(); });
    expect([$("rn-board").dataset.tab, $("rn-tab-subagents").getAttribute("aria-selected"), $("rn-tab-subagents").tabIndex, $("rn-tab-sessions").tabIndex, $("sb-board").hidden, $("rn-pane-sessions").hidden, held.map((h) => h.path), rec.stack])
      .toEqual(["subagents", "true", 0, -1, false, true, ["/api/running", "/api/subagents/board"], ["running-now"]]);
    $("rn-tab-subagents").focus();
    await act(async () => { fireEvent.keyDown($("rn-tab-subagents"), { key: "ArrowLeft" }); });
    expect([$("rn-board").dataset.tab, document.activeElement === $("rn-tab-sessions")]).toEqual(["sessions", true]);
    await act(async () => { fireEvent.keyDown($("rn-tab-sessions"), { key: "End" }); });
    expect($("rn-board").dataset.tab).toBe("subagents");
    // Alt+B: on the subagents tab it closes; closed, it opens there; on the sessions tab, that tab
    // (happy-dom's getModifierState says AltGraph for any Alt: a browser's says it for AltGr only)
    const altB = () => { const e = new KeyboardEvent("keydown", { key: "b", code: "KeyB", altKey: true, bubbles: true, cancelable: true }); Object.defineProperty(e, "getModifierState", { value: () => false }); document.body.dispatchEvent(e); };
    await act(async () => { altB(); });
    expect($("rn-board").hidden).toBe(true);
    await act(async () => { altB(); });
    await waitFor(() => expect($("rn-board").dataset.tab).toBe("subagents"));
    await act(async () => { S.showTab("sessions"); });
    await act(async () => { altB(); });
    expect([$("rn-board").dataset.tab, document.activeElement === $("rn-tab-subagents")]).toEqual(["subagents", true]);
  });

  test("the board: its rows and squares, Needs you, the sub-tile, the filter and the search; a pick's card; the arrows move the selection and the focus; Esc in the search clears its words", async () => {
    await fresh();
    const BOARD_NOW = Date.now();
    holdApi((path) => (path === "/api/subagents/board" ? BOARD(BOARD_NOW) : path === "/api/running" ? RUNNING() : undefined));
    await act(async () => { S.openBoard(); });
    await waitFor(() => expect(q('#sb-main .sb-cell[data-id="70"]')).not.toBeNull());
    expect(document.activeElement === q('#sb-board [data-ui-key="sb-q"]')).toBe(true); // (a wide screen: the search)
    const cell = (id: string) => q(`#sb-main .sb-cell[data-id="${id}"]`);
    expect([cell("70").dataset.state, cell("71").dataset.state, cell("90").dataset.needs, q('#sb-main .sb-row[data-sid="9"] .sb-session').dataset.peek]).toEqual(["working", "done", "1", "9"]);
    // the first that needs you is picked: its card
    expect([cell("90").getAttribute("aria-pressed"), q("#sb-detail .sb-detail-name").textContent, q("#sb-detail .sb-error").textContent, !!q("#sb-detail .sb-dismiss"), q("#sb-needs .sb-needs-count").textContent]).toEqual(["true", "n90", "model said no", true, "1"]);
    expect(q('#sb-main .sb-tile[data-id="70"] .sb-tile-now').textContent).toBe("bash sleep 9");
    // a row's line: its counts as countsText says them
    expect(q('#sb-main .sb-row[data-sid="7"] .sb-row-summary').textContent).toBe(W.lib.countsText({ working: 1, done: 1 }, W.lib.BOARD_STATES));
    await act(async () => { q('#sb-summary .sb-filter[data-filter="working"]').click(); });
    expect([cell("71").dataset.dim, cell("70").dataset.dim, q('#sb-summary .sb-filter[data-filter="working"]').getAttribute("aria-pressed")]).toEqual(["1", undefined, "true"]);
    await act(async () => { q('#sb-summary .sb-filter[data-filter="working"]').click(); });
    const search = q('#sb-board [data-ui-key="sb-q"]') as HTMLInputElement;
    await act(async () => { fireEvent.change(search, { target: { value: "sleep" } }); });
    expect([cell("71").dataset.dim, cell("70").dataset.dim]).toEqual(["1", undefined]);
    let reached = 0;
    const onWin = () => { reached++; };
    addEventListener("keydown", onWin);
    await act(async () => { fireEvent.keyDown(search, { key: "Escape" }); });
    removeEventListener("keydown", onWin);
    expect([search.value, cell("71").dataset.dim, $("rn-board").hidden, reached]).toEqual(["", undefined, false, 0]);
    // a click picks; the arrows move the selection with the focus
    await act(async () => { cell("71").click(); });
    expect([q("#sb-detail .sb-detail-name").textContent, q("#sb-detail .sb-open").getAttribute("href"), q("#sb-detail .sb-open").dataset.peekKind]).toEqual(["n71", "#71", "subagent"]);
    cell("71").focus();
    await act(async () => { fireEvent.keyDown(cell("71"), { key: "ArrowLeft" }); });
    expect([cell("70").getAttribute("aria-pressed"), document.activeElement === cell("70"), q("#sb-detail .sb-now").textContent]).toEqual(["true", true, "bash sleep 9"]);
    // (Stage 5.2b, D273; restored 11.7i: was ui-subagents-board's text check) a working one's time runs from its run's start
    // (progress.since — a steer moves askedAt, not that), by the server's clock
    const when = q("#sb-detail .sb-when"), at = Number(when.dataset.at);
    expect([at === Number(BOARD_NOW) - 65_000, [65, 66].map((sec) => W.lib.fmtElapsed(sec * 1000)).includes(when.textContent)]).toEqual([true, true]);
    // Enter on a square: its preview over the board
    await act(async () => { fireEvent.keyDown(cell("70"), { key: "Enter" }); });
    expect([P.peekStore.getState().open, P.peekStore.getState().id, P.peekStore.getState().label, rec.opened]).toEqual([true, "70", "n70", ["peek:70"]]);
  });

  test("the card's Stop (a workflow node's cancels the node) and Dismiss: their POSTs, a refusal's line; a second click on a square opens it; a phone's card closes", async () => {
    await fresh();
    const now = Date.now();
    const data = BOARD(now);
    data.sessions[0]!.agents[0] = ag("70", "working", { askedAt: now - 5000, workflow: { run: "wf1", node: "n1", attempt: 1 } }) as any;
    let refuse = false;
    const { posts } = holdApi((path) => {
      if (path === "/api/subagents/board") return data;
      if (path === "/api/running") return RUNNING(now);
      if (path === "/api/subagents/dismiss") return refuse ? Object.assign(new Error("no"), { code: "" }) : { newer: true };
      return {};
    });
    await act(async () => { S.openBoard(); });
    await waitFor(() => expect(q('#sb-main .sb-cell[data-id="70"]')).not.toBeNull());
    await act(async () => { q("#sb-detail .sb-dismiss").click(); });
    await waitFor(() => expect($("sb-msg").textContent).toBe(T("sb.notDismissed", { name: "n90" })));
    expect(posts.at(-1)).toEqual(["/api/subagents/dismiss", { parent: "9", name: "n90", at: data.sessions[1]!.agents[0]!.answeredAt }]);
    refuse = true;
    await act(async () => { q("#sb-detail .sb-dismiss").click(); });
    await waitFor(() => expect($("sb-msg").textContent).toBe(T("sb.dismissFailed", { error: "no" })));
    await act(async () => { q('#sb-main .sb-cell[data-id="70"]').click(); });
    expect([q("#sb-detail .sb-stop").textContent, q("#sb-detail .sb-stop").title, q("#sb-detail .sb-open").dataset.peekKind]).toEqual([T("wf.cancelNode"), T("wf.cancelNodeTitle"), "workflow"]);
    await act(async () => { q("#sb-detail .sb-stop").click(); });
    await flush();
    expect(posts.at(-1)).toEqual(["/api/sessions/7/workflows/wf1/cancel", { nodes: ["n1"] }]);
    // a second click soon after: its preview
    await act(async () => { q('#sb-main .sb-cell[data-id="70"]').click(); });
    expect(P.peekStore.getState().id).toBe("70");
    await act(async () => { P.peekClose(false); });
    // a phone: the card's ✕ unpicks (nothing picked again until a pick)
    const mm = g.matchMedia;
    g.matchMedia = (qq: string) => ({ matches: qq === "(max-width: 699px)", media: qq, addEventListener() {}, removeEventListener() {} });
    try {
      await act(async () => { S.closeRunning(false); });
      await act(async () => { S.openBoard(); });
      await waitFor(() => expect(q("#sb-detail .sb-detail-close")).not.toBeNull());
      await act(async () => { q("#sb-detail .sb-detail-close").click(); });
      expect([$("sb-detail").hidden, document.querySelectorAll('#sb-main .sb-cell[aria-pressed="true"]').length]).toEqual([true, 0]);
    } finally { g.matchMedia = mm; }
  });

  test("the board's asks: only while its tab shows (another tab: its timer stops, its view kept); its state goes when the modal closes", async () => {
    await fresh();
    const tm = timers();
    try {
      const { held } = holdApi((path) => (path === "/api/running" ? RUNNING() : undefined));
      await act(async () => { S.openBoard(); });
      expect(held.map((h) => h.path)).toEqual(["/api/subagents/board"]);
      await act(async () => { held[0]!.go(BOARD()); });
      expect(tm.delays()).toEqual([3000]); // (one works: 3 s)
      await act(async () => { S.showTab("sessions"); });
      expect(tm.delays().includes(3000)).toBe(false);
      await act(async () => { rec.sse.find(([e, , o]) => e === "sessions" && o === 135)![3]({}); });
      expect(tm.delays().includes(400)).toBe(false); // (its tab hidden: nothing asked)
      expect(S.sbStore.getState().view).not.toBeNull();
      await act(async () => { S.closeRunning(false); });
      expect([S.sbStore.getState().on, S.sbStore.getState().view]).toEqual([false, null]);
    } finally { tm.done(); }
  });
});

// (Stage 10.0c, D470; design 9.8 F10·F11, mock d3) the board view: the sidebar's "List | Board" (place side.toggle), the
// board in the main place (main.board), the modal kept (Q2), "To review" = ended, unread, uncommitted changes (Q3)
describe("the board view", () => {
  test("the board: four columns, the sidebar a filter (#sidebar.bv-on while it shows: the list hidden by that, not a :has())", async () => {
    await fresh();
    const side = document.createElement("aside"), tog = document.createElement("div"), main = document.createElement("main");
    main.className = "main";
    side.className = "sidebar";
    side.id = "sidebar";
    side.append(tog);
    app.append(side, main);
    await W.partsKept("side.toggle", tog);
    await W.partsKept("main.board", main);
    const now = Date.now(), H = 3_600_000, list = sessionStores().list, was = list.getState();
    const opened: string[] = [];
    V.openSession = (id: string) => { opened.push(id); };
    V.setDrawer = () => {};
    const asks: string[] = [];
    setApi((path) => {
      asks.push(path);
      if (path === "/api/sessions/11/ask") return Promise.resolve({ asks: [{ id: "c1", questions: [{ header: "Retry", question: "Backoff or fixed?", options: [{ label: "Backoff" }, { label: "Fixed" }] }] }] });
      if (path === "/api/running") return Promise.resolve({ now, sessions: [
        { id: "13", title: "Busy one", busy: true, prompt: { text: "make the login form" }, agents: { working: 2, done: 1 }, progress: { turns: 3, tools: 7, now: { tool: "bash", arg: "bun test" } },
          // (Stage 10.8i, D536) its newest steps (one too many: three shown)
          steps: [{ tool: "read", arg: "old.ts", s: "ok", lines: 9 }, { tool: "edit", arg: "src/login.tsx", at: now, s: "ok", add: 12, del: 3 }, { tool: "bash", arg: "bun test src/login", at: now, s: "fail", exit: 1, pass: 12, failed: 2 }, { tool: "bash", arg: "bun run lint", at: now, s: "run" }] },
        { id: "19", title: "Lead", linked: true, agents: { working: 1 }, agentSteps: [{ name: "w1", step: { tool: "read", arg: "a.md", s: "ok", lines: 48 } }, { name: "bad", step: { tool: "x", s: "nope" } }] },
        { id: "16", title: "Read one" }], schedules: [{ sid: "16", id: "1", text: "check deps", next: now + H }] });
      if (path === "/api/sessions/14/changes") return Promise.resolve({ git: true, files: [{ path: "a.ts", added: 42, removed: 7 }, { path: "b.ts", added: 1 }], more: 0, piOnly: [] });
      if (path === "/api/sessions/15/changes") return Promise.resolve({ git: true, files: [], more: 0, piOnly: [] });
      return Promise.reject(new Error("HTTP 404"));
    });
    const realSet = g.setTimeout, retries: (() => void)[] = [];
    g.setTimeout = (fn: () => void, ms?: number, ...a: unknown[]) => (ms === 30_000 ? (retries.push(fn), 0) : realSet(fn, ms, ...a));
    try {
      await act(async () => {
        list.setState({
          projects: [{ id: "a", name: "web-app", color: "blue", path: "/w/a" }, { id: "b", name: "api", color: "green", path: "/w/b" }], since: 0, seen: { "16": now }, marked: new Set(),
          sessions: [
            { id: "11", title: "Ask one", projectId: "a", asking: true, updatedAt: now - 3 * 60_000 },
            { id: "12", title: "Failed one", projectId: "b", failed: "context_overflow", updatedAt: now - 8 * 60_000 },
            { id: "13", title: "Busy one", projectId: "a", busy: true, updatedAt: now },
            { id: "14", title: "Review one", projectId: "a", endedAt: now - 12 * 60_000, updatedAt: now - 12 * 60_000 },
            { id: "15", title: "Unread clean", projectId: "b", endedAt: now - H, updatedAt: now - H },
            { id: "16", title: "Read one", projectId: "b", endedAt: now - 30 * H, updatedAt: now - 30 * H },
            { id: "17", title: "Child", projectId: "a", link: { sessionId: "13" }, endedAt: now - 2 * H, updatedAt: now - 2 * H },
            { id: "19", title: "Lead", projectId: "b", linkedBusy: true, updatedAt: now - 60_000 },
            { id: "18", title: "Archived", projectId: "a", archived: true, endedAt: now, updatedAt: now },
          ],
        } as any);
      });
      // the toggle: List chosen, no board, #app as it was
      expect([$("bv-list").getAttribute("aria-selected"), $("bv-board").getAttribute("aria-selected"), q("#board-view")]).toEqual(["true", "false", null]);
      await act(async () => { $("bv-board").click(); });
      await waitFor(() => expect(q('#board-view .bv-col[data-col="review"] .bv-card')).not.toBeNull());
      const col = (c: string) => q(`#board-view .bv-col[data-col="${c}"]`);
      const ids = (c: string) => [...col(c).querySelectorAll("[data-id]")].map((e) => `${(e as HTMLElement).dataset.kind ?? "row"}:${(e as HTMLElement).dataset.id}`);
      // (Stage 10.1c, mock d3) a question's and a failure's cards are the home's (web/features/home: its lazy chunk)
      const cards = (c: string) => [...col(c).querySelectorAll<HTMLElement>(".hm-ask, .hm-fail")].map((e) => `${e.classList.contains("hm-ask") ? "ask" : "fail"}:${e.dataset.for}`);
      await waitFor(() => expect(q('#board-view .hm-ask[data-for="11"] .ask-question')?.textContent).toBe("Backoff or fixed?"));
      expect([$("bv-board").getAttribute("aria-selected"), [...document.querySelectorAll("#board-view .bv-col h2")].map((h) => h.firstChild!.textContent)])
        .toEqual(["true", [T("board.col.needs"), T("board.col.running"), T("board.col.review"), T("board.col.done")]]);
      // cards only for a question, a failure and a review; the running row with its mini log; Done's rows dated
      expect([cards("needs"), ids("running"), ids("review"), ids("done")]).toEqual([["ask:11", "fail:12"], ["row:13", "row:19"], ["review:14"], ["row:15", "row:17", "row:16"]]);
      // (Stage 10.1c, integrator) a board card's head: the project's dot (named) and the time, no project name — the title has the room
      const metas = [...col("needs").querySelectorAll(".hm-meta")].map((e) => e.textContent);
      expect([metas.length, metas.some((m) => m!.includes("·")), [...col("needs").querySelectorAll(".hm-dot")].every((d) => !!d.getAttribute("aria-label"))]).toEqual([2, false, true]);
      expect([col("needs").querySelector(".hm-fail .hm-fail-l code")?.textContent, col("needs").querySelectorAll(".btn-primary").length, col("review").querySelector(".bv-diff")!.textContent, col("done").querySelectorAll(".bv-when").length]).toEqual(["context_overflow", 1, "+43 −7", 3]);
      // (Stage 10.8i, D536, U1) the running row: its message on the row's second line; its newest three steps (verb,
      // target, result: a failure in red, an edit's +/−, the call at work); one meta line. A linked row: its working
      // child's newest step, by name
      const run13 = () => q('#board-view .bv-li[data-id="13"]').parentElement!;
      await waitFor(() => expect(run13().querySelectorAll(".bv-step").length).toBe(3));
      const lines = (el: Element) => [...el.querySelectorAll(".bv-step")].map((s) => [...s.children].map((c) => c.textContent));
      expect([run13().querySelector(".bv-li .bv-s2")!.textContent, run13().querySelector(".bv-steps")!.getAttribute("role"), run13().querySelector(".bv-steps")!.getAttribute("aria-label")]).toEqual(["make the login form", "list", T("board.r.steps")]);
      expect(lines(run13())).toEqual([
        [T("trace.edit"), "src/login.tsx", "+12 −3"],
        [T("trace.bash"), "bun test src/login", T("board.r.fail", { count: 2 })],
        [T("trace.bash"), "bun run lint", T("trace.running")],
      ]);
      const fails = [...run13().querySelectorAll(".st-fail")];
      expect([fails.length, fails[0]!.closest(".bv-step")!.getAttribute("data-s"), fails[0]!.getAttribute("title"), run13().querySelectorAll(".bv-step")[0]!.querySelector(".bv-add")!.textContent, run13().querySelectorAll(".bv-step")[0]!.querySelector(".bv-del")!.textContent])
        .toEqual([1, "fail", [T("board.r.fail", { count: 2 }), T("board.r.pass", { count: 12 }), T("board.r.exit", { code: 1 })].join(" · "), "+12", "−3"]);
      expect(run13().querySelectorAll(".bv-step")[1]!.getAttribute("aria-label")).toBe(`${T("trace.bash")} bun test src/login, ${[T("board.r.fail", { count: 2 }), T("board.r.pass", { count: 12 }), T("board.r.exit", { code: 1 })].join(" · ")}`);
      expect(run13().querySelector(".bv-meta")!.textContent).toBe([T("board.r.turns", { turns: 3 }), T("board.r.tools", { tools: 7 }), `${T("board.v.agents")} ${T("board.agents.working", { count: 2 })}`, `${T("board.v.agents")} ${T("board.agents.done", { count: 1 })}`].join(" · "));
      const run19 = q('#board-view .bv-li[data-id="19"]').parentElement!;
      expect([run19.querySelector(".bv-s2")!.textContent, lines(run19), run19.querySelectorAll(".st-fail").length]).toEqual([T("board.linked"), [["w1", T("trace.read"), "a.md", T("board.r.lines", { count: 48 })]], 0]);
      // a row's title previews (data-peek, D320); the changes asked once per ended unread run, not for a read one
      expect([q('#board-view .bv-li[data-id="13"] a.bv-t').dataset.peek, asks.filter((p) => p.endsWith("/changes")).sort()]).toEqual(["13", ["/api/sessions/14/changes", "/api/sessions/15/changes", "/api/sessions/17/changes"]]);
      // (Stage 11.6g, RV4 #6) a failed one (17's) is asked again at a redraw 30 s later (a restart: its count comes then)
      expect(retries.length).toBe(1);
      await act(async () => { for (const f of retries.splice(0)) f(); list.setState({ ...list.getState() }); });
      expect(asks.filter((p) => p === "/api/sessions/17/changes").length).toBe(2);
      // the sidebar is the filter: a project picks its sessions; the linked sessions off; the schedules
      // (Stage 11.7o, D588) the filter drawn marks the sidebar; running.css hides the list with it (as .sidebar:has(.bv-filter) did)
      const { decls, cssMentions } = await import("./helpers/sheet.ts");
      expect([side.classList.contains("bv-on"), decls(".sidebar.bv-on #sessions", { file: "features/running/running.css" }), cssMentions(":has(.bv-filter)", "features/running/running.css")]).toEqual([true, { display: "none" }, false]);
      expect([...document.querySelectorAll("#bv-filter .bv-f[data-project]")].map((b) => `${b.querySelector(".bv-ft")!.textContent}:${b.querySelector(".bv-fn")!.textContent}`)).toEqual([`${T("board.allProjects")}:8`, "web-app:4", "api:4"]);
      await waitFor(() => expect(q("#bv-filter .bv-sched .bv-ft")?.textContent).toBe("Read one"));
      await act(async () => { q('#bv-filter .bv-f[data-project="b"]').click(); });
      expect([q(".bv-scope").textContent, cards("needs"), ids("running"), ids("done")]).toEqual(["api", ["fail:12"], ["row:19"], ["row:15", "row:16"]]);
      await act(async () => { q('#bv-filter .bv-f[data-project=""]').click(); });
      await act(async () => { $("bv-expand").click(); });
      expect([$("bv-expand").getAttribute("aria-pressed"), ids("done")]).toEqual(["false", ["row:15", "row:16"]]);
      // the head's Details opens the Running now modal (kept, Q2)
      await act(async () => { $("bv-more").click(); });
      await waitFor(() => expect($("rn-board").hidden).toBe(false));
      await act(async () => { S.closeRunning(false); });
      // a failure's View log opens the session (the board goes when the open session changes: running/index.ts); a
      // row's Open opens it and goes back to the list
      await act(async () => { col("needs").querySelector<HTMLElement>(".hm-fail .hm-log")!.click(); });
      expect(opened).toEqual(["12"]);
      await act(async () => { S.showBoardView(false); });
      expect([S.bvStore.getState().on, q("#board-view"), q("#bv-filter"), side.classList.contains("bv-on")]).toEqual([false, null, null, false]);
    } finally {
      g.setTimeout = realSet;
      delete V.openSession;
      delete V.setDrawer;
      await act(async () => { list.setState(was); S.resetRunning(); });
      side.remove();
      main.remove();
    }
  });
});
