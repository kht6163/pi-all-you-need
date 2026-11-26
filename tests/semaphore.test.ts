// The semaphore whose wait a signal can end (src/semaphore.ts, Stage 5.5e, review S6): the host git's, gh's and an MCP
// server's calls had copies. What they did stays: at most `limit` at once, waits in the order they began, an abort ends
// a wait (the signal's reason; Error("aborted") without one) and leaves the queue, give() wakes the first waiter, a take
// that comes before the woken one looks again has the slot (the woken one waits again, last). Their users' own tests:
// tests/git-host.test.ts, tests/github*.test.ts, tests/mcp-*.test.ts. Run: bun test tests/semaphore.test.ts
import { describe, expect, test } from "bun:test";
import { Semaphore } from "../src/semaphore.ts";

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

describe("Semaphore (Stage 5.5e)", () => {
  test("at most limit at once; the waits in the order they began", async () => {
    const s = new Semaphore(2), got: string[] = [];
    await s.take(); await s.take();
    expect(s.running).toBe(2);
    for (const n of ["a", "b", "c"]) void s.take().then(() => got.push(n));
    await tick();
    expect(got).toEqual([]);
    s.give(); await tick();
    expect([got, s.running]).toEqual([["a"], 2]);
    s.give(); s.give(); await tick();
    expect([got, s.running]).toEqual([["a", "b", "c"], 2]);
    s.give(); s.give();
    expect(s.running).toBe(0);
  });

  test("an abort ends a wait with the signal's reason (or Error aborted) and leaves the queue", async () => {
    const s = new Semaphore(1);
    await s.take();
    const ac = new AbortController(), why = new Error("closing");
    const a = s.take(ac.signal);
    const fake: any = { aborted: false, reason: undefined, listeners: [] as (() => void)[], addEventListener(_t: string, f: () => void) { this.listeners.push(f); }, removeEventListener() {} };
    const b = s.take(fake);
    let cDone = false;
    const c = s.take().then(() => { cDone = true; });
    ac.abort(why);
    await expect(a).rejects.toBe(why);
    fake.aborted = true;
    for (const f of fake.listeners) f();
    await expect(b).rejects.toThrow("aborted");
    s.give(); await c;
    expect([cDone, s.running]).toEqual([true, 1]);
  });

  test("a signal aborted already: a free slot is taken; a wait is not ended by it", async () => {
    const s = new Semaphore(1);
    await s.take(AbortSignal.abort());
    let done = false;
    void s.take(AbortSignal.abort()).then(() => { done = true; });
    await tick();
    expect(done).toBe(false);
    s.give(); await tick();
    expect([done, s.running]).toEqual([true, 1]);
  });

  test("a take before the woken waiter looks again has the slot; the woken one waits again, last", async () => {
    const s = new Semaphore(1), got: string[] = [];
    await s.take();
    void s.take().then(() => got.push("first"));
    void s.take().then(() => got.push("second"));
    await tick();
    s.give();
    void s.take().then(() => got.push("late")); // before the woken "first" runs on
    await tick();
    expect(got).toEqual(["late"]);
    s.give(); await tick();
    expect(got).toEqual(["late", "second"]);
    s.give(); await tick();
    expect(got).toEqual(["late", "second", "first"]);
  });
});
