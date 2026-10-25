// What the remote helper does differently per OS (Stage 3.9d, 3.9d2; D163, D168; the wiki's SSH remote projects design
// §6.9): how a command's processes are killed, how a process's start time is read (the pidfile's and the reaper's
// guard against a reused PID), where the login environment comes from, and whether the account is an administrator
// (Windows: the key for `authorize` goes elsewhere). Bundled into the helper (node built-ins only). The adapters run
// their OS programs through an injected runner, so tests on Linux drive the macOS and Windows adapters with fakes.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

/** Runs a program (no shell), answers its exit status and stdout. */
export type OsRun = (file: string, args: string[]) => { status: number | null; stdout: string };
const realRun: OsRun = (file, args) => {
  const r = spawnSync(file, args, { encoding: "utf8", timeout: 5000, windowsHide: true });
  return { status: r.status, stdout: r.stdout ?? "" };
};

export type OsAdapter = {
  readonly name: "linux" | "darwin" | "windows";
  /** The process's start time as an opaque string, undefined when it is gone (or cannot be read). */
  startTime(pid: number): string | undefined;
  /** The process's group (posix); Windows has none and answers the pid itself (a tree root stands for its group). */
  groupOf(pid: number): number | undefined;
  /**
   * Kills a command and what it started: posix SIGKILLs the process group the command leads (spawned detached);
   * Windows kills the tree with taskkill /T /F, then whatever track() saw below it (children whose parent already
   * exited are no longer in the tree). Errors (already gone) are ignored.
   */
  killTree(pid: number): void;
  /** Windows: collects the command's descendants every second until the returned stop (posix: nothing to do). */
  track(pid: number): () => void;
  /** login: the login shell's environment (env-dump); process: the helper's own (Windows: sshd gives the user's). */
  readonly envSource: "login" | "process";
  /** Windows: the account is in Administrators (sshd then reads administrators_authorized_keys). */
  isAdmin(): boolean;
};

function procStat(pid: number): string[] | undefined {
  try {
    const s = readFileSync(`/proc/${pid}/stat`, "utf8");
    return s.slice(s.lastIndexOf(")") + 2).split(" ");
  } catch { return undefined; }
}
const killGroup = (pgid: number) => { if (pgid > 1) { try { process.kill(-pgid, "SIGKILL"); } catch { /* gone */ } } };
const none = () => () => {};

export const LINUX: OsAdapter = {
  name: "linux",
  // field 22 of /proc/<pid>/stat (starttime, clock ticks since boot): 19 after the command's closing parenthesis
  startTime: (pid) => procStat(pid)?.[19],
  groupOf: (pid) => { const f = procStat(pid); return f ? Number(f[2]) : undefined; },
  killTree: killGroup,
  track: none,
  envSource: "login",
  isAdmin: () => false,
};

/** macOS has no /proc: ps(1) answers (lstart: the start time to the second, which with the PID is unique enough). */
export function darwinAdapter(run: OsRun = realRun): OsAdapter {
  const ps = (field: string, pid: number) => { const r = run("/bin/ps", ["-o", `${field}=`, "-p", String(pid)]); return r.status === 0 ? r.stdout.trim() : ""; };
  return {
    name: "darwin",
    startTime: (pid) => ps("lstart", pid) || undefined,
    groupOf: (pid) => { const n = Number(ps("pgid", pid)); return Number.isInteger(n) && n > 0 ? n : undefined; },
    killTree: killGroup,
    track: none,
    envSource: "login",
    isAdmin: () => false,
  };
}

/**
 * Windows: no process groups and no Job Object from node, so a tree kill is taskkill /T /F while the root lives plus a
 * list of descendants gathered every second (Win32_Process ParentProcessId) for the ones a dead parent orphaned. No
 * guarantee (T18: a process that starts and detaches between two looks survives).
 */
export function windowsAdapter(run: OsRun = realRun, root = process.env.SystemRoot || "C:\\Windows", trackMs = 1000): OsAdapter {
  const ps = (script: string) => run(`${root}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script]);
  const seen = new Map<number, Set<number>>();
  const children = (): Map<number, number[]> => {
    const r = ps("Get-CimInstance Win32_Process | ForEach-Object { \"$($_.ProcessId) $($_.ParentProcessId)\" }");
    const m = new Map<number, number[]>();
    if (r.status !== 0) return m;
    for (const line of r.stdout.split(/\r?\n/)) {
      const [a, b] = line.trim().split(" ").map(Number);
      if (!Number.isInteger(a) || !Number.isInteger(b)) continue;
      m.set(b!, [...(m.get(b!) ?? []), a!]);
    }
    return m;
  };
  const below = (pid: number, m: Map<number, number[]>, out = new Set<number>()) => {
    for (const c of m.get(pid) ?? []) if (!out.has(c) && c !== pid) { out.add(c); below(c, m, out); }
    return out;
  };
  const taskkill = (pid: number, tree: boolean) => run(`${root}\\System32\\taskkill.exe`, [...(tree ? ["/T"] : []), "/F", "/PID", String(pid)]);
  return {
    name: "windows",
    startTime: (pid) => {
      const r = ps(`(Get-CimInstance Win32_Process -Filter "ProcessId=${Math.floor(pid)}").CreationDate.ToString('o')`);
      const t = r.status === 0 ? r.stdout.trim() : "";
      return t || undefined;
    },
    groupOf: (pid) => pid,
    killTree: (pid) => {
      taskkill(pid, true);
      for (const d of seen.get(pid) ?? []) taskkill(d, false);
    },
    track: (pid) => {
      const set = new Set<number>();
      seen.set(pid, set);
      const t = setInterval(() => { for (const d of below(pid, children())) set.add(d); }, trackMs);
      (t as any).unref?.();
      return () => { clearInterval(t); setTimeout(() => seen.delete(pid), 5000).unref?.(); };
    },
    envSource: "process",
    // the well-known SID of BUILTIN\Administrators in the account's token
    isAdmin: () => { const r = run(`${root}\\System32\\whoami.exe`, ["/groups"]); return r.status === 0 && /\bS-1-5-32-544\b/.test(r.stdout); },
  };
}

/** The adapter of the OS the helper runs on. */
export function hostAdapter(platform: string = process.platform): OsAdapter {
  if (platform === "linux") return LINUX;
  if (platform === "darwin") return darwinAdapter();
  if (platform === "win32") return windowsAdapter();
  throw new Error(`unsupported OS: ${platform}`);
}
