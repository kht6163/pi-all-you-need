// Stage 7.9g: the server start's steps in one log line after "piayn listening" (src/startup-time.ts startupClock), so the
// owner can read where a slow start went (`journalctl --user -u piayn`): bin/piayn.ts's import of the server, serve()'s
// setup, the wait for gh's first answers (at most GH_START_WAIT_MS), the agent, the routes, the process's age at listen
// and its CPU. Times are never asserted (only the line's shape; the clock's arithmetic on a fake clock). Run:
//   bun test tests/startup-time.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { startupClock } from "../src/startup-time.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { startServer, waitLog } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-startup-time-");

describe("startupClock", () => {
  test("each mark is the time since the one before; import first when given; listen is the clock's now; cpu in seconds", () => {
    let t = 100;
    const c = startupClock(42.4, { now: () => t, cpu: () => ({ user: 250_000, system: 61_000 }) });
    t = 130.6; c.mark("setup");
    t = 130.6; c.mark("gh wait");
    t = 3131; c.mark("agent");
    expect(c.line()).toBe("startup: import 42ms, setup 31ms, gh wait 0ms, agent 3000ms, listen 3131ms (cpu 0.31s)");
  });
  test("no import time (serve() called by itself, or not a number): the line starts with the first mark", () => {
    for (const importMs of [undefined, Number.NaN]) {
      let t = 0;
      const c = startupClock(importMs, { now: () => t, cpu: () => ({ user: 0, system: 0 }) });
      t = 5; c.mark("setup");
      expect(c.line()).toBe("startup: setup 5ms, listen 5ms (cpu 0.00s)");
    }
  });
});

describe("a server's start", () => {
  let stop: (() => Promise<void>) | undefined;
  afterAll(async () => { await stop?.(); });
  test("logs `startup: import …ms, setup …ms, gh wait …ms, purge …ms, agent …ms, web …ms, routes …ms, listen …ms (cpu …s)` once, after piayn listening", async () => {
    const s = await startServer({ home: join(tmp, "home"), seedProject: true });
    stop = s.stop;
    await waitLog(s, /startup: import [^\n]*\n/, 3000);
    const line = /[^\n]*startup: import[^\n]*/.exec(s.log())![0];
    expect(line).toMatch(/\bstartup: import \d+ms, setup \d+ms, gh wait \d+ms, purge \d+ms, agent \d+ms, web \d+ms, routes \d+ms, listen \d+ms \(cpu \d+\.\d\ds\)$/);
    const out = s.log();
    expect(out.indexOf("piayn listening")).toBeLessThan(out.indexOf("startup: import"));
    expect(out.split("startup: import").length).toBe(2);
  });
});
