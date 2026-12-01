// The supervisor's net under systemd (Stage 6.4o, D350; D348: the server runs as a systemd user service, src/service.ts).
// Every process the server starts stays in the service's cgroup (a setsid daemon too); the unit's stop ends them all
// (Stage 6.5l, D354: KillMode=mixed, the supervisor reaps before it exits, systemd SIGKILLs the rest). When `serve
// --supervise` starts its server again inside the unit (exit 75: a restart from the web UI or SIGUSR2; a crash), or
// stops for good, what the old server left there is stopped first: every process of the cgroup (and
// of the cgroups below it) but the supervisor itself, SIGTERM, up to REAP_TERM_MS, then SIGKILL.
// Only when this process is certainly the unit's main process (serviceCgroup): systemd started this very process
// (INVOCATION_ID, SYSTEMD_EXEC_PID is its own pid, its parent is the service manager) and its cgroup is a piayn
// service's own (piayn.service, or piayn-<name>.service). In a tmux server's or a login session's scope the user's
// shells share the cgroup: nothing is ever stopped there, and outside a service the server's own reapers stay what
// they were (src/reap.ts). Each pid is checked against its /proc/<pid>/cgroup right before its signal (a pid that came
// round again in another cgroup is left alone). Nothing the server starts is meant to outlive it (background tasks,
// MCP, LSP, Chrome, push, SSH masters end with it or at its next start); a command added to the unit (ExecStartPost=)
// runs in the cgroup too and is stopped with the rest.
// A leaf module: node:fs and node:path only (the supervisor loads it, not the server's modules).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";

/** The units whose cgroup the supervisor may clean: `piayn service install`'s, and piayn-<name>.service (a check's). */
export const SERVICE_UNIT_RE = /^piayn(-[A-Za-z0-9_.-]+)?\.service$/;
export const CGROUP_ROOT = "/sys/fs/cgroup";
/** How long the leftovers get after SIGTERM before SIGKILL, and how long SIGKILL is repeated for new ones. */
export const REAP_TERM_MS = 3000;
export const REAP_KILL_MS = 2000;

export type ServiceCgroup = { unit: string; path: string; dir: string };
export type ReapResult = { termed: number; killed: number; left: number[] };

const read = (f: string) => { try { return readFileSync(f, "utf8"); } catch { return undefined; } };

/** The cgroup v2 path of /proc/<pid>/cgroup's text (its "0::" line), or undefined (v1 only, odd, a ".." in it). */
export function cgroupPath(text: string): string | undefined {
  for (const line of text.split("\n")) {
    if (!line.startsWith("0::")) continue;
    const p = line.slice(3).trim();
    return p.startsWith("/") && !p.split("/").includes("..") ? p : undefined;
  }
  return undefined;
}

/** What serviceCgroup reads (tests give their own): the environment, this pid, /proc/self/cgroup, the parent's comm, the mount. */
export type ServiceProbe = { env?: Record<string, string | undefined>; pid?: number; selfCgroup?: string; parentComm?: string; root?: string };

/**
 * This process's service cgroup when it is the main process of a piayn systemd service, else undefined. All of:
 * INVOCATION_ID (systemd sets it for what a unit runs) is a 128-bit id; SYSTEMD_EXEC_PID (systemd 248 and later: the pid
 * it started) is this process's own (a process that inherited both, a daemon a shell inside the unit started, has
 * another pid); the cgroup's last part is a piayn service (SERVICE_UNIT_RE: never a scope, a slice, tmux.service or
 * another unit); the parent process is the service manager ("systemd"); its cgroup.procs is there.
 */
export function serviceCgroup(p: ServiceProbe = {}): ServiceCgroup | undefined {
  const env = p.env ?? process.env;
  if (!/^[0-9a-f]{32}$/.test(env.INVOCATION_ID ?? "")) return undefined;
  if (env.SYSTEMD_EXEC_PID !== String(p.pid ?? process.pid)) return undefined;
  const path = cgroupPath(p.selfCgroup ?? read("/proc/self/cgroup") ?? "");
  if (!path) return undefined;
  const unit = basename(path);
  if (!SERVICE_UNIT_RE.test(unit)) return undefined;
  if ((p.parentComm ?? read(`/proc/${process.ppid}/comm`) ?? "").trim() !== "systemd") return undefined;
  const dir = join(p.root ?? CGROUP_ROOT, path);
  return existsSync(join(dir, "cgroup.procs")) ? { unit, path, dir } : undefined;
}

export type ReapOptions = {
  /** The process never stopped (the supervisor: process.pid). */
  self?: number;
  termMs?: number;
  killMs?: number;
  /** A pid's cgroup v2 path (tests give their own; default: /proc/<pid>/cgroup). */
  cgroupOf?: (pid: number) => string | undefined;
};

const cgroupOfPid = (pid: number) => cgroupPath(read(`/proc/${pid}/cgroup`) ?? "");
/** Alive and not a zombie (one that exited and waits for its parent is in no cgroup's way). */
function running(pid: number): boolean {
  const s = read(`/proc/${pid}/stat`);
  if (s === undefined) return false;
  const state = s.slice(s.lastIndexOf(")") + 2, s.lastIndexOf(")") + 3);
  return state !== "Z" && state !== "X" && state !== "";
}

/** The processes in c (its cgroup.procs and those below it) that may be stopped: not self, in c by their own /proc. */
export function cgroupMembers(c: ServiceCgroup, o: ReapOptions = {}): number[] {
  const self = o.self ?? process.pid, cgroupOf = o.cgroupOf ?? cgroupOfPid;
  const pids = new Set<number>();
  const walk = (dir: string, depth: number) => {
    for (const l of (read(join(dir, "cgroup.procs")) ?? "").split("\n")) { const pid = Number(l); if (l !== "" && Number.isSafeInteger(pid) && pid > 1) pids.add(pid); }
    if (depth >= 8) return;
    let subs: string[] = [];
    try { subs = readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); } catch {}
    for (const s of subs) walk(join(dir, s), depth + 1);
  };
  walk(c.dir, 0);
  const within = (p: string | undefined) => p !== undefined && (p === c.path || p.startsWith(`${c.path}/`));
  return [...pids].filter((pid) => pid !== self && pid !== process.ppid && within(cgroupOf(pid)) && running(pid));
}

/**
 * Stops what is left in the service's cgroup: SIGTERM to every member (and to any that appears meanwhile) until none
 * is left or termMs passed, then SIGKILL, repeated until none is left or killMs passed. Each round reads the members
 * again (cgroupMembers: each pid's own cgroup checked).
 */
export async function reapCgroup(c: ServiceCgroup, o: ReapOptions = {}): Promise<ReapResult> {
  const termMs = o.termMs ?? REAP_TERM_MS, killMs = o.killMs ?? REAP_KILL_MS;
  const termed = new Set<number>(), killed = new Set<number>();
  let now = cgroupMembers(c, o);
  for (const [sig, ms, done] of [["SIGTERM", termMs, termed], ["SIGKILL", killMs, killed]] as const) {
    const until = Date.now() + ms;
    while (now.length && Date.now() < until) {
      for (const pid of now) {
        if (sig === "SIGTERM" && done.has(pid)) continue;
        try { process.kill(pid, sig); done.add(pid); } catch {}
      }
      await Bun.sleep(50);
      now = cgroupMembers(c, o);
    }
  }
  return { termed: termed.size, killed: killed.size, left: now };
}
