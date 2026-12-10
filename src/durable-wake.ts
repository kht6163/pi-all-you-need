// Sleeping durable tasks woken by piayn's own timer (Stage 5.4h, D284; a leaf module: src/agent.ts wires it to the
// Harness). pi-durable 1.5.2–1.9.0 keeps one timer for the earliest sleep (scheduler #armTimer) and computes it again on
// every change (#scheduleWake, a microtask); a sleep whose time has come is left out of that computation (Harness.wake() `at`
// names only sleeps not yet due: a scheduling pass is to pick a due one up). A computation that runs at the moment a
// sleep comes due, with no pass after it, disarms the timer and the task sleeps on until something else changes:
// measured on a PR watch after a restart (its sleep due 1 ms after resume(), asleep 10 s later, the session idle; one
// more resume(): a look 15 ms later), 5 of 252 runs of tests/pr-watch.test.ts under fsync load. (Stage 5.8b) The same in
// 1.6.1: a deterministic repro (fake clock and timers, a reopened Harness resumed 1 ms before a sleep is due, the clock
// reaching it k microtasks later) leaves the task asleep for k = 25..53 of 0..80 on both (D312; an issue for pi-durable is
// for a person to file); (Stage 6.2b) the same k on 1.7.0, whose scheduler is unchanged (D344); (Stage 9.6b) and on 1.8.0
// (29 of 81, k = 25..53; scheduler.js byte-identical, D452); (Stage 11.0e) and on 1.9.0 (scheduler.js byte-identical
// again, tests/durable-wake.test.ts passes, D555). So this stays.
//
// With HarnessOptions.onWake the Harness arms no timer for sleeps and tells the host what wake() says whenever it
// changes: {active: a task can run now or is running (a due sleep among them), at: the earliest sleep not yet due}. Here:
// a timer for `at` that resumes the Harness when it is due (an early timer arms again), and a resume soon after a wake
// that says active. resume() is the Harness's own: due sleeps made runnable and one scheduling pass, idempotent, so an
// extra one changes nothing. Nothing resumes while scheduling is off (before it starts) or after `close`.
//
// (Stage 5.4w, D284) Scheduling starts with the app's own first resume() (`start`: the server resumes after its routes,
// Stage 3.7m) and also with every pi-durable call that asks for progress (Conversation.submit and admit, compact, abort,
// Submission.wait, waitForTask, waitForIdle; their resume is the scheduler's own, not the app's): a Harness started only
// by these (tests that open an agent and send or wait) slept on (5.4h woke only after `start`). Now, before `start`, a
// wake with something to wake for looks whether scheduling runs (`scheduling`: Harness.inspect()) and, running, starts the
// wakes; a sleep's `at` is looked at again when it comes (one of these calls enables scheduling without a new wake: a
// reopened session's sleeping task and a waitForTask), by a timer that only looks, never resumes, and does not keep the
// process alive (pi-durable keeps no timer while scheduling is off). Paused at its time: nothing more, as the call that
// enables scheduling makes due sleeps runnable itself.
import type { Wake } from "@earendil-works/pi-durable";

/**
 * The longest one timer waits: a later `at` is waited for in steps, each checking the Harness clock again (a clock
 * that moved, as after a suspend or a clock change, is noticed within a step; setTimeout itself takes at most 2^31 - 1).
 */
export const WAKE_STEP_MS = 60_000;

export type DurableWakeOptions = {
  /** The Harness clock (HarnessOptions.now): sleeps are stored on it. */
  now: () => number;
  /** Harness.resume() as pi-durable has it. */
  resume: () => void;
  /**
   * Whether scheduling runs (Harness.inspect().scheduling: "paused" | "running" | "closing"), asked before `start` (Stage
   * 5.4w): "running" starts the wakes. Without it only `start` does.
   */
  scheduling?: () => string | undefined | Promise<string | undefined>;
  /** A resume or a look that threw (the Harness closing or failed): reported, never thrown at a timer. */
  onError?: (e: unknown) => void;
  /** Timers (tests); default setTimeout / clearTimeout. */
  setTimer?: (f: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
};

export type DurableWake = {
  /** HarnessOptions.onWake. */
  onWake: (wake: Wake) => void;
  /** Scheduling runs (the app's first resume(), or a look that saw it running): wakes may resume the Harness from now on. */
  start: () => void;
  /** The Harness closes: no timer left, no resume after this. */
  close: () => void;
  /** (tests) whether a timer for `at` and a resume soon are armed. */
  armed: () => { at?: number; soon: boolean };
};

export function createDurableWake(o: DurableWakeOptions): DurableWake {
  const set = o.setTimer ?? ((f: () => void, ms: number) => setTimeout(f, ms));
  const clear = o.clearTimer ?? ((t: unknown) => clearTimeout(t as ReturnType<typeof setTimeout>));
  let started = false, closed = false, last: Wake | undefined;
  let atTimer: unknown, atFor: number | undefined, atStarted = false, soon: unknown;
  let looking = false, lookAgain = false;
  const resume = () => {
    if (!started || closed) return;
    try { o.resume(); } catch (e) { o.onError?.(e); }
  };
  // Before `start`: ask whether scheduling runs; one look at a time (a wake meanwhile looks again after it).
  const look = () => {
    if (started || closed || !o.scheduling) return;
    if (looking) { lookAgain = true; return; }
    looking = true;
    lookAgain = false;
    new Promise<string | undefined>((ok) => ok(o.scheduling!()))
      .then((s) => { if (s === "running") start(); })
      .catch((e) => { if (!closed) o.onError?.(e); })
      .finally(() => { looking = false; if (lookAgain) look(); });
  };
  // a timer for `at`: after `start` it resumes; before, it only looks (and does not keep the process alive)
  const armAt = (at: number | undefined) => {
    if (atFor === at && atTimer !== undefined && atStarted === started) return;
    if (atTimer !== undefined) clear(atTimer);
    atTimer = undefined;
    atFor = at;
    if (at === undefined || closed || (!started && !o.scheduling)) return;
    atStarted = started;
    const setAt = (f: () => void, ms: number) => {
      const t = set(f, ms);
      if (!started) (t as { unref?: () => void } | undefined)?.unref?.();
      return t;
    };
    const go = () => {
      atTimer = undefined;
      if (closed) return;
      const left = at - o.now();
      if (left > 0) { atTimer = setAt(go, Math.min(WAKE_STEP_MS, left)); return; } // (early, or a long wait's next step)
      atFor = undefined;
      if (started) resume(); else look();
    };
    atTimer = setAt(go, Math.min(WAKE_STEP_MS, Math.max(0, at - o.now())));
  };
  const arm = () => {
    if (closed || !last) return;
    armAt(last.at); // (before `start` without `scheduling`: none)
    if (!started) {
      if (last.active || last.at !== undefined) look(); // (nothing to wake for: no look)
      return;
    }
    if (last.active && soon === undefined) soon = set(() => { soon = undefined; resume(); }, 0);
  };
  const start = () => { if (started || closed) return; started = true; arm(); };
  return {
    onWake: (wake) => { last = { active: !!wake?.active, ...(typeof wake?.at === "number" ? { at: wake.at } : {}) }; arm(); },
    start,
    close: () => {
      closed = true;
      if (atTimer !== undefined) clear(atTimer);
      if (soon !== undefined) clear(soon);
      atTimer = soon = atFor = undefined;
    },
    armed: () => ({ ...(atTimer !== undefined && atFor !== undefined ? { at: atFor } : {}), soon: soon !== undefined }),
  };
}
