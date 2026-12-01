// Single-instance lock per storage: flock(LOCK_EX|LOCK_NB) on data/piayn.lock via Bun FFI. The kernel drops the lock
// when the process dies (even on kill -9), so a stale lock file never blocks a restart and a reused PID can never make
// a dead owner look alive. The file also holds "pid starttime" of the owner, only for messages.
import { closeSync, ftruncateSync, openSync, readFileSync, writeSync } from "node:fs";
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
 * (Stage 6.7b, D362) Whether another process holds the lock at path, without taking it for longer than a try and without
 * writing or making anything (`piayn service install` asks before it writes the unit): undefined when the file is not
 * there or the lock is free; else the pid its file names (0 when none).
 */
export function lockHolder(path: string): { pid: number } | undefined {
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
