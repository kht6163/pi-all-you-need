// Single-instance lock per storage: data/piayn.lock holds "pid starttime". Created with O_EXCL; an existing lock is
// stale (and taken over) when its process is gone or the PID was reused (start time differs). A live owner => refuse.
import { closeSync, openSync, readFileSync, rmSync, writeSync } from "node:fs";
import { processStartTime } from "./sandbox.ts";

export class LockHeld extends Error {}

export function acquireLock(path: string): { release: () => void; tookOverStale: boolean } {
  const me = `${process.pid} ${processStartTime(process.pid)}`;
  let tookOverStale = false;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const fd = openSync(path, "wx", 0o600);
      writeSync(fd, `${me}\n`);
      closeSync(fd);
      const release = () => {
        try { if (readFileSync(path, "utf8").trim() === me) rmSync(path, { force: true }); } catch {}
      };
      return { release, tookOverStale };
    } catch (e: any) {
      if (e?.code !== "EEXIST") throw e;
      let owner = "";
      try { owner = readFileSync(path, "utf8").trim(); } catch { continue; }
      const [pid, start] = owner.split(" ");
      const live = pid ? processStartTime(Number(pid)) : undefined;
      if (live !== undefined && live === start) {
        throw new LockHeld(`storage is in use by another piayn process (pid ${pid}); refusing to start`);
      }
      // stale: remove only if unchanged since we read it, then retry the O_EXCL create
      try { if (readFileSync(path, "utf8").trim() === owner) rmSync(path, { force: true }); } catch {}
      tookOverStale = true;
    }
  }
  throw new LockHeld(`could not acquire ${path}`);
}
