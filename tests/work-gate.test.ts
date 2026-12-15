// Plan first's reading of a call and its counting (Stage 11.9x, D606; src/work-gate.ts, design-fix §3.1–3.5): a
// person's reading of a bash command (what plan mode counts as work but reads; what writes), MCP reads by hint and
// name, coordination, a code mode script as one call, the turn (a new one counts from 0, a person's opens a request),
// only calls that ran are counted, the free calls (2; 3 after a hand-off first), a plan in the request or an open node
// lets it pass; and the waking's pure parts (the nodes it names, its message, its count). The runtime (the stub model):
// tests/todo-run.test.ts. Run: bun run t tests/work-gate.test.ts
import { describe, expect, test } from "bun:test";
import type { TodoNode } from "../src/shared/todo.ts";
import { worktreeGoneText } from "../src/worktree-gone.ts";
import {
  createWorkGate, isWorkCall, mcpReads, orchestratorCall, PLAN_FIRST, readerCommand, saysGone, scriptWork,
  TODO_FREE_CALLS, TODO_FREE_ORCHESTRATOR, TODO_NUDGE_PREFIX, TODO_NUDGES, TODO_STALL, todoDue, todoNudgeIds, todoNudgeStep, todoNudgeText, todoWhoOf,
} from "../src/work-gate.ts";

describe("what a call is", () => {
  test("bash: a person's reading (what plan mode's readOnlyCommand refuses but only reads) and what writes", () => {
    const reads = [
      "grep -rn --include=*.ts foo src 2>/dev/null", "grep x f | head -5", "cd sub && git log --oneline -3", "sed -n 1,20p a.ts",
      "ls src/*.ts", "cat $HOME/x", "git status 2>&1 | tail -3", "find . -name '*.md' | xargs wc -l", "ls $(pwd)", "git branch -a",
      "git diff main --stat >/dev/null", "awk '{print $1}' f", "git -C x show HEAD:a.ts", "rg -n foo &>/dev/null", "git config --get user.name",
    ];
    const work = [
      "sed -ni s/a/b/p f", "sed --in-place=.b s/a/b/ f", "find . -delete", "find . -exec rm {} ;", "git branch -D x", "git tag v1", "echo x > f", "ls $(rm -rf y)", "cat <<EOF\nx\nEOF",
      "bun test", "npm install", "git commit -m x", "tee f", "ls & sleep 1", "(cd x; ls)", "awk '{print > \"o\"}' f", "sort -o out f", "cat a >> b",
      "xargs rm", "env FOO=1 bun run x", "git stash", "date -s now", "cat < f",
    ];
    expect(reads.filter((c) => !readerCommand(c))).toEqual([]);
    expect(work.filter((c) => readerCommand(c))).toEqual([]);
    expect(isWorkCall("bash", { command: "grep -r x . 2>/dev/null" })).toBe(false);
    expect(isWorkCall("bash", { command: "bun test" })).toBe(true);
    expect(isWorkCall("bash", {})).toBe(true);
  });

  test("tools: reads, coordination, hand-offs (work), the unknown (work); MCP by hint, else by name", () => {
    for (const [name, args] of [["read", { path: "a" }], ["todo", { set: [] }], ["ask", {}], ["remember", {}], ["team", { action: "send" }], ["team", { action: "list" }], ["team", { action: "stop" }],
      ["subagent", { action: "message" }], ["subagent", { action: "list" }], ["subagent", { action: "workflow", workflow: { op: "status" } }], ["subagent", { action: "workflow", workflow: { op: "guide" } }],
      ["background", { action: "output" }], ["lsp", {}], ["tool_search", {}]] as const) expect([name, args, isWorkCall(name, args)]).toEqual([name, args, false]);
    for (const [name, args] of [["write", {}], ["edit", {}], ["team", { action: "start" }], ["subagent", { action: "spawn" }], ["subagent", { action: "workflow", workflow: { op: "start" } }],
      ["background", { action: "start" }], ["lsp_rename", {}], ["some_extension_tool", {}]] as const) expect([name, args, isWorkCall(name, args)]).toEqual([name, args, true]);
    expect(["team start", "spawn", "workflow start", "team send", "edit"].map((w) => orchestratorCall(...({ "team start": ["team", { action: "start" }], spawn: ["subagent", { action: "spawn" }], "workflow start": ["subagent", { action: "workflow", workflow: { op: "start" } }], "team send": ["team", { action: "send" }], edit: ["edit", {}] } as Record<string, [string, any]>)[w]!)))
      .toEqual([true, true, true, false, false]);
    expect(["mcp__notion__notion_search", "mcp__outline__list_documents", "mcp__docs__fetchPage", "mcp__gh__get-issue", "mcp__db__query", "mcp__notion__notion-fetch"].filter((n) => !mcpReads(n))).toEqual([]);
    expect(["mcp__notion__create_page", "mcp__gh__update_issue", "mcp__x__run"].filter((n) => mcpReads(n))).toEqual([]);
    // the server's hint wins either way
    expect([mcpReads("mcp__x__create", true), mcpReads("mcp__x__search", false)]).toEqual([true, false]);
    expect(isWorkCall("mcp__x__search", {}, undefined, { mcpHint: () => false })).toBe(true);
  });

  test("a code mode script is one call: work when it calls a work tool (its arguments read when written out) or names tools unreadably", () => {
    expect(scriptWork(`const a = await tools.read({path: "a"}); await tools.bash({command: "ls -la"}); await tools.todo({set: []});`)).toBe(false);
    expect(scriptWork(`await tools.read({path: "a"}); await tools.edit({path: "a", edits: []});`)).toBe(true);
    expect(scriptWork(`await tools.bash({command: "bun test"})`)).toBe(true);
    expect(scriptWork(`await tools.bash({command: cmd})`)).toBe(true);
    expect(scriptWork(`await tools.team({action: "send", to: "a"}); await tools.read({path: "b"})`)).toBe(false);
    expect(scriptWork(`await tools.mcp__notion__notion_search({query: "x"})`)).toBe(false);
    expect(scriptWork(`const t = tools; await t.read({path: "a"})`)).toBe(true);
    expect(scriptWork(`await tools["edit"]({})`)).toBe(true);
    expect(isWorkCall("codemode", { code: `await tools.read({path: "a"})` })).toBe(false);
    expect(isWorkCall("codemode", { code: `await tools.write({path: "a", content: ""})` })).toBe(true);
  });
});

describe("the gate's counting", () => {
  const top = { createdAt: 1 };
  type Io = { key: string; person: boolean; open?: boolean };
  const make = (on = true) => {
    const gate = createWorkGate({ enabled: () => on });
    let io: Io = { key: "in:1", person: true };
    let n = 0;
    const call = (name: string, args: any = {}, extra: any = {}) => ({ id: `c${++n}`, name, arguments: args, ...extra });
    /** One call through prepare, the guard and afterTool: its block text or undefined (ran). `result` as afterTool sees it. */
    const go = async (c: any, meta: any = top, result: any = { output: [] }) => {
      await gate.prepare("1", c, meta, { turn: async () => ({ key: io.key, person: io.person }), open: async () => io.open === true });
      const why = gate.check(c, meta, "1");
      gate.ran("1", c, why ? { isError: true, diagnostics: [{ severity: "error", code: "blocked", message: why }] } : result);
      return why;
    };
    return { gate, go, call, setIo: (x: Io) => { io = x; } };
  };

  test("two work calls pass, the third is refused without a plan; reads and coordination are not counted; a new turn counts from 0", async () => {
    const { go, call, setIo } = make();
    expect(TODO_FREE_CALLS).toBe(2);
    expect(await go(call("edit"))).toBeUndefined();
    expect(await go(call("read", { path: "a" }))).toBeUndefined();
    expect(await go(call("bash", { command: "grep -r x . 2>/dev/null" }))).toBeUndefined();
    expect(await go(call("write"))).toBeUndefined();
    expect(await go(call("edit"))).toBe(PLAN_FIRST);
    // refused calls are not counted: still refused, and reads still pass
    expect(await go(call("edit"))).toBe(PLAN_FIRST);
    expect(await go(call("read", { path: "a" }))).toBeUndefined();
    // a steer (same turn): still counted; a schedule's turn (not a person's): from 0
    setIo({ key: "in:2", person: false });
    expect(await go(call("edit"))).toBeUndefined();
    expect(await go(call("edit"))).toBeUndefined();
    expect(await go(call("edit"))).toBe(PLAN_FIRST);
  });

  test("a todo set or add in the request lets it pass (also with every node done, and in a later turn of it); a person's message ends it", async () => {
    const { go, call, setIo, gate } = make();
    await go(call("edit")); await go(call("edit"));
    expect(await go(call("edit"))).toBe(PLAN_FIRST);
    // a refused todo call (an error result) is no plan
    await go(call("todo", { set: [{ id: "a", title: "x" }] }), top, { isError: true, output: [] });
    expect(await go(call("edit"))).toBe(PLAN_FIRST);
    // todo({}) only lists
    await go(call("todo", {}));
    expect(await go(call("edit"))).toBe(PLAN_FIRST);
    await go(call("todo", { set: [{ id: "a", title: "x" }] }));
    expect(await go(call("edit"))).toBeUndefined();
    expect(gate.turn("1", "in:1")).toMatchObject({ work: 3, todo: 2, planInEpoch: true, epoch: "in:1" });
    // a report's turn in the same request: the plan still counts
    setIo({ key: "in:2", person: false });
    await go(call("edit")); await go(call("edit"));
    expect(await go(call("edit"))).toBeUndefined();
    // a person's next message: a new request
    setIo({ key: "in:3", person: true });
    await go(call("edit")); await go(call("edit"));
    expect(await go(call("edit"))).toBe(PLAN_FIRST);
    // an open node (of a plan from before) lets it pass
    setIo({ key: "in:3", person: true, open: true });
    expect(await go(call("edit"))).toBeUndefined();
  });

  test("a hand-off first: three free; a call another guard blocked or the harness refused is not counted; nested calls and others' sessions are left alone", async () => {
    const { go, call, gate } = make();
    expect(TODO_FREE_ORCHESTRATOR).toBe(3);
    expect(await go(call("team", { action: "start" }))).toBeUndefined();
    expect(await go(call("edit"))).toBeUndefined();
    expect(await go(call("edit"))).toBeUndefined();
    expect(await go(call("edit"))).toBe(PLAN_FIRST);
    const { go: go2, call: call2, gate: gate2 } = make();
    // blocked by an earlier guard (plan mode, writes): the result says "blocked"; invalid arguments, no such tool
    for (const code of ["blocked", "invalid_arguments", "tool_unavailable"]) await go2(call2("edit"), top, { isError: true, diagnostics: [{ severity: "error", code, message: "x" }] });
    expect(gate2.turn("1", "in:1")?.work).toBe(0);
    // a tool error still ran
    await go2(call2("bash", { command: "bun test" }), top, { isError: true, diagnostics: [{ severity: "error", code: "tool_error", message: "exit 1" }] });
    expect(gate2.turn("1", "in:1")?.work).toBe(1);
    // nested (a script's call), a child, PiP, plan mode, the switch off: nothing prepared, nothing refused
    for (const [c, meta] of [[call("edit", {}, { parent: { taskId: 1, callId: "x" } }), top], [call("edit"), { createdAt: 1, parent: { sessionId: "2" } }], [call("edit"), { createdAt: 1, pip: true }], [call("edit"), { createdAt: 1, plan: { on: true } }]] as const) {
      expect(await go(c, meta)).toBeUndefined();
    }
    expect(gate.turn("1", "in:1")?.work).toBe(3);
    const off = make(false);
    for (let i = 0; i < 4; i++) expect(await off.go(off.call("edit"))).toBeUndefined();
  });

  test("a script counts once, before it starts; a tool saying the worktree folder is gone marks the turn", async () => {
    const { go, call, gate } = make();
    expect(await go(call("codemode", { code: `await tools.edit({}); await tools.edit({}); await tools.bash({command: "bun test"})` }))).toBeUndefined();
    expect(gate.turn("1", "in:1")?.work).toBe(1);
    await go(call("edit"));
    expect(await go(call("codemode", { code: `await tools.write({})` }))).toBe(PLAN_FIRST);
    expect(await go(call("codemode", { code: `await tools.read({path: "a"})` }))).toBeUndefined();
    expect(saysGone({ isError: true, output: [{ type: "text", text: worktreeGoneText("/p/.piayn/worktrees/1") }] })).toBe(true);
    expect(saysGone({ output: [{ type: "text", text: "fine" }] })).toBe(false);
    await go(call("read", { path: "a" }), top, { isError: true, output: [{ type: "text", text: worktreeGoneText("/x") }] });
    expect(gate.turn("1", "in:1")?.gone).toBe(true);
  });
});

describe("the waking's parts", () => {
  const plan: TodoNode[] = [
    { id: "a", title: "read", state: "done" },
    { id: "b", title: "fix \"the\" bug\nnow", state: "open", after: ["a"] },
    { id: "c", title: "test", state: "open", after: ["b"] },
    { id: "d", title: "docs", state: "open", by: { subagent: "writer" }, since: 100 },
    { id: "e", title: "review", state: "open", by: { team: "qa" }, since: 100 },
    { id: "f", title: "deploy", state: "blocked" },
  ];
  test("the nodes named: mine ready or doing, a reported one; not waiting, handed off, blocked", () => {
    const who = todoWhoOf({ agents: { writer: { sessionId: "9", askedAt: 100, answeredAt: 200, status: "answered", reported: [], spawnedAt: 1 } } }, { members: { qa: { sessionId: "8", startedAt: 1, askedAt: 150 } } }, { runs: {} });
    expect(who.agents?.writer).toEqual({ status: "idle", answeredAt: 200, sessionId: "9" });
    expect(todoDue(plan, who).map((d) => [d.id, d.live])).toEqual([["d", "reported"], ["b", "ready"]]);
    const working = todoWhoOf({ agents: { writer: { sessionId: "9", askedAt: 300, answeredAt: 200 } } }, undefined, undefined);
    expect(todoDue(plan, working).map((d) => d.id)).toEqual(["b"]);
    expect(todoDue(plan.map((n) => ({ ...n, state: n.state === "open" && !n.by ? "done" : n.state })), working)).toEqual([]);
    // (Stage 12.5d, D645) the writer answered while its own background task (notify) runs: still at work, not "check it"
    const docs = { agents: { writer: { sessionId: "9", askedAt: 100, answeredAt: 200 } } };
    const waking = todoWhoOf(docs, undefined, undefined, (sid) => sid === "9");
    expect(waking.agents?.writer).toEqual({ status: "idle", answeredAt: 200, sessionId: "9", waking: true });
    expect(todoDue(plan, waking).map((d) => [d.id, d.live])).toEqual([["b", "ready"]]);
    expect(todoWhoOf(docs, undefined, undefined, (sid) => sid === "8").agents?.writer?.waking).toBeUndefined();
    // a working one is working: waking is not asked
    expect(todoWhoOf({ agents: { writer: { sessionId: "9", askedAt: 300, answeredAt: 200 } } }, undefined, undefined, () => true).agents?.writer).toEqual({ status: "working", answeredAt: 200, sessionId: "9" });
  });
  test("a run's nodes (Stage 12.0f, D614): a node by {workflow, node} follows that node, not the run", () => {
    const who = todoWhoOf(undefined, undefined, { runs: { wf1: { name: "review", status: "running", nodes: { lint: { state: "completed" }, docs: { state: "running" }, bad: null } } } });
    expect(who.runs?.wf1).toEqual({ id: "wf1", status: "running", name: "review", nodes: { lint: "completed", docs: "running" } });
    const two: TodoNode[] = [
      { id: "l", title: "lint", state: "open", by: { workflow: "review", node: "lint" } },
      { id: "d", title: "docs", state: "open", by: { workflow: "review", node: "docs" } },
    ];
    expect(todoDue(two, who).map((d) => [d.id, d.live, d.by])).toEqual([["l", "reported", "review"]]);
  });
  test("its message: fixed words, ids and one-line titles; its ids read back", () => {
    const text = todoNudgeText([{ id: "b", title: "fix \"the\" bug\nnow", live: "ready" }, { id: "d", title: "docs", live: "reported", by: "writer" }]);
    expect(text).toBe(`${TODO_NUDGE_PREFIX}Steps of your plan are still open: b "fix 'the' bug now" (ready), d "docs" (reported by writer: check it). Go on with them without asking whether to. If one needs the user, mark it blocked and say why; if the user changed course, drop the steps no longer wanted; if you think all is done, check each step and mark it.`);
    expect(todoNudgeIds(text)).toEqual(["b", "d"]);
    expect(todoNudgeIds("[todo] something else")).toBeUndefined();
  });
  test("its count: once per answer, TODO_STALL without the plan moving, TODO_NUDGES in a request, a note once; a new request starts over", () => {
    expect([TODO_STALL, TODO_NUDGES]).toEqual([2, 4]);
    const step = (was: any, gen: string, key: string, more: any = {}) => todoNudgeStep(was, { epoch: "e1", gen, key, text: `go ${gen}`, ...more });
    let r = step(undefined, "g1", "k1");
    expect([r.text, r.note]).toEqual(["go g1", undefined]);
    // the same answer again (a rerun): the same decision, counted once
    expect(step(r.nudge, "g1", "k1")).toEqual({ nudge: r.nudge, text: "go g1" });
    r = step(r.nudge, "g2", "k1"); expect(r.text).toBe("go g2"); // still 1
    r = step(r.nudge, "g3", "k1"); expect([r.text, r.note]).toEqual([undefined, "stalled"]);
    r = step(r.nudge, "g4", "k2"); expect([r.text, r.note]).toEqual([undefined, undefined]); // stopped for this request
    // a new request
    r = todoNudgeStep(r.nudge, { epoch: "e2", gen: "g5", key: "k2", text: "go" });
    expect(r.text).toBe("go");
    // the plan moving every time: TODO_NUDGES at most
    let n: any;
    const texts: (string | undefined)[] = [];
    for (let i = 0; i < 6; i++) { const s = step(n, `m${i}`, `k${i}`); n = s.nudge; texts.push(s.note ?? s.text); }
    expect(texts).toEqual(["go m0", "go m1", "go m2", "go m3", "stalled", undefined]);
    // the folder gone: its note, no message
    expect(step(undefined, "x", "k", { gone: true })).toMatchObject({ note: "paused_gone" });
    expect(step(undefined, "x", "k", { gone: true }).text).toBeUndefined();
  });
});
