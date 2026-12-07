/**
 * MCP's host processes (Stage 3.7c, D137; docs/mcp-design.md §3.2, §3.4): the run records (data/run/mcp/runs/<nonce>.json,
 * written before the spawn), the process-group files (data/run/pgids/mcp-<pid>, written by src/reap.ts trackPid: the
 * lifeline, the boot reap and the 60 s prune read them), a group kill from the spawn's handle (no ps), and the nonce sweep: every process of this uid whose environment carries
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
import { readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { writeFileAtomic } from "../home.ts";
import { hostOs, type Os } from "../platform/index.ts";
import { psAsync, psTableAsync, type PsAsyncOpts } from "../platform/proc.ts";
import { groupOrphaned, MCP_MARK } from "../reap.ts";
import { endTreeAsync, parsePsMarked } from "../ssh/remote-tree.ts";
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
/** What killGroup needs of a process this one spawned: whether it was reaped (Bun's Subprocess). */
export type Spawned = { exitCode: number | null; signalCode: unknown };
/**
 * Signals a process group, only while it is still the recorded process's (True when the signal went). (Stage 10.5e,
 * FX5) From `proc`, the leader this process spawned detached — no ps is asked: not reaped yet, its PID and group are
 * still ours; reaped, the group's members only while no process holds the leader's PID (src/reap.ts groupOrphaned: a
 * group id is not reused while it has a member) — a PID taken again is never signalled. A leader gone and its group
 * empty or its PID reused: nothing is sent; the nonce sweep catches the rest. (Stage 10.5d c2) The handle is required:
 * the synchronous ps path without it had no caller left; `start` (the run record's) is not consulted.
 */
export function killGroup(pgid: number, _start: string, signal: NodeJS.Signals, proc: Spawned): boolean {
  if (!(pgid > 1)) return false;
  const reaped = proc.exitCode !== null || proc.signalCode !== null;
  if (reaped && !groupOrphaned(pgid)) return false;
  try { process.kill(-pgid, signal); return true; } catch { return false; }
}

/**
 * Ends every process of this uid (but this one, its ancestors and its group) whose environment carries
 * PIAYN_MCP_RUN=<one of nonces>, and what is below it: src/ssh/remote-tree.ts endTreeAsync over src/platform/proc.ts
 * psTableAsync / psAsync (Stage 10.5e, FX5: an MCP server's stop and an install's end are on request paths — no synchronous ps) — the table
 * (`-A -o pid=,ppid=,pgid=,uid=,lstart=`) and the environment output (Linux `e`, macOS `-E`), what is found stopped and
 * looked for again until nothing new, then killed while still itself. Returns the PIDs SIGKILLed, each once (Stage
 * 10.3x: a process killed but not dead yet is not counted twice). `o`: ps (tests: a fake), the signal.
 */
export async function sweepByNonce(nonces: Iterable<string>, o: PsAsyncOpts & { os?: Os; signal?: (pid: number, sig: NodeJS.Signals) => void } = {}): Promise<number[]> {
  const killed = new Set<number>();
  const send = o.signal ?? ((pid: number, sig: NodeJS.Signals) => { try { process.kill(pid, sig); } catch {} });
  const signal = (pid: number, sig: NodeJS.Signals) => { if (sig === "SIGKILL" && pid > 0) killed.add(pid); send(pid, sig); };
  const uid = process.getuid?.();
  const darwin = (o.os ?? hostOs()) === "darwin";
  const tree = {
    table: async () => { const r = await psTableAsync(o); return "table" in r ? r.table : undefined; },
    marked: async (nonce: string) => {
      if (uid === undefined) return [];
      const r = await psAsync(darwin ? ["-A", "-E", "-ww", "-o", "pid=,uid=,command="] : ["-A", "-ww", "-o", "pid=,uid=,args=", "e"], o, 64 * 1024 * 1024);
      return "out" in r ? parsePsMarked(r.out, nonce, uid, MCP_MARK).filter((p) => p !== process.pid) : [];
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
