// "Done when" goals (Stage 2.5j, src/goals.ts + agent.ts goal hook + server.ts POST /api/sessions/:id/goal): the
// command check, the message to the agent and its note, the hook (fail -> next message, pass -> met, MAX_CHECKS -> given
// up, a goal replaced meanwhile, Stop, plan mode), and over HTTP the real check in the project's folder (output masked,
// timeout), /state and the SSE state, the list row, Stop. Adapted from pi-pocket (MIT) test/goals.test.ts. The stub model
// answers any text; no network. Run:
//   bun test tests/goals.test.ts
import { describe, expect, test } from "bun:test";
import { defineExtension, GenerationTask, hook } from "@earendil-works/pi-durable";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as A from "../src/agent.ts";
import { checkTail, CUT_OFF_TAIL, GOAL_PREFIX, goalCheckNote, goalCommand, goalContinue, goalEndField, goalEntryText, goalField, GoalRefused, goalSection, MAX_CHECKS, MAX_GOAL_COMMAND, TAIL_CHARS } from "../src/goals.ts";
import { registerSecret } from "../src/mask.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { sseState } from "./helpers/http.ts";
import { poll } from "./helpers/poll.ts";
import { startServer, waitLog, type Srv } from "./helpers/server.ts";
import { viewState } from "../src/durable-views.ts";

cleanEnv();

const ROOT = join(import.meta.dir, "..");
const ctx = A.context;
const tmp = tmpHome("piayn-goals-");
const SECRET = "goal-secret-value-0123456789abcdef";
registerSecret(SECRET, "test");

describe("goals.ts", () => {
  test("goalCommand: trimmed; empty, too long, NUL, a known secret refused", () => {
    expect(goalCommand("  bun test \n")).toBe("bun test");
    const code = (raw: unknown) => { try { goalCommand(raw); return "ok"; } catch (e) { return e instanceof GoalRefused ? `${e.status} ${e.code}` : String(e); } };
    expect([code(""), code("  "), code(5), code(undefined), code("a\0b"), code("x".repeat(MAX_GOAL_COMMAND + 1)), code(`curl -H ${SECRET} x`)])
      .toEqual(["400 bad_goal", "400 bad_goal", "400 bad_goal", "400 bad_goal", "400 bad_goal", "413 text_too_long", "400 goal_secret"]);
    expect(code("x".repeat(MAX_GOAL_COMMAND))).toBe("ok");
  });

  test("checkTail: secrets masked before the cut, at most TAIL_CHARS, a cut base64url run dropped", () => {
    expect(checkTail(`fail ${SECRET}\n`)).toBe("fail [REDACTED]");
    const long = `${"A".repeat(10)}${"z".repeat(TAIL_CHARS + 5)}\nend`;
    const t = checkTail(long);
    expect(t.length).toBeLessThanOrEqual(TAIL_CHARS);
    expect(t).toBe("end");
    expect(checkTail("", "It did not finish within 1 minute(s).")).toBe("It did not finish within 1 minute(s).");
    expect(checkTail("out", "why")).toBe("out\nwhy");
  });

  test("the message to the agent reads back as a check note; goalField masks the command", () => {
    const msg = goalContinue({ command: "bun test", passed: false, code: 1, tail: "1 fail\nexpected 2" }, 2, 5);
    expect(msg.startsWith(GOAL_PREFIX)).toBe(true);
    expect(msg).toContain("still fails (exit code 1, check 2 of 5)");
    expect(goalCheckNote(msg)).toEqual({ code: "goal_failed", params: { command: "bun test", code: 1, tries: 2, max: 5 }, text: "`bun test` failed (exit code 1, check 2 of 5).", output: "1 fail\nexpected 2" });
    const quiet = goalCheckNote(goalContinue({ command: "x", passed: false, code: 3, tail: "" }, 1, 5));
    expect([quiet?.code, quiet?.output]).toEqual(["goal_failed", undefined]);
    const cut = goalCheckNote(goalContinue({ command: "x", passed: false, code: -1, tail: CUT_OFF_TAIL, cutOff: true }, 3, 5));
    expect([cut?.code, cut?.params]).toEqual(["goal_cut_off", { command: "x", tries: 3, max: 5 }]);
    expect(goalCheckNote("hello")).toBeUndefined();
    expect(goalCheckNote("[goal] something else")).toBeUndefined();
    expect(goalEntryText("met", "bun test", 2, 5)).toContain("passes (check 2 of 5)");
    expect(goalField({ command: `x ${SECRET}`, tries: 1, max: 5, at: 9, counted: ["7"] }, (s) => s.replace(SECRET, "***"))).toEqual({ goal: { command: "x ***", tries: 1, max: 5, at: 9 } });
    expect([goalField(undefined, String), goalField({ command: "" }, String)]).toEqual([{}, {}]);
    // (Stage 5.6h, D292) how the last goal ended: met or gave_up only, numbers as numbers
    expect(goalEndField({ event: "met", at: 7, tries: 2, max: 5, extra: 1 })).toEqual({ goalEnd: { event: "met", at: 7, tries: 2, max: 5 } });
    expect(goalEndField({ event: "gave_up", at: "x", tries: 5 })).toEqual({ goalEnd: { event: "gave_up", at: 0, tries: 5, max: MAX_CHECKS } });
    expect([goalEndField(undefined), goalEndField({ event: "set" }), goalEndField("met")]).toEqual([{}, {}, {}]);
    expect(goalSection({ command: `t ${SECRET}`, max: 5 })).toBe("This session has a goal: `t [REDACTED]` must pass. It runs in the working directory after each of your final answers; while it fails, you get the end of its output and keep going, for 5 checks at most.");
  });
});

describe("the goal hook in the agent", () => {
  type Opened = Awaited<ReturnType<typeof A.openAgent>>;
  const send = (agent: Opened, c: any, text: string) => A.sendMessage(c, text, undefined, undefined, "steer", undefined, undefined, agent.chooseNext);
  async function state(c: any) { const v = await viewState(c, ctx); const s = A.summarize(v.value); v.dispose?.(); return s; }
  async function run(agent: Opened, c: any, text: string) { await send(agent, c, text); await c.waitForIdle(ctx); return state(c); }
  const notes = (s: any) => s.items.filter((i: any) => i.type === "note" && String(i.code).startsWith("goal_"));

  async function withAgent(name: string, results: (n: number, command: string) => { code: number | null; output: string; timedOut?: boolean } | Promise<any>, fn: (agent: Opened, c: any, calls: string[], changed: string[]) => Promise<void>, extra: Partial<Parameters<typeof A.openAgent>[0]> = {}) {
    const dir = join(tmp, name);
    mkdirSync(dir, { recursive: true });
    const calls: string[] = [], changed: string[] = [];
    const agent = await A.openAgent({
      stub: true, dbPath: join(dir, "a.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log: () => {},
      // (like run(): a kill ends it at once with code null)
      runGoalCheck: async (_t, command, o) => {
        calls.push(command);
        const killed = new Promise<any>((res) => o.signal.addEventListener("abort", () => res({ code: null, output: "" })));
        return { timedOut: false, ...await Promise.race([results(calls.length, command), killed]) };
      },
      onGoal: (id) => changed.push(id),
      ...extra,
    });
    agent.harness.resume();
    try {
      const c: any = await A.createSession(agent, dir);
      await fn(agent, c, calls, changed);
    } finally {
      await agent.harness.close(ctx).catch(() => {});
      await agent.codemode.close().catch(() => {});
    }
  }

  test("fail, fail, pass: two messages to the agent, then met and cleared; the next answer runs no check", async () => {
    await withAgent("met", (n) => n < 3 ? { code: 1, output: `run ${n} failed ${SECRET}` } : { code: 0, output: "ok" }, async (agent, c, calls, changed) => {
      const set = await A.setGoal(c, "bun test", agent);
      expect([set.goal?.command, set.goal?.tries, set.goal?.max, set.row.goal]).toEqual(["bun test", 0, MAX_CHECKS, true]);
      expect(await A.sessionGoal(agent, c)).toEqual({ goal: { command: "bun test", tries: 0, max: 5, at: set.goal!.at } });
      const s = await run(agent, c, "hello");
      expect(calls).toEqual(["bun test", "bun test", "bun test"]);
      // (Stage 5.6h, D292) the goal is gone; how it ended stays for the work chip
      expect(await A.sessionGoal(agent, c)).toEqual({ goalEnd: { event: "met", at: expect.any(Number), tries: 3, max: 5 } });
      expect(changed.length).toBeGreaterThan(0);
      const ns = notes(s);
      expect(ns.map((n: any) => n.code)).toEqual(["goal_set", "goal_failed", "goal_failed", "goal_met"]);
      expect(ns[1].params).toEqual({ command: "bun test", code: 1, tries: 1, max: 5 });
      expect(ns[1].output).toBe("run 1 failed [REDACTED]");
      expect(ns[3].params).toMatchObject({ tries: 3, max: 5 });
      // the order: the answer, then the check's note (met comes after the last answer)
      const kinds = s.items.map((i: any) => i.type === "note" ? i.code : i.type);
      expect(kinds).toEqual(["goal_set", "user", "assistant", "goal_failed", "assistant", "goal_failed", "assistant", "goal_met"]);
      // no user bubble for the check messages; the model saw them (the stub echoes its input)
      expect(s.items.filter((i: any) => i.type === "user").length).toBe(1);
      expect(s.items.filter((i: any) => i.type === "assistant")[1].text).toContain("stub reply: [goal] `bun test` still fails (exit code 1, check 1 of 5)");
      expect(JSON.stringify(s)).not.toContain(SECRET);
      await run(agent, c, "again");
      expect(calls.length).toBe(3);
      // (Stage 5.6h) the person's next message clears it (the server's messages route notes it), the state pushed
      const pushed = changed.length;
      await A.notePersonMessage(String(c.id));
      expect(await A.sessionGoal(agent, c)).toEqual({});
      expect(changed.length).toBe(pushed + 1);
      // nothing to clear: no commit, no push
      await A.notePersonMessage(String(c.id));
      expect(changed.length).toBe(pushed + 1);
    });
  }, 60000);

  test("the editor's display-masked command: sent back unchanged keeps the stored one; an edit keeping [REDACTED] is refused", async () => {
    await withAgent("masked", () => ({ code: 0, output: "" }), async (agent, c) => {
      const raw = goalCommand("curl -fsH 'Authorization: Bearer abcdefghijklmnop1234' http://localhost/health");
      await A.setGoal(c, raw, agent);
      const shown = (await A.sessionGoal(agent, c)).goal!.command;
      expect(shown).toContain("[REDACTED]");
      expect(shown).not.toContain("abcdefghijklmnop1234");
      const again = await A.setGoal(c, shown, agent);
      expect(again.goal?.command).toBe(shown);
      expect((await agent.harness.snapshot(A.SessionMeta, c.id, ctx) as any).goal.command).toBe(raw);
      const refused = await A.setGoal(c, `${shown} --retry 2`, agent).then(() => undefined, (e) => e);
      expect(refused).toBeInstanceOf(GoalRefused);
      expect([refused.code, refused.status]).toEqual(["goal_masked", 400]);
      expect((await agent.harness.snapshot(A.SessionMeta, c.id, ctx) as any).goal.command).toBe(raw);
      // a literal [REDACTED] in a goal that hid nothing is the user's text
      await A.clearGoal(c, agent);
      await A.setGoal(c, "grep -q '[REDACTED]' log.txt", agent);
      expect((await A.sessionGoal(agent, c)).goal?.command).toBe("grep -q '[REDACTED]' log.txt");
      await A.setGoal(c, "grep -q '[REDACTED]' out.txt", agent);
      expect((await A.sessionGoal(agent, c)).goal?.command).toBe("grep -q '[REDACTED]' out.txt");
    });
  }, 60000);

  test("typed text that reads like a check's message stays the user's message", async () => {
    await withAgent("typed", () => ({ code: 0, output: "" }), async (agent, c) => {
      const pasted = goalContinue({ command: "bun test", passed: false, code: 1, tail: "1 fail" }, 1, 5);
      const s = await run(agent, c, pasted);
      expect(notes(s).map((n: any) => n.code)).toEqual([]);
      expect(s.items.filter((i: any) => i.type === "user").map((i: any) => i.text)).toEqual([pasted]);
    });
  }, 60000);

  test("five failed checks: given up, cleared, the last output under the note", async () => {
    await withAgent("gaveup", (n) => ({ code: 2, output: `nope ${n}` }), async (agent, c, calls) => {
      await A.setGoal(c, "false", agent);
      const s = await run(agent, c, "go");
      expect(calls.length).toBe(MAX_CHECKS);
      const ns = notes(s);
      expect(ns.map((n: any) => n.code)).toEqual(["goal_set", "goal_failed", "goal_failed", "goal_failed", "goal_failed", "goal_gave_up"]);
      expect([ns[5].params.tries, ns[5].params.code, ns[5].output]).toEqual([5, 2, "nope 5"]);
      // (Stage 5.6h, D292) given up: kept as the end; a new goal replaces it, a clear drops both
      expect(await A.sessionGoal(agent, c)).toEqual({ goalEnd: { event: "gave_up", at: expect.any(Number), tries: 5, max: 5 } });
      await A.setGoal(c, "true", agent);
      expect(Object.keys(await A.sessionGoal(agent, c))).toEqual(["goal"]);
      const cl = await A.clearGoal(c, agent);
      expect([cl.changed, cl.dropped]).toEqual([true, true]);
      expect(await A.sessionGoal(agent, c)).toEqual({});
      // an end alone: cleared, changed, no goal dropped (no note)
      await agent.harness.conversation(c.id, ctx).then((cv: any) => cv.commit(async (tx: any) => { (await tx.doc(A.SessionMeta, cv.id)).goalEnd = { event: "met", at: 1, tries: 1, max: 5 }; }, ctx));
      expect((await A.sessionGoal(agent, c)).goalEnd?.event).toBe("met");
      const end = await A.clearGoal(c, agent);
      expect([end.changed, end.dropped]).toEqual([true, false]);
      expect(await A.sessionGoal(agent, c)).toEqual({});
      expect(notes(await state(c)).map((n: any) => n.code).slice(-2)).toEqual(["goal_set", "goal_dropped"]);
    });
  }, 60000);

  test("a goal replaced during its check: the old check counts for nothing; clearGoal drops it with a note", async () => {
    let swap: (() => Promise<unknown>) | undefined;
    await withAgent("replaced", async (n) => { if (n === 1) await swap?.(); return { code: 1, output: "x" }; }, async (agent, c, calls) => {
      await A.setGoal(c, "old", agent);
      swap = () => A.setGoal(c, "new", agent);
      const s = await run(agent, c, "go");
      expect(calls).toEqual(["old"]);
      expect((await A.sessionGoal(agent, c)).goal).toMatchObject({ command: "new", tries: 0 });
      expect(notes(s).map((n: any) => n.code)).toEqual(["goal_set", "goal_set"]);
      const cl = await A.clearGoal(c, agent);
      expect([cl.changed, "goal" in cl.row]).toEqual([true, false]);
      expect((await A.clearGoal(c, agent)).changed).toBe(false);
      expect(notes(await state(c)).map((n: any) => n.code)).toEqual(["goal_set", "goal_set", "goal_dropped"]);
    });
  }, 60000);

  test("plan mode: no check while it is on", async () => {
    await withAgent("plan", () => ({ code: 1, output: "" }), async (agent, c, calls) => {
      await A.setGoal(c, "check", agent);
      await A.setPlanMode(c, true, agent);
      await run(agent, c, "plan it");
      expect(calls.length).toBe(0);
      await A.setPlanMode(c, false, agent);
      await A.clearGoal(c, agent);
    });
  }, 60000);

  test("an older process's memos in the generation (kept one release): its result is used, a started check is cut off; neither runs", async () => {
    // (Stage 10.4i, D499) before it, the hook ran the check itself and kept it in the generation's memos; a restart
    // during that check runs the request again, and the new hook takes them over
    let n = 0;
    const oldMemos = defineExtension({ name: "old-goal-memos", hooks: [hook(GenerationTask, { beforeRequest: (async (_r: any, api: any, c: any) => {
      n++;
      if (n === 1) await api.memo("piayn.goal-check", { command: "check", passed: false, code: 3, tail: "old run" }, c);
      if (n === 2) await api.memo("piayn.goal-check-started", true, c);
      return undefined;
    }) as any })] });
    await withAgent("memos", () => ({ code: 0, output: "" }), async (agent, c, calls) => {
      await A.setGoal(c, "check", agent);
      const s = await run(agent, c, "go");
      expect(calls).toEqual(["check"]);
      const ns = notes(s);
      expect(ns.map((x: any) => x.code)).toEqual(["goal_set", "goal_failed", "goal_cut_off", "goal_met"]);
      expect([ns[1].params, ns[1].output]).toEqual([{ command: "check", code: 3, tries: 1, max: 5 }, "old run"]);
      expect((await A.sessionGoal(agent, c)).goalEnd).toMatchObject({ event: "met", tries: 3 });
    }, { extraExtensions: [oldMemos] });
  }, 60000);

  test("Stop during a check: the answer is in already, the check (the generation's child task) is killed, no next message", async () => {
    let started!: () => void;
    const begun = new Promise<void>((r) => { started = r; });
    await withAgent("stop", (_n) => new Promise((resolve) => { started(); setTimeout(() => resolve({ code: 1, output: "late" }), 20000); }), async (agent, c, calls) => {
      await A.setGoal(c, "slow", agent);
      await send(agent, c, "go");
      await begun;
      expect((await A.sessionGoal(agent, c)).goal?.checking).toBeNumber();
      // (Stage 10.4i, D499) the answer is stored before its check, which is a task the generation owns (pi-durable onYield tasks)
      expect((await state(c)).items.filter((i: any) => i.type === "assistant").length).toBe(1);
      const tasks = (await agent.harness.inspect(ctx)).tasks.map((t: any) => t.record);
      const checks = tasks.filter((t: any) => t.kind === "piayn.goal-check");
      expect(checks.map((t: any) => [t.input.command, tasks.find((o: any) => o.id === t.owner)?.kind])).toEqual([["slow", GenerationTask.definition.name]]);
      const t0 = Date.now();
      // (no cancelGoalCheck: the abort of the run reaches its child)
      await A.stopSession(c);
      await c.waitForIdle(ctx);
      expect(Date.now() - t0).toBeLessThan(10000);
      const s = await state(c);
      expect(calls.length).toBe(1);
      expect(notes(s).map((n: any) => n.code)).toEqual(["goal_set"]);
      expect((await A.sessionGoal(agent, c)).goal).toMatchObject({ command: "slow", tries: 0 });
      expect((await A.sessionGoal(agent, c)).goal?.checking).toBeUndefined();
    });
  }, 60000);
});

describe("a restart during a check", () => {
  test("the check is not run again: the agent is told it was cut off", async () => {
    const dir = join(tmp, "restart");
    mkdirSync(dir, { recursive: true });
    const calls: string[] = [];
    let started!: () => void;
    const begun = new Promise<void>((r) => { started = r; });
    // the model's answers, in both processes
    let answers = 0;
    const counter = defineExtension({ name: "count-answers", hooks: [hook(GenerationTask, { afterResponse: (() => { answers++; }) as any })] });
    const open = (slow: boolean) => A.openAgent({
      stub: true, dbPath: join(dir, "a.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log: () => {}, extraExtensions: [counter],
      runGoalCheck: async (_t, command, o) => {
        calls.push(command);
        if (!slow) return { code: 0, output: "", timedOut: false };
        started();
        return new Promise((res) => o.signal.addEventListener("abort", () => res({ code: null, output: "", timedOut: false })));
      },
    });
    let agent = await open(true);
    agent.harness.resume();
    const c0: any = await A.createSession(agent, dir);
    const id = String(c0.id);
    await A.setGoal(c0, "check", agent);
    await A.sendMessage(c0, "go", undefined, undefined, "steer", undefined, undefined, agent.chooseNext);
    await begun;
    await agent.harness.close(ctx).catch(() => {});
    await agent.codemode.close().catch(() => {});
    agent = await open(false);
    agent.harness.resume();
    try {
      const c: any = await A.getSession(agent, id);
      await c.waitForIdle(ctx);
      const v = await viewState(c, ctx); const s = A.summarize(v.value); v.dispose?.();
      const codes = s.items.filter((i: any) => i.type === "note" && String(i.code).startsWith("goal_")).map((i: any) => i.code);
      // the cut-off check counted as check 1; the next answer's check passed
      expect(calls).toEqual(["check", "check"]);
      expect(codes).toEqual(["goal_set", "goal_cut_off", "goal_met"]);
      // (Stage 10.4i, D499) the answer was stored before its check: the restart runs the check's task again, not the
      // model's request (no second answer to the first message, no aborted one)
      expect(answers).toBe(2);
      expect(s.items.map((i: any) => i.type === "note" ? i.code : i.type)).toEqual(["goal_set", "user", "assistant", "goal_cut_off", "assistant", "goal_met"]);
      expect((await agent.harness.inspect(ctx)).tasks.filter((t: any) => t.record.kind === "piayn.goal-check")).toEqual([]);
      expect(await A.sessionGoal(agent, c)).toEqual({ goalEnd: { event: "met", at: expect.any(Number), tries: 2, max: 5 } }); // (Stage 5.6h)
    } finally {
      await agent.harness.close(ctx).catch(() => {});
      await agent.codemode.close().catch(() => {});
    }
  }, 60000);
});

describe("the server's shutdown during a check", () => {
  test("closeGoals, then the runners' stop kills it: no result, no new request; the next start cuts it off", async () => {
    const dir = join(tmp, "shutdown");
    mkdirSync(dir, { recursive: true });
    const calls: string[] = [];
    let started!: () => void, kill!: () => void, answers = 0;
    const begun = new Promise<void>((r) => { started = r; });
    const counter = defineExtension({ name: "count-answers", hooks: [hook(GenerationTask, { afterResponse: (() => { answers++; }) as any })] });
    const open = (slow: boolean) => A.openAgent({
      stub: true, dbPath: join(dir, "a.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log: () => {}, extraExtensions: [counter],
      runGoalCheck: async (_t, command) => {
        calls.push(command);
        if (!slow) return { code: 0, output: "", timedOut: false };
        started();
        return new Promise((res) => { kill = () => res({ code: null, output: "", timedOut: false }); });
      },
    });
    const checks = async (agent: any) => (await agent.harness.inspect(ctx)).tasks.filter((t: any) => t.record.kind === "piayn.goal-check");
    let agent = await open(true);
    agent.harness.resume();
    const c0: any = await A.createSession(agent, dir);
    const id = String(c0.id);
    await A.setGoal(c0, "check", agent);
    await A.sendMessage(c0, "go", undefined, undefined, "steer", undefined, undefined, agent.chooseNext);
    await begun;
    expect((await checks(agent)).length).toBe(1);
    agent.closeGoals();
    kill(); // (as the server's runners.stop() kills the check's process)
    // the killed check is no result: its task waits for the harness to close (no count, no next message, no request)
    await new Promise((r) => setTimeout(r, 300));
    expect([(await checks(agent)).map((t: any) => t.record.state.checkpoint.phase), calls.length, answers]).toEqual([["run"], 1, 1]);
    expect((await A.sessionGoal(agent, c0)).goal).toMatchObject({ tries: 0 });
    await agent.harness.close(ctx).catch(() => {});
    await agent.codemode.close().catch(() => {});
    agent = await open(false);
    agent.harness.resume();
    try {
      const c: any = await A.getSession(agent, id);
      await c.waitForIdle(ctx);
      const v = await viewState(c, ctx); const s = A.summarize(v.value); v.dispose?.();
      expect([calls, answers]).toEqual([["check", "check"], 2]);
      expect(s.items.map((i: any) => i.type === "note" ? i.code : i.type)).toEqual(["goal_set", "user", "assistant", "goal_cut_off", "assistant", "goal_met"]);
      expect((await A.sessionGoal(agent, c)).goalEnd).toMatchObject({ event: "met", tries: 2 });
      expect(await checks(agent)).toEqual([]);
    } finally {
      await agent.harness.close(ctx).catch(() => {});
      await agent.codemode.close().catch(() => {});
    }
  }, 60000);
});

const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });
// (as tests/plan.test.ts) a stub server; the server knows SECRET as PIAYN_STUB_SECRET. Checks time out after 60 s, so a
// slow command start under load is never taken for a timeout (the Stop and restart tests); only the timeout test, last
// before the 404 one, restarts the server with a 2 s limit (3.0j; 3 s until Stage 7.9c)
const SERVER_ENV = { HOME: testHome, PIAYN_STUB_SECRET: SECRET, PIAYN_GOAL_TIMEOUT_MS: "60000" };
const SHORT_ENV = { ...SERVER_ENV, PIAYN_GOAL_TIMEOUT_MS: "2000" };

describe("goals over HTTP (the check in the project's folder, on this computer)", () => {
  const home = join(tmp, "home");
  const P = join(tmp, "proj");
  mkdirSync(P, { recursive: true });
  let s: Srv, sid = "", pid = "";
  const call = async (path: string, init: RequestInit = {}) => {
    const r = await fetch(`${s.base}${path}`, init);
    const t = await r.text();
    let j: any = {};
    try { j = JSON.parse(t); } catch {}
    return { status: r.status, j };
  };
  const post = (path: string, body: unknown) => call(path, { method: "POST", headers: { origin: s.base, "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) });
  const get = (path: string) => call(path);
  /**
   * Polls `probe` (tests/helpers/poll.ts) until `ok` holds for its value, then returns it; throws (with `what`) after `ms`. A deadline,
   * not a count of polls: under a parallel run each /state request is slower, and a count would shrink the wait (3.0j).
   * `ms` stays below the timeout of every test that calls it, so a hang fails with `what` and no poll outlives its test.
   */
  const until = <T>(what: string, probe: () => T | Promise<T>, ok: (v: T) => unknown, ms = 30000) => poll(what, probe, { ok, ms });
  const state = async () => (await get(`/api/sessions/${sid}/state`)).j;
  const idle = () => until("the session to settle", state, (st: any) => !st.busy && !(st.items ?? []).some((x: any) => x.queued));
  const goalNotes = (st: any) => st.items.filter((i: any) => i.type === "note" && String(i.code).startsWith("goal_"));

  test("start, a project and a session", async () => {
    s = await startServer({ home, env: SERVER_ENV });
    const p = await post("/api/projects", { path: P });
    expect(p.status).toBe(201);
    pid = p.j.project?.id ?? p.j.id;
    const r = await post("/api/sessions", { projectId: pid });
    expect(r.status).toBe(201);
    sid = String(r.j.id);
  }, 40000);

  test("set: /state, the list row and the open stream follow; bad bodies refused", async () => {
    const sse = await sseState(s.base, sid), seen = sse.states;
    expect("goal" in seen[seen.length - 1]).toBe(false);
    let r = await post(`/api/sessions/${sid}/goal`, { command: "  exit 1  " });
    expect([r.status, r.j.ok, r.j.goal?.command, r.j.goal?.tries, r.j.goal?.max, r.j.session?.goal]).toEqual([200, true, "exit 1", 0, 5, true]);
    expect((await get(`/api/sessions/${sid}/state`)).j.goal).toMatchObject({ command: "exit 1", tries: 0, max: 5 });
    await until("the stream's goal", () => seen[seen.length - 1].goal, Boolean);
    expect(seen[seen.length - 1].goal).toMatchObject({ command: "exit 1" });
    expect((await get("/api/sessions")).j.sessions.find((x: any) => x.id === sid)?.goal).toBe(true);
    for (const [body, status, code] of [[{}, 400, "bad_goal"], [{ command: "" }, 400, "bad_goal"], [[], 400, "bad_goal"], ["null", 400, "bad_goal"], [{ command: `echo ${SECRET}` }, 400, "goal_secret"], [{ command: "x".repeat(2001) }, 413, "text_too_long"]] as const) {
      r = await post(`/api/sessions/${sid}/goal`, body);
      expect([JSON.stringify(body).slice(0, 40), r.status, r.j.code]).toEqual([JSON.stringify(body).slice(0, 40), status, code]);
    }
    expect((await call(`/api/sessions/${sid}/goal`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ clear: true }) })).status).toBe(403); // no Origin
    r = await post(`/api/sessions/${sid}/goal`, { clear: true });
    expect([r.status, r.j.changed, "goal" in r.j.session]).toEqual([200, true, false]);
    await until("the stream's goal gone", () => seen[seen.length - 1].goal, (g) => !g);
    expect("goal" in seen[seen.length - 1]).toBe(false);
    expect((await post(`/api/sessions/${sid}/goal`, { clear: true })).j.changed).toBe(false);
    sse.close();
    await waitLog(s, `session ${sid} goal set (6 characters)`);
    expect(s.log()).not.toContain(SECRET);
    expect(goalNotes(await idle()).map((n: any) => n.code)).toEqual(["goal_set", "goal_dropped"]);
  }, 60000);

  test("the check runs in the project's folder: fails once (its output masked), then passes", async () => {
    writeFileSync(join(P, "secret.txt"), `token ${SECRET}\n`);
    expect((await post(`/api/sessions/${sid}/goal`, { command: "cat secret.txt; test -f ok || { touch ok; echo missing ok; exit 3; }" })).status).toBe(200);
    expect((await post(`/api/sessions/${sid}/messages`, { text: "go" })).status).toBe(202);
    const st = await idle();
    const ns = goalNotes(st);
    expect(ns.map((n: any) => n.code)).toEqual(["goal_set", "goal_dropped", "goal_set", "goal_failed", "goal_met"]);
    expect(ns[3].params).toMatchObject({ code: 3, tries: 1, max: 5 });
    expect(ns[3].output).toBe("token [REDACTED]\nmissing ok");
    expect(ns[4].params).toMatchObject({ tries: 2 });
    expect(existsSync(join(P, "ok"))).toBe(true);
    expect("goal" in st).toBe(false);
    expect(JSON.stringify(st)).not.toContain(SECRET);
    await waitLog(s, `session ${sid} goal check 1 of 5 failed (exit code 3)`);
    await waitLog(s, `session ${sid} goal met after 2 check(s)`);
    // (Stage 5.6h, D292) how it ended stays in the state until the person writes again (the open stream too)
    expect(st.goalEnd).toEqual({ event: "met", at: expect.any(Number), tries: 2, max: 5 });
    const sse = await sseState(s.base, sid), seen = sse.states;
    expect(seen[seen.length - 1].goalEnd?.event).toBe("met");
    expect((await post(`/api/sessions/${sid}/messages`, { text: "thanks" })).status).toBe(202);
    await until("the stream's goal end gone", () => seen[seen.length - 1], (x: any) => !("goalEnd" in x));
    sse.close();
    expect("goalEnd" in (await idle())).toBe(false);
  }, 60000);

  test("Stop during a check: killed at once, the goal dropped", async () => {
    // the command marks that it runs: `checking` is set before the command starts, and (until Stage 6.4) a kill inside
    // bwrap's own startup could miss the command (docs/testing-ops.md, 3.0j); Stop comes once the command really runs
    expect((await post(`/api/sessions/${sid}/goal`, { command: "touch stop-started; sleep 60" })).status).toBe(200);
    expect((await post(`/api/sessions/${sid}/messages`, { text: "go" })).status).toBe(202);
    await until("the check to run", () => existsSync(join(P, "stop-started")), Boolean);
    let st: any = await state();
    expect(st.goal?.checking).toBeNumber();
    // an open stream drops the goal too (the abort route's refreshState(id, "goal"))
    const sse = await sseState(s.base, sid), seen = sse.states;
    await until("the stream's checking goal", () => seen[seen.length - 1].goal?.checking, (v) => typeof v === "number");
    const t0 = Date.now();
    expect((await post(`/api/sessions/${sid}/abort`, {})).status).toBe(200);
    st = await idle();
    expect(Date.now() - t0).toBeLessThan(2500);
    expect("goal" in st).toBe(false);
    await until("the stream's goal gone", () => seen[seen.length - 1], (v: any) => !("goal" in v));
    sse.close();
    expect(goalNotes(st).slice(-1).map((n: any) => n.code)).toEqual(["goal_dropped"]);
    expect(st.items.some((i: any) => i.type === "note" && i.code === "goal_failed" && i.params?.code === -1 && i.entryId > ((goalNotes(st).at(-2) ?? {}).entryId ?? 0))).toBe(false);
    await waitLog(s, `session ${sid} goal dropped by Stop`);
  }, 90000);

  test("a server restart during a check: not run again, the agent is told it was cut off", async () => {
    // each run is counted; it hangs until the restart, then passes
    writeFileSync(join(P, "count.sh"), "echo run >> runs.txt; test -f restarted || sleep 60\n");
    expect((await post(`/api/sessions/${sid}/goal`, { command: "bash count.sh" })).status).toBe(200);
    expect((await post(`/api/sessions/${sid}/messages`, { text: "go" })).status).toBe(202);
    // the restart comes once the command runs (its line in runs.txt), not at `checking` alone (see the Stop test)
    await until("the check to run", () => existsSync(join(P, "runs.txt")) && readFileSync(join(P, "runs.txt"), "utf8"), (t) => t === "run\n");
    let st: any = await state();
    expect(st.goal?.checking).toBeNumber();
    await s.stop();
    writeFileSync(join(P, "restarted"), ""); // (the next check passes at once)
    s = await startServer({ home, env: SERVER_ENV });
    // settled with this goal's outcome (not a /state read before the resumed run shows as busy)
    const since = (st: any) => { const c = goalNotes(st).map((n: any) => n.code); return c.slice(c.lastIndexOf("goal_set")); };
    st = await until("the resumed run to settle", state, (st: any) => !st.busy && !(st.items ?? []).some((x: any) => x.queued) && since(st).length >= 3);
    const ns = goalNotes(st).slice(-2);
    expect(ns.map((n: any) => n.code)).toEqual(["goal_cut_off", "goal_met"]);
    expect(ns[0].params).toMatchObject({ tries: 1, max: 5 });
    // one run before the restart (cut off), one for the answer after it: the cut-off check did not run again
    expect(readFileSync(join(P, "runs.txt"), "utf8")).toBe("run\nrun\n");
    // since this goal was set: no failed check (the killed one is not counted as one)
    expect(since(st)).toEqual(["goal_set", "goal_cut_off", "goal_met"]);
  }, 90000);

  test("a check that does not finish is killed at the timeout and counts as failed", async () => {
    // the server again, with checks timing out after 2 s
    await s.stop();
    s = await startServer({ home, env: SHORT_ENV });
    expect((await post(`/api/sessions/${sid}/goal`, { command: "test -f slow || { touch slow; sleep 60; }" })).status).toBe(200);
    expect((await post(`/api/sessions/${sid}/messages`, { text: "go" })).status).toBe(202);
    const ns = goalNotes(await idle()).slice(-2);
    expect(ns.map((n: any) => n.code)).toEqual(["goal_failed", "goal_met"]);
    expect([ns[0].params.code, ns[0].output]).toEqual([-1, "It did not finish within 2 second(s)."]);
  }, 90000);

  test("a deleted session: 404", async () => {
    const r0 = await post("/api/sessions", { projectId: pid });
    const id = String(r0.j.id);
    expect((await post(`/api/sessions/${id}/delete`, {})).status).toBe(200);
    expect((await post(`/api/sessions/${id}/goal`, { command: "true" })).status).toBe(404);
    await s.stop();
  }, 40000);
});
