// `piayn serve --supervise` (Stage 2.5g; serve's default since Stage 10.9l, D547 — `--no-supervise` turns it off): this
// process runs the server as a child (the same command line without --supervise, env PIAYN_SUPERVISED=1, stdio
// inherited, an IPC channel: bin/piayn.ts never supervises from such a child) and starts it again:
//   - exit 75 (RESTART_CODE: POST /api/restart, or SIGUSR2 to either process): at once;
//   - any other exit after the server was up once (a crash, a start that fails after an edit to the code): after a
//     backoff of 1 s, 2 s, 4 s, ... capped at 30 s; a run that lasted 60 s or more starts the count again.
// It stops with the child's code when the child exits 0, exits 2 (usage), 3 (PIAYN_HOME lock held) or 4 (the port is
// in use by another program, Stage 2.5v), or fails before
// it was ever up (the "ready" IPC message after "piayn listening"): those do not fix themselves. SIGINT / SIGTERM /
// SIGHUP are passed on to the child (SIGHUP as SIGTERM; the child also stops gracefully on SIGHUP of its own) and this process exits once it has (0); a second one kills the child (SIGKILL).
// SIGUSR2 is passed on only to a child that said ready (Stage 5.1o): the server takes SIGUSR2 from "piayn listening"
// on, and before that the signal's default action ends it — a first start that dies so ended supervision for good.
// One that comes earlier (or between runs) waits and goes to the next child that says ready.
// The child stops on its own when this process goes away (IPC "disconnect", see serve in server.ts).
// (Stage 6.0c, D330; pi-pocket 0.31 beta #395 c650fbd3 / 3d2506b7) Before it closes, the child says so with the code it
// will exit with (IPC {type: "stopping", code}: announceStopping, from server.ts shutdown). A child that has not exited
// stopMs (STOP_KILL_MS, 30 s) later (a teardown that hangs, or an exit that does) is killed (SIGKILL), and the code it
// announced decides what comes next (75: started again at once; 0: supervision ends), not the kill. A crash, or a kill
// from elsewhere, stays what it was.
// (Stage 6.4o, D350) As the main process of a piayn systemd service (bin/piayn.ts: src/service-cgroup.ts
// serviceCgroup), what a server that ended left in the service's cgroup is stopped (opts.cgroup.reap: SIGTERM, then
// SIGKILL) before the server is started again, and (Stage 6.5l, D354) before this process exits for good: the unit's
// KillMode=mixed sends a stop's SIGTERM to this process only, so the server's own shutdown ends its commands (their
// runs are "interrupted", not a command killed by a signal: KillMode=control-group sent every process the SIGTERM at
// once, and a command that died first was recorded as exiting 143), then this reap, then systemd SIGKILLs anything
// left. Never outside one (a tmux window, a login shell): nothing is passed then.
// (Stage 6.7e, D363) There, a restart asked for (exit 75: the web UI's, SIGUSR2) restarts the whole unit, this process
// too: once the server's leftovers are stopped, opts.cgroup.restart asks systemd (`systemctl --user --no-block restart
// <unit>`, bin/piayn.ts) and this process waits for the stop's SIGTERM, which ends it as any stop does; systemd then
// starts the unit afresh (a new supervisor, a new bun, the unit file as systemd has it). When systemd does not take it,
// or has not stopped this process FULL_RESTART_MS later, the server is started again here, as before. The child is told
// (env PIAYN_SUPERVISED_UNIT: /api/me's `service`, Settings' restart text).
// (Stage 10.5i, D516) As the main process of a piayn launchd agent (macOS; src/service-launchd.ts launchdSupervision:
// its parent launchd, XPC_SERVICE_NAME a piayn label and launchctl's print giving this pid — all three), the same with
// opts.cgroup.manager "launchd": there is no cgroup, so the reap is the next server start's (the recorded process
// groups, src/reap.ts, after the old server's lifeline), and the restart is `launchctl kickstart -k` of the job.
// opts.rotate (there: service.log, which launchd never rotates) runs at the start and every hour.
// Modelled on pi-pocket's launcher (src/launcher/main.ts startServer / restartServer, MIT); no code copied.
import type { Subprocess } from "bun";
import { startupEnvNames } from "./platform/proc.ts";
import type { ReapResult } from "./service-cgroup.ts";

/** (Stage 10.5i) How often opts.rotate runs (and once at the start). */
export const ROTATE_MS = 3_600_000;

export const RESTART_CODE = 75;
/** How long a child that said it is stopping may take to exit before it is killed (Stage 6.0c, D330). */
export const STOP_KILL_MS = 30_000;
/** Exit codes that end supervision even after the server was up: usage errors, a held PIAYN_HOME lock, a taken port. */
export const FATAL_CODES: readonly number[] = [2, 3, 4];
export const STABLE_MS = 60_000;
/** (Stage 6.7e, D363) How long a supervisor that asked systemd to restart its unit waits for the stop before it starts the server itself. */
export const FULL_RESTART_MS = 30_000;
export const MAX_BACKOFF_MS = 30_000;

export type SuperviseState = { failures: number; everReady: boolean; quitting: boolean };
/** A child's signal as Bun gives it: its name, or a number for one without a name. */
type Signal = string | number | null;
export type ExitInfo = { code: number | null; signal: Signal; ranMs: number };
export type Step = { action: "restart"; delay: number; failures: number } | { action: "exit"; code: number; reason: string };

/** What the supervisor does after a child exit (pure: tests drive it directly). base: the first backoff (1 s). */
export function nextStep(st: SuperviseState, exit: ExitInfo, base = 1000): Step {
  const code = exit.code ?? 1;
  if (st.quitting) return { action: "exit", code: exit.code ?? 0, reason: "stopping" };
  if (exit.code === RESTART_CODE && exit.signal === null) return { action: "restart", delay: 0, failures: st.failures };
  if (exit.code === 0 && exit.signal === null) return { action: "exit", code: 0, reason: "the server stopped" };
  if (exit.code !== null && FATAL_CODES.includes(exit.code)) return { action: "exit", code, reason: "the server cannot start" };
  if (!st.everReady) return { action: "exit", code, reason: "the server could not start" };
  const failures = exit.ranMs >= STABLE_MS ? 1 : st.failures + 1;
  return { action: "restart", delay: Math.min(MAX_BACKOFF_MS, base * 2 ** (failures - 1)), failures };
}

/** argv without --supervise (the child's command line). */
export const childArgs = (argv: readonly string[]) => argv.filter((a) => a !== "--supervise");

export type StopWatchdog = {
  /** The child said it is stopping with this code: the first one counts, and its time starts. */
  noteStopping(code: number): void;
  /** The child exited: the timer goes; the announced code instead of the exit only when this watch's kill ended it. */
  resolveExit(code: number | null, signal: Signal): { code: number | null; signal: Signal };
};

/**
 * (Stage 6.0c, D330; pi-pocket 3d2506b7 createStopWatchdog) One child's stop watch: `ms` after it said it is stopping,
 * `kill()` (true when the kill went). `schedule` (tests): run fn after ms, returning a cancel.
 */
export function createStopWatchdog(kill: () => boolean, o: { ms?: number; schedule?: (fn: () => void, ms: number) => () => void } = {}): StopWatchdog {
  const schedule = o.schedule ?? ((fn: () => void, ms: number) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); });
  let cancel: (() => void) | undefined;
  let intended: number | undefined;
  let forced = false;
  return {
    noteStopping(code) {
      if (intended !== undefined) return;
      intended = code;
      cancel = schedule(() => { cancel = undefined; forced = kill(); }, o.ms ?? STOP_KILL_MS);
    },
    resolveExit(code, signal) {
      cancel?.();
      cancel = undefined;
      return forced && intended !== undefined && signal === "SIGKILL" ? { code: intended, signal: null } : { code, signal };
    },
  };
}

/**
 * (Stage 6.0c) The supervised child, before it closes: tell the supervisor the code it will exit with. Waits at most
 * 250 ms for the message to go (a broken channel is not waited on); nothing without the IPC channel.
 */
export function announceStopping(code: number): Promise<void> {
  return new Promise<void>((resolve) => {
    if (!process.connected || typeof process.send !== "function") return resolve();
    const fallback = setTimeout(resolve, 250);
    const done = () => { clearTimeout(fallback); resolve(); };
    try { process.send({ type: "stopping", code }, () => done()); } catch { done(); }
  });
}

type Opts = {
  cmd: string[]; env?: Record<string, string | undefined>; base?: number; log?: (line: string) => void; /** Stage 6.0c: STOP_KILL_MS. */ stopMs?: number;
  /** (Stage 6.4o) The systemd service whose main process this is: its unit, and what stops the rest of its cgroup. */
  cgroup?: {
    unit: string; reap: () => Promise<ReapResult>;
    /** (Stage 6.7e, D363) Asks systemd to restart the unit (this process too); why not, when it did not take it. */
    restart?: () => Promise<{ ok: true } | { ok: false; why: string }>;
    /** (Stage 10.5i, D516) launchd's agent (unit: its label; reap: the recorded groups, not a cgroup); default systemd. */
    manager?: "systemd" | "launchd";
  };
  /** (Stage 10.5i) Run at the start and every ROTATE_MS (launchd: service.log's cut). */
  rotate?: () => unknown;
  /** (Stage 6.7e) FULL_RESTART_MS (tests). */
  fullRestartMs?: number;
  /** (Stage 10.9u) A restart asked for (exit 75) that this process makes: a line to log after its own, if any. */
  onRestart?: () => string | undefined;
};

/**
 * (Stage 7.4f, D386) The environment the server is started with (bin/piayn.ts, with --no-env-file): this process's, in
 * which bun put the .env files of the folder once, as it does for a plain serve — but a BUN_OPTIONS that only those
 * files gave is left empty: bun reads BUN_OPTIONS before them, so it was never this process's options (nor a plain
 * serve's), and the server, given it in its environment, would take them. `startup`: the names of the environment this
 * process was started with (startupNames); not known: as it is.
 */
export function serverChildEnv(env: Record<string, string | undefined>, startup: ReadonlySet<string> | undefined): Record<string, string | undefined> {
  const out = { ...env };
  if (startup && out.BUN_OPTIONS !== undefined && !startup.has("BUN_OPTIONS")) out.BUN_OPTIONS = "";
  return out;
}
/**
 * The names of the environment this process was started with (what bun added since, a .env file's values, is not
 * there), or undefined. (Stage 10.5a) From ps: src/platform/proc.ts startupEnvNames (Linux
 * procps `e`, macOS `-E`; a snapshot of process.env at bin/piayn.ts's first line would hold the .env values already).
 */
export function startupNames(): Set<string> | undefined {
  return startupEnvNames();
}

/** The log line of a reap that stopped something, else undefined. (Stage 10.5i) launchd: the agent's recorded groups. */
export function reapLine(unit: string, r: ReapResult, manager: "systemd" | "launchd" = "systemd"): string | undefined {
  if (!r.termed && !r.killed && !r.left.length) return undefined;
  const n = Math.max(r.termed, r.killed);
  return `stopped ${n} process${n === 1 ? "" : "es"} the server left ${manager === "launchd" ? `(the launchd agent ${unit}: its recorded process groups, SIGKILL)` : `in ${unit}'s cgroup`}${r.killed && manager !== "launchd" ? ` (${r.killed} after SIGKILL)` : ""}${r.left.length ? `; ${r.left.length} still there (${r.left.slice(0, 5).join(" ")})` : ""}`;
}

/** Run cmd under supervision until it ends for good; resolves to the exit code for this process. */
export function supervise(opts: Opts): Promise<number> {
  const log = opts.log ?? ((l: string) => console.log(`[${new Date().toISOString()}] [supervisor pid ${process.pid}] ${l}`));
  const base = opts.base ?? 1000;
  const st: SuperviseState = { failures: 0, everReady: false, quitting: false };
  let child: Subprocess | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let signals = 0;
  let ready: Subprocess | undefined; // the child that said ready (it takes SIGUSR2)
  let restartAsked = false; // a SIGUSR2 before that
  let finish!: (code: number) => void;
  const done = new Promise<number>((r) => (finish = r));
  const handlers: [NodeJS.Signals, () => void][] = [];

  const end = (code: number) => {
    for (const [s, h] of handlers) process.off(s, h);
    if (timer) clearTimeout(timer);
    if (rotating) clearInterval(rotating);
    finish(code);
  };
  const stopMs = opts.stopMs ?? STOP_KILL_MS;
  const launchd = opts.cgroup?.manager === "launchd", mgr = launchd ? "launchd" : "systemd";
  if (opts.cgroup) log(launchd ? `running as the launchd agent ${opts.cgroup.unit}: what a server leaves (its recorded process groups) is stopped before it starts again` : `running as the systemd service ${opts.cgroup.unit}: what a server leaves in its cgroup is stopped before it starts again`);
  // (Stage 10.5i) at the start, then every ROTATE_MS while this runs
  const turn = () => { try { opts.rotate?.(); } catch (e: any) { log(`could not cut the service log: ${e?.message ?? e}`); } };
  let rotating: ReturnType<typeof setInterval> | undefined;
  if (opts.rotate) { turn(); rotating = setInterval(turn, ROTATE_MS); rotating.unref?.(); }
  /** (Stage 6.4o) What a server that ended left in the service's cgroup, stopped (and said when there was any). */
  const reapLeft = async (c: NonNullable<Opts["cgroup"]>) => {
    try { const line = reapLine(c.unit, await c.reap(), c.manager); if (line) log(line); } catch (e: any) { log(`could not stop what the server left ${c.manager === "launchd" ? `(the launchd agent ${c.unit})` : `in ${c.unit}'s cgroup`}: ${e?.message ?? e}`); }
  };
  const start = () => {
    timer = undefined;
    const startedAt = Date.now();
    let announced: number | undefined;
    // (Stage 6.0c) only this child, after it said it is stopping
    const watch = createStopWatchdog(() => {
      if (child !== proc) return false;
      try { proc.kill("SIGKILL"); } catch { return false; }
      log(`the server did not stop within ${stopMs / 1000} s after it said it was stopping (code ${announced}): killed it`);
      return true;
    }, { ms: stopMs });
    const env: Record<string, string | undefined> = { ...(opts.env ?? process.env), PIAYN_SUPERVISED: "1" };
    // (Stage 6.7e) whether a restart is the whole unit's: said by this process only, never inherited
    // (Stage 7.4f, D386: empty rather than gone, so that an env file the server reads after all — an --env-file in the
    // account's BUN_OPTIONS, which bun loads with --no-env-file too — cannot fill it)
    if (opts.cgroup?.restart) env.PIAYN_SUPERVISED_UNIT = opts.cgroup.unit; else env.PIAYN_SUPERVISED_UNIT = "";
    const proc: Subprocess = Bun.spawn(opts.cmd, {
      env,
      stdio: ["inherit", "inherit", "inherit"],
      ipc(msg) {
        if (child !== proc) return;
        if (msg?.type === "stopping") {
          if (Number.isInteger(msg.code) && announced === undefined) { announced = msg.code; watch.noteStopping(msg.code); }
          return;
        }
        if (msg?.type !== "ready") return;
        if (st.everReady) log(`server up again (pid ${proc.pid})`);
        st.everReady = true;
        ready = proc;
        if (restartAsked) { restartAsked = false; try { proc.kill("SIGUSR2"); } catch {} }
      },
    });
    child = proc;
    proc.exited.then(async () => {
      const exit = watch.resolveExit(proc.exitCode, proc.signalCode ?? null);
      if (child !== proc) return;
      child = undefined;
      const step = nextStep(st, { ...exit, ranMs: Date.now() - startedAt }, base);
      const how = exit.signal ? exit.signal : `code ${exit.code}`;
      if (step.action === "exit") {
        if (!st.quitting) log(`${step.reason} (${how}); exiting`);
        // (Stage 6.5l) the service's main process ends: what the server left goes first (SIGTERM, then SIGKILL)
        if (opts.cgroup) await reapLeft(opts.cgroup);
        end(step.code);
        return;
      }
      st.failures = step.failures;
      if (opts.cgroup) {
        // (Stage 6.4o) before the next server: what this one left (a stop that comes meanwhile ends supervision as usual)
        await reapLeft(opts.cgroup);
        if (st.quitting) return;
        // (Stage 6.7e, D363) a restart asked for: the whole unit's, by systemd; its stop's SIGTERM ends this process
        const c = opts.cgroup;
        if (exit.code === RESTART_CODE && exit.signal === null && c.restart) {
          log(launchd ? `asking launchd to restart ${c.unit} (kickstart -k), this supervisor too` : `asking systemd to restart ${c.unit}, this supervisor too`);
          const r = await c.restart().catch((e: any) => ({ ok: false as const, why: String(e?.message ?? e) }));
          if (st.quitting) return;
          if (r.ok) {
            const ms = opts.fullRestartMs ?? FULL_RESTART_MS;
            timer = setTimeout(() => { if (!st.quitting) { log(`${mgr} has not restarted ${c.unit} within ${ms / 1000} s: starting the server again here`); start(); } }, ms);
            return;
          }
          log(`${mgr} did not take the restart (${r.why}): starting the server again here`);
        }
      }
      if (step.delay === 0) {
        log("restarting the server");
        let note: string | undefined;
        try { note = opts.onRestart?.(); } catch {}
        if (note) log(note);
      } else log(`the server stopped (${how}); starting it again in ${step.delay / 1000} s`);
      timer = setTimeout(() => { if (!st.quitting) start(); }, step.delay);
    });
  };
  const stop = (sig: NodeJS.Signals) => {
    st.quitting = true;
    signals++;
    if (!child) { end(0); return; } // between runs (a backoff wait): nothing to wait for
    if (signals === 1) log(`${sig}: stopping the server`);
    // the first signal: the server's own graceful shutdown; another one: it is stuck, kill it
    try { child.kill(signals > 1 ? "SIGKILL" : sig === "SIGHUP" ? "SIGTERM" : sig); } catch {}
  };
  for (const s of ["SIGINT", "SIGTERM", "SIGHUP"] as const) handlers.push([s, () => stop(s)]);
  // a restart from outside (kill -USR2 <supervisor pid>): the server exits 75 and comes back
  handlers.push(["SIGUSR2", () => {
    if (st.quitting) return;
    if (child && ready === child) { try { child.kill("SIGUSR2"); } catch {} } else restartAsked = true;
  }]);
  for (const [s, h] of handlers) process.on(s, h);
  start();
  return done;
}
