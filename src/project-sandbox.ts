// One sandbox per project: its bash shell script (data/run/sh/<projectId>, 700) and its own pool of file helpers.
// A pool's helpers bind ONLY that project's root: the TOCTOU defence of fs-helper.ts relies on the mount namespace
// holding nothing but this root, so helpers are never shared between projects. All pools share one helper budget
// (FS_HELPER_MAX * 2 = 16); a pool unused for 10 minutes is stopped, and at most 32 pools exist (the least recently
// used idle one is stopped first). The shared in-sandbox files (fwd.py, entry.sh, node-proxy.cjs), the pidfile dir,
// the reaper and the proxy socket are the same for every project.
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FS_CALL_TIMEOUT_MS, FS_HELPER_MAX, HelperBudget, SandboxFs, SCRATCH_HOME, sandboxShellScript, writeSandboxFiles, type SandboxLayout, type SandboxNet } from "./sandbox.ts";

export type SandboxProject = { id: string; path: string; isDefault: boolean };
export type ProjectSandbox = { layout: SandboxLayout; shellPath: string; fs: SandboxFs; homePath: string };

export type ProjectSandboxesOptions = {
  runDir: string; pgids: string; helperJs: string; net: SandboxNet; proxySocket?: string;
  /** $PIAYN_HOME/homes: the scratch HOME of each non-default project (homes/<id>, 700, created on first use). */
  homesDir: string;
  log?: (l: string) => void;
  /** Helpers across every pool (default FS_HELPER_MAX * 2 = 16). */
  budget?: number;
  /** Helpers per pool (default 4) and idle helpers kept per pool (default 1). */
  poolMax?: number; poolIdle?: number;
  /** A pool without calls this long is stopped (default 10 min); at most maxPools pools (default 32). */
  idleMs?: number; maxPools?: number;
  timeoutMs?: number;
};

type Entry = { path: string; sb: ProjectSandbox; script: string };

export class ProjectSandboxes {
  private entries = new Map<string, Entry>();
  readonly budget: HelperBudget;
  private timer: ReturnType<typeof setInterval>;
  private stopped = false;
  constructor(private o: ProjectSandboxesOptions) {
    this.budget = new HelperBudget(o.budget ?? FS_HELPER_MAX * 2);
    writeSandboxFiles(o.runDir, o.pgids);
    mkdirSync(join(o.runDir, "sh"), { recursive: true, mode: 0o700 });
    rmSync(join(o.runDir, "sandbox-sh"), { force: true }); // the single shell of piayn before projects
    this.timer = setInterval(() => this.sweep(), 60_000);
    (this.timer as any).unref?.();
  }

  /** The project's sandbox, created on first use (its HOME directory, its shell script, its helper pool). */
  get(p: SandboxProject): ProjectSandbox {
    if (this.stopped) throw new Error("sandboxes stopped");
    const old = this.entries.get(p.id);
    if (old && old.path !== p.path) { old.sb.fs.stop(); this.entries.delete(p.id); }
    let e = this.entries.get(p.id);
    if (!e) {
      if (this.entries.size >= (this.o.maxPools ?? 32)) this.evictOne();
      let home: SandboxLayout["home"];
      if (!p.isDefault) {
        const src = join(this.o.homesDir, p.id);
        mkdirSync(src, { recursive: true, mode: 0o700 });
        home = { src, dst: SCRATCH_HOME };
      }
      const layout: SandboxLayout = { workspace: p.path, net: this.o.net, proxySocket: this.o.net !== "off" ? this.o.proxySocket : undefined, runDir: this.o.runDir, ...(home ? { home } : {}) };
      const fs = new SandboxFs(this.o.helperJs, layout, (l) => this.o.log?.(`[${p.id}] ${l}`), this.o.timeoutMs ?? FS_CALL_TIMEOUT_MS,
        { max: this.o.poolMax ?? 4, maxIdle: this.o.poolIdle ?? 1, budget: this.budget });
      e = { path: p.path, sb: { layout, shellPath: join(this.o.runDir, "sh", p.id), fs, homePath: home ? SCRATCH_HOME : p.path }, script: "" };
      this.entries.set(p.id, e);
    }
    // (re)written when its content changes (e.g. the bwrap binary moved); compared with the file on disk, so a
    // script deleted or edited behind our back is restored
    const script = sandboxShellScript(this.o.runDir, this.o.pgids, e.sb.layout);
    let onDisk = "";
    try { onDisk = e.script === script ? readFileSync(e.sb.shellPath, "utf8") : ""; } catch {}
    if (onDisk !== script) {
      writeFileSync(e.sb.shellPath, script, { mode: 0o700 });
      chmodSync(e.sb.shellPath, 0o700);
      e.script = script;
    }
    // most recently used last (Map order) for the LRU eviction
    this.entries.delete(p.id);
    this.entries.set(p.id, e);
    return e.sb;
  }

  /** Stops the least recently used pool with no call in flight. */
  private evictOne(): void {
    for (const [id, e] of this.entries) {
      if (e.sb.fs.active === 0) { e.sb.fs.stop(); this.entries.delete(id); return; }
    }
  }
  /** Stops pools without calls for idleMs. */
  sweep(now = Date.now()): void {
    for (const [id, e] of [...this.entries]) {
      if (e.sb.fs.active === 0 && now - e.sb.fs.lastUsed > (this.o.idleMs ?? 600_000)) { e.sb.fs.stop(); this.entries.delete(id); }
    }
  }
  /**
   * A removed project: its pool stops and its shell script goes. Its HOME directory (homes/<id>) stays on disk, like
   * every other file a project leaves behind.
   */
  release(id: string): void {
    const e = this.entries.get(id);
    if (e) { e.sb.fs.stop(); this.entries.delete(id); }
    rmSync(join(this.o.runDir, "sh", id), { force: true });
  }
  get pools(): number { return this.entries.size; }
  /** Live helpers across every pool. */
  get helpers(): number { let n = 0; for (const e of this.entries.values()) n += e.sb.fs.helpers; return n; }
  helperPids(): number[] { return [...this.entries.values()].flatMap((e) => e.sb.fs.helperPids); }
  stop(): void {
    this.stopped = true;
    clearInterval(this.timer);
    for (const e of this.entries.values()) e.sb.fs.stop();
    this.entries.clear();
  }
  /** Whether a pool currently exists for the id (tests). */
  has(id: string): boolean { return this.entries.has(id); }
}
