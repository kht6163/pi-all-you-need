// The session overview (Stage 9.9a, D464; design 9.8 §3c 9.9a, F4–F7, Q7, Q8, mock d5): the right panel's "Overview"
// tab (web/features/overview) registered on #aside, the top bar's ring (#meter) opening and closing it, its body's three
// groups (now, this session, settings) drawn from the stores the pills read, and its rows' buttons calling the features'
// own openers; (Stage 10.4k, D501) the context's breakdown drawn under the context row from the start (read while the
// overview shows, no Details, no panel of its own), the session's totals under the usage row.
// Chrome: tests/e2e.d/overview.ts, context-panel.ts.
// Run: bun test tests/web-overview.test.tsx
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { setPage } from "../web/core/page-ref.ts";
import { webEnv } from "./helpers/web.ts";
import { decls } from "./helpers/sheet.ts";

const W = await webEnv();
const { act, fireEvent } = W;
const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);
const $ = (id: string) => document.getElementById(id)!;

const page = { occasions: [] as string[], layers: [] as string[] };
const App = W.lib.hookRegistry(["state", "sessionOpen", "sessionClose", "sessionMenu", "launcher", "toolCard"]);
setPage({
  on: App.on, onSse: () => {}, emit: (n: string, ...a: unknown[]) => App.emit(n, ...a), overlay: () => {}, closeOverlays: (o: string) => { page.occasions.push(o); },
  backStack: { open: (k: string) => { page.layers.push(k); }, close: async (k: string) => { page.layers = page.layers.filter((x) => x !== k); }, has: () => false },
  currentSession: () => "1", currentProjectId: () => "p1", lastState: () => null, branchPickable: () => true,
  notice: () => {}, syncInert: () => {}, focusBack: (n: HTMLElement | null) => n?.focus(),
});
afterAll(() => { setPage(null); });

const { stores, setStores } = await import("../web/core/store.ts");
const S0 = stores(); // (the page's stores the parts subscribed to; webEnv makes fresh ones after each test)
beforeEach(() => { setStores(S0); });
const { asideOpen, closeAside, tabs } = await import("../web/features/aside/aside.ts");
const { cxp } = await import("../web/features/ctx/panel.ts");
const { changes } = await import("../web/features/changes/store.ts");
const { chip: schedChip } = await import("../web/features/schedules/store.ts");
const { memUi } = await import("../web/features/memory/calls.ts");
document.body.innerHTML = `<div id="app"><header><span id="goal-chip" class="work-wrap" hidden></span><button id="meter" class="meter" type="button" aria-expanded="false" hidden></button></header>
  <div id="aside" class="aside" hidden></div></div>`;
await act(async () => { await import("../web/features/aside/index.ts"); await import("../web/features/overview/index.ts"); });
await W.partsKept("aside", $("aside"));
await act(async () => { await import("../web/features/ctx/index.ts"); });
await W.partsKept("meter", $("meter"));
await act(async () => { await import("../web/features/progress/index.ts"); });
await W.partsKept("goal-chip", $("goal-chip"));

const USAGE = { input: 1200, output: 300, cacheRead: 0, cacheWrite: 0, cost: 0.42, context: 76_000, contextWindow: 200_000, compactAt: 180_000, compactBackgroundAt: 150_000 };
async function session(state: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  await act(async () => { stores().session.setState({ sid: "1", state: { items: [], ...state }, ...extra } as never); });
}
const click = (n: Element) => act(async () => { fireEvent.click(n); });
const texts = (sel: string) => [...document.querySelectorAll(sel)].map((n) => n.textContent);

describe("the overview tab (Stage 9.9a, D464)", () => {
  test("registered on #aside as \"overview\"; the ring opens it on its tab (aria-expanded) and closes it again", async () => {
    expect(tabs.map((x) => x.name)).toContain("overview");
    await session({ usage: USAGE });
    expect($("meter").hidden).toBe(false);
    await click($("meter"));
    await W.waitFor(() => expect(document.getElementById("ov")).not.toBeNull());
    expect([asideOpen(), $("aside").hidden, $("meter").getAttribute("aria-expanded"), $("aside-tab-overview").textContent, $("aside-tab-overview").getAttribute("aria-selected")])
      .toEqual(["overview", false, "true", tt("overview.tab"), "true"]);
    await click($("meter"));
    expect([asideOpen(), $("aside").hidden, $("meter").getAttribute("aria-expanded")]).toEqual([null, true, "false"]);
  });

  test("(Stage 11.7h) open, #app's data-aside is on and moves .main's right edge before it (an attribute, not html:has(#aside))", async () => {
    await session({ usage: USAGE });
    expect($("app").hasAttribute("data-aside")).toBe(false);
    await click($("meter"));
    await W.waitFor(() => expect($("aside").hidden).toBe(false));
    expect($("app").hasAttribute("data-aside")).toBe(true);
    // (Stage 12.4n) the open tab's name on #app as it opens (its width: a tab's CSS reads it, changes.css)
    expect($("app").getAttribute("data-aside-tab")).toBe("overview");
    await act(async () => { closeAside(); });
    expect([$("aside").hidden, $("app").hasAttribute("data-aside"), $("app").getAttribute("data-aside-tab")]).toEqual([true, false, ""]);
    const { decls, cssMentions } = await import("./helpers/sheet.ts");
    expect(decls("#app[data-aside] .main", { wrap: "@media (min-width: 900px)", file: "features/aside/aside.css" })).toEqual({ "margin-right": "calc(min(var(--panel-w), calc(100vw - 16px)) + 8px)" });
    expect(cssMentions(":has(#aside", "features/aside/aside.css")).toBe(false);
  });

  test("its body: now, this session, settings — the rows say what the pills said", async () => {
    await session({ usage: USAGE, progress: { done: 3, total: 7, now: "write the tests", steps: [] }, instructions: "be brief" }, { queuedCount: 2 });
    await act(async () => {
      schedChip.setState({ list: [{ id: "a", at: Date.now() + 60_000 } as never, { id: "b", paused: true } as never] });
      memUi.setState({ chip: { projectId: "p1", pending: 1 } } as never);
      changes.setState({ counts: { 1: 3 } });
      stores().topbar.setState({ pill: { text: "piayn/4", title: "a worktree", detached: false, preparing: false } });
    });
    await click($("meter"));
    await W.waitFor(() => expect(document.getElementById("ov")).not.toBeNull());
    expect(texts(".ov-h")).toEqual([tt("overview.now"), tt("overview.session"), tt("overview.settings")]);
    expect([...document.querySelectorAll(".ov-kv")].map((n) => n.id)).toEqual(["ov-doing", "ov-progress", "ov-queue", "ov-context", "ov-cost", "ov-changes", "ov-branch",
      "ov-memory", "ov-instructions", "ov-schedules", "ov-where", "ov-prw"]);
    const v = (id: string) => $(`ov-${id}`).querySelector(".ov-v")!.firstChild!.textContent;
    const view = W.lib.meterView(USAGE);
    expect([v("progress"), v("queue"), v("context"), v("cost"), v("changes"), v("branch"), v("memory"), v("instructions"), v("schedules"), v("where"), v("prw")]).toEqual([
      tt("progress.chip", { done: 3, total: 7 }), tt("overview.queued", { count: 2 }), view.pctText, view.short, tt("overview.files", { count: 3 }), "piayn/4",
      tt("mem.chip", { count: 1 }), tt("overview.instrOwn"), tt("overview.scheduled", { count: 2 }), tt("overview.local"), tt("overview.off")]);
    // (Stage 10.4k, D501) the context row: Summarize and New context (no Details); its breakdown right under it, the
    // session's totals under the usage row (its one word, the cost; no small line with the tokens again)
    // (Stage 10.4y, D509) Compact context: the session menu's name for the same dialog (its title, the live line's too)
    expect(texts("#ov-context .ov-a")).toEqual([tt("menu.compact"), tt("overview.newContext")]);
    // a phone's row with buttons (a finger's, taller than its words): its name, value and buttons on one middle line
    // (Stage 11.7e, D585) overview.css parsed (tests/helpers/sheet.ts): the rules' declarations under their condition
    const OV = "features/overview/overview.css", ov = (sel: string, wrap?: string) => decls(sel, { file: OV, wrap }) ?? {};
    expect(ov(".ov-kv:has(> .ov-acts)", "@media (max-width: 899px)")["align-items"]).toBe("center");
    // (Stage 10.6l) a narrow panel (1440 px with the third column): the value keeps 5em ("3 %" on one line) and the
    // buttons that do not fit after it go to a line of their own, at its right end (never past the panel)
    expect([ov(".ov-kv")["flex-wrap"], ov(".ov-v").flex, ov(".ov-v")["min-width"], ov(".ov-acts")["margin-left"]]).toEqual(["wrap", "1 1 0", "5em", "auto"]);
    await W.waitFor(() => expect(document.querySelector("#ov-context + #ov-cx")).not.toBeNull());
    expect([view.short, $("ov-cost").querySelector(".ov-v small"), !!document.querySelector("#ov-cost + #cxp-usage")]).toEqual(["≈$0.42", null, true]);
    await act(async () => { closeAside(); });
  });

  test("(D501) the context's breakdown: read when the overview opens, drawn under the context row (no Details, no layer); closed: the reads stop", async () => {
    await session({ usage: USAGE });
    W.fakeApi({ "/api/sessions/1/context": { model: "m1", context: 76_000, contextWindow: 200_000, compactAt: 180_000, compactBackgroundAt: 150_000, measured: true,
      system: { tokens: 6000, sections: [] }, messages: { tokens: 70_000, count: 4 }, largest: [] } });
    await click($("meter"));
    await W.waitFor(() => expect(document.querySelector("#ov-cx .cxp-rows")).not.toBeNull());
    expect([W.calls.filter((c: string) => c.includes("/context")).length, cxp.getState().sid, document.getElementById("ov-context-more"), page.layers]).toEqual([1, "1", null, []]);
    expect([...document.querySelectorAll("#ov-cx .cxp-rows > .cxp-row .cxp-sw")].map((n) => n.className.replace(/.*cxp-c-/, ""))).toEqual(["system", "messages"]);
    expect(document.getElementById("ov-context-reset")!.textContent).toBe(tt("overview.newContext"));
    await act(async () => { closeAside(); });
    expect([cxp.getState().sid, document.getElementById("ov-cx")]).toEqual([null, null]);
  });

  test("the changes row's Review opens Changes on this session", async () => {
    await session({ usage: USAGE });
    await click($("meter"));
    await W.waitFor(() => expect(document.getElementById("ov-changes-review")).not.toBeNull());
    W.fakeApi({ "/api/sessions/1/changes": { git: true, files: [], piOnly: [] } });
    await click($("ov-changes-review"));
    expect([changes.getState().open, changes.getState().sid]).toEqual([true, "1"]);
    await act(async () => { changes.setState({ open: false }); closeAside(); });
  });

  test("(Stage 10.8d, R104 #8) the running commands: a row in Now while any runs (the \"!cmd\" and the agent's background tasks); Open goes where they are listed — the third column (the overview closes, the column unfolded), a phone's sheet", async () => {
    const { saStore, sheetStore, saSheetClose, LP_KEY } = await import("../web/features/subagents/store.ts");
    const { bg } = await import("../web/features/background/store.ts");
    const { areaChunk } = await import("../web/features/subagents/LpSheet.tsx");
    await session({ usage: USAGE });
    await click($("meter"));
    await W.waitFor(() => expect(document.getElementById("ov")).not.toBeNull());
    expect(document.getElementById("ov-cmds")).toBe(null); // (none runs)
    await act(async () => {
      saStore.setState({ shell: { command: "sleep 30", at: Date.now() } });
      bg.setState({ session: { running: 2, tasks: [{ id: "t1", command: "bun test", status: "running" }, { id: "t2", command: "tail -f x", status: "running" }] } as never });
    });
    expect([...$("ov-h-now").parentElement!.querySelectorAll(".ov-kv")].map((n) => n.id)).toEqual(["ov-doing", "ov-cmds", "ov-queue"]);
    const row = $("ov-cmds");
    expect([row.querySelector(".ov-k")!.textContent, row.querySelector(".ov-v")!.textContent, $("ov-cmds-open").textContent]).toEqual([tt("lp.cmds"), tt("lp.cmdCount", { count: 3 }), tt("overview.open")]);
    // a wide screen: the overview closes (the column comes back under it), unfolded, its first command focused
    localStorage.setItem(LP_KEY, "closed");
    await areaChunk;
    await click($("ov-cmds-open"));
    await W.waitFor(() => expect(localStorage.getItem(LP_KEY)).toBe("open"));
    expect(asideOpen()).toBe(null);
    // a phone: the sheet that lists them
    const mm = window.matchMedia;
    try {
      (window as any).matchMedia = (q: string) => ({ ...mm.call(window, q), matches: q.includes("max-width: 899px") });
      await click($("meter"));
      await W.waitFor(() => expect(document.getElementById("ov-cmds-open")).not.toBeNull());
      await click($("ov-cmds-open"));
      expect([sheetStore.getState().open, asideOpen()]).toEqual([true, "overview"]);
    } finally {
      (window as any).matchMedia = mm;
      await act(async () => { saSheetClose(false); saStore.setState({ shell: null }); bg.setState({ session: null }); closeAside(); });
      localStorage.removeItem(LP_KEY);
    }
  });

  test("(OV2) the work's Details: the progress popover in the overview (the steps, Hide focused); Esc closes it, the focus back on Details", async () => {
    await session({ usage: USAGE, progress: { done: 1, total: 2, now: "b", source: "answer", steps: [{ text: "a", state: "done" }, { text: "b", state: "open" }] } });
    await click($("meter"));
    await W.waitFor(() => expect(document.getElementById("ov-progress-more")).not.toBeNull());
    // the row's bar: a track and its fill (half)
    expect([$("ov-progress").querySelectorAll(".prog-bar").length, $("ov-progress").querySelector(".prog-bar-fill")!.getAttribute("width")]).toEqual([1, "12"]);
    const more = $("ov-progress-more");
    more.focus();
    await click(more);
    await W.waitFor(() => expect(document.querySelector("#ov #progress-pop:not([hidden])")).not.toBeNull());
    expect([more.getAttribute("aria-expanded"), texts("#progress-pop .pp-text"), document.activeElement === document.querySelector("#progress-pop .pp-hide")]).toEqual(["true", ["a", "b"], true]);
    await act(async () => { fireEvent.keyDown($("progress-pop"), { key: "Escape" }); });
    expect([$("progress-pop").hidden, more.getAttribute("aria-expanded"), document.activeElement === more]).toEqual([true, "false", true]);
    await act(async () => { closeAside(); });
  });

  test("(OV2) the panel's tabs by their order: Overview (10) first, a tab with none after the ordered ones in the order they came; (Stage 12.3d, D626) a tab with `shown` only while it says so (it cannot be opened meanwhile), kept while open", async () => {
    const { asideTab, asideTabsShown, asideRefresh, openAside } = await import("../web/features/aside/aside.ts");
    const C = () => null;
    let on = false;
    try {
      await act(async () => {
        asideTab("zz-later", () => "z", async () => ({ default: C }));
        asideTab("zz-mid", () => "m", async () => ({ default: C }), 20);
        asideTab("zz-first", () => "f", async () => ({ default: C }), 5);
        asideTab("zz-when", () => "w", async () => ({ default: C }), 30, () => on);
      });
      expect(tabs.map((x) => x.name)).toEqual(["zz-first", "overview", "zz-mid", "zz-when", "zz-later"]);
      expect(asideTabsShown().map((x) => x.name)).toEqual(["zz-first", "overview", "zz-mid", "zz-later"]);
      await act(async () => { openAside("zz-when"); });
      expect(asideOpen()).toBe(null);
      on = true;
      await act(async () => { asideRefresh(); openAside("zz-when"); });
      await W.waitFor(() => expect(document.querySelector("#aside-tab-zz-when[aria-selected=true]")).not.toBeNull());
      on = false;
      await act(async () => { asideRefresh(); });
      expect([asideOpen(), !!document.getElementById("aside-tab-zz-when"), asideTabsShown().map((x) => x.name).includes("zz-when")]).toEqual(["zz-when", true, true]);
      await act(async () => { closeAside(); });
      expect(asideTabsShown().map((x) => x.name).includes("zz-when")).toBe(false);
    } finally {
      await act(async () => { closeAside(); });
      for (const n of ["zz-later", "zz-mid", "zz-first", "zz-when"]) { const i = tabs.findIndex((x) => x.name === n); if (i >= 0) tabs.splice(i, 1); }
    }
  });

  test("no session: one line, no rows", async () => {
    await act(async () => { stores().session.setState({ sid: null, state: null } as never); });
    await act(async () => { (await import("../web/features/aside/aside.ts")).openAside("overview"); });
    await W.waitFor(() => expect(document.getElementById("ov-none")).not.toBeNull());
    expect([$("ov-none").textContent, document.querySelectorAll(".ov-kv").length]).toEqual([tt("overview.noSession"), 0]);
    await act(async () => { closeAside(); });
  });
});
