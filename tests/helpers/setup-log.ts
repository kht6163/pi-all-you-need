// (Stage 10.7e) What a test file's setup took, where it went, and what it still waited for when it ended. Two parts:
// - PIAYN_TEST_SETUP_LOG=1 (CI's `bun run test` step, .github/workflows/ci.yml): a `piayn-setup <file>: <what> <ms> ms`
//   line for a startServer (tests/helpers/server.ts), a file's load and hooks before its first test, its teardown after
//   its last (tests/helpers/preload.ts), each when it took a second or more — the next look at the runners' times
//   reads them instead of guessing them from the test lines (design-test-speed-2 P0).
// - Always: the server starts still waiting for their "listening" line when the file ends (startsInFlight; the preload's
//   afterAll names them). A setup hook that ran out of time fails as bun's "(unnamed) … hook timed out" alone; the line
//   says which start it waited for, how long, and the server's output so far.
// No import of the server helper: every test file loads this (the preload).
import { relative } from "node:path";

const ROOT = new URL("../..", import.meta.url).pathname;

/** The test file this process runs (bun test: Bun.main; one file per isolated context of a --parallel run). */
export const testFile = () => relative(ROOT, Bun.main) || Bun.main;

/**
 * PIAYN_TEST_SETUP_LOG=1 as the file found it: read when this module loads, from the preload, before the file's own
 * code runs — most test files call cleanEnv() at load, which removes every PIAYN_ variable from process.env (bun gives
 * each file of a --parallel run the run's environment again).
 */
export const SETUP_LOG = process.env.PIAYN_TEST_SETUP_LOG === "1";

/** One line when `on` (SETUP_LOG) and `ms` is 1000 or more. */
export function setupLog(what: string, ms: number, on = SETUP_LOG): string | undefined {
  if (!on || ms < 1000) return undefined;
  const line = `piayn-setup ${testFile()}: ${what} ${Math.round(ms)} ms`;
  console.log(line);
  return line;
}

/**
 * (Stage 11.6o) The fault lines this file's test servers logged (tests/helpers/server.ts FAULT_LINE, noted when a server's
 * output ends): the preload's afterAll fails the file with them.
 */
export const serverFaults: string[] = [];

export type StartInFlight = { what: string; home: string; port: number; since: number; out: () => string };

/** The server starts of this file still waiting (registered by startServer while it waits for "piayn listening"). */
export function startsInFlight(): Set<StartInFlight> {
  const g = globalThis as { [k: symbol]: Set<StartInFlight> | undefined };
  return (g[Symbol.for("piayn.test.startsInFlight")] ??= new Set());
}

/** The lines naming the starts still waiting at `now` ([] when none): what, home, port, how long, the output's end. */
export function startsLeft(now = Date.now()): string[] {
  return [...startsInFlight()].map((s) => {
    const out = s.out().trim();
    return `piayn-setup ${testFile()}: a ${s.what} still waiting for its "listening" line at the file's end, after ${now - s.since} ms (home ${s.home}, port ${s.port}); its output so far: ${out ? JSON.stringify(out.slice(-600)) : "(none)"}`;
  });
}
