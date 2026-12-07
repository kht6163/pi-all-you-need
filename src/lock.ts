// Single-instance lock per storage (Stage 10.5a, D511; the wave 10.5 design §2.1, plan A): an SQLite database of its
// own, data/lock/home.db (data/lock/<name>.db for another lock file), on which the owner holds `BEGIN EXCLUSIVE` for
// its whole life — SQLite's unix VFS takes a POSIX fcntl lock on the file, which the kernel drops when the process dies
// (kill -9 too), so a stale file never blocks a restart and a reused PID never makes a dead owner look alive. bun:sqlite
// on Linux (bun's own SQLite) and macOS (the system's) alike: no FFI, no C library's name, no /proc/locks, OFD lock or
// inotify (Stage 6.7h–9.3b, D362·D443·D444, which this replaces).
// - A POSIX lock is the process' and is dropped when the process closes ANY descriptor of that file — so the database
//   lives in a folder of its own and only this file opens it (SQLite itself keeps a second connection of the process
//   from closing the first one's descriptor); nothing else in a server reads data/lock/.
// - Beside it, data/piayn.lock (the path given) says who holds it, for messages only: `v2 <pid> <ISO start>`. A file of
//   the older format (`<pid> <ticks>`, a 10.4 or older server's flock) whose PID is alive and runs piayn is a holder too:
//   the two versions never run on one home at once from the new side (an older server starting on a home a new one
//   holds is not stopped: it does not know this lock).
// - Who holds it (lockHolder, `piayn service install`): one `BEGIN EXCLUSIVE` with no wait, rolled back at once; a
//   server that starts in that moment waits for the lock (LOCK_WAIT_MS) instead of exiting 3.
import { Database } from "bun:sqlite";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { argsOf } from "./platform/proc.ts";

export class LockHeld extends Error {}

/** How long a start waits for the lock another process holds (a lockHolder's look: microseconds) before it gives up. */
export const LOCK_WAIT_MS = 1000;
/** The first word of the message file's line. */
const V2 = "v2";

/** The database whose lock `path` (the message file) stands for: data/piayn.lock -> data/lock/home.db. */
export function lockDbOf(path: string): string {
  const name = basename(path).replace(/\.lock$/, "");
  return join(dirname(path), "lock", `${name === "piayn" ? "home" : name}.db`);
}

const readMaybe = (f: string) => { try { return readFileSync(f, "utf8"); } catch { return undefined; } };
/** The PID the message file names (v2: the second word; the older format: the first), 0 when none. */
function namedPid(text: string | undefined): number {
  const w = (text ?? "").trim().split(/\s+/);
  const pid = Number(w[0] === V2 ? w[1] : w[0]);
  return Number.isSafeInteger(pid) && pid > 1 ? pid : 0;
}
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; } };
/** A piayn command line (bin/piayn.ts or an installed `piayn`). */
const PIAYN_ARGS = /(^|[\s/])piayn(\.ts)?(\s|$)/;
/**
 * The older format's holder: a message file without "v2" whose PID is alive (not this process) and runs piayn — a
 * 10.4 or older server, which held a flock this version cannot see. undefined: none.
 */
function olderHolder(text: string | undefined): number | undefined {
  const t = (text ?? "").trim();
  if (!t || t.startsWith(`${V2} `)) return undefined;
  const pid = namedPid(t);
  return pid && pid !== process.pid && alive(pid) && PIAYN_ARGS.test(argsOf(pid) ?? "") ? pid : undefined;
}
const busy = (e: unknown) => /^SQLITE_BUSY/.test(String((e as { code?: string })?.code ?? "")) || /database is locked/.test(String((e as Error)?.message));

/** The databases this process holds (kept referenced: a collected one would close and drop its lock). */
const HELD = new Set<Database>();

/**
 * Takes the lock of `path` (data/piayn.lock): LockHeld when another process (or this one, again) holds it, or a
 * running older piayn names itself in the file. tookOverStale: the file named an owner that is gone.
 */
export function acquireLock(path: string, o: { waitMs?: number } = {}): { release: () => void; tookOverStale: boolean } {
  const previous = readMaybe(path)?.trim() ?? "";
  const older = olderHolder(previous);
  if (older) throw new LockHeld(`storage is in use by another piayn process (pid ${older}, an older version); refusing to start`);
  const file = lockDbOf(path);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  // (SQLite creates it; chmod by path: no descriptor of ours is opened or closed beside SQLite's)
  const db = new Database(file, { create: true, readwrite: true });
  try { chmodSync(file, 0o600); } catch {}
  try {
    db.run(`PRAGMA busy_timeout = ${Math.max(0, Math.floor(o.waitMs ?? LOCK_WAIT_MS))}`);
    db.run("BEGIN EXCLUSIVE");
  } catch (e) {
    db.close();
    if (!busy(e)) throw e;
    const pid = namedPid(readMaybe(path));
    throw new LockHeld(`storage is in use by another piayn process${pid ? ` (pid ${pid})` : ""}; refusing to start`);
  }
  HELD.add(db);
  const line = `${V2} ${process.pid} ${new Date().toISOString()}\n`;
  try { writeFileSync(path, line, { mode: 0o600 }); } catch {}
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    try { if (readMaybe(path) === line) writeFileSync(path, ""); } catch {}
    try { db.run("ROLLBACK"); } catch {}
    try { db.close(); } catch {} // the last connection of this process on the file: its lock goes
    HELD.delete(db);
  };
  return { release, tookOverStale: previous !== "" };
}

/**
 * (Stage 6.7b, D362) Whether a process holds the lock of `path` (`piayn service install` asks before it writes the unit,
 * and while it waits for the server): undefined when free (or never taken); else the PID the file names, 0 when it
 * names none. One try of the lock with no wait, given back at once (a server starting meanwhile waits LOCK_WAIT_MS);
 * nothing is written. A database this process may not open: the file's PID while it is alive.
 */
export function lockHolder(path: string): { pid: number } | undefined {
  const text = readMaybe(path);
  const older = olderHolder(text);
  if (older) return { pid: older };
  const file = lockDbOf(path);
  if (!existsSync(file)) return undefined;
  const byFile = () => { const pid = namedPid(text); return pid && alive(pid) ? { pid } : undefined; };
  let db: Database;
  try { db = new Database(file, { create: false, readwrite: true }); } catch { return byFile(); }
  try {
    db.run("PRAGMA busy_timeout = 0");
    db.run("BEGIN EXCLUSIVE");
    db.run("ROLLBACK");
    return undefined;
  } catch (e) {
    return busy(e) ? { pid: namedPid(text) } : byFile();
  } finally { db.close(); }
}
