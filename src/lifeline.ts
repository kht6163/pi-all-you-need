// The lifeline (Stage 10.5b, D512; the wave 10.5 design, plan A §1.4): one bun process per server, the same code on
// Linux and macOS (no kernel parent-death signal, no procfs). Its stdin is a pipe from the server; when that pipe
// ends without "bye" — the server died, SIGKILL and OOM included — it ends, within ms, what the server's commands left:
// src/reap.ts reapAll over data/run/pgids (each pidfile's group, what is below its process, what it saw) and every
// process carrying one of the markers in data/run/lifeline/nonces (PIAYN_RUN=<nonce>) or (Stage 10.5e, D515) an MCP
// run's (PIAYN_MCP_RUN=<the nonce a data/run/mcp/runs/<nonce>.json file is named after>; the records stay: the next
// start's docker reap reads them), then it exits (Stage 10.7b, D533: a reap that could not read ps — nothing killed — is
// tried again first, AGAIN). The next start
// runs the same reapAll (a server and its lifeline killed together: nothing ends them until then, but a service's
// cgroup). "bye" (a server stopping: it has reaped already) ends it at once.
// While it runs it looks at the pidfiles (every second for 10 s after a new one, else every 5 s, only while there is
// one; one ps table a look) and remembers what it finds below each one's process in <pidfile>.seen, so a process that
// left the group and whose parent ended since is still known (one whose environment lost the marker too).
// Files (data/run/lifeline, 700): lifeline.js (this file, bundled at each start like fs-helper.js), pid ("<lifeline
// pid> <server pid>": scripts/mac-smoke.ts reads its first word), nonces, log (what each end reaped, last lines).
// It is spawned detached (a terminal's Ctrl-C to the server's group leaves it to clean up) with PATH, LC_ALL and TZ only
// (and PIAYN_LIFELINE_NO_MARKS=1 when the server has it — tests: no marker sweep, as on macOS where a hardened
// program's environment is hidden from ps; the pidfiles and their .seen must then do) and --no-env-file; a lifeline that dies alone is started again by the server (it reads the pidfiles anew).
// The process part (import.meta.main) imports Node built-ins, src/reap.ts and what that imports only.
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { NO_ENV_FILE } from "./bun-env.ts";
import { PIDFILE_AFTER_MS, PIDFILE_BEFORE_MS, pidfileProc, psRunWithin, psTable, readPidfile, type ProcTable } from "./platform/proc.ts";
import { inGroupWindow, mcpRunMarks, pidfiles, reapAll, readSeen, SEEN, seenText } from "./reap.ts";
import { groupOk, treeOf } from "./ssh/remote-tree.ts";

const NONCE = /^[0-9a-f]{32}$/;
/** data/run/lifeline */
export const lifelineDir = (run: string) => join(run, "lifeline");
/** data/run/mcp/runs from data/run/lifeline (src/mcp/host.ts mcpPaths' runs: the server is not asked). */
export const mcpRunsOf = (dir: string) => join(dirname(dir), "mcp", "runs");
/** The test switch the server passes on to its lifeline (no marker sweep). */
const NO_MARKS = "PIAYN_LIFELINE_NO_MARKS";
/**
 * (Stage 10.7b) A tests' switch: the ps program the lifeline's reap runs (an absolute path; tests/lifeline.test.ts: one that
 * does not finish), passed on only by a stub server (PIAYN_STUB=1) — the looks run the real one.
 */
const TEST_PS = "PIAYN_LIFELINE_PS";
const testPs = (): string | undefined => { const v = process.env[TEST_PS]; return process.env.PIAYN_STUB === "1" && v?.startsWith("/") ? v : undefined; };
/** (Stage 11.6m, RV5 #3) With it, the time that ps is given in the reap's first try (psRun's 5 s; tests: 1 s), passed on with it only. */
const TEST_PS_MS = "PIAYN_LIFELINE_PS_MS";
/** The markers not swept yet (this run's and a previous run's that died). */
export function readNonces(dir: string): string[] {
  try { return readFileSync(join(dir, "nonces"), "utf8").split("\n").filter((n) => NONCE.test(n)); } catch { return []; }
}
export function writeNonces(dir: string, nonces: readonly string[]): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(join(dir, "nonces"), [...new Set(nonces)].filter((n) => NONCE.test(n)).map((n) => `${n}\n`).join(""), { mode: 0o600 });
}

/** Bundles this file to `outFile` (the server, at each start). */
export async function buildLifeline(outFile: string): Promise<void> {
  const built = await Bun.build({ entrypoints: [join(import.meta.dir, "lifeline.ts")], target: "bun", minify: { syntax: true } });
  if (!built.success) throw new Error(`cannot bundle the lifeline: ${built.logs.map(String).join("; ")}`);
  writeFileSync(outFile, await built.outputs[0]!.text(), { mode: 0o600 });
}

export type Lifeline = { readonly pid: number | undefined; stop(): void };
/** How often a lifeline that died alone is started again: at most this many times a minute. */
const RESTARTS_PER_MIN = 5;
/** Starts the lifeline (`js`: the bundle) for the pidfiles under `pgids`; `dir` holds its files. */
export function startLifeline(o: { js: string; dir: string; pgids: string; log: (l: string) => void }): Lifeline {
  let proc: ReturnType<typeof Bun.spawn> | undefined, stopped = false;
  const starts: number[] = [];
  const spawn = () => {
    const now = Date.now();
    while (starts.length && now - starts[0]! > 60_000) starts.shift();
    if (starts.length >= RESTARTS_PER_MIN) { o.log("lifeline: died too often, not started again: what the server leaves is cleaned up at its next start"); proc = undefined; return; }
    starts.push(now);
    const p = Bun.spawn([process.execPath, NO_ENV_FILE, o.js, o.pgids, o.dir], {
      stdin: "pipe", stdout: "ignore", stderr: "ignore", detached: true,
      env: { PATH: "/usr/bin:/bin", LC_ALL: "C", TZ: "UTC0", ...(process.env[NO_MARKS] === "1" ? { [NO_MARKS]: "1" } : {}), ...(testPs() ? { [TEST_PS]: testPs()!, ...(process.env[TEST_PS_MS] ? { [TEST_PS_MS]: process.env[TEST_PS_MS] } : {}) } : {}) },
    });
    proc = p;
    try { writeFileSync(join(o.dir, "pid"), `${p.pid} ${process.pid}\n`, { mode: 0o600 }); } catch {}
    void p.exited.then((code) => {
      if (stopped || proc !== p) return;
      o.log(`lifeline ${p.pid} ended (${code ?? p.signalCode}): starting another`);
      spawn();
    });
  };
  mkdirSync(o.dir, { recursive: true, mode: 0o700 });
  // (Stage 10.5r, SR5 O8) a tests' switch read from the server's own environment: said at the start, never silent
  if (process.env[NO_MARKS] === "1") o.log(`lifeline: ${NO_MARKS}=1 (a tests' switch) is set: the marker sweep is off, what the server leaves is found by its pidfiles only; unset it unless this is a test`);
  if (testPs()) o.log(`lifeline: ${TEST_PS} (a tests' switch, PIAYN_STUB=1) is set: its reap runs ${testPs()} for ps`);
  spawn();
  return {
    get pid() { return proc?.pid; },
    stop: () => {
      if (stopped) return;
      stopped = true;
      const sink = proc?.stdin as import("bun").FileSink | undefined;
      try { sink?.write("bye\n"); sink?.flush(); sink?.end(); } catch {}
    },
  };
}

// ---- the process ------------------------------------------------------------------------------------------------------

/**
 * (Stage 10.5k) Writes pidfile `file`'s memory while the pidfile is there, and takes it back when the pidfile went
 * meanwhile: a release (src/reap.ts trackPid's, reapFiles' drop) removes the pidfile, then its .seen — one that came
 * between this check and the write left a .seen nothing removes until the 60 s prune (MX2b: push-http's
 * `push-<pid>.seen` under load). Checked again after the write, every order of the two ends with no .seen.
 * (Stage 10.8h, FX48 H2) Written whole: <pidfile>.tmp.seen, then renamed over the .seen — written in place (truncated,
 * then written) it was empty for a moment, and a server and its lifeline killed together then left the next start an
 * empty memory. The temporary name ends in .seen: never read as a pidfile (src/reap.ts dirPidfiles), and one a death
 * between the write and the rename left is swept with the .seen files whose pidfile is gone (src/reap.ts reapAll).
 * `between`: tests (what happens after the check, before the write).
 */
export function writeSeen(file: string, seen: ReadonlyMap<number, string>, between?: () => void): void {
  if (!existsSync(file)) return;
  between?.();
  const tmp = `${file}.tmp${SEEN}`;
  try { writeFileSync(tmp, seenText(seen), { mode: 0o600 }); renameSync(tmp, `${file}${SEEN}`); } catch { try { rmSync(tmp, { force: true }); } catch {} return; }
  if (!existsSync(file)) rmSync(`${file}${SEEN}`, { force: true });
}

/**
 * A look: what is below each pidfile's process now, remembered in <pidfile>.seen; `leads`: the last look found the
 * pidfile's process itself (its start).
 */
type Tracked = { pid: number; start: string; seen: Map<number, string>; leads: boolean; mtimeMs: number };
/**
 * What a look finds below a pidfile's process (`t`; its memory checked against `table` already): below the process
 * while it is itself, below what was seen, and its group — the whole group while the leader is itself; once it is gone
 * (or was when first seen) only the members src/reap.ts ourGroup would take for ours without a marker: started within
 * the pidfile's window (Stage 10.5u, SR5 F1: a group id held by nobody is someone else's once our group ended and the
 * PID came round again; a member put in .seen here would pass the reap's exact-start check). Never the leader itself.
 */
export function lookBelow(table: ProcTable, t: Pick<Tracked, "pid" | "start" | "seen" | "leads" | "mtimeMs">): Map<number, string> {
  const roots = new Map<number, string>([[t.pid, t.start], ...t.seen]);
  let group: number | undefined;
  if (t.leads) group = groupOk(table, t.pid, t.start) ? t.pid : undefined;
  else if (groupOk(table, t.pid, undefined)) {
    for (const [pid, r] of table) if (r.pgid === t.pid && pid !== t.pid && inGroupWindow(r.start, t.mtimeMs)) roots.set(pid, r.start);
  }
  const found = treeOf(table, roots, group);
  found.delete(t.pid);
  return found;
}
/**
 * (Stage 10.5u) How old what the lifeline knows may be to be held (SIGSTOPped) before any table when its server dies: a
 * PID is not given to another process within 5 s (src/platform/proc.ts samePidfile's premise) — and the first table then
 * continues what is not ours after all.
 */
const HOLD_MS = PIDFILE_BEFORE_MS;
/** A pidfile's group (its second token when there is one; every leader here was spawned detached: its PID). */
function pidfileGroup(file: string, pid: number): number | undefined {
  try { const t = readFileSync(file, "utf8").trim().split(/\s+/)[1]; return t === undefined || Number(t) === pid ? pid : undefined; } catch { return undefined; }
}
/** How many processes a pidfile's memory keeps. */
const SEEN_MAX = 512;
/**
 * (Stage 10.7b, FX48, D533) A reap at the server's death that could not read ps (src/reap.ts `kept`: nothing killed, every
 * pidfile kept) is tried again this many times, a second apart, each ps given AGAIN_PS_MS (psRun's 5 s was not enough on
 * a loaded core: 5.4 s) — over the pidfiles there at the death, each only while it is the file it was then (its mtime;
 * a PID taken again by a new server's command is that server's), and the markers read then. A new server's lifeline
 * (data/run/lifeline/pid names another) ends the tries: its start reaps. Undecided still kills nothing.
 */
const AGAIN = 3, AGAIN_PS_MS = 20_000, AGAIN_PAUSE_MS = 1000;

function lifeline(pgids: string, dir: string): void {
  const tracked = new Map<string, Tracked>();
  let lastNew = 0, lastLook = 0, done = false;
  // (Stage 10.5u, monotonic) when the last look read its table
  let lookAt = -Infinity;
  const note = (line: string) => {
    try {
      const f = join(dir, "log");
      const old = existsSync(f) && statSync(f).size > 64 * 1024 ? readFileSync(f, "utf8").split("\n").slice(-50).join("\n") : undefined;
      if (old !== undefined) writeFileSync(f, old, { mode: 0o600 });
      appendFileSync(f, `${new Date().toISOString()} ${line}\n`, { mode: 0o600 });
    } catch {}
  };
  const look = (files: string[]) => {
    lastLook = Date.now();
    const at = performance.now();
    const r = psTable();
    if (!("table" in r)) return;
    const table = r.table;
    lookAt = at;
    for (const f of files) {
      let t = tracked.get(f);
      if (!t) {
        const p = pidfileProc(f, table);
        if (!p) continue;
        t = { pid: p.pid, start: p.state === "same" ? p.row.start : "", seen: readSeen(f), leads: false, mtimeMs: readPidfile(f)?.mtimeMs ?? 0 };
        tracked.set(f, t);
      }
      t.leads = t.start !== "" && table.get(t.pid)?.start === t.start;
      let changed = false;
      for (const [pid, s] of t.seen) if (table.get(pid)?.start !== s) { t.seen.delete(pid); changed = true; }
      const found = lookBelow(table, t);
      for (const [pid, s] of found) if (!t.seen.has(pid) && t.seen.size < SEEN_MAX) { t.seen.set(pid, s); changed = true; }
      if (changed) writeSeen(f, t.seen);
    }
  };
  const tick = () => {
    if (done) return;
    const files = pidfiles(pgids);
    const now = Date.now();
    const live = new Set(files);
    for (const f of tracked.keys()) if (!live.has(f)) tracked.delete(f);
    if (files.some((f) => !tracked.has(f))) lastNew = now;
    if (files.length && now - lastLook >= (now - lastNew < 10_000 ? 1000 : 5000)) look(files);
    setTimeout(tick, 1000);
  };
  /**
   * (Stage 10.5u) What is held the moment the server's pipe ends, before any table: each pidfile written at most HOLD_MS
   * ago (its process, a leader: confirmed by the table's pidfile check, and its group), and what the last
   * look — at most HOLD_MS ago — found (a pidfile's process by its start, its group, what was below it). Stopped, nothing
   * of it forks any more: the first table of the reap shows all below it, and what is still itself is killed right
   * after that table, not after the looks that follow (src/ssh/remote-tree.ts TreeEnd's held). Never this process or
   * its parent.
   */
  const hold = (): { pids: Map<number, string | undefined>; groups: number[] } => {
    const now = performance.now(), pids = new Map<number, string | undefined>(), groups = new Set<number>();
    const ok = (pid: number) => Number.isSafeInteger(pid) && pid > 1 && pid !== process.pid && pid !== process.ppid;
    for (const f of pidfiles(pgids)) {
      const t = now - lookAt <= HOLD_MS ? tracked.get(f) : undefined;
      const p = readPidfile(f), age = p ? Date.now() - p.mtimeMs : Infinity;
      if (p && age >= -PIDFILE_AFTER_MS && age <= HOLD_MS && ok(p.pid)) { pids.set(p.pid, undefined); const g = pidfileGroup(f, p.pid); if (g !== undefined) groups.add(g); }
      if (!t) continue;
      for (const [pid, s] of t.seen) if (ok(pid)) pids.set(pid, s);
      if (t.leads && ok(t.pid)) { pids.set(t.pid, t.start); const g = pidfileGroup(f, t.pid); if (g !== undefined) groups.add(g); }
    }
    return { pids, groups: [...groups] };
  };
  const end = (why: string) => {
    if (done) return;
    done = true;
    if (why !== "bye") {
      // (Stage 10.5u) what it knew, stopped at once: killed after the reap's first table (TreeEnd's held), continued when
      // that table says it is not ours or ps could not be used
      const held = hold();
      for (const g of held.groups) { try { process.kill(-g, "SIGSTOP"); } catch {} }
      for (const pid of held.pids.keys()) { try { process.kill(pid, "SIGSTOP"); } catch {} }
      const marks = process.env[NO_MARKS] !== "1";
      const ps = process.env[TEST_PS];
      const psMs = Number(process.env[TEST_PS_MS]);
      const o = { ...(marks ? { nonces: readNonces(dir), marks: mcpRunMarks(mcpRunsOf(dir)) } : {}), ...(ps ? { ps, ...(psMs > 0 ? { run: psRunWithin(psMs) } : {}) } : {}) };
      const files = pidfiles(pgids), written = new Map(files.map((f) => [f, readPidfile(f)?.mtimeMs]));
      let r = reapAll(pgids, { ...o, held }, files);
      if (r.kept) {
        for (const g of held.groups) { try { process.kill(-g, "SIGCONT"); } catch {} }
        for (const pid of held.pids.keys()) { try { process.kill(pid, "SIGCONT"); } catch {} }
      }
      const said = (k: number) => note(`${why}: reaped ${r.killed.length} process(es) ${JSON.stringify(r.killed)}, pruned ${r.pruned} pidfile(s)${r.kept ? `; ${r.kept}` : ""}${k > 0 ? ` (try ${k + 1})` : ""}${r.kept && k < AGAIN ? `: trying again in ${AGAIN_PAUSE_MS / 1000} s` : ""}`);
      said(0);
      const ours = () => { try { return readFileSync(join(dir, "pid"), "utf8").trim().split(/\s+/)[0] === String(process.pid); } catch { return false; } };
      for (let k = 1; r.kept && k <= AGAIN; k++) {
        Bun.sleepSync(AGAIN_PAUSE_MS);
        if (!ours()) { note(`${why}: another server's lifeline is there: its start reaps what is left`); break; }
        const same = files.filter((f) => { const m = readPidfile(f)?.mtimeMs; return m !== undefined && m === written.get(f); });
        // (caller: the real ps through another runner — a table without this process is still a partial one)
        r = reapAll(pgids, { ...o, run: psRunWithin(AGAIN_PS_MS), caller: process.pid }, same);
        said(k);
      }
    }
    process.exit(0);
  };
  let buf = "";
  process.stdin.on("data", (d) => { buf += String(d); if (buf.split("\n").includes("bye")) end("bye"); buf = buf.slice(-16); });
  process.stdin.on("end", () => end("the server's pipe ended"));
  process.stdin.on("error", () => end("the server's pipe failed"));
  // (a pipe whose writing end some other process still held: the parent changed — the server is gone)
  const parent = process.ppid;
  setInterval(() => { if (process.ppid !== parent) end("the server is gone"); }, 1000);
  setTimeout(tick, 200);
}

if (import.meta.main) {
  const [pgids, dir] = process.argv.slice(2);
  if (!pgids || !dir) { console.error("usage: lifeline <pgids folder> <lifeline folder>"); process.exit(2); }
  lifeline(pgids, dir);
}
