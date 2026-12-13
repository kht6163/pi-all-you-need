// related: whole-tree web/features/agent-graph/ web/lib/agent-graph.ts
// The agent map (Stage 11.9y, D607; a pane beside the conversation since Stage 12.0c, D610): web/features/agent-graph in happy-dom (the page's one root, W.shell) with the
// open session's state in the session store and a fake api. The plan's band first (a linked session's card a peek link,
// mine a focusable box that opens to its note), the run a node handed work to under it (its Fold), the agents no node
// names, an ended run folded; the graph view's edges (one path per `after`), the list view's "← t1" and no SVG (kept in
// this browser); the store's next state redraws a card's state; Retry posts the node; no button in a link; the workflow
// card's and the Agents group's ways in. The pure side: tests/web-agent-graph.test.ts; Chrome: tests/e2e.d/agent-graph.ts.
// Run: bun run t tests/web-agent-graph.test.tsx
import { afterAll, describe, expect, test } from "bun:test";
import { webEnv } from "./helpers/web.ts";
import { setPage } from "../web/core/page-ref.ts";
import { stores } from "../web/core/store.ts";

const W = await webEnv();
const { act, waitFor } = W;
setPage({ currentRow: () => ({ id: "5", title: "pay refactor" }) });
afterAll(() => { setPage(null); });
const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);

await act(async () => { await import("../web/features/agent-graph/index.ts"); });
const { openAgentMap, closeAgentMap, agm } = await import("../web/features/agent-graph/store.ts");
const { agmSession, agmState, MAP_MIN } = await import("../web/features/agent-graph/auto.ts");

const node = (id: string, state: string, extra: Record<string, unknown> = {}) => ({ id, title: `title ${id}`, state, ...extra });
function mapState(): any {
  return {
    progress: { done: 1, total: 4, source: "todo", steps: [], nodes: [
      node("t1", "done", { note: "read every file of the payment module" }),
      node("t2", "doing", { after: ["t1"], since: Date.now() - 5000 }),
      node("t4", "doing", { after: ["t1"], by: { subagent: "runner" } }),
      node("t7", "doing", { by: { workflow: "auth" } }),
    ] },
    subagents: [{ name: "runner", id: "11", status: "working" }, { name: "loose", id: "12", status: "idle" }, { name: "wf-a", id: "21", status: "working" }],
    linkedProgress: { 11: { turns: 1, tools: 2, since: 1, now: { tool: "bash", arg: "bun test" }, todo: { done: 2, total: 4 } } },
    workflows: [
      { id: "wf1", name: "auth", status: "running", waves: { total: 2, current: 1 }, nodes: [
        { id: "a", state: "running", wave: 1, dependsOn: [], sessionId: "21", startedAt: 10 },
        { id: "b", state: "failed", wave: 2, dependsOn: ["a"], retryable: true, error: "broke" },
      ] },
      { id: "wf2", name: "lint", status: "completed", endedAt: 5, waves: { total: 1, current: 1 }, nodes: [{ id: "x", state: "completed", wave: 1, dependsOn: [] }] },
    ],
  };
}
const setState = (s: unknown) => act(() => { stores().session.setState({ sid: "5", state: s }); });
const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
const band = (id: string) => $(`#amap-map [data-band="${id}"]`);
async function open(s: unknown = mapState()) {
  await W.shell();
  await setState(s);
  await act(async () => { openAgentMap(); });
  await waitFor(() => expect($("#amap-map .amap-body")).not.toBeNull());
}

describe("the agent map pane", () => {
  // (Stage 12.0c, D610) old code: no #amap-btn, no pane column, no automatic opening (the sheet only)
  test("a pane in #app: the top bar's button, opened by itself once a plan with open steps shows, the person's closing kept per session, Esc", async () => {
    try { localStorage.clear(); } catch {}
    await W.shell();
    await act(async () => { stores().session.setState({ sid: "5", state: {} }); });
    const btn = $("#amap-btn") as HTMLButtonElement;
    expect([btn.hidden, $("#amap-map")!.parentElement!.id, $("#amap-map")!.hidden]).toEqual([true, "app", true]);
    // a plan, all done: no automatic opening; the button shows
    const done = { progress: { done: 1, total: 1, source: "todo", steps: [], nodes: [node("t1", "done")] } };
    await setState(done);
    await act(async () => { agmState(done); });
    await waitFor(() => expect([btn.hidden, agm.getState().open]).toEqual([false, false])); // (the button: the pane's chunk, fetched at the first idle)
    // open steps: it opens by itself, the focus stays where it was; the column on #app, the edge a separator
    const s = mapState();
    await setState(s);
    btn.blur();
    await act(async () => { agmState(s); });
    await waitFor(() => expect($("#amap-map .amap-body")).not.toBeNull());
    const sep = $("#amap-map .amap-sep")!;
    expect([$("#amap-map")!.hidden, $("#app")!.classList.contains("amap-on"), btn.getAttribute("aria-pressed"), document.activeElement === $("#amap-map"), JSON.parse(localStorage.getItem("piayn.agmap.pane")!)])
      .toEqual([false, true, "true", false, { 5: 1 }]);
    expect([sep.getAttribute("role"), sep.getAttribute("aria-orientation"), sep.getAttribute("aria-valuemin"), Number(sep.getAttribute("aria-valuenow")) >= MAP_MIN, sep.getAttribute("aria-label")]).toEqual(["separator", "vertical", String(MAP_MIN), true, tt("ag.resize")]);
    // Esc in it: closed, remembered (no automatic opening again), the focus to the button (it was opened by itself)
    await act(async () => { $("#amap-map")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await waitFor(() => expect($("#amap-map")!.hidden).toBe(true));
    expect([$("#app")!.classList.contains("amap-on"), document.activeElement, JSON.parse(localStorage.getItem("piayn.agmap.pane")!)]).toEqual([false, btn, { 5: 0 }]);
    await act(async () => { agmState(s); });
    expect(agm.getState().open).toBe(false);
    // another session with no record opens by itself; back to 5: closed as left; to 6 again: open as left
    await act(async () => { stores().session.setState({ sid: "6", state: s }); agmSession("6"); agmState(s); });
    expect(agm.getState().open).toBe(true);
    await act(async () => { stores().session.setState({ sid: "5", state: s }); agmSession("5"); });
    expect(agm.getState().open).toBe(false);
    await act(async () => { stores().session.setState({ sid: "6", state: s }); agmSession("6"); });
    expect(agm.getState().open).toBe(true);
    // the button: a person's opening moves the focus in, its click closes
    await act(async () => { btn.click(); });
    expect([agm.getState().open, JSON.parse(localStorage.getItem("piayn.agmap.pane")!)]).toEqual([false, { 5: 0, 6: 0 }]);
    await act(async () => { btn.click(); });
    await waitFor(() => expect(document.activeElement).toBe($("#amap-map")));
    await act(async () => { $("#amap-map .amap-x")!.click(); });
    expect([agm.getState().open, document.activeElement]).toEqual([false, btn]);
    await act(async () => { stores().session.setState({ sid: "5", state: s }); });
  });

  test("the bands: the plan first, the run under t7, the agents no node names, the ended run folded; cards: a peek link or a box", async () => {
    try { localStorage.clear(); } catch {}
    await open();
    expect($("#amap-map")!.hidden).toBe(false);
    expect($("#amap-title")!.textContent).toBe(tt("ag.title")); // (Stage 12.0c: beside its session, no session's title)
    expect([...document.querySelectorAll<HTMLElement>("#amap-map [data-band]")].map((b) => b.dataset.band)).toEqual(["todo", "run:wf1", "agents", "run:wf2"]);
    expect(band("todo")!.querySelector(".amap-bs")!.textContent).toBe([tt("todo.done", { done: 1, total: 4 }), tt("todo.handed", { count: 2 })].join(" · "));
    // t4 (a subagent's): a peek link with its plan row and what it does; t2 (mine): a focusable box
    const t4 = band("todo")!.querySelector<HTMLAnchorElement>('[data-f="todo/t4"]')!;
    expect([t4.tagName, t4.getAttribute("href"), t4.dataset.peek, t4.dataset.peekKind, t4.dataset.peekName, t4.className]).toEqual(["A", "#11", "11", "subagent", "runner", "amap-n amap-t amap-n--delegated"]);
    expect(t4.querySelector(".amap-l3")!.textContent).toBe("bash bun test · ☑ 2/4");
    const t1 = band("todo")!.querySelector<HTMLElement>('[data-f="todo/t1"]')!;
    expect([t1.tagName, t1.tabIndex, t1.getAttribute("aria-expanded")]).toEqual(["DIV", 0, "false"]);
    await act(async () => { t1.click(); });
    expect([t1.getAttribute("aria-expanded"), t1.querySelector(".amap-note")!.textContent]).toEqual(["true", "read every file of the payment module"]);
    // the run under t7 (its Fold folds it), the agents (folded while the plan shows: only "loose", not the run's node), the ended run folded
    expect(band("run:wf1")!.closest(".amap-band--sub, [data-band='todo']")).not.toBeNull();
    const a = band("run:wf1")!.querySelector<HTMLAnchorElement>('[data-f="wf1/a"]')!;
    expect([a.tagName, a.dataset.peek, a.dataset.peekKind, a.dataset.peekName]).toEqual(["A", "21", "workflow", "auth · a"]);
    expect(band("agents")!.querySelector(".amap-tog")!.getAttribute("aria-expanded")).toBe("false");
    await act(async () => { band("agents")!.querySelector<HTMLElement>(".amap-tog")!.click(); });
    expect([...band("agents")!.querySelectorAll<HTMLElement>("[data-f]")].map((n) => n.dataset.f)).toEqual(["agent/12"]);
    expect(band("run:wf2")!.querySelector("[data-f]")).toBeNull();
    const fold = band("todo")!.querySelector<HTMLElement>(".amap-fold")!;
    await act(async () => { fold.click(); });
    expect(band("run:wf1")).toBeNull();
    await act(async () => { band("todo")!.querySelector<HTMLElement>(".amap-fold")!.click(); });
    expect(band("run:wf1")).not.toBeNull();
    // no button inside a link
    expect(document.querySelectorAll("#amap-map a button").length).toBe(0);
    await act(async () => { closeAgentMap(); });
    expect($("#amap-map")!.hidden).toBe(true);
  });

  test("the graph view: one edge per after, the columns left to right; the list view: no SVG, \"← t1\", kept in this browser", async () => {
    try { localStorage.clear(); } catch {}
    await open();
    const todo = band("todo")!;
    expect(todo.querySelector(".amap-graph")!.querySelectorAll("svg.amap-edges path").length).toBe(2);
    const x = (k: string) => (todo.querySelector<HTMLElement>(`[data-k="${k}"]`)!.style.transform.match(/translate\((\d+)px/) ?? [])[1];
    expect([x("t1"), x("t2"), x("t4")]).toEqual(["0", "208", "208"]);
    expect([...todo.querySelector(".amap-graph")!.querySelectorAll(".amap-col-h")].map((h) => h.textContent)).toEqual(["1", "2"]);
    expect([...band("run:wf1")!.querySelectorAll(".amap-col-h")].map((h) => h.textContent)).toEqual([tt("ag.wave", { n: 1 }), tt("ag.wave", { n: 2 })]);
    await act(async () => { [...document.querySelectorAll<HTMLElement>(".amap-seg-b")].find((b) => b.textContent === tt("ag.viewList"))!.click(); });
    expect([document.querySelectorAll("#amap-map svg.amap-edges").length, localStorage.getItem("piayn.agmap.view")]).toEqual([0, "list"]);
    const s = mapState();
    s.progress.nodes[0] = node("t1", "open");
    await setState(s);
    expect(band("todo")!.querySelector('[data-f="todo/t2"] .amap-l3')!.textContent).toBe(tt("ag.needs", { ids: "t1" }));
    expect(band("todo")!.querySelector('[data-f="todo/t2"]')!.className).toBe("amap-n amap-t amap-n--waiting");
    await act(async () => { closeAgentMap(); });
    await act(async () => { openAgentMap(); });
    await waitFor(() => expect($("#amap-map .amap-body")).not.toBeNull());
    expect(document.querySelectorAll("#amap-map svg.amap-edges").length).toBe(0);
    localStorage.removeItem("piayn.agmap.view");
    await act(async () => { closeAgentMap(); });
  });

  test("the next state redraws a card's state; Retry posts the node; nothing to show: the empty line", async () => {
    try { localStorage.clear(); } catch {}
    await open();
    const s = mapState();
    s.subagents[0] = { name: "runner", id: "11", status: "idle", answeredAt: Date.now() };
    await setState(s);
    expect(band("todo")!.querySelector('[data-f="todo/t4"]')!.className).toBe("amap-n amap-t amap-n--reported");
    W.fakeApi({ "/api/sessions/5/workflows/wf1/retry": {} });
    await act(async () => { band("run:wf1")!.querySelector<HTMLElement>(".amap-retry")!.click(); });
    await waitFor(() => expect(W.calls).toEqual(["/api/sessions/5/workflows/wf1/retry"]));
    await setState({});
    expect([$("#amap-map .amap-empty")!.textContent, document.querySelectorAll("#amap-map [data-band]").length]).toEqual([tt("ag.empty"), 0]);
    await act(async () => { closeAgentMap(); });
  });

  test("opened for a run: that run's band shows unfolded (an ended one too)", async () => {
    try { localStorage.clear(); } catch {}
    await W.shell();
    await setState(mapState());
    await act(async () => { openAgentMap({ run: "wf2" }); });
    await waitFor(() => expect(band("run:wf2")?.querySelector('[data-f="wf2/x"]')).not.toBeNull());
    expect(agm.getState().run).toBe("wf2");
    await act(async () => { closeAgentMap(); });
  });
});
