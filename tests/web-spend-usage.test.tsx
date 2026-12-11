// related: whole-tree web/features/spend/
// Spend's Usage dialog, the header chip, /spend and the "spend" switch as React (Stage 3.4h–3.4i; React since Stage 8.7f,
// was app.d/spend.js): web/features/spend in happy-dom with a fake api and a fake vanilla page (its hub, overlay
// registry, SSE, commands, back stack). Replaces tests/ui-spend.test.ts's page tests (the chip's and the dialog's source
// lines, the registrations, the /spend runner, the switch harness over extSwitchSource, a row on a fake DOM) and
// spend's rows of tests/ui-sheets.test.ts: the same things, run. Chrome: tests/e2e.d/spend.ts.
// Run: bun test tests/web-spend-usage.test.tsx
import { afterAll, afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./helpers/env.ts";
import { code, tsFiles } from "./helpers/code-ast.ts";
import { spriteSource } from "./helpers/source.ts";
import { callWith, names } from "./helpers/ast-names.ts";
import { webEnv } from "./helpers/web.ts";
import { setPage } from "../web/core/page-ref.ts";
import { stores as sessionStores } from "../web/core/store.ts";

const W = await webEnv();
const { act, waitFor, fireEvent } = W;
const g = globalThis as any;
const UI = W.lib;
const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);

const page = {
  hooks: new Map<string, (...a: any[]) => any>(),
  sse: new Map<string, (ev: { data: unknown }) => any>(),
  overlays: [] as [string, Record<string, number>, () => void][],
  commands: new Map<string, (arg: unknown, sid: string) => any>(),
  layers: [] as string[],
  notices: [] as string[],
  did: [] as string[],
  // (Stage 8.8r) the open session: the session store's sid (what the q–z features read; W.keep puts it back after
  // each test's fresh stores) and the stand-in's currentSession
  sid: "7",
  get current() { return this.sid; },
  set current(sid: string) { this.sid = sid; sessionStores().session.setState({ sid }); },
};
const app = document.createElement("div");
app.id = "app";
const goal = document.createElement("span");
goal.id = "goal-chip";
const sched = document.createElement("button");
sched.id = "sched-chip";
app.append(goal, sched);
const opener = document.createElement("button");
opener.id = "opener";
app.append(opener);
document.body.append(app);
setPage({
  on: (name: string, fn: any, order: number) => page.hooks.set(`${name} ${order}`, fn),
  onSse: (event: string, fn: any, o: { stream: string; order: number }) => page.sse.set(`${event} ${o.order} ${o.stream}`, fn),
  overlay: (name: string, o: { close: () => void; closeOn: Record<string, number> }) => page.overlays.push([name, o.closeOn, o.close]),
  command: (name: string, run: any) => page.commands.set(name, run),
  backStack: { open: (k: string) => { page.layers.push(k); }, close: async (k: string) => { page.layers = page.layers.filter((x) => x !== k); }, has: (k: string) => page.layers.includes(k) },
  sheetOpener: () => { const a = document.activeElement; return a && a !== document.body ? a : null; },
  focusBack: (n: HTMLElement | null) => { n?.focus(); return !!n; },
  currentSession: () => page.current,
  notice: (m: () => string, kind: string) => page.notices.push(`${kind}:${m()}`),
  openSettings: (tab: string) => page.did.push(`settings:${tab}`),
  leaveSettings: () => page.did.push("leave"),
});
afterAll(() => { setPage(null); });
W.keep(() => sessionStores().session.setState({ sid: page.sid }));
await act(async () => { await import("../web/features/spend/index.ts"); });
const S = { ...(await import("../web/features/spend/store.ts")), ...(await import("../web/features/spend/usage.ts")) };
// (Stage 8.9h, D438) the chip's part (place topbar.afterGoal: drawn here in a box right after #goal-chip) and the
// dialog's (place layers: it portals itself to the body), drawn for the whole file as the page keeps them
const afterGoal = document.createElement("span"), layers = document.createElement("div");
goal.after(afterGoal);
document.body.append(layers);
await W.partsKept("topbar.afterGoal", afterGoal);
await W.partsKept("layers", layers);
const { port } = await import("../web/core/ports.ts");
const { setApi } = await import("../web/core/api.ts");
const { stores } = await import("../web/core/store.ts");
const { pageCommands } = await import("../web/core/commands.ts");

/** GET /api/sessions/<id>/spend's answer. */
const SESSION = (o: any = {}) => ({
  enabled: true, used: 3000, own: 2000, limit: 0, limitUsed: 2000, limits: {},
  models: [{ key: "piayn-stub/stub", input: 2000, output: 1000, tokens: 3000, unpriced: 3000 }],
  children: [{ id: "9", name: "helper", tokens: 1000, deleted: true }], moreChildren: 2, ...o,
});
type Call = { path: string; method: string; body: any };
let calls: Call[] = [];
let answers: Record<string, any> = {};
let switches: any = { extensions: [{ id: "spend", on: true }] };
let limit = 0;
beforeEach(() => {
  calls = []; page.notices = []; page.did = []; page.current = "7"; limit = 0;
  switches = { extensions: [{ id: "spend", on: true }] };
  answers = {};
  setApi(async (path, init) => {
    const c = { path, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null };
    calls.push(c);
    if (path === "/api/extensions") return switches;
    const m = /^\/api\/sessions\/(\w+)\/spend$/.exec(path);
    if (!m) throw new Error("HTTP 404");
    if (c.method === "POST") limit = c.body.limit ?? 0;
    const a = answers[m[1]!];
    if (a instanceof Error) throw a;
    return SESSION({ limit, ...(a || {}) });
  });
});
afterEach(async () => { await act(async () => { S.closeSpendDialog(false); S.resetUsage(); S.resetSpend(); }); });
const $ = (id: string) => document.getElementById(id) as HTMLElement;
const key = (k: string) => document.querySelector(`#spd-body [data-ssp-key="${k}"]`) as HTMLButtonElement | null;
const shown = () => !$("spend-dialog").hidden;
const settle = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); });
const open = async (sid = "7") => {
  opener.focus();
  await act(async () => { S.openSpendDialog(sid); });
  await waitFor(() => expect(document.querySelector("#spd-body .ssp-big")).not.toBeNull());
};
/** The open session's state (state 195); the loads it starts answered in the same act. */
const state = (st: unknown) => act(async () => { page.hooks.get("state 195")!(st); for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0)); });
const field = () => $("spd-limit") as HTMLInputElement;

describe("Stage 8.7f: the Usage dialog, the chip, /spend and the switch (React)", () => {
  test("registrations at app.d/spend.js's orders; the chip right after #goal-chip; the dialog's frame; the gauge in the sprite; app.d/spend.js gone", async () => {
    for (const k of ["sessionMenu 75", "launcher 75", "state 195", "sessionOpen 205", "sessionClose 165"]) expect([k, page.hooks.has(k)]).toEqual([k, true]);
    expect([...page.hooks.keys()].some((k) => k.startsWith("relocalize"))).toBe(false); // (useT draws it again)
    expect(page.overlays.find((o) => o[0] === "spend")![1]).toEqual({ login: 75, hashchange: 35, "open:overlay": 25, "open:menu": 25, "open:launcher": 45, "open:settings": 55, settings: 45 });
    expect([...page.sse.keys()].sort()).toEqual(["extensions 115 both", "open 125 both"]);
    expect([pageCommands().commandRun("spend") === S.spendCommand, page.commands.size]).toEqual([true, 0]); // (the page's registry since Stage 8.7c)
    const chip = $("spend-chip");
    expect([goal.nextElementSibling === afterGoal && chip.parentElement === afterGoal, chip.className, chip.hidden, chip.getAttribute("aria-haspopup"), chip.type]).toEqual([true, "pill spend-chip", true, "dialog", "button"]);
    const box = $("spend-dialog");
    expect([box.className, box.hidden, box.parentElement === document.body, box.querySelector(".cf-backdrop")!.id, box.querySelector(".cf-panel")!.className, box.querySelector(".cf-panel")!.getAttribute("aria-labelledby")])
      .toEqual(["confirm spend-dialog", true, true, "spend-backdrop", "cf-panel spd-panel", "spd-title"]);
    // (Stage 11.7d, D585: the sprite parsed)
    const gauge = new DOMParser().parseFromString(spriteSource(), "image/svg+xml").getElementById("i-gauge")!;
    expect([gauge.tagName, gauge.getAttribute("viewBox"), [...gauge.children].map((p) => `${p.tagName}:${p.getAttribute("d")}`)]).toEqual(["symbol", "0 0 24 24", ["path:m12 14 4-4", "path:M3.34 19a10 10 0 1 1 17.32 0"]]);
    expect(existsSync(join(ROOT, "public", "app.d", "spend.js"))).toBe(false);
    // the bridge: no vanilla ext adapters left; Settings > Extensions' list reaches the switch through the port (Stage 8.9h)
    // (Stage 11.7d, D585: lent.ts parsed — its functions and calls)
    const LENT = ["web/core/page/lent.ts"], lent = names(LENT);
    expect([["extSwitches", "extEventBody", "openExtension"].filter((f) => lent.fns.has(f)), lent.calls.filter((c) => c === "spendFromExtList")]).toEqual([[], []]);
    expect(callWith(LENT, "callPort", "spendFromExtList") + callWith(LENT, "bridgeCall", "spendFromExtList")).toBe(1);
    expect([port("spendFromExtList"), ((await W.exposed()).spend as { store: unknown }).store]).toEqual([S.spendFromExtList, S.usage]);
    // no markup from strings in the feature
    expect(["innerHTML", "dangerouslySetInnerHTML", "style"].filter((n) => code(tsFiles("web/features/spend")).names.has(n))).toEqual([]);
  });

  test("opened (the session menu's Usage): a layer, #app inert, Close focused; the session's lifetime usage — totals, own and subagents', per model, its subagents; Esc closes, the focus back", async () => {
    stores().list.setState({ sessions: [{ id: "7", title: "Fix it" } as any] });
    page.hooks.get("sessionMenu 75")!({ item: (o: any) => { expect([o.act, o.icon, o.label, o.hidden]).toEqual(["spend", "gauge", "spend.menu", false]); opener.focus(); act(() => o.run({ id: "7" })); } });
    expect([shown(), page.layers, $("app").inert, document.activeElement === $("spd-close")]).toEqual([true, ["spend"], true, true]);
    expect([$("spd-title").textContent, $("spd-close").getAttribute("aria-label")]).toEqual([tt("spend.dialogTitle"), tt("spend.close")]);
    await waitFor(() => expect(document.querySelector("#spd-body .ssp-big")).not.toBeNull());
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(["GET /api/sessions/7/spend"]);
    expect([document.querySelector(".spd-session")!.textContent, document.querySelector("#spd-body .ssp-big-n")!.textContent, document.querySelector("#spd-body .ssp-unpriced")!.textContent])
      .toEqual(["Fix it", "3k", tt("spend.noEstimate")]);
    expect([...document.querySelectorAll("#spd-body > .field-hint")].map((p) => p.textContent)).toContain(tt("spend.ownAndSub", { own: "2k", sub: "1k" }));
    const row = document.querySelector('#spd-body .ssp-row[data-key="piayn-stub/stub"]')!;
    expect([row.querySelector(".ssp-tok")!.textContent, row.querySelector(".ssp-cost")!.textContent, (row.querySelector(".ssp-cost") as HTMLElement).title, (row.querySelector(".ssp-fill") as HTMLElement).dataset.pct]).toEqual(["3k", "—", tt("spend.priceNone"), "100"]);
    const kid = document.querySelector(".spd-kid")!;
    expect([kid.textContent, (kid.querySelector(".ssp-mark") as HTMLElement).dataset.mark]).toEqual([`helper${tt("spend.deleted")}1k`, "deleted"]);
    expect([...document.querySelectorAll("#spd-body .field-hint")].map((p) => p.textContent)).toEqual(expect.arrayContaining([tt("spend.moreChildren", { count: 2 }), tt("spend.lifetime"), tt("spend.limit.none")]));
    expect(document.querySelector(".ssp-off")).toBeNull();
    // Tab stays in the panel (past the last stop: Close)
    key("dlg-tab")!.focus();
    act(() => { fireEvent.keyDown(key("dlg-tab")!, { key: "Tab" }); });
    expect(document.activeElement === $("spd-close")).toBe(true);
    act(() => { fireEvent.keyDown($("spd-close"), { key: "Escape" }); });
    expect([shown(), page.layers, $("app").inert, document.activeElement === opener, $("spd-body")]).toEqual([false, [], false, true, null]); // (its inside only while open)
  });

  test("the limit: a bad value says so (no request), Set posts {limit}; reached: Raise prefilled half again, No limit; a failure says why; the field kept while typed", async () => {
    await open();
    act(() => { fireEvent.change(field(), { target: { value: "lots" } }); });
    act(() => { fireEvent.keyDown(field(), { key: "Enter" }); });
    expect([document.querySelector(".spd-lmsg")!.textContent, document.querySelector(".spd-lmsg")!.className, document.activeElement === field()]).toEqual([tt("spend.limit.bad"), "pv-meta spd-lmsg error", true]);
    expect(calls.filter((c) => c.method === "POST")).toEqual([]);
    act(() => { fireEvent.change(field(), { target: { value: "1k" } }); });
    await act(async () => { key("dlg-set")!.click(); });
    await waitFor(() => expect(document.querySelector(".spd-lmsg")!.textContent).toBe(tt("spend.limit.saved", { limit: 1000 })));
    expect(calls.filter((c) => c.method === "POST").map((c) => c.body)).toEqual([{ limit: 1000 }]);
    // used 2000 of 1000: over — the bar, the warning, Raise, the field prefilled, No limit; the focus on the field
    expect([document.querySelector(".spd-limit .ssp-lbar")!.getAttribute("data-level"), document.querySelector(".spd-limit .ssp-lwarn")!.textContent, key("dlg-set")!.textContent, field().value, !!key("dlg-none"), document.activeElement === field()])
      .toEqual(["over", tt("spend.limit.over"), tt("spend.limit.raise"), UI.fmtTokens(UI.raiseLimit(1000, 2000)), true, true]);
    expect(document.querySelector(".spd-limit .ssp-lline")!.textContent).toBe(tt("spend.limit.used", { used: "2k", limit: "1k" }));
    await act(async () => { key("dlg-none")!.click(); });
    await waitFor(() => expect(document.querySelector(".spd-lmsg")!.textContent).toBe(tt("spend.limit.removed")));
    expect([calls.filter((c) => c.method === "POST").at(-1)!.body, key("dlg-none"), key("dlg-set")!.textContent]).toEqual([{ limit: null }, null, tt("spend.limit.set")]);
    // a refusal: its code's text
    const refusal = Object.assign(new Error("bad"), { code: "spend_bad_limit" });
    setApi(async () => { throw refusal; });
    act(() => { fireEvent.change(field(), { target: { value: "5" } }); });
    await act(async () => { key("dlg-set")!.click(); });
    await waitFor(() => expect(document.querySelector(".spd-lmsg")!.textContent).toBe(UI.requestErrorText("spend_bad_limit", "bad")));
    expect([field().value, field().disabled]).toEqual(["5", false]);
  });

  test("a session under another's limit: its line and a way to that session's dialog, in place (one layer, the opener kept); today's limit", async () => {
    answers["7"] = { limits: { session: { of: "3", used: 5000, limit: 4000 }, daily: { used: 10, limit: 100 } } };
    await open();
    const lines = [...document.querySelectorAll("#spd-body .ssp-lline")].map((p) => p.textContent);
    expect(lines).toEqual([tt("spend.limit.parent", { used: "5k", limit: "4k" }), tt("spend.limit.daily", { used: "10", limit: "100" })]);
    await act(async () => { key("dlg-parent")!.click(); });
    await waitFor(() => expect(S.usage.getState().dlg?.view).not.toBeNull());
    expect([S.usage.getState().dlg!.sid, page.layers, !!key("dlg-parent"), calls.at(-1)!.path, document.activeElement === $("spd-close")]).toEqual(["3", ["spend"], false, "/api/sessions/3/spend", true]);
    act(() => { $("spd-close").click(); });
    expect([shown(), document.activeElement === opener]).toEqual([false, true]);
  });

  test("the chip: the state's limit (warn from 80 %, the daily scope, over), a press opens the dialog; hidden with the switch off and when another session opens; a load failure", async () => {
    const chip = $("spend-chip");
    await state({ spend: { used: 900, limit: 1000 } });
    expect([chip.hidden, chip.textContent, chip.dataset.level, chip.dataset.scope, chip.title, chip.getAttribute("aria-label") === chip.title, !!chip.querySelector('use[href="#i-gauge"]')])
      .toEqual([false, tt("spend.chip", { used: "900", limit: "1k" }), "warn", "session", tt("spend.chipSession", { used: "900", limit: "1,000" }), true, true]);
    await state({ spend: { used: 1, limit: 1000, of: "3", daily: { used: 100, limit: 100 } } });
    expect([chip.dataset.scope, chip.dataset.level, chip.title]).toEqual(["daily", "over", `${tt("spend.chipDaily", { used: "100", limit: "100" })} ${tt("spend.chipOver")}`]);
    answers["7"] = new Error("HTTP 500");
    chip.focus();
    await act(async () => { chip.click(); });
    await waitFor(() => expect($("spd-body").textContent).toContain(tt("spend.loadFailed")));
    act(() => { fireEvent.keyDown($("spd-close"), { key: "Escape" }); });
    expect(document.activeElement === chip).toBe(true);
    act(() => { S.usage.setState({ on: false }); });
    expect(chip.hidden).toBe(true);
    act(() => { S.usage.setState({ on: true }); });
    expect(chip.hidden).toBe(false);
    // another session opens: the chip goes, an open dialog of another session closes
    delete answers["7"];
    await open("7");
    act(() => { page.hooks.get("sessionOpen 205")!("8"); });
    expect([chip.hidden, shown()]).toEqual([true, false]);
    // the open one closes: its dialog closes
    await open("8");
    act(() => { page.hooks.get("sessionClose 165")!("8"); });
    expect(shown()).toBe(false);
  });

  test("new usage loads the dialog again once a second; a new limit loads it at once", async () => {
    await open();
    await state({ usage: { input: 1, output: 1 } });
    // (Stage 9.4d) the app's 1 s timer on a fake clock (a real 1050 ms wait raced it; the load's chunk came after)
    const n = calls.length;
    jest.useFakeTimers();
    try {
      for (const input of [5, 9]) await act(async () => { page.hooks.get("state 195")!({ usage: { input, output: 1 } }); }); // (one load for both)
      await act(async () => { jest.advanceTimersByTime(999); });
      expect(calls.length).toBe(n);
      await act(async () => { jest.advanceTimersByTime(1); });
    } finally { jest.useRealTimers(); }
    await waitFor(() => expect(calls.slice(n).map((c) => c.path)).toEqual(["/api/sessions/7/spend"]));
    await state({ usage: { input: 9, output: 1 }, spend: { used: 1, limit: 10 } });
    await state({ usage: { input: 9, output: 1 }, spend: { used: 2, limit: 10 } });
    await waitFor(() => expect(calls.slice(n + 1).map((c) => c.path)).toEqual(["/api/sessions/7/spend"])); // (its load's chunk)
  });

  test("/spend: no argument opens the dialog, \"off\" removes, a number sets (a notice), anything else says how", async () => {
    const run = pageCommands().commandRun("spend")!;
    await act(async () => { await run("", "7"); });
    expect(shown()).toBe(true);
    await act(async () => { S.closeSpendDialog(false); });
    await run("off", "7");
    await run("2m", "7");
    const how = await run("lots", "7");
    expect([typeof how, how()]).toEqual(["function", tt("spend.cmdUsage")]);
    expect(calls.filter((c) => c.method === "POST").map((c) => [c.path, c.body])).toEqual([["/api/sessions/7/spend", { limit: null }], ["/api/sessions/7/spend", { limit: 2_000_000 }]]);
    expect(page.notices).toEqual([`info:${tt("spend.limit.removed")}`, `info:${tt("spend.limit.saved", { limit: 2_000_000 })}`]);
  });

  test("the switch: read at each stream's open (an event meanwhile wins), from events and Settings > Extensions' list; off: the menu entry, the launcher and the chip hide, the dialog says so with a way to Extensions", async () => {
    const list = (on: boolean) => ({ extensions: [{ id: "sample", on: true }, { id: "spend", on }], rev: 2 });
    const menu = () => { let h: boolean | undefined; page.hooks.get("sessionMenu 75")!({ item: (o: any) => { h = o.hidden; } }); return h; };
    const launcher = () => { const got: string[] = []; page.hooks.get("launcher 75")!({ act: (label: string, icon: string, run: () => void, more: any) => { got.push(`${label}|${icon}|${more.keywords}`); run(); } }); return got; };
    switches = list(false);
    await act(async () => { await page.sse.get("open 125 both")!({ data: "" }); });
    expect([S.usage.getState().on, menu(), calls.map((c) => c.path)]).toEqual([false, true, ["/api/extensions"]]);
    expect(launcher()).toEqual([]);
    // an event while a GET is in flight wins over its late answer
    let release!: (v: unknown) => void;
    setApi(() => new Promise((r) => { release = r; }));
    const p = act(async () => { await page.sse.get("open 125 both")!({ data: "" }); });
    act(() => { page.sse.get("extensions 115 both")!({ data: JSON.stringify(list(true)) }); });
    release(list(false));
    await p;
    expect([S.usage.getState().on, menu()]).toEqual([true, false]);
    let enabled = true;
    setApi(async (path) => { calls.push({ path, method: "GET", body: null }); return SESSION({ enabled }); });
    expect(await act(async () => launcher())).toEqual([`${tt("spend.launcher")}|gauge|spend usage tokens cost price budget`]);
    await waitFor(() => expect(shown()).toBe(true)); // (the launcher's run: the open session's dialog)
    expect(page.did).toEqual(["leave"]);
    // the tab's list (Settings > Extensions) sets it; a known one changing loads the open dialog again
    await waitFor(() => expect(document.querySelector("#spd-body .ssp-big")).not.toBeNull());
    const n = calls.length;
    enabled = false;
    act(() => { S.spendFromExtList(list(false)); });
    await waitFor(() => expect(document.querySelector("#spd-body .ssp-off")).not.toBeNull());
    expect([calls.slice(n).map((c) => c.path), document.querySelector(".ssp-off")!.textContent, key("dlg-ext")!.textContent]).toEqual([["/api/sessions/7/spend"], tt("spend.offSession"), tt("spend.openExtensions")]);
    act(() => { key("dlg-ext")!.click(); });
    expect([shown(), page.did.at(-1)]).toEqual([false, "settings:extensions"]);
    // "All usage": Settings > Spend
    await open();
    act(() => { key("dlg-tab")!.click(); });
    expect([shown(), page.did.at(-1)]).toEqual([false, "settings:spend"]);
  });
});
