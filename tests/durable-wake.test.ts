// Sleeping durable tasks woken by piayn's own timer (Stage 5.4h, D284; src/durable-wake.ts, wired in src/agent.ts as
// HarnessOptions.onWake): a timer for the earliest sleep resumes the Harness when it is due (an early timer arms again,
// a wait past setTimeout's limit in steps), a wake that says a task can run now resumes it soon (pi-durable 1.5.2's own
// timer was disarmed when a sleep came due with no pass after it: the task slept on), nothing before the app's first
// resume() or after close; and in an agent: resume() and close() are the app's, a task's sleep wakes it on time.
// Run: bun test tests/durable-wake.test.ts
import { describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { defineExtension, defineTask } from "@earendil-works/pi-durable";
import * as A from "../src/agent.ts";
import { createDurableWake, WAKE_STEP_MS } from "../src/durable-wake.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";

cleanEnv();
const tmp = tmpHome("piayn-durable-wake-");

/** Fake timers on a fake clock: run(ms) moves the clock and fires what is due, in order. */
function fakeClock() {
  let now = 1_000_000, seq = 0;
  const timers = new Map<number, { at: number; f: () => void }>();
  return {
    now: () => now,
    setTimer: (f: () => void, ms: number) => { const id = ++seq; timers.set(id, { at: now + ms, f }); return id; },
    clearTimer: (id: unknown) => { timers.delete(id as number); },
    pending: () => [...timers.values()].map((t) => t.at - now).sort((a, b) => a - b),
    run(ms: number) {
      const end = now + ms;
      for (;;) {
        const next = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
        if (!next) break;
        timers.delete(next[0]);
        now = Math.max(now, next[1].at);
        next[1].f();
      }
      now = end;
    },
    skew(ms: number) { now += ms; }, // (the clock moves without the timers: they fire late or early by it)
  };
}

describe("createDurableWake", () => {
  const make = () => {
    const c = fakeClock(), resumes: number[] = [];
    const w = createDurableWake({ now: c.now, resume: () => resumes.push(c.now()), setTimer: c.setTimer, clearTimer: c.clearTimer });
    return { c, w, resumes };
  };

  test("nothing before the app's first resume(): the last wake is armed then", () => {
    const { c, w, resumes } = make();
    w.onWake({ active: true, at: c.now() + 50 });
    c.run(100);
    expect([resumes, c.pending(), w.armed()]).toEqual([[], [], { soon: false }]);
    w.onWake({ active: false, at: c.now() + 30 });
    w.start();
    expect(w.armed()).toEqual({ at: c.now() + 30, soon: false });
    c.run(29);
    expect(resumes).toEqual([]);
    c.run(1);
    expect(resumes).toEqual([c.now()]);
  });

  test("the earliest sleep: resumed when it is due, not before; a timer that fires early arms again; a new `at` replaces the old", () => {
    const { c, w, resumes } = make();
    w.start();
    const at = c.now() + 100;
    w.onWake({ active: false, at });
    c.skew(-10); // (the timer fires 10 ms before the Harness clock says the sleep is due)
    c.run(100);
    expect(resumes).toEqual([]);
    expect(w.armed()).toEqual({ at, soon: false });
    c.run(10);
    expect(resumes).toEqual([at]);
    expect(w.armed()).toEqual({ soon: false });
    // a later wake moves it; the same `at` again arms no second timer
    w.onWake({ active: false, at: c.now() + 40 });
    w.onWake({ active: false, at: c.now() + 20 });
    w.onWake({ active: false, at: c.now() + 20 });
    expect(c.pending()).toEqual([20]);
    c.run(20);
    expect(resumes.length).toBe(2);
    // no sleep: no timer
    w.onWake({ active: false, at: c.now() + 20 });
    w.onWake({ active: false });
    expect([c.pending(), w.armed()]).toEqual([[], { soon: false }]);
  });

  test("a wake that says a task can run now (a due sleep among them: pi-durable leaves it out of `at`) resumes soon, once until it has run", () => {
    const { c, w, resumes } = make();
    w.start();
    w.onWake({ active: false, at: c.now() + 25 });
    // the stall pi-durable 1.5.2's own timer had: a wake computed as the sleep came due names no `at` (and no pass followed)
    c.skew(25);
    w.onWake({ active: true });
    w.onWake({ active: true });
    expect(w.armed()).toEqual({ soon: true });
    c.run(0);
    expect(resumes).toEqual([c.now()]);
    expect(w.armed()).toEqual({ soon: false });
    // active with a later sleep: both
    w.onWake({ active: true, at: c.now() + 60 });
    c.run(0);
    expect([resumes.length, w.armed()]).toEqual([2, { at: c.now() + 60, soon: false }]);
    c.run(60);
    expect(resumes.length).toBe(3);
  });

  test("a long sleep is waited for in steps of WAKE_STEP_MS, each on the clock again (one that moved is noticed); close() leaves no timer and no resume; a resume that throws is reported", () => {
    const { c, w, resumes } = make();
    w.start();
    let at = c.now() + 2 * WAKE_STEP_MS + 5000;
    w.onWake({ active: false, at });
    expect(c.pending()).toEqual([WAKE_STEP_MS]);
    c.run(WAKE_STEP_MS);
    expect([resumes, c.pending()]).toEqual([[], [WAKE_STEP_MS]]);
    c.run(WAKE_STEP_MS);
    expect([resumes, c.pending()]).toEqual([[], [5000]]);
    c.run(5000);
    expect(resumes).toEqual([at]);
    // the clock moves ahead while one waits (a suspend): due at the step's end, not the whole wait later
    at = c.now() + 10 * WAKE_STEP_MS;
    w.onWake({ active: false, at });
    c.skew(10 * WAKE_STEP_MS);
    c.run(WAKE_STEP_MS);
    expect([resumes.length, resumes[1]! <= at + WAKE_STEP_MS]).toEqual([2, true]);
    w.onWake({ active: true, at: c.now() + 10 });
    w.close();
    c.run(100);
    w.onWake({ active: true, at: c.now() + 10 });
    w.start();
    c.run(100);
    expect([resumes.length, c.pending()]).toEqual([2, []]);
    const errors: unknown[] = [];
    const c2 = fakeClock();
    const w2 = createDurableWake({ now: c2.now, resume: () => { throw new Error("closed"); }, onError: (e) => errors.push(e), setTimer: c2.setTimer, clearTimer: c2.clearTimer });
    w2.start();
    w2.onWake({ active: true });
    c2.run(0);
    expect(errors.map(String)).toEqual(["Error: closed"]);
  });
});

describe("in an agent (src/agent.ts)", () => {
  // a task of the test's own that sleeps twice, 30 ms each, then ends (its phases count the wakes)
  const woke: number[] = [];
  const nap = defineTask<Record<string, never>, { phase: "run"; n: number }, null>({
    name: "test.durable-wake-nap",
    version: 1,
    initial: () => ({ phase: "run", n: 0 }),
    phases: {
      run: async (t: any, runtime: any, context: any) => {
        const n = t.state.checkpoint?.n ?? 0;
        woke.push(Date.now());
        if (n >= 2) return runtime.commit(() => ({ status: "terminal", outcome: { status: "completed", result: null } }), context);
        return runtime.sleepUntil(runtime.now() + 30, { phase: "run", n: n + 1 }, context);
      },
    },
  } as any);
  const ext = defineExtension({ name: "test-durable-wake", tasks: [nap] } as any);

  test("resume() and close() are the app's: no task runs before resume(); a task's sleeps wake it on time; nothing after close()", async () => {
    const dir = join(tmp, "agent");
    mkdirSync(dir, { recursive: true });
    const agent = await A.openAgent({ stub: true, dbPath: join(dir, "a.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log: () => {}, extraExtensions: [ext] } as any);
    try {
      const c: any = await A.createSession(agent, dir);
      await c.commit(async (tx: any) => { await tx.createTask(nap, {}, { ownership: { kind: "conversation" }, background: true, conversationId: Number(c.id) }); }, ctx);
      await Bun.sleep(100);
      expect(woke).toEqual([]); // (scheduling starts with the app's resume)
      const t0 = Date.now();
      agent.harness.resume();
      for (const end = Date.now() + 10_000; woke.length < 3 && Date.now() < end; ) await Bun.sleep(10);
      expect(woke.length).toBe(3);
      // each sleep waited its 30 ms (a lower bound: timers do not fire early on the Harness clock), and did not stall
      expect(woke[1]! - woke[0]!).toBeGreaterThanOrEqual(29);
      expect(woke[2]! - woke[1]!).toBeGreaterThanOrEqual(29);
      expect(woke[0]! - t0).toBeLessThan(5000);
      // another, closed while it sleeps: its next phase never runs (no wake after close)
      await c.commit(async (tx: any) => { await tx.createTask(nap, {}, { ownership: { kind: "conversation" }, background: true, conversationId: Number(c.id) }); }, ctx);
      for (const end = Date.now() + 10_000; woke.length < 4 && Date.now() < end; ) await Bun.sleep(5);
      expect(woke.length).toBe(4);
      await agent.harness.close(ctx);
      await Bun.sleep(150); // (a negative check: its 30 ms sleep five times over)
      expect(woke.length).toBe(4);
    } finally {
      await agent.harness.close(ctx).catch(() => {});
      await agent.codemode.close().catch(() => {});
    }
  }, 30_000);
});
