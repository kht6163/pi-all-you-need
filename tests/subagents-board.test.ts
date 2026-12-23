// The subagents board's server side (Stage 3.8i, D152, src/features/subagents-board.ts): one answer with every
// session's subagents — several parents, the states (working from the activity, failed, stopped, done), the finished cap
// (24 newest, older counted), the archived rule (only while one works there), a team member and a deleted child left
// out, masking and cuts; the parent scan and a session that starts working after it; what a working child does now
// (boardNow over pi.live shapes, and a real pi.live doc); a dismissed failure (durable in the parent's record, a newer
// failure needs someone again, refusals). In-process agent; links and records are written into the docs directly
// (src/subagents.ts makes them through the tool, tests/subagents.test.ts). Run:
//   bun test tests/subagents-board.test.ts
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { InboxDoc, LiveDoc } from "@earendil-works/pi-durable";
import { argLine, BOARD_FINISHED, boardNow, dismissFailure, registerSubagentBoardRoutes, subagentsBoard } from "../src/features/subagents-board.ts";
import { linkedProgressField, subagentsField } from "../src/features/subagents.ts";
import { PROGRESS_SCAN, runProgress } from "../src/live-now.ts";
import { needsYouNames } from "../src/features/priority.ts";
import { subagentParents } from "../src/features/subagent-parents.ts";
import { noteSubagentsChanged, onSubagentsChanged } from "../src/features/subagents.ts";
import { childNeedsYou, SubagentsDoc } from "../src/subagents.ts";
import { WorkflowDoc } from "../src/workflows.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { maskingOn } from "./helpers/masking.ts";
import { poll } from "./helpers/poll.ts";

setDefaultTimeout(20_000); // (Stage 12.3y) twice its waits' longest cap (10 s, a helper's default when a cap is left out): a slow wait fails with its message, not bun's kill of the file's processes

cleanEnv();
const tmp = tmpHome("piayn-board-");
const SECRET = "ghp_" + "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8";

describe("boardNow and argLine (pi.live shapes)", () => {
  const none = async () => undefined;
  test("a nested call first, then the round's running (or first pending) call with its arguments, a streamed answer, a compaction, thinking, idle", async () => {
    maskingOn();
    expect([argLine({ command: "ls -la" }), argLine({ path: "/a/b.ts", content: "x" }), argLine({ x: 1, y: "first" }), argLine(null), argLine(["a"]), argLine({ n: 2 })]).toEqual(["ls -la", "/a/b.ts", "first", "", "", ""]);
    expect(await boardNow(undefined, none)).toBeUndefined();
    expect(await boardNow({}, none)).toBeUndefined(); // not running
    const asked: string[] = [];
    const find = async (id: string) => { asked.push(id); return id === "c2" ? { command: `echo ${SECRET}` } : undefined; };
    expect(await boardNow({ run: { taskId: 1 }, tools: [{ callId: "c1", name: "read", status: "done" }, { callId: "c2", name: "bash", status: "running" }] }, find)).toEqual({ tool: "bash", arg: "echo [REDACTED]" });
    expect(asked).toEqual(["c2"]);
    expect(await boardNow({ run: { taskId: 1 }, tools: [{ callId: "c3", name: "edit", status: "pending" }] }, find)).toEqual({ tool: "edit" });
    expect(await boardNow({ run: { taskId: 1 }, tools: [{ callId: "c1", name: "codemode", status: "running" }], nestedTools: [{ name: "read", status: "done", arguments: { path: "a" } }, { name: "grep", status: "running", arguments: { pattern: "TODO" } }] }, find)).toEqual({ tool: "grep", arg: "TODO" });
    // a failing lookup: the call without its argument
    expect(await boardNow({ run: { taskId: 1 }, tools: [{ callId: "c9", name: "bash", status: "running" }] }, async () => { throw new Error("x"); })).toEqual({ tool: "bash" });
    const long = `${"word ".repeat(60)}key ${SECRET} end`;
    const text = await boardNow({ run: { taskId: 1 }, generation: { attempt: 0, message: { content: [{ type: "thinking", thinking: "hm" }, { type: "text", text: long }] } } }, none) as { text: string };
    expect([text.text.startsWith("…"), text.text.endsWith("key [REDACTED] end"), text.text.length <= 121, text.text.includes("ghp_")]).toEqual([true, true, true, false]);
    expect(await boardNow({ run: { taskId: 1 }, generation: { attempt: 0, message: { content: [{ type: "text", text: "short\n answer" }] } } }, none)).toEqual({ text: "short answer" });
    expect(await boardNow({ run: { taskId: 1 }, generation: { attempt: 0, message: { content: [{ type: "toolCall", name: "write", arguments: { path: "out.md" } }] } } }, none)).toEqual({ tool: "write", arg: "out.md" });
    expect(await boardNow({ run: { taskId: 1 }, generation: { attempt: 0, message: { content: [{ type: "thinking", thinking: "x" }] } } }, none)).toEqual({ thinking: true });
    expect(await boardNow({ run: { taskId: 1 } }, none)).toEqual({ thinking: true });
    expect(await boardNow({ compactions: [{ taskId: 4 }] }, none)).toEqual({ compacting: true });
  });
});

// (Stage 5.6e) the scan reads the newest conversations first: a child made after it read that page is not in it
describe("the shared parent list (src/features/subagent-parents.ts)", () => {
  test("(5.6e) a parent heard of while a scan runs (a spawn's change, a child at work in the first scan) stays after it", async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => { release = r; });
    let onAct: ((e: any) => void) | undefined;
    const metas: Record<number, any> = { 41: { createdAt: 1, parent: { sessionId: "40", kind: "subagent", name: "kid" } } };
    const fake = {
      harness: { commit: async () => { await held; return { items: [] }; }, snapshot: async (_doc: unknown, id: number) => metas[id] },
      activity: { onChange: (fn: (e: any) => void) => { onAct = fn; return () => {}; } },
    };
    const parents = subagentParents(fake as any);
    const scan = parents.ensure(); // (its first page held: the conversations below were made after it read them)
    noteSubagentsChanged("30"); // a spawn in session 30
    onAct!({ busy: ["41"], ended: {}, now: 0 }); // a child of session 40 at work
    await poll("the child's meta read", () => parents.list().has("40"));
    release();
    await scan;
    expect([...parents.list()].sort()).toEqual(["30", "40"]);
    // the next one the scan's answer brings, the one heard of now too
    noteSubagentsChanged("31");
    expect(parents.list().has("31")).toBe(true);
  });
});

describe("the board over several parents (in-process agent)", () => {
  let A: typeof import("../src/agent.ts"), agent: any;
  const dir = join(tmp, "ws");
  const ids: Record<string, string> = {};
  const busy = new Set<string>();
  const isBusy = (id: string) => busy.has(id);
  /** A child of `parent` named `name` with its record (status, times): its meta links it, the parent's doc keeps it. */
  async function child(parent: any, name: string, rec: Record<string, unknown>, kind = "subagent") {
    const c: any = await A.createSession(agent, dir);
    await c.commit(async (tx: any) => { const m = await tx.doc(A.SessionMeta, c.id); m.parent = { sessionId: String(parent.id), kind, name }; m.title = name; }, A.context);
    if (kind === "subagent") await parent.commit(async (tx: any) => { (await tx.doc(SubagentsDoc, parent.id)).agents[name] = { sessionId: String(c.id), reported: [], spawnedAt: Date.now(), ...rec }; }, A.context);
    ids[name] = String(c.id);
    return c;
  }
  beforeAll(async () => {
    mkdirSync(dir, { recursive: true });
    A = await import("../src/agent.ts");
    agent = await A.openAgent({ stub: true, dbPath: join(tmp, "a.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log() {}, subagents: true });
    const mk = async (key: string, title: string) => { const s: any = await A.createSession(agent, dir); await A.renameSession(s, title); ids[key] = String(s.id); return s; };
    const p1 = await mk("p1", "First parent"), p2 = await mk("p2", "Many done"), p3 = await mk("p3", "Archived idle"), p4 = await mk("p4", "Archived working");
    await mk("lone", "No subagents");
    const p6 = await mk("p6", "Quiet");
    await child(p6, "quiet-one", { askedAt: 5000, answeredAt: 5001, status: "answered" });
    // p1: one of each state, a deleted child, a team member (not a subagent), masked texts
    await child(p1, "worker", { asked: `do it ${SECRET}`, askedAt: 1000 });
    await child(p1, "broke", { asked: "x", askedAt: 900, answeredAt: 950, status: "failed", error: `token ${SECRET} refused` });
    await child(p1, "halted", { askedAt: 800, answeredAt: 850, status: "stopped" });
    await child(p1, "fine", { asked: "y".repeat(500), askedAt: 700, answeredAt: 750, status: "answered" });
    await child(p1, "gone", { askedAt: 600, answeredAt: 650, status: "answered", deletedAt: 660 });
    await child(p1, "mate", {}, "team");
    busy.add(ids.worker);
    // p2: 30 answered, 1 failed nobody dismissed, older than all of them
    for (let i = 0; i < 30; i++) await child(p2, `done-${i}`, { askedAt: 2000 + i, answeredAt: 2100 + i, status: "answered" });
    await child(p2, "old-fail", { askedAt: 10, answeredAt: 20, status: "failed", error: "e" });
    await child(p3, "idle-one", { askedAt: 5, answeredAt: 6, status: "answered" });
    await child(p4, "busy-one", { askedAt: 7 });
    busy.add(ids["busy-one"]);
    await A.archiveSession(p3, true); await A.archiveSession(p4, true);
  });
  afterAll(async () => { await agent?.harness.close(A.context).catch(() => {}); });

  const board = (parents = ["p1", "p2", "p3", "p4", "lone"].map((k) => ids[k])) => subagentsBoard(agent, parents, isBusy, () => 42);
  const session = (b: any, key: string) => b.sessions.find((s: any) => s.id === ids[key]);

  test("parents with their children's states; deleted children, team members, sessions without subagents and an idle archived parent left out", async () => {
    maskingOn();
    const b = await board();
    expect([b.finishedCap, b.now]).toEqual([BOARD_FINISHED, 42]);
    expect(b.sessions.map((s: any) => s.id).sort()).toEqual([ids.p1, ids.p2, ids.p4].sort());
    const s1 = session(b, "p1");
    expect([s1.title, s1.archived, s1.older]).toEqual(["First parent", false, { done: 0, stopped: 0, failed: 0 }]);
    expect(s1.agents.map((a: any) => [a.name, a.id, a.state])).toEqual([["worker", ids.worker, "working"], ["broke", ids.broke, "failed"], ["halted", ids.halted, "stopped"], ["fine", ids.fine, "done"]]);
    const by = Object.fromEntries(s1.agents.map((a: any) => [a.name, a]));
    // masked, then cut; error only for a failure; times kept
    expect([by.worker.asked, by.broke.error, by.fine.asked.length, by.broke.answeredAt, by.halted.error]).toEqual(["do it [REDACTED]", "token [REDACTED] refused", 200, 950, undefined]);
    expect(JSON.stringify(b)).not.toContain("ghp_");
    // the archived parent shows while its child works, with it marked archived
    expect([session(b, "p4").archived, session(b, "p4").agents.map((a: any) => a.state)]).toEqual([true, ["working"]]);
    // all three are urgent (work, or p2's failure nobody dismissed): the most recent first
    expect(b.sessions.map((s: any) => s.id)).toEqual([ids.p2, ids.p1, ids.p4]);
  });

  test("a session keeps its 24 newest finished children, the older ones counted; a failure nobody dismissed always shows", async () => {
    const s2 = session(await board(), "p2");
    const names = s2.agents.map((a: any) => a.name);
    expect([names.length, s2.older, names.includes("old-fail"), names.includes("done-29"), names.includes("done-5"), names.includes("done-6")]).toEqual([25, { done: 6, stopped: 0, failed: 0 }, true, true, false, true]);
    // stopping the work: the archived parent leaves the board
    busy.delete(ids["busy-one"]);
    try { expect(session(await board(), "p4")).toBeUndefined(); } finally { busy.add(ids["busy-one"]); }
    // an urgent session (p4: work, long ago) before a quiet one (p6: one answer, the newest of all)
    expect((await board([ids.p6, ids.p4])).sessions.map((s: any) => s.id)).toEqual([ids.p4, ids.p6]);
  });

  // (Stage 5.3h) the cuts come from the records and metas: only the shown children's inboxes and models are read
  test("only the children shown have their waiting messages and model read", async () => {
    const h = agent.harness, snapshot = h.snapshot, conversation = h.conversation;
    let inboxes = 0, convs = 0;
    h.snapshot = (doc: any, ...a: any[]) => { if (doc === InboxDoc) inboxes++; return snapshot.call(h, doc, ...a); };
    h.conversation = (...a: any[]) => { convs++; return conversation.apply(h, a); };
    try {
      const s2 = session(await board([ids.p2]), "p2");
      expect([s2.agents.length, s2.older.done]).toEqual([25, 6]);
      // 25 inboxes, and the agent documents of the parent and those 25 (no level in their metas): was 31 and 32
      expect([inboxes, convs]).toEqual([25, 26]);
    } finally { h.snapshot = snapshot; h.conversation = conversation; }
  });

  // (Stage 5.3h) the session state's `subagents`: a child its record marks deleted is not read
  test("the state's subagents: every child in spawn order, a deleted one without reading its meta", async () => {
    const h = agent.harness, snapshot = h.snapshot;
    const read: string[] = [];
    h.snapshot = (doc: any, id: any, ...a: any[]) => { if (doc === A.SessionMeta) read.push(String(id)); return snapshot.call(h, doc, id, ...a); };
    const seen = new Map<string, string>();
    try {
      const p1 = await agent.harness.conversation(Number(ids.p1), A.context);
      const f: any = await subagentsField(agent, p1, seen);
      // (worker: asked, and the agent's activity has it idle: queued)
      expect(f.subagents.map((s: any) => [s.name, s.status])).toEqual([["worker", "queued"], ["broke", "failed"], ["halted", "stopped"], ["fine", "idle"], ["gone", "deleted"]]);
      expect([read.includes(ids.gone), read.includes(ids.fine), seen.has(ids.gone), seen.get(ids.fine)]).toEqual([false, true, false, ids.p1]); // (was read)
      const c: any = await subagentsField(agent, await agent.harness.conversation(Number(ids.fine), A.context));
      expect(c.subagentOf).toMatchObject({ sessionId: ids.p1, name: "fine", title: "First parent", gone: false });
    } finally { h.snapshot = snapshot; }
  });

  test("a dismissed failure: durable in the parent's record, finished (capped) from then on; a newer failure needs someone again; refusals", async () => {
    expect(await dismissFailure(agent, ids.p1, "broke", 949)).toBe("newer"); // not the failure shown
    expect(await dismissFailure(agent, ids.p1, "fine", 750)).toBe("not_failed");
    expect([await dismissFailure(agent, ids.p1, "nobody", 1), await dismissFailure(agent, ids.p1, "gone", 650), await dismissFailure(agent, "999999", "broke", 950)]).toEqual(["missing", "missing", "missing"]);
    expect(await dismissFailure(agent, ids.p1, "broke", 950)).toBe("ok");
    const doc: any = await agent.harness.snapshot(SubagentsDoc, Number(ids.p1), A.context);
    expect(doc.agents.broke.dismissed).toBe(950);
    let a = session(await board(), "p1").agents.find((x: any) => x.name === "broke");
    expect([a.state, a.dismissed]).toEqual(["failed", true]);
    // it failed again (another answeredAt): needs someone again
    const p1 = await agent.harness.conversation(Number(ids.p1), A.context);
    await p1.commit(async (tx: any) => { (await tx.doc(SubagentsDoc, p1.id)).agents.broke.answeredAt = 990; }, A.context);
    a = session(await board(), "p1").agents.find((x: any) => x.name === "broke");
    expect([a.state, a.dismissed]).toEqual(["failed", undefined]);
    expect(await dismissFailure(agent, ids.p1, "broke", 950)).toBe("newer");
  });

  test("what a working child does now: from its pi.live doc (the call and its argument from the entries)", async () => {
    const w = await agent.harness.conversation(Number(ids.worker), A.context);
    await w.commit(async (tx: any) => { const l = await tx.doc(LiveDoc, w.id); l.run = { taskId: 77, inputs: [] }; l.generation = { attempt: 0, message: { role: "assistant", content: [{ type: "text", text: "Writing the summary now" }] } }; }, A.context);
    try {
      expect(session(await board(), "p1").agents[0].now).toEqual({ text: "Writing the summary now" });
    } finally {
      await w.commit(async (tx: any) => { const l = await tx.doc(LiveDoc, w.id); delete l.run; delete l.generation; }, A.context);
    }
    // no run: nothing said (it may just have finished)
    expect(session(await board(), "p1").agents[0].now).toBeUndefined();
  });

  test("(4.9i, 5.6a) a working child's last activity; stalled only when the stall watch marks it, since when; waiting messages", async () => {
    const w = await agent.harness.conversation(Number(ids.worker), A.context);
    await w.commit(async (tx: any) => {
      await tx.appendEntry(w.id, { kind: "pi.user", model: [{ role: "user", content: "hi", timestamp: 1000 }] });
      const l = await tx.doc(LiveDoc, w.id); l.run = { taskId: 78, inputs: [] }; l.generation = { attempt: 0 };
    }, A.context);
    // (Stage 5.6a, D291) the stall watch's marks (agent.activity) by session; the board judges nothing of its own
    const at = (marks: Record<string, number> = {}, name = "worker") => subagentsBoard(agent, [ids.p1], isBusy, () => 1000 + 3_600_000, (id) => marks[id]).then((b) => b.sessions[0].agents.find((a: any) => a.name === name));
    try {
      // quiet for an hour and no mark: not stalled (a call with its own timeout, say); marked: since when
      expect([await at(), await at({ [ids.worker]: 1000 })].map((a: any) => [a.lastAt, a.stalled])).toEqual([[1000, undefined], [1000, 1000]]);
      // a mark on one not at work is not shown
      expect((await at({ [ids.fine]: 5 }, "fine")).stalled).toBeUndefined();
      await w.commit(async (tx: any) => { (await tx.doc(LiveDoc, w.id)).generation = { attempt: 0, deferred: { pollAt: 1 } }; }, A.context);
      expect([(await at()).stalled, (await at()).now]).toEqual([undefined, { limited: true }]);
      // a message waits in its queue (and in an idle one's too)
      const f: any = await agent.harness.conversation(Number(ids.fine), A.context);
      await f.commit(async (tx: any) => { (await tx.doc(InboxDoc, f.id)).items.push({ id: 999001, mode: "steer", content: "later" }, { id: 999002, mode: "write", entry: {} }); }, A.context);
      const b = await subagentsBoard(agent, [ids.p1], isBusy);
      expect(b.sessions[0].agents.map((a: any) => [a.name, a.queued])).toEqual([["worker", undefined], ["broke", undefined], ["halted", undefined], ["fine", 1]]);
      await f.commit(async (tx: any) => { (await tx.doc(InboxDoc, f.id)).items.splice(0); }, A.context);
    } finally {
      await w.commit(async (tx: any) => { const l = await tx.doc(LiveDoc, w.id); delete l.run; delete l.generation; }, A.context);
    }
  });

  test("(5.0k, D267) every child's model, always: the agent document, a model of its own (not the parent's: other), the --model pin (thinking clamped), masked", async () => {
    maskingOn();
    const agentOf = async (key: string) => (await (await agent.harness.conversation(Number(ids[key]), A.context)).agent(A.context));
    const doc = await agentOf("worker");
    const base = { provider: doc.model.provider, modelId: doc.model.modelId, ...(doc.thinkingLevel && doc.thinkingLevel !== "off" ? { thinking: doc.thinkingLevel } : {}) };
    // the same model as its parent's (from its agent document: no ownModel here): the field all the same, no other
    let b = await board();
    const kid = (name: string) => session(b, "p1").agents.find((a: any) => a.name === name);
    expect(kid("worker").model).toEqual(base);
    // a model of its own (its meta's ownModel, as every spawn writes it), not its parent's: other; its thinking; masked
    const fine = await agent.harness.conversation(Number(ids.fine), A.context);
    await fine.commit(async (tx: any) => { (await tx.doc(A.SessionMeta, fine.id)).ownModel = { provider: "piayn-stub", modelId: `big-${SECRET}`, thinkingLevel: "high" }; }, A.context);
    b = await board();
    expect(kid("fine").model).toEqual({ provider: "piayn-stub", modelId: "big-[REDACTED]", thinking: "high", other: true });
    // thinking off is left out
    await fine.commit(async (tx: any) => { (await tx.doc(A.SessionMeta, fine.id)).ownModel = { provider: doc.model.provider, modelId: doc.model.modelId, thinkingLevel: "off" }; }, A.context);
    b = await board();
    expect(kid("fine").model).toEqual({ provider: doc.model.provider, modelId: doc.model.modelId });
    // the server's --model pin: every session runs on it, at its level clamped to what the pin has
    await fine.commit(async (tx: any) => { (await tx.doc(A.SessionMeta, fine.id)).ownModel = { provider: "piayn-stub", modelId: "big", thinkingLevel: "high" }; }, A.context);
    const pinned = { ...agent, harness: agent.harness, projectOf: agent.projectOf, pinnedRef: () => ({ provider: "pin-p", modelId: "pin-m" }), clampThinking: (_r: any, l: string) => (l === "high" ? "medium" : l) };
    b = await subagentsBoard(pinned, [ids.p1], isBusy, () => 42);
    expect(kid("fine").model).toEqual({ provider: "pin-p", modelId: "pin-m", thinking: "medium" });
    await fine.commit(async (tx: any) => { delete (await tx.doc(A.SessionMeta, fine.id)).ownModel; }, A.context);
  });

  // (Stage 5.2b, D273) how far a run has come: counted from the entries since run.first, later reads only the new ones
  test("(5.2b) runProgress: turns and tools since the run's first entry, its start; counted on, again from a new first; 500+; the board's working child carries it", async () => {
    maskingOn();
    const w = await agent.harness.conversation(Number(ids.worker), A.context);
    // (Stage 11.9s) its usage: 100 in, 10 out per call, `at` read from the cache, 1 written
    const usage = (calls: number, at: number) => ({ input: 100, output: 10 * calls, cacheRead: at, cacheWrite: 1, totalTokens: 0 });
    const answer = (calls: number, at: number, tag: string) => ({ kind: "pi.assistant", model: [{ role: "assistant", timestamp: at, usage: usage(calls, at), content: [{ type: "text", text: "x" }, ...Array.from({ length: calls }, (_, i) => ({ type: "toolCall", id: `${tag}-${i}`, name: "bash", arguments: { command: `echo ${SECRET} ${tag}-${i}` } }))] }] });
    let first = 0;
    await w.commit(async (tx: any) => {
      // (an entry before the run: not counted)
      await tx.appendEntry(w.id, answer(4, 100, "old"));
      first = Number((await tx.appendEntry(w.id, { kind: "pi.user", model: [{ role: "user", content: "go", timestamp: 7000 }] })).id);
      await tx.appendEntry(w.id, answer(2, 7100, "a"));
      await tx.appendEntry(w.id, { kind: "pi.tool-result", model: [{ role: "toolResult", toolCallId: "a-0", isError: false, content: [], timestamp: 7150 }] });
      await tx.appendEntry(w.id, answer(2, 7200, "b"));
      await tx.appendEntry(w.id, answer(1, 7300, "c"));
      const l = await tx.doc(LiveDoc, w.id); l.run = { taskId: 79, inputs: [], turns: 3, first }; l.tools = [{ callId: "c-0", name: "bash", status: "running" }];
    }, A.context);
    const live = async () => agent.harness.snapshot(LiveDoc, w.id, A.context);
    try {
      expect(await runProgress(agent.harness, ids.worker, await live())).toEqual({ turns: 3, tools: 5, since: 7000, now: { tool: "bash", arg: "echo [REDACTED] c-0" } });
      // (Stage 11.9s, D600) asked for its usage: the run's tokens (answers a, b, c), the last answer's (its context),
      // the time of the last entry counted; the entry before the run is not in it
      const tok = (calls: number, at: number) => 100 + 10 * calls + at + 1;
      expect(await runProgress(agent.harness, ids.worker, await live(), A.context, { usage: true })).toEqual({ turns: 3, tools: 5, since: 7000, now: { tool: "bash", arg: "echo [REDACTED] c-0" }, tokens: tok(2, 7100) + tok(2, 7200) + tok(1, 7300), ctxTokens: tok(1, 7300), lastAt: 7300 });
      // (and the linked sessions' state: the stall watch's mark and the child's plan row, Stage 11.9s)
      const wconv = await agent.harness.conversation(Number(ids.worker), A.context);
      await wconv.commit(async (tx: any) => { (await tx.doc(A.SessionMeta, wconv.id)).progress = { done: 1, total: 3, now: "step two" }; }, A.context);
      const marked = { ...agent, activity: { ...agent.activity, field: (id: string) => (id === ids.worker ? { busy: true, stalled: 4242 } : { busy: false }) } };
      const lp: any = await linkedProgressField(marked, { id: Number(ids.p1) });
      expect(Object.keys(lp.linkedProgress)).toEqual([ids.worker]);
      expect(lp.linkedProgress[ids.worker]).toEqual({ turns: 3, tools: 5, since: 7000, now: { tool: "bash", arg: "echo [REDACTED] c-0" }, tokens: tok(2, 7100) + tok(2, 7200) + tok(1, 7300), ctxTokens: tok(1, 7300), lastAt: 7300, stalled: 4242, todo: { done: 1, total: 3 } });
      // no mark, no plan: neither
      await wconv.commit(async (tx: any) => { delete (await tx.doc(A.SessionMeta, wconv.id)).progress; }, A.context);
      const plain = { ...agent, activity: { ...agent.activity, field: (id: string) => ({ busy: id === ids.worker }) } };
      const lp2: any = await linkedProgressField(plain, { id: Number(ids.p1) });
      expect(["stalled" in lp2.linkedProgress[ids.worker], "todo" in lp2.linkedProgress[ids.worker]]).toEqual([false, false]);
      // one more answer: counted on (the earlier ones not again, whoever reads at the same time)
      await w.commit(async (tx: any) => { await tx.appendEntry(w.id, answer(1, 7400, "d")); }, A.context);
      const both = await Promise.all([runProgress(agent.harness, ids.worker, await live()), runProgress(agent.harness, ids.worker, await live(), A.context, { usage: true })]);
      expect(both.map((p) => [p!.turns, p!.tools])).toEqual([[4, 6], [4, 6]]);
      expect([both[1]!.tokens, both[1]!.ctxTokens, both[1]!.lastAt, "tokens" in both[0]!]).toEqual([tok(2, 7100) + tok(2, 7200) + tok(1, 7300) + tok(1, 7400), tok(1, 7400), 7400, false]);
      // a steer (a new askedAt) keeps the start: the board's progress.since is the run's
      const p1 = await agent.harness.conversation(Number(ids.p1), A.context);
      await p1.commit(async (tx: any) => { (await tx.doc(SubagentsDoc, p1.id)).agents.worker.askedAt = 9000; }, A.context);
      const kid = session(await board(), "p1").agents.find((a: any) => a.name === "worker");
      expect([kid.askedAt, kid.progress]).toEqual([9000, { turns: 4, tools: 6, since: 7000 }]);
      expect(JSON.stringify(kid)).not.toContain("ghp_");
      // a new run (another first): counted again from it
      let second = 0;
      await w.commit(async (tx: any) => {
        second = Number((await tx.appendEntry(w.id, { kind: "pi.user", model: [{ role: "user", content: "again", timestamp: 8000 }] })).id);
        await tx.appendEntry(w.id, answer(3, 8100, "e"));
        const l = await tx.doc(LiveDoc, w.id); l.run = { taskId: 80, inputs: [], turns: 1, first: second }; delete l.tools;
      }, A.context);
      expect(await runProgress(agent.harness, ids.worker, await live())).toEqual({ turns: 1, tools: 3, since: 8000, now: { thinking: true } });
      // a run pi-durable did not record a first for: its turns, no tools
      expect(await runProgress(agent.harness, ids.worker, { run: { taskId: 1, inputs: [], turns: 2 } })).toEqual({ turns: 2, tools: 0, now: { thinking: true } });
      expect(await runProgress(agent.harness, ids.worker, {})).toBeUndefined();
    } finally {
      await w.commit(async (tx: any) => { const l = await tx.doc(LiveDoc, w.id); delete l.run; delete l.tools; }, A.context);
      await p1Restore();
    }
    // a long run: the first read stops at PROGRESS_SCAN entries (a floor: more), the next one goes on from there
    const long: any = await A.createSession(agent, dir);
    let start = 0;
    await long.commit(async (tx: any) => {
      start = Number((await tx.appendEntry(long.id, { kind: "pi.user", model: [{ role: "user", content: "long", timestamp: 1 }] })).id);
      for (let i = 0; i < PROGRESS_SCAN + 10; i++) await tx.appendEntry(long.id, answer(1, 2 + i, `l${i}`));
    }, A.context);
    const lp = { run: { taskId: 2, inputs: [], turns: 1, first: start } };
    const a = await runProgress(agent.harness, String(long.id), lp);
    expect([a!.turns, a!.tools, a!.more]).toEqual([PROGRESS_SCAN - 1, PROGRESS_SCAN - 1, true]);
    const b = await runProgress(agent.harness, String(long.id), lp);
    expect([b!.turns, b!.more]).toEqual([PROGRESS_SCAN + 10, true]);
  });
  const p1Restore = async () => { const p1 = await agent.harness.conversation(Number(ids.p1), A.context); await p1.commit(async (tx: any) => { (await tx.doc(SubagentsDoc, p1.id)).agents.worker.askedAt = 1000; }, A.context); };

  test("the routes: the scan finds the parents; a session that starts working after it is looked at; dismiss refusals", async () => {
    const routes = new Map<string, (c: any) => Promise<Response>>();
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
    const logs: string[] = [];
    registerSubagentBoardRoutes({ route: (p: any, _o: any, h: any) => { routes.set(String(p), h); }, json, log: (...a: unknown[]) => logs.push(a.join(" ")), agent } as any);
    const get = async () => (await (await routes.get("/api/subagents/board")!({ req: new Request("http://x/api/subagents/board") })).json()) as any;
    // the activity: the server's own (agent.activity), driven by a made-up task graph
    agent.activity.update({ tasks: { 1: { conversationId: Number(ids["busy-one"]) } } });
    const b = await get();
    expect(b.sessions.map((s: any) => s.id).sort()).toEqual([ids.p1, ids.p2, ids.p4, ids.p6].sort());
    // a new parent after the scan: its child starts working, the parent shows on the next answer
    const p5: any = await A.createSession(agent, dir);
    await child(p5, "late", { askedAt: 3 });
    agent.activity.update({ tasks: { 1: { conversationId: Number(ids["busy-one"]) }, 2: { conversationId: Number(ids.late) } } });
    // (the activity's push is coalesced, PUSH_DELAY_MS 100, and the new session is read then: polled)
    let seen: any;
    for (let i = 0; i < 100 && !seen; i++) { seen = (await get()).sessions.find((s: any) => s.id === String(p5.id)); if (!seen) await new Promise((r) => setTimeout(r, 20)); }
    expect(seen.agents.map((a: any) => [a.name, a.state])).toEqual([["late", "working"]]);
    const post = (body: unknown) => routes.get("/api/subagents/dismiss")!({ req: new Request("http://x/api/subagents/dismiss", { method: "POST" }), smallJson: async () => ({ body }) });
    expect((await post({ parent: "x", name: "broke", at: 1 })).status).toBe(400);
    expect((await post({ parent: ids.p1, name: "Bad Name", at: 1 })).status).toBe(400);
    expect((await post({ parent: ids.p1, name: "nobody", at: 1 })).status).toBe(404);
    expect((await post({ parent: ids.p1, name: "fine", at: 750 })).status).toBe(409);
    // (Stage 5.6a) a dismissal tells the parent's listeners (the Priority view counts its failedAgents again)
    const heard: string[] = [];
    onSubagentsChanged((p) => heard.push(p));
    expect(await (await post({ parent: ids.p1, name: "broke", at: 950 })).json()).toEqual({ dismissed: false, newer: true });
    expect(heard).toEqual([]);
    expect(await (await post({ parent: ids.p1, name: "broke", at: 990 })).json()).toEqual({ dismissed: true });
    expect(heard).toEqual([ids.p1]);
    expect(logs.some((l) => l.includes("broke's failure dismissed"))).toBe(true);
    expect((await routes.get("/api/subagents/board")!({ req: new Request("http://x/api/subagents/board", { method: "POST" }) })).status).toBe(405);
    agent.activity.update({ tasks: {} });
  });

  // (Stage 5.6a, D291) one judgement for the board's needs and the Priority view's failedAgents (src/subagents.ts childNeedsYou)
  test("(5.6a) needs: a failure nobody dismissed, not at work; a workflow node's only once its run is over or paused; the Priority names the same", async () => {
    const p7: any = await A.createSession(agent, dir);
    await child(p7, "plain", { askedAt: 1, answeredAt: 2, status: "failed", error: "x" });
    await child(p7, "seen", { askedAt: 1, answeredAt: 3, status: "failed", error: "x", dismissed: 3 });
    await child(p7, "wf1-a", { askedAt: 1, answeredAt: 4, status: "failed", error: "x", workflow: { run: "wf1", node: "a", attempt: 1 } });
    await child(p7, "ok", { askedAt: 1, answeredAt: 5, status: "answered" });
    const setRun = (status: string) => p7.commit(async (tx: any) => { (await tx.doc(WorkflowDoc, p7.id)).runs.wf1 = { status, nodes: {} }; }, A.context);
    const needs = async () => Object.fromEntries((await subagentsBoard(agent, [String(p7.id)], isBusy)).sessions[0].agents.map((a: any) => [a.name, a.needs]));
    const names = async () => {
      const doc: any = await agent.harness.snapshot(SubagentsDoc, p7.id, A.context), wf: any = await agent.harness.snapshot(WorkflowDoc, p7.id, A.context);
      return needsYouNames(doc.agents, wf.runs, isBusy);
    };
    await setRun("running");
    expect(await needs()).toEqual({ plain: true, seen: undefined, "wf1-a": undefined, ok: undefined });
    expect(await names()).toEqual(["plain"]);
    for (const status of ["paused", "failed"]) {
      await setRun(status);
      expect(await needs()).toEqual({ plain: true, seen: undefined, "wf1-a": true, ok: undefined });
      expect(await names()).toEqual(["plain", "wf1-a"]);
    }
    // at work again (a person's message): nobody needed while it works
    busy.add(ids.plain);
    try { expect([(await needs()).plain, await names()]).toEqual([undefined, ["wf1-a"]]); } finally { busy.delete(ids.plain); }
    expect([childNeedsYou({ sessionId: "1", reported: [], spawnedAt: 1, status: "failed", answeredAt: 2, deletedAt: 3 }, { busy: false }), childNeedsYou({ sessionId: "1", reported: [], spawnedAt: 1, status: "failed", answeredAt: 2, dismissed: 1 }, { busy: false })]).toEqual([false, true]);
  });

  // (Stage 5.6b) a child whose run failed at once was in no busy set the activity pushed: its parent waited for the next scan
  test("(5.6b) a parent whose subagents changed joins the shared parents without a scan (its child never seen at work)", async () => {
    const parents = subagentParents(agent);
    await parents.ensure(); // (scanned by the routes test: within its time, no scan now)
    const p8: any = await A.createSession(agent, dir);
    await child(p8, "quick-fail", { askedAt: 1, answeredAt: 2, status: "failed", error: "x" });
    expect(parents.list().has(String(p8.id))).toBe(false);
    noteSubagentsChanged(String(p8.id));
    expect(parents.list().has(String(p8.id))).toBe(true);
    const b = await subagentsBoard(agent, parents.list(), isBusy);
    expect(b.sessions.find((s: any) => s.id === String(p8.id))?.agents.map((a: any) => [a.name, a.needs])).toEqual([["quick-fail", true]]);
  });
});
