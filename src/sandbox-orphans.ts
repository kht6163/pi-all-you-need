// What an older version's bwrap sandbox left in data/run (Stage 6.4f, D351): dropSandboxFiles, run at the start.
// (Stage 7.0c, D376) The reaper of the sandboxes a dead server of this home left with PPID 1 (Stage 5.8h, D314:
// reapOrphanSandboxes, isOrphanSandbox, bwrapBinds, bwrapPath, killSandboxPid), kept for one release after the server
// stopped starting any (Stage 6.4a), is gone: a server upgraded straight from a version with the sandbox no longer kills
// what that version left.
import { lstatSync, rmSync } from "node:fs";
import { join } from "node:path";

/**
 * The files an older version's sandbox kept in data/run (`runDir`) that nothing reads any more (Stage 6.4f, D351): the
 * in-sandbox entry (entry.sh), the proxy's forwarder (fwd.py) and Node preload (node-proxy.cjs), the proxy's socket
 * folder (proxy/). Removed at the start, before anything else runs (a link there is removed, never followed); the
 * names that were there, for the log. entry-host.sh and sh/ stay: the projects' shells use them. Kept, the owner's or
 * a later cleanup's: sandbox-allowlist.txt, homes/ (the scratch HOMEs), logs/proxy.log.
 */
export function dropSandboxFiles(runDir: string): string[] {
  const gone: string[] = [];
  for (const name of SANDBOX_FILES) {
    const p = join(runDir, name);
    try { lstatSync(p); } catch { continue; }
    try { rmSync(p, { recursive: true, force: true }); gone.push(name); } catch {}
  }
  return gone;
}
/** What dropSandboxFiles removes (in data/run). */
export const SANDBOX_FILES = ["entry.sh", "fwd.py", "node-proxy.cjs", "proxy"] as const;
