// Waiting for a condition in a test (Stage 5.4i): the one polling loop that the test files' own copies (`until` in 40
// files, `waitFor`, `logged`, `settled`, ... with steps of 5-50 ms, caps of 3-30 s, a count of tries in some, and a
// timeout that said what it waited for or not) now call. Code rules §1: wait on a condition with a deadline, not a fixed
// sleep or a count of tries; keep the cap under the test's timeout; a timeout says what was awaited, how long, and the
// last thing seen. tests/helpers.test.ts keeps test files from growing their own loop again. Session helpers built on it:
// tests/helpers/http.ts pollState; server log lines: tests/helpers/server.ts waitLog.

/** The default cap (ms) and step (ms) of poll. */
export const POLL_MS = 10_000, POLL_EVERY = 20;

export type PollOptions = {
  /** The cap in ms (default POLL_MS). */
  ms?: number;
  /** The step between two calls in ms (default POLL_EVERY). */
  every?: number;
  /** What the timeout message shows as the last thing seen (default the last value `fn` answered). */
  last?: () => unknown;
};

/** At most `n` characters of `v` as JSON (its end: a state's latest items are there). */
export function tail(v: unknown, n = 1500): string {
  let s: string;
  try { s = typeof v === "string" ? v : JSON.stringify(v) ?? String(v); } catch { s = String(v); }
  return s.length > n ? `…${s.slice(-n)}` : s;
}

/**
 * Calls `fn` (at least once) every `every` ms until it answers a truthy value (with `o.ok`: a value `ok` holds for), and
 * returns that value. After `ms` it throws "<what>: not within <ms> ms; last: <the last value, or o.last()>". A throw
 * of `fn` ends the wait with that error.
 */
export async function poll<T>(what: string, fn: () => T | Promise<T>, o: PollOptions & { ok: (v: T) => unknown }): Promise<T>;
export async function poll<T>(what: string, fn: () => T | Promise<T>, o?: PollOptions): Promise<NonNullable<T>>;
export async function poll<T>(what: string, fn: () => T | Promise<T>, o: PollOptions & { ok?: (v: T) => unknown } = {}): Promise<T> {
  const ms = o.ms ?? POLL_MS, every = o.every ?? POLL_EVERY;
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (o.ok ? o.ok(v) : v) return v;
    if (Date.now() > end) throw new Error(`${what}: not within ${ms} ms; last: ${tail(o.last ? o.last() : v)}`);
    await Bun.sleep(every);
  }
}

/**
 * The other wait, for "nothing comes" (code rules §1: its fixed time is the point): calls `fn` every `every` ms for `ms`
 * and throws "<what>: changed after <t> ms: <was> -> <now>" the moment its answer (as JSON) is not the first one;
 * returns that answer.
 */
export async function steady<T>(what: string, fn: () => T | Promise<T>, ms: number, every = POLL_EVERY): Promise<T> {
  const first = await fn(), want = JSON.stringify(first);
  const t0 = Date.now(), end = t0 + ms;
  while (Date.now() < end) {
    await Bun.sleep(every);
    const now = JSON.stringify(await fn());
    if (now !== want) throw new Error(`${what}: changed after ${Date.now() - t0} ms: ${tail(want, 600)} -> ${tail(now, 600)}`);
  }
  return first;
}
