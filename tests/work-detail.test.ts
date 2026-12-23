// The Work map's card detail (Stage 12.2c, D622; src/work-detail.ts, src/features/work-detail.ts): what a tool call
// says (an edit's lines, a test run's counts, a commit's hash), the route over fake session entries — the timeline and
// its cursor, the changes, the decisions (a todo node's, a child's answer, an Ask answer, a workflow node's brief and
// output), my own node's span, masking, and a session the parent does not have refused — and the linked sessions'
// `work` counts (src/live-now.ts runProgress, the state's linkedProgress). In-process agent; links and records are
// written into the docs directly (as tests/subagents-board.test.ts). Run:
//   bun run t tests/work-detail.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { LiveDoc } from "@earendil-works/pi-durable";
import { linkedProgressField } from "../src/features/subagents.ts";
import { registerWorkDetailRoutes } from "../src/features/work-detail.ts";
import { runProgress } from "../src/live-now.ts";
import { ProgressDoc } from "../src/progress.ts";
import { SubagentsDoc } from "../src/subagents.ts";
import { TeamDoc } from "../src/teams.ts";
import { callFact, commitOf, parseWorkKey, testCounts, WORK_KEY_SUB, WORK_TIMELINE, type WorkDetail } from "../src/work-detail.ts";
import { WorkflowDefsDoc, WorkflowDoc } from "../src/workflows.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { maskingOn } from "./helpers/masking.ts";

cleanEnv();
const tmp = tmpHome("piayn-work-detail-");
const SECRET = "ghp_" + "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8";

describe("what a call says (src/work-detail.ts)", () => {
  test("keys, test counts, commits, edits", () => {
    maskingOn();
    expect([parseWorkKey("todo:do-it"), parseWorkKey("wf:wf3:fix-a"), parseWorkKey("agent:subagent:12"), parseWorkKey("agent%3Ateam%3A7")]).toEqual([{ todo: "do-it" }, { wf: "wf3", node: "fix-a" }, { agent: "subagent", sessionId: "12" }, { agent: "team", sessionId: "7" }]);
    expect(["todo:Bad", "wf:wf1", "agent:me:1", "agent:subagent:01", "todo:a/b", "x:y"].filter((s) => WORK_KEY_SUB.test(s))).toEqual([]);
    expect([
      testCounts("bun test v1.4\n\n 12 pass\n 1 fail\n 30 expect() calls\nRan 13 tests"),
      testCounts("Tests:       2 failed, 40 passed, 42 total"),
      testCounts("===== 7 passed, 1 skipped in 0.3s ====="),
      testCounts("test result: ok. 10 passed; 0 failed; 0 ignored"),
      testCounts("  5 passing (20ms)\n  2 failing"),
      testCounts("ok  example.com/x 0.1s"),
    ]).toEqual([{ pass: 12, fail: 1 }, { pass: 40, fail: 2 }, { pass: 7, fail: 0 }, { pass: 10, fail: 0 }, { pass: 5, fail: 2 }, undefined]);
    expect([commitOf("[feat/x 1a2b3c4d] Stage 1: fix it\n 2 files changed"), commitOf("[main (root-commit) abcdef0] first"), commitOf("nothing to commit")]).toEqual([{ hash: "1a2b3c4d", subject: "Stage 1: fix it" }, { hash: "abcdef0", subject: "first" }, undefined]);
    expect([
      callFact("edit", { path: "src/a.ts", edits: [{ oldText: "a\nb", newText: "a\nb\nc" }, { oldText: "x", newText: "" }] }),
      callFact("write", JSON.stringify({ path: `/w/${SECRET}.ts`, content: "1\n2\n3\n" })),
      callFact("bash", { command: "cd /w && bun run t tests/a.test.ts" }),
      callFact("bash", { command: "git add -A && git commit -m 'x'" }),
      callFact("bash", { command: "ls" }), callFact("read", { path: "a" }),
    ]).toEqual([{ file: { path: "src/a.ts", added: 3, removed: 3 } }, { file: { path: "/w/[REDACTED].ts", added: 4, removed: 0 } }, { test: "cd /w && bun run t tests/a.test.ts" }, { commit: true }, undefined, undefined]);
  });
});

describe("the route over a parent's documents (in-process agent)", () => {
  let A: typeof import("../src/agent.ts"), agent: any;
  const dir = join(tmp, "ws");
  let parent: any, other: any, worker: any, nodeS: any, stranger: any;
  let get: (conv: any, key: string, since?: string) => Promise<{ status: number; body: any }>;
  const usage = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2 };
  const call = (id: string, name: string, args: unknown) => ({ type: "toolCall", id, name, arguments: args });
  const answer = (at: number, ...content: any[]) => ({ kind: "pi.assistant", model: [{ role: "assistant", timestamp: at, usage, content }] });
  const result = (at: number, id: string, text: string, isError = false, details?: unknown) => ({ kind: "pi.tool-result", model: [{ role: "toolResult", toolCallId: id, toolName: "x", isError, content: [{ type: "text", text }], timestamp: at, ...(details ? { details } : {}) }] });
  const append = (c: any, ...es: any[]) => c.commit(async (tx: any) => { for (const e of es) await tx.appendEntry(c.id, e); }, A.context);
  /** A session linked to `p` as `kind` named `name`, with its record in p's doc. */
  async function link(p: any, name: string, kind: "subagent" | "team", rec: Record<string, unknown> = {}) {
    const c: any = await A.createSession(agent, dir);
    await c.commit(async (tx: any) => { const m = await tx.doc(A.SessionMeta, c.id); m.parent = { sessionId: String(p.id), kind, name }; }, A.context);
    await p.commit(async (tx: any) => {
      if (kind === "subagent") (await tx.doc(SubagentsDoc, p.id)).agents[name] = { sessionId: String(c.id), reported: [], spawnedAt: 1, ...rec };
      else (await tx.doc(TeamDoc, p.id)).members[name] = { sessionId: String(c.id), startedAt: 1, ...rec };
    }, A.context);
    return c;
  }

  beforeAll(async () => {
    mkdirSync(dir, { recursive: true });
    A = await import("../src/agent.ts");
    agent = await A.openAgent({ stub: true, dbPath: join(tmp, "a.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log() {}, subagents: true });
    const routes = new Map<string, (c: any) => Promise<Response | undefined>>();
    registerWorkDetailRoutes({ sessionRoute: (v: any, o: any, h: any) => { expect(o.sub).toBe(WORK_KEY_SUB); routes.set(String(v), h); }, json: (status: number, body: unknown) => new Response(JSON.stringify(body), { status }), agent } as any);
    get = async (conv, key, since) => {
      const url = new URL(`http://x/api/sessions/${conv.id}/work/${key}${since !== undefined ? `?since=${since}` : ""}`);
      const res = (await routes.get("work")!({ req: new Request(url), url, conv, id: String(conv.id), sub: key }))!;
      return { status: res.status, body: await res.json() };
    };
    parent = await A.createSession(agent, dir);
    other = await A.createSession(agent, dir);
    worker = await link(parent, "worker", "subagent", { asked: `fix the parser; the key is ${SECRET}`, askedAt: 1000 });
    await link(parent, "mate", "team", { asked: "look around", askedAt: 900 });
    stranger = await link(other, "theirs", "subagent", { asked: "not yours" });
    // the worker's work: an edit, a failing test run, a commit, a read; its answer at the end
    await append(worker,
      { kind: "pi.user", model: [{ role: "user", content: "go", timestamp: 1000 }] },
      answer(1100, call("e1", "edit", { path: "src/parse.ts", edits: [{ oldText: "a", newText: "a\nb" }] }), call("t1", "bash", { command: "bun run t tests/parse.test.ts" })),
      result(1110, "e1", "ok"), result(1120, "t1", " 11 pass\n 2 fail\nRan 13 tests", true),
      answer(1200, call("c1", "bash", { command: `git commit -am "fix parser ${SECRET}"` }), call("r1", "read", { path: "src/parse.ts" })),
      result(1210, "c1", `[main 0123abcd] fix parser ${SECRET}\n 1 file changed`), result(1220, "r1", "text"),
      answer(1300, { type: "text", text: `Done: the parser handles b now (token ${SECRET}).` }),
    );
    // the plan: my node (with its span), the worker's, a workflow node's
    const node = A.createSession(agent, dir);
    nodeS = await node;
    await append(nodeS, answer(2100, call("w1", "write", { path: "out.md", content: "x\ny" })), result(2110, "w1", "ok"), answer(2200, { type: "text", text: "the node's answer" }));
    await parent.commit(async (tx: any) => {
      const p = await tx.doc(ProgressDoc, parent.id);
      p.todo = { key: "k", at: 1, nodes: [
        { id: "mine", title: "Mine", state: "done", startedAt: 500, doneAt: 700, history: [{ at: 1, state: "open" }, { at: 500, state: "doing" }, { at: 700, state: "done" }], note: "chose B", noteAt: 650, notes: [{ at: 550, text: "trying A" }], decisions: [{ at: 600, text: "B over A: fewer files" }] },
        { id: "kid", title: "Kid", state: "doing", by: { subagent: "worker" }, decisions: [{ at: 1050, text: `handed the parser over ${SECRET}` }] },
        { id: "flow", title: "Flow", state: "doing", by: { workflow: "build", node: "n1" } },
        { id: "later", title: "Later", state: "open" },
        { id: "nobody", title: "Nobody", state: "open", by: { subagent: "not-yet" } },
      ] };
      (await tx.doc(WorkflowDoc, parent.id)).runs.wf1 = { name: "build", gen: 1, round: 1, status: "completed", createdAt: 2000, waves: 1, nodes: { n1: { state: "completed", wave: 1, attempt: 1, sessionId: String(nodeS.id), startedAt: 2050, endedAt: 2300, output: "the node's answer" } } } as any;
      (await tx.doc(WorkflowDefsDoc, parent.id)).runs.wf1 = { gen: 1, def: { name: "build", nodes: [{ id: "n1", brief: `write out.md with ${SECRET}` }] }, fp: {}, models: {} } as any;
    }, A.context);
    // the parent's own entries: before my node, in its span (an Ask answered), after it
    await append(parent,
      answer(400, call("p0", "edit", { path: "before.ts", edits: [{ oldText: "a", newText: "b" }] })), result(410, "p0", "ok"),
      answer(510, call("a1", "ask", { questions: [] })), result(560, "a1", "Approach: B"),
      answer(600, call("p1", "edit", { path: "in.ts", edits: [{ oldText: "a", newText: "b" }] })), result(610, "p1", "ok"),
      answer(800, call("p2", "edit", { path: "after.ts", edits: [{ oldText: "a", newText: "b" }] })), result(810, "p2", "ok"),
    );
  });
  afterAll(async () => { await agent?.harness.close(A.context).catch(() => {}); });

  test("a subagent's node: what it was asked, its timeline, changes and decisions, masked; the cursor gives only what is new", async () => {
    maskingOn();
    const { status, body } = await get(parent, "todo:kid");
    const d = body as WorkDetail;
    expect([status, d.key, d.owner, d.sessionId, d.state]).toEqual([200, "todo:kid", { subagent: "worker" }, String(worker.id), "doing"]);
    expect(d.asked).toEqual({ text: "fix the parser; the key is [REDACTED]", at: 1000 });
    expect(d.timeline.map((c) => [c.id, c.tool, c.state])).toEqual([["e1", "edit", "ok"], ["t1", "bash", "error"], ["c1", "bash", "ok"], ["r1", "read", "ok"]]);
    expect(d.timeline[0]).toMatchObject({ entry: expect.any(Number), at: 1100, endAt: 1110, arg: "src/parse.ts", file: { path: "src/parse.ts", added: 2, removed: 1 } });
    expect([d.timeline[1]!.tests, d.timeline[2]!.commit]).toEqual([{ pass: 11, fail: 2 }, { hash: "0123abcd", subject: "fix parser [REDACTED]" }]);
    expect(d.changes).toEqual({ files: [{ path: "src/parse.ts", added: 2, removed: 1 }], filesTotal: 1, commits: [{ hash: "0123abcd", subject: "fix parser [REDACTED]", at: 1210 }], tests: { pass: 11, fail: 2, at: 1120, command: "bun run t tests/parse.test.ts" } });
    expect(d.decisions).toEqual([{ kind: "decision", text: "handed the parser over [REDACTED]", at: 1050 }, { kind: "report", text: "Done: the parser handles b now (token [REDACTED]).", at: 1300 }]);
    expect([d.earlier, d.more]).toEqual([0, undefined]);
    expect(JSON.stringify(body)).not.toContain("ghp_");
    // nothing new since its cursor; then a new call and the result of an earlier one... only those
    expect((await get(parent, "todo:kid", String(d.cursor))).body.timeline).toEqual([]);
    await append(worker, answer(1400, call("e2", "edit", { path: "src/b.ts", edits: [{ oldText: "", newText: "z" }] })));
    const next = (await get(parent, "todo:kid", String(d.cursor))).body as WorkDetail;
    expect(next.timeline.map((c) => [c.id, c.state])).toEqual([["e2", "running"]]);
    await append(worker, result(1410, "e2", "ok"));
    const last = (await get(parent, "todo:kid", String(next.cursor))).body as WorkDetail;
    expect([last.timeline.map((c) => [c.id, c.state]), last.changes.filesTotal, last.cursor > next.cursor]).toEqual([[["e2", "ok"]], 2, true]);
    // the same session as an agent key: the same read (no plan lines)
    const ag = (await get(parent, `agent:subagent:${worker.id}`)).body as WorkDetail;
    expect([ag.owner, ag.timeline.length, ag.decisions.map((x) => x.kind)]).toEqual([{ subagent: "worker" }, 5, ["report"]]);
    // a long session: only the newest WORK_TIMELINE calls, the rest counted
    const many = Array.from({ length: WORK_TIMELINE + 5 }, (_, i) => answer(1500 + i, call(`m${i}`, "read", { path: `f${i}` })));
    await append(worker, ...many);
    const long = (await get(parent, `agent:subagent:${worker.id}`)).body as WorkDetail;
    expect([long.timeline.length, long.timeline[0]!.id, long.earlier]).toEqual([WORK_TIMELINE, "m5", 10]);
  });

  test("my own node: the parent's entries in its span only, its decisions and notes and the Ask answer, oldest first", async () => {
    const d = (await get(parent, "todo:mine")).body as WorkDetail;
    expect([d.owner, d.sessionId, d.asked]).toEqual([{ me: true }, String(parent.id), undefined]);
    expect(d.timeline.map((c) => c.id)).toEqual(["a1", "p1"]);
    expect(d.changes.files.map((f) => f.path)).toEqual(["in.ts"]);
    expect(d.decisions).toEqual([
      { kind: "note", text: "trying A", at: 550 }, { kind: "answer", text: "Approach: B", at: 560 },
      { kind: "decision", text: "B over A: fewer files", at: 600 }, { kind: "note", text: "chose B", at: 650 },
    ]);
    // not started: nothing read
    const later = (await get(parent, "todo:later")).body as WorkDetail;
    expect([later.sessionId, later.timeline, later.cursor]).toEqual([undefined, [], 0]);
    // handed to a subagent not spawned yet: the plan's lines only
    const nobody = await get(parent, "todo:nobody");
    expect([nobody.status, nobody.body.owner, nobody.body.sessionId]).toEqual([200, { subagent: "not-yet" }, undefined]);
  });

  test("a workflow node: its brief (masked, whole), its session's work, its answer as output; by the plan's node and by wf key", async () => {
    maskingOn();
    for (const key of ["todo:flow", "wf:wf1:n1"]) {
      const d = (await get(parent, key)).body as WorkDetail;
      expect([d.sessionId, d.asked, d.changes.files, d.decisions.filter((x) => x.kind !== "decision")]).toEqual([String(nodeS.id), { text: "write out.md with [REDACTED]", at: 2050 }, [{ path: "out.md", added: 2, removed: 0 }], [{ kind: "output", text: "the node's answer", at: 2200 }]]);
    }
    expect((await get(parent, "todo:flow")).body.owner).toEqual({ workflow: "build", run: "wf1", node: "n1" });
    expect((await get(parent, "wf:wf1:n1")).body.state).toBe("completed");
  });

  test("only what the parent has: another session's child, an unknown node or run are 404 work_gone; a bad since is 400", async () => {
    for (const key of [`agent:subagent:${stranger.id}`, `agent:team:${worker.id}`, "todo:none", "wf:wf9:n1", "wf:wf1:n2"]) {
      const r = await get(parent, key);
      expect([key, r.status, r.body.code]).toEqual([key, 404, "work_gone"]);
    }
    // its own parent may read it
    expect((await get(other, `agent:subagent:${stranger.id}`)).status).toBe(200);
    // a team member by its own key
    const mate = (await agent.harness.snapshot(TeamDoc, parent.id, A.context)).members.mate.sessionId;
    const m = (await get(parent, `agent:team:${mate}`)).body as WorkDetail;
    expect([m.owner, m.asked]).toEqual([{ team: "mate" }, { text: "look around", at: 900 }]);
    const bad = await get(parent, "todo:kid", "-1");
    expect([bad.status, bad.body.code]).toEqual([400, "bad_work_since"]);
  });

  test("linkedProgress: a working child's files, commits and last test counts, from the run's entries", async () => {
    let first = 0;
    const w = worker;
    await w.commit(async (tx: any) => {
      first = Number((await tx.appendEntry(w.id, { kind: "pi.user", model: [{ role: "user", content: "again", timestamp: 9000 }] })).id);
      await tx.appendEntry(w.id, answer(9100, call("x1", "edit", { path: "a.ts", edits: [{ oldText: "a", newText: "b" }] }), call("x2", "write", { path: "b.ts", content: "b" }), call("x3", "edit", { path: "a.ts", edits: [] })));
      for (const id of ["x1", "x2", "x3"]) await tx.appendEntry(w.id, result(9110, id, "ok"));
      await tx.appendEntry(w.id, answer(9200, call("x4", "bash", { command: "bun test" }), call("x5", "bash", { command: "git commit -m y" }), call("x6", "edit", { path: "c.ts", edits: [] })));
      await tx.appendEntry(w.id, result(9210, "x4", " 3 pass\n 0 fail"));
      await tx.appendEntry(w.id, result(9220, "x5", "[main abcdef1] y"));
      await tx.appendEntry(w.id, result(9230, "x6", "no match", true));
      const l = await tx.doc(LiveDoc, w.id); l.run = { taskId: 5, inputs: [], turns: 2, first };
    }, A.context);
    try {
      const live = await agent.harness.snapshot(LiveDoc, w.id, A.context);
      expect((await runProgress(agent.harness, String(w.id), live, A.context, { work: true }))!.work).toEqual({ files: 2, commits: 1, testsPass: 3, testsFail: 0 });
      expect("work" in (await runProgress(agent.harness, String(w.id), live))!).toBe(false);
      const lp: any = await linkedProgressField({ ...agent, activity: { ...agent.activity, field: (id: string) => ({ busy: id === String(w.id) }) } }, { id: Number(parent.id) });
      expect(lp.linkedProgress[String(w.id)].work).toEqual({ files: 2, commits: 1, testsPass: 3, testsFail: 0 });
    } finally {
      await w.commit(async (tx: any) => { delete (await tx.doc(LiveDoc, w.id)).run; }, A.context);
    }
  });
});
