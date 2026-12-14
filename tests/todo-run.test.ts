// Plan first and the waking with the stub model (Stage 11.9x, D606; src/work-gate.ts, src/agent.ts beforeTool /
// afterTool / onYield): a person's turn's third work call is refused (a tool error with the whole text, the file not
// written), a plan set in the request lets it through (also one whose nodes are all done), the next message counts from
// 0, a code mode script is one call. The pure parts: tests/work-gate.test.ts. Run: bun run t tests/todo-run.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import * as A from "../src/agent.ts";
import { personRequest } from "../src/mcp/tools.ts";
import { PLAN_FIRST } from "../src/work-gate.ts";
import { ProgressDoc } from "../src/progress.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { summarizedState } from "./helpers/agent-state.ts";

cleanEnv();
const ctx = A.context;
const tmp = tmpHome("piayn-todo-run-");

type Opened = Awaited<ReturnType<typeof A.openAgent>>;
const steps = (...calls: [string, any][]) => `STUB_STEPS:${JSON.stringify(calls)}`;
const write = (path: string): [string, any] => ["write", { path, content: "x\n" }];

describe("plan first (the stub model)", () => {
  const dir = join(tmp, "gate");
  const logs: string[] = [];
  let agent: Opened;
  let c: any;
  /** A person's message (D332's mark), run to the end. */
  const run = async (text: string) => {
    await A.sendMessage(c, text, { requestId: personRequest(), whenBusy: "followUp", choose: agent.chooseNext });
    await c.waitForIdle(ctx);
    return summarizedState(c);
  };
  const tools = (s: any) => s.items.filter((i: any) => i.type === "tool");
  beforeAll(async () => {
    mkdirSync(dir, { recursive: true });
    agent = await A.openAgent({ stub: true, dbPath: join(dir, "a.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log: (...a: unknown[]) => { logs.push(a.join(" ")); }, codeMode: "on" });
    agent.harness.resume();
    c = await A.createSession(agent, dir);
  });
  afterAll(async () => {
    await agent?.harness.close(ctx).catch(() => {});
    await agent?.codemode.close().catch(() => {});
  });

  test("the third work call of a turn is refused with the text and a log line; reads in between are free", async () => {
    const mark = logs.length;
    const s = await run(steps(write("a1.txt"), ["read", { path: "a1.txt" }], write("a2.txt"), write("a3.txt")));
    const last = tools(s).at(-1);
    expect([last.status, last.output]).toEqual(["error", expect.stringContaining(`[error] Tool call blocked: ${PLAN_FIRST}\n</harness>`)]);
    expect(["a1.txt", "a2.txt", "a3.txt"].map((f) => existsSync(join(dir, f)))).toEqual([true, true, false]);
    expect(logs.slice(mark).filter((l) => l.startsWith("tool call "))).toEqual([`tool call blocked: write in session ${c.id}: plan first`]);
  });

  test("a plan set in the request lets the call through, also one whose nodes are all done; the next message counts from 0", async () => {
    let s = await run(steps(write("b1.txt"), write("b2.txt"), ["todo", { set: [{ id: "a", title: "write the files", state: "done" }] }], write("b3.txt")));
    expect(tools(s).at(-1).status).toBe("done");
    expect(existsSync(join(dir, "b3.txt"))).toBe(true);
    s = await run(steps(write("c1.txt"), write("c2.txt")));
    expect(tools(s).slice(-2).map((t: any) => t.status)).toEqual(["done", "done"]);
    // (D292) a plan without named jobs, every node done: the person's next message (the messages route notes it) clears it
    await A.notePersonMessage(String(c.id));
    expect((await agent.harness.snapshot(ProgressDoc, c.id, ctx) as any)?.todo).toBeUndefined();
  });

  test("(Stage 12.3a, D625) a job a call makes keeps the entry of the person's message that opened the turn; the card names the jobs it changed", async () => {
    const own = await A.createSession(agent, dir); // (its own session: the plan of the tests before is not in it)
    await A.sendMessage(own, `STUB_TOOL:todo ${JSON.stringify({ set: [{ id: "j", title: "x", job: "Scroll follow", state: "done" }] })}`, { requestId: personRequest(), whenBusy: "followUp", choose: agent.chooseNext });
    await own.waitForIdle(ctx);
    const s = await summarizedState(own);
    const page = await own.entries({}, 50, undefined, ctx);
    const person = page.items.find((e: any) => e.kind === "pi.user" && e.byTaskId == null);
    const doc: any = await agent.harness.snapshot(ProgressDoc, own.id, ctx);
    expect(doc.todo.jobs).toEqual([{ id: "j1", name: "Scroll follow", at: expect.any(Number), from: String(person.id), endedAt: expect.any(Number) }]);
    // the card (src/transcript.ts: progressCall of its details): the jobs it changed, the source of the conversation's chips
    expect(tools(s).at(-1).progress).toEqual({ done: 1, total: 1, jobs: [{ id: "j1", name: "Scroll follow", done: 1, total: 1, new: true }] });
    // (Stage 12.3k, D628) every job ended: the list row has no numbers (it counts the open jobs); the person's next message
    // keeps the plan (the limits archive it)
    const rowOf = async () => (await A.listSessions(agent, { all: true })).find((r: any) => String(r.id) === String(own.id));
    expect(await rowOf()).toBeDefined();
    expect((await rowOf())?.progress).toBeUndefined();
    await A.notePersonMessage(String(own.id));
    const kept: any = await agent.harness.snapshot(ProgressDoc, own.id, ctx);
    expect([kept?.todo?.nodes?.map((n: any) => `${n.id}:${n.job}:${n.state}`), kept?.todo?.jobs?.map((j: any) => j.id)]).toEqual([["j:j1:done"], ["j1"]]);
    expect((await rowOf())?.progress).toBeUndefined();
  });

  test("a code mode script is one call, judged before it starts", async () => {
    const s = await run(steps(["codemode", { code: `await tools.write({path: "d1.txt", content: "x"}); await tools.write({path: "d2.txt", content: "x"}); await tools.write({path: "d3.txt", content: "x"}); return "ok";` }], write("d4.txt"), ["codemode", { code: `await tools.write({path: "d5.txt", content: "x"}); return 1;` }]));
    expect(["d1.txt", "d2.txt", "d3.txt", "d4.txt", "d5.txt"].map((f) => existsSync(join(dir, f)))).toEqual([true, true, true, true, false]);
    expect(tools(s).at(-1).output).toContain(PLAN_FIRST);
  });
});

describe("the waking (the stub model)", () => {
  type Made = { agent: Opened; c: any; dir: string };
  const opened: Made[] = [];
  const make = async (name: string, extra: Partial<Parameters<typeof A.openAgent>[0]> = {}): Promise<Made> => {
    const dir = join(tmp, name);
    mkdirSync(dir, { recursive: true });
    const agent = await A.openAgent({ stub: true, dbPath: join(dir, "a.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log: () => {}, ...extra });
    agent.harness.resume();
    const m = { agent, c: await A.createSession(agent, dir), dir };
    opened.push(m);
    return m;
  };
  afterAll(async () => { for (const m of opened) { await m.agent.harness.close(ctx).catch(() => {}); await m.agent.codemode.close().catch(() => {}); } });
  const run = async (m: Made, text: string) => {
    await A.sendMessage(m.c, text, { requestId: personRequest(), whenBusy: "followUp", choose: m.agent.chooseNext });
    await m.c.waitForIdle(ctx);
    return summarizedState(m.c);
  };
  const notes = (s: any) => s.items.filter((i: any) => i.type === "note" && String(i.code).startsWith("todo_")).map((n: any) => [n.code, n.params?.ids]);
  const plan = { set: [{ id: "a", title: "fix the bug" }, { id: "b", title: "test it", after: ["a"] }, { id: "c", title: "docs", by: { subagent: "writer" } }] };

  test("an open step of mine wakes the answer twice without the plan moving, then a note; no user bubble; a question turn does not wake", async () => {
    const m = await make("wake");
    let s = await run(m, `STUB_TOOL:todo ${JSON.stringify(plan)}`);
    expect(notes(s)).toEqual([["todo_nudge", "a"], ["todo_nudge", "a"], ["todo_stalled", "a"]]);
    expect(s.items.filter((i: any) => i.type === "user").length).toBe(1);
    // the model saw the message (the stub echoes it): the node's id and title, the fixed words
    expect(s.items.filter((i: any) => i.type === "assistant").at(-1).text).toContain(`stub reply: [todo] Steps of your plan are still open: a "fix the bug" (ready). Go on with them`);
    // a question in the next request: no work, no todo call — no waking
    s = await run(m, "what is left?");
    expect(notes(s).length).toBe(3);
  });

  test("a session whose worktree folder is gone is not woken: one note (design-fix §4.6, P16; the server looks as the goal's check does)", async () => {
    const looked: string[] = [];
    const m = await make("gone", { worktreeGone: async (t) => { looked.push(t.cwd); return true; } });
    const wt = join(m.dir, ".piayn", "worktrees", "1");
    await m.c.commit(async (tx: any) => { (await tx.doc(A.SessionMeta, m.c.id)).worktree = { path: wt, branch: "piayn/1" }; }, ctx);
    const s = await run(m, `STUB_TOOL:todo ${JSON.stringify(plan)}`);
    expect(notes(s)).toEqual([["todo_paused_gone", "a"]]);
    expect(looked).toEqual([wt]);
  });

  test("a goal decides alone; a plan with only handed-off or blocked steps does not wake", async () => {
    const m = await make("goal", { runGoalCheck: async () => ({ code: 0, output: "ok", timedOut: false }) });
    await A.setGoal(m.c, "true", m.agent);
    let s = await run(m, `STUB_TOOL:todo ${JSON.stringify(plan)}`);
    expect(notes(s)).toEqual([]);
    expect(s.items.some((i: any) => i.type === "note" && i.code === "goal_met")).toBe(true);
    const n = await make("handed");
    s = await run(n, `STUB_TOOL:todo ${JSON.stringify({ set: [{ id: "a", title: "x", state: "blocked" }, { id: "c", title: "docs", by: { team: "qa" } }] })}`);
    expect(notes(s)).toEqual([]);
  });
});
