/**
 * Antigravity on the server side (Stage 9.5j, D451; design .wt/notes/9.5/design-agy.md §1.3–1.4, §2, §3; src/agy.ts
 * builds what is run, src/agy-tool.ts is the tool). A user-approved exception (D451, like D133's MCP) to "no new host
 * execution": the server runs the owner's agy with a fixed argv (src/agy.ts agyRunArgv: no shell reads a value) through
 * the background tasks (src/features/background.ts startArgv: the session's folder or one inside it, the project's
 * environment plus agyRunEnv's names, its own process group, ended with the server by its lifeline), only when
 *  - the switches "antigravity" (off by default) and "background" are on;
 *  - the owner approved the run spec on Settings (POST /api/antigravity/approve {hash}: agySpecHash of the settings that
 *    decide what agy may do — path, mode, sandbox, approveEachRun, agent, useWorker, autoResume — and the argv's shape
 *    and the env's names); a change of one of them, also by hand in the file, leaves the approval "changed": no run;
 *  - while the setting approveEachRun is on (the default), the owner allowed the call's card (POST
 *    /api/sessions/:id/antigravity/allow {card, allow}): the call parks on AgyAllow (src/agy-tool.ts) as an Ask card does.
 * The approval and every card's answer log the peer's address (auth off: anyone who reaches the UI could answer; the
 * switch's description warns, user decision 2026-12-05).
 *
 * A run is a background task of kind "antigravity" (registerBgKind): its masked output, line by line, feeds AgyStream;
 * agy's init line gives the conversation id (kept at once in the run's sidecar, $PIAYN_HOME/data/antigravity/<sid>/
 * <bg id>.json, 600, so a log that drops its start still resumes) and the permission mode agy says it runs in: a known
 * mode other than the approved one (a project's or the owner's agy settings over the CLI's flag) stops the run at once
 * (SIGINT, then SIGKILL) and the agent is told why (agy_mode_mismatch). Its end message is agyEndText (the report's start
 * fenced, the tokens, a long conversation's advice). The task is kept beside the sidecar (<sha>.md, 600; agy never
 * reads it). The session's folder of these goes when the session is deleted for good (onSessionDeleted final, D449).
 *
 * A restart (D350: the run dies with the server; user decision 2026-12-05, design §3 (A)): at the next start every run the
 * stop left "lost" goes on in the same conversation, without a card (the owner allowed the run it continues), when the
 * setting autoResume is on, the approval is the one the run had, it has a conversation and it is not the third such
 * resume in a row; the session gets one message either way (request id "agy-resume:<old id>", placed once).
 *
 * Routes:
 *  - GET /api/antigravity -> {enabled, background, settings, hash, approval: "none" | "approved" | "changed", approvedAt?}
 *  - GET /api/antigravity/spec -> what the owner approves: {hash, path, binary?, argv (the task as <task>), env (names),
 *    cwd, mode, sandbox, approveEachRun, agent, useWorker, autoResume}
 *  - POST /api/antigravity/settings {<setting>: value, ...} -> the view (400 bad_agy_setting {setting})
 *  - POST /api/antigravity/approve {hash} -> the view (409 agy_spec_changed: not the spec's hash now); {hash: null}: withdrawn
 *  - POST /api/sessions/:id/antigravity/allow {card, allow} -> {ok} (409 agy_card_gone)
 *  - (Stage 9.5k) GET /api/antigravity/models | agents [?refresh=1] -> {models | agents: [...], at} (409 agy_off,
 *    agy_not_found; 502 agy_lookup_failed {error}); GET /api/antigravity/spec gets `version` while the switch is on.
 *  - (Stage 9.5k) GET /api/antigravity/worker -> workerView(); POST /api/antigravity/worker {action: "install", hash}
 *    (install or update: the hash of what the confirm window showed) | {action: "remove"} -> workerView() (400
 *    bad_agy_worker, 409 agy_off, agy_worker_changed, agy_worker_foreign, agy_worker_unsafe; the peer logged)
 *  - (Stage 9.5k) POST /api/sessions/:id/antigravity/<bg id>/steer {message} -> {ok, queued} (400 bad_agy_steer, 404
 *    agy_run_gone, 409 agy_steer_unavailable {reason: off | ended | no_conversation | not_worker | no_worker})
 *
 * The steer worker (Stage 9.5k, D451's third part; design §4; src/agy-worker.ts): the owner installs it with a click
 * (the content's hash kept as the approved one); a run whose agent setting is empty gets `--agent piayn-worker` while
 * useWorker is on and the folder is as approved — written again first when its files changed (repair), left out (and
 * the start's answer says so) when it is not there, not ours or not the approved content. A steer (the tool's, the
 * owner's route) goes to the run's conversation inbox, data/antigravity/inbox/<conversation>/, only while the run runs
 * with the worker; its hooks give it to agy before the next model call. The end message lists the owner's steers.
 *
 * The lookups (Stage 9.5k, D451's second part; design §5): `agy models | agents | --version` run only when the settings
 * sheet asks (never at boot, from the tool or before a run, never while the switch is off), through hostRun
 * (src/host-launch.ts: the project environment (hostToolEnv of the commands' HOME) and agyQueryEnv only, an empty
 * neutral cwd data/run/antigravity-cwd, its own group killed at AGY_LOOKUP_MS or by the lifeline, AGY_LOOKUP_BYTES of
 * output at most), one at a time per lookup, kept AGY_LOOKUP_KEEP_MS in memory (per agy binary and its mtime). What
 * agy prints is parsed and masked (src/agy.ts parseAgyModels...), never logged.
 *  - state (order 74, hub): {agyAsks: [card]} while the session's run cards wait (masked: display).
 *  - (Stage 9.5m, the run view; src/agy-steps.ts) GET /api/sessions/:id/antigravity -> {runs: [run]} (the newest first);
 *    GET /api/sessions/:id/antigravity/<bg>/steps?since=<rev>&gen=<gen>&tail=<n> -> {gen, rev, fresh, more, gone, earlier?,
 *    brief? (the task, when fresh), steps (changed since `since`), meta, summary, run, steer: {route, can, reason?}, steers}
 *    (masked: display; 400 bad_agy_steps, 404 no_such_task). A run's Stop is POST /api/sessions/:id/background/stop.
 */
import { createHash, randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { LiveDoc } from "@earendil-works/pi-durable";
import { context, getSession, onPersonMessage, onSessionDeleted, QueueFull, SendRefused, sendMessage, SessionGone, type Agent } from "../agent.ts";
import { AGY_WORKER_MARK, agyAgentsDir, agyInboxDir, agyQueueSteer, agySteers, agySteerTag, AgyWorkerError, agyWorkerContent, agyWorkerInstall, agyWorkerRemove, agyWorkerState, type AgyWorkerContent, type AgyWorkerState } from "../agy-worker.ts";
import { AGY_WORKER, AGY_CONVERSATION, AGY_DEFAULTS, AGY_MAX_TASK, AGY_RUN_ENV_NAMES, AgySettingError, AgyStream, agyBinary, agyEndData, agyEndText, agyFenced, agyQueryArgv, agyQueryEnv, agyReport, agyRunArgv, agyRunEnv, agySettings, agySpecHash, agyTextRefusal, agyVersionLine, parseAgyAgents, parseAgyModels, type AgyAgentEntry, type AgyModelEntry, type AgySettings } from "../agy.ts";
import { createStepParser, foldSummary, type StepParser } from "../agy-steps.ts";
import { AGY_EXTENSION, AgyAllow, agyCardId, agySlots, type AgyAllowValue, type AgyArgs, type AgyPrepared, type AgyToolDeps } from "../agy-tool.ts";
import { askingOf } from "../ask.ts";
import { BACKGROUND_EXTENSION, BG_KEY, BgRefused, bgDuration, bgLive, bgOutcome, READ_CHARS, registerBgKind, type BgRecord } from "../background.ts";
import { ONE_LINE, QUOTED, quote } from "../fence.ts";
import { fileIdentity } from "../github.ts";
import { writeFileAtomic } from "../home.ts";
import { hostRun } from "../host-launch.ts";
import { hostToolEnv } from "../host-shell.ts";
import { errLine, maskAll, maskClip, maskDeep } from "../mask.ts";
import type { BackgroundTasks } from "./background.ts";
import type { ExtensionSettings } from "./extensions.ts";
import type { Json, Log, RouteFn, SessionRouteFn } from "./route.ts";
import type { RefreshStateFn, RegisterStateFn } from "./state.ts";

export const AGY_KIND = "antigravity";
/** A stop (the agent's, a person's, the server's) asks agy to end (SIGINT) and kills it after this long. */
export const AGY_INTERRUPT_MS = 3000;
/** The end message reads this much of the log's end (agy's result line is the last one and can be long). */
export const AGY_END_BYTES = 1024 * 1024;
/** Restart resumes of one run in a row (the fourth is left to the agent). */
export const AGY_AUTO_RESUMES = 3;
/** Sidecars and tasks of runs that ended are kept this long. */
export const AGY_KEEP_MS = 30 * 24 * 3600_000;
/** What a restart's resume tells agy (fixed: it goes to Google). */
export const AGY_RESUME_TASK = "The host restarted and cut off your previous turn. Continue the same task from where you stopped. Check the current state of the files before redoing any step.";
/** A lookup's time limit, output cap (stdout and stderr each) and how long its answer is kept. */
export const AGY_LOOKUP_MS = 15_000;
export const AGY_LOOKUP_BYTES = 256 * 1024;
export const AGY_LOOKUP_KEEP_MS = 5 * 60_000;
export type AgyLookup = "models" | "agents" | "--version";
/** A lookup that gave nothing: `code` not_found (no agy) or failed (its exit, its time limit, too much output). */
export class AgyLookupError extends Error {
  constructor(readonly code: "not_found" | "failed", message: string) { super(message); }
}
const TASK_ID = /^bg[a-z0-9]{1,20}$/;
const SID = /^\d{1,15}$/;

/** A run's sidecar: what it ran with and what agy said (data/antigravity/<sid>/<id>.json). */
export type AgySide = {
  v: 1; id: string; sid: string; key: string; taskFile: string; folder: string; mode: string; model: string; effort: string;
  agent: string; specHash: string; createdAt: number; taskChars: number;
  conversation?: string; agyModel?: string; permissionMode?: string;
  resumedFrom?: string; resumedAs?: string;
  /** Restart resumes in a row that led to this run. */
  auto?: number;
  /** Its end message was made (an end of its own, not a restart's). */
  ended?: true;
  tokens?: number;
  /** piayn stopped it: agy said it runs in this mode. */
  stopped?: { mode: string };
  /** A restart cut it off: handled at the next start (as: the run that goes on; told: the session's message went). */
  lost?: { at: number; as?: string; told?: true };
};

/** agy's permission mode as one of the settings' (its "_" spelling too); undefined: one piayn does not know. */
export function agyModeOf(reported: string): string | undefined {
  const m = reported.trim().toLowerCase().replace(/_/g, "-");
  if (m === "plan" || m === "accept-edits" || m === "auto" || m === "skip-permissions") return m;
  if (m === "dangerously-skip-permissions" || m === "bypass-permissions") return "skip-permissions";
  return undefined;
}

/** (Stage 10.5r, SR5 O9) The agy file an approval pinned: the path run, its realpath, identity (src/github.ts fileIdentity) and sha256. */
type AgyBinPin = { path: string; real: string; identity: string; sha256: string };
type AgyFile = { settings: AgySettings; approved?: { hash: string; at: number; bin?: AgyBinPin }; worker?: { hash: string; at: number } };
/** The pin of agy's file now (undefined: no such file). */
function agyBinPin(path: string): AgyBinPin | undefined {
  let real = "";
  try { real = realpathSync(path); } catch { return undefined; }
  const identity = fileIdentity(real);
  if (!identity) return undefined;
  try { return { path, real, identity, sha256: createHash("sha256").update(readFileSync(real)).digest("hex") }; } catch { return undefined; }
}
const isBinPin = (b: any): b is AgyBinPin => !!b && ["path", "real", "identity"].every((k) => typeof b[k] === "string" && b[k]) && typeof b.sha256 === "string" && HASH.test(b.sha256);
/** Why a run cannot be steered now (the route's 409 reason). */
export type AgySteerWhy = "off" | "ended" | "no_conversation" | "not_worker" | "no_worker";
const STEER_WHY: Record<AgySteerWhy, (id: string) => string> = {
  off: () => "Antigravity is off (Settings > Extensions).",
  ended: (id) => `Antigravity run ${id} has ended: resume it (action resume, id ${id}) with the update instead.`,
  no_conversation: (id) => `Antigravity run ${id} has not printed its conversation id yet: try again shortly.`,
  not_worker: (id) => `Antigravity run ${id} does not run piayn's worker agent, whose hooks deliver steering messages: wait for its message and resume it with the update, or stop it and resume it.`,
  no_worker: () => "piayn's worker agent for Antigravity is not installed now (Settings > Extensions > Antigravity): stop the run and resume it with the update instead.",
};
const HASH = /^[0-9a-f]{64}$/;
/** (Stage 9.5m) A viewed run's parser: where it read the log to, its generation, the bytes the log dropped before it read them. */
type AgyView = { parser: StepParser; at: number; gen: string; gone: number; ended: boolean };
/** Runs whose parsers are kept (the least recently viewed goes), and the most of a log one view call reads. */
export const AGY_VIEWS = 12;
export const AGY_VIEW_READ = 8 * 1024 * 1024;
/** Steps a fresh view gets (the newest; the view asks for earlier ones). */
export const AGY_VIEW_TAIL = 300;
export type AgyApproval = "none" | "approved" | "changed";

export type AntigravityDeps = {
  tasks: BackgroundTasks; extensions: Pick<ExtensionSettings, "isEnabled">; log: Log; dataDir: string; agent: () => Agent;
  /** The server's environment (agy's binary, the variables a run gets). */
  env?: Record<string, string | undefined>;
  /** (Stage 9.5k) The HOME of the projects' commands (the lookups' HOME), data/run and its pgids (hostRun). */
  hostHome: string; runDir: string; pgids: string;
};

let current: AntigravityService | undefined;
// the kind (once per process; the service that is open answers it)
registerBgKind(AGY_KIND, {
  end: (r, output, now) => current?.end(r, output, now) ?? { text: "" },
  observe: (r) => current?.observe(r),
  interruptMs: AGY_INTERRUPT_MS,
  endBytes: AGY_END_BYTES,
});

export class AntigravityService {
  readonly dir: string;
  private readonly file: string;
  private data: AgyFile;
  private sides = new Map<string, AgySide>();
  /** Runs being started: the sidecar a run's observer makes before startArgv answers (by the task's key). */
  private pending = new Map<string, Omit<AgySide, "id">>();
  private readonly env: Record<string, string | undefined>;
  private looked = new Map<AgyLookup, { key: string; at: number; value: unknown }>();
  private looking = new Map<AgyLookup, Promise<{ value: unknown; at: number }>>();
  /** The worker's writes (install, remove, repair), one at a time. */
  private writing: Promise<unknown> = Promise.resolve();

  constructor(private deps: AntigravityDeps) {
    this.dir = join(deps.dataDir, "antigravity");
    this.file = join(this.dir, "settings.json");
    this.env = deps.env ?? process.env;
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    let raw: any;
    try { raw = JSON.parse(readFileSync(this.file, "utf8")); } catch { raw = undefined; }
    let settings = AGY_DEFAULTS;
    if (raw?.settings !== undefined) {
      try { settings = agySettings(raw.settings); } catch (e) { deps.log(`antigravity: settings not read (${errLine(e)}): the defaults`); }
    }
    const a = raw?.approved;
    const w = raw?.worker;
    this.data = {
      settings,
      ...(a && typeof a.hash === "string" && HASH.test(a.hash) && Number.isFinite(a.at) ? { approved: { hash: a.hash, at: a.at, ...(isBinPin(a.bin) ? { bin: { path: a.bin.path, real: a.bin.real, identity: a.bin.identity, sha256: a.bin.sha256 } } : {}) } } : {}),
      ...(w && typeof w.hash === "string" && HASH.test(w.hash) && Number.isFinite(w.at) ? { worker: { hash: w.hash, at: w.at } } : {}),
    };
    current = this;
  }

  // ---- settings and approval ----
  get settings(): AgySettings { return this.data.settings; }
  hash(): string { return agySpecHash(this.data.settings); }
  /**
   * (Stage 10.5r, SR5 O9) "changed" also when agy's file is not the one the approval pinned (another path, realpath or
   * sha256 — the owner's settings named a path, and a user-writable agy could be swapped): approving again trusts the
   * file there now. An approval without a pin (an older piayn's, or agy not there when approved) pins it here.
   */
  approval(): AgyApproval {
    const a = this.data.approved;
    if (!a) return "none";
    if (a.hash !== this.hash()) return "changed";
    return this.binChanged() ? "changed" : "approved";
  }
  /** Whether agy's file (when there is one) is not the approved one; a missing pin is taken now, a moved identity with the same bytes updated. */
  private binChanged(): boolean {
    const a = this.data.approved, bin = this.binary();
    if (!a || !bin) return false; // (no agy: a run answers "not found")
    if (!a.bin) {
      const pin = agyBinPin(bin);
      if (pin) { this.data = { ...this.data, approved: { ...a, bin: pin } }; try { this.saveFile(); } catch {} }
      return false;
    }
    let real = "";
    try { real = realpathSync(bin); } catch { return true; }
    if (bin !== a.bin.path || real !== a.bin.real) return true;
    const identity = fileIdentity(real);
    if (!identity) return true;
    if (identity === a.bin.identity) return false;
    let sha = "";
    try { sha = createHash("sha256").update(readFileSync(real)).digest("hex"); } catch { return true; }
    if (sha !== a.bin.sha256) return true;
    this.data = { ...this.data, approved: { ...a, bin: { ...a.bin, identity } } };
    try { this.saveFile(); } catch {}
    return false;
  }
  enabled(): boolean { return this.deps.extensions.isEnabled(AGY_EXTENSION) && this.deps.extensions.isEnabled(BACKGROUND_EXTENSION); }
  private saveFile(): void { writeFileAtomic(this.file, JSON.stringify(this.data)); }
  /** Changes the settings (what `raw` does not give stays); throws AgySettingError. */
  setSettings(raw: unknown): void {
    this.data = { ...this.data, settings: agySettings(raw, this.data.settings) };
    this.saveFile();
  }
  /** Approves the spec whose hash the owner saw (false: it is not the spec's now); null withdraws the approval. */
  approve(hash: string | null): boolean {
    if (hash === null) { const { approved: _, ...rest } = this.data; this.data = rest; this.saveFile(); return true; }
    if (hash !== this.hash()) return false;
    const bin = this.binary(), pin = bin ? agyBinPin(bin) : undefined;
    this.data = { ...this.data, approved: { hash, at: Date.now(), ...(pin ? { bin: pin } : {}) } };
    this.saveFile();
    return true;
  }
  binary(): string | undefined { return agyBinary(this.data.settings.path, this.env); }
  view() {
    const a = this.approval();
    return { enabled: this.deps.extensions.isEnabled(AGY_EXTENSION), background: this.deps.extensions.isEnabled(BACKGROUND_EXTENSION), settings: this.data.settings, hash: this.hash(), approval: a, ...(this.data.approved ? { approvedAt: this.data.approved.at } : {}), worker: this.workerState() };
  }

  // ---- the steer worker (Stage 9.5k) ----
  private inboxRoot(): string { return join(this.dir, "inbox"); }
  /** What an install writes now (throws AgyWorkerError unsafe_path). */
  private workerContent(): AgyWorkerContent { return agyWorkerContent(this.deps.hostHome); }
  workerState(): AgyWorkerState | "unsafe" {
    try { return agyWorkerState(this.workerContent(), this.data.worker?.hash); } catch { return "unsafe"; }
  }
  /** The settings sheet's worker card and its confirm window: the state, the folder, each file's hash, the hook commands. */
  workerView() {
    const approved = this.data.worker ? { approvedHash: this.data.worker.hash, installedAt: this.data.worker.at } : {};
    let c: AgyWorkerContent;
    try { c = this.workerContent(); } catch (e) { return { state: "unsafe" as const, error: errLine(e), dir: join(agyAgentsDir(this.deps.hostHome), AGY_WORKER), ...approved }; }
    const sha = (t: string) => createHash("sha256").update(t).digest("hex");
    return {
      state: agyWorkerState(c, this.data.worker?.hash), dir: c.dir, hash: c.hash, ...approved, bun: c.bun, hooks: c.hooks, mark: AGY_WORKER_MARK,
      files: c.files.map((f) => ({ path: f.path, sha256: sha(f.text), bytes: Buffer.byteLength(f.text) })),
    };
  }
  private serial<T>(f: () => T): Promise<T> {
    const run = this.writing.then(f);
    this.writing = run.catch(() => {});
    return run;
  }
  /** The owner's click: install (or update) the content whose hash the confirm window showed. Throws AgyWorkerError. */
  workerInstall(hash: string): Promise<void> {
    return this.serial(() => {
      const c = this.workerContent();
      if (hash !== c.hash) throw new AgyWorkerError("changed", "What piayn would install changed since it was shown: look at it again.");
      agyWorkerInstall(c);
      this.data = { ...this.data, worker: { hash: c.hash, at: Date.now() } };
      this.saveFile();
    });
  }
  /** The owner's click: remove the folder (ours only) and the approval. Throws AgyWorkerError foreign. */
  workerRemove(): Promise<boolean> {
    return this.serial(() => {
      const gone = agyWorkerRemove(join(agyAgentsDir(this.deps.hostHome), AGY_WORKER));
      const { worker: _, ...rest } = this.data;
      this.data = rest;
      this.saveFile();
      return gone;
    });
  }
  /**
   * The agent a run gets (design §4.2): the owner's setting; else, while useWorker, the worker when its folder is the
   * approved content (written again first when its files changed); else none and a note for the start's answer.
   */
  private runAgent(): Promise<{ agent?: string; note?: string }> {
    const s = this.settings;
    if (s.agent) return Promise.resolve({ agent: s.agent });
    if (!s.useWorker) return Promise.resolve({});
    const without = (why: string) => ({ note: ` It runs without piayn's worker agent (${why}), so a steer cannot reach it.` });
    return this.serial(() => {
      let c: AgyWorkerContent;
      try { c = this.workerContent(); } catch { return without("its folder's path cannot be written in its hooks"); }
      const st = agyWorkerState(c, this.data.worker?.hash);
      if (st === "installed") return { agent: AGY_WORKER };
      if (st === "changed") {
        agyWorkerInstall(c);
        this.deps.log("antigravity: the worker agent was repaired (its files had changed since the owner installed it)");
        return { agent: AGY_WORKER };
      }
      return without(st === "none" ? "the owner has not installed it" : st === "outdated" ? "the owner has to update it in Settings" : "a folder of that name is the owner's own");
    }).catch((e) => { this.deps.log(`antigravity: the worker agent not usable: ${errLine(e)}`); return without("it could not be checked"); });
  }
  /** Whether run `id` can be steered now, and where its messages go. */
  private steerable(sid: string, id: string): { dir: string } | { reason: AgySteerWhy } | undefined {
    const side = this.side(sid, id);
    if (!side) return undefined;
    if (!this.enabled()) return { reason: "off" };
    const r = this.deps.tasks.find(sid, id);
    if (!r || !bgLive(r.status)) return { reason: "ended" };
    if (!side.conversation) return { reason: "no_conversation" };
    if (side.agent !== AGY_WORKER) return { reason: "not_worker" };
    const st = this.workerState();
    if (st !== "installed" && st !== "changed") return { reason: "no_worker" };
    const dir = agyInboxDir(this.inboxRoot(), side.conversation);
    return dir ? { dir } : { reason: "no_conversation" };
  }
  /** (the run view, Stage 9.5m) Whether run `id` of session `sid` can be steered now; undefined: no such run. */
  steerState(sid: string, id: string): { can: boolean; reason?: AgySteerWhy } | undefined {
    const s = this.steerable(sid, id);
    return !s ? undefined : "dir" in s ? { can: true } : { can: false, reason: s.reason };
  }
  /** (the run view, Stage 9.5m) The steers run `id` was sent while it ran (masked), oldest first. */
  steersOf(sid: string, id: string) {
    const side = this.side(sid, id), r = this.deps.tasks.find(sid, id);
    const dir = side?.conversation ? agyInboxDir(this.inboxRoot(), side.conversation) : undefined;
    if (!dir || !r) return [];
    return agySteers(dir, r.startedAt, r.endedAt ?? Infinity).map((x) => ({ ts: x.ts, from: x.from, message: maskAll(x.message), delivered: x.delivered }));
  }
  /**
   * Queues a steer for run `id` (`tag`: the same call or request queues it once). The text refused, the reason, or the
   * queued file's name; undefined: no such run.
   */
  steer(sid: string, id: string, message: unknown, from: "agent" | "owner", tag: string): { refused: string } | { reason: AgySteerWhy } | { queued: string | false } | undefined {
    const s = this.steerable(sid, id);
    if (!s) return undefined;
    const why = agyTextRefusal(message, "message");
    if (why) return { refused: why };
    if (!("dir" in s)) return s;
    const queued = agyQueueSteer(s.dir, agySteerTag(tag), from, String(message).trim());
    if (queued) this.deps.log(`session ${sid} antigravity run ${id} steered by the ${from === "owner" ? "owner" : "agent"} (${String(message).trim().length} characters)`);
    return { queued };
  }
  /**
   * (Stage 9.5k) A lookup's answer: kept (AGY_LOOKUP_KEEP_MS, the same binary and mtime) unless `refresh`; else agy is
   * run (one run per lookup at a time: a second asker waits for the first's). Throws AgyLookupError.
   */
  async lookup<T>(what: AgyLookup, parse: (stdout: string) => T, refresh = false): Promise<{ value: T; at: number }> {
    const bin = this.binary();
    if (!bin) throw new AgyLookupError("not_found", "The Antigravity CLI was not found on this computer.");
    let key = bin;
    try { const real = realpathSync(bin); key = `${real}\0${statSync(real).mtimeMs}`; } catch {}
    const had = this.looked.get(what);
    if (!refresh && had && had.key === key && Date.now() - had.at < AGY_LOOKUP_KEEP_MS) return { value: had.value as T, at: had.at };
    const flying = this.looking.get(what);
    if (flying) return flying as Promise<{ value: T; at: number }>;
    const run = this.queryOnce(bin, what).then((out) => {
      const value = parse(out), at = Date.now();
      this.looked.set(what, { key, at, value });
      if (what !== "--version") this.deps.log(`antigravity: agy ${what} looked up (${Array.isArray(value) ? value.length : 0} entries)`);
      return { value, at };
    }, (e) => {
      this.deps.log(`antigravity: agy ${what} lookup failed${e instanceof AgyLookupError ? "" : `: ${errLine(e)}`}`);
      throw e;
    }).finally(() => this.looking.delete(what));
    this.looking.set(what, run);
    return run as Promise<{ value: T; at: number }>;
  }
  models(refresh = false) { return this.lookup<AgyModelEntry[]>("models", parseAgyModels, refresh); }
  agents(refresh = false) { return this.lookup<AgyAgentEntry[]>("agents", parseAgyAgents, refresh); }
  /** A lookup's stdout (raw: parsed and masked by the caller), or AgyLookupError. */
  private async queryOnce(bin: string, what: AgyLookup): Promise<string> {
    const cwd = join(this.deps.runDir, "antigravity-cwd");
    mkdirSync(cwd, { recursive: true, mode: 0o700 });
    const st = lstatSync(cwd);
    if (!st.isDirectory() || st.isSymbolicLink()) throw new AgyLookupError("failed", "The lookups' folder is not a folder.");
    const ms = Number(this.env.PIAYN_AGY_LOOKUP_MS);
    const timeoutMs = Number.isSafeInteger(ms) && ms >= 100 && ms <= AGY_LOOKUP_MS ? ms : AGY_LOOKUP_MS;
    const r = await hostRun({ argv: agyQueryArgv(bin, what), env: { ...hostToolEnv(this.deps.hostHome, this.env), ...agyQueryEnv(this.env) }, cwd, pgids: this.deps.pgids, tag: "antigravity", timeoutMs, maxBytes: AGY_LOOKUP_BYTES });
    const name = `agy ${what}`;
    if (r.timedOut) throw new AgyLookupError("failed", `${name} did not answer in ${Math.round(timeoutMs / 1000)} s.`);
    if (r.truncated) throw new AgyLookupError("failed", `${name} printed more than ${AGY_LOOKUP_BYTES / 1024} KiB.`);
    if (r.code !== 0) {
      const tail = (r.stderr.trim() || r.stdout.trim()).split("\n").slice(-3).join(" / ");
      throw new AgyLookupError("failed", `${name} failed (exit ${r.code ?? "killed"})${tail ? `: ${maskClip(tail, 300, ONE_LINE)}` : "."}`);
    }
    return r.stdout;
  }

  /** What the owner approves (the confirm window): the spec, its hash, the argv with the task's place shown. */
  async spec() {
    const s = this.data.settings, bin = this.binary();
    // (Stage 9.5k) agy's version line while the switch is on (the sheet is open: a lookup, kept as the others)
    let version: string | undefined;
    if (bin && this.deps.extensions.isEnabled(AGY_EXTENSION)) version = await this.lookup("--version", agyVersionLine).then((v) => v.value || undefined, () => undefined);
    let argv: string[] = [];
    try {
      // (Stage 9.5k) the worker's --agent while useWorker and it is installed (repaired before a run when changed)
      const w = this.workerState(), agent = s.agent || (s.useWorker && (w === "installed" || w === "changed") ? AGY_WORKER : undefined);
      argv = agyRunArgv({ agy: bin ?? "/", mode: s.mode, sandbox: s.sandbox, model: s.model || undefined, effort: s.effort, agent, timeLimitMinutes: s.timeLimitMinutes, task: "<task>" });
      if (!bin) argv[4] = s.path || "<not found>";
    } catch {}
    return {
      hash: this.hash(), path: s.path, ...(bin ? { binary: bin } : {}), ...(version ? { version } : {}), argv, env: [...AGY_RUN_ENV_NAMES],
      cwd: "the session's folder, or a folder inside it", mode: s.mode, sandbox: s.sandbox, approveEachRun: s.approveEachRun,
      agent: s.agent, useWorker: s.useWorker, autoResume: s.autoResume, worker: this.workerState(),
    };
  }

  // ---- sidecars ----
  private sideDir(sid: string): string { return join(this.dir, sid); }
  private sidePath(sid: string, id: string): string { return join(this.sideDir(sid), `${id}.json`); }
  side(sid: string, id: string): AgySide | undefined {
    if (!SID.test(sid) || !TASK_ID.test(id)) return undefined;
    const had = this.sides.get(id);
    if (had) return had;
    try {
      const s = JSON.parse(readFileSync(this.sidePath(sid, id), "utf8"));
      if (s?.v !== 1 || s.id !== id || s.sid !== sid) return undefined;
      this.sides.set(id, s);
      return s;
    } catch { return undefined; }
  }
  saveSide(s: AgySide): void {
    this.sides.set(s.id, s);
    try {
      mkdirSync(this.sideDir(s.sid), { recursive: true, mode: 0o700 });
      writeFileAtomic(this.sidePath(s.sid, s.id), JSON.stringify(s));
    } catch (e) { this.deps.log(`antigravity: run ${s.id}'s sidecar not saved: ${errLine(e)}`); }
  }
  /** The session's runs (their sidecars), the oldest first. */
  sidesOf(sid: string): AgySide[] {
    if (!SID.test(sid)) return [];
    let names: string[] = [];
    try { names = readdirSync(this.sideDir(sid)); } catch { return []; }
    return names.map((n) => /^(bg[a-z0-9]{1,20})\.json$/.exec(n)?.[1]).filter((id): id is string => !!id).map((id) => this.side(sid, id)).filter((s): s is AgySide => !!s).sort((a, b) => a.createdAt - b.createdAt);
  }
  /** A run's sidecar: kept, on disk, or made from its start's (pending). */
  private sideFor(r: BgRecord): AgySide | undefined {
    const had = this.side(r.sid, r.id);
    if (had) return had;
    const p = r.key ? this.pending.get(r.key) : undefined;
    if (!p) return undefined;
    const s: AgySide = { ...p, id: r.id };
    this.saveSide(s);
    return s;
  }

  // ---- the kind: observer and end ----
  observe(r: BgRecord) {
    const side = this.sideFor(r);
    if (!side) return undefined;
    const stream = new AgyStream();
    let checked = false;
    return {
      line: (l: string) => {
        stream.line(l);
        const st = stream.state;
        if (st.conversationId && side.conversation !== st.conversationId) {
          side.conversation = st.conversationId;
          if (st.model) side.agyModel = maskClip(st.model, 120, ONE_LINE);
          this.saveSide(side);
        }
        if (checked || st.permissionMode === undefined) return;
        checked = true;
        side.permissionMode = maskClip(st.permissionMode, 60, ONE_LINE);
        const mode = agyModeOf(st.permissionMode);
        if (mode && mode !== side.mode) {
          side.stopped = { mode: side.permissionMode };
          this.deps.log(`session ${r.sid} antigravity run ${r.id} stopped: agy runs in mode ${side.permissionMode}, the approved mode is ${side.mode} (agy_mode_mismatch)`);
          void this.deps.tasks.stop(r.sid, r.id, "agent", { tell: true });
        } else if (!mode) this.deps.log(`session ${r.sid} antigravity run ${r.id}: agy says permission mode ${side.permissionMode}, which piayn does not know`);
        this.saveSide(side);
      },
    };
  }
  end(r: BgRecord, output: string, now: number): { text: string; data?: Record<string, unknown> } {
    const side = this.sideFor(r);
    const data = agyEndData(output);
    if (side) {
      side.ended = true;
      const t = (data.tokens as any) ?? undefined;
      if (t) side.tokens = t.total || t.input + t.output + t.thinking;
      if (!side.conversation && typeof data.conversation === "string") side.conversation = data.conversation;
      this.saveSide(side);
    }
    const extra: string[] = [];
    if (side?.stopped) extra.push(`piayn stopped it: Antigravity said it runs in permission mode ${quote(maskClip(side.stopped.mode, 40, QUOTED))}, not the ${side.mode} mode the owner approved (an Antigravity settings file of the project or the owner sets it). Nothing more ran; tell the owner (agy_mode_mismatch).`);
    const conv = side?.conversation;
    // (Stage 9.5k) the owner's steers from the run view: the agent did not send them and may not know of them
    const inbox = conv ? agyInboxDir(this.inboxRoot(), conv) : undefined;
    const own = inbox ? agySteers(inbox, r.startedAt, r.endedAt ?? now).filter((x) => x.from === "owner") : [];
    if (own.length) extra.push(`The owner steered this run (${own.length} ${own.length === 1 ? "message; take it" : "messages; take them"} as the owner's own words):`, ...own.map((x) => `- ${x.delivered ? "delivered" : "queued, not delivered yet"}: ${quote(maskClip(x.message, 600, QUOTED))}`));
    const chain = conv ? this.sidesOf(r.sid).filter((s) => s.conversation === conv).reduce((c, s) => ({ runs: c.runs + 1, tokens: c.tokens + (s.tokens ?? 0) }), { runs: 0, tokens: 0 }) : undefined;
    return { text: agyEndText(r, output, { now, ...(chain ? { chain } : {}), extra }), data: { ...data, ...(side ? { mode: side.mode } : {}), ...(side?.stopped ? { stopped: "mode" } : {}) } };
  }

  // ---- the tool's side ----
  /** A start's or resume's checks (in this order: switches, approval, agy found, the task, the folder, the conversation). */
  async prepare(cid: string, args: AgyArgs): Promise<AgyPrepared | string> {
    const sid = String(Number(cid));
    if (!this.enabled()) return "Antigravity is off (Settings > Extensions: Antigravity, and Background tasks).";
    const a = this.approval();
    if (a === "none") return "The owner has not approved how piayn runs Antigravity yet (Settings > Extensions > Antigravity). Do not try again until they have.";
    if (a === "changed" && this.data.approved?.hash === this.hash()) return "The Antigravity CLI's file is not the one the owner approved (agy_pin_changed): the owner approves again (Settings > Extensions > Antigravity) to trust the file there now. Do not try again until they have.";
    if (a === "changed") return "Antigravity's settings changed since the owner approved them: the owner approves them again (Settings > Extensions > Antigravity) before a run.";
    if (!this.binary()) return "The Antigravity CLI was not found on this computer (Settings > Extensions > Antigravity: its path).";
    const why = agyTextRefusal(args.task, "task");
    if (why) return why;
    const task = String(args.task);
    if (args.action === "start") {
      const f = args.folder;
      if (f !== undefined && (typeof f !== "string" || f.includes("\0") || isAbsolute(f) || f.length > 4096)) return "folder is a folder inside the session's folder, relative to it.";
      return { askFirst: this.settings.approveEachRun, action: "start", task, folder: typeof f === "string" && f.trim() ? f.trim() : "", hash: this.hash() };
    }
    const id = typeof args.id === "string" ? args.id.trim() : "";
    let from: AgySide | undefined;
    if (TASK_ID.test(id)) {
      from = this.side(sid, id);
      if (!from) return `There is no Antigravity run ${id} in this session.`;
      if (!from.conversation) return `Run ${id} has no conversation to resume (it ended before Antigravity started one): start a new run.`;
    } else if (AGY_CONVERSATION.test(id)) {
      from = this.sidesOf(sid).filter((s) => s.conversation === id.toLowerCase()).at(-1);
      if (!from) return `No Antigravity run of this session had conversation ${id}: only this session's conversations can be resumed.`;
    } else return "resume needs id: a run's id (from start or list) or its conversation's.";
    const conv = from.conversation!;
    const busy = this.sidesOf(sid).find((s) => s.conversation === conv && (() => { const r = this.deps.tasks.find(sid, s.id); return r && bgLive(r.status); })());
    if (busy) return `Run ${busy.id} of that conversation is still going: wait for its message, or stop it first.`;
    return { askFirst: this.settings.approveEachRun, action: "resume", task, folder: from.folder, conversation: conv, resumedFrom: from.id, hash: this.hash() };
  }
  /** Starts a prepared run (the call's `key`: a call run again finds its run). The tool's text. */
  async launch(cid: string, key: string, p: AgyPrepared, o: { auto?: number } = {}): Promise<string> {
    const sid = String(Number(cid));
    if (!this.enabled()) return "Antigravity is off (Settings > Extensions).";
    if (this.approval() !== "approved" || p.hash !== this.hash()) return "Antigravity's settings changed while the run waited: the owner approves them again before a run.";
    const bgKey = BG_KEY.test(`agy:${key}`) ? `agy:${key}` : `agy:${createHash("sha256").update(key).digest("hex").slice(0, 40)}`;
    const had = this.deps.tasks.findKey(sid, bgKey);
    if (had) return this.startedText(had, this.side(sid, had.id));
    const bin = this.binary();
    if (!bin) return "The Antigravity CLI was not found on this computer (Settings > Extensions > Antigravity: its path).";
    const s = this.settings, task = String(p.task), conversation = typeof p.conversation === "string" ? p.conversation : undefined;
    const how = await this.runAgent();
    const taskFile = `${createHash("sha256").update(bgKey).digest("hex").slice(0, 24)}.md`;
    const base: Omit<AgySide, "id"> = {
      v: 1, sid, key: bgKey, taskFile, folder: String(p.folder ?? ""), mode: s.mode, model: s.model, effort: s.effort, agent: how.agent ?? "",
      specHash: this.hash(), createdAt: Date.now(), taskChars: task.length,
      ...(conversation ? { conversation } : {}), ...(typeof p.resumedFrom === "string" ? { resumedFrom: p.resumedFrom } : {}), ...(o.auto ? { auto: o.auto } : {}),
    };
    let argv: string[], env: Record<string, string>;
    try {
      argv = agyRunArgv({ agy: bin, mode: s.mode, sandbox: s.sandbox, model: s.model || undefined, effort: s.effort, agent: how.agent, timeLimitMinutes: s.timeLimitMinutes, conversation, task });
      env = agyRunEnv({ inbox: join(this.dir, "inbox"), autoCompact: s.autoCompact }, this.env);
    } catch (e) { return `Antigravity cannot run with these settings: ${errLine(e)}`; }
    try {
      mkdirSync(this.sideDir(sid), { recursive: true, mode: 0o700 });
      writeFileAtomic(join(this.sideDir(sid), taskFile), task);
    } catch (e) { this.deps.log(`antigravity: a task not kept: ${errLine(e)}`); }
    this.pending.set(bgKey, base);
    let r: BgRecord;
    try {
      r = await this.deps.tasks.startArgv(cid, { kind: AGY_KIND, key: bgKey, argv, command: `agy (Antigravity run, task ${task.length} characters)`, env, ...(base.folder ? { folder: base.folder } : {}), notify: true, ...(s.timeLimitMinutes > 0 ? { quietMinutes: Math.max(s.timeLimitMinutes, 5) } : {}) });
    } catch (e) {
      if (e instanceof BgRefused) return e.message;
      throw e;
    } finally { this.pending.delete(bgKey); }
    if (r.status === "failed") return `Antigravity could not start: ${bgOutcome(r)}.`;
    const side = this.side(sid, r.id) ?? (() => { const n: AgySide = { ...base, id: r.id }; this.saveSide(n); return n; })();
    if (side.resumedFrom) {
      const prev = this.side(sid, side.resumedFrom);
      if (prev) { prev.resumedAs = r.id; this.saveSide(prev); }
    }
    this.deps.log(`session ${sid} antigravity run ${r.id} started (mode ${s.mode}${how.agent ? `, agent ${how.agent}` : ""}${conversation ? ", resuming a conversation" : ""}, task ${task.length} characters${o.auto ? `, restart resume ${o.auto}` : ""})`);
    return this.startedText(r, side) + (how.note ?? "");
  }
  private startedText(r: BgRecord, side: AgySide | undefined): string {
    const s = side ?? undefined;
    const how = s ? ` (mode ${s.mode}${s.model ? `, model ${s.model}` : ""}${s.agent ? `, agent ${s.agent}` : ""})` : "";
    const conv = s?.resumedFrom ? `, going on with run ${s.resumedFrom}'s conversation` : "";
    if (!bgLive(r.status)) return `Antigravity run ${r.id} started${conv} and has since ${bgOutcome(r)}. Read it with action output, id ${r.id}.`;
    return `Started Antigravity run ${r.id} in ${r.cwd}${how}${conv}. You get a message when it ends; read its progress meanwhile with action output, id ${r.id}.`;
  }
  /** output, list, stop, steer (`key`: the call's, so a call run again queues its steer once). */
  async act(cid: string, args: AgyArgs, key = randomUUID()): Promise<string> {
    const sid = String(Number(cid)), now = Date.now();
    const action = args.action;
    if (action === "list") {
      const all = this.sidesOf(sid);
      if (!all.length) return "No Antigravity runs in this session.";
      return all.map((s) => {
        const r = this.deps.tasks.find(sid, s.id);
        const how = r ? `${bgOutcome(r)}, ${bgLive(r.status) ? "for" : "after"} ${bgDuration((r.endedAt ?? now) - r.startedAt)}` : "ended (its record is gone)";
        return `${s.id}: ${how} · ${s.conversation ? `conversation ${s.conversation}` : "no conversation yet"} · folder ${s.folder || "."}${s.resumedFrom ? ` · resumes ${s.resumedFrom}` : ""}${s.resumedAs ? ` · resumed as ${s.resumedAs}` : ""}`;
      }).join("\n");
    }
    if (action !== "output" && action !== "stop" && action !== "steer") return "action is one of start, resume, steer, output, list, stop.";
    const id = typeof args.id === "string" ? args.id.trim() : "";
    if (!id) return `${action} needs a run's id (from start or list).`;
    const side = this.side(sid, id);
    if (!side) return `There is no Antigravity run ${id} in this session.`;
    if (action === "steer") {
      const got = this.steer(sid, id, args.message, "agent", `agent:${key}`)!;
      if ("refused" in got) return got.refused;
      if ("reason" in got) return STEER_WHY[got.reason](id);
      if (!got.queued) return `Antigravity run ${id} already has this message.`;
      return `Queued for Antigravity run ${id}: piayn's worker agent gives it to the run before its next model call. If the run ends first, a run that resumes its conversation gets it.`;
    }
    if (action === "stop") {
      const r = await this.deps.tasks.stop(sid, id, "agent");
      if (!r) return `Run ${id}'s record is gone: it ended long ago.`;
      return r.status === "stopped" ? `Stopped Antigravity run ${id} (asked to end, then ended).` : `Run ${id} had already ended: ${bgOutcome(r)}.`;
    }
    const got = this.deps.tasks.readLines(sid, id, READ_CHARS);
    if (!got) return `Run ${id}'s output is gone with its record; resume its conversation with action resume, id ${id}.`;
    const head = `${id}: ${bgOutcome(got.r)}, ${bgLive(got.r.status) ? "for" : "after"} ${bgDuration((got.r.endedAt ?? now) - got.r.startedAt)}.`;
    const skipped = got.skipped > 0 ? `\n[${got.skipped} bytes before this not shown: past what a read gives, or dropped from a log that grew too long]` : "";
    if (!got.text) return `${head}${skipped} Nothing new since the last read.`;
    const body = args.raw === true ? agyFenced(maskAll(got.text)) : agyReport(got.text) || agyFenced(maskAll(got.text));
    return `${head}${skipped}\n${body}`;
  }
  tool(): Omit<AgyToolDeps, "meta"> {
    return {
      prepare: (cid, args) => this.prepare(cid, args),
      launch: (cid, key, p) => this.launch(cid, key, p),
      act: (cid, args, key) => this.act(cid, args, key),
      closed: (sid, id) => this.deps.log(`session ${sid}: antigravity card ${id} closed (its call was stopped)`),
    };
  }

  // ---- the run view (Stage 9.5m, design §6.1) ----
  private views = new Map<string, AgyView>();
  /** A run as the view lists it (its background record's status, or "gone" once that went). */
  runOf(sid: string, s: AgySide) {
    const r = this.deps.tasks.find(sid, s.id);
    return {
      id: s.id, status: r?.status ?? "gone", ...(r ? { outcome: bgOutcome(r), startedAt: r.startedAt, ...(r.endedAt ? { endedAt: r.endedAt } : {}), code: r.code } : {}),
      createdAt: s.createdAt, folder: s.folder, mode: s.mode, model: s.agyModel || s.model, agent: s.agent, taskChars: s.taskChars,
      ...(s.conversation ? { conversation: s.conversation } : {}), ...(s.resumedFrom ? { resumedFrom: s.resumedFrom } : {}), ...(s.resumedAs ? { resumedAs: s.resumedAs } : {}),
      ...(s.tokens ? { tokens: s.tokens } : {}), ...(s.stopped ? { stopped: "mode" } : {}),
    };
  }
  /** The session's runs, the newest first. */
  runs(sid: string) { return this.sidesOf(sid).reverse().map((s) => this.runOf(sid, s)); }
  /** Whether the view may steer a run now (9.5k's steer route: POST …/<bg>/steer; reason: why not, AgySteerWhy). */
  steerOf(sid: string, s: AgySide): { route: boolean; can: boolean; reason?: string } {
    const st = this.steerState(sid, s.id);
    return { route: true, can: !!st?.can, ...(st?.reason ? { reason: st.reason } : {}) };
  }
  /**
   * A run's steps changed since revision `since` (a parser per viewed run, AGY_VIEWS kept, the log read on from where it
   * stopped, AGY_VIEW_READ bytes a call). `gen` the caller has not this parser's: everything again (fresh, with the
   * task as brief). With since 0 only the newest `tail` steps (earlier: how many before them). undefined: no such run.
   */
  steps(sid: string, id: string, q: { since: number; gen?: string; tail: number }) {
    const s = this.side(sid, id), r = s ? this.deps.tasks.find(sid, id) : undefined;
    if (!s) return undefined;
    const k = `${sid}/${id}`;
    let v = this.views.get(k);
    if (v) this.views.delete(k);
    v ??= { parser: createStepParser({ cwd: r?.cwd }), at: 0, gen: randomUUID().replace(/-/g, "").slice(0, 16), gone: 0, ended: false };
    this.views.set(k, v);
    while (this.views.size > AGY_VIEWS) this.views.delete(this.views.keys().next().value!);
    let more = false;
    if (r) {
      for (let read = 0; ;) {
        const got = this.deps.tasks.peekLines(sid, id, v.at, AGY_VIEW_READ - read);
        if (!got) break;
        if (got.skipped > 0) { if (v.at === 0) v.parser.lost(); v.gone += got.skipped; }
        if (got.to === got.from) { v.at = got.to; break; }
        for (const l of got.text.split("\n")) v.parser.line(l);
        read += got.to - got.from;
        v.at = got.to;
        if (read >= AGY_VIEW_READ) { more = true; break; }
      }
      if (!more && !bgLive(r.status) && !v.ended) { v.ended = true; v.parser.ended(); }
    }
    const fresh = q.gen !== v.gen, since = fresh ? 0 : q.since;
    const got = v.parser.since(since);
    let steps = got.steps, earlier = 0;
    if (since === 0 && q.tail > 0 && steps.length > q.tail) { earlier = steps.length - q.tail; steps = steps.slice(-q.tail); }
    let brief: string | undefined;
    if (fresh) { try { brief = maskClip(readFileSync(join(this.sideDir(sid), s.taskFile), "utf8"), AGY_MAX_TASK); } catch {} }
    return maskDeep({
      gen: v.gen, rev: got.rev, fresh, more, gone: v.gone, ...(earlier ? { earlier } : {}), ...(brief !== undefined ? { brief } : {}),
      steps, meta: got.meta, summary: foldSummary(v.parser.all()), run: this.runOf(sid, s), steer: this.steerOf(sid, s), steers: this.steersOf(sid, id),
    });
  }

  /** A session deleted for good: its runs' sidecars and tasks go (its runs stopped with its background tasks). */
  dropSession(sid: string): void {
    if (!SID.test(sid)) return;
    // (Stage 9.5k) the inboxes of its conversations (only its own runs resume them)
    for (const s of this.sidesOf(sid)) { const d = s.conversation ? agyInboxDir(this.inboxRoot(), s.conversation) : undefined; if (d) rmSync(d, { recursive: true, force: true }); }
    for (const k of [...this.views.keys()]) if (k.startsWith(`${sid}/`)) this.views.delete(k);
    for (const s of [...this.sides.values()]) if (s.sid === sid) this.sides.delete(s.id);
    rmSync(this.sideDir(sid), { recursive: true, force: true });
  }

  /**
   * (design §3 (A)) The runs a server stop cut off ("lost"), at the next start: each goes on in the same conversation
   * (a run of its own, no card) when it may, and the session is told once either way. Sidecars of runs that ended more
   * than AGY_KEEP_MS ago go.
   */
  async resumeLost(): Promise<void> {
    const now = Date.now();
    // (Stage 9.5k) inboxes not written for AGY_KEEP_MS go
    try {
      for (const n of readdirSync(this.inboxRoot())) {
        const d = join(this.inboxRoot(), n);
        if (AGY_CONVERSATION.test(n) && now - statSync(d).mtimeMs > AGY_KEEP_MS) rmSync(d, { recursive: true, force: true });
      }
    } catch {}
    let sids: string[] = [];
    try { sids = readdirSync(this.dir).filter((n) => SID.test(n)); } catch {}
    for (const sid of sids) {
      for (const s of this.sidesOf(sid)) {
        const r = this.deps.tasks.find(sid, s.id);
        if (r && bgLive(r.status)) continue;
        if (!s.lost && (!r || r.status !== "lost")) {
          if (now - s.createdAt > AGY_KEEP_MS) this.forget(s);
          continue;
        }
        if (s.lost?.told) { if (now - s.lost.at > AGY_KEEP_MS) this.forget(s); continue; }
        await this.resumeOne(s).catch((e) => this.deps.log(`session ${sid} antigravity run ${s.id}: not resumed after the restart: ${errLine(e)}`));
      }
    }
  }
  private forget(s: AgySide): void {
    this.sides.delete(s.id);
    rmSync(this.sidePath(s.sid, s.id), { force: true });
    rmSync(join(this.sideDir(s.sid), s.taskFile), { force: true });
  }
  private async resumeOne(s: AgySide): Promise<void> {
    if (!s.lost) { s.lost = { at: Date.now() }; this.saveSide(s); }
    const lost = s.lost!;
    const auto = (s.auto ?? 0) + 1;
    const may = this.settings.autoResume && this.enabled() && this.approval() === "approved" && s.specHash === this.hash() && !!s.conversation && auto <= AGY_AUTO_RESUMES && !!this.binary();
    if (!lost.as && may) {
      const p: AgyPrepared = { askFirst: false, action: "resume", task: AGY_RESUME_TASK, folder: s.folder, conversation: s.conversation, resumedFrom: s.id, hash: this.hash() };
      const text = await this.launch(s.sid, `resume:${s.id}`, p, { auto });
      const r = this.deps.tasks.findKey(s.sid, `agy:resume:${s.id}`);
      if (r && r.status !== "failed") { lost.as = r.id; this.saveSide(s); } else this.deps.log(`session ${s.sid} antigravity run ${s.id}: not resumed after the restart: ${maskClip(text, 200, ONE_LINE)}`);
    }
    const message = lost.as
      ? `[background] Antigravity run ${s.id} was cut off by a server restart; it goes on as run ${lost.as} in the same conversation.`
      : s.conversation
        ? `[background] Antigravity run ${s.id} was cut off by a server restart; continue it with the antigravity tool: action resume, id ${s.id}.`
        : `[background] Antigravity run ${s.id} was cut off by a server restart before it started a conversation; start it again if it is still needed.`;
    const agent = this.deps.agent();
    for (let tries = 0; tries < 30; tries++) {
      const conv = await getSession(agent, s.sid).catch(() => undefined);
      if (!conv) break;
      try { await sendMessage(conv, message, { requestId: `agy-resume:${s.id}`, whenBusy: "steer", choose: agent.chooseNext }); break; } catch (e) {
        if (e instanceof SessionGone) break;
        if (e instanceof SendRefused || e instanceof QueueFull) { await Bun.sleep(10_000); continue; }
        throw e;
      }
    }
    lost.told = true;
    this.saveSide(s);
    this.deps.log(`session ${s.sid} antigravity run ${s.id} was cut off by the restart${lost.as ? `: it goes on as ${lost.as}` : ""}`);
  }
}

/** The service and the tool's side, made before the agent (openAgent's `antigravity`). */
export function antigravityService(deps: AntigravityDeps) {
  const svc = new AntigravityService(deps);
  onSessionDeleted(async (cid) => svc.dropSession(String(Number(cid))), { final: true });
  return { svc, tool: svc.tool() };
}

/** POST allow's and steer's body caps. */
const ALLOW_BODY_MAX = 1024;
const STEER_BODY_MAX = 16 * 1024;
const PAGE = 32, ENTRIES = 512;

export type AntigravityRouteDeps = {
  route: RouteFn; sessionRoute: SessionRouteFn; json: Json; log: Log; agent: Agent; svc: AntigravityService;
  extensions: Pick<ExtensionSettings, "isEnabled" | "onChange">; registerState: RegisterStateFn; refreshState: RefreshStateFn;
};

export function registerAntigravityRoutes({ route, sessionRoute, json, log, agent, svc, extensions, registerState, refreshState }: AntigravityRouteDeps): void {
  const live = (id: unknown) => agent.harness.snapshot(LiveDoc, Number(id) as any, context).catch(() => undefined);
  /** The session's waiting run cards: its parked antigravity calls and their arguments (the round's assistant entry). */
  const cardsOf = async (conv: any) => {
    const slots = agySlots(await live(conv.id));
    if (!slots.length) return [];
    const found = new Map<string, { args: any; at: number }>();
    let cursor: unknown, seen = 0;
    while (seen < ENTRIES) {
      const p: any = await conv.entries({ order: "descending" }, PAGE, cursor, context).catch(() => undefined);
      const items = p?.items ?? [];
      for (const e of items) for (const m of Array.isArray(e?.model) ? e.model : []) {
        if (m?.role !== "assistant" || !Array.isArray(m.content)) continue;
        for (const c of m.content) if (c?.type === "toolCall" && typeof c.id === "string" && !found.has(c.id)) found.set(c.id, { args: c.arguments, at: Number(m.timestamp) || 0 });
      }
      seen += items.length;
      if (slots.every((s) => found.has(s.callId)) || !items.length || p?.next === undefined || p.next === null) break;
      cursor = p.next;
    }
    const s = svc.settings, sid = String(conv.id);
    return slots.filter((x) => found.has(x.callId)).map((x) => {
      const { args, at } = found.get(x.callId)!;
      const task = typeof args?.task === "string" ? args.task : "";
      const from = args?.action === "resume" && typeof args?.id === "string" ? (TASK_ID.test(args.id) ? svc.side(sid, args.id) : svc.sidesOf(sid).filter((y) => y.conversation === String(args.id).toLowerCase()).at(-1)) : undefined;
      return {
        id: agyCardId(x.taskId, x.callId), callId: x.callId, createdAt: at, action: args?.action === "resume" ? "resume" : "start",
        task: maskClip(task, 2000), taskChars: task.length, folder: maskAll(from ? from.folder : typeof args?.folder === "string" ? args.folder : ""),
        mode: s.mode, sandbox: s.sandbox, model: s.model, agent: s.agent, ...(from?.conversation ? { conversation: from.conversation, resumes: from.id } : {}),
      };
    });
  };
  /** Delivers `v` to every run card of session `id` (with `running`: a call not parked yet too); how many took it. */
  const tell = async (id: string, v: AgyAllowValue, running: boolean): Promise<number> => {
    let n = 0;
    for (const s of agySlots(await live(id), running)) {
      const r = await agent.harness.signal(s.taskId as any, AgyAllow, s.callId, v, context).catch(() => "failed");
      if (r === "delivered") n++;
    }
    return n;
  };
  registerState("agyAsks", { order: 74, hub: true, load: async (conv) => { const c = await cardsOf(conv); return c.length ? { agyAsks: c } : {}; } });
  // the sessions whose run cards wait (as src/features/ask.ts does for Ask cards): their cards loaded again on a change
  const ONLY = new Set([AgyAllow.name]);
  let parked = new Map<string, string[]>();
  const leaving = new Map<string, string>();
  agent.activity.watchGraph((graph) => {
    const now = askingOf(graph, ONLY), tasks = graph?.tasks ?? {}, changed = new Set<string>();
    for (const [sid, ids] of parked) for (const t of ids) if (!(now.get(sid) ?? []).includes(t)) { changed.add(sid); if (Object.hasOwn(tasks, t)) leaving.set(t, sid); }
    for (const [sid, ids] of now) if ((parked.get(sid) ?? []).join() !== ids.join()) changed.add(sid);
    for (const [t, sid] of leaving) if (!Object.hasOwn(tasks, t) || (now.get(sid) ?? []).includes(t)) { leaving.delete(t); changed.add(sid); }
    parked = now;
    for (const sid of changed) void refreshState(sid, "agyAsks").catch(() => {});
  });
  onPersonMessage(async (cid) => {
    const n = await tell(String(cid), { allow: false, why: "chat" }, true).catch(() => 0);
    if (n) log(`session ${cid}: ${n} antigravity card(s) left for a message in the chat`);
  });
  extensions.onChange((v) => {
    if ((v.id !== AGY_EXTENSION && v.id !== BACKGROUND_EXTENSION) || svc.enabled()) return;
    for (const sid of parked.keys()) void tell(sid, { allow: false, why: "off" }, true).then((n) => { if (n) log(`session ${sid}: ${n} antigravity card(s) declined: the switch went off`); }, () => {});
  });

  sessionRoute("antigravity", { sub: /^(?:allow|bg[a-z0-9]{1,20}\/(?:steer|steps))$/ }, async ({ req, srv, url, smallJson, conv, id, sub }) => {
    // (Stage 9.5m) the run view: the session's runs, a run's steps (its Stop is the background route's)
    if (req.method === "GET" && sub === undefined) return json(200, { runs: svc.runs(String(conv.id)) });
    if (req.method === "GET" && sub?.endsWith("/steps")) {
      const q = url.searchParams, since = q.get("since") ?? "0", gen = q.get("gen"), tail = q.get("tail");
      if (!/^\d{1,15}$/.test(since) || (gen !== null && !/^[a-z0-9]{1,40}$/.test(gen)) || (tail !== null && !/^\d{1,5}$/.test(tail))) return json(400, { error: "since is a revision, gen a view's generation, tail a count", code: "bad_agy_steps" });
      const got = svc.steps(String(conv.id), sub.slice(0, -"/steps".length), { since: Number(since), ...(gen !== null ? { gen } : {}), tail: tail === null ? AGY_VIEW_TAIL : Number(tail) });
      return got ? json(200, got) : json(404, { error: "no such Antigravity run in this session", code: "no_such_task" });
    }
    if (req.method !== "POST") return;
    const steering = /^(bg[a-z0-9]{1,20})\/steer$/.exec(sub ?? "");
    if (steering) {
      // (Stage 9.5k) the owner's steer from the run view
      const { body, error } = await smallJson(STEER_BODY_MAX);
      if (error) return error;
      const b: any = body && typeof body === "object" && !Array.isArray(body) ? body : {};
      const rid = steering[1]!;
      const got = svc.steer(String(conv.id), rid, b.message, "owner", `owner:${randomUUID()}`);
      if (!got) return json(404, { error: "no such Antigravity run in this session", code: "agy_run_gone" });
      if ("refused" in got) return json(400, { error: got.refused, code: "bad_agy_steer" });
      if ("reason" in got) return json(409, { error: STEER_WHY[got.reason](rid), code: "agy_steer_unavailable", params: { reason: got.reason } });
      log(`session ${id}: antigravity run ${rid} steered by the owner (peer ${srv.requestIP(req)?.address ?? "?"})`);
      return json(200, { ok: true, queued: got.queued });
    }
    if (sub !== "allow") return;
    const { body, error } = await smallJson(ALLOW_BODY_MAX);
    if (error) return error;
    const b: any = body && typeof body === "object" && !Array.isArray(body) ? body : {};
    if (typeof b.card !== "string" || b.card.length > 200 || typeof b.allow !== "boolean") return json(400, { error: "card is a card's id and allow true or false", code: "bad_agy_allow" });
    const gone = () => json(409, { error: "no such Antigravity run waits in this session", code: "agy_card_gone" });
    const slot = agySlots(await live(conv.id)).find((s) => agyCardId(s.taskId, s.callId) === b.card);
    if (!slot) return gone();
    const v: AgyAllowValue = b.allow ? { allow: true } : { allow: false, why: "declined" };
    const sent = await agent.harness.signal(slot.taskId as any, AgyAllow, slot.callId, v, context);
    if (sent !== "delivered") return gone();
    log(`session ${id}: antigravity run ${b.allow ? "allowed" : "declined"} on its card (peer ${srv.requestIP(req)?.address ?? "?"})`);
    return json(200, { ok: true });
  });

  route("/api/antigravity", { tree: true }, async ({ req, url, smallJson, peer }) => {
    const sub = url.pathname.slice("/api/antigravity".length);
    if (sub === "" && req.method === "GET") return json(200, svc.view());
    if (sub === "/spec" && req.method === "GET") return json(200, await svc.spec());
    if ((sub === "/models" || sub === "/agents") && req.method === "GET") {
      // (Stage 9.5k) the settings sheet's lookups: only while the switch is on
      if (!extensions.isEnabled(AGY_EXTENSION)) return json(409, { error: "Antigravity is off", code: "agy_off" });
      const refresh = url.searchParams.get("refresh") === "1";
      try {
        if (sub === "/models") { const r = await svc.models(refresh); return json(200, { models: r.value, at: r.at }); }
        const r = await svc.agents(refresh);
        return json(200, { agents: r.value, at: r.at });
      } catch (e) {
        if (!(e instanceof AgyLookupError)) throw e;
        return e.code === "not_found" ? json(409, { error: e.message, code: "agy_not_found" }) : json(502, { error: e.message, code: "agy_lookup_failed" });
      }
    }
    if (sub === "/settings" || sub === "/approve") {
      if (req.method !== "POST") return json(405, { error: "method not allowed" });
      const { body, error } = await smallJson(8 * 1024);
      if (error) return error;
      if (sub === "/settings") {
        const before = svc.approval();
        try { svc.setSettings(body); } catch (e) {
          if (e instanceof AgySettingError) return json(400, { error: e.message, code: "bad_agy_setting", params: { setting: e.setting } });
          throw e;
        }
        const keys = body && typeof body === "object" ? Object.keys(body).join(", ") : "";
        log(`antigravity: settings changed (${keys})${before === "approved" && svc.approval() !== "approved" ? ": the approval no longer matches them" : ""} (peer ${peer ?? "?"})`);
        return json(200, svc.view());
      }
      const h = body && typeof body === "object" && !Array.isArray(body) ? (body as any).hash : undefined;
      if (h !== null && (typeof h !== "string" || !/^[0-9a-f]{64}$/.test(h))) return json(400, { error: "hash is the spec's hash, or null", code: "bad_agy_approve" });
      if (!svc.approve(h)) return json(409, { error: "the spec changed since it was shown: look at it again", code: "agy_spec_changed" });
      log(`antigravity: run spec ${h === null ? "approval withdrawn" : `approved (${h.slice(0, 12)})`} (peer ${peer ?? "?"})`);
      return json(200, svc.view());
    }
    if (sub === "/worker") {
      // (Stage 9.5k) the steer worker: the owner's click writes the owner's HOME
      if (req.method === "GET") return json(200, svc.workerView());
      if (req.method !== "POST") return json(405, { error: "method not allowed" });
      const { body, error } = await smallJson(1024);
      if (error) return error;
      const b: any = body && typeof body === "object" && !Array.isArray(body) ? body : {};
      if (!(b.action === "remove" || (b.action === "install" && typeof b.hash === "string" && HASH.test(b.hash)))) return json(400, { error: "action is install (with the hash shown) or remove", code: "bad_agy_worker" });
      if (b.action === "install" && !extensions.isEnabled(AGY_EXTENSION)) return json(409, { error: "Antigravity is off", code: "agy_off" });
      try {
        if (b.action === "install") await svc.workerInstall(b.hash);
        else await svc.workerRemove();
      } catch (e) {
        if (!(e instanceof AgyWorkerError)) throw e;
        return json(409, { error: e.message, code: e.code === "foreign" ? "agy_worker_foreign" : e.code === "changed" ? "agy_worker_changed" : "agy_worker_unsafe" });
      }
      log(`antigravity: the worker agent ${b.action === "install" ? `installed (${String(b.hash).slice(0, 12)})` : "removed"} (peer ${peer ?? "?"})`);
      return json(200, svc.workerView());
    }
    if (sub === "" || sub === "/spec" || sub === "/models" || sub === "/agents") return json(405, { error: "method not allowed" });
    return json(404, { error: "not found" });
  });
  // the runs a restart cut off go on (the agent is up: this runs after openAgent)
  setTimeout(() => { void svc.resumeLost(); }, 0);
}
