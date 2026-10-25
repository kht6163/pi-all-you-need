// What the remote helper does differently per OS (Stage 3.9d, D163; the wiki's SSH remote projects design §6.9): how a
// command's processes are killed, how a process's start time is read (the pidfile's and the reaper's guard against a
// reused PID), and where the login environment comes from. Bundled into the helper (node built-ins only); the
// interface is what the run and reap modes use, so a fake adapter can stand in for an OS this machine is not.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

export type OsAdapter = {
  readonly name: "linux" | "darwin" | "windows";
  /** The process's start time as an opaque string, undefined when it is gone (or cannot be read). */
  startTime(pid: number): string | undefined;
  /** The process's group (posix), undefined when it is gone; Windows has none. */
  groupOf(pid: number): number | undefined;
  /**
   * Kills a command and what it started: posix SIGKILLs the process group the command leads (spawned detached);
   * errors (already gone) are ignored. Called while the group may still have members after its leader exited.
   */
  killTree(pid: number): void;
  /** login: the login shell's environment (env-dump); process: the helper's own (Windows: sshd gives the user's). */
  readonly envSource: "login" | "process";
};

function procStat(pid: number): string[] | undefined {
  try {
    const s = readFileSync(`/proc/${pid}/stat`, "utf8");
    return s.slice(s.lastIndexOf(")") + 2).split(" ");
  } catch { return undefined; }
}

const killGroup = (pgid: number) => { if (pgid > 1) { try { process.kill(-pgid, "SIGKILL"); } catch { /* gone */ } } };

export const LINUX: OsAdapter = {
  name: "linux",
  // field 22 of /proc/<pid>/stat (starttime, clock ticks since boot): 19 after the command's closing parenthesis
  startTime: (pid) => procStat(pid)?.[19],
  groupOf: (pid) => { const f = procStat(pid); return f ? Number(f[2]) : undefined; },
  killTree: killGroup,
  envSource: "login",
};

/** macOS has no /proc: ps(1) answers (lstart: the start time to the second, which with the PID is unique enough). */
export const DARWIN: OsAdapter = {
  name: "darwin",
  startTime: (pid) => {
    const r = spawnSync("/bin/ps", ["-o", "lstart=", "-p", String(pid)], { encoding: "utf8", timeout: 5000 });
    const t = r.status === 0 ? r.stdout.trim() : "";
    return t || undefined;
  },
  groupOf: (pid) => {
    const r = spawnSync("/bin/ps", ["-o", "pgid=", "-p", String(pid)], { encoding: "utf8", timeout: 5000 });
    const n = r.status === 0 ? Number(r.stdout.trim()) : NaN;
    return Number.isInteger(n) && n > 0 ? n : undefined;
  },
  killTree: killGroup,
  envSource: "login",
};

/** The adapter of the OS the helper runs on (Windows: Stage 3.9d2). */
export function hostAdapter(platform: string = process.platform): OsAdapter {
  if (platform === "linux") return LINUX;
  if (platform === "darwin") return DARWIN;
  throw new Error(`unsupported OS: ${platform}`);
}
