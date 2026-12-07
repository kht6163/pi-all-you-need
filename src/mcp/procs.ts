/**
 * MCP's host processes (Stage 3.7c, D137; docs/mcp-design.md §3.2, §3.4): the run records (data/run/mcp/runs/<nonce>.json,
 * written before the spawn), the process-group files (data/run/pgids/mcp-<pid>, src/reap.ts's "pid pgid start" format:
 * the boot reap and the 60 s prune in src/server.ts read them too), a group kill that first checks the leader is still
 * the recorded process, and the nonce sweep: every process of this uid whose environment carries
 * PIAYN_MCP_RUN=<nonce> (a server's descendants that left its group with setsid) is killed. (Stage 10.5e, D515) The
 * sweep reads ps' environment output (Linux `e`, macOS `-E`), asynchronously, the same on both; the
 * lifeline sweeps the recorded runs' nonces too when the server dies (src/reap.ts mcpRunMarks). macOS hides a hardened
 * program's environment (nvm's node, /bin/*): there the pidfile's group and the lifeline's .seen catch it.
 *
 * reapLeftovers (boot) trusts no record: a forged run file names a nonce, and only processes that carry that nonce in
 * their own environment (this uid) are killed. Docker containers: src/mcp/install.ts reapContainers (Stage 3.7d).
 * Nothing here imports src/server.ts or src/agent.ts.
 */
import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { writeFileAtomic } from "../home.ts";
import { hostOs, psBin, type Os } from "../platform/index.ts";
import { groupOrphaned, MCP_MARK, ownPgid, procStat as reapProcStat, sameStart } from "../reap.ts";
import { endTreeAsync, parsePsMarked, parsePsTable, PS_ENV } from "../ssh/remote-tree.ts";
import type { McpPaths } from "./host.ts";

/** A run's nonce: 16 random bytes, hex. */
export const newNonce = () => randomBytes(16).toString("hex");
export const NONCE = /^[0-9a-f]{32}$/;

export type RunRecord = { id: string; createdAt: number; pid?: number; start?: string; container?: string };
const runFile = (mp: McpPaths, nonce: string) => join(mp.runs, `${nonce}.json`);
/** Writes (or rewrites) a run record, 600. The first write comes before the spawn. */
export function writeRun(mp: McpPaths, nonce: string, rec: RunRecord): void {
  writeFileAtomic(runFile(mp, nonce), `${JSON.stringify(rec)}\n`);
}
export function removeRun(mp: McpPaths, nonce: string): void {
  rmSync(runFile(mp, nonce), { force: true });
}
const pgidFile = (mp: McpPaths, pid: number) => join(mp.pgids, `mcp-${pid}`);
/** data/run/pgids/mcp-<pid>: "pid pgid start" (the format src/reap.ts reapProcessGroups reads). */
export function writePgid(mp: McpPaths, pid: number, pgid: number, start: string): void {
  writeFileSync(pgidFile(mp, pid), `${pid} ${pgid} ${start}\n`, { mode: 0o600 });
}
export function removePgid(mp: McpPaths, pid: number): void {
  rmSync(pgidFile(mp, pid), { force: true });
}

/**
 * A process's group and start time (undefined: gone). (Stage 10.5b, D512) From ps, not procfs: src/reap.ts
 * procStat, the start as the seconds of its lstart — one word, so the "pid pgid start" files read as before; the boot
 * reap names a pgid file's process by its mtime (src/platform/proc.ts samePidfile), whatever its start says.
 * A synchronous ps (20-50 ms of a stalled event loop): tests and leaderIs's no-handle path only.
 */
export const procStat = (pid: number) => reapProcStat(pid);
/**
 * Whether the group's leader is still the recorded process (its pid leads the group and started when recorded: the same
 * start, or one src/reap.ts spawnStart took at its spawn — sameStart). A synchronous ps: for a caller with no handle on
 * the process (the SSH masters' until 10.5g); MCP's killGroup calls give theirs and ask no ps.
 */
export function leaderIs(pgid: number, start: string): boolean {
  const s = procStat(pgid);
  if (!s || s.pgid !== pgid || !sameStart(start, s.start)) return false;
  const own = ownPgid();
  return own !== undefined && pgid !== own;
}
/** What killGroup needs of a process this one spawned: whether it was reaped (Bun's Subprocess). */
export type Spawned = { exitCode: number | null; signalCode: unknown };
/**
 * Signals a process group, only while it is still the recorded process's (True when the signal went). (Stage 10.5e,
 * FX5) With `proc`, the leader this process spawned detached, no ps is asked: not reaped yet, its PID and group are
 * still ours; reaped, the group's members only while no process holds the leader's PID (src/reap.ts groupOrphaned: a
 * group id is not reused while it has a member) — a PID taken again is never signalled. Without it (leaderIs): a
 * synchronous ps. A leader gone and its group empty or its PID reused: nothing is sent; the nonce sweep catches the rest.
 */
export function killGroup(pgid: number, start: string, signal: NodeJS.Signals, proc?: Spawned): boolean {
  if (proc) {
    if (!(pgid > 1)) return false;
    const reaped = proc.exitCode !== null || proc.signalCode !== null;
    if (reaped && !groupOrphaned(pgid)) return false;
  } else if (!leaderIs(pgid, start)) return false;
  try { process.kill(-pgid, signal); return true; } catch { return false; }
}

/** How ps is run here: asynchronously (tests give a fake; `ps` null: none). */
export type PsAsync = { run?: (file: string, args: readonly string[]) => Promise<{ status: number | null; stdout: string }>; ps?: string | null; os?: Os };
const PS_TIMEOUT_MS = 5000;
const psSpawn = async (file: string, args: readonly string[]) => {
  const p = Bun.spawn([file, ...args], { stdin: "ignore", stdout: "pipe", stderr: "ignore", env: { ...PS_ENV, PATH: "/usr/bin:/bin" }, timeout: PS_TIMEOUT_MS });
  const [stdout, status] = await Promise.all([new Response(p.stdout).text(), p.exited]);
  return { status, stdout };
};
/** ps' output for `args` without blocking the event loop, undefined when it cannot be had. */
async function psOut(args: readonly string[], o: PsAsync): Promise<string | undefined> {
  const bin = o.ps === undefined ? psBin() : o.ps ?? undefined;
  if (!bin) return undefined;
  try { const r = await (o.run ?? psSpawn)(bin, args); return r.status === 0 ? r.stdout : undefined; } catch { return undefined; }
}
/**
 * Ends every process of this uid (but this one, its ancestors and its group) whose environment carries
 * PIAYN_MCP_RUN=<one of nonces>, and what is below it: src/ssh/remote-tree.ts endTreeAsync over ps run asynchronously
 * (Stage 10.5e, FX5: an MCP server's stop and an install's end are on request paths — no synchronous ps) — the table
 * (`-A -o pid=,ppid=,pgid=,uid=,lstart=`) and the environment output (Linux `e`, macOS `-E`), what is found stopped and
 * looked for again until nothing new, then killed while still itself. Returns the PIDs SIGKILLed, each once (Stage
 * 10.3x: a process killed but not dead yet is not counted twice). `o`: ps (tests: a fake), the signal.
 */
export async function sweepByNonce(nonces: Iterable<string>, o: PsAsync & { signal?: (pid: number, sig: NodeJS.Signals) => void } = {}): Promise<number[]> {
  const killed = new Set<number>();
  const send = o.signal ?? ((pid: number, sig: NodeJS.Signals) => { try { process.kill(pid, sig); } catch {} });
  const signal = (pid: number, sig: NodeJS.Signals) => { if (sig === "SIGKILL" && pid > 0) killed.add(pid); send(pid, sig); };
  const uid = process.getuid?.();
  const darwin = (o.os ?? hostOs()) === "darwin";
  const tree = {
    table: async () => { const out = await psOut(["-A", "-o", "pid=,ppid=,pgid=,uid=,lstart="], o); const t = out === undefined ? undefined : parsePsTable(out); return t?.size ? t : undefined; },
    marked: async (nonce: string) => {
      if (uid === undefined) return [];
      const out = await psOut(darwin ? ["-A", "-E", "-ww", "-o", "pid=,uid=,command="] : ["-A", "-ww", "-o", "pid=,uid=,args=", "e"], o);
      return out === undefined ? [] : parsePsMarked(out, nonce, uid, MCP_MARK).filter((p) => p !== process.pid);
    },
  };
  for (const n of new Set(nonces)) if (NONCE.test(n)) await endTreeAsync(tree, { nonce: n, signal });
  return [...killed];
}
/**
 * Boot (src/server.ts, after reapProcessGroups; whether MCP is on or not): every run record's nonce is swept, then the
 * records go. Returns how many processes were killed, and (Stage 3.7d) the container names the records gave — data
 * for the docker reap, which checks each name's form and its label before removing anything.
 */
export async function reapRuns(mp: McpPaths): Promise<{ killed: number; records: number; containers: string[] }> {
  let names: string[] = [];
  try { names = readdirSync(mp.runs); } catch { return { killed: 0, records: 0, containers: [] }; }
  const nonces = names.filter((n) => /^[0-9a-f]{32}\.json$/.test(n)).map((n) => n.slice(0, 32));
  const containers: string[] = [];
  for (const n of nonces) {
    try {
      const r = JSON.parse(readFileSync(join(mp.runs, `${n}.json`), "utf8").slice(0, 4096));
      if (typeof r?.container === "string" && r.container.length <= 128) containers.push(r.container);
    } catch {}
  }
  const killed = (await sweepByNonce(nonces)).length;
  for (const n of names) rmSync(join(mp.runs, n), { force: true });
  return { killed, records: nonces.length, containers };
}
