// `piayn serve --supervise` (Stage 2.5g): this process runs the server as a child (the same command line without
// --supervise, env PIAYN_SUPERVISED=1, stdio inherited, an IPC channel) and starts it again:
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
// Modelled on pi-pocket's launcher (src/launcher/main.ts startServer / restartServer, MIT); no code copied.
import type { Subprocess } from "bun";

export const RESTART_CODE = 75;
/** Exit codes that end supervision even after the server was up: usage errors, a held PIAYN_HOME lock, a taken port. */
export const FATAL_CODES: readonly number[] = [2, 3, 4];
export const STABLE_MS = 60_000;
export const MAX_BACKOFF_MS = 30_000;

export type SuperviseState = { failures: number; everReady: boolean; quitting: boolean };
export type ExitInfo = { code: number | null; signal: string | null; ranMs: number };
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

type Opts = { cmd: string[]; env?: Record<string, string | undefined>; base?: number; log?: (line: string) => void };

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
    finish(code);
  };
  const start = () => {
    timer = undefined;
    const startedAt = Date.now();
    const proc = Bun.spawn(opts.cmd, {
      env: { ...(opts.env ?? process.env), PIAYN_SUPERVISED: "1" },
      stdio: ["inherit", "inherit", "inherit"],
      ipc(msg) {
        if (msg?.type !== "ready" || child !== proc) return;
        if (st.everReady) log(`server up again (pid ${proc.pid})`);
        st.everReady = true;
        ready = proc;
        if (restartAsked) { restartAsked = false; try { proc.kill("SIGUSR2"); } catch {} }
      },
    });
    child = proc;
    proc.exited.then(() => {
      if (child !== proc) return;
      child = undefined;
      const step = nextStep(st, { code: proc.exitCode, signal: proc.signalCode ?? null, ranMs: Date.now() - startedAt }, base);
      const how = proc.signalCode ? proc.signalCode : `code ${proc.exitCode}`;
      if (step.action === "exit") {
        if (!st.quitting) log(`${step.reason} (${how}); exiting`);
        end(step.code);
        return;
      }
      st.failures = step.failures;
      if (step.delay === 0) log("restarting the server");
      else log(`the server stopped (${how}); starting it again in ${step.delay / 1000} s`);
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
