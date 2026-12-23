// The todo graph (Stage 11.9r, D598, D599; src/shared/todo.ts, src/todo.ts, src/progress.ts): what a todo call does
// (set, add, marks, drop, by, note; refusals that change nothing; add again is the same plan; {} lists it), the columns
// (the longest path; a workflow's waves; a circle does not throw), a node's live state from its owner (every row of
// the design's table), the node now and the numbers (dropped left out, done only as marked), the old progress tool's
// list read as nodes, the session state's nodes, and the prompt sections (top, child, none without the tool). Over
// HTTP: tests/progress.test.ts ("the todo tool over HTTP"); the prompt cost: tests/prompt-budget.test.ts.
// Run: bun run t tests/todo.test.ts
import { describe, expect, test } from "bun:test";
import { compileWorkflow } from "../src/workflow-graph.ts";
import { checklistOf, progressCall, progressRow, progressState, runningProgress, shownList, todoAllDone, toolNodes } from "../src/progress.ts";
import { todoCount, todoJobs, todoLive, todoNow, todoOrder, todoOwner, todoRanks, type TodoJob, type TodoNode, type TodoWho } from "../src/shared/todo.ts";
import { applyTodoCall, reopenTodo, TODO_SECTION, TODO_SECTION_CHILD, todoCardJobs, todoCardOf, todoKey, todoList, todoPlanOf, todoReopen, todoReply, todoSection, type TodoCall } from "../src/todo.ts";
import { maskingOn } from "./helpers/masking.ts";

const SECRET = "ghp_" + "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8";
const T0 = 1000, T1 = 2000;
const apply = (was: TodoNode[] | undefined, args: unknown, now = T1) => applyTodoCall(was, args, now);
const nodes = (r: ReturnType<typeof applyTodoCall>): TodoNode[] => { if ("refuse" in r) throw new Error(r.refuse); return r.nodes!; };
const refusal = (r: ReturnType<typeof applyTodoCall>) => ("refuse" in r ? r.refuse : "");

describe("applyTodoCall", () => {
  const plan = nodes(apply(undefined, { set: [{ id: "a", title: "read" }, { id: "b", title: "fix", after: ["a"] }, { id: "c", title: "test", after: ["b"], by: { subagent: "runner" } }] }, T0));

  test("set (every node open unless given, an owner's since), marks, drop, by, note, in the order the call writes them", () => {
    maskingOn();
    const born: TodoNode["history"] = [{ at: T0, state: "open" }];
    expect(plan).toEqual([
      { id: "a", title: "read", state: "open", history: born },
      { id: "b", title: "fix", state: "open", after: ["a"], history: born },
      { id: "c", title: "test", state: "open", after: ["b"], by: { subagent: "runner" }, since: T0, history: born },
    ]);
    const next = nodes(apply(plan, { done: ["a"], doing: ["b"], note: { a: "two files", b: `use ${SECRET}` }, by: { c: { team: "qa" } } }));
    expect(next).toEqual([
      { id: "a", title: "read", state: "done", doneAt: T1, note: "two files", noteAt: T1, history: [...born!, { at: T1, state: "done" }] },
      { id: "b", title: "fix", state: "doing", after: ["a"], since: T1, startedAt: T1, note: "use [REDACTED]", noteAt: T1, history: [...born!, { at: T1, state: "doing" }] },
      { id: "c", title: "test", state: "open", after: ["b"], by: { team: "qa" }, since: T1, history: born },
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
    // (Stage 12.6b, D650) a refusal of the plan's state says how to fix it: the ids there are, the mark given first
    expect(refusal(apply(plan, { done: ["zz"] }))).toBe('done: "zz" is not a node of the plan (its nodes: a, b, c; {} shows the plan)');
    const twenty = nodes(apply(undefined, { set: Array.from({ length: 20 }, (_, i) => ({ id: `n${i}`, title: "x" })) }));
    expect(refusal(apply(twenty, { drop: ["zz"] }))).toBe('drop: "zz" is not a node of the plan (its nodes: n0, n1, n2, n3, n4, n5, n6, n7, n8, n9, n10, n11, n12, n13, n14, …; {} shows the plan)');
    expect(refusal(apply(plan, { set: [{ id: "a", title: "x", after: ["ghost"] }] }))).toBe('node a waits for "ghost", which is not a node: add it in the same call, or take it out of after');
    expect(refusal(apply(plan, { done: ["a"], blocked: ["a"] }))).toBe("node a is marked twice (done and blocked): name it in one of them");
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
      // (Stage 12.5d, D645) answered while its own background task (notify) runs: that task's end wakes it — still at work
      ["a child idle, answered after, its background task to wake it", base({ by: { subagent: "kid" }, since: 10 }), { agents: { kid: { status: "idle", answeredAt: 20, waking: true } } }, undefined, "delegated"],
      ["a team member idle, its background task to wake it", base({ by: { team: "mate" } }), { members: { mate: { status: "idle", waking: true } } }, undefined, "delegated"],
      ["a child idle, answered before the node was handed, waking", base({ by: { subagent: "kid" }, since: 30 }), { agents: { kid: { status: "idle", answeredAt: 20, waking: true } } }, undefined, "ready"],
      ["a child failed, waking", base({ by: { subagent: "kid" } }), { agents: { kid: { status: "failed", waking: true } } }, undefined, "failed"],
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

describe("what happened to a node (Stage 12.2b, D622): history, former notes, decisions, a person's redo", () => {
  const T2 = 3000, T3 = 4000;
  const plan = nodes(apply(undefined, { set: [{ id: "a", title: "read" }, { id: "b", title: "fix", after: ["a"], by: { subagent: "kid" } }] }, T0));

  test("history: every state change (none for a mark to the same state), the newest 12; set keeps an id's record; startedAt the first doing", () => {
    let n = nodes(apply(plan, { doing: ["a"] }, T1));
    n = nodes(apply(n, { doing: ["a"] }, T2)); // the same state: no step, startedAt and since as they were
    expect([n[0]!.history, n[0]!.startedAt]).toEqual([[{ at: T0, state: "open" }, { at: T1, state: "doing" }], T1]);
    for (let i = 0; i < 12; i++) n = nodes(apply(n, i % 2 ? { doing: ["a"] } : { blocked: ["a"] }, 5000 + i));
    expect(n[0]!.history!.length).toBe(12);
    expect(n[0]!.history![0]!.at).toBe(5000); // (14 steps: the two oldest gone)
    expect(n[0]!.startedAt).toBe(T1);
    // set again with the same id: the record stays, its state change is a step, its note a former note; a new id starts fresh
    const noted = nodes(apply(n, { note: { a: "half done" } }, T2));
    const again = nodes(apply(noted, { set: [{ id: "a", title: "read more", state: "done" }, { id: "z", title: "new" }] }, T3));
    expect(again[0]).toMatchObject({ title: "read more", state: "done", startedAt: T1, doneAt: T3, notes: [{ at: T2, text: "half done" }] });
    expect(again[0]!.note).toBeUndefined();
    expect(again[0]!.history!.slice(-1)).toEqual([{ at: T3, state: "done" }]);
    expect(again[1]!.history).toEqual([{ at: T3, state: "open" }]);
  });

  test("notes: the one before goes to notes with its time (the newest 5; unknown time for one stored before); the same note again changes nothing", () => {
    let n = nodes(apply(plan, { note: { a: "n0" } }, 100));
    for (let i = 1; i <= 6; i++) n = nodes(apply(n, { note: { a: `n${i}` } }, 100 + i));
    expect([n[0]!.note, n[0]!.noteAt, n[0]!.notes]).toEqual(["n6", 106, [1, 2, 3, 4, 5].map((i) => ({ at: 100 + i, text: `n${i}` }))]); // (n0 gone)
    expect(nodes(apply(n, { note: { a: "n6" } }, 999))[0]).toEqual(n[0]);
    // emptied: the note goes to notes
    expect(nodes(apply(n, { note: { a: "" } }, 200))[0]).toMatchObject({ notes: [{ text: "n2" }, { text: "n3" }, { text: "n4" }, { text: "n5" }, { at: 106, text: "n6" }] });
    // a node stored before Stage 12.2b (no history, no noteAt): read and changed as before, its old note without a time
    const old: TodoNode[] = [{ id: "a", title: "read", state: "doing", note: "old", since: 5 }];
    expect(nodes(apply(old, { note: { a: "new" }, done: ["a"] }, T1))[0]).toEqual({ id: "a", title: "read", state: "done", since: 5, doneAt: T1, note: "new", noteAt: T1, notes: [{ text: "old" }], history: [{ at: T1, state: "done" }] });
  });

  test("decision {id: text}: one line, masked and cut, with its time, the newest 8; the same line again not added; in the key; never in the answers", () => {
    maskingOn();
    let n = nodes(apply(plan, { decision: { a: `use the cache\nnot ${SECRET}` } }, T1));
    expect(n[0]!.decisions).toEqual([{ at: T1, text: "use the cache not [REDACTED]" }]);
    expect(todoKey(n)).not.toBe(todoKey(plan)); // (a call that only decides is stored)
    expect(nodes(apply(n, { decision: { a: `use the cache\nnot ${SECRET}` } }, T2))).toEqual(n); // replayed
    for (let i = 0; i < 9; i++) n = nodes(apply(n, { decision: { a: `d${i}` } }, 5000 + i));
    expect(n[0]!.decisions!.map((d) => d.text)).toEqual(["d1", "d2", "d3", "d4", "d5", "d6", "d7", "d8"]);
    expect(nodes(apply(plan, { decision: { a: "x".repeat(300) } }))[0]!.decisions![0]!.text.length).toBeLessThanOrEqual(200);
    expect(nodes(apply(plan, { decision: { a: "  " } }))[0]!.decisions).toBeUndefined();
    expect(refusal(apply(plan, { decision: { a: 5 } }))).toMatch(/the decision on a must be text/);
    expect(refusal(apply(plan, { decision: { zz: "x" } }))).toMatch(/decision: "zz" is not a node/);
    expect(refusal(apply(plan, { decision: "x" }))).toMatch(/decision is \{id: text\}/);
    // no model bytes: the short answer and the list say what they said
    const said = [todoReply(plan), todoList(plan)];
    expect([todoReply(n), todoList(n)]).toEqual(said);
  });

  test("todoReopen: a done or dropped node opens again (mine doing, handed open), since now, its step by feedback; other states and ids refused", () => {
    const done = nodes(apply(plan, { doing: ["a"], note: { a: "ok" }, decision: { a: "one file" } }, T1));
    const ended = nodes(apply(done, { done: ["a", "b"] }, T2));
    const r = todoReopen(ended, "a", T3);
    if ("refuse" in r) throw new Error(r.refuse);
    const { doneAt: _d, ...was } = ended[0]!;
    expect([r.to, r.node]).toEqual(["doing", { ...was, state: "doing", since: T3, history: [...was.history!, { at: T3, state: "doing", by: "feedback" }] }]);
    expect([r.node.startedAt, r.node.note, r.node.decisions]).toEqual([T1, "ok", [{ at: T1, text: "one file" }]]);
    expect(ended[0]!.state).toBe("done"); // (not changed in place)
    const h = todoReopen(nodes(apply(ended, { drop: ["b"] }, T2)), "b", T3);
    expect("refuse" in h ? h : [h.to, h.node.state, h.node.since, h.node.history!.slice(-1)]).toEqual(["open", "open", T3, [{ at: T3, state: "open", by: "feedback" }]]);
    // a report from before the redo is not about it
    expect("refuse" in h ? "" : todoLive(h.node, h.nodes, { agents: { kid: { status: "idle", answeredAt: T2 + 1 } } })).toBe("ready");
    expect([todoReopen(plan, "a", T3), todoReopen(ended, "zz", T3), todoReopen(undefined, "a", T3), todoReopen([], "a", T3)]).toEqual([{ refuse: "not_ended" }, { refuse: "no_node" }, { refuse: "no_plan" }, { refuse: "no_plan" }]);
    // on a ProgressDoc (an old one too: a node without history or time)
    const doc: any = { todo: todoPlanOf([{ id: "a", title: "read", state: "done" }], 1), tool: { steps: [] }, at: 1 };
    const d = reopenTodo(doc, "a", T3);
    expect(["refuse" in d ? d : d.to, doc.todo.nodes, doc.at, doc.tool, doc.todo.key === todoKey(doc.todo.nodes), doc.todo.at]).toEqual(["doing", [{ id: "a", title: "read", state: "doing", since: T3, startedAt: T3, history: [{ at: T3, state: "doing", by: "feedback" }] }], T3, undefined, true, T3]);
    const none: any = {};
    expect([reopenTodo(none, "a", T3), none]).toEqual([{ refuse: "no_plan" }, {}]);
  });

  test("the session state: startedAt, doneAt (done only) and how many redos; not the history, notes or decisions (and its size)", () => {
    let n = nodes(apply(plan, { doing: ["a"], decision: { a: "why" } }, T1));
    n = nodes(apply(n, { done: ["a"], note: { a: "one" } }, T2));
    n = nodes(apply(n, { note: { a: "two" } }, T2));
    const r = todoReopen(n, "a", T3);
    if ("refuse" in r) throw new Error(r.refuse);
    const shown = (x: TodoNode[]) => progressState(shownList({ todo: todoPlanOf(x, 9) })).progress!.nodes!;
    expect(shown(n)[0]).toEqual({ id: "a", title: "read", state: "done", note: "two", since: T1, startedAt: T1, doneAt: T2 });
    expect(shown(r.nodes)[0]).toEqual({ id: "a", title: "read", state: "doing", note: "two", since: T3, startedAt: T1, reopened: 1 });
    // a plan stored before: the same view as before
    const old: TodoNode[] = [{ id: "a", title: "read", state: "done", doneAt: 5 }, { id: "b", title: "b", state: "open" }];
    expect(shown(old)).toEqual([{ id: "a", title: "read", state: "done", doneAt: 5 }, { id: "b", title: "b", state: "open" }]);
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

describe("jobs (Stage 12.3a, D625): one per user request", () => {
  const T2 = 3000, T3 = 4000, T4 = 5000;
  const call = (r: ReturnType<typeof applyTodoCall>): TodoCall => { if ("refuse" in r) throw new Error(r.refuse); return r; };
  /** A plan as the tool keeps it: nodes and jobs. */
  const planOf = (r: TodoCall) => ({ nodes: r.nodes!, ...(r.jobs ? { jobs: r.jobs } : {}) });
  const ids = (p: { nodes: TodoNode[] }) => p.nodes.map((n) => `${n.id}:${n.job ?? "-"}:${n.state}`);
  const two = call(applyTodoCall(undefined, { set: [{ id: "m1", title: "find the MCP fault", job: "MCP blocked" }, { id: "m2", title: "fix it", job: " mcp BLOCKED ", after: ["m1"] }, { id: "s1", title: "follow the end", job: "Scroll follow" }] }, T0, "41"));

  test("a node's job is a name: the server gives ids, the same name (blanks, case) is one job, the entry that opened it; the answer says so", () => {
    maskingOn();
    expect(two.jobs).toEqual([{ id: "j1", name: "MCP blocked", at: T0, from: "41" }, { id: "j2", name: "Scroll follow", at: T0, from: "41" }]);
    expect(ids(planOf(two))).toEqual(["m1:j1:open", "m2:j1:open", "s1:j2:open"]);
    expect(two.touched).toEqual([{ id: "j1", name: "MCP blocked", new: true }, { id: "j2", name: "Scroll follow", new: true }]);
    expect(todoReply(two.nodes!, two.warn, [], two.touched)).toBe('Plan 0/3. Next for you: m1 "find the MCP fault". New jobs "MCP blocked", "Scroll follow".');
    // a later call: an existing job is not new and keeps its from; a name is masked and cut to 40
    const more = call(applyTodoCall(planOf(two), { add: [{ id: "s2", title: "test", job: "scroll follow", after: ["s1"] }, { id: "k", title: "k", job: `key ${SECRET} ${"x".repeat(50)}` }] }, T1, "77"));
    expect(more.jobs!.map((j) => [j.id, j.from, j.at])).toEqual([["j1", "41", T0], ["j2", "41", T0], ["j3", "77", T1]]);
    expect(more.jobs![2]!.name).not.toContain("ghp_");
    expect(more.jobs![2]!.name.length).toBeLessThanOrEqual(40);
    expect(more.touched!.map((t) => [t.id, !!t.new])).toEqual([["j2", false], ["j3", true]]);
    // add again (replay) is the same plan; the same id in another job is other content
    expect(call(applyTodoCall(planOf(more), { add: [{ id: "s2", title: "test", job: "Scroll follow", after: ["s1"] }] }, T2)).nodes).toEqual(more.nodes);
    expect(refusal(applyTodoCall(planOf(more), { add: [{ id: "s2", title: "test", job: "MCP blocked" }] }, T2))).toMatch(/node s2 is already in the plan with other content/);
    expect(refusal(applyTodoCall(planOf(two), { set: [{ id: "a", title: "a", job: 5 }] }, T2))).toMatch(/node a: job is the name of the user's request/);
    // the key follows a node's job
    expect(todoKey(two.nodes!, two.jobs)).not.toBe(todoKey(two.nodes!.map(({ job: _j, ...n }) => n)));
  });

  test("set replaces only the jobs it names (and the ids it gives); unnamed nodes are one group; set [] removes all", () => {
    const r = call(applyTodoCall(planOf(two), { set: [{ id: "m3", title: "restart the server", job: "MCP blocked" }] }, T1));
    expect(ids(planOf(r))).toEqual(["s1:j2:open", "m3:j1:open"]);
    expect(r.touched).toEqual([{ id: "j1", name: "MCP blocked" }]);
    // a set that gives an id of another job moves it, with its record; that job goes when left empty
    const d = call(applyTodoCall(planOf(two), { done: ["s1"], note: { s1: "ok" } }, T1));
    const moved = call(applyTodoCall(planOf(d), { set: [{ id: "s1", title: "follow the end", job: "MCP blocked", state: "done" }] }, T2));
    expect(ids(planOf(moved))).toEqual(["s1:j1:done"]);
    expect(moved.nodes![0]).toMatchObject({ doneAt: T1, notes: [{ at: T1, text: "ok" }] });
    expect(moved.jobs!.map((j) => j.id)).toEqual(["j1"]);
    // unnamed nodes in a plan with jobs: their own group
    const loose = call(applyTodoCall(planOf(two), { add: [{ id: "u", title: "tidy" }] }, T1));
    expect(ids(planOf(call(applyTodoCall(planOf(loose), { set: [{ id: "v", title: "other" }] }, T2))))).toEqual(["m1:j1:open", "m2:j1:open", "s1:j2:open", "v:-:open"]);
    // a plan from before (no jobs): set replaces it whole, as before; a named set keeps its nodes as the unnamed group
    const old: TodoNode[] = [{ id: "a", title: "a", state: "done" }, { id: "b", title: "b", state: "open" }];
    expect(call(applyTodoCall({ nodes: old, jobs: [] }, { set: [{ id: "c", title: "c" }] }, T1))).toEqual({ nodes: [{ id: "c", title: "c", state: "open", history: [{ at: T1, state: "open" }] }], warn: [] });
    expect(ids(planOf(call(applyTodoCall({ nodes: old }, { set: [{ id: "c", title: "c", job: "New" }] }, T1))))).toEqual(["a:-:done", "b:-:open", "c:j1:open"]);
    expect(applyTodoCall(planOf(two), { set: [] }, T1)).toEqual({ nodes: null, warn: [] });
  });

  test("after stays within a job: across jobs refused (set, add, a move); a node moved with what it waits for is fine", () => {
    expect(refusal(applyTodoCall(planOf(two), { add: [{ id: "s2", title: "x", job: "Scroll follow", after: ["m1"] }] }, T1))).toBe('node s2 waits for m1 of another job: after stays within a job: give s2 the job of m1 ("MCP blocked"), or take m1 out of its after');
    expect(refusal(applyTodoCall(planOf(two), { add: [{ id: "u", title: "x", after: ["s1"] }] }, T1))).toMatch(/node u waits for s1 of another job: after stays within a job: give u the job of s1 \("Scroll follow"\), or/);
    expect(refusal(applyTodoCall(planOf(two), { job: { m1: "Scroll follow" } }, T1))).toMatch(/node m2 waits for m1 of another job/);
    const both = call(applyTodoCall(planOf(two), { job: { m1: "Scroll follow", m2: "Scroll follow" } }, T1));
    expect(ids(planOf(both))).toEqual(["m1:j2:open", "m2:j2:open", "s1:j2:open"]);
    expect(both.jobs!.map((j) => j.id)).toEqual(["j2"]); // (j1 left empty: gone)
  });

  test("job {id: name} moves a node (a person said it belongs elsewhere): to a job, a new one, none; refusals", () => {
    const r = call(applyTodoCall(planOf(two), { job: { s1: "Tool names" } }, T1, "90"));
    expect(ids(planOf(r))).toEqual(["m1:j1:open", "m2:j1:open", "s1:j3:open"]);
    expect([r.jobs!.map((j) => [j.id, j.name, j.from]), r.touched]).toEqual([[["j1", "MCP blocked", "41"], ["j3", "Tool names", "90"]], [{ id: "j3", name: "Tool names", new: true }]]);
    expect(ids(planOf(call(applyTodoCall(planOf(two), { job: { s1: "" } }, T1))))).toEqual(["m1:j1:open", "m2:j1:open", "s1:-:open"]);
    expect(refusal(applyTodoCall(planOf(two), { job: { zz: "x" } }, T1))).toMatch(/job: "zz" is not a node/);
    expect(refusal(applyTodoCall(planOf(two), { job: { s1: 3 } }, T1))).toMatch(/node s1: job is the name/);
    expect(refusal(applyTodoCall(planOf(two), { job: "x" }, T1))).toMatch(/job is \{id: name\}/);
  });

  test("endedAt: when every node of a job is done or dropped; a mark that opens one, or a person's redo, clears it", () => {
    const e = call(applyTodoCall(planOf(two), { done: ["s1"] }, T1));
    expect(e.jobs!.map((j) => j.endedAt)).toEqual([undefined, T1]);
    const again = call(applyTodoCall(planOf(e), { note: { s1: "x" } }, T2));
    expect(again.jobs![1]!.endedAt).toBe(T1); // (stays when it was ended already)
    expect(call(applyTodoCall(planOf(e), { open: ["s1"] }, T2)).jobs![1]!.endedAt).toBeUndefined();
    const doc: any = { todo: todoPlanOf(e.nodes!, T1, e.jobs) };
    const r = reopenTodo(doc, "s1", T3);
    expect(["refuse" in r ? r : r.to, doc.todo.jobs.map((j: TodoJob) => j.endedAt), doc.todo.key === todoKey(doc.todo.nodes, doc.todo.jobs)]).toEqual(["doing", [undefined, undefined], true]);
  });

  test("the node limit: the oldest ended job is archived (its numbers kept, its name takes nodes again); none ended: refused; at most 12 jobs", () => {
    const many = (job: string, n: number, p: string, state = "done") => Array.from({ length: n }, (_, i) => ({ id: `${p}${i}`, title: `${p}${i}`, job, state }));
    let p = planOf(call(applyTodoCall(undefined, { set: many("Old", 20, "o") }, T0)));
    p = planOf(call(applyTodoCall(p, { add: [...many("Mid", 19, "m"), { id: "m19", title: "m19", job: "Mid", state: "dropped" }] }, T1)));
    const r = call(applyTodoCall(p, { add: many("New", 15, "n", "open") }, T2));
    expect([r.nodes!.length, r.jobs!.map((j) => [j.name, j.archived ?? null, j.endedAt ?? null])]).toEqual([35, [["Old", { done: 20, total: 20 }, T0], ["Mid", null, T1], ["New", null, null]]]);
    expect(r.touched).toEqual([{ id: "j1", name: "Old", archived: true }, { id: "j3", name: "New", new: true }]);
    expect(todoReply(r.nodes!, r.warn, [], r.touched)).toMatch(/New job "New"\. Ended job "Old" archived \(the plan's 50-node limit\)\.$/);
    const views = todoJobs(planOf(r));
    expect(views.map((v) => [v.id, v.state, v.done, v.total, v.archived ?? false])).toEqual([["j1", "done", 20, 20, true], ["j2", "done", 19, 19, false], ["j3", "open", 0, 15, false]]);
    expect(todoList(r.nodes!, r.jobs).split("\n").slice(0, 3)).toEqual(["Plan 0/15, 3 jobs:", 'Job "Old" 20/20 (ended; its nodes archived)', 'Job "Mid" 19/19 (ended)']); // (Stage 12.3k: the open jobs' numbers, an ended job one line)
    // its name again: the job takes nodes (no longer archived)
    const back = call(applyTodoCall(planOf(r), { add: [{ id: "o-redo", title: "redo", job: "old" }] }, T3));
    expect(back.jobs![0]).toEqual({ id: "j1", name: "Old", at: T0, ...(back.jobs![0]!.from ? { from: back.jobs![0]!.from } : {}) });
    // none ended: refused as before
    const open = planOf(call(applyTodoCall(undefined, { set: many("A", 40, "a", "open") }, T0)));
    expect(refusal(applyTodoCall(open, { add: many("B", 11, "b", "open") }, T1))).toBe("a plan holds at most 50 nodes (no ended job is left to archive): mark finished nodes done or drop them — a job whose nodes all ended is archived and frees its nodes");
    // 12 jobs: the oldest archived goes first, then the oldest ended (with its nodes); 13 open ones refused
    let q = planOf(call(applyTodoCall(undefined, { set: [{ id: "x0", title: "x", job: "J0", state: "done" }] }, T0)));
    for (let i = 1; i < 12; i++) q = planOf(call(applyTodoCall(q, { add: [{ id: `x${i}`, title: "x", job: `J${i}` }] }, T0 + i)));
    const thirteen = call(applyTodoCall(q, { add: [{ id: "x12", title: "x", job: "J12" }] }, T4));
    expect([thirteen.jobs!.length, thirteen.jobs![0]!.name, thirteen.nodes!.some((n) => n.id === "x0")]).toEqual([12, "J1", false]);
    const allOpen = planOf(call(applyTodoCall(q, { open: ["x0"] }, T4)));
    expect(refusal(applyTodoCall(allOpen, { add: [{ id: "x12", title: "x", job: "J12" }] }, T4))).toBe("a plan holds at most 12 jobs: finish or drop the nodes of one");
  });

  test("the session state and the card: jobs (the unnamed group first), a node's job; none for a plan without jobs; the list by job", () => {
    maskingOn();
    const p = call(applyTodoCall(planOf(two), { add: [{ id: "u", title: "tidy", state: "doing" }], done: ["s1"], blocked: ["m2"] }, T1));
    const st = progressState(shownList({ todo: todoPlanOf(p.nodes!, T1, p.jobs) })).progress!;
    expect(st.jobs).toEqual([
      { id: "", name: "", state: "doing", done: 0, total: 1, at: T1, lastAt: T1 },
      { id: "j1", name: "MCP blocked", state: "blocked", done: 0, total: 2, blocked: 1, at: T0, lastAt: T1, from: "41" },
      { id: "j2", name: "Scroll follow", state: "done", done: 1, total: 1, at: T0, lastAt: T1, from: "41", endedAt: T1 },
    ]);
    expect(st.nodes!.find((n) => n.id === "s1")!.job).toBe("j2");
    expect(st.nodes!.find((n) => n.id === "u")!.job).toBeUndefined();
    expect(runningProgress({ todo: todoPlanOf(p.nodes!, T1, p.jobs) })).not.toHaveProperty("jobs");
    // a plan without jobs: no jobs field, the list as before
    expect(progressState(shownList({ todo: todoPlanOf([{ id: "a", title: "a", state: "open" }], 1) })).progress).not.toHaveProperty("jobs");
    expect(todoJobs({ nodes: p.nodes!.map(({ job: _j, ...n }) => n) })).toEqual([]);
    // (Stage 12.3k, D628) an ended job is its head line alone; the numbers are the open jobs'
    expect(todoList(p.nodes!, p.jobs)).toBe('Plan 0/3, 3 jobs:\nNo job 0/1:\n- u [doing] "tidy"\nJob "MCP blocked" 0/2:\n- m1 [open] "find the MCP fault"\n- m2 [blocked] "fix it" after m1\nJob "Scroll follow" 1/1 (ended)');
    // the card: the jobs this call changed, with their numbers (the chips' source); none without
    expect(todoCardJobs(p.nodes!, p.jobs, p.touched)).toEqual([{ id: "j1", name: "MCP blocked", done: 0, total: 2 }, { id: "j2", name: "Scroll follow", done: 1, total: 1 }]);
    expect(todoCardJobs(two.nodes!, two.jobs, undefined)).toBeUndefined();
    // read back from a card's details (src/transcript.ts): checked, a name masked and cut; others left out
    expect(progressCall({ progress: { done: 0, total: 2 }, jobs: [{ id: "j1", name: `MCP ${SECRET}`, done: 0, total: 2, new: true }, { id: "x", name: "bad", done: 0, total: 1 }, { id: "j2", name: "n", done: 3, total: 1 }] }))
      .toEqual({ done: 0, total: 2, jobs: [{ id: "j1", name: "MCP [REDACTED]", done: 0, total: 2, new: true }] });
    expect(progressCall({ progress: { done: 0, total: 2 } })).toEqual({ done: 0, total: 2 });
  });

  test("(Stage 12.3k, D628) an ended job stays in the plan out of the numbers: the row, the state's, the answers and the card count the open jobs; all ended: no row, the plan kept", () => {
    const p = call(applyTodoCall(planOf(two), { add: [{ id: "u", title: "tidy", state: "doing" }], done: ["s1"], blocked: ["m2"] }, T1));
    const plan = { todo: todoPlanOf(p.nodes!, T1, p.jobs) };
    const st = progressState(shownList(plan)).progress!;
    expect([st.done, st.total, st.blocked, st.nodes!.length]).toEqual([0, 3, 1, 4]);
    expect(progressRow(shownList(plan))).toEqual({ done: 0, total: 3, blocked: 1, now: "tidy" });
    expect(runningProgress(plan)).toEqual({ done: 0, total: 3, blocked: 1, now: "tidy" });
    expect(todoCardOf(p.nodes!, p.jobs)).toEqual({ done: 0, total: 3, blocked: 1, now: "tidy" });
    expect(todoReply(p.nodes!, [], [], [], p.jobs)).toBe('Plan 0/3, 1 blocked. Next for you: u "tidy".');
    // every job ended: what a person's next message no longer clears (todoAllDone), no row, the state's nodes and jobs still
    const end = call(applyTodoCall(planOf(p), { done: ["u", "m1", "m2"] }, T2));
    const kept = { todo: todoPlanOf(end.nodes!, T2, end.jobs) };
    expect([todoAllDone(kept.todo), progressRow(shownList(kept)), runningProgress(kept)]).toEqual([false, undefined, undefined]);
    const ks = progressState(shownList(kept)).progress!;
    expect([ks.done, ks.total, ks.source, ks.nodes!.length, ks.jobs!.map((j) => j.state)]).toEqual([0, 0, "todo", 4, ["done", "done", "done"]]);
    expect([todoReply(end.nodes!, [], [], [], end.jobs), todoCardOf(end.nodes!, end.jobs)]).toEqual(["Plan 4/4. Every node is done.", { done: 4, total: 4 }]);
    expect(todoList(end.nodes!, end.jobs)).toBe('Plan 4/4, 3 jobs:\nNo job 1/1 (ended)\nJob "MCP blocked" 2/2 (ended)\nJob "Scroll follow" 1/1 (ended)');
    // without named jobs: every node counts, and all done is cleared as before (D292)
    const plain = { todo: todoPlanOf(end.nodes!.map(({ job: _j, ...n }) => n), T2) };
    expect([todoAllDone(plain.todo), progressRow(shownList(plain))]).toEqual([true, { done: 4, total: 4 }]);
  });
});
