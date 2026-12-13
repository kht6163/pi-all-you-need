// The todo graph (Stage 11.9r, D598, D599; src/shared/todo.ts, src/todo.ts, src/progress.ts): what a todo call does
// (set, add, marks, drop, by, note; refusals that change nothing; add again is the same plan; {} lists it), the columns
// (the longest path; a workflow's waves; a circle does not throw), a node's live state from its owner (every row of
// the design's table), the node now and the numbers (dropped left out, done only as marked), the old progress tool's
// list read as nodes, the session state's nodes, and the prompt sections (top, child, none without the tool). Over
// HTTP: tests/progress.test.ts ("the todo tool over HTTP"); the prompt cost: tests/prompt-budget.test.ts.
// Run: bun run t tests/todo.test.ts
import { describe, expect, test } from "bun:test";
import { compileWorkflow } from "../src/workflow-graph.ts";
import { checklistOf, progressRow, progressState, shownList, todoAllDone, toolNodes } from "../src/progress.ts";
import { todoCount, todoLive, todoNow, todoOrder, todoOwner, todoRanks, type TodoNode, type TodoWho } from "../src/shared/todo.ts";
import { applyTodoCall, TODO_SECTION, TODO_SECTION_CHILD, todoCardOf, todoKey, todoList, todoPlanOf, todoReply, todoSection } from "../src/todo.ts";

const SECRET = "ghp_" + "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8";
const T0 = 1000, T1 = 2000;
const apply = (was: TodoNode[] | undefined, args: unknown, now = T1) => applyTodoCall(was, args, now);
const nodes = (r: ReturnType<typeof applyTodoCall>): TodoNode[] => { if ("refuse" in r) throw new Error(r.refuse); return r.nodes!; };
const refusal = (r: ReturnType<typeof applyTodoCall>) => ("refuse" in r ? r.refuse : "");

describe("applyTodoCall", () => {
  const plan = nodes(apply(undefined, { set: [{ id: "a", title: "read" }, { id: "b", title: "fix", after: ["a"] }, { id: "c", title: "test", after: ["b"], by: { subagent: "runner" } }] }, T0));

  test("set (every node open unless given, an owner's since), marks, drop, by, note, in the order the call writes them", () => {
    expect(plan).toEqual([
      { id: "a", title: "read", state: "open" },
      { id: "b", title: "fix", state: "open", after: ["a"] },
      { id: "c", title: "test", state: "open", after: ["b"], by: { subagent: "runner" }, since: T0 },
    ]);
    const next = nodes(apply(plan, { done: ["a"], doing: ["b"], note: { a: "two files", b: `use ${SECRET}` }, by: { c: { team: "qa" } } }));
    expect(next).toEqual([
      { id: "a", title: "read", state: "done", doneAt: T1, note: "two files" },
      { id: "b", title: "fix", state: "doing", after: ["a"], since: T1, note: "use [REDACTED]" },
      { id: "c", title: "test", state: "open", after: ["b"], by: { team: "qa" }, since: T1 },
    ]);
    expect(plan[0]!.state).toBe("open"); // (not changed in place)
    // drop, by back to me ({} or "me"), a note emptied
    const later = nodes(apply(next, { drop: ["c"], by: { b: {} }, note: { a: "" } }, 3000));
    expect(later.map((n) => [n.id, n.state, n.by ?? "me", n.note ?? ""])).toEqual([["a", "done", "me", ""], ["b", "doing", "me", "use [REDACTED]"], ["c", "dropped", { team: "qa" }, ""]]);
    expect(nodes(apply(next, { by: { b: "me" } }))[1]!.by).toBeUndefined();
    // set, then a mark in the same call (written order); set [] removes the plan
    expect(nodes(apply(plan, { set: [{ id: "x", title: "x" }], done: ["x"] })).map((n) => n.state)).toEqual(["done"]);
    expect(apply(plan, { set: [] })).toEqual({ nodes: null, warn: [] });
    // a workflow owner, with or without its node
    expect(nodes(apply(plan, { by: { a: { workflow: "review", node: "lint" }, b: { workflow: "wf2" } } })).map((n) => n.by)).toEqual([{ workflow: "review", node: "lint" }, { workflow: "wf2" }, { subagent: "runner" }]);
  });

  test("titles masked, then cut; a done before what it waits for is a note, not a refusal", () => {
    const long = nodes(apply(undefined, { set: [{ id: "a", title: `${"x".repeat(130)} ${SECRET}` }] }));
    expect(long[0]!.title.length).toBeLessThanOrEqual(120);
    expect(long[0]!.title).not.toContain("ghp_");
    const r = apply(plan, { done: ["c"] });
    expect("refuse" in r ? r : r.warn).toEqual(["c done before b"]);
    expect(todoReply(nodes(r), (r as any).warn)).toBe("Plan 1/3. Next for you: a \"read\". Note: c done before b.");
  });

  test("add: new nodes; the same node again changes nothing (replay safe); other content is refused", () => {
    const more = nodes(apply(plan, { add: [{ id: "d", title: "docs", after: ["c"] }] }));
    expect(more.map((n) => n.id)).toEqual(["a", "b", "c", "d"]);
    // the same call again (with a mark in it: the node moved since) is the same plan
    const once = nodes(apply(more, { add: [{ id: "d", title: "docs", after: ["c"] }], doing: ["d"] }));
    expect(nodes(apply(once, { add: [{ id: "d", title: "docs", after: ["c"] }], doing: ["d"] }))).toEqual(once);
    expect(refusal(apply(more, { add: [{ id: "d", title: "other" }] }))).toMatch(/node d is already in the plan with other content/);
    // add without a plan makes one
    expect(nodes(apply(undefined, { add: [{ id: "z", title: "z" }] })).map((n) => n.id)).toEqual(["z"]);
  });

  test("refusals change nothing: ids, owners, states, counts, after (unknown, itself, a circle), marks twice, marks without a plan", () => {
    const fifty = Array.from({ length: 51 }, (_, i) => ({ id: `n${i}`, title: `n${i}` }));
    for (const [was, args, why] of [
      [undefined, { done: ["a"] }, /there is no plan yet/],
      [undefined, { note: { a: "x" } }, /there is no plan yet/],
      [plan, { done: ["zz"] }, /done: "zz" is not a node of the plan/],
      [plan, { set: [{ id: "Bad_ID", title: "x" }] }, /set node 1 id "Bad_ID"/],
      [plan, { set: [{ title: "x" }] }, /id missing/],
      [plan, { set: [{ id: "a", title: " " }] }, /node a needs a title/],
      [plan, { set: [{ id: "a", title: "x" }, { id: "a", title: "y" }] }, /node a is given twice/],
      [plan, { set: fifty }, /at most 50 nodes/],
      [plan, { add: fifty.slice(0, 48) }, /a plan holds at most 50 nodes/],
      [plan, { set: [{ id: "a", title: "x", state: "finished" }] }, /state is one of open, doing, done, blocked, dropped/],
      [plan, { set: [{ id: "a", title: "x", by: { boss: "x" } }] }, /by is \{subagent: name\}/],
      [plan, { by: { a: { subagent: "x", team: "y" } } }, /by is/],
      [plan, { set: [{ id: "a", title: "x", after: ["ghost"] }] }, /node a waits for "ghost", which is not a node/],
      [plan, { set: [{ id: "a", title: "x", after: ["a"] }] }, /node a waits for itself/],
      [plan, { set: [{ id: "a", title: "a", after: ["c"] }, { id: "b", title: "b", after: ["a"] }, { id: "c", title: "c", after: ["b"] }] }, /in a circle: a -> c -> b -> a/],
      [plan, { done: ["a"], blocked: ["a"] }, /node a is marked twice/],
      [plan, { done: "a" }, /done is a list of node ids/],
      [plan, { note: { a: 5 } }, /the note of a must be text/],
      [plan, { set: "a" }, /set must be a list/],
    ] as const) expect([JSON.stringify(args).slice(0, 60), refusal(apply(was as any, args))]).toEqual([JSON.stringify(args).slice(0, 60), expect.stringMatching(why)]);
  });

  test("the answers: short (numbers, my next one, with others), {} lists the plan in column order, the card's numbers", () => {
    expect(todoReply(plan)).toBe('Plan 0/3 (1 with others). Next for you: a "read".');
    expect(todoReply(undefined)).toBe("Plan cleared.");
    const done = nodes(apply(plan, { done: ["a", "b", "c"] }));
    expect(todoReply(done)).toBe("Plan 3/3. Every node is done.");
    expect(todoReply(nodes(apply(plan, { blocked: ["a"] })))).toBe("Plan 0/3 (1 with others), 1 blocked. None of yours is ready. Next of yours: b — waits for a.");
    expect(todoList(nodes(apply(plan, { note: { a: "ok" } })))).toBe('Plan 0/3:\n- a [open] "read" — ok\n- b [open] "fix" after a\n- c [open] "test" by subagent runner after b');
    expect(todoList(undefined)).toMatch(/^There is no plan/);
    expect([todoCardOf(plan), todoCardOf(undefined), todoCardOf(nodes(apply(plan, { drop: ["a", "b", "c"] })))]).toEqual([{ done: 0, total: 3, now: "read" }, null, null]);
    // the key follows the content, not the times
    expect(todoKey(plan)).toBe(todoKey(nodes(apply(undefined, { set: [{ id: "a", title: "read" }, { id: "b", title: "fix", after: ["a"] }, { id: "c", title: "test", after: ["b"], by: { subagent: "runner" } }] }, 99))));
    expect(todoKey(plan)).not.toBe(todoKey(done));
  });
});

describe("the graph (src/shared/todo.ts)", () => {
  test("todoRanks: the longest path, a workflow's waves for the same graph; a circle or an unknown id does not throw", () => {
    const def = { nodes: [{ id: "a" }, { id: "b", dependsOn: ["a"] }, { id: "c" }, { id: "d", dependsOn: ["b", "c"] }, { id: "e", dependsOn: ["a", "d"] }] };
    const wf = compileWorkflow({ nodes: def.nodes.map((n) => ({ ...n, brief: `do ${n.id}`, toolset: "read-only" })) }, { levels: ["off"] });
    if (!wf.ok) throw new Error("the workflow did not compile");
    expect(todoRanks(def.nodes.map((n) => ({ id: n.id, after: n.dependsOn })))).toEqual(wf.graph.waves);
    expect(todoRanks(def.nodes.map((n) => ({ id: n.id, after: n.dependsOn })))).toEqual({ a: 1, b: 2, c: 1, d: 3, e: 4 });
    expect(todoRanks([{ id: "x", after: ["y"] }, { id: "y", after: ["x"] }, { id: "z", after: ["ghost", "z"] }])).toEqual({ x: 1, y: 2, z: 1 });
    expect(todoOrder([{ id: "late", after: ["first"] }, { id: "first" }, { id: "also" }]).map((n) => n.id)).toEqual(["first", "also", "late"]);
  });

  test("todoLive: every row of the table (stored state, owner, the owner's state, answeredAt before and after since)", () => {
    const base = (more: Partial<TodoNode>): TodoNode => ({ id: "n", title: "n", state: "open", ...more });
    const dep: TodoNode = { id: "d", title: "d", state: "open" };
    const plan = (n: TodoNode, depState: TodoNode["state"] = "done") => [{ ...dep, state: depState }, n];
    const live = (n: TodoNode, who: TodoWho = {}, depState?: TodoNode["state"]) => todoLive(n, plan(n, depState), who);
    const child = (status: any, answeredAt?: number) => ({ agents: { kid: { status, ...(answeredAt ? { answeredAt } : {}) } }, members: { mate: { status } } });
    const run = (status: any) => ({ runs: { wf3: { id: "wf3", status, name: "review" }, wf1: { id: "wf1", status: "completed" as const, name: "review" } } });
    const rows: [string, TodoNode, TodoWho, TodoNode["state"] | undefined, string][] = [
      ["done stays", base({ state: "done" }), {}, undefined, "done"],
      ["dropped stays", base({ state: "dropped" }), {}, undefined, "dropped"],
      ["blocked stays", base({ state: "blocked", by: { subagent: "kid" } }), child("working"), undefined, "blocked"],
      ["mine, waiting", base({ after: ["d"] }), {}, "open", "waiting"],
      ["mine, ready", base({ after: ["d"] }), {}, "dropped", "ready"],
      ["mine, doing", base({ state: "doing" }), {}, undefined, "doing"],
      ["a child not there yet", base({ by: { subagent: "ghost" }, after: ["d"] }), child("working"), "open", "waiting"],
      ["a child working", base({ by: { subagent: "kid" } }), child("working"), undefined, "delegated"],
      ["a team member queued", base({ by: { team: "mate" } }), child("queued"), undefined, "delegated"],
      ["a child idle, answered after", base({ by: { subagent: "kid" }, since: 10 }), child("idle", 20), undefined, "reported"],
      ["a child idle, answered before", base({ by: { subagent: "kid" }, since: 30 }), child("idle", 20), undefined, "ready"],
      ["a child idle, no times", base({ by: { subagent: "kid" } }), child("idle"), undefined, "reported"],
      ["a child failed", base({ by: { subagent: "kid" } }), child("failed"), undefined, "failed"],
      ["a team member stopped", base({ by: { team: "mate" } }), child("stopped"), undefined, "failed"],
      ["a run running (the newest of its name)", base({ by: { workflow: "review" } }), run("running"), undefined, "delegated"],
      ["a run paused", base({ by: { workflow: "review" } }), run("paused"), undefined, "delegated"],
      ["a run completed", base({ by: { workflow: "review" } }), run("completed"), undefined, "reported"],
      ["a run failed, by id", base({ by: { workflow: "wf3" } }), run("failed"), undefined, "failed"],
      ["a run cancelled", base({ by: { workflow: "review", node: "x" } }), run("cancelled"), undefined, "failed"],
    ];
    for (const [what, n, who, depState, want] of rows) expect([what, live(n, who, depState)]).toEqual([what, want]);
    // only the kind written: a subagent and a team member of the same name are two
    expect(todoOwner({ team: "kid" }, child("working"))).toBeUndefined();
  });

  test("todoNow and the numbers: mine doing, mine ready, then one handed off; dropped out of the numbers; done only as marked", () => {
    const n: TodoNode[] = [
      { id: "a", title: "A", state: "done" },
      { id: "b", title: "B", state: "open", after: ["a"], by: { subagent: "kid" } },
      { id: "c", title: "C", state: "open", after: ["b"] },
      { id: "x", title: "X", state: "dropped" },
    ];
    expect(todoNow(n)).toEqual({ id: "b", title: "B", live: "delegated", by: "kid" });
    expect(todoNow([...n, { id: "e", title: "E", state: "open" }])).toMatchObject({ id: "e", live: "ready" });
    expect(todoNow([...n, { id: "e", title: "E", state: "open" }, { id: "f", title: "F", state: "doing" }])).toMatchObject({ id: "f", live: "doing" });
    // the child reported: still not done (the parent marks it)
    expect(todoCount(n)).toEqual({ done: 1, total: 3, blocked: 0 });
    expect(todoNow(n, { agents: { kid: { status: "idle" } } })).toBeUndefined();
    const row = progressRow(shownList({ todo: todoPlanOf(n, 5) }));
    expect(row).toEqual({ done: 1, total: 3, now: "B · kid" });
    expect([todoAllDone({ nodes: n }), todoAllDone({ nodes: [n[0]!, n[3]!] }), todoAllDone({ nodes: [] }), todoAllDone(undefined)]).toEqual([false, true, false, false]);
  });

  test("the session state: the plan wins over the answer's checklist, its nodes in column order, steps without dropped ones; the old tool's list as t1..tn", () => {
    const n: TodoNode[] = [
      { id: "late", title: "Later", state: "open", after: ["first"], note: "x".repeat(300) },
      { id: "first", title: "First", state: "doing", by: { team: "mate" }, since: 7 },
      { id: "gone", title: "Gone", state: "dropped" },
    ];
    const answer = { ...checklistOf([{ text: "p", state: "open" }, { text: "q", state: "open" }]), at: 1 };
    const { progress } = progressState(shownList({ answer, todo: todoPlanOf(n, 9) }));
    expect(progress).toMatchObject({ done: 0, total: 2, now: "First · mate", source: "todo", steps: [{ text: "First", state: "open" }, { text: "Later", state: "open" }] });
    expect(progress!.nodes!.map((x) => x.id)).toEqual(["late", "first", "gone"]);
    expect(progress!.nodes![0]!.note!.length).toBeLessThanOrEqual(120);
    expect(progress!.nodes![1]).toEqual({ id: "first", title: "First", state: "doing", by: { team: "mate" }, since: 7 });
    // only blocked work left (and one waiting behind it): the blocked one is "now", marked so
    expect(progressState(shownList({ todo: todoPlanOf([{ id: "a", title: "A", state: "blocked" }, { id: "b", title: "B", state: "open", after: ["a"] }], 1) })).progress).toMatchObject({ now: "A", nowBlocked: true, blocked: 1 });
    // the progress tool's list (Stage 5.2e) reads as nodes without dependencies
    const tool = { ...checklistOf([{ text: "one", state: "done" }, { text: "two", state: "blocked" }, { text: "three", state: "open" }]), at: 2 };
    expect(toolNodes(tool)).toEqual([{ id: "t1", title: "one", state: "done" }, { id: "t2", title: "two", state: "blocked" }, { id: "t3", title: "three", state: "open" }]);
    expect(progressState(shownList({ tool, answer })).progress).toMatchObject({ source: "todo", done: 1, total: 3, now: "three", nodes: [{ id: "t1" }, { id: "t2" }, { id: "t3" }] });
    // no plan: the answer's, without nodes
    expect(progressState(shownList({ answer })).progress).toEqual({ done: 0, total: 2, now: "p", source: "answer", steps: answer.steps });
  });
});

describe("a workflow's node (Stage 12.0f, D614)", () => {
  const run = (nodes: Record<string, any>, status: any = "running"): TodoWho => ({ runs: { wf1: { id: "wf1", status, name: "review", nodes } } });
  const n = (node?: string, more: Partial<TodoNode> = {}): TodoNode => ({ id: "n", title: "n", state: "open", by: { workflow: "review", ...(node ? { node } : {}) }, ...more });
  test("todoLive: a named node's state (not the run's); a node not in the run, or none named: the run's", () => {
    const rows: [string, string, string][] = [
      ["running", "running", "delegated"], ["queued", "running", "delegated"], ["held", "paused", "delegated"],
      ["completed", "running", "reported"], ["failed", "running", "failed"], ["skipped", "running", "failed"],
      ["stopped", "running", "failed"], ["cancelled", "cancelled", "failed"], ["pending", "running", "waiting"],
    ];
    for (const [node, status, want] of rows) expect([node, todoLive(n("lint"), [n("lint")], run({ lint: node, other: "completed" }, status))]).toEqual([node, want]);
    expect(todoOwner(n("lint").by, run({ lint: "running" }))).toMatchObject({ run: { id: "wf1" }, node: "running" });
    expect(todoLive(n("ghost"), [n("ghost")], run({ lint: "completed" }))).toBe("delegated");
    expect(todoLive(n(), [n()], run({ lint: "running" }, "completed"))).toBe("reported");
    expect(todoLive(n("constructor"), [n("constructor")], run({}))).toBe("delegated");
  });
  test("doing on a handed node changes nothing and says why; the answer names my next node and what it waits for", () => {
    const plan = nodes(apply(undefined, { set: [
      { id: "plan", title: "plan", by: { workflow: "wf1" } }, { id: "r-web", title: "web", by: { workflow: "wf1", node: "web" } },
      { id: "r-db", title: "db", by: { subagent: "kid" } }, { id: "report", title: "report", after: ["plan", "r-db"] },
    ] }, T0));
    const r = apply(plan, { doing: ["plan", "r-web", "r-db"] });
    if ("refuse" in r) throw new Error(r.refuse);
    expect(r.nodes).toEqual(plan);
    expect(r.handed).toEqual(["plan", "r-web", "r-db"]);
    expect(todoReply(r.nodes!, r.warn, r.handed)).toBe("Plan 0/4 (3 with others). None of yours is ready. Next of yours: report — waits for plan (wf1), r-db (kid). plan, r-web are handed to wf1: their state follows it; mark them done after you check the report. r-db is handed to kid: its state follows it; mark it done after you check the report.");
    // done stays the parent's; doing on mine as before; a mark twice still refused
    expect(nodes(apply(plan, { done: ["plan"] }))[0]!.state).toBe("done");
    const mine = apply(plan, { doing: ["report"] });
    expect("refuse" in mine ? mine : [mine.nodes![3]!.state, mine.handed]).toEqual(["doing", undefined]);
    expect(refusal(apply(plan, { doing: ["plan"], done: ["plan"] }))).toMatch(/node plan is marked twice/);
  });
  test("the words: one node per workflow, no doing on a handed node", () => {
    expect(TODO_SECTION).toContain("one node per workflow");
    expect(TODO_SECTION).toContain("Mark a node of yours doing");
  });
});

describe("the prompt sections (D599, design-fix §3.7)", () => {
  test("a top session's words, a child's one sentence, none without the tool (offered or a script's)", () => {
    const offered = [{ name: "read" }, { name: "todo" }];
    expect(todoSection({ createdAt: 1 }, offered)).toBe(TODO_SECTION);
    expect(todoSection({ createdAt: 1, parent: "5" }, offered)).toBe(TODO_SECTION_CHILD);
    expect(todoSection({ createdAt: 1 }, [{ name: "codemode" }], [{ name: "todo" }])).toBe(TODO_SECTION);
    expect(todoSection({ createdAt: 1 }, [{ name: "read" }], [{ name: "read" }])).toBeUndefined();
    expect(todoSection(undefined, undefined)).toBeUndefined();
    expect(TODO_SECTION).toContain("Past two work calls in a turn");
    expect(TODO_SECTION_CHILD).not.toContain("refused");
  });
});
