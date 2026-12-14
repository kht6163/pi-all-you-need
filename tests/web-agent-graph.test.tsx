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
// (Stage 12.0d) the page's back stack: the phone's map screen is one layer (`close`: what Back does)
const layers: [string, () => void][] = [];
setPage({ currentRow: () => ({ id: "5", title: "pay refactor" }), backStack: {
  open: (k: string, c: () => void) => { if (!layers.some(([x]) => x === k)) layers.push([k, c]); },
  close: async (k: string) => { const i = layers.findIndex(([x]) => x === k); if (i >= 0) layers.splice(i, 1); },
  has: (k: string) => layers.some(([x]) => x === k),
} });
afterAll(() => { setPage(null); });
const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);

await act(async () => { await import("../web/features/agent-graph/index.ts"); });
const { openAgentMap, closeAgentMap, agm } = await import("../web/features/agent-graph/store.ts");
const { agmSession, agmState, MAP_MIN } = await import("../web/features/agent-graph/auto.ts");
const { BOX, GRAPH_WIDTH } = await import("../web/lib/agent-graph.ts");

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
    // (Stage 12.2a, D621) its name: "Work map" as it is in every language (a tool's name), the button its icon and the name
    const L = (globalThis as any).PiaynLocales;
    expect(Object.keys(L).sort().map((l) => [l, L[l]["ag.title"], L[l]["ag.map"], L[l]["todo.openMap"], ["ag.switch", "ag.resize", "ag.mapChanged", "ag.openTitle"].filter((k) => !L[l][k].includes("Work map"))]))
      .toEqual(["en", "ja", "ko", "zh-CN"].map((l) => [l, "Work map", "Work map", "Work map", []]));
    expect([btn.getAttribute("aria-label"), btn.querySelector(".amap-btn-t")?.textContent, !!btn.querySelector("svg.i")]).toEqual(["Work map", "Work map", true]);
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

  test("the graph view: one edge per after, the levels top to bottom (Stage 12.1o, D617); the list view: no SVG, \"← t1\", kept in this browser", async () => {
    try { localStorage.clear(); } catch {}
    await open();
    const todo = band("todo")!;
    expect(todo.querySelector(".amap-graph")!.querySelectorAll("svg.amap-edges path").length).toBe(2);
    // not measured here (no layout): the band is GRAPH_WIDTH wide — two cards a line; t1 and t7 the first level, t2 and t4 under them
    const at = (k: string) => { const s = todo.querySelector<HTMLElement>(`[data-k="${k}"]`)!.style; return [...(s.transform.match(/translate\((\d+)px, (\d+)px\)/) ?? []).slice(1).map(Number), s.width]; };
    const [x1, y1, w] = at("t1"), [x7, y7] = at("t7"), [x2, y2] = at("t2"), [x4, y4] = at("t4");
    expect([y1 === y7, x1! < x7!, y2! > y1!, y2 === y4, x2 === x1, x4 === x7, w]).toEqual([true, true, true, true, true, true, `${Math.floor((GRAPH_WIDTH - BOX.gapX) / 2)}px`]);
    expect([...todo.querySelector(".amap-graph")!.querySelectorAll<HTMLElement>(".amap-col-h")].map((h) => Number(h.style.transform.match(/translate\(0, (\d+)px\)/)?.[1]) < y2!)).toEqual([true, true]);
    expect(todo.querySelector<HTMLElement>(".amap-cards")!.style.width).toBe(`${GRAPH_WIDTH}px`);
    // the head's List | Graph shows at every width (the graph is no wider than its band)
    expect(document.querySelectorAll("#amap-map .amap-seg-b").length).toBe(2);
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

  // (Stage 12.0d, D611) old code: no #amap-sw, the phone's pane over the whole screen (no layer, no dot)
  test("a phone: the [Conversation | Map] switch in the top bar, the map screen in the log's place (one history step: Back, Esc, Conversation), the dot when the plan changes", async () => {
    try { localStorage.clear(); } catch {}
    const vp = (width: number, height = 800) => act(() => { (window as any).happyDOM.setViewport({ width, height }); });
    const was = [innerWidth, innerHeight];
    await vp(390);
    try {
      await W.shell();
      await act(async () => { stores().session.setState({ sid: "5", state: {} }); agmSession("5"); agmState({}); });
      const sw = $("#amap-sw")!, btn = $("#amap-btn") as HTMLButtonElement;
      expect([sw.hidden, sw.parentElement!.classList.contains("topbar") || !!sw.closest(".topbar")]).toEqual([true, true]);
      // a plan shows: the switch (not the desktop's button), no automatic opening on a phone — a dot on Map (the plan is new)
      const s = mapState();
      await setState(s);
      await act(async () => { agmState(s); });
      await waitFor(() => expect(sw.hidden).toBe(false));
      const chat = sw.querySelector<HTMLButtonElement>(".amap-sw-chat")!, map = sw.querySelector<HTMLButtonElement>(".amap-sw-map")!;
      expect([btn.hidden, agm.getState().open, sw.getAttribute("role"), sw.getAttribute("aria-label"), chat.textContent, chat.getAttribute("aria-pressed"), map.textContent, map.getAttribute("aria-pressed"), !!map.querySelector(".amap-dot")])
        .toEqual([true, false, "group", tt("ag.switch"), tt("ag.chat"), "true", tt("ag.map"), "false", true]);
      expect(map.getAttribute("aria-label")).toBe(tt("ag.mapChanged"));
      // the same plan again: nothing new (the dot stays until the map shows)
      await act(async () => { agmState(mapState()); });
      expect([agm.getState().open, agm.getState().dot]).toEqual([false, true]);
      // Map: the map screen (no edge, the log's place: #app.amap-phone), one layer, the dot gone
      await act(async () => { map.click(); });
      await waitFor(() => expect($("#amap-map .amap-body")).not.toBeNull());
      expect([$("#amap-map")!.hidden, $("#app")!.classList.contains("amap-phone"), $("#app")!.classList.contains("amap-on"), $("#amap-map .amap-sep"), layers.map(([k]) => k), map.getAttribute("aria-pressed"), chat.getAttribute("aria-pressed"), !!map.querySelector(".amap-dot")])
        .toEqual([false, true, false, null, ["agent-map"], "true", "false", false]);
      // Back (the layer's close): the conversation again, the focus to where it was opened from
      await act(async () => { layers[0][1](); });
      await waitFor(() => expect(layers.length).toBe(0));
      expect([$("#amap-map")!.hidden, $("#app")!.classList.contains("amap-phone"), chat.getAttribute("aria-pressed"), document.activeElement]).toEqual([true, false, "true", map]);
      // Conversation returns too; Esc on the switch or in the map too
      await act(async () => { map.click(); });
      await act(async () => { chat.click(); });
      await waitFor(() => expect([agm.getState().open, layers.length]).toEqual([false, 0]));
      await act(async () => { map.click(); });
      await act(async () => { sw.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
      await waitFor(() => expect([agm.getState().open, layers.length, document.activeElement]).toEqual([false, 0, chat]));
      await act(async () => { map.click(); });
      await act(async () => { $("#amap-map")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
      await waitFor(() => expect([agm.getState().open, layers.length]).toEqual([false, 0]));
      // the plan changes while the conversation shows: the dot again (still no switch); a state with no change: none
      const s2 = mapState();
      s2.progress.nodes[1] = node("t2", "done", { after: ["t1"] });
      await setState(s2);
      await act(async () => { agmState(s2); });
      expect([agm.getState().open, !!map.querySelector(".amap-dot"), map.getAttribute("aria-label")]).toEqual([false, true, tt("ag.mapChanged")]);
      await act(async () => { map.click(); });
      await act(async () => { chat.click(); agmState(s2); });
      expect([agm.getState().open, agm.getState().dot, map.getAttribute("aria-label")]).toEqual([false, false, null]);
      // a way in (a workflow card's Graph): the map screen with that run; another session: closed, no dot
      await act(async () => { openAgentMap({ run: "wf1" }); });
      await waitFor(() => expect([$("#amap-map")!.hidden, layers.length]).toEqual([false, 1]));
      await act(async () => { agmState(mapState()); });
      await act(async () => { stores().session.setState({ sid: "6", state: s }); agmSession("6"); agmState(s); });
      await waitFor(() => expect([agm.getState().open, agm.getState().dot, layers.length]).toEqual([false, false, 0]));
    } finally {
      await act(async () => { closeAgentMap(); stores().session.setState({ sid: "5", state: {} }); });
      await vp(was[0], was[1]);
    }
  });

  // (Stage 12.0f, D614) old code: the to-do card and the run's band show the node twice
  test("a to-do node by {workflow, node}: one card, that node's (its session, its state, its Retry); the run's band without it", async () => {
    try { localStorage.clear(); } catch {}
    const s = mapState();
    s.progress.nodes[3] = node("t7", "open", { by: { workflow: "auth", node: "b" } });
    s.progress.nodes.push(node("t8", "open", { by: { workflow: "auth", node: "a" } }));
    await open(s);
    expect([...document.querySelectorAll<HTMLElement>("#amap-map [data-band]")].map((b) => b.dataset.band)).toEqual(["todo", "agents", "run:wf2"]);
    expect(document.querySelectorAll('#amap-map [data-f^="wf1/"]').length).toBe(0);
    const t8 = band("todo")!.querySelector<HTMLAnchorElement>('[data-f="todo/t8"]')!;
    expect([t8.tagName, t8.dataset.peek, t8.dataset.peekKind, t8.dataset.peekName, t8.className]).toEqual(["A", "21", "workflow", "auth · a", "amap-n amap-t amap-n--delegated"]);
    expect(t8.querySelector(".amap-by")!.textContent).toBe(`${tt("wf.card", { name: "auth" })} · a`);
    const t7 = band("todo")!.querySelector<HTMLElement>('[data-f="todo/t7"]')!;
    expect([t7.tagName, t7.className]).toEqual(["DIV", "amap-n amap-t amap-n--failed"]);
    W.fakeApi({ "/api/sessions/5/workflows/wf1/retry": {} });
    await act(async () => { t7.parentElement!.querySelector<HTMLElement>(".amap-retry")!.click(); });
    await waitFor(() => expect(W.calls).toEqual(["/api/sessions/5/workflows/wf1/retry"]));
    expect(document.querySelectorAll("#amap-map a button").length).toBe(0);
    await act(async () => { closeAgentMap(); });
  });

  test("(Stage 12.0g, D615) a worktree node's card has its branch chip: in the run's band, and on the to-do card that is that node's", async () => {
    try { localStorage.clear(); } catch {}
    const s = mapState();
    s.workflows[0].nodes[0].branch = "piayn/21";
    await open(s);
    const chip = $('#amap-map [data-f="wf1/a"] .amap-wt')!;
    expect([chip.textContent, chip.title, !!$('#amap-map [data-f="wf1/b"] .amap-wt')]).toEqual(["piayn/21", "piayn/21", false]);
    await act(async () => { closeAgentMap(); });
    const m = mapState();
    m.workflows[0].nodes[0].branch = "piayn/21";
    m.progress.nodes.push(node("t8", "open", { by: { workflow: "auth", node: "a" } }));
    await open(m);
    expect(band("todo")!.querySelector('[data-f="todo/t8"] .amap-wt')!.textContent).toBe("piayn/21");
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
