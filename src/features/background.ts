/**
 * Background tasks on the server side (Stage 3.9v, D180; src/background.ts has the log, the texts and the tool).
 *
 * A task is `bash -c "exec 2>&1\n<command>"` in the session's project folder through the project's backend
 * (ProjectBackend.spawn = project-runner.ts spawnLong: on this computer with the environment and folder the agent's
 * bash has, Stage 6.4a; the session's worktree when it has one). It leads its own process group, so a stop
 * (killGroup) ends every process that stayed in it; one that left the group (a daemon) is found by its PIAYN_RUN marker
 * (the lifeline and the next start's reap, src/reap.ts) and, as a systemd service, by the unit's cgroup (D350). Its output goes through BgOutput (BgTextPipe: escapes
 * stripped, known secrets masked; each write shown at once, 3.9z3 — a secret split across writes may show) into an OutputLog of its own ($PIAYN_HOME/data/background/logs/<id>/, capped at BG_LOG_BYTES); one
 * that writes more than BG_RUNAWAY_BYTES within BG_RUNAWAY_MS is stopped ("runaway"); Stage 4.9k (D255) one that prints
 * nothing for its quiet limit (the start's quietMinutes, else the setting's, default 60, 0: none; src/background.ts
 * QuietWatch, a monotonic clock) is stopped too ("quiet"), and told as an end; Stage 10.9g (D541) one whose processes
 * use CPU is not quiet (src/bg-cpu.ts: one ps for every task a look, its group, what is below it and what the lifeline
 * saw; a ps that fails leaves the limit to output). At most the setting's number
 * (default 10, $PIAYN_HOME/data/background.json {limit, quietMinutes, heavy}) run at once per session.
 *
 * Stage 10.9g (D542; after pi-pocket (MIT) 0.33 a0bb2a90 #493): a start with heavy: true (a build or test run that
 * loads the machine) takes a heavy slot; at most the setting's `heavy` (default 1) hold one at once on this server, in
 * every session. The others wait in the order started, their records "starting" with `waiting` (nothing spawned: no
 * quiet clock, no CPU looks; they count toward the session's limit), and start by themselves when a slot frees (a task
 * that ends, a higher setting). A slot is the server's own (no file lock: the same on Linux and macOS); it frees when
 * its task ends. A waiting task a stop ends goes without a spawn ("stopped"), a deleted session's go with it, and the
 * server's stop marks them lost as it does the running ones (a restart finds none waiting).
 *
 * When one ends by itself (or runs away) and its start asked for it (notify), the session gets a message
 * ("[background] Task <id> exited with code 0 after 10m 00s." + the command and the end of its output; requestId
 * "background:<id>", entry kind piayn.background: the transcript's card) through sendMessage: it waits for a "!"
 * command, never interrupts. Stage 4.3a (D203; after pi-pocket (MIT) 481787df): the tasks of a session that ended and
 * were not told yet go as ONE message (their parts joined by a blank line; requestId "background:<id>+<id>...", entry
 * data {tasks: [...]}: a card each, in one group), and as a steer: a task is the work of the run that started it, so a
 * busy session takes it at its next pause instead of after the answer it is writing; an idle one waits BG_GATHER_MS for
 * the tasks that end a moment after (one courier per session, tellSoon). The agent's own stop sends nothing; a person's
 * stop of a notify task is told (Stage 4.9l, D256: the agent may be waiting for it; record `by: "person"`).
 * Stage 12.5k (D648): a notify task a team member or a subagent started in a run that took its lead's (parent's) message,
 * or a relayed task's message, is relayed (record `relay`, agent.ts bgRelayOf): its message goes with the notify of a
 * reporter in the lead's (parent's) conversation (relayer, src/teams.ts and src/subagents.ts bgReporter), so the answer
 * of the run it wakes reaches them as the first answer did, once; a task a person started there wakes the session only.
 *
 * A task's process group dies with the server (ProjectRunners.stop; the service's cgroup, D350): a server stop marks every running task "lost" at once,
 * and a start finds the ones a crash left "running" and marks them so too (nothing pretends they still run). Records
 * (tasks.json) and logs stay across a restart; a message not sent yet is sent after it. Stage 4.6f (D217): a message's
 * request id is stored with its tasks before it goes (tellId), so a restart between the send and the mark sends the same
 * batch under the same id again, which the conversation places once (an admitted request id is an idempotent retry):
 * an end is told once, never twice and never not at all.
 *
 * Stage 12.3m (D629; before, D180 refused them: background_remote): a project on a Linux or macOS SSH host runs its
 * tasks on the host (ProjectBackend.bg, src/ssh/helper-bg.ts and the helper's src/ssh/remote-bg.ts): each under a
 * keeper of its own there, in a process group of its own, with the host's login environment and the session's TMPDIR
 * there (D627); its output (into the host's log, of the size of this server's) comes through the host's watch into
 * the same BgOutput, log, runaway and quiet checks as a local one's (the CPU looks see none of it: the quiet limit
 * goes by output, and does not count while the host is not followed). A dropped connection leaves it running there;
 * the watch takes up where it was once the host is back. A stop is the host's (op stop); one that cannot reach it ends
 * the task here and the host's next connection kills it. A server stop marks them lost as it does local ones and
 * stops them on their hosts (at most BG_CLOSE_GRACE_MS); what a stop or crash could not reach is killed at the host's
 * next connection (another server run's tasks: the probe's sweep).
 *
 * Refused: a Windows SSH host's project and a kind's start (startArgv) on any SSH host (background_remote), the
 * switch off (background_off), the session's limit (background_limit). Plan mode and read-only sessions block the
 * tool (plan.ts: it is not in ALWAYS_ALLOWED), as the other tool guards do.
 *
 * Routes:
 *  - GET /api/sessions/<id>/background -> {enabled, limit, tasks: [view + tail]} (Stage 12.4a, D631: tail, the output's
 *    last two lines display-masked, src/background.ts bgPreview — in the lists only, also "Running now"'s); GET .../background/<task>[?from=<byte>] -> the
 *    output for people (display-masked): the end of it (BG_DISPLAY_TAIL, from a line) or from a byte on -> {task, from,
 *    to, start, text, skipped}; POST .../background/stop {id} -> {ok, task} (a person's stop: Stage 4.9l, D256, the
 *    agent is told "was stopped by a person" when the task was started with notify; the tool's stop tells nothing).
 *  - GET /api/background -> {enabled, limit, running: [view + sessionId]} (every session's running tasks: "Running now");
 *    POST /api/background {limit?, quietMinutes?} (1..MAX_BG_LIMIT; Stage 4.9k: 0..MAX_BG_QUIET_MINUTES) -> {ok, limit,
 *    quietMinutes} (400 bad_background_limit, bad_background_quiet); GET also says quietMinutes. (Stage 10.9g, D542)
 *    {heavy} too, 1..MAX_BG_HEAVY (400 bad_background_heavy), in both answers; a view of a heavy task says heavy, and
 *    waiting while it waits for a slot.
 *  - state (order 63, hub): {background: {running, tasks}} while the session has any; event `background` {id, running}
 *    to every stream when a session's count changes; event `bg-output` {id, task, from, to, text} (display-masked,
 *    batched ~150 ms) to the session's own streams while a task prints.
 * The command text is never logged (its length and the outcome only).
 */
import { mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { getSession, onSessionDeleted, QueueFull, SendRefused, sendMessage, SessionGone, sessionFolder, sessionProject, sessionWorking, type Agent } from "../agent.ts";
import { BACKGROUND_ENTRY_KIND, BACKGROUND_EXTENSION, BG_CLOSE_GRACE_MS, BG_DISPLAY_TAIL, BG_KEY, BG_PREVIEW_BYTES, bgPreview, BG_SUPERVISE_CHARS, bgSupervision, BG_GATHER_MS, BG_TELL_MAX, BG_KEEP_ENDED, BG_LOG_BYTES, BG_RUNAWAY_BYTES, BG_RUNAWAY_MS, BgLines, BgOutput, BgRefused, bgEndParts, bgKindOf, bgLive, DEFAULT_BG_HEAVY, DEFAULT_BG_LIMIT, DEFAULT_BG_QUIET_MINUTES, MAX_BG_HEAVY, MAX_BG_LIMIT, MAX_BG_QUIET_MINUTES, OutputLog, QuietWatch, validHeavy, validQuietMinutes, READ_CHARS, READ_LINES, TELL_CHARS, type BackgroundToolDeps, type BgRecord, type BgRelay, type BgRelayer, type BgStatus, type BgStopped, type BgView } from "../background.ts";
import { shellArgv, type Backends } from "../backend.ts";
import { BgCpu } from "../bg-cpu.ts";
import { hostPidDir } from "../host-shell.ts";
import { sessionTmpEnv } from "../session-tmp.ts";
import { writeFileAtomic } from "../home.ts";
import { SendStale } from "../durable-wait.ts";
import { errLine, maskAll, maskExec } from "../mask.ts";
import type { LongKill, LongProc } from "../project-runner.ts";
import type { ProjectBackend } from "../backend.ts";
import { ProjectError, type ProjectStore } from "../projects.ts";
import type { ExtensionSettings } from "./extensions.ts";
import type { Json, Log, RouteFn, SessionRouteFn } from "./route.ts";
import { Refusal, refusalReply, refuse } from "../refusal.ts";
import type { RefreshStateFn, RegisterStateFn } from "./state.ts";
import { stubEnv } from "../stub-env.ts";
import { goneWorktree } from "../confined-env.ts";
import { worktreeGoneText } from "../worktree-gone.ts";
import type { WorktreeWindows } from "../worktree-track.ts";

const TASK_ID = /^bg[a-z0-9]{1,20}$/;

type Live = {
  rec: BgRecord; proc: LongProc;
  /** Its output: the masking pipe, the log, the viewers' batches (src/background.ts BgOutput). */
  out: BgOutput;
  /** Why it is being ended by us ("stopped", "runaway", "quiet", or the session going: "session"). */
  reason?: "stopped" | "runaway" | "quiet" | "session";
  /** (Stage 4.9k) its quiet limit's watch (none: no limit). */
  quiet?: QuietWatch;
  /** (Stage 10.9g, D541) stops the CPU looks' following of it. */
  unwatch?: () => void;
  /** (Stage 4.9l) the stop was a person's. */
  by?: "person";
  /** (Stage 9.5j) a stop the agent is told of all the same (a kind's own stop: Antigravity's mode check). */
  tell?: true;
  win: { at: number; bytes: number };
  done: Promise<void>;
  /** (Stage 9.5i) its kind's observer, fed line by line (BgLines). */
  lines?: BgLines;
  /** (Stage 12.3m, D629) it runs on an SSH host (its stop is the host's: close() asks for it). */
  remote?: true;
};

/**
 * (Stage 9.5i, D451) A start with its own argv (a feature's program: src/features/antigravity.ts's agy), not a bash
 * command line. `kind` must be registered (registerBgKind); `key` finds the task again (the same key in the session:
 * that task, nothing started); `command` is what the record, the panel and the lists show of it (exec-masked; never
 * the argv); `env` goes over the project's environment (spawnLong's env(1) operands); `folder` a folder inside the
 * session's folder (relative to it; its realpath must stay inside), default the session's folder.
 */
export type BgArgvStart = {
  kind: string; key: string; argv: readonly string[]; command: string;
  env?: Record<string, string>; folder?: string; notify?: boolean; quietMinutes?: number;
};
/**
 * Where a session's task runs: its id, folder and backend; (Stage 10.9g) the folder its shell writes its pidfile in
 * (src/host-shell.ts hostPidDir: the lifeline's .seen beside it), when known.
 */
export type BgPlace = { sid: string; cwd: string; backend: Pick<ProjectBackend, "spawn" | "shell">; pidDir?: string; /** (Stage 12.1v, D624) TMPDIR, TMP, TEMP: the session's temporary folder */ tmp?: Record<string, string>; /** (Stage 12.3m, D629) on an SSH host: the project's id */ remote?: string };
/** (Stage 12.3m) A task's process as spawnTask holds it: an SSH host's says when its output cannot be seen (blind). */
type BgProc = LongProc & { blind?(): boolean };

/**
 * (Stage 13.1k) A task whose spawn has not answered yet: a stop meanwhile leaves its reason here (Live's), and its
 * process is killed as the spawn answers. `done`: it ended, or it runs with no stop asked.
 */
type Spawning = Pick<Live, "rec" | "reason" | "by" | "tell" | "done">;

export type BackgroundDeps = {
  projects: Pick<ProjectStore, "resolveChecked">; backends: Pick<Backends, "get">;
  extensions: Pick<ExtensionSettings, "isEnabled">; log: Log; dataDir: string; agent: () => Agent;
  /** (Stage 10.9g, D541) data/run/pgids (the projects' shells' pidfiles); absent: the CPU looks see no .seen. */
  pgids?: string;
  /** (Stage 10.9g, D541) the CPU looks (tests: their own); absent: one of the server's. */
  cpu?: BgCpu;
  /** (Stage 12.9a, D662) a task is a window of the worktree tracking (src/worktree-track.ts) from its spawn to its end. */
  track?: WorktreeWindows;
};

export class BackgroundTasks {
  private recs: BgRecord[] = [];
  private live = new Map<string, Live>();
  private spawning = new Map<string, Spawning>();
  private seq = 0;
  /** The server stops (close): no more messages now, they go after the restart (features/antigravity.ts reads it too). */
  closing = false;
  /** (Stage 12.3m, D629) the SSH projects whose tasks the last server run left running: their hosts connected by resume(). */
  private lostOn: string[] = [];
  limit = DEFAULT_BG_LIMIT;
  /** (Stage 4.9k, D255) the quiet limit a start without its own gets (minutes; 0: none). */
  quietMinutes = DEFAULT_BG_QUIET_MINUTES;
  /** (Stage 10.9g, D542) heavy tasks at once on this server (the setting). */
  heavy = DEFAULT_BG_HEAVY;
  /** The heavy tasks that hold a slot (spawning or running), and the ones that wait for one, the oldest first. */
  private slots = new Set<string>();
  private queue: { rec: BgRecord; go: () => void }[] = [];
  /** A minute's ms (PIAYN_BG_QUIET_UNIT_MS in tests). */
  readonly quietUnitMs: number;
  readonly dir: string;
  private readonly logsDir: string;
  private readonly file: string;
  private readonly settingsFile: string;
  readonly logBytes: number;
  readonly runawayBytes: number;
  readonly gatherMs: number;
  /** The sessions whose courier is on its way (tellSoon: one per session). */
  private couriers = new Set<string>();
  /** (Stage 13.1p) The sessions whose message is on its way (tell): wakes its wait for a send gate, for a stop (stopSession). */
  private telling = new Map<string, () => void>();
  /** A session's tasks changed (state, counts); a task printed (the viewers). Set by the routes. */
  onChange: (sid: string) => void = () => {};
  onOutput: (sid: string, id: string, from: number, to: number, text: string) => void = () => {};
  /** (Stage 12.5d, D645) The sessions waking now (waking), and who hears when one's turns (onWaking). */
  private wakingNow = new Set<string>();
  private wakingFns = new Set<(sid: string) => void>();
  /** (Stage 12.5k, D648) Who makes the reporters of relayed tasks' messages (agent.ts, through the tool's relayTo). */
  relayer?: BgRelayer;
  /** (Stage 10.9g, D541) The CPU looks of the tasks with a quiet limit (src/bg-cpu.ts). */
  readonly cpu: BgCpu;

  constructor(private deps: BackgroundDeps) {
    this.cpu = deps.cpu ?? new BgCpu({ log: deps.log });
    this.dir = join(deps.dataDir, "background");
    this.logsDir = join(this.dir, "logs");
    this.file = join(this.dir, "tasks.json");
    this.settingsFile = join(deps.dataDir, "background.json");
    // (tests make them small: PIAYN_BG_LOG_BYTES, PIAYN_BG_RUNAWAY_BYTES)
    this.logBytes = Number(stubEnv("PIAYN_BG_LOG_BYTES")) > 0 ? Number(stubEnv("PIAYN_BG_LOG_BYTES")) : BG_LOG_BYTES;
    this.runawayBytes = Number(stubEnv("PIAYN_BG_RUNAWAY_BYTES")) > 0 ? Number(stubEnv("PIAYN_BG_RUNAWAY_BYTES")) : BG_RUNAWAY_BYTES;
    this.gatherMs = Number(stubEnv("PIAYN_BG_GATHER_MS")) >= 0 && stubEnv("PIAYN_BG_GATHER_MS") ? Number(stubEnv("PIAYN_BG_GATHER_MS")) : BG_GATHER_MS;
    this.quietUnitMs = Number(stubEnv("PIAYN_BG_QUIET_UNIT_MS")) > 0 ? Number(stubEnv("PIAYN_BG_QUIET_UNIT_MS")) : 60_000;
    mkdirSync(this.logsDir, { recursive: true, mode: 0o700 });
    try {
      const s = JSON.parse(readFileSync(this.settingsFile, "utf8"));
      if (validLimit(s?.limit)) this.limit = s.limit;
      if (validQuietMinutes(s?.quietMinutes)) this.quietMinutes = s.quietMinutes;
      if (validHeavy(s?.heavy)) this.heavy = s.heavy;
    } catch {}
    this.load();
  }

  /** The stored tasks; any a crash left starting or running is lost now (its process group died with the old server). */
  private load(): void {
    let list: unknown;
    try { list = JSON.parse(readFileSync(this.file, "utf8")); } catch { list = []; }
    const now = Date.now();
    this.recs = (Array.isArray(list) ? list : []).filter((r: any) => r && typeof r.id === "string" && TASK_ID.test(r.id) && typeof r.sid === "string" && typeof r.command === "string");
    let lost = 0;
    const hosts = new Set<string>();
    // (Stage 11.2b, D566) the agent's own commands are told once (resume's courier: one message per session); a kind's
    // (Antigravity) goes on by itself and says so on its own
    for (const r of this.recs) if (bgLive(r.status)) { r.status = "lost"; r.code = null; r.endedAt = now; r.told = !!r.kind; delete r.tellId; lost++; if (r.projectId) hosts.add(r.projectId); }
    this.lostOn = [...hosts];
    // logs no record names (a crash between a removal's two steps) go
    const keep = new Set(this.recs.map((r) => r.id));
    try { for (const d of readdirSync(this.logsDir)) if (!keep.has(d)) rmSync(join(this.logsDir, d), { recursive: true, force: true }); } catch {}
    if (lost) { this.deps.log(`background: ${lost} task(s) that ran when the server stopped marked lost`); this.save(); }
  }
  private save(): void {
    try { writeFileAtomic(this.file, JSON.stringify(this.recs)); } catch (e: any) { this.deps.log(`background: tasks not saved: ${maskAll(String(e?.message ?? e))}`); }
  }
  /** The settings (data/background.json): what is not given stays. */
  setSettings(o: { limit?: number; quietMinutes?: number; heavy?: number }): void {
    const next = { limit: o.limit ?? this.limit, quietMinutes: o.quietMinutes ?? this.quietMinutes, heavy: o.heavy ?? this.heavy };
    writeFileAtomic(this.settingsFile, JSON.stringify(next));
    this.limit = next.limit;
    this.quietMinutes = next.quietMinutes;
    this.heavy = next.heavy;
    this.nextHeavy(); // (a higher count starts the waiting ones now; a lower one leaves the running ones be)
  }
  /** (Stage 10.9g, D542) Heavy tasks that hold a slot now, and that wait for one. */
  heavyCounts(): { running: number; waiting: number } { return { running: this.slots.size, waiting: this.queue.length }; }
  /** The waiting heavy tasks that fit start, the oldest first (none while the server stops). */
  private nextHeavy(): void {
    while (!this.closing && this.queue.length && this.slots.size < this.heavy) {
      const q = this.queue.shift()!;
      if (q.rec.status !== "starting" || !q.rec.waiting) continue;
      this.slots.add(q.rec.id);
      q.go();
    }
  }
  /** Its slot (if it held one) is free: the next waiting one starts. */
  private freeSlot(id: string): void { if (this.slots.delete(id)) this.nextHeavy(); }
  /**
   * A waiting heavy task ended before it started: `status` "stopped" (a stop; `by` a person's: told when it was started
   * with notify, as a running one's) or "lost" (the server stops). No spawn, no slot.
   */
  private endWaiting(r: BgRecord, status: "stopped" | "lost", by?: "person"): void {
    this.queue = this.queue.filter((q) => q.rec !== r);
    delete r.waiting;
    // (Stage 11.2b, D566) lost (the server stops): told after the restart, as a running one
    const told = status === "lost" ? !!r.kind : !(status === "stopped" && by === "person" && r.notify);
    Object.assign(r, { status, code: null, endedAt: Date.now(), bytes: 0, told, ...(by ? { by } : {}) });
    if (status === "lost") return;
    this.prune(r.sid);
    this.save();
    this.deps.log(`session ${r.sid} background task ${r.id} stopped while it waited for a heavy slot`);
    this.changed(r.sid);
    if (!told) this.tellSoon(r.sid);
  }
  enabled(): boolean { return this.deps.extensions.isEnabled(BACKGROUND_EXTENSION); }
  private logOf(id: string): OutputLog { return this.live.get(id)?.out.log ?? new OutputLog(join(this.logsDir, id), id, this.logBytes); }
  of(sid: string): BgRecord[] { return this.recs.filter((r) => r.sid === sid).sort((a, b) => a.startedAt - b.startedAt); }
  running(sid?: string): BgRecord[] { return this.recs.filter((r) => bgLive(r.status) && (sid === undefined || r.sid === sid)); }
  /**
   * (Stage 12.5d, D645) Whether session `sid` will be woken by one of its tasks: one started with notify runs or waits
   * for a heavy slot, or one ended and its message is still to go (told false). A task without notify (a dev server
   * left running) wakes nobody. The todo plan of its parent or lead reads such a child as still at work
   * (src/shared/todo.ts todoLive).
   */
  waking(sid: string): boolean {
    return this.recs.some((r) => r.sid === sid && (bgLive(r.status) ? r.notify : r.told === false));
  }
  /** `fn` hears every session whose waking turned (on or off). */
  onWaking(fn: (sid: string) => void): () => void { this.wakingFns.add(fn); return () => { this.wakingFns.delete(fn); }; }
  /** A session's tasks changed: the routes' onChange, then the waking listeners when its waking turned. */
  private changed(sid: string): void {
    this.onChange(sid);
    const w = this.waking(sid);
    if (w === this.wakingNow.has(sid)) return;
    if (w) this.wakingNow.add(sid); else this.wakingNow.delete(sid);
    for (const fn of this.wakingFns) { try { fn(sid); } catch { /* its own */ } }
  }
  find(sid: string, id: string): BgRecord | undefined { return this.recs.find((r) => r.sid === sid && r.id === id); }
  /** (Stage 9.5i) The session's task its starter gave `key`. */
  findKey(sid: string, key: string): BgRecord | undefined { return this.recs.find((r) => r.sid === sid && r.key === key); }
  view(r: BgRecord): BgView {
    const l = this.live.get(r.id);
    return {
      id: r.id, command: maskAll(r.command), status: r.status, code: r.code, startedAt: r.startedAt, ...(r.endedAt ? { endedAt: r.endedAt } : {}),
      ...(r.pid ? { pid: r.pid } : {}), notify: r.notify, bytes: l ? l.out.log.end : r.bytes ?? 0, ...(r.error ? { error: maskAll(r.error) } : {}), ...(r.by ? { by: r.by } : {}),
      ...(r.kind ? { kind: r.kind } : {}), ...(r.heavy ? { heavy: true as const } : {}), ...(r.waiting ? { waiting: true as const } : {}),
    };
  }

  /**
   * Starts `command` in the session's folder (see the head comment); throws BgRefused when it cannot. `heavy` (Stage
   * 10.9g, D542): it takes a heavy slot, or answers at once with its record waiting for one.
   */
  async start(conversationId: string, command: string, notify: boolean, quietMinutes?: number, heavy?: boolean, relay?: BgRelay): Promise<BgRecord> {
    const place = await this.place(conversationId);
    return this.launch(place, { argv: shellArgv(place.backend, command), command, notify, quietMinutes, ...(heavy ? { heavy: true as const } : {}), ...(relay && notify ? { relay } : {}) });
  }
  /** (Stage 9.5i, D451) Starts a feature's argv in the session's folder (BgArgvStart); throws BgRefused when it cannot. */
  async startArgv(conversationId: string, o: BgArgvStart): Promise<BgRecord> {
    if (!bgKindOf(o)) throw new Error(`background kind ${o.kind} is not registered`);
    if (typeof o.key !== "string" || !BG_KEY.test(o.key)) throw new Error("bad background key");
    if (!Array.isArray(o.argv) || !o.argv.length || o.argv.some((a) => typeof a !== "string")) throw new Error("bad background argv");
    const sid = String(Number(conversationId));
    const had = this.findKey(sid, o.key);
    if (had) return had;
    const place = await this.place(conversationId);
    // (Stage 12.3m) a kind's program is this computer's (agy), and its folder is looked at here
    if (place.remote) throw refuse(BgRefused, "background_remote", "This kind of background task runs only for a project on this computer.");
    const cwd = o.folder === undefined ? place.cwd : this.folderIn(place.cwd, o.folder);
    return this.launch({ ...place, cwd }, { argv: o.argv, command: o.command, notify: o.notify !== false, quietMinutes: o.quietMinutes, kind: o.kind, key: o.key, ...(o.env ? { env: o.env } : {}) });
  }
  /** A folder inside the session's (relative to it): its realpath inside the session folder's, a folder; else 400 bad_folder. */
  private folderIn(base: string, folder: string): string {
    const bad = () => refuse(BgRefused, "bad_folder", "folder is a folder inside the session's folder.", { status: 400 });
    if (typeof folder !== "string" || folder.includes("\0") || isAbsolute(folder) || folder.length > 4096) throw bad();
    let root: string, real: string;
    try { root = realpathSync(base); real = realpathSync(resolve(base, folder)); } catch { throw bad(); }
    const rel = relative(root, real);
    if (rel.startsWith("..") || isAbsolute(rel)) throw bad();
    try { if (!statSync(real).isDirectory()) throw bad(); } catch { throw bad(); }
    return real;
  }
  /** Where the session's task runs (refused: the server stopping, the switch off, no session, no project, an SSH host's). */
  protected async place(conversationId: string): Promise<BgPlace> {
    if (this.closing) throw refuse(BgRefused, "background_off", "The server is stopping.");
    if (!this.enabled()) throw refuse(BgRefused, "background_off", "Background tasks are off (Settings > Extensions).");
    const agent = this.deps.agent();
    const sid = String(Number(conversationId));
    const conv = await getSession(agent, sid);
    if (!conv) throw refuse(BgRefused, "session_gone", "Background tasks run only in a piayn session.", { status: 404 });
    const pid = await sessionProject(agent, conv);
    if (!pid) throw refuse(BgRefused, "no_project", "This session belongs to no project.");
    let p;
    try { p = this.deps.projects.resolveChecked(pid); } catch (e) {
      if (e instanceof ProjectError) throw refuse(BgRefused, e.code, maskAll(e.message), { status: e.status });
      throw e;
    }
    const b = this.deps.backends.get(p);
    if (p.host) {
      // (Stage 12.3m, D629) on the host: its keeper there (see the head comment); a Windows host runs none
      const rb = b.bg;
      if (!rb?.supported()) throw refuse(BgRefused, "background_remote", "Background tasks are not available for a project on a Windows SSH host. Run the command with bash instead (with a timeout).");
      const cwd = (await sessionFolder(agent, conv, p.path, false)) ?? p.path;
      const tmp = await b.tmp?.env(sid).catch(() => ({} as Record<string, string>)) ?? {};
      const logBytes = this.logBytes;
      const spawn: NonNullable<ProjectBackend["spawn"]> = (argv, so) => rb.spawn(argv, { ...(so?.cwd !== undefined ? { cwd: so.cwd } : {}), ...(so?.env ? { env: so.env } : {}), bytes: logBytes });
      return { sid, cwd, backend: { spawn, ...(b.shell ? { shell: b.shell } : {}) }, remote: p.id, ...(Object.keys(tmp).length ? { tmp } : {}) };
    }
    if (!b.spawn) throw refuse(BgRefused, "background_remote", "This project cannot run background tasks.");
    const cwd = (await sessionFolder(agent, conv, p.path, false)) ?? p.path;
    // (Stage 11.9p, D597) its worktree removed behind its back: no task, and none in the project root instead
    const gone = goneWorktree(p.path, cwd);
    if (gone) throw refuse(BgRefused, "worktree_gone", worktreeGoneText(gone), { status: 409 });
    const tmp = sessionTmpEnv(p.path, sid, { log: (l) => this.deps.log(l) }); // (Stage 12.1v, D624)
    return { sid, cwd, backend: b, ...(this.deps.pgids ? { pidDir: hostPidDir(this.deps.pgids, p.id) } : {}), ...(Object.keys(tmp).length ? { tmp } : {}) };
  }
  private async launch(place: BgPlace, o: Launch): Promise<BgRecord> {
    const { sid, cwd } = place, { command, notify, quietMinutes } = o;
    if (this.closing) throw refuse(BgRefused, "background_off", "The server is stopping.");
    // (no await from the key's look and the count to the record: two starts at once cannot both pass them)
    if (o.key) { const had = this.findKey(sid, o.key); if (had) return had; }
    if (this.running(sid).length >= this.limit) throw refuse(BgRefused, "background_limit", `A session can run ${this.limit} background tasks at once. Stop one first.`, { status: 409, params: { limit: this.limit } });
    // (Stage 4.9k) its quiet limit: the start's, else the setting's now, fixed for the task
    const quiet = quietMinutes !== undefined && validQuietMinutes(quietMinutes) ? quietMinutes : this.quietMinutes;
    const rec: BgRecord = { id: `bg${Date.now().toString(36).slice(-5)}${(++this.seq).toString(36)}`, sid, command: maskExec(command), cwd, startedAt: Date.now(), status: "starting", code: null, notify, readAt: 0, quietMinutes: quiet, quietMs: quiet * this.quietUnitMs, ...(o.kind ? { kind: o.kind } : {}), ...(o.key ? { key: o.key } : {}), ...(o.heavy ? { heavy: true as const } : {}), ...(place.remote ? { projectId: place.remote } : {}), ...(o.relay ? { relay: o.relay } : {}) };
    this.recs.push(rec);
    // (Stage 10.9g, D542) a heavy one takes a free slot, else waits for one (in the order started); the start answers now
    if (o.heavy && (this.queue.length || this.slots.size >= this.heavy)) {
      rec.waiting = true;
      this.queue.push({ rec, go: () => {
        delete rec.waiting;
        rec.startedAt = Date.now(); // (how long it ran counts from its spawn)
        void this.spawnTask(place, o, rec, true);
      } });
      this.save();
      this.changed(sid);
      this.deps.log(`session ${sid} background task ${rec.id} waits for a heavy slot (${this.slots.size} of ${this.heavy} taken, ${this.queue.length} waiting)`);
      return rec;
    }
    if (o.heavy) this.slots.add(rec.id);
    return this.spawnTask(place, o, rec, false);
  }
  /** Spawns a reserved task (`late`: a heavy one whose start answered while it waited: told if it cannot start). */
  private async spawnTask(place: BgPlace, o: Launch, rec: BgRecord, late: boolean): Promise<BgRecord> {
    const { sid, cwd, backend: b } = place, { command } = o, quiet = rec.quietMinutes ?? 0;
    this.save();
    this.changed(sid);
    let proc: BgProc;
    let ended!: () => void;
    const pre: Spawning = { rec, done: new Promise<void>((r) => { ended = r; }) };
    this.spawning.set(rec.id, pre);
    try {
      if (this.closing) throw new Error("the server is stopping");
      if (!b.spawn) throw new Error("this project cannot run background tasks");
      const env = { ...place.tmp, ...o.env };
      await this.deps.track?.open(`bg:${rec.id}`, sid, "background", command);
      proc = await b.spawn(o.argv, { cwd, net: true, userCommand: true, ...(Object.keys(env).length ? { env } : {}) });
    } catch (e: any) {
      this.spawning.delete(rec.id);
      void this.deps.track?.close(`bg:${rec.id}`);
      // (Stage 13.1k) stopped meanwhile: stopped, and told as a running one's stop (finish)
      if (pre.reason) Object.assign(rec, { status: "stopped" as BgStatus, ...(pre.by ? { by: pre.by } : {}), endedAt: Date.now(), told: !(rec.notify && (pre.by || pre.tell)) });
      else Object.assign(rec, { status: "failed" as BgStatus, endedAt: Date.now(), told: !(late && rec.notify), error: errLine(e, 300, { exec: true }) });
      this.save();
      this.changed(sid);
      this.deps.log(`session ${sid} background task ${rec.id} could not start`);
      this.freeSlot(rec.id);
      if (!rec.told) this.tellSoon(sid);
      ended();
      return rec;
    }
    this.spawning.delete(rec.id);
    proc.end(); // (stdin: nothing to read, as bash's /dev/null; a prompt never waits)
    const log = new OutputLog(join(this.logsDir, rec.id), rec.id, this.logBytes);
    let live!: Live;
    // (Stage 9.5i) its kind's observer: the masked text, line by line
    let lines: BgLines | undefined;
    try {
      const ob = bgKindOf(rec)?.observe?.(rec);
      if (ob) lines = new BgLines((l) => ob.line(l), undefined, () => ob.end?.());
    } catch {}
    const out = new BgOutput(log, {
      push: (from, to, text) => this.onOutput(sid, rec.id, from, to, text),
      ...(lines ? { observe: (text: string) => lines!.push(text) } : {}),
      fail: (e: any) => { if (!live.reason) { live.reason = "runaway"; this.deps.log(`background task ${rec.id}: its log cannot be written (${maskAll(String(e?.message ?? e))}): stopped`); live.proc.kill(); } },
    });
    live = { ...pre, proc, out, win: { at: Date.now(), bytes: 0 }, ...(lines ? { lines } : {}), ...(place.remote ? { remote: true as const } : {}) };
    // (Stage 4.9k, D255) nothing printed for its quiet limit: stopped like a runaway (its whole process group)
    if (rec.quietMs) live.quiet = new QuietWatch(rec.quietMs, () => {
      if (live.reason) return;
      live.reason = "quiet";
      this.deps.log(`session ${sid} background task ${rec.id} stopped: no output for ${quiet} min, its quiet limit (its processes at work by CPU: no, or ps could not tell)`);
      live.proc.kill();
    }, { busy: async () => !!proc.blind?.() || this.cpu.busyNow(rec.id) }); // (Stage 12.3m: a host not followed now: nothing can be seen)
    // (Stage 10.9g, D541) its processes at work: its quiet limit counts again (the looks start after the spawn, never at it)
    if (live.quiet && proc.pid) live.unwatch = this.cpu.add(rec.id, { pid: proc.pid, quietMs: rec.quietMs!, ...(place.pidDir ? { pidfile: join(place.pidDir, String(proc.pid)) } : {}) }, () => live.quiet?.grew());
    this.live.set(rec.id, live);
    Object.assign(rec, { status: "running" as BgStatus, ...(proc.pid ? { pid: proc.pid } : {}) });
    this.save();
    this.deps.log(`session ${sid} background task ${rec.id} started (${command.length} characters)`);
    const pumps = Promise.all([this.pump(live, proc.stdout), this.pump(live, proc.stderr)]);
    void proc.exited.then(async (code) => {
      // the pipes end with the process group; one still held by something outside it is not waited for long
      await Promise.race([pumps, Bun.sleep(1000)]);
      this.finish(live, code);
      ended();
    });
    this.changed(sid);
    // (Stage 13.1k) stopped (or its session deleted) while the spawn was on its way
    if (pre.reason) { const soft = pre.reason === "session" ? undefined : interruptOf(rec); proc.kill(soft); await Promise.race([live.done, Bun.sleep(5000 + (soft?.graceMs ?? 0))]); }
    return rec;
  }
  private async pump(live: Live, stream: ReadableStream<Uint8Array>): Promise<void> {
    const reader = stream.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value?.length) continue;
        live.quiet?.grew(); // (every byte counts, kept or drained)
        const now = Date.now();
        if (now - live.win.at > BG_RUNAWAY_MS) live.win = { at: now, bytes: 0 };
        live.win.bytes += value.length;
        if (live.win.bytes > this.runawayBytes && !live.reason) {
          live.reason = "runaway";
          this.deps.log(`session ${live.rec.sid} background task ${live.rec.id} stopped: more than ${this.runawayBytes} bytes in ${BG_RUNAWAY_MS} ms`);
          live.proc.kill();
        }
        if (live.reason === "runaway") continue; // (drained, not kept)
        live.out.write(value);
      }
    } catch {} finally { try { reader.releaseLock(); } catch {} }
  }
  private finish(live: Live, code: number | null): void {
    this.freeSlot(live.rec.id); // (Stage 10.9g, D542: the next heavy one starts)
    void this.deps.track?.close(`bg:${live.rec.id}`);
    live.quiet?.stop();
    live.unwatch?.();
    live.out.end();
    live.lines?.end();
    this.live.delete(live.rec.id);
    const r = live.rec;
    // (Stage 13.1k: its log too, when the delete did not wait for a slow spawn)
    if (live.reason === "session" && !this.recs.includes(r)) rmSync(join(this.logsDir, r.id), { recursive: true, force: true });
    if (this.closing || live.reason === "session") return; // (closing: marked lost already; a deleted session: its records go)
    const status: BgStatus = live.reason ?? (code === null ? "killed" : "exited");
    // (Stage 4.9l, D256) a person's stop of a notify task is told too: the agent may wait for it; its own stop is not
    const byPerson = status === "stopped" && live.by === "person";
    Object.assign(r, { status, ...(byPerson ? { by: "person" as const } : {}), code: status === "exited" ? code : null, endedAt: Date.now(), bytes: live.out.log.end, told: !(r.notify && (status === "exited" || status === "runaway" || status === "quiet" || byPerson || (status === "stopped" && live.tell))) });
    this.prune(r.sid);
    this.save();
    this.deps.log(`session ${r.sid} background task ${r.id} ${status === "exited" ? `exited with code ${code}` : status} after ${r.endedAt! - r.startedAt} ms`);
    this.changed(r.sid);
    if (!r.told) this.tellSoon(r.sid);
  }
  /** Ended tasks past BG_KEEP_ENDED in the session go (the oldest first), with their logs. */
  private prune(sid: string): void {
    const ended = this.of(sid).filter((r) => !bgLive(r.status) && r.told !== false);
    for (const r of ended.slice(0, Math.max(0, ended.length - BG_KEEP_ENDED))) this.drop(r);
  }
  private drop(r: BgRecord): void {
    this.recs = this.recs.filter((x) => x !== r);
    rmSync(join(this.logsDir, r.id), { recursive: true, force: true });
  }

  /** The session's ended tasks whose message is still to go, in the order they ended. */
  private untold(sid: string): BgRecord[] {
    return this.of(sid).filter((r) => !bgLive(r.status) && r.told === false).sort((a, b) => (a.endedAt ?? 0) - (b.endedAt ?? 0));
  }
  /**
   * The session's courier (one at a time): an idle session waits gatherMs for the tasks that end a moment after this
   * one (tasks started together often end a moment apart), then every untold task goes in one message (tell); tasks
   * that end while it sends go in the next. A busy session does not wait: the steer joins its run at the next pause.
   */
  tellSoon(sid: string): void {
    if (this.couriers.has(sid) || this.closing) return;
    this.couriers.add(sid);
    void this.courier(sid).catch(() => {}).finally(() => {
      this.couriers.delete(sid);
      // (one that ended between the courier's last look and here)
      if (!this.closing && this.untold(sid).length) this.tellSoon(sid);
    });
  }
  private async courier(sid: string): Promise<void> {
    const agent = this.deps.agent();
    while (!this.closing && this.untold(sid).length) {
      const conv = await getSession(agent, sid).catch(() => undefined);
      if (conv && this.gatherMs > 0 && !(await sessionWorking(conv))) await Bun.sleep(this.gatherMs);
      if (this.closing) return;
      const batch = this.nextBatch(sid);
      if (!batch.length) return;
      await this.tell(batch);
    }
  }
  /**
   * The next message's tasks: a batch whose send a restart cut short (the tasks with its stored tellId, Stage 4.6f) as it
   * was, so it goes under the same request id; else the first BG_TELL_MAX untold. A stored id that is not the one its
   * tasks make (a hand-edited file) is dropped: they go afresh.
   */
  private nextBatch(sid: string): BgRecord[] {
    const untold = this.untold(sid);
    const first = untold.find((r) => r.tellId);
    if (first) {
      const batch = untold.filter((r) => r.tellId === first.tellId);
      if (first.tellId === tellIdOf(batch)) return batch;
      for (const r of batch) delete r.tellId;
    }
    return untold.slice(0, BG_TELL_MAX);
  }
  /**
   * The session's one message about the tasks in `batch` (a steer; waits for a "!" command or a full queue), then they
   * are told. Under one request id for the batch, so a retry of it is placed once. The id is stored with the tasks before
   * the send (tellId, Stage 4.6f, D217): a crash before they are marked sends the same batch under it after the restart
   * (resume, nextBatch), placed once whether the first send went out or not. Never throws.
   */
  async tell(batch: BgRecord[]): Promise<void> {
    if (!batch.length) return;
    const agent = this.deps.agent();
    const sid = batch[0]!.sid;
    // (Stage 9.5i) a kind's own message and card data (bgEndParts); the agent's bash commands: bgMessage, bgEntryData
    const parts = batch.map((r) => bgEndParts(r, this.logOf(r.id).read(0, bgKindOf(r)?.endBytes ?? TELL_CHARS * 4).text));
    const text = parts.map((p) => p.text).join("\n\n");
    // one task: the entry as before (Stage 3.9v); several: {tasks}
    const entry = { kind: BACKGROUND_ENTRY_KIND, data: parts.length === 1 ? parts[0]!.data : { tasks: parts.map((p) => p.data) } };
    const requestId = tellIdOf(batch);
    for (const r of batch) r.tellId = requestId;
    this.save(); // (before the send: a restart goes on with this batch under this id)
    const ids = batch.map((r) => r.id).join(", ");
    // (Stage 12.5k, D648) a relayed task's message: the lead's (the parent's) reporter follows it, one for the batch (the
    // same one again after a restart: the relayer keeps it by the request id), and tells them the answer of the run it starts
    const relay = batch.find((r) => r.relay)?.relay;
    let notify: { taskId: number; key: string } | undefined;
    if (relay && this.relayer) {
      try { notify = await this.relayer.open(sid, relay, requestId); }
      catch (e: any) { this.deps.log(`session ${sid} background task(s) ${ids}: no report to session ${relay.to}: ${errLine(e)}`); }
    }
    // (Stage 13.1p) an agent's stop of the session marks them told (stopSession's hush): not admitted from then on
    const wanted = () => batch.some((r) => r.told === false);
    const hushed = Promise.withResolvers<void>();
    this.telling.set(sid, hushed.resolve);
    let sent = false;
    // (Stage 11.6a, RV2 #5) until it goes, however long a full queue or a refusal lasts: told only once it went, the
    // session is gone, or the send failed otherwise (before: after 60 looks, ten minutes, told without a message)
    while (!this.closing && wanted()) {
      // (Stage 13.3m) a session that cannot be read (the storage is closed until a restart) is not gone: looked at again,
      // with no line a look; not told as the server stops, so it goes after the restart
      const conv = await getSession(agent, sid, true).catch(() => null);
      if (conv === null) { await Promise.race([Bun.sleep(10_000), hushed.promise]); continue; }
      if (!conv) break;
      try {
        await sendMessage(conv, text, { requestId, whenBusy: "steer", choose: agent.chooseNext, entry, ...(notify ? { notify } : {}), still: async () => wanted() });
        sent = true;
        break;
      } catch (e: any) {
        if (e instanceof SessionGone || e instanceof SendStale) break;
        if (e instanceof SendRefused && e.until) { await Promise.race([e.until.catch(() => {}), Bun.sleep(10 * 60_000), hushed.promise]); continue; }
        if (e instanceof SendRefused || e instanceof QueueFull) { await Promise.race([Bun.sleep(10_000), hushed.promise]); continue; }
        this.deps.log(`session ${sid} background task(s) ${ids}: their message was not sent: ${errLine(e)}`);
        if (await getSession(agent, sid, true).then(() => false, () => true)) continue; // (Stage 13.3m: the storage closed under it)
        break;
      }
    }
    this.telling.delete(sid);
    if (this.closing && wanted()) return; // (sent after the restart, under the same id)
    if (notify && !sent) await this.relayer!.drop(relay!, notify).catch(() => {}); // (its reporter ends: nothing will settle)
    for (const r of batch) { r.told = true; delete r.tellId; }
    this.prune(sid);
    this.save();
    this.changed(sid); // (Stage 12.5d: told — its waking may end; the message started its run)
  }
  /** Messages a stop or a crash kept from being sent (called once the server is up). */
  resume(): void {
    for (const sid of new Set(this.recs.filter((r) => !bgLive(r.status) && r.told === false).map((r) => r.sid))) this.tellSoon(sid);
    // (Stage 12.3m, D629) the hosts of SSH tasks the last run left running: connected now, so their probe kills them there
    for (const id of this.lostOn.splice(0)) {
      try { void this.deps.backends.get(this.deps.projects.resolveChecked(id)).bg?.sweep(); } catch { /* gone or unavailable: its next connection */ }
    }
  }

  /**
   * Stops `id` of the session: resolves once it has ended (at most 5 s). `by` (Stage 4.9l, D256): "person" from the
   * session's panel and Running now (a notify task's agent is told), "agent" from the tool (not told).
   */
  async stop(sid: string, id: string, by: "agent" | "person" = "agent", o: { tell?: boolean } = {}): Promise<BgRecord | undefined> {
    const r = this.find(sid, id);
    if (!r) return undefined;
    // (Stage 10.9g, D542) one that waits for a heavy slot ends without a spawn
    if (r.waiting && r.status === "starting") { this.endWaiting(r, "stopped", by === "person" ? "person" : undefined); return r; }
    const l = this.live.get(id);
    if (l) {
      if (!l.reason) { l.reason = "stopped"; if (by === "person") l.by = "person"; if (o.tell) l.tell = true; }
      // (Stage 9.5i) a kind with interruptMs: SIGINT first, SIGKILL after it
      const soft = interruptOf(l.rec);
      l.proc.kill(soft);
      await Promise.race([l.done, Bun.sleep(5000 + (soft?.graceMs ?? 0))]);
      this.deps.log(`session ${sid} background task ${id} stopped`);
    }
    // (Stage 13.1k) its spawn has not answered: killed as it does (spawnTask)
    const pre = this.spawning.get(id);
    if (pre) {
      if (!pre.reason) { pre.reason = "stopped"; if (by === "person") pre.by = "person"; if (o.tell) pre.tell = true; }
      await Promise.race([pre.done, Bun.sleep(5000 + (interruptOf(r)?.graceMs ?? 0))]);
    }
    return r;
  }
  /**
   * (Stage 10.9g, D540; after pi-pocket (MIT) 0.33 c7ed30fb #513 / #494) An agent's stop of session `sid` (a lead's
   * team stop, a parent's subagent stop), called before its run is aborted: every running task is stopped as the tool's
   * stop does (record "stopped", nothing told; a kind's SIGINT first), and an ended task whose message is not in the
   * session yet (Stage 13.1p: also one on its way, held by a send gate) is not told either — a stopped session is not
   * woken by a task that ends a moment later (a new run its lead never asked for). Resolves once they ended (at most
   * 5 s past the longest SIGINT grace); answers how many ran and (Stage 13.2d) how many ended ones' messages it dropped. A person's Stop (the session's Stop button) leaves the
   * tasks alone: the person sees them in the panel.
   */
  async stopSession(sid: string): Promise<BgStopped> {
    const ls = [...this.live.values()].filter((l) => l.rec.sid === sid && !l.reason);
    // (Stage 13.1k) those whose spawn has not answered: killed as it does (spawnTask)
    const pre = [...this.spawning.values()].filter((l) => l.rec.sid === sid && !l.reason);
    let dropped = 0;
    const hush = () => { let n = 0; for (const r of this.untold(sid)) { r.told = true; delete r.tellId; n++; } dropped += n; if (n) { this.save(); this.telling.get(sid)?.(); } };
    hush();
    // (Stage 10.9g, D542) its heavy tasks that wait for a slot end too, nothing told
    const waiting = this.queue.filter((q) => q.rec.sid === sid).map((q) => q.rec);
    for (const r of waiting) this.endWaiting(r, "stopped");
    if (!ls.length && !pre.length) return { stopped: waiting.length, dropped };
    let grace = 0;
    for (const l of pre) { l.reason = "stopped"; grace = Math.max(grace, interruptOf(l.rec)?.graceMs ?? 0); }
    for (const l of ls) {
      l.reason = "stopped";
      const soft = interruptOf(l.rec);
      grace = Math.max(grace, soft?.graceMs ?? 0);
      l.proc.kill(soft);
    }
    await Promise.race([Promise.all([...ls, ...pre].map((l) => l.done)), Bun.sleep(5000 + grace)]);
    hush(); // (one that was already ending for its output or its quiet limit as the stop came)
    const n = ls.length + pre.length + waiting.length;
    this.deps.log(`session ${sid}: ${n} background task(s) stopped with the session's work`);
    return { stopped: n, dropped };
  }
  /**
   * (Stage 9.5i) Whole lines it printed since the agent last read, at most `max` bytes from the cursor on (OutputLog
   * readLines: a line still being written waits; an ended task's last one goes); moves the cursor to the answer's end.
   */
  readLines(sid: string, id: string, max = READ_CHARS): { r: BgRecord; text: string; skipped: number; from: number; to: number } | undefined {
    const r = this.find(sid, id);
    if (!r) return undefined;
    const got = this.logOf(id).readLines(r.readAt, max, !bgLive(r.status));
    r.readAt = got.to;
    this.save();
    return { r, ...got };
  }
  /**
   * (Stage 9.5m) Whole lines from byte `from` on, at most `max` bytes (OutputLog readLines), the agent's cursor left where
   * it is (a viewer that keeps its own offset: Antigravity's run view). start: the first byte the log still keeps.
   */
  peekLines(sid: string, id: string, from: number, max: number): { r: BgRecord; text: string; skipped: number; from: number; to: number; start: number } | undefined {
    const r = this.find(sid, id);
    if (!r) return undefined;
    const log = this.logOf(id);
    return { r, ...log.readLines(from, max, !bgLive(r.status)), start: log.start };
  }
  /** What it printed since the agent last read (its end, READ_CHARS); moves the cursor. */
  read(sid: string, id: string): { r: BgRecord; text: string; skipped: number } | undefined {
    const r = this.find(sid, id);
    if (!r) return undefined;
    const got = this.logOf(id).read(r.readAt, READ_CHARS);
    r.readAt = got.to;
    this.save();
    let { text, skipped } = got;
    const lines = text.split("\n");
    if (lines.length > READ_LINES + 1) { const cut = lines.slice(0, lines.length - READ_LINES - 1).join("\n") + "\n"; skipped += Buffer.byteLength(cut); text = text.slice(cut.length); }
    return { r, text, skipped };
  }
  /** (Stage 12.4a, D631) A list's view of `r`: its view and its output's last lines (bgPreview; display-masked). A
   *  remote task's (Stage 12.3m, D629) log is kept here too. */
  listView(r: BgRecord): BgView {
    return { ...this.view(r), tail: bgPreview(maskAll(this.logOf(r.id).read(0, BG_PREVIEW_BYTES, true).text)) };
  }
  /** For people: the end of the output, or from a byte on (display-masked). */
  output(r: BgRecord, from?: number): { from: number; to: number; start: number; text: string; skipped: number } {
    const log = this.logOf(r.id);
    const got = from === undefined ? log.read(0, BG_DISPLAY_TAIL, true) : log.read(from, 256 * 1024, false);
    return { from: got.from, to: got.to, start: log.start, text: maskAll(got.text), skipped: got.skipped };
  }
  /** A deleted session: its tasks stopped (their processes gone before its worktree is removed), records and logs gone. */
  async dropSession(sid: string): Promise<void> {
    const ls = [...this.live.values()].filter((l) => l.rec.sid === sid);
    this.queue = this.queue.filter((q) => q.rec.sid !== sid); // (Stage 10.9g: its waiting heavy tasks go with it)
    for (const l of ls) { l.reason = "session"; l.proc.kill(); }
    const pre = [...this.spawning.values()].filter((l) => l.rec.sid === sid); // (Stage 13.1k: killed as their spawn answers)
    for (const l of pre) l.reason = "session";
    await Promise.race([Promise.all([...ls, ...pre].map((l) => l.done)), Bun.sleep(5000)]);
    const had = this.recs.some((r) => r.sid === sid);
    for (const r of this.recs.filter((x) => x.sid === sid)) this.drop(r);
    if (had) { this.save(); this.changed(sid); }
  }
  /**
   * The server stops: every running task is lost (the project runners stop right after); no message for them. (Stage
   * 9.5i) A kind's task with interruptMs gets SIGINT first, and the stop waits for those at most BG_CLOSE_GRACE_MS (their
   * output kept meanwhile); none: at once, as before.
   */
  async close(): Promise<void> {
    this.closing = true;
    const now = Date.now(), all = [...this.live.values()];
    // (Stage 11.2b, D566) the agent's own commands are told after the restart (resume: one message per session, under one
    // request id); a kind's (Antigravity) goes on by itself
    for (const l of all) { l.quiet?.stop(); l.unwatch?.(); Object.assign(l.rec, { status: "lost" as BgStatus, code: null, endedAt: now, told: !!l.rec.kind }); }
    // (Stage 10.9g, D542) the heavy tasks that wait for a slot never start
    for (const q of [...this.queue]) this.endWaiting(q.rec, "lost");
    // (Stage 12.3m, D629) a host's tasks are stopped there (no runner's stop reaches them); one not reached in time: the
    // host's next connection after the restart kills it (another server run's)
    const soft = all.filter((l) => interruptOf(l.rec) || l.remote);
    if (soft.length) {
      for (const l of soft) l.proc.kill(interruptOf(l.rec));
      await Promise.race([Promise.all(soft.map((l) => l.done)), Bun.sleep(BG_CLOSE_GRACE_MS)]);
    }
    for (const l of all) { if (this.live.has(l.rec.id)) { l.out.drop(); l.lines?.end(); } l.rec.bytes = l.out.log.end; }
    this.save();
  }
  /** The tool's side (src/background.ts createBackgroundTool). */
  toolDeps(): BackgroundToolDeps {
    const sidOf = (cid: string) => String(Number(cid));
    return {
      start: (cid, command, notify, quietMinutes, heavy, relay) => this.start(cid, command, notify, quietMinutes, heavy, relay),
      read: async (cid, id) => this.read(sidOf(cid), id),
      list: async (cid) => this.of(sidOf(cid)),
      stop: (cid, id) => this.stop(sidOf(cid), id),
      stopSession: (id) => this.stopSession(sidOf(id)),
      waking: (id) => this.waking(sidOf(id)),
      onWaking: (fn) => this.onWaking(fn),
      relayTo: (r) => { this.relayer = r; },
      // (Stage 6.0r, D338) a lead's list of a linked session's tasks: the end of each log, its read cursor left as it is
      supervise: async (cid, detail) => bgSupervision(this.of(sidOf(cid)), (r) => this.logOf(r.id).read(0, BG_SUPERVISE_CHARS * 4, true).text, Date.now(), detail),
    };
  }
}
/** What a start spawns and keeps (launch, spawnTask). */
type Launch = { argv: readonly string[]; command: string; notify: boolean; quietMinutes?: number; kind?: string; key?: string; env?: Record<string, string>; heavy?: true; relay?: BgRelay };
/** (Stage 9.5i) A kind's stop: SIGINT, then SIGKILL after its interruptMs; none: at once. */
const interruptOf = (r: BgRecord): LongKill | undefined => { const ms = bgKindOf(r)?.interruptMs; return ms && ms > 0 ? { signal: "SIGINT", graceMs: ms } : undefined; };
const validLimit = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 1 && (n as number) <= MAX_BG_LIMIT;
/** The request id of the message about `batch` (its tasks in the order they ended). */
const tellIdOf = (batch: BgRecord[]) => `background:${batch.map((r) => r.id).join("+")}`;

/** The tasks and the tool's side, made before the agent (openAgent's `background`). */
export function backgroundService(deps: BackgroundDeps) {
  const tasks = new BackgroundTasks(deps);
  onSessionDeleted((cid) => tasks.dropSession(String(Number(cid))));
  return { tasks, tool: tasks.toolDeps(), close: () => tasks.close() };
}

export type BackgroundRouteDeps = {
  route: RouteFn; sessionRoute: SessionRouteFn; json: Json; log: Log; tasks: BackgroundTasks;
  registerState: RegisterStateFn; refreshState: RefreshStateFn;
  /** To every open stream; to the open streams of one session. */
  notify: (data: string, ev: string) => void; notifySession: (sid: string, data: string, ev: string) => void;
};

export function registerBackgroundRoutes({ route, sessionRoute, json, log, tasks, registerState, refreshState, notify, notifySession }: BackgroundRouteDeps): void {
  // (Stage 12.4a, D631) the lists' with each task's last lines (tasks.listView); the state's without (it is sent again on
  // every change of a task's: no log read then)
  const views = (sid: string, list = false) => tasks.of(sid).reverse().map((r) => (list ? tasks.listView(r) : tasks.view(r)));
  registerState("background", {
    order: 63, hub: true,
    load: async (conv) => {
      const sid = String(conv.id), list = views(sid);
      return list.length ? { background: { running: tasks.running(sid).length, limit: tasks.limit, tasks: list } } : {};
    },
  });
  const counts = new Map<string, number>();
  tasks.onChange = (sid) => {
    refreshState(sid, "background").catch(() => {});
    const n = tasks.running(sid).length;
    if ((counts.get(sid) ?? 0) === n) return;
    if (n) counts.set(sid, n); else counts.delete(sid);
    notify(JSON.stringify({ id: sid, running: n }), "background");
  };
  tasks.onOutput = (sid, id, from, to, text) => notifySession(sid, JSON.stringify({ id: sid, task: id, from, to, text: maskAll(text) }), "bg-output");

  sessionRoute("background", { sub: /^(?:stop|bg[a-z0-9]{1,20})$/ }, async ({ req, url, smallJson, conv, id, sub }) => {
    const sid = String(conv.id);
    if (req.method === "GET") {
      if (sub === undefined) return json(200, { enabled: tasks.enabled(), limit: tasks.limit, tasks: views(sid, true) });
      if (sub === "stop") return;
      const r = tasks.find(sid, sub);
      if (!r) return json(...refusalReply(refuse(Refusal, "no_such_task", "no such background task", { status: 404 }), "none"));
      const f = url.searchParams.get("from");
      if (f !== null && !/^\d{1,15}$/.test(f)) return json(...refusalReply(refuse(Refusal, "bad_background", "from is a byte offset", { status: 400 }), "none"));
      return json(200, { task: tasks.view(r), ...tasks.output(r, f === null ? undefined : Number(f)) });
    }
    if (req.method !== "POST" || sub !== "stop") return;
    const { body, error } = await smallJson(1024);
    if (error) return error;
    const want = body !== null && typeof body === "object" && !Array.isArray(body) ? body.id : undefined;
    if (typeof want !== "string" || !TASK_ID.test(want)) return json(...refusalReply(refuse(Refusal, "bad_background", "id is a background task's id", { status: 400 }), "none"));
    if (!tasks.find(sid, want)) return json(...refusalReply(refuse(Refusal, "no_such_task", "no such background task", { status: 404 }), "none"));
    log(`session ${id} background task ${want}: a person's stop`);
    const r = await tasks.stop(sid, want, "person");
    return json(200, { ok: true, task: r ? tasks.view(r) : null });
  });

  route("/api/background", {}, async ({ req, smallJson }) => {
    if (req.method === "GET") {
      const running = tasks.running().sort((a, b) => a.startedAt - b.startedAt).map((r) => ({ sessionId: r.sid, ...tasks.listView(r) }));
      return json(200, { enabled: tasks.enabled(), limit: tasks.limit, quietMinutes: tasks.quietMinutes, heavy: tasks.heavy, running });
    }
    if (req.method !== "POST") return json(405, { error: "method not allowed" });
    const { body, error } = await smallJson(256);
    if (error) return error;
    // {limit} and / or (Stage 4.9k) {quietMinutes} and / or (Stage 10.9g, D542) {heavy}
    const has = (k: string) => body !== null && typeof body === "object" && !Array.isArray(body) && Object.hasOwn(body, k);
    const n = body?.limit, q = body?.quietMinutes, h = body?.heavy;
    if ((has("limit") || !(has("quietMinutes") || has("heavy"))) && !validLimit(n)) return json(...refusalReply(refuse(Refusal, "bad_background_limit", `limit is a whole number from 1 to ${MAX_BG_LIMIT}`, { status: 400, params: { max: MAX_BG_LIMIT } }), "none"));
    if (has("quietMinutes") && !validQuietMinutes(q)) return json(...refusalReply(refuse(Refusal, "bad_background_quiet", `quietMinutes is a whole number from 0 (never) to ${MAX_BG_QUIET_MINUTES}`, { status: 400, params: { max: MAX_BG_QUIET_MINUTES } }), "none"));
    if (has("heavy") && !validHeavy(h)) return json(...refusalReply(refuse(Refusal, "bad_background_heavy", `heavy is a whole number from 1 to ${MAX_BG_HEAVY}`, { status: 400, params: { max: MAX_BG_HEAVY } }), "none"));
    tasks.setSettings({ ...(has("limit") ? { limit: n } : {}), ...(has("quietMinutes") ? { quietMinutes: q } : {}), ...(has("heavy") ? { heavy: h } : {}) });
    if (has("limit")) log(`background: up to ${n} running tasks per session`);
    if (has("quietMinutes")) log(`background: a task with no output for ${q} min is stopped${q ? "" : " (never)"}`);
    if (has("heavy")) log(`background: up to ${h} heavy tasks at once`);
    return json(200, { ok: true, limit: tasks.limit, quietMinutes: tasks.quietMinutes, heavy: tasks.heavy });
  });
  // messages a restart kept from being sent go now (the agent is up: this runs after openAgent)
  setTimeout(() => tasks.resume(), 0);
}
