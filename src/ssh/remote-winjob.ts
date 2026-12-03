// The job object of an MCP server on a Windows SSH host (Stage 7.6h, D401; the owner's decision 2026-12-03: whatever
// the host's OS). Bundled into the helper (node built-ins only); its mcp mode (src/ssh/remote-mcp.ts runMcp) uses it.
// Windows has no process groups and node no Job Object API, so the helper starts a keeper first: Windows PowerShell
// (%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe, as the run mode's adapter, src/ssh/remote-os.ts; no
// profile; its folder System32; Windows PowerShell's own modules only) running one fixed script (-EncodedCommand:
// nothing of a run in it — the helper's PID comes on its stdin) that compiles a few kernel32 calls (Add-Type; it says
// `compiled`, or `nojob compile` in a Constrained Language Mode) and:
// - join <pid>: makes a job with KILL_ON_JOB_CLOSE and puts the helper in it, before the server is spawned — so the
//   server and everything below it are born in the job (no window between a spawn and its assignment, no orphan that
//   left a tree between two looks: T18 and the run mode's D374 tracker are not needed). A process may not leave it
//   (CREATE_BREAKAWAY_FROM_JOB needs BREAKAWAY_OK on the innermost job: MS Learn "Nested Jobs"). Answers `ready job`, or
//   `ready nojob <why>` (compile: Add-Type refused — a Constrained Language Mode; create-/limit-/open-/assign-<win32
//   error>) — then the helper ends the server as the run mode does (no job: track and killTree, D374).
// - start <pid>: `start <pid> <time>`, the process's CreationDate as the run mode's startTime prints it
//   (.ToString('o'): the pidfile's), `-` when not known (a WMI query within 5 s); the PID in the answer, so a late one is
//   told from the next.
// - end: no process may start in the job from now on (ActiveProcessLimit 1: the helper's own count; the place of
//   posix's SIGSTOP, src/ssh/remote-tree.ts endTree), then every process of the job but the helper ended — each by a
//   handle opened on its PID and checked to be in the job (IsProcessInJob: a PID reused meanwhile is another process,
//   never ended) — until none is left (at most 8 passes); answers how many.
// - its stdin's end: it exits, its job handle closes, and Windows ends every process still in the job (KILL_ON_JOB_CLOSE)
//   — the helper too. So the helper never closes it while it runs: at its own exit (after the `x` frame is written; a
//   protocol fault; its stdout gone) it kills the keeper (drop), whose handle closes; a helper that dies without one
//   (sshd ends it, a kill) ends the job by the keeper's stdin's end, and a keeper that dies ends the helper (the channel
//   then reads as closed: nothing is left running).
// Not contained (documented): what another service starts for the server (a scheduled task, a WMI Win32_Process.Create,
// a COM out-of-process server, runas through the Secondary Logon service, an elevation through UAC), what runs in a VM
// (WSL, Docker Desktop's containers), the work a single-instance program hands to an instance already running outside
// the job (a browser, an editor) — none of them are its children. A console control event a process of the job sends
// to every process of the console (CTRL_C to group 0) reaches the keeper too: it stops, and the job with it.
import { spawn, type ChildProcess } from "node:child_process";

/** The keeper's script (fixed; see the module comment). */
export const WIN_KEEPER_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  "$ProgressPreference = 'SilentlyContinue'",
  "$o = [Console]::Out",
  "$i = [Console]::In",
  "function Say([string]$s) { $o.WriteLine($s); $o.Flush() }",
  "$src = @'",
  "using System;",
  "using System.Collections.Generic;",
  "using System.Runtime.InteropServices;",
  "public static class PiaynJob {",
  "  [StructLayout(LayoutKind.Sequential)] struct Basic { public long UserTime; public long JobTime; public uint LimitFlags; public UIntPtr MinWorkingSet; public UIntPtr MaxWorkingSet; public uint ActiveProcessLimit; public UIntPtr Affinity; public uint PriorityClass; public uint SchedulingClass; }",
  "  [StructLayout(LayoutKind.Sequential)] struct Io { public ulong A, B, C, D, E, F; }",
  "  [StructLayout(LayoutKind.Sequential)] struct Extended { public Basic Basic; public Io Io; public UIntPtr ProcessMemory, JobMemory, PeakProcessMemory, PeakJobMemory; }",
  "  [DllImport(\"kernel32.dll\", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr CreateJobObjectW(IntPtr attributes, string name);",
  "  [DllImport(\"kernel32.dll\", SetLastError = true)] static extern bool SetInformationJobObject(IntPtr job, int infoClass, ref Extended info, int size);",
  "  [DllImport(\"kernel32.dll\", SetLastError = true)] static extern bool QueryInformationJobObject(IntPtr job, int infoClass, IntPtr info, int size, IntPtr returned);",
  "  [DllImport(\"kernel32.dll\", SetLastError = true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);",
  "  [DllImport(\"kernel32.dll\", SetLastError = true)] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);",
  "  [DllImport(\"kernel32.dll\", SetLastError = true)] static extern bool IsProcessInJob(IntPtr process, IntPtr job, out bool result);",
  "  [DllImport(\"kernel32.dll\", SetLastError = true)] static extern bool TerminateProcess(IntPtr process, uint code);",
  "  [DllImport(\"kernel32.dll\", SetLastError = true)] static extern uint WaitForSingleObject(IntPtr handle, uint ms);",
  "  [DllImport(\"kernel32.dll\", SetLastError = true)] static extern bool CloseHandle(IntPtr handle);",
  "  const uint TERMINATE = 0x0001, SET_QUOTA = 0x0100, QUERY_LIMITED = 0x1000, SYNCHRONIZE = 0x00100000;",
  "  const uint KILL_ON_JOB_CLOSE = 0x2000, ACTIVE_PROCESS = 0x0008;",
  "  const int EXTENDED_LIMITS = 9, PROCESS_ID_LIST = 3, ERROR_MORE_DATA = 234;",
  "  static IntPtr job = IntPtr.Zero;",
  "  static uint helper;",
  "  static bool Limit(uint flags, uint active) {",
  "    Extended e = new Extended();",
  "    e.Basic.LimitFlags = flags;",
  "    e.Basic.ActiveProcessLimit = active;",
  "    return SetInformationJobObject(job, EXTENDED_LIMITS, ref e, Marshal.SizeOf(typeof(Extended)));",
  "  }",
  "  public static string Join(uint pid) {",
  "    job = CreateJobObjectW(IntPtr.Zero, null);",
  "    if (job == IntPtr.Zero) return \"create-\" + Marshal.GetLastWin32Error();",
  "    if (!Limit(KILL_ON_JOB_CLOSE, 0)) return \"limit-\" + Marshal.GetLastWin32Error();",
  "    IntPtr h = OpenProcess(SET_QUOTA | TERMINATE, false, pid);",
  "    if (h == IntPtr.Zero) return \"open-\" + Marshal.GetLastWin32Error();",
  "    try { if (!AssignProcessToJobObject(job, h)) return \"assign-\" + Marshal.GetLastWin32Error(); } finally { CloseHandle(h); }",
  "    helper = pid;",
  "    return null;",
  "  }",
  "  static uint[] Pids() {",
  "    int n = 256;",
  "    for (int round = 0; round < 8; round++) {",
  "      int size = 8 + IntPtr.Size * n;",
  "      IntPtr buf = Marshal.AllocHGlobal(size);",
  "      try {",
  "        if (QueryInformationJobObject(job, PROCESS_ID_LIST, buf, size, IntPtr.Zero)) {",
  "          int count = Marshal.ReadInt32(buf, 4);",
  "          uint[] pids = new uint[count];",
  "          for (int k = 0; k < count; k++) pids[k] = (uint)Marshal.ReadIntPtr(buf, 8 + IntPtr.Size * k).ToInt64();",
  "          return pids;",
  "        }",
  "        if (Marshal.GetLastWin32Error() != ERROR_MORE_DATA) return new uint[0];",
  "        n = Math.Max(n * 2, Marshal.ReadInt32(buf, 0) + 16);",
  "      } finally { Marshal.FreeHGlobal(buf); }",
  "    }",
  "    return new uint[0];",
  "  }",
  "  public static int End() {",
  "    if (job == IntPtr.Zero) return -1;",
  "    Limit(KILL_ON_JOB_CLOSE | ACTIVE_PROCESS, 1);",
  "    Dictionary<uint, bool> ended = new Dictionary<uint, bool>();",
  "    for (int pass = 0; pass < 8; pass++) {",
  "      List<IntPtr> held = new List<IntPtr>();",
  "      foreach (uint pid in Pids()) {",
  "        if (pid == helper) continue;",
  "        IntPtr h = OpenProcess(TERMINATE | SYNCHRONIZE | QUERY_LIMITED, false, pid);",
  "        if (h == IntPtr.Zero) continue;",
  "        bool inJob;",
  "        if (IsProcessInJob(h, job, out inJob) && inJob && TerminateProcess(h, 1)) { held.Add(h); ended[pid] = true; } else CloseHandle(h);",
  "      }",
  "      int deadline = Environment.TickCount + 2000;",
  "      foreach (IntPtr h in held) { int left = deadline - Environment.TickCount; WaitForSingleObject(h, (uint)Math.Max(0, left)); CloseHandle(h); }",
  "      if (held.Count == 0) break;",
  "    }",
  "    return ended.Count;",
  "  }",
  "}",
  "'@",
  "try { Add-Type -TypeDefinition $src } catch { Say 'nojob compile'; exit 0 }",
  "Say 'compiled'",
  "$first = $i.ReadLine()",
  "if ($first -match '^join ([0-9]{1,10})$') { $helper = [uint32]$Matches[1] } else { exit 2 }",
  "$why = $null",
  "try { $r = [PiaynJob]::Join($helper); if ($r -ne $null) { $why = $r } } catch { $why = 'join' }",
  "if ($why -eq $null) { Say 'ready job' } else { Say ('ready nojob ' + $why) }",
  "while ($true) {",
  "  $l = $i.ReadLine()",
  "  if ($l -eq $null) { break }",
  "  if ($l -match '^start ([0-9]{1,10})$') {",
  "    $q = $Matches[1]",
  "    $t = '-'",
  "    try { $p = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $q) -OperationTimeoutSec 5; if ($p -and $p.CreationDate) { $t = $p.CreationDate.ToString('o') } } catch {}",
  "    Say ('start ' + $q + ' ' + $t)",
  "  } elseif ($l -eq 'end') {",
  "    $n = -1",
  "    if ($why -eq $null) { try { $n = [PiaynJob]::End() } catch { $n = -1 } }",
  "    Say ('end ' + $n)",
  "  } else { exit 2 }",
  "}",
  "",
].join("\n");

/**
 * The keeper's program, arguments, folder and environment (`root`: SystemRoot, the run mode adapter's): the helper's
 * own environment but PSModulePath, Windows PowerShell's own modules only (the CIM cmdlets it loads are never a module
 * of the account's Documents folder).
 */
export function keeperCommand(root: string = process.env.SystemRoot || "C:\\Windows", env: Readonly<Record<string, string | undefined>> = process.env): { file: string; args: string[]; cwd: string; env: Record<string, string> } {
  const own: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) if (typeof v === "string" && k.toUpperCase() !== "PSMODULEPATH") own[k] = v;
  return {
    file: `${root}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`,
    args: ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(WIN_KEEPER_SCRIPT, "utf16le").toString("base64")],
    cwd: `${root}\\System32`,
    env: { ...own, PSModulePath: `${root}\\System32\\WindowsPowerShell\\v1.0\\Modules` },
  };
}

/** A server's job (see the module comment): `job` false (`why`) when none could be made; start and end then answer nothing. */
export type WinJob = {
  readonly job: boolean;
  readonly why?: string;
  /** a process's start time as the run mode's startTime prints it; undefined: not known */
  start(pid: number): Promise<string | undefined>;
  /** every process of the job but the helper ended (none may start in it any more); how many; undefined: not done */
  end(): Promise<number | undefined>;
  /** the keeper's stdin ends: with a job, every process still in it ends — this helper too (none: the keeper is killed) */
  close(): void;
  /**
   * the keeper killed now, whatever it does (a WMI query that hangs): its job handle closes and every process still in
   * the job ends — the helper's last act, at its exit (its frames are written by then)
   */
  drop(): void;
};
export type WinJobOpen = (o: { helperPid: number }) => Promise<WinJob>;
/** No job (`why`): start and end answer nothing; drop kills `keeper` when one was left running (it may hold the helper). */
export function noWinJob(why: string, keeper?: ChildProcess): WinJob {
  return { job: false, why, start: async () => undefined, end: async () => undefined, close: () => {}, drop: () => { try { keeper?.kill(); } catch {} } };
}

/** The start time's form (.NET's round-trip "o"; src/ssh/remote-os.ts ticksOf reads it), after the PID it answers. */
const START_TIME = /^(-|\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,7})?(?:Z|[+-]\d{2}:\d{2}))$/;
const END = /^end (-1|\d{1,9})$/;
const WHY = /^(?:ready )?nojob ([a-z]{1,12}(?:-\d{1,10})?)$/;
const LINE_MAX = 4096;
/** Lines that answer no question (a late answer, a warning PowerShell wrote to stdout) passed over in one question. */
const STRAY_MAX = 64;
const TIMEOUT = Symbol("timeout");

/**
 * Starts the keeper and, once it compiled (`readyMs`, default 30 s: Add-Type), puts this process (`helperPid`) in its job
 * (`callMs`). A keeper that cannot start, says nothing in time, exits or answers out of shape is no job: killed when it
 * failed before `join` (or refused it), else left running (it may have put the helper in its job) for drop at the
 * helper's exit. Each later answer within `callMs` (start, default 10 s) or `endMs` (end, default 60 s), lines that
 * answer no question passed over; none in time: undefined.
 */
export async function openWinJob(o: { helperPid?: number; spawn?: () => ChildProcess; readyMs?: number; callMs?: number; endMs?: number } = {}): Promise<WinJob> {
  const none = noWinJob;
  let child: ChildProcess;
  try {
    if (o.spawn) child = o.spawn();
    else {
      const c = keeperCommand();
      child = spawn(c.file, c.args, { cwd: c.cwd, env: c.env, stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
    }
  } catch { return none("spawn"); }
  const lines: string[] = [];
  let waiter: ((l: string | undefined) => void) | undefined;
  let gone = false, buf = "";
  const give = (l: string | undefined) => { const w = waiter; waiter = undefined; if (w) w(l); else if (l !== undefined) lines.push(l); };
  const kill = () => { try { child.kill(); } catch {} };
  child.stdout?.setEncoding("utf8");
  child.stdout?.on("data", (c: string) => {
    buf += c;
    for (let nl = buf.indexOf("\n"); nl >= 0; nl = buf.indexOf("\n")) { give(buf.slice(0, nl).replace(/\r$/, "")); buf = buf.slice(nl + 1); }
    if (buf.length > LINE_MAX) { buf = ""; give("(a line over its cap)"); }
  });
  const ended = () => { gone = true; give(undefined); };
  child.on("exit", ended);
  child.on("error", ended);
  child.stdin?.on("error", () => {});
  const next = (ms: number) => new Promise<string | undefined | typeof TIMEOUT>((res) => {
    if (lines.length) return res(lines.shift()!);
    if (gone) return res(undefined);
    const t = setTimeout(() => { waiter = undefined; res(TIMEOUT); }, ms);
    (t as any).unref?.();
    waiter = (l) => { clearTimeout(t); res(l); };
  });
  const write = (s: string) => { try { child.stdin?.write(`${s}\n`); } catch {} };

  /** a failure before `join`: the helper is in no job, the keeper killed */
  const before = (first: string | undefined | typeof TIMEOUT) => {
    kill();
    if (first === undefined) return none("exited");
    if (first === TIMEOUT) return none("timeout");
    const m = WHY.exec(first);
    return none(m && first.length <= 40 ? m[1]! : "protocol");
  };
  // two steps (the review): the keeper compiles first (Add-Type: seconds) and says so; only then is it told the helper's
  // PID. A keeper killed while it may have put the helper in its job would end the helper with it: after `join` a
  // failure leaves it running — no job here, and it goes at the helper's exit (drop)
  const compiled = await next(o.readyMs ?? 30_000);
  if (compiled !== "compiled") return before(compiled);
  write(`join ${o.helperPid ?? process.pid}`);
  const ready = await next(o.callMs ?? 10_000);
  if (ready !== "ready job") {
    // (the keeper's own refusal: it put the helper in no job — killed; anything else: not known, left for the exit)
    if (typeof ready === "string" && ready.startsWith("ready nojob ") && ready.length <= 40 && WHY.test(ready)) return before(ready);
    return none(ready === undefined ? "exited" : ready === TIMEOUT ? "timeout" : "protocol", child);
  }
  let closed = false;
  let queue: Promise<unknown> = Promise.resolve();
  /**
   * One question and its answer (in turn): the first line in `shape` within `ms` (lines that answer no question — a late
   * answer to an earlier one, a warning PowerShell wrote to stdout — passed over, at most STRAY_MAX); undefined: none.
   */
  const ask = (line: string, shape: RegExp, ms: number): Promise<RegExpExecArray | undefined> => {
    const q = queue.then(async () => {
      if (closed || gone) return undefined;
      write(line);
      const until = Date.now() + ms;
      for (let stray = 0; stray <= STRAY_MAX; stray++) {
        const a = await next(Math.max(0, until - Date.now()));
        if (typeof a !== "string") return undefined;
        const m = shape.exec(a);
        if (m) return m;
      }
      return undefined;
    });
    queue = q.catch(() => {});
    return q;
  };
  return {
    job: true,
    start: async (pid) => {
      if (!Number.isInteger(pid) || pid < 1 || pid > 0xffffffff) return undefined;
      const m = await ask(`start ${pid}`, new RegExp(`^start ${pid} (\\S+)$`), o.callMs ?? 10_000);
      return m && m[1] !== "-" && START_TIME.test(m[1]!) ? m[1] : undefined;
    },
    end: async () => {
      const m = await ask("end", END, o.endMs ?? 60_000);
      return m && m[1] !== "-1" ? Number(m[1]) : undefined;
    },
    close: () => {
      if (closed) return;
      closed = true;
      try { child.stdin?.end(); } catch {}
    },
    drop: () => { closed = true; kill(); },
  };
}
