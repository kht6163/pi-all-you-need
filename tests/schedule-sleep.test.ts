// How a schedule's task sleeps (Stage 6.1g, D341; pi-durable 1.6 signals): src/schedules.ts's wait phase sleeps until
// the schedule's time, SCHEDULE_TICK_MS (15 minutes) at most, and a paused one sleeps on a ScheduleChanged signal only
// (no time: no look and no commit while paused; before, every task looked again each minute). Every commit that takes
// a schedule from its task wakes a paused task there (handOff for an edit, a pause and a resume; cancelSchedule;
// clearSchedules for a deleted session), and the old task is aborted after it as before (a deleted session's: openAgent's
// delete hook), so a crash between the two leaves no paused task asleep for good. One not paused that a change does
// not reach (no signal: it listens to none, memos would pile up; no abort) sees it at its time or its tick: later, never
// wrong. The stub model answers; the harness clock is moved ahead (AgentOptions.now). Run:
//   bun test tests/schedule-sleep.test.ts
import { describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import * as A from "../src/agent.ts";
import { clearSchedules, createScheduleTask, SCHEDULE_TICK_MS, ScheduleDoc, scheduleRequest, sendWakes } from "../src/schedules.ts";
import { HeldDoc } from "../src/held.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { poll } from "./helpers/poll.ts";

cleanEnv();

const ctx = A.context;
const tmp = tmpHome("piayn-sched-sleep-");
const MIN = 60_000;

describe("the wait phase on a fake runtime", () => {
  const NOW = Date.UTC(2026, 10, 28, 9, 0);
  /** Conversation 7's task 40 waits for schedule 1 (`o` over a schedule due in 10 minutes): what it commits. */
  function rig(o: Record<string, unknown> = {}) {
    const sched = { items: { 1: { id: "1", text: "x", next: NOW + 10 * MIN, zone: "UTC", createdAt: 1, runs: 0, taskId: 40, ...o } }, nextId: 2 };
    const out: any[] = [];
    const runtime: any = {
      conversationId: 7, taskId: 40, now: () => NOW,
      snapshot: async () => sched,
      sleepUntil: async (until: number, checkpoint: unknown) => { out.push({ status: "sleeping", checkpoint, until }); },
      commit: async (f: (tx: any) => unknown) => { const r = await f({ doc: async () => sched }); if (r !== undefined) out.push(r); },
    };
    return { out, runtime };
  }
  const d: any = (createScheduleTask({ send: async () => "sent" }) as any).definition;
  const wait = async (o?: Record<string, unknown>, times = 1) => { const r = rig(o); for (let i = 0; i < times; i++) await d.phases.wait({ input: { scheduleId: "1" }, state: { checkpoint: { phase: "wait" } } }, r.runtime, {}); return r.out; };

  test("its name, version, first checkpoint and phases stay (no migration: a task of the old code goes on)", () => {
    expect([d.name, d.version, d.initial(), Object.keys(d.phases)]).toEqual(["piayn.schedule", 1, { phase: "wait" }, ["wait", "send", "compact"]]);
  });

  test("not due: it sleeps until its time, SCHEDULE_TICK_MS (15 minutes) at most, on no signal; due: it sends; not its own: it ends", async () => {
    expect(SCHEDULE_TICK_MS).toBe(15 * MIN);
    expect(await wait()).toEqual([{ status: "sleeping", checkpoint: { phase: "wait" }, until: NOW + 10 * MIN }]);
    expect(await wait({ next: NOW + 120 * MIN })).toEqual([{ status: "sleeping", checkpoint: { phase: "wait" }, until: NOW + SCHEDULE_TICK_MS }]);
    expect(await wait({ next: NOW })).toEqual([{ status: "running", checkpoint: { phase: "send" } }]);
    expect(await wait({ taskId: 41 })).toEqual([{ status: "terminal", outcome: { status: "completed", result: null } }]);
  });

  test("paused: it sleeps on a ScheduleChanged key only (no time); woken early it only sleeps again, on a new key", async () => {
    const out = await wait({ paused: NOW - MIN }, 2);
    expect(out.map((x) => [x.status, x.checkpoint, x.until, x.signals?.map((s: any) => s.signal)])).toEqual([["sleeping", { phase: "wait" }, undefined, ["piayn.schedule-changed"]], ["sleeping", { phase: "wait" }, undefined, ["piayn.schedule-changed"]]]);
    expect(out[0].signals[0].key).not.toBe(out[1].signals[0].key); // (a key serves one wait)
  });
});

describe("in the agent", () => {
  type Opened = Awaited<ReturnType<typeof A.openAgent>>;
  let offset = 0;
  const open = (dir: string, tickMs: number) => A.openAgent({
    stub: true, dbPath: join(dir, "a.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log: () => {},
    now: () => Date.now() + offset, scheduleTickMs: tickMs,
  });
  const close = async (agent: Opened) => { await agent.harness.close(ctx).catch(() => {}); await agent.codemode.close().catch(() => {}); };
  const req = (when: string) => scheduleRequest({ when, zone: "UTC" }, Date.now() + offset);
  const item = async (agent: Opened, c: any, id: string) => ((await agent.harness.snapshot(ScheduleDoc, c.id, ctx)) as any)?.items?.[id];
  const record = (agent: Opened, taskId: number): Promise<any> => agent.harness.getTask(taskId as any, ctx) as any;
  /** Its task's record once it sleeps (a paused one: on a signal). */
  const asleep = (agent: Opened, taskId: number) => poll(`task ${taskId} asleep`, async () => { const r = await record(agent, taskId); return r?.state?.status === "sleeping" ? r : undefined; });
  /** Ends well within the minute the old code looked again after (the agents here wait a minute or more between looks). */
  const ended = (agent: Opened, taskId: number) => poll(`task ${taskId} ended`, () => record(agent, taskId), { ms: 5000, ok: (r) => r?.state?.status === "terminal" });
  async function withAgent(name: string, tickMs: number, fn: (agent: Opened, c: any) => Promise<void>) {
    const dir = join(tmp, name);
    mkdirSync(dir, { recursive: true });
    offset = 0;
    const agent = await open(dir, tickMs);
    agent.harness.resume();
    try { await fn(agent, await A.createSession(agent, dir)); } finally { await close(agent); }
  }

  test("paused: its task sleeps with no time and makes no commit while the clock moves on (each look of the old code was one)", async () => {
    await withAgent("paused-quiet", 25, async (agent, c) => {
      await A.addSchedule(agent, c, req("every 10m ping"));
      await A.pauseSchedule(agent, c, "1", true);
      const task = Number((await item(agent, c, "1")).taskId);
      const r = await asleep(agent, task);
      expect([r.state.until, r.state.signals?.map((s: any) => s.signal)]).toEqual([undefined, ["piayn.schedule-changed"]]);
      let commits = 0;
      const seen = agent.harness.observeCommits({ advance: (pub: any) => { if (pub.changes.some((x: any) => x.type === "task" && x.value?.kind === "piayn.schedule" && String(x.value.conversationId) === String(c.id))) commits++; }, end: () => {} });
      try {
        for (let i = 0; i < 12; i++) { offset += 5 * MIN; await Bun.sleep(50); }
      } finally { seen.detach(); }
      expect(commits).toBe(0);
      expect((await A.sessionSchedules(agent, c)).schedules?.[0]?.runs).toBe(0);
    });
  }, 30_000);

  test("a change to a paused schedule wakes its task in the change's own commit: with no abort after it (a crash between the two), the old task ends at once", async () => {
    await withAgent("paused-change", MIN, async (agent, c) => {
      for (const w of ["in 30m one", "in 30m two", "every 10m three"]) await A.addSchedule(agent, c, req(w));
      for (const id of ["1", "2", "3"]) await A.pauseSchedule(agent, c, id, true);
      const t = async (id: string) => { const n = Number((await item(agent, c, id)).taskId); await asleep(agent, n); return n; };
      const one = await t("1"), two = await t("2"), three = await t("3");
      await A.updateSchedule(agent, c, "1", { text: "one more" }, { keepOld: true });
      await ended(agent, one);
      await A.pauseSchedule(agent, c, "2", false, { keepOld: true });
      await ended(agent, two);
      expect(await A.cancelSchedule(agent, c, "3", { keepOld: true })).toBe(true);
      await ended(agent, three);
      // the new tasks: 1 edited and still paused (asleep on its signal), 2 resumed (asleep until its tick: its time is later)
      const r1 = await asleep(agent, Number((await item(agent, c, "1")).taskId)), r2 = await asleep(agent, Number((await item(agent, c, "2")).taskId));
      expect([r1.state.until, r1.state.signals?.length, r2.state.until < (await item(agent, c, "2")).next, r2.state.until > Date.now() + offset, r2.state.signals]).toEqual([undefined, 1, true, true, undefined]);
      // what woke the old ones: the signal (the abort was left out)
      expect([(await record(agent, one)).abortRequested, (await record(agent, two)).abortRequested, (await record(agent, three)).abortRequested]).toEqual([false, false, false]);
    });
  }, 30_000);

  test("a deleted session's schedules end at once, paused or not; its commit's part alone (clearSchedules and sendWakes, no abort after) wakes a paused one", async () => {
    await withAgent("deleted", MIN, async (agent, c) => {
      await A.addSchedule(agent, c, req("in 30m later"));
      await A.addSchedule(agent, c, req("every 10m ping"));
      await A.pauseSchedule(agent, c, "2", true);
      const later = Number((await item(agent, c, "1")).taskId), ping = Number((await item(agent, c, "2")).taskId);
      await asleep(agent, later);
      await asleep(agent, ping);
      await A.deleteSession(c);
      await ended(agent, later);
      await ended(agent, ping);
      // another session: the delete's commit alone (as if the server stopped right after it)
      const c2: any = await A.createSession(agent, join(tmp, "deleted"));
      await A.addSchedule(agent, c2, req("every 10m paused"));
      await A.pauseSchedule(agent, c2, "1", true);
      const paused = Number((await item(agent, c2, "1")).taskId);
      await asleep(agent, paused);
      await c2.commit(async (tx: any) => { await sendWakes(tx, await clearSchedules(tx, c2.id), "deleted"); }, ctx);
      await ended(agent, paused);
      expect([(await record(agent, paused)).abortRequested, await item(agent, c2, "1")]).toEqual([false, undefined]);
    });
  }, 30_000);

  test("a deleted session with a paused schedule and a held message a task follows (Stage 6.1m's notify): its one commit reads every task first, then wakes both (a signal is a table write)", async () => {
    await withAgent("deleted-both", MIN, async (agent, c) => {
      await A.addSchedule(agent, c, req("every 10m paused"));
      await A.pauseSchedule(agent, c, "1", true);
      await A.addSchedule(agent, c, req("in 30m follower"));
      const paused = Number((await item(agent, c, "1")).taskId), follower = Number((await item(agent, c, "2")).taskId);
      await asleep(agent, paused);
      await asleep(agent, follower);
      // a held message whose follower is a live task (here the other schedule's: MessageGone is kept as its value)
      await c.commit(async (tx: any) => { (await tx.doc(HeldDoc, c.id)).items.push({ key: "900", content: "held", mode: "followUp", requestId: "r-held", heldAt: Date.now(), notify: { taskId: follower, key: "r-held" } }); }, ctx);
      await A.deleteSession(c); // (signals started one after another's write: ReadAfterWrite, and no delete)
      await ended(agent, paused);
      await ended(agent, follower);
      expect(((await agent.harness.snapshot(HeldDoc, c.id, ctx)) as any)?.items).toEqual([]);
    });
  }, 30_000);

  test("the tick is the safety net: a change that reaches no task (no signal, no abort) is seen at its next look", async () => {
    await withAgent("tick", 300, async (agent, c) => {
      await A.addSchedule(agent, c, req("in 60m later"));
      const later = Number((await item(agent, c, "1")).taskId);
      const r = await asleep(agent, later);
      expect([r.state.until <= Date.now() + offset + 300, r.state.signals]).toEqual([true, undefined]);
      // a path that took the schedule and told no one
      await c.commit(async (tx: any) => { delete (await tx.doc(ScheduleDoc, c.id)).items["1"]; }, ctx);
      await ended(agent, later);
    });
  }, 30_000);
});
