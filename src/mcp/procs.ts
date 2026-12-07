/**
 * MCP's host processes (Stage 3.7c, D137; docs/mcp-design.md §3.2, §3.4): the run records (data/run/mcp/runs/<nonce>.json,
 * written before the spawn), the process-group files (data/run/pgids/mcp-<pid>, src/reap.ts's "pid pgid start" format:
 * the boot reap and the 60 s prune in src/server.ts read them too), a group kill that first checks the leader is still
 * the recorded process, and the nonce sweep: every process of this uid whose environment carries
 * PIAYN_MCP_RUN=<nonce> (a server's descendants that left its group with setsid) is killed.
 *
 * reapLeftovers (boot) trusts no record: a forged run file names a nonce, and only processes that carry that nonce in
 * their own environment (this uid) are killed. Docker containers: src/mcp/install.ts reapContainers (Stage 3.7d).
 * Nothing here imports src/server.ts or src/agent.ts.
 */
import { randomBytes } from "node:crypto";
import { closeSync, openSync, readdirSync, readFileSync, readSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { writeFileAtomic } from "../home.ts";
import { ownPgid, procStat as reapProcStat, sameStart } from "../reap.ts";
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
 * A process's group and start time (undefined: gone). (Stage 10.5b, D512) From ps, not /proc/<pid>/stat: src/reap.ts
 * procStat, the start as the seconds of its lstart — one word, so the "pid pgid start" files read as before; the boot
 * reap names a pgid file's process by its mtime (src/platform/proc.ts samePidfile), whatever its start says.
 */
export const procStat = (pid: number) => reapProcStat(pid);
/**
 * Whether the group's leader is still the recorded process (its pid leads the group and started when recorded: the same
 * start, or one src/reap.ts spawnStart took at its spawn — sameStart).
 */
export function leaderIs(pgid: number, start: string): boolean {
  const s = procStat(pgid);
  if (!s || s.pgid !== pgid || !sameStart(start, s.start)) return false;
  const own = ownPgid();
  return own !== undefined && pgid !== own;
}
/**
 * Signals a process group, only while its leader is the recorded process (a leader gone means the group id may be
 * reused: then nothing is sent and the nonce sweep catches what is left). True when the signal went.
 */
export function killGroup(pgid: number, start: string, signal: NodeJS.Signals): boolean {
  if (!leaderIs(pgid, start)) return false;
  try { process.kill(-pgid, signal); return true; } catch { return false; }
}

const ENVIRON_MAX = 256 * 1024;
/** The first ENVIRON_MAX bytes of /proc/<pid>/environ (undefined: unreadable). */
function environ(pid: number): Buffer | undefined {
  let fd: number | undefined;
  try {
    fd = openSync(`/proc/${pid}/environ`, "r");
    const buf = Buffer.alloc(ENVIRON_MAX);
    let n = 0;
    for (let r = 1; r > 0 && n < ENVIRON_MAX; n += r) r = readSync(fd, buf, n, ENVIRON_MAX - n, null);
    return buf.subarray(0, n);
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) { try { closeSync(fd); } catch {} }
  }
}
/** Whether an environment block holds NAME=value as one whole entry. */
const hasEntry = (env: Buffer, entry: Buffer): boolean => {
  for (let i = env.indexOf(entry); i >= 0; i = env.indexOf(entry, i + 1)) if (i === 0 || env[i - 1] === 0) return true;
  return false;
};
/**
 * Kills (SIGKILL) every process of this uid (but this one) whose environment carries PIAYN_MCP_RUN=<one of nonces>,
 * up to `passes` times (a process may fork between two reads); stops after a pass that finds none. Returns the pids.
 * (Stage 10.3x) A process a pass signalled is not signalled or counted again (same pid and start time): a SIGKILL takes
 * effect when the process next runs, so under load it may still be in /proc, its environment readable, at the next
 * pass (reapRuns said killed 2 for one process). `kill`: the signal (a test leaves it pending).
 */
export function sweepByNonce(nonces: Iterable<string>, passes = 3, kill: (pid: number) => void = (pid) => process.kill(pid, "SIGKILL")): number[] {
  const marks = [...new Set(nonces)].filter((n) => NONCE.test(n)).map((n) => Buffer.from(`PIAYN_MCP_RUN=${n}\0`));
  if (!marks.length) return [];
  const uid = process.getuid?.();
  const killed: number[] = [];
  const sent = new Map<number, string | undefined>(); // pid -> its start time when signalled
  for (let pass = 0; pass < passes; pass++) {
    let found = 0;
    let names: string[] = [];
    try { names = readdirSync("/proc"); } catch { return killed; }
    for (const name of names) {
      if (!/^[0-9]+$/.test(name)) continue;
      const pid = Number(name);
      if (pid === process.pid) continue;
      if (sent.has(pid) && procStat(pid)?.start === sent.get(pid)) continue;
      try { if (uid !== undefined && statSync(`/proc/${name}`).uid !== uid) continue; } catch { continue; }
      const env = environ(pid);
      if (!env || !marks.some((m) => hasEntry(env, m))) continue;
      const start = procStat(pid)?.start;
      try { kill(pid); found++; killed.push(pid); sent.set(pid, start); } catch {}
    }
    if (!found) break;
  }
  return killed;
}
/**
 * Boot (src/server.ts, after reapProcessGroups; whether MCP is on or not): every run record's nonce is swept, then the
 * records go. Returns how many processes were killed, and (Stage 3.7d) the container names the records gave — data
 * for the docker reap, which checks each name's form and its label before removing anything.
 */
export function reapRuns(mp: McpPaths): { killed: number; records: number; containers: string[] } {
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
  const killed = sweepByNonce(nonces).length;
  for (const n of names) rmSync(join(mp.runs, n), { force: true });
  return { killed, records: nonces.length, containers };
}
