// Sleeping durable tasks woken by piayn's own timer (Stage 5.4h, D284; src/durable-wake.ts, wired in src/agent.ts as
// HarnessOptions.onWake): a timer for the earliest sleep resumes the Harness when it is due (an early timer arms again,
// a wait past setTimeout's limit in steps), a wake that says a task can run now resumes it soon (pi-durable 1.5.2–1.7.0's own
// timer was disarmed when a sleep came due with no pass after it: the task slept on), nothing before the app's first
// resume() or after close; and in an agent: resume() and close() are the app's, a task's sleep wakes it on time.
// (Stage 5.4w) pi-durable enables scheduling also by submit, compact, abort, Submission.wait, waitForTask and
// waitForIdle: a wake looks whether scheduling runs (Harness.inspect) and, running, starts the wakes; a sleep's time
// looks again (enabled since with no new wake); in an agent: waitForTask or waitForIdle alone, a send whose model error is
// retried, a reopened session's sleeping task.
// (Stage 6.1i, D284 and D341; pi-durable 1.6 signals) The deterministic repro of the scheduler's stall (5.8b, the issue
// draft: a Harness reopened 1 ms before a sleep is due, the clock reaching it k microtasks after resume(); fake clock and
// timers, in-memory storage) with a sleep that waits for a signal too: without onWake it stays asleep for some k (the
// same path: wake().at, #armTimer), with createDurableWake none; and harness.signal() alone, no resume(), enables
// scheduling (the signalled task runs on its signal; another task's timed sleeps wake on time by the wake's look).
// Run: bun test tests/durable-wake.test.ts
import { describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import { createRegistry, defineExtension, defineSignal, defineTask, Harness } from "@earendil-works/pi-durable";
import { MemoryStorage } from "@earendil-works/pi-durable/storage/memory";
import * as A from "../src/agent.ts";
import { createDurableWake, WAKE_STEP_MS } from "../src/durable-wake.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { poll } from "./helpers/poll.ts";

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
    // the stall pi-durable 1.5.2–1.7.0's own timer has: a wake computed as the sleep came due names no `at` (and no pass followed)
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

describe("createDurableWake: scheduling enabled by another call than the app's resume() (Stage 5.4w)", () => {
  // `scheduling`: what Harness.inspect() says (pi-durable 1.5.2–1.7.0 enables it by resume() and also by submit, admit, compact, abort,
  // Submission.wait, waitForTask, waitForIdle; none of these is the app's resume(), so `start` never ran)
  const flush = () => new Promise((r) => setTimeout(r, 0)); // (a look answers in a promise)
  const make = (mode: { v: string }) => {
    const c = fakeClock(), resumes: number[] = [];
    let looks = 0;
    const w = createDurableWake({ now: c.now, resume: () => resumes.push(c.now()), scheduling: () => { looks++; return mode.v; }, setTimer: c.setTimer, clearTimer: c.clearTimer });
    return { c, w, resumes, looks: () => looks };
  };

  test("a wake with something to wake for looks: running starts the wakes (the sleep's timer, a resume soon), paused or closing resumes nothing", async () => {
    const mode = { v: "paused" };
    const { c, w, resumes, looks } = make(mode);
    w.onWake({ active: true });
    await flush();
    expect([resumes, w.armed(), looks()]).toEqual([[], { soon: false }, 1]);
    w.onWake({ active: false }); // (nothing to wake for: no look)
    await flush();
    expect(looks()).toBe(1);
    mode.v = "running"; // (a waitForIdle enabled it; its task sleeps)
    w.onWake({ active: true, at: c.now() + 40 });
    await flush();
    expect([looks(), w.armed()]).toEqual([2, { at: c.now() + 40, soon: true }]);
    c.run(0);
    expect(resumes).toEqual([c.now()]);
    c.run(40);
    expect(resumes.length).toBe(2);
    // started: later wakes arm without a look
    w.onWake({ active: false, at: c.now() + 10 });
    await flush();
    c.run(10);
    expect([resumes.length, looks()]).toEqual([3, 2]);
    // closing, and a close while a look is out: nothing
    const m2 = { v: "closing" }, b = make(m2);
    b.w.onWake({ active: true });
    await flush();
    m2.v = "running";
    b.w.onWake({ active: true, at: b.c.now() + 5 });
    b.w.close();
    await flush();
    b.c.run(100);
    expect([b.resumes, b.c.pending(), b.w.armed(), b.looks()]).toEqual([[], [], { soon: false }, 2]);
  });

  test("paused at the last wake: the sleep's time looks again (enabled since with no new wake: its timer starts the wakes; still paused: nothing left armed)", async () => {
    const mode = { v: "paused" };
    const { c, w, resumes, looks } = make(mode);
    w.onWake({ active: false, at: c.now() + 50 });
    await flush();
    expect([looks(), resumes, c.pending()]).toEqual([1, [], [50]]);
    c.run(50);
    await flush();
    expect([looks(), resumes, c.pending()]).toEqual([2, [], []]); // (the app's resume() makes a due sleep runnable itself)
    const at = c.now() + 30;
    w.onWake({ active: false, at });
    await flush();
    mode.v = "running"; // (a waitForTask on a reopened session's sleeping task: the wake does not change)
    c.run(30);
    await flush();
    c.run(0);
    expect([looks(), resumes]).toEqual([4, [at]]);
  });
});

describe("(Stage 6.1i) the scheduler's stall with a sleep that waits for a signal too (the 5.8b repro)", () => {
  const T0 = 1_000_000, SLEEP = 100;
  /**
   * The k tried: around and inside the stall's window (k = 25..53 of 0..80 in 5.8b; the same with signals, measured
   * 2026-11-28), not all 81: each run opens two Harnesses.
   */
  const KS = [0, 20, 24, 25, 30, 39, 45, 53, 54, 60, 80];
  const Bell = defineSignal({ name: "test.durable-wake-bell", version: 1, schema: { type: "string" } as const });
  // sleeps once until T0 + SLEEP or a bell, whichever comes first, then ends
  const sleeper = defineTask<Record<string, never>, { phase: "run"; n: number }, null>({
    name: "test.durable-wake-sleeper", version: 1, initial: () => ({ phase: "run", n: 0 }),
    phases: {
      run: async (t: any, rt: any, c: any) => {
        if ((t.state.checkpoint?.n ?? 0) >= 1) return rt.commit(() => ({ status: "terminal", outcome: { status: "completed", result: null } }), c);
        return rt.commit(() => ({ status: "sleeping", until: T0 + SLEEP, signals: [Bell.key("ring")], checkpoint: { phase: "run", n: 1 } }), c);
      },
    },
  } as any);
  const settle = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)); };
  /**
   * One run: the task sleeps, the Harness is closed and opened again over the same store 1 ms before the sleep is due
   * and resumed (with `wake`: piayn's onWake, started as openAgent's resume() does), the clock reaches `until` k
   * microtasks after resume(), then 1000 ms on with every armed timer that is due fired. The task's status after it.
   */
  async function once(k: number, wake: boolean): Promise<string> {
    let now = T0, seq = 0;
    const timers = new Map<number, { at: number; f: () => void; background: boolean }>();
    const arm = (f: () => void, ms: number, background = false) => { const id = ++seq; timers.set(id, { at: now + Math.max(0, ms), f, background }); return id; };
    const setTimer = (f: () => void, ms: number, o: { background: boolean }) => { const id = arm(f, ms, !!o?.background); return () => { timers.delete(id); }; };
    const fireDue = () => {
      for (let n = 0; n < 1000; n++) {
        const next = [...timers.entries()].filter(([, t]) => t.at <= now).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
        if (!next) return;
        timers.delete(next[0]);
        next[1].f();
      }
    };
    const registry = createRegistry();
    registry.install(defineExtension({ name: "test-durable-wake-repro", tasks: [sleeper] } as any));
    const store = new MemoryStorage();
    // (the same store for both Harnesses: the first one's close must not close it)
    const kept: any = new Proxy(store, { get: (t, p) => (p === "close" ? async () => {} : (() => { const v = Reflect.get(t, p, t); return typeof v === "function" ? v.bind(t) : v; })()) });
    const h1: any = await Harness.open(kept, { registry, models: createModels(), now: () => now, setTimer } as any, ctx);
    h1.resume();
    const conv: any = await h1.createConversation({ ownership: { kind: "ownerless" } }, ctx);
    const id = await conv.commit((tx: any) => tx.createTask(sleeper, {}, { ownership: { kind: "conversation" }, background: true, conversationId: conv.id }), ctx);
    await settle();
    await h1.close(ctx);
    timers.clear();
    now = T0 + SLEEP - 1; // (a restart 1 ms before the sleep is due)
    let h2: any;
    const dw = wake ? createDurableWake({ now: () => now, resume: () => h2.resume(), setTimer: (f, ms) => arm(f, ms), clearTimer: (t) => { timers.delete(t as number); } }) : undefined;
    h2 = await Harness.open(kept, { registry, models: createModels(), now: () => now, setTimer, ...(dw ? { onWake: dw.onWake } : {}) } as any, ctx);
    h2.resume();
    dw?.start();
    let chain: Promise<void> = Promise.resolve();
    for (let i = 0; i < k; i++) chain = chain.then(() => {});
    void chain.then(() => { now = T0 + SLEEP; });
    await settle();
    now = T0 + SLEEP + 1000;
    fireDue();
    await settle();
    const status = String((await h2.commit((tx: any) => tx.task(id), ctx))?.state?.status);
    dw?.close();
    await h2.close(ctx).catch(() => {});
    return status;
  }

  test("without onWake some k leave it asleep (pi-durable 1.6.1–1.7.0's stall applies to a sleep with signals as to one without); with piayn's onWake (createDurableWake) none", async () => {
    const stuck = { builtIn: [] as number[], piayn: [] as number[] };
    for (const k of KS) {
      if (await once(k, false) !== "terminal") stuck.builtIn.push(k);
      if (await once(k, true) !== "terminal") stuck.piayn.push(k);
    }
    // (when an upgrade of pi-durable leaves none stuck without it, D284's workaround may go: say so in D284)
    expect(stuck.builtIn.length).toBeGreaterThan(0);
    expect(stuck.piayn).toEqual([]);
  }, 60_000);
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
  // (Stage 5.4w) one that sleeps once, input.ms, then ends (a sleep a reopened Harness finds)
  const dozed: number[] = [];
  const doze = defineTask<{ ms: number }, { phase: "run"; n: number }, null>({
    name: "test.durable-wake-doze",
    version: 1,
    initial: () => ({ phase: "run", n: 0 }),
    phases: {
      run: async (t: any, runtime: any, context: any) => {
        const n = t.state.checkpoint?.n ?? 0;
        dozed.push(Date.now());
        if (n >= 1) return runtime.commit(() => ({ status: "terminal", outcome: { status: "completed", result: null } }), context);
        return runtime.sleepUntil(runtime.now() + t.input.ms, { phase: "run", n: 1 }, context);
      },
    },
  } as any);
  // (Stage 6.1i) one that sleeps on a signal only (no time), then ends
  const rung: number[] = [];
  const Ring = defineSignal({ name: "test.durable-wake-ring", version: 1, schema: { type: "string" } as const });
  const bell = defineTask<Record<string, never>, { phase: "run"; n: number }, null>({
    name: "test.durable-wake-bell",
    version: 1,
    initial: () => ({ phase: "run", n: 0 }),
    phases: {
      run: async (t: any, runtime: any, context: any) => {
        if ((t.state.checkpoint?.n ?? 0) >= 1) { rung.push(Date.now()); return runtime.commit(() => ({ status: "terminal", outcome: { status: "completed", result: null } }), context); }
        return runtime.commit(() => ({ status: "sleeping", signals: [Ring.key("now")], checkpoint: { phase: "run", n: 1 } }), context);
      },
    },
  } as any);
  const ext = defineExtension({ name: "test-durable-wake", tasks: [nap, doze, bell] } as any);
  const open = async (dir: string) => {
    mkdirSync(dir, { recursive: true });
    return A.openAgent({ stub: true, dbPath: join(dir, "a.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log: () => {}, extraExtensions: [ext] } as any);
  };
  const shut = async (agent: any) => { await agent.harness.close(ctx).catch(() => {}); await agent.codemode.close().catch(() => {}); };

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

  // (Stage 6.1i, D284's supplement) harness.signal() enables scheduling too (pi-durable's harness.signal: resume, then a
  // commit of its own): the signalled task runs (its value came before its sleep: it wakes at once), and another task's
  // timed sleeps wake on time (the wake's look starts piayn's wakes; no resume() by the app)
  test("harness.signal() alone, no resume(): the signalled task runs, another task's sleeps wake it on time", async () => {
    const dir = join(tmp, "by-signal");
    const agent: any = await open(dir);
    try {
      const c: any = await A.createSession(agent, dir);
      const before = woke.length;
      const [rings] = await c.commit(async (tx: any) => [
        await tx.createTask(bell, {}, { ownership: { kind: "conversation" }, background: true, conversationId: Number(c.id) }),
        await tx.createTask(nap, {}, { ownership: { kind: "conversation" }, background: true, conversationId: Number(c.id) }),
      ], ctx);
      await Bun.sleep(100); // (a negative check: nothing runs while scheduling is off)
      expect([woke.length - before, rung.length]).toEqual([0, 0]);
      expect(await agent.harness.signal(rings, Ring, "now", "ding", ctx)).toBe("delivered");
      await poll("the bell's end and the nap's three runs", () => rung.length === 1 && woke.length - before >= 3, { ms: 5000, last: () => ({ rung: rung.length, runs: woke.length - before, wake: agent.harness.wake() }) });
      expect(woke[before + 1]! - woke[before]!).toBeGreaterThanOrEqual(29);
      expect((await agent.harness.getTask(rings, ctx))?.state?.status).toBe("terminal");
    } finally { await shut(agent); }
  }, 30_000);

  // (Stage 5.4w) no resume() by the app: pi-durable's other calls enable scheduling (5.4h woke only after resume())
  test("waitForTask or waitForIdle alone, no resume(): a task's sleeps wake it on time", async () => {
    for (const how of ["waitForTask", "waitForIdle"]) {
      const dir = join(tmp, `by-${how}`);
      const agent: any = await open(dir);
      try {
        const c: any = await A.createSession(agent, dir);
        const before = woke.length;
        const id = await c.commit((tx: any) => tx.createTask(nap, {}, { ownership: { kind: "conversation" }, conversationId: Number(c.id) }), ctx);
        const done = how === "waitForTask" ? agent.harness.waitForTask(id, ctx) : c.waitForIdle(ctx);
        done.catch(() => {}); // (a stall: the close below rejects it)
        await poll(`${how}: the task's three runs`, () => woke.length - before >= 3, { ms: 5000, last: () => ({ runs: woke.length - before, wake: agent.harness.wake() }) });
        await done;
        expect(woke[before + 1]! - woke[before]!).toBeGreaterThanOrEqual(29);
      } finally { await shut(agent); }
    }
  }, 30_000);

  test("a send whose model error is retried, no resume(): the retry's backoff (a sleep) ends and the answer comes", async () => {
    const dir = join(tmp, "send");
    const agent: any = await open(dir);
    try {
      const c: any = await A.createSession(agent, dir);
      // a provider limit until 200 ms from now (a 429: retried after the backoff), then "stub reply: limit cleared"
      await A.sendMessage(c, `STUB_LIMIT:${JSON.stringify({ until: Date.now() + 200 })}`, undefined, undefined, "steer", undefined, undefined, agent.chooseNext);
      const answer = async () => {
        const m = [...(await c.context(ctx)).messages].reverse().find((x: any) => x.role === "assistant");
        return (m?.content ?? []).filter((p: any) => p.type === "text").map((p: any) => p.text).join("");
      };
      expect(await poll("the answer after the retry", answer, { ms: 15_000, ok: (t) => t.includes("limit cleared"), last: () => agent.harness.wake() })).toContain("stub reply: limit cleared");
    } finally { await shut(agent); }
  }, 30_000);

  test("reopened with a task asleep, scheduling enabled by waitForTask alone (its wake does not change): the sleep's time wakes it", async () => {
    const dir = join(tmp, "reopen");
    const first: any = await open(dir);
    let id: unknown;
    try {
      first.harness.resume();
      const c: any = await A.createSession(first, dir);
      id = await c.commit((tx: any) => tx.createTask(doze, { ms: 700 }, { ownership: { kind: "conversation" }, background: true, conversationId: Number(c.id) }), ctx);
      await poll("the doze's first run", () => dozed.length === 1);
    } finally { await shut(first); }
    const agent: any = await open(dir);
    try {
      // the reopened Harness's wakes delivered while paused (its recovery, then the sleep's `at`)
      await poll("the reopened Harness's wake", () => { const w = agent.harness.wake(); return !w.active && typeof w.at === "number"; });
      await Bun.sleep(30); // (its onWake runs in a microtask after the change: delivered before the waitForTask below)
      const done = agent.harness.waitForTask(id, ctx);
      done.catch(() => {}); // (a stall: the close below rejects it)
      await poll("the doze's second run", () => dozed.length === 2, { ms: 5000, last: () => agent.harness.wake() });
      await done;
    } finally { await shut(agent); }
  }, 30_000);
});
