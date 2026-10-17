// Single-instance lock per storage: flock(LOCK_EX|LOCK_NB) on data/piayn.lock via Bun FFI. The kernel drops the lock
// when the process dies (even on kill -9), so a stale lock file never blocks a restart and a reused PID can never make
// a dead owner look alive. The file also holds "pid starttime" of the owner, only for messages.
import { closeSync, ftruncateSync, openSync, readFileSync, writeSync } from "node:fs";
import { dlopen, FFIType } from "bun:ffi";
import { processStartTime } from "./sandbox.ts";

export class LockHeld extends Error {}

const LOCK_EX = 2, LOCK_NB = 4;
let libc: { symbols: { flock: (fd: number, op: number) => number } } | undefined;
function flock(fd: number, op: number): number {
  libc ??= dlopen("libc.so.6", { flock: { args: [FFIType.i32, FFIType.i32], returns: FFIType.i32 } }) as any;
  return libc!.symbols.flock(fd, op);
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
