/**
 * (Stage 7.9g) The server start's steps timed, for one log line after "piayn listening":
 *   startup: import 140ms, setup 35ms, gh wait 0ms, agent 30ms, web 0ms, routes 20ms, listen 240ms (cpu 0.31s)
 * (`web`, Stage 8.1b: the wait for the web build, src/web-build.ts, which runs from the lock on; the build's own time is
 * its `web: built …` line)
 * `import` is bin/piayn.ts's import of src/server.ts (ServeOptions.importMs; absent when serve() is called by itself),
 * each later step the time since the mark before it (serve() marks them: `gh wait` is the wait for gh's first answers,
 * at most GH_START_WAIT_MS — the one step the owner's machine can make long), `listen` this process's age when the line
 * is written (performance.now(): from the process's start, so the runtime's own start and bin/piayn.ts are in it) and
 * `cpu` the process's user + system time so far. The owner reads it in the service's journal after a restart; nothing
 * acts on it (tests assert its shape only, never a time).
 */
export type StartupClock = {
  /** Ends the step `name`: the time since the clock was made or the mark before. */
  mark(name: string): void;
  /** The log line ("startup: …"). */
  line(): string;
};

export function startupClock(importMs?: number, o: { now?: () => number; cpu?: () => { user: number; system: number } } = {}): StartupClock {
  const now = o.now ?? (() => performance.now());
  const cpu = o.cpu ?? (() => process.cpuUsage());
  const steps: [string, number][] = importMs !== undefined && Number.isFinite(importMs) ? [["import", importMs]] : [];
  let last = now();
  return {
    mark(name) {
      const t = now();
      steps.push([name, t - last]);
      last = t;
    },
    line() {
      const u = cpu();
      const parts = [...steps.map(([n, ms]) => `${n} ${Math.max(0, Math.round(ms))}ms`), `listen ${Math.max(0, Math.round(now()))}ms`];
      return `startup: ${parts.join(", ")} (cpu ${((u.user + u.system) / 1e6).toFixed(2)}s)`;
    },
  };
}
