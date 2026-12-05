// Single-instance lock per storage: flock(LOCK_EX|LOCK_NB) on data/piayn.lock via Bun FFI. The kernel drops the lock
// when the process dies (even on kill -9), so a stale lock file never blocks a restart and a reused PID can never make
// a dead owner look alive. The file also holds "pid starttime" of the owner, only for messages.
// (Stage 9.3b, D444) On 64-bit Linux the owner also holds an OFD lock (fcntl F_OFD_SETLK, whole file, write) on the same
// open file, taken after the flock and dropped before it: one that another process can ask about (F_OFD_GETLK) without
// taking anything — see lockHolder. flock and fcntl locks do not meet, so the flock alone decides who may run.
import { closeSync, ftruncateSync, openSync, readdirSync, readFileSync, readlinkSync, realpathSync, statSync, writeSync } from "node:fs";
import { dlopen, FFIType, ptr } from "bun:ffi";
import { processStartTime } from "./reap.ts";

export class LockHeld extends Error {}

const LOCK_EX = 2, LOCK_NB = 4, LOCK_UN = 8;
const F_OFD_GETLK = 36, F_OFD_SETLK = 37, F_WRLCK = 1, F_UNLCK = 2, IN_CLOEXEC = 0o2000000, IN_ATTRIB = 4;
/** Where OFD locks are, with the struct flock laid out as ofd() writes it (64-bit off_t). */
const OFD = process.platform === "linux" && (process.arch === "x64" || process.arch === "arm64");
type Libc = {
  flock: (fd: number, op: number) => number;
  fcntl: (fd: number, cmd: number, arg: number) => number;
  inotify_init1: (flags: number) => number;
  inotify_add_watch: (fd: number, path: number, mask: number) => number;
};
let libc: Libc | undefined;
const sys = (): Libc => libc ??= (dlopen("libc.so.6", {
  flock: { args: [FFIType.i32, FFIType.i32], returns: FFIType.i32 },
  ...OFD ? {
    // (fcntl is variadic; an int and a pointer after the fixed ones go as fixed ones do on x86-64 and aarch64 Linux)
    fcntl: { args: [FFIType.i32, FFIType.i32, FFIType.ptr], returns: FFIType.i32 },
    inotify_init1: { args: [FFIType.i32], returns: FFIType.i32 },
    inotify_add_watch: { args: [FFIType.i32, FFIType.ptr, FFIType.u32], returns: FFIType.i32 },
  } : {},
}) as any).symbols;
const flock = (fd: number, op: number): number => sys().flock(fd, op);
/**
 * fcntl(fd, cmd, struct flock) over the whole file (l_whence SEEK_SET, l_start 0, l_len 0): the struct is 32 bytes on
 * 64-bit Linux, l_type at 0, l_pid at 24 (-1 for an OFD lock). The l_type after it (F_OFD_GETLK: a conflicting lock's
 * type, or F_UNLCK), or undefined when the call failed (a kernel before 3.15: EINVAL).
 */
function ofd(fd: number, cmd: number, type: number): number | undefined {
  const b = new Int16Array(16);
  b[0] = type;
  return sys().fcntl(fd, cmd, ptr(b)) === 0 ? b[0] : undefined;
}

/**
 * (Stage 6.7b, D362; 6.7h) Whether a process holds the flock on path (`piayn service install` asks before it writes the
 * unit, and while it waits for the server), read from /proc/locks: nothing is locked or written. (A try of the lock
 * would make a server that takes it in that moment exit 3, which its unit does not start again.) Undefined when the
 * file is not there or no flock is on it; else the pid that took it, or 0 when it is held by a process this one cannot
 * see into (below). Without /proc/locks: a try of the lock, as before.
 * (Stage 9.2c, D443) /proc/locks is not read at once: a read() gives at most a page of it and the next one goes on by
 * position, so a lock dropped in between before that position skips a line after it — a held lock can be missing from
 * the text (tests/service.test.ts "install, to the end" saw the home free while the unit's server held it). So when
 * no line names the file, fdHolder looks at the processes that have it open, whose /proc/<pid>/fdinfo shows the flock
 * on that open file in one read.
 * (Stage 9.3b, D444) Two gaps that left: (1) a holder whose /proc/<pid>/fd cannot be read (another user's, root's, not
 * dumpable) and whose line was skipped looked free — so the file is opened read-only (never read, locked or written)
 * and asked with F_OFD_GETLK about the owner's OFD lock (acquireLock), one call the kernel answers whole: held, by a pid
 * it does not say (0 unless a line or an fdinfo names it); a server without that lock (before 9.3b, or in the moment
 * between its flock and its OFD lock) is seen only as before. (2) A line was the file's by its inode number alone (its
 * device is the superblock's, which is not stat's on btrfs or overlayfs), with "that process has the file open", which
 * is true too when its fds cannot be read and when it has the file open but locks another file of that number — so the
 * device and inode the kernel keeps for the file are read (kernelId) and a line must have both. When the file cannot
 * be opened (its mode) or neither is read: the inode number and hasOpen, as before.
 */
export function lockHolder(path: string, locks: string | undefined = readLocks()): { pid: number } | undefined {
  let ino: bigint, real: string, file: boolean;
  try { const st = statSync(path, { bigint: true }); ino = st.ino; file = st.isFile(); real = realpathSync(path); } catch { return undefined; }
  if (locks === undefined) return tryLock(path);
  const asked = file ? ask(path) : undefined, where = asked?.where;
  const ours = (dev: string, lineIno: string) => where
    ? BigInt(lineIno) === where.ino && dev.split(":").map((x) => parseInt(x, 16)).join(":") === where.dev
    : BigInt(lineIno) === ino;
  for (const line of locks.split("\n")) {
    // "1: FLOCK  ADVISORY  WRITE 1234 08:02:5678 0 EOF" (a waiter's line has "->" before FLOCK: not a holder)
    const m = /^\d+:\s+FLOCK\s+\S+\s+(?:WRITE|READ)\s+(\d+)\s+([0-9a-f]+:[0-9a-f]+):(\d+)\s/.exec(line);
    if (!m || !ours(m[2]!, m[3]!)) continue;
    const pid = Number(m[1]);
    if (where || hasOpen(pid, real)) return { pid };
  }
  return fdHolder(real, ours) ?? (asked?.held ? { pid: 0 } : undefined);
}
/**
 * (Stage 9.3b) The file opened read-only, asked (never read, locked or written; an open of ours holds no lock whose
 * close could drop one): whether an OFD lock is on it, and the device and inode the kernel keeps for it.
 */
function ask(path: string): { held: boolean; where?: { dev: string; ino: bigint } } | undefined {
  if (!OFD) return undefined;
  let fd: number;
  try { fd = openSync(path, "r"); } catch { return undefined; }
  try {
    const type = ofd(fd, F_OFD_GETLK, F_WRLCK);
    return { held: type !== undefined && type !== F_UNLCK, where: kernelId(fd) };
  } catch { return undefined; } finally { closeSync(fd); }
}
/**
 * The superblock's device ("major:minor", as numbers) and the inode number of the open file fd, as /proc/locks writes
 * them: an inotify watch on it, whose fdinfo has both ("inotify wd:1 ino:ce9d0a2 sdev:25"; the kernel's dev_t, minor in
 * the low 20 bits); else (no inotify instance left: fs.inotify.max_user_instances) the fd's mnt_id in
 * /proc/self/mountinfo, with fdinfo's "ino:" (Linux 5.14+) or stat's. Each is one small read but mountinfo, a list
 * read by position too: its line can be skipped while mounts change, which leaves the old rule.
 */
function kernelId(fd: number): { dev: string; ino: bigint } | undefined {
  const watch = sys().inotify_init1(IN_CLOEXEC);
  if (watch >= 0) {
    try {
      if (sys().inotify_add_watch(watch, ptr(Buffer.from(`/proc/self/fd/${fd}\0`)), IN_ATTRIB) >= 0) {
        const m = /^inotify wd:[0-9a-f]+ ino:([0-9a-f]+) sdev:([0-9a-f]+)\s/m.exec(readFileSync(`/proc/self/fdinfo/${watch}`, "utf8"));
        if (m) { const d = parseInt(m[2]!, 16); return { dev: `${Math.floor(d / 2 ** 20)}:${d % 2 ** 20}`, ino: BigInt(`0x${m[1]}`) }; }
      }
    } catch {} finally { closeSync(watch); }
  }
  try {
    const info = readFileSync(`/proc/self/fdinfo/${fd}`, "utf8"), mnt = /^mnt_id:\s*(\d+)/m.exec(info)?.[1];
    const ino = /^ino:\s*(\d+)/m.exec(info)?.[1];
    for (const line of mnt ? readFileSync("/proc/self/mountinfo", "utf8").split("\n") : []) {
      // "36 35 98:0 /mnt1 /mnt/parent rw,noatime master:1 - ext3 /dev/root rw"
      const [id, , dev] = line.split(" ");
      if (id === mnt && /^\d+:\d+$/.test(dev ?? "")) return { dev: dev!, ino: ino ? BigInt(ino) : statSync(`/proc/self/fd/${fd}`, { bigint: true }).ino };
    }
  } catch {}
  return undefined;
}
/**
 * (Stage 9.2c) The flock on the file from its open files: every process whose fd (that can be read) is the file, and
 * the "lock:" line of that fd's /proc/<pid>/fdinfo — the locks on that open file, read under the inode's own lock (a
 * child that inherited the fd shows the lock of the parent that took it: the line's pid is the taker, as /proc/locks').
 */
function fdHolder(real: string, ours: (dev: string, ino: string) => boolean): { pid: number } | undefined {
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
      for (const m of info.matchAll(/^lock:\s+\d+:\s+FLOCK\s+\S+\s+(?:WRITE|READ)\s+(\d+)\s+([0-9a-f]+:[0-9a-f]+):(\d+)\s/gm)) {
        if (ours(m[2]!, m[3]!)) return { pid: Number(m[1]) };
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
  // (Stage 9.3b, D444) the lock lockHolder can ask about, after the flock and dropped before it: while it is held, so is
  // the flock (fd is opened for writing; a kernel without OFD locks leaves the flock alone, as before)
  let asked = false;
  if (OFD) try { asked = ofd(fd, F_OFD_SETLK, F_WRLCK) !== undefined; } catch {}
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    if (asked) try { ofd(fd, F_OFD_SETLK, F_UNLCK); } catch {}
    try { ftruncateSync(fd, 0); } catch {}
    try { closeSync(fd); } catch {} // closing the only descriptor releases the flock
  };
  return { release, tookOverStale };
}
