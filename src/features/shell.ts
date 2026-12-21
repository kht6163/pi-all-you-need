/**
 * "!cmd" from the composer (Stage 3.1c, src/shell.ts): the session route, the running command and its state field.
 * Registered by registerShellRoutes with src/server.ts sessionRoute / registerState.
 *
 * POST /api/sessions/<id>/shell {command, context?} (4 KB + the command's cap): starts the command and answers 202
 * {ok, run: {id, command (display-masked), context, at}} at once; it runs in the background in the session's project
 * folder (project-runner.ts run(): `bash -c` with stderr into stdout, the session's worktree or project root, the
 * project's network as the agent's bash has it, SHELL_TIMEOUT_MS, the last SHELL_MAX_BYTES kept). When it ends its
 * outcome is a transcript entry (agent.ts noteShell; with context the agent's message too). context defaults to true
 * ("!"); false is "!!". Refused: 400 bad_shell / shell_secret / input_unscannable, 413 text_too_long {max}, 409
 * session_busy while the agent works (an answer runs or messages wait: sessionWorking), 409 shell_running while
 * another command of the session runs, 404 for a deleted session. The check and the start are one step under the
 * session lock (agent.ts withSessionLock), and a send gate (registerSendGate) refuses messages while a command runs
 * (409 shell_running; a scheduled message waits), so the agent and a command never work in the folder at once.
 * POST /api/sessions/<id>/shell/stop {id?}: kills the running command (its entry says it was stopped) -> 200 {ok,
 * stopped}; with `id` (state.shell.running.id) only that command, so a late Stop never kills the next one.
 * A deleted session's command is killed before its worktree goes (onSessionDeleted).
 * GET /api/sessions/<id>/shell/<entryId>: the whole stored output of one command (display-masked) -> {entryId, text,
 * truncated}; 404 when that is not one of the session's command entries.
 * State (/state and the SSE state, order 64, hub): {shell: {running: {id, command, context, at, origin?}}} while one runs (origin "setup": a new worktree's setup command, Stage 10.4a).
 * The command text is never logged (only its length and the outcome).
 * requestId (Stage 5.0v, D248 in addition; 1-100 characters, else 400 bad_request_id): a retry of the same command whose
 * answer was lost runs it once: still running -> 202 {ok, repeat: true, run}; already ended -> 200 {ok, repeat: true}
 * (the session's last SHELL_REQUESTS ids in memory, and after a restart its outcome entry's own submission, written
 * with "shell:<requestId>": pi-durable submissionByRequest).
 */
import { context, getSession, noteShell, onSessionDeleted, registerSendGate, SendRefused, sessionFolder, sessionProject, sessionWorking, setSetupPending, shellEntryOutput, SessionGone, withSessionLock, type Agent } from "../agent.ts";
import { errLine, maskAll, maskExec } from "../mask.ts";
import { shellArgv, type Backends } from "../backend.ts";
import { ProjectError, type ProjectStore } from "../projects.ts";
import { sessionTmpEnv } from "../session-tmp.ts";
import { runOutput, SHELL_MAX_BYTES, SHELL_TIMEOUT_MS, ShellRefused, shellCommand, type ShellData, type ShellStatus } from "../shell.ts";
import type { Json, Log, SessionRouteFn } from "./route.ts";
import type { RefreshStateFn, RegisterStateFn } from "./state.ts";
import { badRequestId, isJsonObject, OBJECT_REQUIRED, Refusal, refusalBody, refusalReply, refuse } from "../refusal.ts";
import { stubEnv } from "../stub-env.ts";
import type { WorktreeWindows } from "../worktree-track.ts";

export type ShellRouteDeps = {
  sessionRoute: SessionRouteFn; json: Json; log: Log; agent: Agent;
  projects: Pick<ProjectStore, "resolveFor">; backends: Pick<Backends, "get">;
  registerState: RegisterStateFn; refreshState: RefreshStateFn;
  /** (Stage 12.9a, D662) a command is a window of the worktree tracking (src/worktree-track.ts). */
  track?: WorktreeWindows;
};

/** (Stage 5.0v) The request ids of a session's commands kept in memory to answer a retry (the newest ones). */
export const SHELL_REQUESTS = 8;
/** A command's request id as its outcome entry's submission carries it (apart from the messages' ids). */
export const shellRequest = (rid: string) => `shell:${rid}`;

/**
 * (Stage 10.3b, D487) A new worktree's setup command (the project's settings only, never a request's or the repository's
 * files), run by the caller holding the session lock (src/server.ts newSession, after the attach): as "!" in the new
 * worktree (the user's command: login env, its network, the last SHELL_MAX_BYTES kept), `timeoutMs` at most, shown as
 * the session's running command (state.shell.running; POST /shell/stop stops it, a delete kills it), its outcome a
 * command entry (origin "setup", the agent's message says so). Never throws (an outcome "failed").
 * (Stage 10.3f) `env` over the user's (src/worktree-finish.ts setupEnv: PIAYN_ROOT_PATH, PIAYN_WORKTREE_PATH,
 * PIAYN_SESSION_ID, PIAYN_BRANCH); meta.setupPending while it runs, so a server's stop meanwhile leaves its note at the
 * next start (src/session-folder.ts noteSetupCut).
 */
export function runSetupCommand(conv: any, command: string, timeoutMs: number, env: Record<string, string> = {}): Promise<ShellData> {
  if (!heldRun) return Promise.resolve({ command: maskExec(command), context: true, status: "failed", code: null, ms: 0, output: "", error: "no command runner", at: Date.now(), origin: "setup" });
  return heldRun(conv, command, timeoutMs, env);
}
/** (Stage 10.3b) Stops session `id`'s running command (a delete of a session whose setup command runs): whether one ran. */
export const stopSessionCommand = (id: string): boolean => stopFor?.(String(Number(id))) ?? false;
let heldRun: ((conv: any, command: string, timeoutMs: number, env: Record<string, string>) => Promise<ShellData>) | undefined;
let stopFor: ((key: string) => boolean) | undefined;

/** A command running in a session (in memory: a restart kills it with the project runners and writes no entry). */
type Running = {
  id: string; command: string; context: boolean; at: number; ac: AbortController; stopped: boolean; requestId?: string;
  /** (Stage 10.4a) "setup": a new worktree's setup command (the running bar says so) */
  origin?: "setup";
  /** Settles once it has ended and its outcome is recorded (or dropped); `ended` settles it. */
  done: Promise<void>; ended: () => void;
};

export function registerShellRoutes({ sessionRoute, json, log, agent, projects, backends, registerState, refreshState, track }: ShellRouteDeps): void {
  const timeoutMs = Number(stubEnv("PIAYN_SHELL_TIMEOUT_MS")) > 0 ? Number(stubEnv("PIAYN_SHELL_TIMEOUT_MS")) : SHELL_TIMEOUT_MS;
  /** By the conversation's numeric id ("07" and "7" are one session). */
  const running = new Map<string, Running>();
  /** (Stage 5.0v) By session: the request ids of its commands that ended, the newest last (SHELL_REQUESTS at most). */
  const endedIds = new Map<string, string[]>();
  const remember = (key: string, rid: string | undefined) => {
    if (rid === undefined) return;
    const list = (endedIds.get(key) ?? []).filter((x) => x !== rid);
    list.push(rid);
    endedIds.set(key, list.slice(-SHELL_REQUESTS));
  };
  let seq = 0;
  registerState("shell", {
    order: 64, hub: true,
    load: async (conv) => {
      const r = running.get(String(conv.id));
      return r ? { shell: { running: { id: r.id, command: maskAll(r.command), context: r.context, at: r.at, ...(r.origin ? { origin: r.origin } : {}) } } } : {};
    },
  });
  const push = (id: unknown) => refreshState(String(id), "shell").catch(() => {});
  /** Kills `r` (Stop, a deleted session); false when it was stopped already. */
  const stop = (r: Running): boolean => {
    if (r.stopped) return false;
    r.stopped = true;
    r.ac.abort();
    return true;
  };
  // no message starts a run while a command runs (a scheduled one waits for `until`)
  registerSendGate((cid) => {
    const r = running.get(String(Number(cid)));
    return r ? refuse(SendRefused, "shell_running", "a command runs in this session: wait for it or stop it first", { status: 409, extra: { until: r.done } }) : undefined;
  });
  // a deleted session's command is killed, and has ended (its process gone) before the worktree is removed
  onSessionDeleted(async (cid) => {
    const key = String(Number(cid)), r = running.get(key);
    endedIds.delete(key);
    if (!r) return;
    if (stop(r)) log(`session ${key} command stopped (session deleted)`);
    await Promise.race([r.done, Bun.sleep(5000)]);
  });

  /** Runs `r` through the session's project backend, in its folder; the outcome as stored. Never throws. */
  async function execute(conv: any, r: Running, ms = timeoutMs, env?: Record<string, string>): Promise<ShellData> {
    const t0 = Date.now();
    const base = { command: maskExec(r.command), context: r.context, at: r.at };
    try {
      const pid = await sessionProject(agent, conv);
      const p = projects.resolveFor({ conversationId: conv.id, projectId: pid || null });
      const cwd = await sessionFolder(agent, conv, p.path, p.host ? (backends.get(p).path ?? true) : false); // (its worktree, or a team member's own folder: Stage 3.8f)
      const b = backends.get(p);
      // (Stage 12.1v, D624) the session's temporary folder as TMPDIR, TMP and TEMP; (Stage 12.3g, D627) an SSH project's
      // made on its host by its helper (none when that fails: the command runs as before)
      const tmp = p.host ? ((await b.tmp?.env(String(conv.id)).catch((e: any) => { log(`session ${conv.id}: its temporary folder on the host: ${errLine(e)}`); return undefined; })) ?? {}) : sessionTmpEnv(p.path, String(conv.id), { log });
      const all = { ...tmp, ...env };
      await track?.open(`shell:${r.id}`, String(conv.id), "shell", r.command);
      const res = await b.run(shellArgv(b, r.command), { cwd, net: true, userCommand: true, timeoutMs: ms, maxBytes: SHELL_MAX_BYTES, keepTail: true, signal: r.ac.signal, ...(Object.keys(all).length ? { env: all } : {}) });
      const status: ShellStatus = res.timedOut ? "timeout" : r.stopped ? "stopped" : res.code === null ? "killed" : "done";
      return { ...base, status, code: res.code, ms: Date.now() - t0, output: runOutput(res), ...(res.truncated ? { truncated: true } : {}), at: r.at };
    } catch (e: any) {
      // (a stop before the command started: run() rejects with "aborted")
      if (r.stopped) return { ...base, status: "stopped", code: null, ms: Date.now() - t0, output: "" };
      return { ...base, status: "failed", code: null, ms: Date.now() - t0, output: "", error: errLine(e, 500, { exec: true }) };
    } finally {
      await track?.close(`shell:${r.id}`);
    }
  }

  heldRun = async (conv, command, ms, env) => {
    const key = String(conv.id);
    let ended!: () => void;
    const done = new Promise<void>((resolve) => { ended = resolve; });
    const r: Running = { id: `${Date.now().toString(36)}${(++seq).toString(36)}`, command, context: true, at: Date.now(), ac: new AbortController(), stopped: false, done, ended, origin: "setup" };
    running.set(key, r);
    await push(key);
    log(`session ${key} worktree setup command started (${command.length} characters)`);
    try {
      // (Stage 10.3s, SR3 O7) a !cmd's checks again, now: a command the settings kept (a secret registered since it was
      // saved) is not run, and its entry says why (failed) instead of the setup going without a word
      let refused: string | undefined;
      try { shellCommand(command); } catch (e: any) { refused = e instanceof ShellRefused ? e.message : errLine(e, 500); }
      if (!refused) await setSetupPending(conv, maskExec(command)).catch(() => {}); // (Stage 10.3f)
      const d: ShellData = refused
        ? { command: maskExec(command), context: true, status: "failed", code: null, ms: 0, output: "", error: `not run: ${refused}`, at: r.at, origin: "setup" }
        : { ...(await execute(conv, r, ms, env)), origin: "setup" };
      try { await noteShell(conv, d, ms); await setSetupPending(conv, undefined); }
      catch (e: any) { if (!(e instanceof SessionGone)) log(`session ${key} setup command outcome not recorded: ${maskAll(String(e?.message ?? e))}`); }
      log(`session ${key} worktree setup command ${d.status === "done" ? `exited with code ${d.code}` : d.status} after ${d.ms} ms`);
      return d;
    } finally {
      if (running.get(key) === r) running.delete(key);
      r.ended();
      await push(key);
    }
  };
  stopFor = (key) => { const r = running.get(key); return r ? stop(r) : false; };

  sessionRoute("shell", { sub: /^(?:stop|\d{1,15})$/ }, async ({ req, smallJson, conv, id, sub, gone }) => {
    const key = String(conv.id);
    if (req.method === "GET" && sub !== undefined && sub !== "stop") {
      const out = await shellEntryOutput(conv, Number(sub));
      return out ? json(200, out) : json(...refusalReply(refuse(Refusal, "no_such_entry", "no such command entry", { status: 404 }), "none"));
    }
    if (req.method !== "POST") return;
    if (sub === "stop") {
      // {id}: only that command (a Stop sent for one that ended meanwhile leaves the next one alone); none: any
      const { body, error } = await smallJson(1024);
      if (error) return error;
      const want = body !== null && typeof body === "object" && !Array.isArray(body) ? body.id : undefined;
      if (want !== undefined && typeof want !== "string") return json(...refusalReply(refuse(Refusal, "bad_shell", "id must be a string", { status: 400 }), "none"));
      const r = running.get(key);
      if (!r || (want !== undefined && want !== r.id)) return json(200, { ok: true, stopped: false });
      if (stop(r)) log(`session ${id} command stopped`);
      return json(200, { ok: true, stopped: true });
    }
    if (sub !== undefined) return;
    const { body, error } = await smallJson(4096 + 6 * 4000);
    if (error) return error;
    if (!isJsonObject(body)) return json(...refusalReply(refuse(Refusal, "bad_shell", OBJECT_REQUIRED, { status: 400 }), "none"));
    if (body.context !== undefined && typeof body.context !== "boolean") return json(...refusalReply(refuse(Refusal, "bad_shell", "context must be true or false", { status: 400 }), "none"));
    if (badRequestId(body.requestId)) return json(...refusalReply(refuse(Refusal, "bad_request_id", "requestId must be 1-100 characters", { status: 400 }), "none"));
    const rid: string | undefined = body.requestId;
    let command: string;
    try { command = shellCommand(body.command); } catch (e) {
      if (e instanceof ShellRefused) return json(...refusalReply(e));
      throw e;
    }
    // Not while the agent works: its tools and the command would act on the same folder at once, and the outcome would
    // land in the middle of an answer. The checks and the start are one step under the session lock, which sendMessage
    // holds too (its send gate refuses while a command runs): neither can slip in between the other's check and start.
    let ended!: () => void;
    const done = new Promise<void>((resolve) => { ended = resolve; });
    const r: Running = { id: `${Date.now().toString(36)}${(++seq).toString(36)}`, command, context: body.context !== false, at: Date.now(), ac: new AbortController(), stopped: false, done, ended, ...(rid !== undefined ? { requestId: rid } : {}) };
    const refused = await withSessionLock(key, async () => {
      // (Stage 5.0v) the same request again (its answer lost): the command is not run twice
      if (rid !== undefined) {
        const now = running.get(key);
        if (now && now.requestId === rid) return json(202, { ok: true, repeat: true, run: { id: now.id, command: maskAll(now.command), context: now.context, at: now.at } });
        if (endedIds.get(key)?.includes(rid) || await conv.commit((tx: any) => tx.submissionByRequest(conv.id, shellRequest(rid)), context).catch(() => undefined)) return json(200, { ok: true, repeat: true });
      }
      if (running.has(key)) return json(...refusalReply(refuse(Refusal, "shell_running", "a command already runs in this session: stop it first", { status: 409 }), "none"));
      if (!(await getSession(agent, key))) return gone(); // (deleted meanwhile: the delete held the lock)
      if (await sessionWorking(conv)) return json(...refusalReply(refuse(Refusal, "session_busy", "the session is working: stop it first", { status: 409 }), "none"));
      // a session with no usable project (its folder gone, PiP's made-up one, Stage 3.3h) is refused here, as the other
      // project-bound verbs are, rather than taken and failed in its card (execute checks again: the folder may go)
      try { projects.resolveFor({ conversationId: conv.id, projectId: (await sessionProject(agent, conv)) || null }); } catch (e) {
        if (e instanceof ProjectError) return json(e.status, refusalBody(e, "all"));
        throw e;
      }
      running.set(key, r);
      return undefined;
    });
    if (refused) return refused;
    log(`session ${id} command started (${command.length} characters${r.context ? "" : ", not in context"})`);
    void (async () => {
      const d = await execute(conv, r);
      try { await noteShell(conv, d, timeoutMs, rid !== undefined ? shellRequest(rid) : undefined); }
      catch (e: any) { if (!(e instanceof SessionGone)) log(`session ${id} command outcome not recorded: ${maskAll(String(e?.message ?? e))}`); }
      finally {
        if (running.get(key) === r) { running.delete(key); remember(key, rid); }
        r.ended();
        await push(id);
      }
      log(`session ${id} command ${d.status === "done" ? `exited with code ${d.code}` : d.status} after ${d.ms} ms`);
    })();
    await push(id);
    return json(202, { ok: true, run: { id: r.id, command: maskAll(command), context: r.context, at: r.at } });
  });
}
