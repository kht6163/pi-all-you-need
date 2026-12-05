// Single-instance lock per storage: flock(LOCK_EX|LOCK_NB) on data/piayn.lock via Bun FFI. The kernel drops the lock
// when the process dies (even on kill -9), so a stale lock file never blocks a restart and a reused PID can never make
// a dead owner look alive. The file also holds "pid starttime" of the owner, only for messages.
import { closeSync, ftruncateSync, openSync, readdirSync, readFileSync, readlinkSync, realpathSync, statSync, writeSync } from "node:fs";
import { dlopen, FFIType } from "bun:ffi";
import { processStartTime } from "./reap.ts";

export class LockHeld extends Error {}

const LOCK_EX = 2, LOCK_NB = 4, LOCK_UN = 8;
let libc: { symbols: { flock: (fd: number, op: number) => number } } | undefined;
function flock(fd: number, op: number): number {
  libc ??= dlopen("libc.so.6", { flock: { args: [FFIType.i32, FFIType.i32], returns: FFIType.i32 } }) as any;
  return libc!.symbols.flock(fd, op);
}

/**
 * (Stage 6.7b, D362; 6.7h) Whether a process holds the flock on path (`piayn service install` asks before it writes the
 * unit, and while it waits for the server), read from /proc/locks: nothing is opened, locked or written. (A try of the
 * lock would make a server that takes it in that moment exit 3, which its unit does not start again.) Undefined when the
 * file is not there or no flock is on it; else the pid that took it. A line is the file's when its inode is the file's
 * (/proc/locks' device can differ from stat's on btrfs or overlayfs) and that process has the file open (when its
 * /proc/<pid>/fd can be read). Without /proc/locks: a try of the lock, as before.
 * (Stage 9.2c) /proc/locks is not read at once: a read() gives at most a page of it and the next one goes on by
 * position, so a lock dropped in between before that position skips a line after it — a held lock can be missing from
 * the text (tests/service.test.ts "install, to the end" saw the home free while the unit's server held it). So when
 * no line names the file, fdHolder looks at the processes that have it open, whose /proc/<pid>/fdinfo shows the flock
 * on that open file in one read.
 */
export function lockHolder(path: string, locks: string | undefined = readLocks()): { pid: number } | undefined {
  let ino: bigint, real: string;
  try { ino = statSync(path, { bigint: true }).ino; real = realpathSync(path); } catch { return undefined; }
  if (locks === undefined) return tryLock(path);
  for (const line of locks.split("\n")) {
    // "1: FLOCK  ADVISORY  WRITE 1234 08:02:5678 0 EOF" (a waiter's line has "->" before FLOCK: not a holder)
    const m = /^\d+:\s+FLOCK\s+\S+\s+(?:WRITE|READ)\s+(\d+)\s+[0-9a-f]+:[0-9a-f]+:(\d+)\s/.exec(line);
    if (!m || BigInt(m[2]!) !== ino) continue;
    const pid = Number(m[1]);
    if (hasOpen(pid, real)) return { pid };
  }
  return fdHolder(ino, real);
}
/**
 * (Stage 9.2c) The flock on the file from its open files: every process whose fd (that can be read) is the file, and
 * the "lock:" line of that fd's /proc/<pid>/fdinfo — the locks on that open file, read under the inode's own lock (a
 * child that inherited the fd shows the lock of the parent that took it: the line's pid is the taker, as /proc/locks').
 */
function fdHolder(ino: bigint, real: string): { pid: number } | undefined {
  let pids: string[];
  try { pids = readdirSync("/proc").filter((p) => /^\d+$/.test(p)); } catch { return undefined; }
  for (const p of pids) {
    let fds: string[];
    try { fds = readdirSync(`/proc/${p}/fd`); } catch { continue; }
    for (const fd of fds) {
      let info: string;
      try {
        if (readlinkSync(`/proc/${p}/fd/${fd}`) !== real) continue;
        info = readFileSync(`/proc/${p}/fdinfo/${fd}`, "utf8");
      } catch { continue; }
      // "lock:\t1: FLOCK  ADVISORY  WRITE 1234 08:02:5678 0 EOF"
      for (const m of info.matchAll(/^lock:\s+\d+:\s+FLOCK\s+\S+\s+(?:WRITE|READ)\s+(\d+)\s+[0-9a-f]+:[0-9a-f]+:(\d+)\s/gm)) {
        if (BigInt(m[2]!) === ino) return { pid: Number(m[1]) };
      }
    }
  }
  return undefined;
}
const readLocks = () => { try { return readFileSync("/proc/locks", "utf8"); } catch { return undefined; } };
/** Whether pid has the file open (true when its fds cannot be read: the inode decides then). */
function hasOpen(pid: number, real: string): boolean {
  let fds: string[];
  try { fds = readdirSync(`/proc/${pid}/fd`); } catch { return true; }
  return fds.some((fd) => { try { return readlinkSync(`/proc/${pid}/fd/${fd}`) === real; } catch { return false; } });
}
/** The fallback: a try of the lock (released at once); the pid the file names. */
function tryLock(path: string): { pid: number } | undefined {
  let fd: number;
  try { fd = openSync(path, "r"); } catch { return undefined; }
  try {
    if (flock(fd, LOCK_EX | LOCK_NB) === 0) { flock(fd, LOCK_UN); return undefined; }
    let pid = 0;
    try { pid = Number(readFileSync(path, "utf8").trim().split(/\s+/)[0]) || 0; } catch {}
    return { pid: Number.isSafeInteger(pid) && pid > 0 ? pid : 0 };
  } finally { closeSync(fd); }
}

export function acquireLock(path: string): { release: () => void; tookOverStale: boolean } {
  const fd = openSync(path, "a+", 0o600); // never truncate before we own the lock
  if (flock(fd, LOCK_EX | LOCK_NB) !== 0) {
    let owner = "";
    try { owner = readFileSync(path, "utf8").trim(); } catch {}
    closeSync(fd);
    throw new LockHeld(`storage is in use by another piayn process${owner ? ` (pid ${owner.split(" ")[0]})` : ""}; refusing to start`);
  }
  let previous = "";
  try { previous = readFileSync(path, "utf8").trim(); } catch {}
  const tookOverStale = previous !== "";
  ftruncateSync(fd, 0);
  writeSync(fd, `${process.pid} ${processStartTime(process.pid)}\n`, 0);
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    try { ftruncateSync(fd, 0); } catch {}
    try { closeSync(fd); } catch {} // closing the only descriptor releases the flock
  };
  return { release, tookOverStale };
}
