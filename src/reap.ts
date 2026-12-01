// The reapers (Stage 6.3m, D348: moved out of src/sandbox.ts, gone since Stage 6.4e, D351): the process groups recorded as "pid pgid starttime" files (MCP's and the host launches'; reapProcessGroups)
// and the local projects' sessions (src/host-shell.ts hostShellScript; reapHostSessions), a process's start time
// (src/lock.ts) and whether a group still has members (a killed leader's group signal, src/project-runner.ts).
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

function procStat(pid: number): { pgid: number; start: string } | undefined {
  try {
    const s = readFileSync(`/proc/${pid}/stat`, "utf8");
    const f = s.slice(s.lastIndexOf(")") + 2).split(" ");
    return { pgid: Number(f[2]), start: f[19] };
  } catch {
    return undefined;
  }
}
export const processStartTime = (pid: number) => procStat(pid)?.start;

/**
 * Kill the process groups recorded in pgidDir (MCP's, host-launch.ts's; an older version's sandboxes). With
 * onlyDead=true, only prune pidfiles of processes that are gone. A group is killed only if its leader is alive with the
 * recorded pgid and start time.
 */
export function reapProcessGroups(pgidDir: string, onlyDead = false): { killed: number[]; pruned: number } {
  const killed: number[] = [];
  let pruned = 0;
  if (!existsSync(pgidDir)) return { killed, pruned };
  for (const name of readdirSync(pgidDir)) {
    const file = join(pgidDir, name);
    let content = "";
    try { content = readFileSync(file, "utf8"); } catch { continue; }
    const [pid, pgid, start] = content.trim().split(" ");
    const live = procStat(Number(pid));
    // Only a group whose leader is the recorded PID, with the recorded start time, and never our own group.
    const same = live !== undefined && pgid === pid && String(live.pgid) === pgid && live.start === start && Number(pgid) !== procStat(process.pid)?.pgid;
    if (same && onlyDead) continue;
    if (same) {
      try { process.kill(-Number(pgid), "SIGKILL"); killed.push(Number(pgid)); } catch {}
    }
    rmSync(file, { force: true });
    pruned++;
  }
  // (Stage 4.7c) the host-mode projects' sessions
  const h = reapHostSessions(join(pgidDir, "host"), { onlyDead });
  return { killed: [...killed, ...h.killed], pruned: pruned + h.pruned };
}

/** Every process's pid, process group, session and start time (one /proc scan; a process gone meanwhile is skipped). */
function procTable(): { pid: number; pgrp: number; sid: number; start: number }[] {
  const out: { pid: number; pgrp: number; sid: number; start: number }[] = [];
  let names: string[] = [];
  try { names = readdirSync("/proc"); } catch { return out; }
  for (const n of names) {
    if (!/^\d+$/.test(n)) continue;
    try {
      const s = readFileSync(`/proc/${n}/stat`, "utf8");
      const f = s.slice(s.lastIndexOf(")") + 2).split(" ");
      out.push({ pid: Number(n), pgrp: Number(f[2]), sid: Number(f[3]), start: Number(f[19]) });
    } catch {}
  }
  return out;
}
/** Whether a process other than `pgid` itself is in process group `pgid` (a killed leader's group signal is safe then). */
export function groupHasMembers(pgid: number): boolean {
  return procTable().some((p) => p.pgrp === pgid && p.pid !== pgid);
}

/**
 * The host-mode projects' sessions (Stage 4.7c, hostShellScript): `root` holds one folder per project (or is that
 * folder with `one`), each with "pid pgid starttime" files. A session's processes are those whose session id is the
 * recorded pid: the leader when it is alive with the recorded start time, and every other one that started at or after
 * it (a session id cannot be taken by a new process while one of its members lives). A leader alive with another start
 * time is another process (the pid came round again): nothing is killed. Never this server's own session or group.
 * onlyDead (the periodic prune): a file stays while its session has a process (so a later start can still reap it).
 */
export function reapHostSessions(root: string, o: { onlyDead?: boolean; one?: boolean } = {}): { killed: number[]; pruned: number } {
  const killed: number[] = [];
  let pruned = 0;
  if (!existsSync(root)) return { killed, pruned };
  let dirs: string[];
  try { dirs = o.one ? [root] : readdirSync(root).map((d) => join(root, d)); } catch { return { killed, pruned }; }
  let table: ReturnType<typeof procTable> | undefined;
  const self = procStat(process.pid);
  let selfSid = -1;
  try { const s = readFileSync("/proc/self/stat", "utf8"); selfSid = Number(s.slice(s.lastIndexOf(")") + 2).split(" ")[3]); } catch {}
  for (const dir of dirs) {
    let names: string[];
    try { names = readdirSync(dir); } catch { continue; }
    for (const name of names) {
      const file = join(dir, name);
      let content = "";
      try { content = readFileSync(file, "utf8"); } catch { continue; }
      const [pidS, , startS] = content.trim().split(" ");
      const pid = Number(pidS), start = Number(startS);
      if (!Number.isSafeInteger(pid) || pid <= 1 || !Number.isFinite(start)) { rmSync(file, { force: true }); pruned++; continue; }
      table ??= procTable();
      const leader = table.find((p) => p.pid === pid);
      const reused = leader !== undefined && leader.start !== start;
      const members = reused ? [] : table.filter((p) => p.sid === pid && p.start >= start && p.sid !== selfSid && p.pgrp !== self?.pgid && p.pid !== process.pid);
      if (o.onlyDead && members.length) continue;
      if (!o.onlyDead) for (const m of members) { try { process.kill(m.pid, "SIGKILL"); killed.push(m.pid); } catch {} }
      rmSync(file, { force: true });
      pruned++;
    }
  }
  return { killed, pruned };
}
