// Stage 8.8y5 (D436): scripts/capped.ts, the memory-capped scope test runs go through. Pure functions only: no real
// systemd-run here (the real check, a runaway killed alone at a small cap, is in the commit's record).
import { describe, expect, test } from "bun:test";
import { capFailure, capLimit, capPlan, cappedArgv, cpuOf, DEFAULT_CAP, leftIn, peakOf, showProps, unitName, type Probe } from "../scripts/capped.ts";

const ID = { pid: 4242, rand: "ab12cd" };
const ENV = { XDG_RUNTIME_DIR: "/run/user/1000", HOME: "/h" };
const probe = (systemdRun: string | null, state: string | null): Probe & { asked: number } => {
  const p = { systemdRun, asked: 0, manager: () => { p.asked++; return state; } };
  return p;
};

describe("scripts/capped.ts (Stage 8.8y5, D436)", () => {
  test("capped: systemd-run --user --scope in a piayn-test-<pid>-<rand> unit, MemoryMax the cap, no swap, then the command; PIAYN_TEST_CAPPED=1 for it", () => {
    const plan = capPlan(["/b/bun", "test", "x.test.ts"], ENV, probe("/usr/bin/systemd-run", "running"), ID);
    expect(plan).toEqual({
      capped: true, unit: "piayn-test-4242-ab12cd", cap: DEFAULT_CAP, warn: undefined,
      argv: ["/usr/bin/systemd-run", "--user", "--scope", "--quiet", "--unit=piayn-test-4242-ab12cd", "-p", `MemoryMax=${DEFAULT_CAP}`, "-p", "MemorySwapMax=0", "--", "/b/bun", "test", "x.test.ts"],
      env: { ...ENV, PIAYN_TEST_CAPPED: "1" },
    });
    expect(cappedArgv("sr", "u", "1G", ["a", "--", "b"]).slice(-4)).toEqual(["--", "a", "--", "b"]);
    expect(unitName(1, "z")).toMatch(/^piayn-test-/); // (AGENTS 3: only transient piayn-test-* units)
    // a degraded manager (is-system-running exits 1) still answers: capped
    expect(capPlan(["c"], ENV, probe("/sr", "degraded"), ID).capped).toBe(true);
  });

  test("PIAYN_TEST_MEM: the cap when it is a systemd size; else the default, said", () => {
    expect(capLimit({})).toEqual({ cap: DEFAULT_CAP });
    expect(capLimit({ PIAYN_TEST_MEM: " " })).toEqual({ cap: DEFAULT_CAP });
    for (const v of ["512M", "24G", "1.5G", "1073741824", "infinity"]) expect(capLimit({ PIAYN_TEST_MEM: v })).toEqual({ cap: v });
    for (const v of ["24GB", "lots", "-1G", "24G; rm"]) expect(capLimit({ PIAYN_TEST_MEM: v })).toEqual({ cap: DEFAULT_CAP, bad: v });
    const plan = capPlan(["c"], { ...ENV, PIAYN_TEST_MEM: "512M" }, probe("/sr", "running"), ID);
    expect(plan.capped && plan.argv.includes("MemoryMax=512M")).toBe(true);
    const bad = capPlan(["c"], { ...ENV, PIAYN_TEST_MEM: "huge" }, probe("/sr", "running"), ID);
    expect([bad.capped && bad.cap, bad.warn]).toEqual([DEFAULT_CAP, `capped: PIAYN_TEST_MEM=huge is not a size (24G, 512M, ...); using ${DEFAULT_CAP}`]);
  });

  test("as it is, with a warning line: no systemd-run, no XDG_RUNTIME_DIR, a manager that does not answer; already capped: no line, the manager not asked", () => {
    const cmd = ["bun", "test"];
    const plain = (env: Record<string, string | undefined>, p: Probe) => {
      const plan = capPlan(cmd, env, p, ID);
      expect([plan.capped, plan.argv, plan.env]).toEqual([false, cmd, env]);
      return plan.warn;
    };
    expect(plain(ENV, probe(null, "running"))).toBe("capped: no memory cap (no systemd-run); running bun as it is");
    expect(plain({ HOME: "/h" }, probe("/sr", "running"))).toContain("no XDG_RUNTIME_DIR");
    expect(plain(ENV, probe("/sr", null))).toContain("systemd user manager not reachable)");
    expect(plain(ENV, probe("/sr", "offline"))).toContain("not reachable: offline");
    const inner = probe("/sr", "running");
    expect(plain({ ...ENV, PIAYN_TEST_CAPPED: "1" }, inner)).toBeUndefined();
    expect(inner.asked).toBe(0);
    expect(() => capPlan([], ENV, inner, ID)).toThrow("no command");
  });

  test("the cap's message and the journal's peak", () => {
    expect(capFailure("piayn-test-1-a", "512M")).toContain("memory cap (MemoryMax=512M, PIAYN_TEST_MEM)");
    expect(capFailure("piayn-test-1-a", "512M")).toContain("journalctl --user -u piayn-test-1-a.scope");
    expect(peakOf("Started x.\nx.scope: Consumed 94ms CPU time over 94ms wall clock time, 256M memory peak.\n")).toBe("256M");
    expect(peakOf("Consumed 1min 2s CPU time, 9.8G memory peak, 0B memory swap peak.")).toBe("9.8G");
    expect(peakOf("-- No entries --")).toBeNull();
    // (Stage 11.6q) its CPU-seconds, printed at each capped run's end
    expect(["x.scope: Consumed 951ms CPU time over 4.629s wall clock time, 103.2M memory peak.", "Consumed 21min 39.137s CPU time over 4min 6.661s wall clock time",
      "Consumed 1h 2min 3.5s CPU time, 9.8G memory peak.", "Consumed 120us CPU time.", "-- No entries --"].map((l) => { const c = cpuOf(l); return c === null ? c : Math.round(c * 1e6) / 1e6; })).toEqual([0.951, 1299.137, 3723.5, 0.00012, null]);
    // systemctl show prints the unit's order, not the -p order asked (LoadState before Result)
    expect(showProps("LoadState=loaded\nResult=oom-kill\nActiveState=failed\n")).toEqual({ LoadState: "loaded", Result: "oom-kill", ActiveState: "failed" });
  });

  test("(Stage 11.6y) the processes a run left in its scope: those whose cgroup is the scope's, with their arguments", () => {
    const u = "/user.slice/user-1000.slice/user@1000.service/app.slice";
    const ps = [`  12 0::${u}/piayn-test-9-ab.scope sleep 170`, `  13 0::${u}/piayn-test-9-abc.scope sleep 60`, `14 0::${u}/tmux-spawn-1.scope /bin/sh -c sleep 60; : /t/x`,
      `15 12:pids:/x,0::${u}/piayn-test-9-ab.scope /bin/sh -c sleep 60; : /t/y`, ""].join("\n");
    expect(leftIn(ps, "piayn-test-9-ab")).toEqual(["12 sleep 170", "15 /bin/sh -c sleep 60; : /t/y"]);
    expect(leftIn("", "piayn-test-9-ab")).toEqual([]);
  });
});
