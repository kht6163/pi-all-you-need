// related: web/lib/agent-graph.ts src/shared/todo.ts src/workflow-graph.ts
// The agent map's pure side (Stage 11.9y, D607; web/lib/agent-graph.ts): the state read safely, the bands (the plan
// first, a run a node handed work to under it, the agents no node names, the ended runs), the levels (the server's wave
// for a run), the barycenter order (fewer crossings), the same layout for the same input, top to bottom at every width
// (Stage 12.1o, D617: a level wraps onto centred lines, every card inside the band, the edges going down), a cycle or an
// unknown id not throwing, the states' symbols and classes. No DOM. The sheet: tests/web-agent-graph.test.tsx; Chrome: tests/e2e.d/agent-graph.ts.
// Run: bun run t tests/web-agent-graph.test.ts
import { describe, expect, test } from "bun:test";
import { BOX, GRAPH_WIDTH, TODO_SYMBOL, agState, agentMap, cardWord, crossings, layoutGraph, mapFeedback, mapFollow, mapHas, mapNow, mapProgress, mapSummary, mapOpenTodo, mapTodo, todoWaits, mapJobs, jobOfKey, todoGroups, groupsOrder, flowText, todoRels } from "../web/lib/agent-graph.ts";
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
    const got = mapTodo({ progress: { source: "todo", nodes: [node("t1", "weird", { doneAt: "x" }), node("T2", "open"), node("t1", "done"), { id: "t3", state: "open" }, node("t4", "open", { after: ["t1", "X", 3], by: { nope: 1 }, since: -1 }), node("t5", "done", { since: 10, doneAt: 70, startedAt: 5 })] } });
    expect(got).toEqual([{ id: "t1", title: "title t1", state: "open" }, { id: "t4", title: "title t4", state: "open", after: ["t1"] }, { id: "t5", title: "title t5", state: "done", since: 10, startedAt: 5, doneAt: 70 }]);
  });
  test("a child's progress keeps Stage 11.9s's fields (plan row, stall mark, last record, tokens)", () => {
    const p = mapProgress(mka())["12"]!;
    expect(p).toMatchObject({ turns: 2, tools: 3, todo: { done: 2, total: 4 }, stalled: 900, lastAt: 50, tokens: 7 });
    expect(mapProgress({ linkedProgress: { x: { turns: 1 }, 5: { turns: 1, todo: { done: 9, total: 2 } } } })).toEqual({ 5: { turns: 1, tools: 0, more: false, since: 0, now: null, todo: { done: 2, total: 2 } } });
  });
  test("(Stage 12.2a, D621) a child's work counts and the feedback counts, when the server sends them; nothing made up", () => {
    expect(mapProgress({ linkedProgress: { 5: { turns: 1, work: { files: 2, commits: "x", testsPass: 18, testsFail: -1 } } } })["5"]!.work).toEqual({ files: 2, commits: 0, testsPass: 18, testsFail: 0 });
    expect(mapProgress(mka())["12"]!.work).toBeUndefined();
    expect(mapFeedback({ feedback: { "todo:t4": { open: 1, answered: 2 }, "todo:t5": { open: 0, answered: 0 }, "agent:subagent:11": { open: "x", answered: 1 }, bad: 3 } }))
      .toEqual({ "todo:t4": { open: 1, answered: 2 }, "agent:subagent:11": { open: 0, answered: 1 } });
    expect(mapFeedback({})).toEqual({});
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
  test("(Stage 12.5d, D645) one that answered while its own background task runs is still at work: handed off, not to check; the summary counts it so", () => {
    const s = mka();
    s.subagents[0].waking = true;
    let m = agentMap(s);
    expect(m.todo.find((c) => c.node.id === "t4")!.live).toBe("delegated");
    expect(m.count).toEqual({ done: 2, total: 9, handed: 2, check: 0 });
    expect(m.todo.find((c) => c.node.id === "t4")!.owner).toMatchObject({ child: { id: "11", waking: true } });
    // a working one with a stale mark: working, the mark not kept
    s.subagents[0].status = "working";
    expect(agentMap(s).todo.find((c) => c.node.id === "t4")!.owner).not.toMatchObject({ child: { waking: true } });
    // a team member (state.team): idle with the mark is handed off; without it, back with a report
    const t = mka();
    t.progress.nodes[8] = node("t9", "doing", { by: { team: "carol" }, since: 100 });
    expect(agentMap(t).todo.find((c) => c.node.id === "t9")!.live).toBe("reported");
    t.team.members[1].waking = true;
    m = agentMap(t);
    expect(m.todo.find((c) => c.node.id === "t9")!.live).toBe("delegated");
    expect(m.todo.find((c) => c.node.id === "t9")!.owner).toMatchObject({ kind: "team", child: { id: "32", waking: true } });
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
    // (Stage 13.0d) a second step naming node b knows the node as the first does (its feedback goes there too: the server
    // reads the step's own by); the map still draws no run node beside them, the summary counts what it did
    expect(card("t11").owner).toEqual(card("t10").owner);
    expect(card("t11").owner).toMatchObject({ kind: "workflow", name: "auth", run: { id: "wf1" }, node: { id: "b", state: "pending" } });
    expect(mapSummary(m).keys).toEqual({ working: ["todo/t7", "todo/t2", "agent/12", "agent/31"], queued: ["wf3/y"], check: ["todo/t4"], blocked: ["todo/t8"], failed: [] });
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
  test("(Stage 12.2a, D621) two nodes handed to one working child: the one handed first is at work, the other waits its turn; the summary's groups and the working-now rows", () => {
    const s = mka();
    s.subagents[0] = { name: "test-runner", id: "11", status: "working" };
    s.progress.nodes.push(node("t10", "doing", { by: { subagent: "test-runner" }, since: 50 }));
    const m = agentMap(s);
    const card = (id: string) => m.todo.find((c) => c.node.id === id)!;
    // t4 handed at 100, t10 at 50: t10 at work, t4 its turn next (still handed off: the count and the class word)
    expect([card("t4").live, card("t4").turn, cardWord(card("t4")), card("t10").turn, cardWord(card("t10"))]).toEqual(["delegated", true, "queued-turn", undefined, "delegated"]);
    expect(m.count.handed).toBe(3);
    expect(agState("queued-turn")).toBe("queued-turn");
    const sum = mapSummary(m, mapProgress(s));
    // the run under t7 (a running, b pending), wf3 (y queued), the agents (loose working but stalled, alice working)
    expect(sum).toEqual({ keys: {
      working: ["todo/t7", "todo/t2", "todo/t10", "wf1/a", "agent/31"], queued: ["todo/t4", "wf3/y"], check: ["agent/12"], blocked: ["todo/t8"], failed: [],
    } }); // (Stage 12.9p: no done of total — the heads say it; 12.9q: no done group)
    expect(mapNow(m).map((r) => [r.key, r.turn, r.who ?? "", r.first ?? ""])).toEqual([
      ["todo/t7", false, "auth", ""], ["todo/t2", false, "", ""], ["todo/t10", false, "test-runner", ""], ["wf1/a", false, "auth", ""], ["agent/12", false, "loose", ""], ["agent/31", false, "alice", ""],
      ["todo/t4", true, "test-runner", "t10"], ["wf3/y", true, "other", ""],
    ]);
    expect(mapFollow(m)).toBe("todo/t7");
  });
  test("todoWaits: the open ones it waits for", () => {
    const nodes = mapTodo(mka());
    expect(todoWaits(nodes.find((n) => n.id === "t6")!, nodes)).toEqual(["t5", "t7"]);
    expect(todoWaits(nodes.find((n) => n.id === "t2")!, nodes)).toEqual([]);
  });
  // (Stage 12.4b, D632; mock amap-layout 2nd) old code: no todoGroups (one graph of the whole band by level)
  test("todoGroups: the dropped out first with their edges, the linked ones a chain (most urgent first, its done head), the others tasks or done, a chain all done apart; the drawn order; a card's links", () => {
    const plan = { progress: { done: 0, total: 0, source: "todo", steps: [], nodes: [
      node("a1", "doing"), node("a2", "done"), node("rel", "dropped"),
      node("ci1", "open", { after: ["rel"] }), node("ci2", "open", { after: ["rel"] }),
      node("f1", "done"), node("f2", "done"), node("f4", "doing"), node("r3", "open", { after: ["f1", "f2", "f4"] }), node("n6", "open", { after: ["r3"] }),
      node("d1", "done"), node("d2", "done", { after: ["d1"] }),
      node("w1", "blocked"), node("w2", "open", { after: ["w1", "zz"] }),
    ] } };
    const cards = agentMap(plan).todo;
    const g = todoGroups(cards);
    expect(g).toEqual({
      tasks: ["a1", "ci1", "ci2"], done: ["a2"], dropped: ["rel"],
      // (w's chain blocked: before f's at work though later in the plan)
      chains: [
        { ids: ["w1", "w2"], state: "blocked", flow: [["w1"], ["w2"]], head: [] },
        { ids: ["f1", "f2", "f4", "r3", "n6"], state: "doing", flow: [["f1", "f2", "f4"], ["r3"], ["n6"]], head: ["f1", "f2"] },
      ],
      doneChains: [{ ids: ["d1", "d2"], state: "done", flow: [["d1"], ["d2"]], head: [] }],
    });
    expect(JSON.stringify(todoGroups(cards))).toBe(JSON.stringify(g));
    // a done node after an open one is not in the head; a chain's flow as words (three or more on a level: "a +n")
    const later = agentMap({ progress: { ...plan.progress, nodes: [node("x1", "open"), node("x2", "done", { after: ["x1"] }), node("x3", "done")] } }).todo;
    expect([todoGroups(later).chains[0]!.head, flowText(g.chains[1]!.flow), flowText([["a", "b"], ["c"]])]).toEqual([[], "f1 +2 → r3 → n6", "a · b → c"]);
    // the drawn order (every fold open): tasks, the chains by level, the done, the done chains, the dropped; a chain node's level
    const o = groupsOrder(cards);
    expect([o.ids.slice(0, 5), new Set(o.ids.slice(5, 10)), o.ids.slice(10), o.level]).toEqual([
      ["a1", "ci1", "ci2", "w1", "w2"], new Set(["f1", "f2", "f4", "r3", "n6"]), ["a2", "d1", "d2", "rel"],
      { w1: 1, w2: 2, f1: 1, f2: 1, f4: 1, r3: 2, n6: 3, d1: 1, d2: 2 },
    ]);
    expect(o.ids.indexOf("r3")).toBeGreaterThan(o.ids.indexOf("f4"));
    // a card's links: the open ones first, then the done; what waits for it; a dropped one in neither
    const at = (id: string) => cards.find((c) => c.node.id === id)!.node;
    expect([todoRels(at("r3"), cards), todoRels(at("ci1"), cards), todoRels(at("f1"), cards)]).toEqual([
      { waits: [{ id: "f4", done: false }, { id: "f1", done: true }, { id: "f2", done: true }], next: ["n6"] },
      { waits: [], next: [] },
      { waits: [], next: ["r3"] },
    ]);
  });
});

describe("the layout", () => {
  test("a run's levels are the server's waves", () => {
    const def = { nodes: [
      { id: "a", brief: "x" }, { id: "b", brief: "x" }, { id: "c", brief: "x", dependsOn: ["a"] },
      { id: "d", brief: "x", dependsOn: ["a", "c"] }, { id: "e", brief: "x", dependsOn: ["b"] }, { id: "f", brief: "x", dependsOn: ["d", "e"] },
    ] };
    const g = compileWorkflow({ nodes: def.nodes.map((n) => ({ ...n, toolset: "read-only" })) }, { levels: [] });
    if (!g.ok) throw new Error("bad definition");
    const lay = layoutGraph(def.nodes.map((n) => ({ id: n.id, deps: n.dependsOn ?? [] })));
    expect(lay.level).toEqual(g.graph.waves);
  });
  test("the barycenter order crosses less than the given one; the same input, the same layout", () => {
    // two levels of four, each edge to the mirrored place: the given order crosses six times
    const nodes = [
      ...["a", "b", "c", "d"].map((id) => ({ id, deps: [] as string[] })),
      { id: "w", deps: ["d"] }, { id: "x", deps: ["c"] }, { id: "y", deps: ["b"] }, { id: "z", deps: ["a"] },
    ];
    const given = [["a", "b", "c", "d"], ["w", "x", "y", "z"]];
    const edges = nodes.flatMap((n) => n.deps.map((d) => ({ from: d, to: n.id })));
    expect(crossings(given, edges)).toBe(6);
    const lay = layoutGraph(nodes, 1100); // (one line a level: four of BOX.w)
    expect(crossings(lay.levels, edges)).toBeLessThan(6);
    expect(lay.levels[1]).toEqual(["z", "y", "x", "w"]);
    expect(layoutGraph(nodes, 1100)).toEqual(lay);
    expect(lay.edges).toHaveLength(4);
    for (const e of lay.edges) expect(e.d).toMatch(/^M[\d. ]+C[\d. ]+$/);
  });
  test("(Stage 12.1o, D617; Stage 12.2a, D621) top to bottom at every width: a level wraps with its fuller lines at the bottom and the cards something waits for on its last line, lines as tall as their tallest measured card, one card a line with arcs in the left margin, every card inside the band", () => {
    // r; a–e after r; f after a
    const nodes = [{ id: "r", deps: [] as string[] }, ...["a", "b", "c", "d", "e"].map((id) => ({ id, deps: ["r"] })), { id: "f", deps: ["a"] }];
    const lines = (l: ReturnType<typeof layoutGraph>, ids: string[]) => [...new Set(ids.map((id) => l.pos[id]!.y))].length;
    const five = ["a", "b", "c", "d", "e"];
    // a 544 px pane's band (512): two cards a line; the five in lines of 1, 2, 2 — a (f waits for it) on the last
    const two = layoutGraph(nodes, 512);
    expect([two.card, two.lane, lines(two, five), two.levels[1]]).toEqual([Math.floor((512 - BOX.gapX) / 2), 0, 3, ["b", "c", "d", "e", "a"]]);
    expect([two.pos.b!.x, two.pos.b!.y < two.pos.c!.y, two.pos.a!.y === Math.max(...five.map((id) => two.pos[id]!.y)), two.pos.e!.y === two.pos.a!.y]).toEqual([Math.floor((512 - two.card) / 2), true, true, true]);
    // a wide band (1000 px): lines of 1 and 4
    const wide = layoutGraph(nodes, 1000);
    expect([wide.card >= BOX.w, lines(wide, five), wide.pos.b!.y < wide.pos.a!.y]).toEqual([true, 2, true]);
    // a 480 px pane's inside (446, the default when not measured) and a phone (366): one card a line; r → c passes b,
    // so the cards move right by the lane and the edges that skip a card go round in it
    const pane = layoutGraph(nodes), phone = layoutGraph(nodes, 366);
    for (const [w, l] of [[GRAPH_WIDTH, pane], [366, phone]] as const) {
      expect([w, l.card, l.lane, lines(l, five), new Set(Object.values(l.pos).map((p) => p.x)).size, l.pos.r!.x]).toEqual([w, w - BOX.lane, BOX.lane, 5, 1, BOX.lane]);
      const arcs = l.edges.filter((e) => e.d.includes("V"));
      expect([w, arcs.map((e) => `${e.from}>${e.to}`).sort()]).toEqual([w, ["r>a", "r>c", "r>d", "r>e"]]);
      for (const e of arcs) { const n = e.d.match(/[\d.]+/g)!.map(Number); expect([e.to, Math.min(...n) < BOX.lane, n.at(-2), n.at(-1)]).toEqual([e.to, true, l.pos[e.to]!.y + 18, BOX.lane - 1]); }
    }
    // measured heights: a line as tall as its tallest card (b 200 alone on its line, c 150 beside d)
    const tall = layoutGraph(nodes, 512, BOX, { b: 200, c: 150 });
    expect([tall.pos.c!.y - tall.pos.b!.y, tall.pos.e!.y - tall.pos.c!.y]).toEqual([200 + BOX.gapY, 150 + BOX.gapY]);
    // (Stage 12.9h, D664) a line holds no more cards than the widest level: a chain of one card a level takes the band's
    // width (a 684 px pane's 624, was two 306 px places), never wider than box.max (640: centred; with arcs, right of the lane)
    const chain = [{ id: "p", deps: [] as string[] }, { id: "q", deps: ["p"] }, { id: "s", deps: ["q"] }];
    const c624 = layoutGraph(chain, 624), c1000 = layoutGraph(chain, 1000), arc = layoutGraph([...chain, { id: "u", deps: ["p", "s"] }], 1000);
    expect([BOX.max, c624.card, c624.pos.q!.x, c1000.card, c1000.pos.p!.x, c1000.pos.s!.x, c1000.width, arc.lane, arc.card, arc.pos.u!.x]).toEqual([640, 624, 0, 640, 180, 180, 1000, BOX.lane, 640, BOX.lane]);
    expect(c1000.edges.map((e) => e.d.match(/[\d.]+/g)!.map(Number)[0])).toEqual([180 + 320, 180 + 320]);
    for (const [w, l, hs] of [[GRAPH_WIDTH, pane, {}], [366, phone, {}], [512, two, {}], [512, tall, { b: 200, c: 150 }], [1000, wide, {}]] as const) {
      const h = (id: string) => (hs as Record<string, number>)[id] ?? BOX.h;
      // every card inside the band; each level's head above its cards; the levels in order down the band
      for (const [id, p] of Object.entries(l.pos)) expect([w, p.x >= 0 && p.x + l.card <= w, p.y + h(id) <= l.height]).toEqual([w, true, true]);
      expect([w, l.heads.length, l.heads.every((y, i) => l.levels[i]!.every((id) => l.pos[id]!.y >= y + BOX.head))]).toEqual([w, 3, true]);
      expect([w, l.pos.r!.y < l.pos.a!.y, Math.max(...five.map((id) => l.pos[id]!.y)) < l.pos.f!.y]).toEqual([w, true, true]);
      // a straight edge goes down from a card's bottom middle to the waiting card's top middle
      for (const e of l.edges.filter((x) => !x.d.includes("V"))) {
        const n = e.d.match(/[\d.]+/g)!.map(Number), a = l.pos[e.from]!, b = l.pos[e.to]!;
        expect([e.from, e.to, n[0], n[1], n.at(-2), n.at(-1)]).toEqual([e.from, e.to, a.x + l.card / 2, a.y + h(e.from), b.x + l.card / 2, b.y]);
      }
    }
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

// (Stage 12.3b, D625; design jobs §1) a plan of more than one job: a band per job
describe("the jobs", () => {
  /** Four jobs: the unnamed nodes, one at work (a run handed under it), one blocked, one ended; one archived. */
  function jobsState(): any {
    return {
      progress: {
        done: 3, total: 7, source: "todo", steps: [],
        nodes: [
          node("u1", "open"),
          node("w1", "done", { job: "j1" }), node("w2", "doing", { job: "j1", after: ["w1"], by: { workflow: "impl" } }), node("w3", "open", { job: "j1", after: ["w2", "s1"] }),
          node("s1", "doing", { job: "j2" }), node("s2", "blocked", { job: "j2", after: ["s1"] }),
          node("d1", "done", { job: "j3" }), node("d2", "dropped", { job: "j3", after: ["d1"] }),
        ],
        jobs: [
          { id: "", name: "", state: "open", done: 0, total: 1, at: 50, lastAt: 50 },
          { id: "j1", name: "Work map", state: "doing", done: 1, total: 3, at: 10, lastAt: 300, from: "41" },
          { id: "j2", name: "Scroll", state: "blocked", done: 0, total: 2, blocked: 1, at: 20, lastAt: 100, from: "52" },
          { id: "j3", name: "Tool names", state: "done", done: 1, total: 1, at: 5, lastAt: 90, endedAt: 90, from: "7" },
          { id: "j4", name: "MCP", state: "done", done: 6, total: 6, at: 1, lastAt: 200, endedAt: 200, archived: true },
          { id: "bad id", name: "x", state: "open", done: 0, total: 0, at: 0, lastAt: 0 },
        ],
      },
      workflows: [{ id: "wf1", name: "impl", status: "running", waves: { total: 1, current: 1 }, nodes: [{ id: "a", state: "running", wave: 1, dependsOn: [] }] }],
    };
  }
  test("one job or none: null (the map as before); more: attention, then at work by last activity, then the ended by when they ended", () => {
    const one = { progress: { source: "todo", nodes: [node("a", "open", { job: "j1" })], jobs: [{ id: "j1", name: "A", state: "open", done: 0, total: 1, at: 1, lastAt: 1 }] } };
    expect(mapJobs(one, agentMap(one))).toBeNull();
    expect(mapJobs(mka(), agentMap(mka()))).toBeNull();
    const s = jobsState(), m = agentMap(s), js = mapJobs(s, m)!;
    expect(js.map((j) => [j.id, j.state, j.attn, j.ended, j.todo.map((c) => c.node.id).join(",")])).toEqual([
      ["j2", "blocked", true, false, "s1,s2"], ["j1", "doing", false, false, "w1,w2,w3"], ["", "waiting", false, false, "u1"],
      ["j4", "done", false, true, ""], ["j3", "done", false, true, "d1,d2"],
    ]);
    expect(js.find((j) => j.id === "j1")!.owners).toEqual([{ kind: "me", name: "" }, { kind: "workflow", name: "impl" }]);
    expect(js.find((j) => j.id === "j4")!.archived).toBe(true);
    // the keys: a job's with its time; an ended one's fold with when it ended (reopened: the key changes, it unfolds)
    expect([js[1]!.key, js[1]!.fold, js[4]!.fold]).toEqual(["j1@10", "job:j1@10", "job:j3@5:90"]);
    // a run a node of j1 handed work to is in j1; a card's job
    expect([jobOfKey(js, m, { run: "wf1" })?.id, jobOfKey(js, m, { card: "todo/s2" })?.id, jobOfKey(js, m, { card: "wf1/a" })]).toEqual(["j1", "j2", undefined]);
  });
  // (Stage 12.9h, D664: the filter and jobsShown are gone)
  test("the summary line counts the open jobs' cards", () => {
    const s = jobsState();
    // (Stage 12.3k, D628) the summary line and the overview's popover: the open jobs' cards (j3 ended: its own line); all ended: every card
    const m = agentMap(s), sum = mapSummary(m);
    // (Stage 12.9q) no done group (no chip counts it since 12.9p); a plan with jobs: the run's node at work still counted
    expect([mapOpenTodo(m).map((c) => c.node.id).join(","), "done" in sum.keys, sum.keys.working, sum.keys.blocked]).toEqual(["u1,w1,w2,w3,s1,s2", false, ["todo/w2", "todo/s1", "wf1/a"], ["todo/s2"]]);
    const ended = { progress: { source: "todo", nodes: [node("a", "done", { job: "j1" }), node("b", "done", { job: "j2" })] } }, em = agentMap(ended);
    expect([Object.values(mapSummary(em).keys).flat(), mapOpenTodo(em).length]).toEqual([[], 2]);
    // (Stage 12.9q) a plan of runs only: its nodes at work or failed not counted (each run's head says them), the
    // queued and held ones and the agents counted as before
    const runs = { workflows: [{ id: "wf1", name: "impl", status: "running", waves: { total: 2, current: 1 }, nodes: [{ id: "a", state: "running", wave: 1, dependsOn: [] }, { id: "b", state: "failed", wave: 1, dependsOn: [] }, { id: "c", state: "queued", wave: 2, dependsOn: ["a"] }, { id: "d", state: "held", wave: 2, dependsOn: ["a"] }] }],
      subagents: [{ name: "x", id: "9", status: "working" }] };
    expect(mapSummary(agentMap(runs)).keys).toEqual({ working: ["agent/9"], queued: ["wf1/c"], check: [], blocked: ["wf1/d"], failed: [] });
  });
  test("a job's graph: its nodes only, no edge to another job's node (an after across jobs is left out)", () => {
    const s = jobsState(), js = mapJobs(s, agentMap(s))!;
    const j1 = js.find((j) => j.id === "j1")!;
    const lay = layoutGraph(j1.todo.map((c) => ({ id: c.node.id, deps: c.node.after ?? [] })));
    expect([lay.levels, lay.edges.map((e) => `${e.from}>${e.to}`)]).toEqual([[["w1"], ["w2"], ["w3"]], ["w1>w2", "w2>w3"]]);
  });
});
