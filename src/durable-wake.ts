// Sleeping durable tasks woken by piayn's own timer (Stage 5.4h, D284; a leaf module: src/agent.ts wires it to the
// Harness). pi-durable 1.5.2 keeps one timer for the earliest sleep (scheduler #armTimer) and computes it again on every
// change (#scheduleWake, a microtask); a sleep whose time has come is left out of that computation (Harness.wake() `at`
// names only sleeps not yet due: a scheduling pass is to pick a due one up). A computation that runs at the moment a
// sleep comes due, with no pass after it, disarms the timer and the task sleeps on until something else changes:
// measured on a PR watch after a restart (its sleep due 1 ms after resume(), asleep 10 s later, the session idle; one
// more resume(): a look 15 ms later), 5 of 252 runs of tests/pr-watch.test.ts under fsync load.
//
// With HarnessOptions.onWake the Harness arms no timer for sleeps and tells the host what wake() says whenever it
// changes: {active: a task can run now or is running (a due sleep among them), at: the earliest sleep not yet due}. Here:
// a timer for `at` that resumes the Harness when it is due (an early timer arms again), and a resume soon after a wake
// that says active. resume() is the Harness's own: due sleeps made runnable and one scheduling pass, idempotent, so an
// extra one changes nothing. Nothing resumes before the app's own first resume() (`start`: the server resumes after
// its routes, Stage 3.7m) or after `close`.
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
  /** A resume that threw (the Harness closing or failed): reported, never thrown at a timer. */
  onError?: (e: unknown) => void;
  /** Timers (tests); default setTimeout / clearTimeout. */
  setTimer?: (f: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
};

export type DurableWake = {
  /** HarnessOptions.onWake. */
  onWake: (wake: Wake) => void;
  /** The app's first resume() ran: wakes may resume the Harness from now on. */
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
  let atTimer: unknown, atFor: number | undefined, soon: unknown;
  const resume = () => {
    if (!started || closed) return;
    try { o.resume(); } catch (e) { o.onError?.(e); }
  };
  const armAt = (at: number | undefined) => {
    if (atFor === at && atTimer !== undefined) return;
    if (atTimer !== undefined) clear(atTimer);
    atTimer = undefined;
    atFor = at;
    if (at === undefined || closed || !started) return;
    const go = () => {
      atTimer = undefined;
      if (closed) return;
      const left = at - o.now();
      if (left > 0) { atTimer = set(go, Math.min(WAKE_STEP_MS, left)); return; } // (early, or a long wait's next step)
      atFor = undefined;
      resume();
    };
    atTimer = set(go, Math.min(WAKE_STEP_MS, Math.max(0, at - o.now())));
  };
  const arm = () => {
    if (closed || !started || !last) return;
    armAt(last.at);
    if (last.active && soon === undefined) soon = set(() => { soon = undefined; resume(); }, 0);
  };
  return {
    onWake: (wake) => { last = { active: !!wake?.active, ...(typeof wake?.at === "number" ? { at: wake.at } : {}) }; arm(); },
    start: () => { if (started) return; started = true; arm(); },
    close: () => {
      closed = true;
      if (atTimer !== undefined) clear(atTimer);
      if (soon !== undefined) clear(soon);
      atTimer = soon = atFor = undefined;
    },
    armed: () => ({ ...(atTimer !== undefined && atFor !== undefined ? { at: atFor } : {}), soon: soon !== undefined }),
  };
}
