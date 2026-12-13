// related: web/lib/agent-graph.ts src/shared/todo.ts src/workflow-graph.ts
// The agent map's pure side (Stage 11.9y, D607; web/lib/agent-graph.ts): the state read safely, the bands (the plan
// first, a run a node handed work to under it, the agents no node names, the ended runs), the columns (the server's wave
// for a run), the barycenter order (fewer crossings), the same layout for the same input, a cycle or an unknown id not
// throwing, the states' symbols and classes. No DOM. The sheet: tests/web-agent-graph.test.tsx; Chrome: tests/e2e.d/agent-graph.ts.
// Run: bun run t tests/web-agent-graph.test.ts
import { describe, expect, test } from "bun:test";
import { BOX, TODO_SYMBOL, agState, agentMap, crossings, layoutGraph, mapFollow, mapHas, mapProgress, mapTodo, todoWaits } from "../web/lib/agent-graph.ts";
import { compileWorkflow } from "../src/workflow-graph.ts";

const node = (id: string, state: string, extra: Record<string, unknown> = {}) => ({ id, title: `title ${id}`, state, ...extra });
/** MKA's data: nine nodes, 2/9 done, two handed off, one to check. */
function mka(): any {
  return {
    progress: {
      done: 2, total: 9, source: "todo", steps: [],
      nodes: [
        node("t1", "done"), node("t3", "done"),
        node("t7", "doing", { by: { workflow: "auth" } }),
        node("t2", "doing", { after: ["t1"] }),
        node("t4", "doing", { after: ["t3"], by: { subagent: "test-runner" }, since: 100 }),
        node("t8", "blocked", { after: ["t1"], note: "no access" }),
        node("t5", "open", { after: ["t2", "t4"] }),
        node("t6", "open", { after: ["t5", "t7"] }),
        node("t9", "open", { after: ["t6"], by: { team: "dave" } }),
      ],
    },
    subagents: [
      { name: "test-runner", id: "11", status: "idle", answeredAt: 200 },
      { name: "loose", id: "12", status: "working" },
      { name: "gone", id: "13", status: "deleted" },
      { name: "wf-a", id: "21", status: "working" },
    ],
    team: { role: "lead", members: [{ name: "alice", id: "31", status: "working" }, { name: "carol", id: "32", status: "idle" }], relay: { sent: 0, max: 20 } },
    linkedProgress: { 12: { turns: 2, tools: 3, since: 5, now: { tool: "bash", arg: "ls" }, stalled: 900, todo: { done: 2, total: 4 }, lastAt: 50, tokens: 7 } },
    workflows: [
      { id: "wf1", name: "auth", status: "running", waves: { total: 2, current: 1 }, nodes: [
        { id: "a", state: "running", wave: 1, dependsOn: [], sessionId: "21", startedAt: 10, model: "p/sonnet" },
        { id: "b", state: "pending", wave: 2, dependsOn: ["a"] },
      ] },
      { id: "wf2", name: "lint", status: "completed", endedAt: 5, waves: { total: 1, current: 1 }, nodes: [{ id: "x", state: "completed", wave: 1, dependsOn: [] }] },
      { id: "wf3", name: "other", status: "running", waves: { total: 1, current: 1 }, nodes: [{ id: "y", state: "queued", wave: 1, dependsOn: [] }] },
    ],
  };
}

describe("the state read safely", () => {
  test("the plan: only source todo, checked nodes (bad id, duplicate, bad state, bad after, bad by)", () => {
    expect(mapTodo({ progress: { source: "answer", nodes: [node("t1", "open")] } })).toEqual([]);
    const got = mapTodo({ progress: { source: "todo", nodes: [node("t1", "weird"), node("T2", "open"), node("t1", "done"), { id: "t3", state: "open" }, node("t4", "open", { after: ["t1", "X", 3], by: { nope: 1 }, since: -1 })] } });
    expect(got).toEqual([{ id: "t1", title: "title t1", state: "open" }, { id: "t4", title: "title t4", state: "open", after: ["t1"] }]);
  });
  test("a child's progress keeps Stage 11.9s's fields (plan row, stall mark, last record, tokens)", () => {
    const p = mapProgress(mka())["12"]!;
    expect(p).toMatchObject({ turns: 2, tools: 3, todo: { done: 2, total: 4 }, stalled: 900, lastAt: 50, tokens: 7 });
    expect(mapProgress({ linkedProgress: { x: { turns: 1 }, 5: { turns: 1, todo: { done: 9, total: 2 } } } })).toEqual({ 5: { turns: 1, tools: 0, more: false, since: 0, now: null, todo: { done: 2, total: 2 } } });
  });
});

describe("the bands", () => {
  test("MKA: live states, the run under t7, the agents no node names (not deleted, not a run's node), the ended run apart", () => {
    const m = agentMap(mka());
    const live = Object.fromEntries(m.todo.map((c) => [c.node.id, c.live]));
    expect(live).toEqual({ t1: "done", t3: "done", t7: "delegated", t2: "doing", t4: "reported", t8: "blocked", t5: "waiting", t6: "waiting", t9: "waiting" });
    expect(m.count).toEqual({ done: 2, total: 9, handed: 1, check: 1 });
    expect(m.under.t7?.id).toBe("wf1");
    expect(m.under.t7?.nodes[0]?.model).toBe("p/sonnet");
    expect(m.live.map((r) => r.id)).toEqual(["wf3"]);
    expect(m.ended.map((r) => r.id)).toEqual(["wf2"]);
    expect(m.agents.map((c) => `${c.kind}:${c.name}`)).toEqual(["subagent:loose", "team:alice", "team:carol"]);
    const t4 = m.todo.find((c) => c.node.id === "t4")!, t9 = m.todo.find((c) => c.node.id === "t9")!;
    expect(t4.owner).toMatchObject({ kind: "subagent", name: "test-runner", child: { id: "11" } });
    expect(t9.owner).toEqual({ kind: "team", name: "dave" }); // (not there yet: "to hand to")
    expect(mapHas(m)).toBe(true);
    expect(mapHas(agentMap({}))).toBe(false);
    expect(mapFollow(m)).toBe("todo/t7");
  });
  test("a report before the node was handed again is not one about it; a working child is handed off", () => {
    const s = mka();
    s.progress.nodes[4].since = 300;
    expect(agentMap(s).todo.find((c) => c.node.id === "t4")!.live).toBe("ready");
    s.subagents[0].status = "working";
    expect(agentMap(s).todo.find((c) => c.node.id === "t4")!.live).toBe("delegated");
  });
  test("a to-do node by {workflow, node} is that run node's card (Stage 12.0f, D614): out of the run's band, the run's band gone when none is left", () => {
    const s = mka();
    // t7 hands the run wf1 its node a; a new t10 its node b: wf1 has nothing left for a band
    s.progress.nodes[2].by = { workflow: "auth", node: "a" };
    s.progress.nodes.push(node("t10", "open", { by: { workflow: "auth", node: "b" } }), node("t11", "open", { by: { workflow: "auth", node: "b" } }));
    let m = agentMap(s);
    const card = (id: string) => m.todo.find((c) => c.node.id === id)!;
    expect([card("t7").live, card("t10").live]).toEqual(["delegated", "waiting"]);
    expect(card("t7").owner).toMatchObject({ kind: "workflow", name: "auth", run: { id: "wf1" }, node: { id: "a", sessionId: "21", model: "p/sonnet" } });
    expect((card("t11").owner as any).node).toBeUndefined(); // (b is t10's already: one card a node)
    expect(m.under).toEqual({});
    expect([...m.live, ...m.ended].map((r) => r.id)).toEqual(["wf3", "wf2"]);
    expect(mapFollow(m)).toBe("todo/t7");
    // only a named: the run's band keeps b, under the first node naming it
    s.progress.nodes.splice(-2);
    m = agentMap(s);
    expect(Object.keys(m.under)).toEqual(["t7"]);
    expect(m.under.t7!.nodes.map((x) => x.id)).toEqual(["b"]);
    // a node completed: reported (to check); a node not in the run: the whole run under it
    s.workflows[0].nodes[0].state = "completed";
    expect(agentMap(s).todo.find((c) => c.node.id === "t7")!.live).toBe("reported");
    s.progress.nodes[2].by = { workflow: "auth", node: "zz" };
    m = agentMap(s);
    expect(m.under.t7!.nodes.map((x) => x.id)).toEqual(["a", "b"]);
    expect((m.todo.find((c) => c.node.id === "t7")!.owner as any).node).toBeUndefined();
  });
  test("todoWaits: the open ones it waits for", () => {
    const nodes = mapTodo(mka());
    expect(todoWaits(nodes.find((n) => n.id === "t6")!, nodes)).toEqual(["t5", "t7"]);
    expect(todoWaits(nodes.find((n) => n.id === "t2")!, nodes)).toEqual([]);
  });
});

describe("the layout", () => {
  test("a run's columns are the server's waves", () => {
    const def = { nodes: [
      { id: "a", brief: "x" }, { id: "b", brief: "x" }, { id: "c", brief: "x", dependsOn: ["a"] },
      { id: "d", brief: "x", dependsOn: ["a", "c"] }, { id: "e", brief: "x", dependsOn: ["b"] }, { id: "f", brief: "x", dependsOn: ["d", "e"] },
    ] };
    const g = compileWorkflow({ nodes: def.nodes.map((n) => ({ ...n, toolset: "read-only" })) }, { levels: [] });
    if (!g.ok) throw new Error("bad definition");
    const lay = layoutGraph(def.nodes.map((n) => ({ id: n.id, deps: n.dependsOn ?? [] })));
    expect(lay.col).toEqual(g.graph.waves);
  });
  test("the barycenter order crosses less than the given one; the same input, the same layout", () => {
    // two columns of four, each edge to the mirrored place: the given order crosses six times
    const nodes = [
      ...["a", "b", "c", "d"].map((id) => ({ id, deps: [] as string[] })),
      { id: "w", deps: ["d"] }, { id: "x", deps: ["c"] }, { id: "y", deps: ["b"] }, { id: "z", deps: ["a"] },
    ];
    const given = [["a", "b", "c", "d"], ["w", "x", "y", "z"]];
    const edges = nodes.flatMap((n) => n.deps.map((d) => ({ from: d, to: n.id })));
    expect(crossings(given, edges)).toBe(6);
    const lay = layoutGraph(nodes);
    expect(crossings(lay.cols, edges)).toBeLessThan(6);
    expect(lay.cols[1]).toEqual(["z", "y", "x", "w"]);
    expect(layoutGraph(nodes)).toEqual(lay);
    expect(lay.edges).toHaveLength(4);
    expect(lay.width).toBe(2 * BOX.w + BOX.gapX);
    expect(lay.pos.z).toEqual({ x: BOX.w + BOX.gapX, y: BOX.head });
    for (const e of lay.edges) expect(e.d).toMatch(/^M[\d. ]+C[\d. ]+$/);
  });
  test("a cycle, itself or an unknown id does not throw; every node gets a place", () => {
    const lay = layoutGraph([{ id: "a", deps: ["b", "a", "zz"] }, { id: "b", deps: ["a"] }, { id: "c", deps: [] }]);
    expect(Object.keys(lay.pos).sort()).toEqual(["a", "b", "c"]);
    expect(lay.edges.length).toBe(2);
    expect(layoutGraph([])).toMatchObject({ width: 0, height: 0, edges: [] });
  });
});

test("the states' symbols and classes: the nine live words, the run's and the agents', nothing else", () => {
  expect(Object.keys(TODO_SYMBOL).sort()).toEqual(["blocked", "delegated", "doing", "done", "dropped", "failed", "ready", "reported", "waiting"]);
  for (const w of [...Object.keys(TODO_SYMBOL), "pending", "queued", "running", "held", "completed", "stopped", "cancelled", "skipped", "working", "idle", "stalled"]) expect(agState(w)).toBe(w);
  expect(agState('x" onclick="y')).toBe("waiting");
});
