// `bun scripts/capped.ts <command...>` (Stage 8.8y5, D436): runs a command, a test run mostly, inside a transient
// systemd user scope with a memory cap, so a test that allocates without end is killed alone and not the window it
// runs in (2026-12-04 22:03: one bun test worker grew to 67 GiB, the kernel's global OOM killed it, and the user
// manager's DefaultOOMPolicy=stop stopped the whole tmux window's scope it was in: pi, its agents, the other runs).
//   systemd-run --user --scope --quiet --unit=piayn-test-<pid>-<rand> -p MemoryMax=<cap> -p MemorySwapMax=0 -- <command>
// --scope runs the command as systemd-run's foreground process (same stdio, environment, cwd, exit code); only the
// scope's processes are counted and killed. The cap is PIAYN_TEST_MEM (a systemd size: 24G, 512M, ...; DEFAULT_CAP
// otherwise). The command runs with PIAYN_TEST_CAPPED=1, so a capped run inside a capped run is not wrapped again.
// No cap, a warning line and the command as it is: without systemd-run (CI, a Mac), without the user manager
// (no XDG_RUNTIME_DIR, `systemctl --user is-system-running` says nothing a running manager says: "degraded" exits 1
// but is a manager that answers), or already capped. When the scope ends with Result=oom-kill the run says so
// ("memory cap") and fails; that failed unit is reset (reset-failed) so none is left. At the end a capped run prints
// its scope's CPU-seconds (Stage 11.6q, wave 11.6 S5: what a run costs the machine, beside its wall time) and, with
// PIAYN_TEST_PEAK=1, its "memory peak" (how DEFAULT_CAP was measured): both from the journal's line systemd writes as
// the scope ends, read from its cgroup ("Consumed 1min 2.3s CPU time over ..., 9.8G memory peak."; a scope that ends
// well is collected then, so `systemctl show -p CPUUsageNSec` no longer has it). A scope still loaded after 5 s (the
// processes a run left behind still in it: no journal line yet) or a failed one: CPUUsageNSec, said "so far" for the
// first. A scope of a fraction of a second may get no line: "(not in the journal)". (Stage 11.6y) Processes ps still finds in
// that still-loaded scope (its cgroup column) fail the run, named: a test that leaves a child running (a kill of `sh -c
// "sleep 60; :"` that leaves its sleep) is found by the run, `bun run t <file>` naming the file.
// Only transient piayn-test-* units: never the production piayn service, never a daemon-reload (AGENTS 3).
// package.json: `bun run test` (scripts/test-run.ts whole), `bun run e2e`, `bun run capped -- <command>`;
// scripts/related-tests.ts --run and scripts/test-files.ts (`bun run t <files> [-t ...]`) wrap their bun test runs with
// cappedCommand.

import { constants } from "node:os";

/**
 * The cap when PIAYN_TEST_MEM is not set. Measured as the scope's "memory peak" (wave 8.8, 94 GB RAM, no swap): the
 * whole `bun run test` PIAYN_TEST_JOBS=5 4.0G (8.8m's tree, PIAYN_TEST_PEAK=1) and 4.6G (8.8o's), the e2e (`bun test
 * --parallel tests/e2e`) 4.4G; JOBS 8 runs more workers, test servers and Chromes at once. 24G is about five times
 * the measured peaks (room for JOBS 8 and growth) and keeps one run to a quarter of the machine: three or four runs
 * at their caps still leave pi and the rest of it alive.
 */
export const DEFAULT_CAP = "24G";

/** A systemd size: a number with an optional K/M/G/T suffix (bytes otherwise), or infinity. */
const SIZE = /^(\d+(\.\d+)?[KMGT]?|infinity)$/;

/** The cap to use: PIAYN_TEST_MEM when it is a size, else DEFAULT_CAP (a bad value is said, not used). */
export function capLimit(env: Record<string, string | undefined>): { cap: string; bad?: string } {
  const v = env.PIAYN_TEST_MEM?.trim();
  if (!v) return { cap: DEFAULT_CAP };
  return SIZE.test(v) ? { cap: v } : { cap: DEFAULT_CAP, bad: v };
}

/** What the host offers: systemd-run on PATH, and the user manager's answer to `systemctl --user is-system-running`. */
export type Probe = { systemdRun: string | null; manager: () => string | null };

/** The states of a user manager that answers (is-system-running exits non-zero for some of them: "degraded"). */
const ANSWERS = new Set(["running", "degraded", "starting", "initializing", "maintenance", "stopping"]);

export type Plan =
  | { capped: true; argv: string[]; unit: string; cap: string; env: Record<string, string | undefined>; warn?: string }
  | { capped: false; argv: string[]; env: Record<string, string | undefined>; warn?: string };

/** The unit's name: piayn-test-<pid>-<rand> (the scope is <name>.scope). */
export function unitName(pid: number, rand: string): string {
  return `piayn-test-${pid}-${rand}`;
}

/**
 * How to run `cmd`: inside a capped scope, or as it is (with the reason as a warning line, none when already capped).
 * Pure: the probe is asked only when it is needed (not when already capped).
 */
export function capPlan(cmd: string[], env: Record<string, string | undefined>, probe: Probe, id: { pid: number; rand: string }): Plan {
  if (!cmd.length) throw new Error("capped: no command");
  if (env.PIAYN_TEST_CAPPED === "1") return { capped: false, argv: cmd, env };
  const plain = (why: string): Plan => ({ capped: false, argv: cmd, env, warn: `capped: no memory cap (${why}); running ${cmd[0]} as it is` });
  if (!probe.systemdRun) return plain("no systemd-run");
  if (!env.XDG_RUNTIME_DIR) return plain("no XDG_RUNTIME_DIR: no systemd user manager");
  const state = probe.manager();
  if (!state || !ANSWERS.has(state)) return plain(`systemd user manager not reachable${state ? `: ${state}` : ""}`);
  const { cap, bad } = capLimit(env);
  const unit = unitName(id.pid, id.rand);
  return {
    capped: true,
    unit,
    cap,
    argv: cappedArgv(probe.systemdRun, unit, cap, cmd),
    env: { ...env, PIAYN_TEST_CAPPED: "1" },
    warn: bad ? `capped: PIAYN_TEST_MEM=${bad} is not a size (24G, 512M, ...); using ${cap}` : undefined,
  };
}

/** systemd-run's argv for `cmd` in the scope `unit` with the cap. */
export function cappedArgv(systemdRun: string, unit: string, cap: string, cmd: string[]): string[] {
  return [systemdRun, "--user", "--scope", "--quiet", `--unit=${unit}`, "-p", `MemoryMax=${cap}`, "-p", "MemorySwapMax=0", "--", ...cmd];
}

/** The line a run ends with when its scope hit the cap. */
export function capFailure(unit: string, cap: string): string {
  return `\ncapped: the run hit its memory cap (MemoryMax=${cap}, PIAYN_TEST_MEM) and was killed: something allocated without end `
    + `(the scope ${unit}.scope, journalctl --user -u ${unit}.scope). Only this run was stopped.`;
}

/** "memory peak" of a journal's lines for the unit ("Consumed ... CPU time ..., 9.8G memory peak."), or null. */
export function peakOf(journal: string): string | null {
  const m = [...journal.matchAll(/([\d.]+[BKMGT]?) memory peak/g)].pop();
  return m ? m[1]! : null;
}

const SPAN: Record<string, number> = { d: 86400, h: 3600, min: 60, s: 1, ms: 1e-3, us: 1e-6 };

/** The CPU-seconds of a journal's lines for the unit ("Consumed 1min 2.345s CPU time ..."), or null. */
export function cpuOf(journal: string): number | null {
  const m = [...journal.matchAll(/Consumed ((?:[\d.]+(?:d|h|min|s|ms|us) ?)+) ?CPU time/g)].pop();
  if (!m) return null;
  return [...m[1]!.matchAll(/([\d.]+)(d|h|min|s|ms|us)\b/g)].reduce((t, [, n, u]) => t + Number(n) * SPAN[u!]!, 0);
}

/** The command `argv` (or [`bun`, ...] etc.) as capPlan wraps it, for scripts that spawn tests (related-tests --run). */
export function cappedCommand(cmd: string[], env: Record<string, string | undefined> = process.env): Plan {
  return capPlan(cmd, env, hostProbe(), { pid: process.pid, rand: Math.random().toString(36).slice(2, 8) });
}

function run(argv: string[]): { code: number; out: string } {
  try {
    const r = Bun.spawnSync(argv, { stdout: "pipe", stderr: "ignore", timeout: 10_000 });
    return { code: r.exitCode ?? 1, out: r.stdout.toString().trim() };
  } catch {
    return { code: 1, out: "" };
  }
}

export function hostProbe(): Probe {
  return {
    systemdRun: Bun.which("systemd-run"),
    manager: () => (Bun.which("systemctl") ? run(["systemctl", "--user", "is-system-running"]).out || null : null),
  };
}

/** `systemctl show` key=value lines as an object (its order is the unit's, not the -p order asked). */
export function showProps(out: string): Record<string, string> {
  return Object.fromEntries(out.split("\n").filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
}

/**
 * After a capped run: its scope's Result when the unit is still loaded (a failed one: a scope that ends well is
 * collected), then reset so none is left. A scope still stopping (its other processes) is waited for, 5 s at most.
 * cpu: its CPU-seconds while it is still loaded (a failed one; one its leftover processes still run in: no journal
 * line yet), else null.
 */
export async function scopeResult(unit: string): Promise<{ result: string | null; cpu: number | null; running?: true }> {
  let p: Record<string, string> = {};
  const cpu = () => (/^\d+$/.test(p.CPUUsageNSec ?? "") ? Number(p.CPUUsageNSec) / 1e9 : null);
  for (let i = 0; i < 50; i++) {
    p = showProps(run(["systemctl", "--user", "show", `${unit}.scope`, "-p", "Result", "-p", "LoadState", "-p", "ActiveState", "-p", "CPUUsageNSec"]).out);
    if (p.LoadState !== "loaded") return { result: null, cpu: null };
    if (p.ActiveState === "active" || p.ActiveState === "deactivating") { await Bun.sleep(100); continue; }
    if (p.ActiveState === "failed") run(["systemctl", "--user", "reset-failed", `${unit}.scope`]);
    return { result: p.Result || null, cpu: cpu() };
  }
  return { result: null, cpu: cpu(), running: true };
}

/** The "<pid> <args>" of `ps -e -ww -o pid=,cgroup:512=,args=` lines (a width: -ww leaves only the last column whole) whose cgroup is the unit's scope. */
export function leftIn(ps: string, unit: string): string[] {
  return ps.split("\n").map((l) => l.trim().split(/\s+/)).filter(([, cg]) => cg?.split(",").some((c) => c.endsWith(`/${unit}.scope`))).map(([pid, , ...args]) => `${pid} ${args.join(" ")}`);
}

/**
 * Runs a plan with stdio inherited and signals passed on; resolves to the exit code (128 + n for a signal). With
 * `capture` (Stage 11.8u, scripts/test-report.ts) its stdout and stderr go there instead, as one stream in the order
 * written (bun test --isolate writes console.log to stdout, the rest to stderr).
 */
export async function runPlan(plan: Plan, cwd?: string, capture?: (s: string) => void): Promise<number> {
  const say = (s: string) => (capture ? capture(`${s}\n`) : console.error(s)); // (what this says is in a capture too)
  if (plan.warn) say(plan.warn);
  const argv = capture ? ["/bin/sh", "-c", 'exec "$@" 2>&1', "sh", ...plan.argv] : plan.argv;
  const child = Bun.spawn(argv, { cwd, env: plan.env, stdio: ["inherit", capture ? "pipe" : "inherit", "inherit"] });
  const dec = new TextDecoder();
  const read = capture ? (async () => { for await (const c of child.stdout as ReadableStream<Uint8Array>) capture(dec.decode(c, { stream: true })); })() : null;
  const pass = (sig: NodeJS.Signals) => () => child.kill(sig);
  const handlers = (["SIGINT", "SIGTERM", "SIGHUP"] as const).map((s) => [s, pass(s)] as const);
  for (const [s, h] of handlers) process.on(s, h);
  let code = await child.exited;
  // (a process the run left behind may hold the pipe open: what came 2 s after the end is all)
  if (read) await Promise.race([read, Bun.sleep(2000)]);
  for (const [s, h] of handlers) process.off(s, h);
  if (child.signalCode) code = 128 + (constants.signals[child.signalCode as keyof typeof constants.signals] ?? 0);
  if (plan.capped) {
    const { result, cpu: shown, running } = await scopeResult(plan.unit);
    if (result === "oom-kill") {
      say(capFailure(plan.unit, plan.cap));
      if (!code) code = 1;
    }
    // (the journal line comes as the scope ends: a second at most; none while leftovers keep it running)
    let journal = "";
    for (let i = 0; i < 10 && !running && !journal.includes("Consumed "); i++) {
      if (i) await Bun.sleep(100);
      journal = run(["journalctl", "--user", "-u", `${plan.unit}.scope`, "--no-pager", "-o", "cat"]).out;
    }
    const cpu = shown ?? cpuOf(journal);
    say(`capped: ${plan.unit}.scope CPU ${cpu === null ? "(not in the journal)" : `${cpu.toFixed(1)} s`}${running ? " (so far: processes the run left still run in it)" : ""}`);
    const left = running ? leftIn(run(["ps", "-e", "-ww", "-o", "pid=,cgroup:512=,args="]).out, plan.unit) : [];
    if (left.length) {
      say(`capped: the run failed: processes it started still run 5 s after it ended (a test that did not end its child, or its child's own children: kill the process group):\n${left.map((l) => `  ${l}`).join("\n")}`);
      if (!code) code = 1;
    }
    if (plan.env.PIAYN_TEST_PEAK === "1") say(`capped: ${plan.unit}.scope memory peak ${peakOf(journal) ?? "(not in the journal)"} (cap ${plan.cap})`);
  }
  return code;
}

if (import.meta.main) {
  const cmd = process.argv.slice(2);
  if (cmd[0] === "--") cmd.shift();
  if (!cmd.length) {
    console.error("usage: bun scripts/capped.ts <command...>   (PIAYN_TEST_MEM=24G: the cap; PIAYN_TEST_PEAK=1: print the peak)");
    process.exit(2);
  }
  process.exit(await runPlan(cappedCommand(cmd)));
}
