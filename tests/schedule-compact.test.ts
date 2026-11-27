// A repeat that compacts before each sending (Stage 6.0p, D335; after pi-pocket (MIT) 0.30.0 #342 0352a97d, R1-E1
// a0f2e896, R1-E2 65e1a5b6): src/schedules.ts's compact phase and agent.ts's cut. Before its next sending, everything
// before the message it sent last is summarized (the session's keepRecentTokens set to that message and all after it
// for the compaction, then given back); a first sending, a busy session, another schedule compacting, or a failure
// sends without it; a throw while it waits, an abort, and a fork made meanwhile all keep the session's own settings.
// The stub model answers and summarizes; the harness clock is moved ahead (AgentOptions.now). Run:
//   bun test tests/schedule-compact.test.ts
import { describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { AgentDoc, configure } from "@earendil-works/pi-durable";
import * as A from "../src/agent.ts";
import { createScheduleTask, ScheduleDoc, scheduleEdit, ScheduleRefused, scheduleRequest, schedulesField } from "../src/schedules.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { poll } from "./helpers/poll.ts";
import { viewState } from "../src/durable-views.ts";

cleanEnv();

const ctx = A.context;
const tmp = tmpHome("piayn-sched-compact-");
const MIN = 60_000;
/** The session's own compaction settings (AgentDoc.compaction) the tests start from: a cut must give them back. */
const OWN = { keepRecentTokens: 12_345, modelOverrides: { "other/model": { reserveTokens: 7 } } };

describe("the request and the view", () => {
  test("compactBefore: true or false; a repeat keeps it, a one-time message has nothing to compact", () => {
    const now = Date.UTC(2026, 9, 4, 15, 0);
    expect(scheduleRequest({ when: "every 2h ping", zone: "UTC", compactBefore: true }, now).compactBefore).toBe(true);
    expect(scheduleRequest({ text: "ping", every: { minutes: 120 }, zone: "UTC", compactBefore: false }, now).compactBefore).toBe(false);
    expect(scheduleRequest({ when: "every 2h ping", zone: "UTC" }, now).compactBefore).toBeUndefined();
    const code = (f: () => unknown) => { try { f(); return "ok"; } catch (e) { return e instanceof ScheduleRefused ? `${e.status} ${e.code}` : String(e); } };
    expect([code(() => scheduleRequest({ when: "every 2h x", compactBefore: "yes" }, now)), code(() => scheduleEdit({ compactBefore: 1 }))]).toEqual(["400 bad_schedule", "400 bad_schedule"]);
    // an edit may change it alone
    expect(scheduleEdit({ compactBefore: true })).toEqual({ compactBefore: true });
    const item = (o: any) => ({ id: "1", text: "a", next: 1, zone: "UTC", createdAt: 1, runs: 0, taskId: 2, ...o });
    expect(schedulesField({ items: { 1: item({ every: { minutes: 60 }, compactBefore: true, compacting: { restore: null }, last: "schedule:2-0" }) } }).schedules![0]).toEqual({ id: "1", text: "a", next: 1, every: { minutes: 60 }, zone: "UTC", createdAt: 1, runs: 0, compactBefore: true });
    expect(schedulesField({ items: { 1: item({ compactBefore: true }) } }).schedules![0].compactBefore).toBeUndefined();
  });
});

describe("the compact phase on a fake runtime (R1-E2: a throw while it waits)", () => {
  /** A fake runtime of conversation 7 whose task 40 compacts schedule 1 with `restore`; waitForTask throws. */
  function rig(restore: any) {
    const sched = { items: { 1: { id: "1", text: "x", next: 1, every: { minutes: 60 }, zone: "UTC", createdAt: 1, runs: 1, taskId: 40, compactBefore: true, compacting: { restore } } }, nextId: 2 };
    const agentDoc: any = { compaction: { keepRecentTokens: 3, modelOverrides: { "p/m": { keepRecentTokens: 3 } } } };
    const docs = new Map<any, any>([[ScheduleDoc, sched], [AgentDoc, agentDoc]]);
    const checkpoints: any[] = [];
    const controller = new AbortController();
    const runtime: any = {
      conversationId: 7, taskId: 40, signal: controller.signal, now: () => 5,
      snapshot: async (d: any) => docs.get(d),
      waitForTask: async () => { throw new Error("Task 99 does not exist"); },
      commit: async (f: (tx: any) => unknown) => { const r = await f({ doc: async (d: any) => docs.get(d) }); checkpoints.push(r); },
    };
    return { sched, agentDoc, checkpoints, runtime, controller };
  }
  const logs: string[] = [];
  const task = createScheduleTask({ send: async () => "sent", log: (l) => logs.push(l), cut: async () => "none", compact: async () => 99, placed: async () => {} });
  const d: any = (task as any).definition;

  test("its name, version, first checkpoint and phases: compact is new, the others stay", () => {
    expect([d.name, d.version, d.initial()]).toEqual(["piayn.schedule", 1, { phase: "wait" }]);
    expect(Object.keys(d.phases)).toEqual(["wait", "send", "compact"]);
  });

  test("a wait that throws is logged; the settings come back, the mark goes, and it goes on to send", async () => {
    const r = rig(OWN);
    logs.length = 0;
    await d.phases.compact({ input: { scheduleId: "1" }, state: { checkpoint: { phase: "compact", restore: OWN, compaction: 99 } } }, r.runtime, {});
    expect(r.agentDoc.compaction).toEqual(OWN);
    expect(r.sched.items[1].compacting).toBeUndefined();
    expect(r.checkpoints).toEqual([{ status: "running", checkpoint: { phase: "send", compacted: true } }]);
    expect(logs).toEqual(["session 7 scheduled message 1 did not wait for its compaction: Task 99 does not exist"]);
  });

  test("a stop or a restart while it waits ends the phase (the abort, or the phase again, gives the settings back)", async () => {
    const r = rig(null);
    r.controller.abort(new Error("stopped"));
    const thrown = await d.phases.compact({ input: { scheduleId: "1" }, state: { checkpoint: { phase: "compact", restore: null, compaction: 99 } } }, r.runtime, {}).then(() => undefined, (e: any) => e);
    expect(String(thrown)).toContain("does not exist");
    expect(r.checkpoints).toEqual([]);
    // the abort after an edit handed it to task 41 (it stays, the new task's): the session's own settings (none: null
    // clears them) and no mark
    r.sched.items[1].taskId = 41;
    await d.abort({ input: { scheduleId: "1" }, state: { checkpoint: { phase: "compact", restore: null } } }, r.runtime, {});
    expect(r.agentDoc.compaction).toBeUndefined();
    expect(r.sched.items[1].compacting).toBeUndefined();
  });
});

describe("in the agent (harness clock moved ahead)", () => {
  type Opened = Awaited<ReturnType<typeof A.openAgent>>;
  let offset = 0;
  const logged: string[] = [];
  const req = (when: string) => ({ ...scheduleRequest({ when, zone: "UTC" }, Date.now() + offset), compactBefore: true });
  async function state(c: any) { const v = await viewState(c, ctx); const s = A.summarize(v.value); v.dispose?.(); return s; }
  const scheduledUsers = (s: any) => s.items.filter((i: any) => i.type === "user" && i.scheduled && !i.queued);
  const sched = async (agent: Opened, c: any, id: string) => ((await agent.harness.snapshot(ScheduleDoc, c.id, ctx)) as any)?.items?.[id];
  const own = async (agent: Opened, c: any) => ((await agent.harness.snapshot(AgentDoc, c.id, ctx)) as any)?.compaction;
  const idleWith = (c: any, n: number) => poll(`${n} scheduled messages answered`, async () => { const x = await state(c); return !x.busy && scheduledUsers(x).length === n && x.items.at(-1)?.type === "assistant" ? x : undefined; });
  async function withAgent(name: string, fn: (agent: Opened, c: any) => Promise<void>) {
    const dir = join(tmp, name);
    mkdirSync(dir, { recursive: true });
    offset = 0;
    logged.length = 0;
    const agent = await A.openAgent({
      stub: true, dbPath: join(dir, "a.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log: (l: string) => { logged.push(l); },
      now: () => Date.now() + offset, scheduleTickMs: 25,
    });
    agent.harness.resume();
    try {
      const c: any = await A.createSession(agent, dir);
      await c.configure({ compaction: OWN }, ctx);
      await A.sendMessage(c, "an early message", { requestId: "early", choose: agent.chooseNext });
      await c.waitForIdle(ctx);
      await fn(agent, c);
    } finally {
      await agent.harness.close(ctx).catch(() => {});
      await agent.codemode.close().catch(() => {});
    }
  }

  test("its first sending compacts nothing; the next summarizes all before its last message, then the session's own settings come back", async () => {
    await withAgent("compact", async (agent, c) => {
      const s = await A.addSchedule(agent, c, req("every 10m check the files"));
      expect(s.compactBefore).toBe(true);
      offset = 11 * MIN;
      await idleWith(c, 1);
      expect((await c.context(ctx)).head).toBeUndefined();
      expect((await sched(agent, c, "1")).last).toBe(`schedule:${(await sched(agent, c, "1")).taskId}-0`);
      offset = 22 * MIN;
      await idleWith(c, 2);
      const v: any = await c.context(ctx);
      expect(v.head).toBeDefined();
      // kept: the first scheduled message and all after it; gone from the model's context: the early message
      expect(v.entries[1].data?.scheduled?.id).toBe("1");
      expect(v.entries.filter((e: any) => e.data?.scheduled?.id === "1").length).toBe(2);
      expect(JSON.stringify(v.messages)).not.toContain("an early message");
      expect(JSON.stringify(v.messages)).toContain("stub summary: focus=none");
      expect(await own(agent, c)).toEqual(OWN);
      expect((await sched(agent, c, "1")).compacting).toBeUndefined();
      expect(logged.some((l) => /^session \d+ scheduled message 1 compacts first \(\d+ tokens kept\)$/.test(l))).toBe(true);
      // an edit turns it off and on; a one-time message keeps none
      expect((await A.updateSchedule(agent, c, "1", scheduleEdit({ compactBefore: false }))).compactBefore).toBeUndefined();
      expect((await A.updateSchedule(agent, c, "1", scheduleEdit({ compactBefore: true }))).compactBefore).toBe(true);
      expect((await A.updateSchedule(agent, c, "1", scheduleEdit({ when: "in 2h" }))).compactBefore).toBeUndefined();
      expect((await sched(agent, c, "1")).compactBefore).toBeUndefined();
      expect((await A.addSchedule(agent, c, { ...req("in 3h once"), compactBefore: true })).compactBefore).toBeUndefined();
    });
  }, 30000);

  test("a busy session sends without compacting; so does one while another schedule of it compacts (R1-E1)", async () => {
    await withAgent("busy", async (agent, c) => {
      await A.addSchedule(agent, c, req("every 10m one"));
      await A.addSchedule(agent, c, req("every 60m two"));
      offset = 11 * MIN;
      await idleWith(c, 1);
      // busy: a run works when it comes due
      await A.sendMessage(c, "STUB_BASH:sleep 2", { choose: agent.chooseNext, whenBusy: "steer" });
      await poll("busy", async () => (await state(c)).busy);
      offset = 22 * MIN;
      await poll("the second sending", async () => (await sched(agent, c, "1"))?.runs === 2);
      expect(logged.some((l) => /scheduled message 1 sends without compacting first: the session is busy$/.test(l))).toBe(true);
      await c.waitForIdle(ctx);
      await idleWith(c, 2);
      expect((await c.context(ctx)).head).toBeUndefined();
      // another schedule of the session compacts (its mark): this one sends without, as for a busy session
      await agent.harness.commit(async (tx: any) => { (await tx.doc(ScheduleDoc, c.id)).items["2"].compacting = { restore: OWN }; }, ctx);
      offset = 33 * MIN;
      await poll("the third sending", async () => (await sched(agent, c, "1"))?.runs === 3);
      await idleWith(c, 3);
      expect(logged.some((l) => /scheduled message 1 sends without compacting first: another scheduled message of the session compacts$/.test(l))).toBe(true);
      expect((await c.context(ctx)).head).toBeUndefined();
      expect(await own(agent, c)).toEqual(OWN);
    });
  }, 30000);

  test("two that come due together: at most one cuts at a time, and the session ends with its own settings", async () => {
    await withAgent("together", async (agent, c) => {
      await A.addSchedule(agent, c, req("every 10m one"));
      await A.addSchedule(agent, c, req("every 10m two"));
      offset = 11 * MIN;
      await poll("both sent once", async () => (await sched(agent, c, "1"))?.runs === 1 && (await sched(agent, c, "2"))?.runs === 1);
      await idleWith(c, 2);
      offset = 22 * MIN;
      await poll("both sent twice", async () => (await sched(agent, c, "1"))?.runs === 2 && (await sched(agent, c, "2"))?.runs === 2);
      // (not a count of scheduled messages: the state is the active context, and which of the first ones the cut keeps
      // depends on which went first)
      await poll("answered, nothing queued", async () => { const x = await state(c); return !x.busy && !x.items.some((i: any) => i.queued) && x.items.at(-1)?.type === "assistant"; });
      await c.waitForIdle(ctx);
      expect(await own(agent, c)).toEqual(OWN);
      expect([(await sched(agent, c, "1")).compacting, (await sched(agent, c, "2")).compacting]).toEqual([undefined, undefined]);
    });
  }, 30000);

  test("a fork made while one compacts starts with the session's own settings, not the cut", async () => {
    await withAgent("fork", async (agent, c) => {
      await A.addSchedule(agent, c, req("every 10m one"));
      // as the compact phase leaves it: the cut in the session, the mark with what comes back
      await agent.harness.commit(async (tx: any) => {
        (await tx.doc(ScheduleDoc, c.id)).items["1"].compacting = { restore: OWN };
        await configure(tx, c.id, { compaction: { keepRecentTokens: 5, modelOverrides: { "piayn-stub/x": { keepRecentTokens: 5 } } } });
      }, ctx);
      // a person's message answered meanwhile: a fork at that answer (a fork takes the settings as of its entry)
      await A.sendMessage(c, "meanwhile", { choose: agent.chooseNext });
      await c.waitForIdle(ctx);
      const fork: any = await A.forkSession(agent, c, (await state(c)).items.at(-1).entryId, { id: "", path: join(tmp, "fork") });
      expect(((await agent.harness.snapshot(AgentDoc, fork.id, ctx)) as any)?.compaction).toEqual(OWN);
    });
  }, 30000);
});
