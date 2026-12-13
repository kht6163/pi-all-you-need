// The reapers (Stage 6.3m, D348; Stage 10.5b, D512: no procfs — the same code on Linux and macOS, the wave 10.5 design,
// plan A §1.3–1.4). What the server started and may have left behind is named by pidfiles under data/run/pgids:
//  - its own files: MCP's (mcp-<pid>), the host launches' (<tag>-<pid>) — "pid pgid start";
//  - host/<project id>/<pid>: a local project's shell (src/host-shell.ts hostShellScript writes "<pid>" itself, within
//    ms of its start; an older version wrote "pid pgid ticks" — the first token reads the same);
//  - <pidfile>.seen: what the lifeline (src/lifeline.ts) saw below that pidfile's process ("<pid>\t<start>" lines), a
//    process that left the group and whose parent ended since included.
// A pidfile names its process by PID and mtime (src/platform/proc.ts samePidfile: ps' lstart within the pidfile's
// write); every leader was spawned detached, so its group id is its PID. reapAll ends, for each pidfile: the group and
// everything below the leader while the leader is that process; the group's members while no process holds its PID and
// one of them is known to be ours (ourGroup — Stage 10.5t, SR5 F1: a group id is not reused while it has a member, but
// once our group ended, a PID taken again by a process that set up a group of its own and ended is the same id on
// someone else's orphans); what was seen, each still with its start time — then every process of
// this uid carrying one of `nonces` (PIAYN_RUN=<nonce>, the commands' marker: what left the group and its parent, a setsid
// daemon too) and one of `marks` (Stage 10.5e, D515: another variable's name, PIAYN_MCP_RUN=<an MCP run's nonce>). src/ssh/remote-tree.ts endTree does the ending (stopped first, then killed while still itself; never
// this process, its ancestors, pid 1 or a group it is in). Fail safe: a table ps cannot give keeps every pidfile
// (reapKeptLine). The server runs reapAll at its start (the previous run's nonces too), ProjectRunners at release /
// stop, the 60 s prune with onlyDead, and the lifeline when the server's pipe ends (a server killed outright).
// The server's own launches outside a shell (Stage 10.5e, D515: src/host-launch.ts, MCP, SSH — no kernel parent-death signal any more)
// name themselves with trackPid, the moment the spawn returns.
// Node built-ins, Bun's API and the platform layer, the SSH helper's tree only: the lifeline bundles this file (target
// bun, run by the server's bun — Stage 10.6t, D528: no "Node built-ins only" any more).
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, type Dirent } from "node:fs";
import { join } from "node:path";
import { psBin } from "./platform/index.ts";
import { groupHasMembers, hostTree, parseLstart, PIDFILE_AFTER_MS, PIDFILE_BEFORE_MS, pidfileProc, psRun, psTable, psTableMarked, readPidfile, reapKeptLine, RUN_MARK, type ProcRow, type ProcTable, type PsOpts, type TreeOs } from "./platform/proc.ts";
import { endTree, parsePsTable, type TreeEnd, type TreeGroup } from "./ssh/remote-tree.ts";

export { groupHasMembers };

/**
 * (Stage 10.5e, FX5) Whether group `pgid` still has a process while none holds its leader's PID — two signal 0s, no ps
 * (groupHasMembers asks a table when the PID is held). A group id is not reused while it has a member, so such a
 * group is still the one whose leader was `pgid`; a PID held again (perhaps by another process): false, nothing is sent.
 * For a caller that spawned the leader and saw it reaped (src/host-launch.ts, MCP's killGroup).
 */
export function groupOrphaned(pgid: number): boolean {
  if (!(Number.isSafeInteger(pgid) && pgid > 1)) return false;
  const probe = (t: number) => { try { process.kill(t, 0); return "ok"; } catch (e) { return (e as NodeJS.ErrnoException).code ?? "E"; } };
  const g = probe(-pgid);
  return (g === "ok" || g === "EPERM") && probe(pgid) === "ESRCH";
}

/** What a pidfile's tracker memory is named after it. */
export const SEEN = ".seen";
const NONCE = /^[0-9a-f]{32}$/;

/**
 * A process' group and start time — the start as one word, the seconds of ps' lstart since the epoch (the "pid pgid
 * start" files of MCP, the host launches and the SSH masters hold it; an older version's procfs ticks then read as another
 * process: nothing is killed on them). undefined: gone, or ps cannot tell.
 */
export function procStat(pid: number, o?: PsOpts): { pgid: number; start: string } | undefined {
  if (!(Number.isSafeInteger(pid) && pid > 0)) return undefined;
  const bin = o?.ps === undefined ? psBin() : o.ps;
  if (!bin) return undefined;
  let out = "";
  try { const r = (o?.run ?? psRun)(bin, ["-o", "pid=,ppid=,pgid=,uid=,lstart=", "-p", String(pid)]); if (r.status !== 0) return undefined; out = r.stdout; } catch { return undefined; }
  const row = parsePsTable(out).get(pid);
  if (!row) return undefined;
  const t = parseLstart(row.start);
  return { pgid: row.pgid, start: t === undefined ? row.start.replace(/\s+/g, "_") : String(Math.floor(t / 1000)) };
}
/**
 * This process's group: ps is asked once (it does not change). A ps per call stalled the event loop 20–50 ms each time
 * (procps reads all of procfs even for -p): an SSH short call asked it on its every end.
 */
let selfGroup: number | undefined;
export const ownPgid = (): number | undefined => (selfGroup ??= procStat(process.pid)?.pgid);
/**
 * Whether procStat's `seen` start is the process recorded with `recorded`: the same, or a second count within the
 * pidfile window around it, as a pidfile's mtime (src/platform/proc.ts samePidfile).
 */
export function sameStart(recorded: string, seen: string): boolean {
  if (recorded === seen) return true;
  if (!/^\d{1,12}$/.test(recorded) || !/^\d{1,12}$/.test(seen)) return false;
  const r = Number(recorded) * 1000, s = Number(seen) * 1000;
  return s >= r - PIDFILE_BEFORE_MS && s <= r + PIDFILE_AFTER_MS;
}

const entries = (dir: string): Dirent[] => { try { return readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
/** The pidfiles directly in `dir` (not the .seen files). */
export const dirPidfiles = (dir: string): string[] => entries(dir).filter((e) => e.isFile() && !e.name.endsWith(SEEN)).map((e) => join(dir, e.name));
/** Every pidfile under the pgids folder: its own and host/<project id>/<pid>. */
export function pidfiles(root: string): string[] {
  return [...dirPidfiles(root), ...entries(join(root, "host")).filter((e) => e.isDirectory()).flatMap((e) => dirPidfiles(join(root, "host", e.name)))];
}
/** A pidfile's tracker memory: PID -> start (ps' lstart). */
export function readSeen(file: string): Map<number, string> {
  const seen = new Map<number, string>();
  let text = "";
  try { text = readFileSync(`${file}${SEEN}`, "utf8").slice(0, 1 << 20); } catch { return seen; }
  for (const line of text.split("\n")) {
    const m = /^(\d+)\t(\S.*)$/.exec(line);
    if (m && Number(m[1]) > 1) seen.set(Number(m[1]), m[2]!);
  }
  return seen;
}
export const seenText = (seen: ReadonlyMap<number, string>) => [...seen].map(([p, s]) => `${p}\t${s}\n`).join("");
const drop = (file: string) => { rmSync(file, { force: true }); rmSync(`${file}${SEEN}`, { force: true }); };
/**
 * (Stage 10.8h, FX48 H3) A pidfile its shell is writing: empty (blanks only) and written within PIDFILE_BEFORE_MS. A
 * local shell writes its own (`printf > file`, src/host-shell.ts, within ms of its start): between the open, which
 * empties it, and the write. A look then leaves it (and its .seen) to the next: dropped, nothing named the shell's
 * process any more. Nothing is judged or killed on it. Still empty after PIDFILE_BEFORE_MS — the window a pidfile's
 * process is named in (src/platform/proc.ts samePidfile) — it is no pidfile: dropped as before.
 */
const beingWritten = (file: string): boolean => {
  try {
    const age = Date.now() - statSync(file).mtimeMs;
    return Math.abs(age) < PIDFILE_BEFORE_MS && readFileSync(file, "utf8").trim() === "";
  } catch { return false; }
};

/** What a tracked launch's pidfile is named after (<pgids>/<tag>-<pid>). */
const TRACK_TAG = /^[a-z]{1,20}$/;
/**
 * (Stage 10.5e, D515) Names a process this one spawned detached a moment ago (its group is its PID) for the lifeline and
 * the next start's reap: <pgids>/<tag>-<pid>, "<pid> <pid>", written once now — its mtime names the process
 * (src/platform/proc.ts samePidfile), so no ps is asked here (a synchronous ps stalls the loop 20-50 ms). Returns the
 * release: once the launch is over, the file and its .seen go — only while the file is still the one written here (the
 * same text and mtime: a PID taken again by a later launch keeps that one's). A write that failed leaves nothing to
 * release (the launch runs; a marker or the service's cgroup may still catch what it leaves). Throws on a bad tag or PID.
 */
export function trackPid(pgids: string, tag: string, pid: number): () => void {
  if (!TRACK_TAG.test(tag) || !(Number.isSafeInteger(pid) && pid > 1)) throw new Error(`trackPid: invalid ${TRACK_TAG.test(tag) ? "pid" : "tag"}`);
  const file = join(pgids, `${tag}-${pid}`), text = `${pid} ${pid}\n`;
  let mtimeMs: number | undefined;
  try {
    mkdirSync(pgids, { recursive: true, mode: 0o700 });
    writeFileSync(file, text, { mode: 0o600 });
    mtimeMs = statSync(file).mtimeMs;
  } catch {}
  return () => {
    if (mtimeMs === undefined) return;
    try { if (statSync(file).mtimeMs !== mtimeMs || readFileSync(file, "utf8") !== text) return; } catch { return; }
    mtimeMs = undefined;
    drop(file);
  };
}

/** The MCP servers' marker (src/mcp/procs.ts; src/mcp/stdio.ts and install.ts put it in what they start). */
export const MCP_MARK = "PIAYN_MCP_RUN";
export type Mark = { mark: string; nonce: string };
/**
 * (Stage 10.5e, D515) The marks of the MCP runs recorded in `runs` (data/run/mcp/runs/<nonce>.json): the nonce of each
 * file's NAME — what a record says is not read (a forged record names a nonce: only processes carrying it are ended).
 */
export function mcpRunMarks(runs: string): Mark[] {
  return entries(runs).filter((e) => e.isFile() && /^[0-9a-f]{32}\.json$/.test(e.name)).map((e) => ({ mark: MCP_MARK, nonce: e.name.slice(0, 32) }));
}
/** The second token of a pidfile ("pid pgid ..."), when there is one. */
const pgidToken = (file: string): number | undefined => {
  try { const t = readFileSync(file, "utf8").trim().split(/\s+/)[1]; return t === undefined ? undefined : Number(t); } catch { return undefined; }
};

export type ReapOptions = PsOpts & {
  /** The periodic prune: nothing is killed, a pidfile goes once nothing it names is alive. */
  onlyDead?: boolean;
  /** The commands' markers to sweep (PIAYN_RUN=<nonce>; not with onlyDead). */
  nonces?: readonly string[];
  /**
   * (Stage 10.5e) Other markers to sweep (<mark>=<nonce>: the MCP runs', mcpRunMarks; not with onlyDead). Plain data:
   * src/reap-async.ts sends the options to its worker (structured clone).
   */
  marks?: readonly Mark[];
  /**
   * (Stage 10.5t, SR5 F2) Pidfiles written at or after this time (ms) are left for the next look: the table was read
   * before their processes could be in it (the prune reads it without blocking, the file list first).
   */
  writtenBefore?: number;
  /** (Stage 10.5u) what the caller stopped before the table (the lifeline's, src/ssh/remote-tree.ts TreeEnd's held) */
  held?: TreeEnd["held"];
  /** tests: the tree (its table, its marked processes), the signal sender, this process */
  tree?: TreeOs; signal?: (pid: number, sig: NodeJS.Signals) => void; self?: number;
};
/** killed: the PIDs killed (a group's last signal is not counted); pruned: pidfiles removed; kept: the line when ps could not be used. */
export type Reaped = { killed: number[]; pruned: number; kept?: string };

/**
 * How long after a pidfile's write a member of the leader's group may have started and still be taken for ours by its
 * start alone (Stage 10.5t): someone else's group with the same id needs our session and group to have ended and the
 * PID to be given again — not within 5 s (src/platform/proc.ts samePidfile's premise) — so all its processes started
 * later. A command's `sleep &` started at once is caught so after its shell ended (macOS: no marker to see).
 */
const GROUP_FRESH_MS = PIDFILE_BEFORE_MS;
/** Whether a member of a gone leader's group started within its pidfile's window [mtime - 5 s, mtime + 5 s] (ourGroup's third reason; the lifeline's look too). */
export const inGroupWindow = (start: string, mtimeMs: number): boolean => {
  const t = parseLstart(start);
  return t !== undefined && t >= mtimeMs - PIDFILE_BEFORE_MS && t <= mtimeMs + GROUP_FRESH_MS;
};
/**
 * (Stage 10.5t, SR5 F1) Whether the group `pgid` of a pidfile whose leader is gone is still ours: one of its members is
 * in the pidfile's .seen with its exact start, carries one of our markers (`marked`, this uid's), or started within the
 * pidfile's window [mtime - 5 s, mtime + 5 s]. Nothing else tells our orphans from someone else's group that got the id
 * again (a stale pidfile: a server and its lifeline killed together, a reboot): undecided kills nothing.
 */
function ourGroup(table: ProcTable, pgid: number, mtimeMs: number, seen: ReadonlyMap<number, string>, marked: () => readonly number[]): boolean {
  const members: [number, ProcRow][] = [...table].filter(([pid, r]) => r.pgid === pgid && pid !== pgid);
  if (!members.length) return false;
  const fresh = (r: ProcRow) => inGroupWindow(r.start, mtimeMs);
  if (members.some(([pid, r]) => seen.get(pid) === r.start || fresh(r))) return true;
  const m = marked();
  return members.some(([pid]) => m.includes(pid));
}
/** When this computer started: pid 1's start in `table` (ms), undefined when it is not there. */
const bootOf = (table: ProcTable): number | undefined => { const r = table.get(1); return r ? parseLstart(r.start) : undefined; };

/** reapAll over a list of pidfiles (see the head of this file). */
export function reapFiles(files: readonly string[], o: ReapOptions = {}): Reaped {
  const nonces = o.onlyDead ? [] : [...new Set(o.nonces ?? [])].filter((n) => NONCE.test(n));
  const marks = o.onlyDead ? [] : (o.marks ?? []).filter((m) => NONCE.test(m.nonce) && /^[A-Z_][A-Z0-9_]*$/.test(m.mark));
  if (!files.length && !nonces.length && !marks.length) return { killed: [], pruned: 0 };
  let table: ProcTable | undefined, why = "the table could not be read";
  const all: Mark[] = [...nonces.map((nonce) => ({ mark: RUN_MARK, nonce })), ...marks];
  // (Stage 10.5u) with markers to sweep, each look is ONE ps for the table and the markers (psTableMarked)
  let both = !o.tree && all.length > 0, markedLast: number[] | undefined;
  if (o.tree) table = o.tree.table();
  else {
    const c = both ? psTableMarked(all, o) : undefined;
    if (c && "table" in c) { table = c.table; markedLast = c.marked; }
    else { both = false; const r = psTable(o); if ("table" in r) table = r.table; else why = r.why; }
  }
  if (!table) return { killed: [], pruned: 0, kept: reapKeptLine(why, files.length) };
  const tree: TreeOs = both
    ? { table: () => { const c = psTableMarked(all, o); if ("table" in c) { markedLast = c.marked; return c.table; } markedLast = []; return undefined; }, marked: () => markedLast ?? [] }
    : o.tree ?? hostTree(o);
  const killed = new Set<number>();
  const send = o.signal ?? ((pid: number, sig: NodeJS.Signals) => { try { process.kill(pid, sig); } catch {} });
  const signal = (pid: number, sig: NodeJS.Signals) => { if (sig === "SIGKILL" && pid > 0) killed.add(pid); send(pid, sig); };
  // (Stage 10.5k) every pidfile's group, leader and memory and every marker in ONE endTree, its first look the table
  // read above: an end per pidfile and per marker looked 3-4 times each, and the processes of the last end were killed
  // only after all of them — a lifeline's reap of a killed server took 15 ps (~25 ms each idle, 70-110 ms under load:
  // over a second); now 4 (Stage 10.5u: 2, each look one ps for the table and the markers).
  const groups: TreeGroup[] = [], seenAll = new Map<number, string>(), done: string[] = [];
  // (Stage 10.5t) the marked processes, read before the end only when a gone leader's group needs them — then given to
  // the end's first marker look (no ps more than before; Stage 10.5u: one ps for both, the marked of the table above)
  const marking = all.length ? (both ? tree : markedTree(tree, all, o)) : undefined;
  let markedFirst: number[] | undefined;
  const markedNow = () => (marking ? (markedFirst ??= marking.marked("*")) : []);
  const boot = bootOf(table);
  for (const file of files) {
    const f = readPidfile(file);
    if (f && o.writtenBefore !== undefined && f.mtimeMs >= o.writtenBefore) continue; // (kept: the next look's)
    const p = pidfileProc(file, table);
    if (!p) { if (!beingWritten(file)) done.push(file); continue; }
    // (Stage 10.5t) written before this boot: whatever holds its PID or its group id now is not what it named
    if (f && boot !== undefined && f.mtimeMs < boot) { done.push(file); continue; }
    const seen = readSeen(file);
    const tok = pgidToken(file);
    const leads = tok === undefined || tok === p.pid; // every leader here was spawned detached: its group is its PID
    const seenAlive = [...seen].some(([pid, s]) => table!.get(pid)?.start === s);
    // the prune kills nothing: a group with members keeps its pidfile (and its .seen, which the lifeline fills)
    const groupLeft = leads && p.state === "gone" && (o.onlyDead ? [...table.values()].some((r) => r.pgid === p.pid) : f !== undefined && ourGroup(table, p.pid, f.mtimeMs, seen, markedNow));
    if (p.state === "same" || seenAlive || groupLeft) {
      if (o.onlyDead) continue;
      groups.push({
        ...(leads && (p.state === "same" || groupLeft) ? { pgid: p.pid } : {}),
        ...(p.state === "same" ? { leader: { pid: p.pid, start: p.row.start } } : {}),
      });
      // (a PID in two memories: the one still that process wins)
      for (const [pid, s] of seen) if (!seenAll.has(pid) || table.get(pid)?.start === s) seenAll.set(pid, s);
    }
    done.push(file);
  }
  // (Stage 10.5e) every marker in the same end: one ps environment table a look for all of them (a sweep per marker read
  // that table, the biggest, again and again). (Stage 12.1k) Not when the first look found nothing to end — no pidfile's
  // group, leader or memory, nothing held, no marked process: endTree's second look is there for what forked between a
  // look and the SIGSTOP of what that look found (the marker swept again once the tree stops growing, Stage 7.6c / 10.5k),
  // and with nothing found there is nothing to fork; it would read ps once more (the environment table: 25-35 ms idle,
  // 100+ under load) to stop nothing. What a look can miss whatever it found (a process forked and orphaned while ps
  // read the table) the second look could miss as well.
  if (groups.length || o.held || (all.length && markedNow().some((pid) => table!.has(pid)))) {
    const marked = marking ?? markedTree(tree, all, o);
    let first: ProcTable | undefined = table;
    const once: TreeOs = {
      table: () => { const t = first ?? tree.table(); first = undefined; return t; },
      marked: (n) => { if (markedFirst) { const m = markedFirst; markedFirst = undefined; return m; } return marked.marked(n); },
    };
    const [g, ...more] = groups;
    endTree(once, { ...g, groups: more, seen: seenAll, ...(all.length ? { nonce: "*" } : {}), ...(o.held ? { held: o.held } : {}), signal, ...(o.self ? { self: o.self } : {}) });
  }
  for (const file of done) drop(file);
  return { killed: [...killed], pruned: done.length };
}
/**
 * A tree whose marked() is every process carrying one of `all` (whatever nonce endTree passes): a tree given (tests)
 * is asked per marker; else one ps environment table a call, read for each mark (hostTree's, with its run kept for
 * that call).
 */
function markedTree(tree: TreeOs, all: readonly Mark[], o: ReapOptions): TreeOs {
  if (o.tree) return { table: () => tree.table(), marked: () => [...new Set(all.flatMap((m) => o.tree!.marked(m.nonce)))] };
  return {
    table: () => tree.table(),
    marked: () => {
      const run = o.run ?? psRun;
      let env: ReturnType<typeof run> | undefined;
      // (the environment table is the call with "e" / "-E": the same for every mark of this call)
      const once: typeof run = (f, a, x) => (a.includes("e") || a.includes("-E") ? (env ??= run(f, a, x)) : run(f, a, x));
      const found = new Set<number>();
      for (const m of all) for (const pid of hostTree({ ...o, run: once, mark: m.mark }).marked(m.nonce)) found.add(pid);
      return [...found];
    },
  };
}
/**
 * Every pidfile under the pgids folder (reapFiles), and the .seen files whose pidfile is gone. `files`: the pidfiles
 * listed already (src/reap-async.ts pruneDeadAsync: before its table).
 */
export function reapAll(root: string, o: ReapOptions = {}, files: readonly string[] = pidfiles(root)): Reaped {
  const r = reapFiles(files, o);
  if (!r.kept) {
    for (const dir of [root, ...entries(join(root, "host")).filter((e) => e.isDirectory()).map((e) => join(root, "host", e.name))]) {
      const names = new Set(entries(dir).map((e) => e.name));
      for (const n of names) if (n.endsWith(SEEN) && !names.has(n.slice(0, -SEEN.length))) rmSync(join(dir, n), { force: true });
    }
  }
  return r;
}
/** The startup reap and the 60 s prune (onlyDead) of the pgids folder (reapAll). */
export function reapProcessGroups(pgidDir: string, onlyDead = false, o: ReapOptions = {}): Reaped {
  return reapAll(pgidDir, { ...o, onlyDead });
}
/**
 * The local projects' shells (data/run/pgids/host: one folder per project, or that folder with `one` — a project
 * released): reapFiles over their pidfiles (tests/helpers/server.ts too, once a test server exited).
 */
export function reapHostSessions(root: string, o: ReapOptions & { one?: boolean } = {}): Reaped {
  return reapFiles(o.one ? dirPidfiles(root) : hostSessionFiles(root), o);
}
/** The pidfiles of the local projects' shells (data/run/pgids/host/<project id>/<pid>). */
export function hostSessionFiles(root: string): string[] {
  return entries(root).filter((e) => e.isDirectory()).flatMap((e) => dirPidfiles(join(root, e.name)));
}
