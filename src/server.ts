// HTTP server (Bun.serve): static UI, JSON API, SSE per session. Login (token -> cookie) only with --auth token; the
// default (--auth off) has no login and relies on the bind/peer-address rules below (loopback or Tailscale only).
import { chmodSync, existsSync, mkdirSync, rmSync, statSync, watch, writeFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { deviceId, ensureDirs, modelsJsonPath, prepareTranspilerCache, resolvePaths } from "./home.ts";
import type { CodeMode } from "./codemode.ts";
import type { AuthMode } from "./serve-settings.ts";
import { COMPACTION_FILE, compactionReader } from "./compaction.ts"; // data/compaction.json (Stage 3.9x, D182)
import { archiveSession, context, createSession, deleteSession, deleteSessionLocked, getSession, imageInput, listSessions, openAgent, projectSessions, renameSession, sessionModelInfo, sessionProject, sessionOccupied, setSessionModel, runStartedAt, stoppedTasks, stopSession, summarize, historyItems, toolResultText, toolResultImage, MAX_HISTORY_LIMIT, searchSession, MAX_SEARCH_QUERY, clearGoal, forkedFromInfo, isForkAncestor, attachWorktree, sessionWorktree, worktreeField, worktreeSharers, sessionFolder, withSessionLock, SessionGone, TitleInvalid, type Agent, type ThinkingLevel } from "./agent.ts";
import { PROJECT_ID, ProjectError, ProjectStore, within, type Project } from "./projects.ts";
import { LEGACY_SCAN_FILE, migrateLegacyDefault } from "./legacy.ts";
import { ProjectRunners } from "./project-runner.ts";
import { Backends, shellArgv, type ProjectBackend } from "./backend.ts";
import { SshError } from "./ssh/errors.ts";
import type { SshRemote } from "./ssh/remote.ts";
import { SSH_PATHS } from "./ssh/types.ts";
import type { FolderIo } from "./teams.ts";
import { branchField, HeadCache, headFreshMs, headWithin, sameHead, type Head } from "./branch.ts";
import { checkWorktreeSupport, createWorktree, discardWorktree, removeWorktree, statsText, worktreeRootOf, WorktreeError, type WorktreeCheck } from "./worktrees.ts";
import { newClaim, releaseClaim } from "./worktrees.ts"; // (a worktree make's claim, Stage 6.9a)
import { ModelsError } from "@earendil-works/pi-ai/models";
import { FileCredentialStore, LoginError } from "./credentials.ts";
import { LoginFlows } from "./login-flow.ts";
import { preferredDefault, ProviderDirectory } from "./registry.ts";
import { EndpointStore } from "./endpoints.ts"; // OpenAI-compatible endpoints (Stage 4.7q, D229)
import { archifySkills } from "./archify.ts";
import { designChecker } from "./design/check.ts"; // design mode's self-check (Stage 4.0e, D189)
import { designSkills } from "./design/mounts.ts"; // the built-in /skill:design (Stage 4.0e, D189)
import { designStore } from "./design/store.ts"; // design mode's store (Stage 4.0a, D189)
import { deviceCacheInfo, deviceCacheOn } from "./device-cache.ts"; // the session cache on the device (Stage 4.3d, D206)
import { owning, taskGraphState, viewOnce, viewState } from "./durable-views.ts"; // pi-durable 1.5 watches as followed values (Stage 4.7j)
import { cursorBind, cursorMemo, cursorState, parseHave, pushMessage, revState, revToken, sameJson, streamDeltas, streamGrows, streamWindow, type CursorMemo, type PushBase, type StateHave } from "./state-cursor.ts"; // only what is new for a tab that kept the session (Stage 4.5c, D210), every push (Stage 4.6a, D212), a growing item (Stage 5.7t5, D311)
import { setLspBinDir } from "./lsp/binaries.ts";
import { LSP_EXTENSION } from "./lsp/tool.ts";
import { createAgentDefs, projectPlace } from "./agent-defs.ts"; // agent definitions (Stage 3.9l, D174)
import { spendAllows } from "./cache-keeper.ts"; // prompt cache warming (Stage 3.9w, D181)
import { stallSettings } from "./stall.ts"; // when a linked session at work counts as stalled (Stage 4.9i, D254)
import { Auth } from "./auth.ts";
import { acquireLock } from "./lock.ts";
import { announceStopping, RESTART_CODE } from "./supervise.ts";
import { versionInfo } from "./version.ts";
import { createMaskMemo, errLine, maskAll, maskDeep, type MaskMemo, registerSecret, MIN_SECRET_LENGTH, setMaskLog, setTokenHashSource, takeShortSecretWarnings } from "./mask.ts";
import { createGhTokenReader } from "./github.ts"; // gh's stored token, read for the masking only (Stage 6.4u, D352)
import { createHostKeys, GH_START_WAIT_MS, piAgentDir, piAgentLabel } from "./host-keys.ts"; // the owner's keys outside this home masked (Stage 6.4t, D352)
import { type ModelResult, PROVIDER_ID, thinkingWarning } from "./models.ts";
import { ProviderError, ProviderStore } from "./provider.ts";
import { rotatingLog } from "./logfile.ts";
import { createConfinedEnv } from "./confined-env.ts";
import { buildFsHelper } from "./fs-pool.ts";
import { reapProcessGroups } from "./reap.ts";
import { loadStatic, SECURITY_HEADERS } from "./static.ts";
import { startupClock } from "./startup-time.ts"; // the start's steps in one log line (Stage 7.9g)
import { MAX_UPLOAD_BODY, UPLOAD_CONCURRENCY, UPLOAD_MAX_BYTES, UploadError, Uploads } from "./upload.ts";
import { loadVendor } from "./vendor.ts";
import { webBundle, webCacheRoot, type WebBuild } from "./web-build.ts";
import { createCommandSources, expandCommand, type Expanded } from "./prompts.ts";
// Feature modules (src/features/<x>.ts): one import each, alphabetical by path — parallel tracks insert at their slot (docs/coding-rules.md §4, server.ts format)
import { registerAboutRoutes } from "./features/about.ts";
import { registerAgentDefRoutes } from "./features/agent-defs.ts";
import { registerAllDesignsRoutes } from "./features/all-designs.ts";
import { archifyFolders } from "./features/archify.ts";
import { askToolOptions, registerAskRoutes } from "./features/ask.ts";
import { backgroundService, registerBackgroundRoutes } from "./features/background.ts";
import { folderSharing, registerBranchRoutes, type BranchFolder } from "./features/branches.ts";
import { registerChangesRoutes } from "./features/changes.ts";
import { registerCleanupRoutes } from "./features/cleanup.ts";
import { registerContextOpsRoutes } from "./features/context-ops.ts";
import { registerContextUsageRoutes } from "./features/context-usage.ts";
import { registerDebugRoutes } from "./features/debug.ts";
import { designArchifyDelivered, registerDesignRoutes } from "./features/design.ts";
import { registerEndpointRoutes } from "./features/endpoints.ts";
import { extensionSettings, registerExtensionRoutes } from "./features/extensions.ts";
import { registerFilesRoutes } from "./features/files.ts";
import { registerFilesTreeRoutes } from "./features/files-tree.ts";
import { registerForkRoutes } from "./features/fork.ts";
import { registerGoalRoutes } from "./features/goals.ts";
import { registerHeldRoutes } from "./features/held.ts";
import { createLimits, limitTuning, registerLimitRoutes } from "./features/limits.ts";
import { lspService, registerLspRoutes } from "./features/lsp.ts";
import { registerMcpRoutes } from "./features/mcp.ts";
import { registerMessageRoutes } from "./features/messages.ts";
import { registerMemoryRoutes } from "./features/memory.ts";
import { registerPipRoutes } from "./features/pip.ts";
import { registerPlanRoutes } from "./features/plan.ts";
import { registerPrCommentRoutes } from "./features/pr-comment.ts";
import { githubRunners, prWatchOptions, registerPrWatchRoutes } from "./features/pr-watch.ts";
import { createPriceBook, registerPriceRoutes } from "./features/prices.ts";
import { registerPriority } from "./features/priority.ts";
import { registerProgressRoutes } from "./features/progress.ts";
import { registerProjectRoutes } from "./features/projects.ts";
import { registerProviderRoutes } from "./features/providers.ts";
import { registerPushRoutes } from "./features/push.ts";
import { registerQueueRoutes } from "./features/queue.ts";
import { ID_SUB, routeTable, type SessionRoute, type SessionRouteFn } from "./features/route.ts";
import { registerRunningRoutes } from "./features/running.ts";
import { registerScheduleRoutes } from "./features/schedules.ts";
import { registerSessionTagRoutes } from "./features/session-tags.ts";
import { registerSettingsRoutes } from "./features/settings.ts";
import { registerShellRoutes } from "./features/shell.ts";
import { registerSpendRoutes, SPEND_EXTENSION } from "./features/spend.ts";
import { registerSshRoutes } from "./features/ssh.ts";
import { registerStallWatch } from "./features/stall-watch.ts";
import { stateTable, type RefreshStateFn } from "./features/state.ts";
import { registerStranded } from "./features/stranded.ts";
import { registerSubagentModelRoutes } from "./features/subagent-models.ts";
import { registerSubagentBoardRoutes } from "./features/subagents-board.ts";
import { registerSubagentRoutes } from "./features/subagents.ts";
import { registerTeamRoutes } from "./features/teams.ts";
import { registerWebhookRoutes } from "./features/webhooks.ts";
import { registerWorkflowRoutes } from "./features/workflows.ts";
import { registerWorktreeRoutes, sweepWorktreeClaims } from "./features/worktree.ts";
// core-module imports that came with features (Stage 3.1b/3.1c), alphabetical by path
import { SendRefused } from "./agent.ts"; // (a send gate's refusal: 409 shell_running while a "!" command runs, Stage 3.1c)
import { modelProblem } from "./agent.ts"; // (why a linked session's model cannot be used now, Stage 3.4r)
import { mcpCardFor, type McpCardLookup } from "./agent.ts"; // (an MCP call's card from its start: the session project's tool index, Stage 3.7m)
import { continueSession, ContinueRefused } from "./agent.ts"; // (Continue a run that ended without an answer, Stage 4.7l)
import { listSessionPage } from "./agent.ts"; // (GET /api/sessions with `more`: the list stopped short, Stage 5.0b)
import { windowState } from "./agent.ts"; // (a stream's own window, ?win=N: a long session's first state small, Stage 8.6b)
import { MAX_QUEUED } from "./agent.ts"; // (a Send of held messages passes no queue cap, Stage 5.0d)
import { clearWorktreeClaim, registerSendGate } from "./agent.ts"; // (a session that opens before its worktree is made, Stage 6.8j; its make's claim, 6.9a)
import { addrClass, bindRefusal, checkPort, listenError, normHostPort, originFor } from "./bind.ts"; // the bind and address rules (Stage 5.7s8, review R8 S9)
export { addrClass, bindRefusal, canonicalHost, checkPort, ipv6Hextets, isWildcardHost, listenError, normHostPort, originFor, PortInUse } from "./bind.ts";
import { CHECK_MAX_BYTES } from "./goals.ts";
import { createMcpManager } from "./mcp/manager.ts"; // (MCP servers, Stage 3.7b)
import { MEMORY_EXTENSION, MemoryStore } from "./memory.ts";
import { badRequestId, isJsonObject, refusalBody } from "./refusal.ts";
import { readAllCapped } from "./stream-read.ts";
import { NUM_ID } from "./ids.ts";

export type ServeOptions = {
  host: string; port: number; home: string;
  /** --model / PIAYN_MODEL: pins the model (the provider page cannot change it). Undefined: the page's choice. */
  modelId?: string; modelSource?: "flag" | "env";
  allowedOrigins: string[]; stub?: boolean; thinkingLevel?: ThinkingLevel;
  /** --code-mode / PIAYN_CODE_MODE: overrides the saved code mode (Settings > Models) for this process. */
  codeMode?: CodeMode;
  /** Always mark the session cookie Secure (use behind an https front end). Otherwise Secure only on https requests. */
  secureCookie?: boolean;
  /** "off" (default): no login; bind and peer addresses must be loopback or Tailscale. "token": login token + cookie. */
  auth?: AuthMode;
  /** Extra names accepted in the Host header (e.g. the MagicDNS name), "name" or "name:port" (no port: the bound port). */
  allowedHosts?: string[];
  /** PIAYN_STUB_PROVIDERS=1 (tests, smoke checks): the registry also holds stub-key, stub-oauth, ... (no network). */
  stubProviders?: boolean;
  /** Run by `serve --supervise` (env PIAYN_SUPERVISED=1; counts only with the IPC channel, process.send): POST /api/restart exits 75 and the supervisor starts it again. */
  supervised?: boolean;
  /** (Stage 6.7e, D363) That supervisor is a piayn systemd service's main process (env PIAYN_SUPERVISED_UNIT): a restart is the whole unit's (/api/me `service`). */
  service?: boolean;
  /** (Stage 7.9g) bin/piayn.ts's import of this module, ms: the first step of the `startup:` log line (src/startup-time.ts). */
  importMs?: number;
};

/** HTTP status per sign-in / provider error code (LoginError from credentials.ts, registry.ts, login-flow.ts). */
const LOGIN_STATUS: Record<string, number> = {
  unknown_provider: 404, flow_gone: 404, prompt_gone: 404, not_stored: 404,
  login_unsupported: 400, empty_answer: 400, bad_answer: 400, bad_field: 400,
  login_busy: 409, env_managed: 409,
  credentials_corrupt: 500, credentials_fs: 500,
};
/**
 * The /api/<area> paths fetch() still answers itself, ahead of the global route table (login, logout) or after it
 * (the session list, feed and routes); src/features/route.ts routeTable refuses them.
 */
export const INLINE_AREAS: readonly string[] = ["login", "logout", "sessions"];
/** --auth / PIAYN_AUTH (src/serve-settings.ts, Stage 5.9h: bin/piayn.ts checks it there, before anything loads). */
export { parseAuthMode, type AuthMode } from "./serve-settings.ts";
export const MAX_REQUEST_BODY = 1024 * 1024; // 1 MiB; messages are capped at 200 KB below; uploads have their own cap
/**
 * The event streams' ping (Stage 6.0f, D331; after pi-pocket (MIT) 0.30.0 fdd0bd2a / 0860fde3): a named event the page
 * sees, with its period, as a stream opens and every period after (a session's /events, the list's /api/sessions/events).
 * public/lib.d/stream-watch.js makes a stream that hears nothing for 2.5 periods again (before: a ": ping" comment
 * every 15 s, which the page never saw, so a half-open stream kept the tab's state old until a reload).
 */
export const SSE_PING_MS = 15_000;
const SSE_PING = `event: ping\ndata: {"every":${SSE_PING_MS}}\n\n`;
/**
 * (Stage 7.9i) The browser's reconnection time for these two streams, named in their first block (before the first
 * ping): without it EventSource waits its own default, 3 s in Chrome, after a stream drops and between tries while the
 * server is away — after a restart (the server down about 0.3 s) the open tab said "reconnecting" for about 3 s. Now the
 * next try comes at most this long after the server is back; a try against a server that is away is one refused connection.
 */
export const SSE_RETRY_MS = 1000;
const SSE_FIRST = `retry: ${SSE_RETRY_MS}\n${SSE_PING}`;

/**
 * Reads a request body as text, stopping at max bytes (undefined: over the cap; "" when there is no body). Bun's
 * maxRequestBodySize is server-wide and is now the upload cap (MAX_UPLOAD_BODY), so every route reads through this with
 * its own cap; a chunked body that declares no length is counted while it is read, never buffered past the cap.
 */
export async function readBody(req: Request, max: number): Promise<string | undefined> {
  const got = await readAllCapped(req.body, max);
  return got === "over" ? undefined : new TextDecoder().decode(got as Buffer);
}

const COOKIE = "piayn_session";
// The one route whose body may exceed MAX_REQUEST_BODY (see readBody and the Content-Length precheck).
const UPLOAD_POST = /^\/api\/sessions\/\d+\/uploads$/;
const MESSAGES_POST = /^\/api\/sessions\/\d+\/messages$/;
let writeLog: ((line: string) => void) | undefined;
const stamp = () => `[${new Date().toISOString()}] [pid ${process.pid}]`;
const log = (...a: unknown[]) => {
  const line = `${stamp()} ${a.map((x) => maskAll(typeof x === "string" ? x : JSON.stringify(x))).join(" ")}`;
  console.log(line);
  writeLog?.(line);
};

// Last-resort handlers: log (masked) instead of dying silently or printing a secret-bearing stack.
let handlersInstalled = false;
function installCrashHandlers() {
  if (handlersInstalled) return;
  handlersInstalled = true;
  process.on("unhandledRejection", (e: any) => log("unhandledRejection:", String(e?.stack ?? e?.message ?? e)));
  process.on("uncaughtException", (e: any) => {
    log("uncaughtException (exiting):", String(e?.stack ?? e?.message ?? e));
    process.exit(70); // state may be inconsistent: exit nonzero; the flock is released by the kernel, restart resumes
  });
}

/** This process's id in /api/me (boot): the web UI's restart waits for a different one. */
const BOOT_ID = crypto.randomUUID();
const RATE_WINDOW_MS = Math.max(1000, Number(process.env.PIAYN_RATE_WINDOW_MS) || 60_000);

export async function serve(opts: ServeOptions) {
  installCrashHandlers();
  const clock = startupClock(opts.importMs); // (Stage 7.9g) the start's steps: one `startup:` line after listen
  const authMode: AuthMode = opts.auth ?? "off";
  // Supervised only with a live IPC channel as well: PIAYN_SUPERVISED=1 left in a shell (or inherited by a hand-started
  // serve) has no supervisor behind it, and a restart there (exit 75) would leave the server down for good.
  const supervised = !!opts.supervised && typeof process.send === "function";
  // Wildcard/unspecified addresses are refused in both modes (even when PIAYN_ALLOW_HOST names them).
  const refusal = bindRefusal(opts.host, authMode);
  if (refusal) throw new Error(refusal);
  const extraHosts: string[] = [];
  for (const e of opts.allowedHosts ?? []) {
    const n = normHostPort(e, opts.port);
    if (!n) throw new Error(`allowed host "${e}" is not a host name or host:port`);
    extraHosts.push(n);
  }
  const paths = resolvePaths(opts.home);
  ensureDirs(paths);
  writeLog = rotatingLog(join(paths.logs, "server.log"), { maxBytes: 10 * 1024 * 1024, keep: 2 });
  const lock = acquireLock(join(paths.data, "piayn.lock"));
  if (lock.tookOverStale) log("took over a stale lock (previous process is gone)");
  // (Stage 8.1b, D414) the web build (src/web-build.ts): its cache folder, else built while the start goes on; pinned.
  // (Stage 8.8b, D431) PIAYN_WEB_EXTRA (tests only: the e2e's fixture feature folder) is read here, once
  const webBuilding = webBundle({ root: join(import.meta.dir, ".."), cacheRoot: webCacheRoot(paths.data), extra: process.env.PIAYN_WEB_EXTRA || undefined, log }).catch((e): WebBuild => {
    log(`web: ${errLine(e)}`);
    return { ok: false, error: errLine(e), from: "none", ms: 0, compressed: Promise.resolve() };
  });
  try { const tc = prepareTranspilerCache(paths.transpilerCache); if (tc.cleared) log(`transpiler cache past its cap: emptied (${Math.round(tc.bytes / 1048576)} MB)`); } catch (e: any) { log(`transpiler cache: ${e?.code ?? e?.message ?? e}`); } // (Stage 7.9h, D413: the host children's shared bun cache)
  try { checkPort(opts.host, opts.port); } catch (e) { lock.release(); throw e; }

  // Secrets the server knows (API key, $ENV header values) are registered and masked exactly wherever they appear.
  // No models.json yet is not an error: the server starts and the web UI's provider page sets it up. A broken one (bad
  // JSON, plaintext key, unset env var) still stops the start as before.
  let thinkingNow = () => String(opts.thinkingLevel ?? "off");
  // Built-in providers' credentials (data/credentials.json, 600). load() logs a corrupt / unreadable file once; nothing
  // is ever written over it until it is fixed (credentials.ts).
  const credentials = new FileCredentialStore(join(paths.data, "credentials.json"), { log });
  credentials.load();
  // Projects (projects.ts): loaded before the agent opens and resumes (resumed tool calls build their env from it).
  // Any readable host folder may be a project (no path rules, user's decision; see projects.ts).
  // the SSH remote projects live in a second file (Stage 3.9b3, D160): projects.json keeps only this machine's folders
  // (Stage 6.5i, D354: `home` — $PIAYN_HOME and piayn's own folders there are never added, one that holds them only when asked)
  const projects = new ProjectStore({ file: paths.projectsFile, remoteFile: join(paths.root, SSH_PATHS.projects), log: (l) => log(l), home: paths.root });
  projects.load();
  for (const p of projects.list()) {
    const c = projects.check(p);
    if (!c.available) log(`project ${p.id} (${p.path}) is not available: ${c.reason} (kept in the list; its sessions' tools fail until it is fixed)`);
    // a project an older version took (Stage 6.5i, D354): kept and working, warned once a start
    const near = projects.nearHome(p.path);
    if (near === "inside") log(`warning: project ${p.id} (${p.path}) is piayn's data folder or inside it: its commands, worktrees and cleanups reach piayn's sessions and settings (kept; a new project there is refused — remove it from the list)`);
    else if (near === "holds") log(`warning: project ${p.id} (${p.path}) holds piayn's data folder ${paths.root}: its agent's commands over the whole folder reach piayn's sessions and settings (kept)`);
  }
  const provider = new ProviderStore({ dataDir: paths.data, modelsJson: modelsJsonPath(), log, pinned: opts.modelId, pinnedSource: opts.modelSource, managedExternally: !!process.env.PIAYN_MODELS_JSON, thinking: () => thinkingNow(), codeModePinned: opts.codeMode });
  {
    const r = provider.load();
    if (r.fatal && !opts.stub) { lock.release(); throw new Error(`model config: ${r.fatal}`); }
    if (!opts.stub && provider.status === "unconfigured") log("provider not configured: open the web UI's settings > providers (CLIProxyAPI address and key)");
    if (!opts.stub && provider.status === "error") log(`provider not usable: ${provider.error}; open the web UI's settings > providers`);
  }
  const auth = new Auth(paths.data);
  if (authMode === "token") {
    if (!auth.configured && auth.corrupt) { lock.release(); throw new Error(`${join(paths.data, "auth.json")} exists but cannot be used (unreadable, invalid JSON, or no valid tokenSha256): run \`piayn token\` to write a new login token`); }
    if (!auth.configured) { lock.release(); throw new Error("no login token yet: run `piayn token` first (or serve without --auth token)"); }
  } else if (auth.corrupt) {
    log(`warning: ${join(paths.data, "auth.json")} cannot be used (auth is off, so it is ignored for login; no login token is masked by hash)`);
  }
  auth.onWarn = (m) => log(m); // a later corrupt auth.json: warned once per version, the previous token stays active
  // The login token is masked by sha256 comparison (see mask.ts). Auth off: auth.json is never used for login, but a
  // token stored by an earlier token-mode run (or `piayn token` while this server runs) is still masked the same way;
  // with no stored token currentTokenHash() is undefined and the sliding-window scan is skipped entirely.
  setTokenHashSource(() => auth.currentTokenHash());
  setMaskLog((l) => log(l)); // token-scan budget exhaustion notices (lengths only)

  const reaped = reapProcessGroups(paths.pgids);
  log(`startup: reaped ${reaped.killed.length} leftover process group(s) (MCP servers, host launches, an older version's sandboxes) ${JSON.stringify(reaped.killed)}, pruned ${reaped.pruned} pidfile(s)`);
  // (Stage 7.0c, D376) the kill of the sandboxes a dead server of this home left with PPID 1 (Stage 5.8h, D314) is gone,
  // and (Stage 7.0d, D377) the removal of the files an older version's sandbox kept in data/run (Stage 6.4f, D351)
  // (Stage 6.4i, D351) what the projects' commands run through (util-linux): the start said "bwrap is not usable" before
  for (const [bin, what] of [["/usr/bin/setsid", "the projects' commands cannot start (their shell script runs it)"], ["/usr/bin/setpriv", "the file helpers and the projects' commands will not die with the server"]] as const) {
    if (!existsSync(bin)) log(`warning: no ${bin}: ${what}`);
  }
  const mcp = createMcpManager({ paths, log: (l) => log(l) }); // MCP servers (Stage 3.7b, src/mcp/manager.ts): the store comes with registerMcpRoutes
  mcp.reapLeftovers(); // MCP processes a previous run left (Stage 3.7c; whatever the switch says)
  // No tool writes a spill (Stage 6.4s, D352: the envs drop pi-durable's spill); what an older version or a crash left
  // here (a command's raw output) is wiped.
  rmSync(paths.spill, { recursive: true, force: true });
  mkdirSync(paths.spill, { recursive: true, mode: 0o700 });

  // File tools run their I/O in a helper on this computer (fs-helper.js, bundled once per start). One entry (shell
  // script + helper pool) per project, created on first use (project-runner.ts; Stage 6.4a, D351: every local project
  // runs on this computer, as a host-mode project did).
  const helperJs = join(paths.run, "fs-helper.js");
  try { await buildFsHelper(helperJs); } catch (e) { lock.release(); throw e; }
  const hostHome = process.env.PIAYN_HOST_HOME || homedir(); // HOME of the projects' commands (PIAYN_HOST_HOME: another one, tests)
  const runners = new ProjectRunners({ runDir: paths.run, pgids: paths.pgids, helperJs, log: (l) => log(l), hostHome });
  // a project's folder (Stage 3.9b2, src/backend.ts): every local project's backend is its runner (project-runner.ts)
  const backends = new Backends(runners);
  let sshRemote: SshRemote | undefined; // the SSH feature's remote projects (Stage 3.9e; set where its routes are registered)
  /** An SSH remote project's path flavor (sessionFolder's `remote`), false for a local project (Stage 3.9e2). */
  const remotePaths = (p: Project) => (p.host ? (backends.get(p).path ?? true) : false);
  /** A team start's cwd check in a project's folder (src/teams.ts memberFolder): its backend; none answers "no folder". */
  const folderIo = (id: string): FolderIo | undefined => {
    const p = projects.get(id);
    if (!p) return undefined;
    let b: ProjectBackend;
    try { b = backends.get(p); } catch { return { realpath: async () => undefined, isDir: async () => false }; }
    return { realpath: (x) => b.realpath(x), isDir: async (x) => (await b.pathKind(x, { follow: true })) === "dir" };
  };
  const archify = archifyFolders({ dataDir: paths.data, homesDir: paths.homes, transpilerCache: paths.transpilerCache, runDir: paths.run, pgids: paths.pgids, projects, runners, log }); // each session's Archify folder on the server, removed with it (Stage 3.8p, 3.9m); its finalize on the host (6.3g)
  const designs = designStore({ dataDir: paths.data, log, changed: (cid) => { void refreshState(cid, "design").catch(() => {}); } }); // each session's designs on the server (Stage 4.0a, D189; refreshState is defined below, called only later)
  const designCheck = designChecker({ store: designs, homesDir: paths.homes, transpilerCache: paths.transpilerCache, runDir: paths.run, pgids: paths.pgids, log }); // an HTML design's self-check on the host (Stage 4.0e, D189; 6.3h)
  const headFresh = headFreshMs(!!opts.stub); // HEAD_FRESH_MS; a stub server's PIAYN_HEAD_FRESH_MS (Stage 7.8d, D409)
  const heads = new HeadCache(undefined, undefined, headFresh); // the header's branch (src/branch.ts): /state and the SSE state
  // GET /state's fields after the summary, and the SSE state's after the branch (Stage 3.0w, src/features/state.ts):
  // each feature registers its key next to its code, in its old place (order); refreshState pushes a changed one.
  const sessionState = stateTable();
  log(`PIAYN_HOME ${paths.root}; ${projects.list().length} project(s)`);
  /** The tools' environment of one conversation: its project (checked on every build) in that project's folder. */
  // The conversation's cwd is its project's root, or its worktree inside the root (Stage 2.3b): the tools work there
  // (a cwd outside the root, or gone, falls back to the root), the context files' walk stops at the worktree's top.
  const isDir = (p: string) => { try { return statSync(p).isDirectory(); } catch { return false; } };
  const envFor = (t: { conversationId: unknown; cwd?: string; projectId?: string }) => {
    // an SSH remote project (Stage 3.9e1, §7.4): its env is built whatever its host's state (each operation fails on the
    // host instead), so the sections never render without it and never read this machine's folder of the same path
    const found = projects.lookupFor(t);
    if (found.host) {
      const contextRoot = t.cwd !== undefined ? worktreeRootOf(found.path, t.cwd, backends.get(found).path) : undefined;
      return backends.remoteEnv(found, { ...(t.cwd !== undefined ? { cwd: t.cwd } : {}), ...(contextRoot ? { contextRoot } : {}), session: String(t.conversationId) });
    }
    const p = projects.resolveFor(t); // throws ProjectError project_unavailable: the tool call ends with a clean error
    const runner = runners.get(p);
    const contextRoot = t.cwd !== undefined ? worktreeRootOf(p.path, t.cwd) : undefined;
    // a team member's folder inside a worktree that is gone (Stage 3.8f): the worktree's top, not the project root's checkout
    const cwd = t.cwd !== undefined && contextRoot !== undefined && t.cwd !== contextRoot && !isDir(t.cwd) && isDir(contextRoot) ? contextRoot : t.cwd;
    return createConfinedEnv(p.path, runner.shellPath, { fs: runner.fs, spillDir: paths.spill, homePath: runner.homePath, cwd, ...(contextRoot ? { contextRoot } : {}), unconfined: true, log: (l) => log(`[${p.id}] ${l}`) });
  };
  /**
   * After a session is deleted: its worktree folder goes (forced; git prunes its record), its branch stays. Best effort:
   * a failure (project gone or unavailable, git refusing) is logged, never the delete's failure.
   */
  const dropWorktree = async (sid: string, pid: string, wt: { path: string; branch: string; shared?: true } | undefined) => {
    if (!wt || wt.shared) return; // (a linked session's: its parent's worktree, Stage 3.2h)
    // a linked session (a subagent or a team member) its delete did not take still works in it (logged there): the folder stays with it
    const left = (await worktreeSharers(agent, sid, wt.path).catch(() => [])).length;
    if (left) { log(`session ${sid}: its worktree ${maskAll(wt.path)} kept: ${left} linked session(s) still work in it`); return; }
    try {
      const p = projects.resolveFor({ conversationId: sid, projectId: pid || null });
      await removeWorktree(backends.get(p), p.path, wt);
      log(`session ${sid}: removed its worktree (branch ${maskAll(wt.branch)} kept)`);
    } catch (e: any) { log(`session ${sid}: its worktree ${maskAll(wt.path)} was not removed: ${maskAll(String(e?.message ?? e))}`); }
  };

  const dbPath = join(paths.data, "piayn.sqlite");
  // No tool environment is built before the startup migration of the old default project's sessions (legacy.ts) is done:
  // a tool call resumed by Harness.open waits for it.
  let migrated!: () => void;
  const ready = new Promise<void>((r) => { migrated = r; });
  // Prompt templates and skills (src/prompts.ts, Stage 2.5e): the session folder's and $PIAYN_HOME's prompts/ and skills/
  // (+ the built-in Archify skill while its switch is on, src/archify.ts, and /skill:design while design's is, Stage 4.0e;
  // `extensions` is set below, before any find)
  const commands = createCommandSources(paths.root, () => [...archifySkills((id) => extensions.isEnabled(id)), ...designSkills((id) => extensions.isEnabled(id))]);
  /**
   * A session's goal check (Stage 2.5j, goals.ts): `bash -c` in its project's folder (its worktree if any),
   * the project's network as the agent's own bash has it (a check that passes there must not fail here for want of it),
   * stderr into stdout, the output's end kept (CHECK_MAX_BYTES). RAW output: the goal hook exec-masks it.
   */
  const runGoalCheck = async (t: { conversationId: string; projectId?: string | null; cwd?: string }, command: string, o: { signal: AbortSignal; timeoutMs: number }) => {
    const p = projects.resolveFor({ conversationId: t.conversationId, projectId: t.projectId ?? null });
    const b = backends.get(p);
    const r = await b.run(shellArgv(b, command), { cwd: t.cwd, net: true, userCommand: true, timeoutMs: o.timeoutMs, maxBytes: CHECK_MAX_BYTES, keepTail: true, signal: o.signal });
    return { code: r.code, output: r.stdout + r.stderr, timedOut: r.timedOut };
  };
  // the goal hook changed a session's goal: its open streams get it (set once the hubs exist, below)
  let goalChanged = (_id: string) => {};
  const goalTimeoutMs = Number(process.env.PIAYN_GOAL_TIMEOUT_MS) > 0 ? Number(process.env.PIAYN_GOAL_TIMEOUT_MS) : undefined; // tests
  // a schedule task changed a session's schedules (Stage 2.5k): its open streams get them (set once the hubs exist)
  let schedulesChanged = (_id: string) => {};
  // a session's plan progress changed (Stage 5.2d, D274): its row numbers in the next `sessions` event, its open streams' state
  let progressChanged = (_id: string, _row: { done: number; total: number; blocked?: number } | undefined) => {};
  // the model wrote a session's title (Stage 2.5r): set once the streams exist (below)
  let titleWritten = (_id: string, _title: string) => {};
  // a model request ended (Stage 2.5l): the provider directory, made after the agent, checks a sign-in it names (below)
  let modelResult = (_r: ModelResult) => {};
  // tests only: the harness clock this far ahead (a restart "later" sends what came due meanwhile), the schedules' look
  const clockOffset = Number(process.env.PIAYN_CLOCK_OFFSET_MS) || 0;
  const scheduleTickMs = Number(process.env.PIAYN_SCHEDULE_TICK_MS) > 0 ? Number(process.env.PIAYN_SCHEDULE_TICK_MS) : undefined;
  // Settings > Extensions (Stage 3.1a): the owner's switches, data/extensions.json (600); the agent reads them per request
  const extensions = extensionSettings({ file: join(paths.data, "extensions.json"), log });
  // The projects' language servers (Stage 3.9p, D176, src/features/lsp.ts): the lsp tools' target and Settings > LSP
  setLspBinDir(join(paths.data, "lsp", "bin"), log); // rust-analyzer installed here (Stage 3.9s, src/lsp/binaries.ts)
  const lsp = lspService({ projects, backends, extensions, log, agent: () => agent });
  // Background tasks (Stage 3.9v, D180, src/features/background.ts): the background tool's tasks in the projects' folders
  const background = backgroundService({ projects, backends, extensions, log, dataDir: paths.data, agent: () => agent });
  // When a linked session at work counts as stalled (Stage 4.9i, D254, src/stall.ts): data/stall.json, Settings > Extensions;
  // the stall watch's time (Stage 5.6a, D291: the board and list show its marks)
  const stall = stallSettings(paths.data);
  // Agent definitions (Stage 3.9l, D174, src/agent-defs.ts): $PIAYN_HOME/agents and each project's .piayn/agents (its backend)
  const agentDefs = createAgentDefs({
    globalDir: join(paths.root, "agents"),
    project: (pid) => { const p = projects.get(pid); if (!p) return undefined; try { return projectPlace(backends.get(p)); } catch { return undefined; } },
  });
  // Project memory (Stage 3.1b, src/memory.ts): data/memory/<projectId>.json (600); a proposal pushes the sessions' state
  const memory = new MemoryStore({ dir: join(paths.data, "memory"), log: (l) => log(l) });
  let memoryChanged = (_pid: string) => {};
  let subagentsChanged = (_id: string) => {}; // a session's subagents changed (Stage 3.2h): set once the hubs exist
  let workflowsChanged = (_id: string) => {}; // a session's workflows moved on (Stage 5.2h): set once the hubs exist
  let teamsChanged = (_id: string) => {}; // a lead's team changed (Stage 3.3g): set once the hubs exist
  // Estimated prices (Stage 3.4f, src/prices.ts): models.dev's list in data/prices.json (600), fetched after listen
  const prices = createPriceBook({ file: join(paths.data, "prices.json"), log, stub: !!opts.stub, url: process.env.PIAYN_PRICES_URL, active: () => extensions.isEnabled(SPEND_EXTENSION) });
  // The server's gh (Stage 3.5a, D115): one set of checks and one read runner (src/github.ts: gh's pinned file and
  // config), shared by every feature that runs the host's gh
  const ghRunners = githubRunners({ runDir: paths.run, log });
  // The owner's keys outside this home (Stage 6.4t, D352, src/host-keys.ts): Pi's files (~/.pi/agent) read now, before
  // any run resumes, and as they change; their secret values registered for masking (never logged; a file that will not
  // do is left unread, the server runs on). Stage 6.4u: and gh's tokens (hosts.yml's, and what gh keeps in the keyring:
  // `gh auth token` through the gh runners' checks); the start waits for gh's first answers at most GH_START_WAIT_MS
  const hostKeys = createHostKeys({ piDir: piAgentDir(process.env), piLabel: piAgentLabel(process.env), log: (l) => log(l), ghConfigDir: ghRunners.checks.configDir, ghToken: createGhTokenReader({ checks: ghRunners.checks }), env: process.env });
  clock.mark("setup");
  {
    let waited: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([hostKeys.ready, new Promise<void>((r) => { waited = setTimeout(r, GH_START_WAIT_MS); })]);
    clearTimeout(waited);
  }
  clock.mark("gh wait");
  // Waiting out provider limits (Stage 3.9u, D179, src/features/limits.ts): the gate over data/limits.json (600)
  const limits = createLimits({ file: join(paths.data, "limits.json"), log, ...(clockOffset ? { now: () => Date.now() + clockOffset } : {}), tuning: limitTuning(process.env.PIAYN_LIMIT_TUNING), simulate: process.env.PIAYN_LIMIT_SIMULATE }); // (3.9u2) simulated limits armed at start
  // openAgent's options: one option per line, alphabetical — parallel tracks insert at their slot (docs/coding-rules.md §4, server.ts format)
  const agent: Agent = await openAgent({
    agentDefs: (pid) => agentDefs.effective(pid || undefined), // the user's agent definitions (Stage 3.9l, D174)
    archifyDelivered: designArchifyDelivered({ store: designs, extensions, archifyFolder: (cid) => archify.folderOf(cid), log }), // a delivered Archify diagram kept as a design version (Stage 4.0d, D189)
    archifyJail: (id) => archify.jail(id), // the session's Archify folder and its finalize (Stage 3.9m, 6.3g; src/features/archify.ts)
    ask: askToolOptions(log), // the Ask card (Stage 4.1d, D192; Stage 6.1d, D339: its call parks on the answer)
    background: background.tool, // the background tool (Stage 3.9v, D180)
    commands,
    compaction: compactionReader(join(paths.data, COMPACTION_FILE), log), // when a model's context compacts, per model too (Stage 3.9x, D182)
    credentials,
    dbPath,
    design: { store: designs, checker: designCheck }, // the design tool (Stage 4.0e, D189)
    envFor,
    extensions,
    goalTimeoutMs,
    legacyProject: () => projects.legacyId,
    limits: limits.gate,
    linkedModels: { allowed: () => provider.subagentModels(), problem: (ref) => modelProblem(agent, directory, ref) }, // Stage 3.4r: the owner's list (Settings > Models); called only on a tool call, after agent and directory exist
    log,
    lsp: lsp.tools, // the language servers' tools and the edit check (Stage 3.9p, D176)
    mcp, // MCP servers (Stage 3.7b: accepted, used from Stage 3.7f)
    memory,
    modelPrices: prices,
    ...(clockOffset ? { now: () => Date.now() + clockOffset } : {}), // now: only with PIAYN_CLOCK_OFFSET_MS (tests); no other option sets it
    onGoal: (id) => goalChanged(id),
    onMemory: (pid) => memoryChanged(pid),
    onModelResult: (r) => modelResult(r),
    onProgress: (id, row) => progressChanged(id, row), // a session's plan progress changed (Stage 5.2d, D274)
    onSchedule: (id) => schedulesChanged(id),
    onSubagents: (id) => subagentsChanged(id),
    onTeams: (id) => teamsChanged(id),
    onTitle: (id, title) => titleWritten(id, title),
    onWorkflows: (id) => workflowsChanged(id),
    pip: true,
    pipInstructions: join(paths.data, "pip.md"), // the owner's standing instructions for PiP (Stage 4.3c, D205)
    prComment: { gh: ghRunners.gh, ghWrite: ghRunners.ghWrite }, // PR comment (Stage 3.5b): the server's read runner (PR watch's) and its one write runner
    projectBackend: (id) => { const p = projects.get(id); if (!p) return undefined; try { return backends.get(p); } catch { return undefined; } }, // workflows' handoff files (Stage 5.2g, D276)
    projectIo: (id) => folderIo(id), // a team start's cwd checked in the project's folder (Stage 3.9b3: its backend)
    projectModel: (id) => projects.get(id)?.defaultModel,
    projectPath: (id) => projects.get(id)?.path, // a team member's cwd stays inside it (Stage 3.8f)
    projectRemote: (id) => { const p = projects.get(id); return p?.host ? { ...(sshRemote?.prompt(p) ?? { hostId: p.host }), root: p.path } : undefined; }, // an SSH remote project's prompt side: ssh_host, its host's files (Stage 3.9e)
    provider,
    prWatch: prWatchOptions({ gh: ghRunners.gh }), // PR watch (Stage 3.3j): the host's read-only gh (src/github.ts; 3.4z: refused while a project holds what gh depends on; 3.5a: the server's one runner)
    ready,
    runGoalCheck,
    scheduleTickMs,
    spillDir: paths.spill,
    stopRun: (conv, id, only) => stopRun(conv, id, { only }), // a queued message's Interrupt (Stage 3.8c): Stop of that run only
    stub: opts.stub,
    stubProviders: opts.stubProviders,
    subagents: true,
    teams: true,
    thinkingLevel: opts.thinkingLevel,
  });
  // (Stage 5.3f) data/legacy-scan.json: a scan that found none is not done again for the conversations it looked at
  try { await migrateLegacyDefault(agent, projects, { folder: paths.legacyWorkspace, log: (l) => log(l), mark: join(paths.data, LEGACY_SCAN_FILE) }); } finally { migrated(); }
  clock.mark("agent");
  const web = await webBuilding;
  clock.mark("web");
  // Status rows, the expired-sign-in sweep and model rows (registry.ts); sign-in flows (login-flow.ts).
  const directory = new ProviderDirectory({ models: agent.registry, store: credentials, log });
  // OpenAI-compatible endpoints (Stage 4.7q, D229, src/endpoints.ts): data/endpoints.json + endpoint-keys.json (600), set
  // into the live registry as providers "ep-<name>"; requests only to each saved origin (endpointFetch)
  const endpoints = new EndpointStore({ dataDir: paths.data, log });
  endpoints.load();
  endpoints.attach(agent.registry as any);
  // Expired sign-ins found by runs (Stage 2.5l; adapted from pi-pocket (MIT) app.ts runFailed / runAnswered): a request
  // that failed because a provider's sign-in could not be renewed asks that provider again (marked only on a refusal);
  // one that was answered asks a marked provider again (a stale mark clears). Cancelled requests are neither.
  modelResult = (r) => {
    if (r.stopReason === "error") void directory.runFailed(r.errorMessage);
    else if (r.stopReason !== "aborted") void directory.runAnswered(r.provider);
  };
  const flows = new LoginFlows({
    models: agent.registry, directory, log, getDeviceId: () => deviceId(paths.root),
    // The first sign-in picks the default model when none was ever saved and CLIProxyAPI is not set up (spec 4).
    onSuccess: async (providerId) => {
      if (provider.pinned || provider.hasSavedDefault() || provider.status === "ready") return;
      const pref = await preferredDefault(agent.registry, providerId);
      if (!pref) return;
      await provider.setDefault(pref, async () => true);
      return { defaultSet: true };
    },
  });
  // Uploads per project: <root>/.piayn/uploads/<id> (the legacy project also reads its old uploads/<id>). Cached
  // per project while its helper pool lives (a pool stopped for idleness gets a new Uploads with the new pool).
  const uploadsCache = new Map<string, { fs: unknown; up: Uploads }>();
  const uploadsOf = (p: Project): Uploads => {
    if (p.host) {
      // an SSH remote project (Stage 3.9e1): the host's helper confines and checks (never this machine's folder)
      const b = backends.get(p);
      const hit = uploadsCache.get(p.id);
      if (hit && hit.fs === b.fs) return hit.up;
      const up = new Uploads({
        fs: b.fs, workspace: p.path, prefix: ".piayn/uploads", log: (l) => log(l), images: agent.images, prep: agent.modelImages,
        confiner: { rootReal: p.path, safe: async (x) => (await b.locate({ tilde: false })).safe(x) },
        exists: async (abs) => (await b.pathKind(abs, { follow: true })) !== "missing",
        ...(b.path ? { path: b.path } : {}),
      });
      uploadsCache.set(p.id, { fs: b.fs, up });
      return up;
    }
    const runner = runners.get(p);
    const hit = uploadsCache.get(p.id);
    if (hit && hit.fs === runner.fs) return hit.up;
    const up = new Uploads({ fs: runner.fs, workspace: p.path, prefix: ".piayn/uploads", ...(p.legacy ? { legacyPrefix: "uploads" } : {}), log: (l) => log(l), images: agent.images, prep: agent.modelImages });
    uploadsCache.set(p.id, { fs: runner.fs, up });
    return up;
  };
  /** The session's project, checked (ProjectError 409 project_unavailable), and its Uploads. */
  const uploadsFor = async (conv: any): Promise<Uploads> => {
    const pid = await sessionProject(agent, conv);
    const own = pipRoutes.uploadsFor(pid); // PiP's own folder, data/pip (Stage 3.5f; no project)
    if (own) return own;
    return uploadsOf(projects.resolveFor({ conversationId: conv.id, projectId: pid || null }));
  };
  /**
   * The session folder's git head (Stage 2.5b, src/branch.ts), kept HEAD_FRESH_MS per folder; undefined outside git and
   * on any failure (the project unavailable, the session gone): the header then shows no branch.
   */
  const headFor = async (conv: any): Promise<Head | undefined> => {
    try {
      const p = projects.resolveFor({ conversationId: conv.id, projectId: (await sessionProject(agent, conv)) || null });
      const cwd = (await sessionWorktree(agent, conv))?.path;
      return await heads.get(`${p.id}\0${cwd ?? ""}`, { fs: backends.get(p).fs, root: p.path, cwd });
    } catch { return undefined; }
  };
  /**
   * A session's templates and skills (prompts.ts find): from its folder (its worktree or the root) up to its worktree's
   * top or the project's root.
   */
  const sessionCommands = async (conv: any) => {
    const p = projects.resolveFor({ conversationId: conv.id, projectId: (await sessionProject(agent, conv)) || null });
    if (p.host) {
      // an SSH remote project (Stage 3.9e2): its host's templates and skills, never this machine's folder of the same path
      const rcwd = (await sessionFolder(agent, conv, p.path, remotePaths(p))) ?? p.path;
      return sshRemote ? sshRemote.prompt(p).commands(rcwd, p.path, worktreeRootOf(p.path, rcwd, backends.get(p).path)) : commands.findGlobal();
    }
    const cwd = (await sessionFolder(agent, conv, p.path)) ?? p.path;
    return commands.find(cwd, p.path, worktreeRootOf(p.path, cwd));
  };
  /**
   * The text a message sends when it is a typed template or skill ("/name args", "/skill:name text"; prompts.ts),
   * else undefined (sent as typed, also "/name" that names none, or a project that cannot be read now: the send
   * reports a gone folder itself). ExpansionTooLarge and SessionGone are thrown.
   */
  const expandFor = async (conv: any, text: string): Promise<Expanded | undefined> => {
    if (!text.trimStart().startsWith("/")) return undefined;
    let set: Awaited<ReturnType<typeof sessionCommands>>;
    try { set = await sessionCommands(conv); } catch (e) {
      if (e instanceof SessionGone) throw e;
      return undefined;
    }
    const expanded = expandCommand(text, set);
    if (expanded) log(`session ${conv.id}: ${expanded.kind} ${maskAll(expanded.name)} expanded (${expanded.text.length} chars)`);
    return expanded;
  };
  /** /state's branch fields: the head, waited for at most HEAD_WAIT_MS (the SSE state brings a later one). */
  const headState = async (conv: any) => { const r = await headWithin(headFor(conv)); return branchField(r.head, r.known); };
  sessionState.register("branch", { order: 30, load: headState }); // the hub tracks its own (Hub.head, below)
  let uploadsInFlight = 0;
  thinkingNow = () => agent.thinkingLevel;
  if (!opts.stub && provider.raw) { const ref = provider.modelRef(); const w = ref && ref.provider === PROVIDER_ID && thinkingWarning(ref.modelId, agent.thinkingLevel, provider.raw); if (w) log(w); }
  {
    // names only (never a value); the background sweep then checks stored OAuth sign-ins and warms env-key masking
    const sum = await directory.summary();
    log(`providers: ${sum.configured} configured (${sum.names.join(", ") || "none"}), ${sum.needsSignIn} need sign-in`);
    void directory.sweep().catch((e: any) => log(`provider sweep failed: ${maskAll(String(e?.message ?? e))}`));
  }
  for (const label of takeShortSecretWarnings()) log(`warning: ${label} is shorter than ${MIN_SECRET_LENGTH} characters; it is not masked or refused by exact match (use a longer secret)`);
  for (const f of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`]) if (existsSync(f)) chmodSync(f, 0o600);
  // (Stage 3.7m) agent.harness.resume() runs after the global routes below: registerMcpRoutes attaches the MCP store and
  // the agent's MCP tools sync every registered project then, so a run resumed after a restart has piayn-mcp:<pid> from
  // its first request (the attach starts no server and loads no SDK; with the switch off the extension is empty)
  // The sidebar's row status (Stage 2.5c, src/activity.ts): one observer of the task graph for every session.
  agent.activity.follow(await taskGraphState(agent.harness, context));
  const pruneTimer = setInterval(() => reapProcessGroups(paths.pgids, true), 60_000);

  const serveStatic = loadStatic(paths.public, { log, web: web.bundle, webOlder: web.older });
  const serveVendor = loadVendor(paths.public); // (Stage 4.7p, D228: KaTeX, Mermaid and the render frame, src/vendor.ts)
  // Host allowlist (every request; DNS-rebinding guard) and Origin allowlist (state-changing requests, and any request
  // that carries an Origin): the bound host:port; with a loopback bind also localhost / 127.0.0.1 / [::1] on that port;
  // the --allowed-host / PIAYN_ALLOWED_HOSTS names (e.g. the MagicDNS name); hosts of PIAYN_ALLOWED_ORIGINS.
  const bindHosts = [opts.host.replace(/^\[|\]$/g, "")];
  if (opts.host.toLowerCase() === "localhost" || addrClass(opts.host, false) === "loopback") bindHosts.push("localhost", "127.0.0.1", "::1");
  const allowedHosts = new Set<string>([...bindHosts.map((h) => new URL(originFor("http", h, opts.port)).host), ...extraHosts]);
  const allowedOrigins = new Set<string>();
  for (const h of allowedHosts) for (const scheme of ["http", "https"]) allowedOrigins.add(new URL(`${scheme}://${h}`).origin);
  for (const o of opts.allowedOrigins) { try { const u = new URL(o); allowedOrigins.add(u.origin); allowedHosts.add(u.host); } catch { throw new Error(`PIAYN_ALLOWED_ORIGINS entry "${o}" is not an origin`); } }
  log(`auth ${authMode}; allowed Host values ${JSON.stringify([...allowedHosts])}`);

  // One live view per watched session, shared by all its SSE clients. The hub is created once (promise-cached, so two
  // concurrent first clients cannot each open a view and leak one) and disposed with its last client.
  // stopped: the session's stopped generation tasks (meta.stoppedTasks, not in the view), loaded once and kept current by
  // the abort route before it aborts, so summarize sees the Stop on the tick the aborted entry lands.
  // runStart: when the current run started (runStartedAt, an async task-record read, so not in summarize): looked up
  // when pi.live run.taskId changes, again (at most once a second) while the task has no start yet; a found start
  // pushes the state again.
  // head: the session folder's git head (headFor), read before the first state and again on view changes (cached, so a
  // streaming run reads it at most every HEAD_FRESH_MS); a trailing read after the last change catches a checkout the
  // cache hid; a changed head pushes the state again. Sent as branchField next to the summary. The first state waits for
  // the head at most HEAD_WAIT_MS (a cold or busy helper pool must not hold up opening a session; until it comes the state
  // says branchPending); a later answer pushes. headSeq: only the newest read sets the head (reads can finish out of order).
  type RunStart = { taskId: unknown; at?: number; pending: boolean; tried: number };
  // state: the fields of each `hub` state contributor (src/features/state.ts: plan mode, the goal, the scheduled
  // messages; not in the view), by key, loaded in order when the hub opens and kept current by refreshState(id, key),
  // which its feature calls after a change (the plan / goal / schedules routes, the goal hook goalChanged, the schedule
  // tasks schedulesChanged) and which pushes (push: the hub's own, also used by the view subscription). conv: the
  // session the hub was opened for (refreshState loads with it).
  // mcpCard: the session project's MCP tool index (agent.ts mcpCardFor, Stage 3.7m), read once when the hub opens (a
  // session's project never changes); summarize puts an MCP call's badge on its card from the start with it.
  // maskMemo: the hub's display-masking memo (Stage 4.7k, D223, mask.ts createMaskMemo): a tick masks only the strings
  // that are new since the last one (most of a tick was masking the same tool outputs again).
  // clients: each stream's send; deltas: it asked for every later state as only what changed (Stage 4.6a, D212), base: the
  // state it got last (src/state-cursor.ts PushBase; after a push every such client shares the push's), revs: the hub's
  // token and count for its states' `rev`. grows: it also asked for a growing item as what it grew by (delta=2, Stage
  // 5.7t5, D311).
  // win: the stream's own window (?win=N, Stage 8.6b, D425): its states hold only the newest N items (windowState).
  type HubClient = { send: (s: string) => void; deltas: boolean; grows?: boolean; base?: PushBase; win?: number };
  // (Stage 5.3g) last: the state of the last push (latest is its JSON): a state the same as JSON (sameJson) is not made
  // into JSON again; cursor: the cursor's memo (src/state-cursor.ts CursorMemo: the same settled items are not hashed
  // again); work: the states it made and the JSON texts it made of them (GET /api/debug/streams?work=1, tests only).
  type Hub = { view: any; conv: any; stopped: Set<number>; mcpCard?: McpCardLookup; maskMemo: MaskMemo; state: Record<string, Record<string, unknown>>; push?: () => void; retrackHead?: () => void; runStart?: RunStart; head?: Head; headKnown: boolean; headSeq: number; clients: Set<HubClient>; latest: string; last?: Record<string, any>; cursor: CursorMemo; revs: { token: string; n: number }; timer?: ReturnType<typeof setTimeout>; headTimer?: ReturnType<typeof setTimeout>; unsubscribe?: () => void; work: { states: number; json: number } };
  const nextRev = (h: Hub) => `${h.revs.token}.${++h.revs.n}`;
  const runTaskOf = (value: any) => value?.docs?.["pi.live"]?.run?.taskId;
  // billed (Stage 4.7m, D225): the conversation's booked cost and its billed part, for the meter's "billed" / "estimated"
  // (the spend ledger, while its switch is on)
  const summaryOpts = (stopped: ReadonlySet<number>, value?: any, runStart?: RunStart, mcpCard?: McpCardLookup, cid?: string) => ({
    contextWindow: agent.contextWindow, compaction: agent.compaction, stopped, mcpCard,
    ...(cid !== undefined ? { billed: () => (extensions.isEnabled(SPEND_EXTENSION) ? spend.ledger.costOf(cid) : undefined) } : {}),
    runStartedAt: runStart && runStart.taskId === runTaskOf(value) ? runStart.at : undefined,
  });
  const hubs = new Map<string, Promise<Hub>>();
  /** The `hub` state contributors, in order (src/features/state.ts). */
  const hubContributors = () => sessionState.list().filter((c) => c.hub);
  // /api/me's cache {build, owner, device} (Stage 4.3d); the build and the owner also bind a state's cursor (Stage 4.5c)
  const deviceCache = deviceCacheInfo({ auth: authMode, tokenSha256: () => auth.currentTokenHash(), home: paths.root, device: deviceCacheOn() });
  /**
   * A hub's state for its clients (`out`): the summary, the branch, then each `hub` contributor's fields in order, and its
   * cursor (Stage 4.5c, D210, src/state-cursor.ts). `have`: what a tab opening the stream kept (its first state, `first`):
   * then only the items after the kept ones and `delta`, when the kept ones are the session's own now; else `out`.
   */
  const hubState = (h: Hub, have?: StateHave, win?: number) => {
    h.work.states++;
    let all: any[] | undefined;
    const opts = { ...summaryOpts(h.stopped, h.view.value, h.runStart, h.mcpCard, String(h.conv.id)), maskMemo: h.maskMemo };
    let out: Record<string, any> = { ...summarize(h.view.value, have ? { ...opts, unwindowed: (items) => { all = items; } } : opts), ...branchField(h.head, h.headKnown) };
    for (const c of hubContributors()) Object.assign(out, h.state[c.key]);
    const { build, owner } = deviceCache();
    const bind = cursorBind(String(h.conv.id), build, owner, h.view.value);
    // (Stage 8.6b) a stream's own window: the newest `win` items, their own cursor (the hub's memo is the full window's)
    if (win) { const cut = windowState(out, win); if (cut !== out) return { out: cut, first: cursorState(cut, bind, have, all), bind }; out = cut; }
    const first = cursorState(out, bind, have, all, h.cursor);
    return { out, first, bind };
  };
  /**
   * Load state contributor `key` again for every open hub of a session (hubs are keyed by the URL's id: "07" and "7"
   * are one session) and push it. Its feature calls it after changing what the contributor loads.
   */
  const refreshState: RefreshStateFn = async (id, key) => {
    // looked up before the hubs: a key that is not a hub contributor throws on every call, open stream or not
    const c = hubContributors().find((x) => x.key === key);
    if (!c) throw new Error(`state ${key}: not a hub contributor`);
    for (const [k, p] of hubs) {
      if (Number(k) !== Number(id)) continue;
      const h = await p.catch(() => undefined);
      if (!h) continue;
      const fields = await c.load(h.conv);
      // (Stage 5.3g) the same fields as before: nothing to push (linkedProgress every 3 s, the other hubs of refreshStateAll)
      if (sameJson(fields, h.state[key])) continue;
      h.state[key] = fields;
      h.push?.();
    }
  };
  /**
   * A project's checkouts changed (a branch switch, Stage 3.1e): its cached heads go and every open hub reads its head
   * again (a hub of another project gets its cached head back: no read), so every client's branch pill follows at once.
   */
  const headsChanged = (pid: string) => {
    heads.forget(`${pid}\0`);
    for (const p of hubs.values()) void p.then((h) => h.retrackHead?.(), () => {});
  };
  /**
   * refreshState for every open session's stream (Stage 3.1b): a change that concerns many sessions (a project's memory
   * notes). Each hub loads `key` again; one whose state did not change pushes nothing (push compares).
   */
  const refreshStateAll = async (key: string) => {
    for (const id of new Set([...hubs.keys()].map((k) => String(Number(k))))) await refreshState(id, key);
  };
  goalChanged = (id) => { void refreshState(id, "goal").catch(() => {}); };
  schedulesChanged = (id) => { void refreshState(id, "schedules").catch(() => {}); };
  progressChanged = (id, row) => { agent.activity.setProgress(id, row); void refreshState(id, "progress").catch(() => {}); };
  async function attach(id: string, conv: any, send: (s: string) => void, have?: StateHave, deltas = false, grows = false, win?: number) {
    let p = hubs.get(id);
    if (!p) {
      p = (async () => {
        const stopped = await stoppedTasks(agent, conv);
        const state: Hub["state"] = {};
        for (const c of hubContributors()) state[c.key] = await c.load(conv);
        const mcpCard = await mcpCardFor(agent, conv);
        const view = await viewState(conv, context);
        // (Stage 4.9c) a throw after the view's watch started (the head, the run's start, the first state) disposes it
        return owning(view, async () => {
          const firstHead = headFor(conv);
          const first = await headWithin(firstHead);
          const h: Hub = { view, conv, stopped, mcpCard, maskMemo: createMaskMemo(), state, clients: new Set(), latest: "", cursor: cursorMemo(), revs: { token: revToken(), n: 0 }, head: first.head, headKnown: first.known, headSeq: 0, work: { states: 0, json: 0 } };
          // the state once for every client (sent only when it changed); a client that asked for deltas gets what changed
          // since its base (Stage 4.6a: one cut per base, and after a push they all share this one; Stage 5.7t5: one per
          // base for the clients that asked for a growing item's growth, delta=2, and one for those that did not)
          // (Stage 8.6b, D425) a stream with its own window (?win=N) gets that window of the state: one cut and JSON per
          // window, its own snap (the clients of one window share their base after a push, as before)
          const push = () => {
            const { out, bind } = hubState(h);
            if (h.last !== undefined && sameJson(out, h.last)) return; // (Stage 5.3g) the same state: no JSON made
            h.last = out;
            const next = JSON.stringify(out);
            h.work.json++;
            if (next === h.latest) return;
            h.latest = next;
            type Win = { out: Record<string, any>; next: string; snap?: PushBase; cuts: Map<PushBase | undefined, string>; growCuts: Map<PushBase | undefined, string> };
            const wins = new Map<number, Win>();
            const winOf = (n = 0): Win => {
              let w = wins.get(n);
              if (!w) {
                const o = n ? windowState(out, n) : out;
                if (o !== out) cursorState(o, bind);
                w = { out: o, next: o === out ? next : JSON.stringify(o), cuts: new Map(), growCuts: new Map() };
                wins.set(n, w);
              }
              return w;
            };
            for (const c of h.clients) {
              const w = winOf(c.win);
              if (!c.deltas) { c.send(w.next); continue; }
              w.snap ??= { rev: nextRev(h), items: w.out.items };
              const by = c.grows ? w.growCuts : w.cuts;
              let m = by.get(c.base);
              if (m === undefined) by.set(c.base, (m = pushMessage(w.out, w.next, w.snap.rev, c.base, c.grows)));
              c.base = w.snap;
              c.send(m);
            }
          };
          h.push = push;
          const trackRun = (): Promise<void> | undefined => {
            const task = runTaskOf(h.view.value);
            if (task === undefined) { h.runStart = undefined; return; }
            const rs = h.runStart;
            if (rs && rs.taskId === task && (rs.at !== undefined || rs.pending || Date.now() - rs.tried < 1000)) return;
            const next: RunStart = { taskId: task, pending: true, tried: Date.now() };
            h.runStart = next;
            return runStartedAt(agent, h.view.value).then((at) => {
              next.pending = false;
              next.at = at;
              if (h.runStart === next && at !== undefined && h.timer === undefined) push();
            });
          };
          const setHead = (head: Head | undefined) => {
            if (h.headKnown && sameHead(head, h.head)) return;
            h.head = head;
            h.headKnown = true;
            if (h.timer === undefined) push();
          };
          const trackHead = () => {
            const seq = ++h.headSeq;
            return headFor(conv).then((head) => { if (seq === h.headSeq) setHead(head); });
          };
          h.retrackHead = () => { void trackHead(); }; // headsChanged (a branch switch, Stage 3.1e)
          void firstHead.then((head) => { if (h.headSeq === 0) setHead(head); });
          await trackRun();
          h.last = hubState(h).out;
          h.latest = JSON.stringify(h.last);
          h.work.json++;
          const unsub = view.subscribe(() => {
            h.timer ??= setTimeout(() => {
              h.timer = undefined;
              void trackRun();
              void trackHead();
              push();
            }, 80);
            clearTimeout(h.headTimer);
            h.headTimer = setTimeout(() => { h.headTimer = undefined; void trackHead(); }, headFresh + 100);
          });
          h.unsubscribe = typeof unsub === "function" ? unsub : undefined;
          return h;
        });
      })();
      hubs.set(id, p);
      p.catch(() => hubs.delete(id));
    }
    const hub = await p;
    const client: HubClient = { send, deltas, grows, win };
    hub.clients.add(client);
    let done = false;
    const detach = () => {
      if (done) return;
      done = true;
      hub.clients.delete(client);
      if (hub.clients.size === 0 && hubs.get(id) === p) {
        clearTimeout(hub.timer);
        clearTimeout(hub.headTimer);
        hub.unsubscribe?.();
        hub.view.dispose?.();
        hubs.delete(id);
      }
    };
    // a fresh summary, not hub.latest: that one carries live.now from the last view change, which can be seconds old
    // during a backoff or a long tool run (the client takes live.now as the server's current time); with `have` only what
    // is new when it matches (Stage 4.5c); with `deltas` it names itself (rev) and is the base of the next push (Stage 4.6a)
    try {
      const { out, first } = hubState(hub, have, win);
      if (!deltas) send(JSON.stringify(first));
      else {
        const rev = nextRev(hub);
        client.base = { rev, items: out.items };
        send(JSON.stringify(revState(first, rev)));
      }
    } catch (e) {
      // (Stage 4.9c) the client that could not get its first state leaves at once (the last one closes the hub's watch)
      detach();
      throw e;
    }
    return detach;
  }
  const hubStats = () => ({ hubs: hubs.size });
  const hubWork = async () => {
    const out: Record<string, { states: number; json: number }> = {};
    for (const [id, p] of hubs) { const h = await p.catch(() => undefined); if (h) out[String(Number(id))] = { ...h.work }; }
    return out;
  };

  // Open SSE streams with the credential that opened them; re-validated every 5 s and at once on logout / token change.
  // close(ev) ends a stream with `event: <ev>`: "logout" (the default: the UI shows the login form) or "gone" (the
  // session was deleted: the UI drops it). Other features that end streams for their own reason pass their own event.
  // notify(data) sends `event: sessions` (Stage 2.5c): a session started or finished working (activity.ts); every open
  // stream carries it, so the sidebar of a tab with any session open follows every session, and a tab with none open
  // keeps GET /api/sessions/events (sessions events only; no sessionId) open instead.
  // notify(data, "providers") sends `event: providers` (Stage 2.5l): a provider's needs-sign-in mark came or went
  // (ProviderDirectory.onSignInChange; names and a count only), so every open tab shows the expiry and its badge at once.
  type Stream = { valid: () => boolean; close: (ev?: string) => void; sessionId?: string; notify?: (data: string, ev?: string) => void };
  const streams = new Set<Stream>();
  agent.activity.onChange((e) => { const d = JSON.stringify(e); for (const st of streams) st.notify?.(d); });
  directory.onSignInChange((c) => {
    log(`provider ${c.providerId}: ${c.needsSignIn ? "sign-in expired (needs sign-in)" : "sign-in mark cleared"}`);
    const d = JSON.stringify(maskDeep({ provider: { id: c.providerId, name: c.name }, needsSignIn: c.needsSignIn, count: c.count }));
    for (const st of streams) st.notify?.(d, "providers");
  });
  // notify(data, "title") sends `event: title` {id, title} (Stage 2.5r): the model wrote a session's title (agent.ts
  // writeTitle; display-masked again here, as list rows are), so every open tab renames the row and the header at once.
  titleWritten = (id, title) => { const d = JSON.stringify({ id, title: maskAll(title) }); for (const st of streams) st.notify?.(d, "title"); };
  const revalidate = () => { for (const st of [...streams]) if (!st.valid()) st.close(); };
  // Every open stream of a deleted session ends with `event: gone`; closing its last client disposes the hub (detach).
  // goneIds: sessions deleted while this process runs. A stream whose getSession passed just before the delete but that
  // registers after closeStreamsOf ran checks it and ends at once (small ids, at most one per deleted session).
  const goneIds = new Set<string>();
  const closeStreamsOf = (id: string) => { goneIds.add(id); for (const st of [...streams]) if (st.sessionId === id) st.close("gone"); };
  const offAuth = auth.onChange(revalidate);
  // `piayn token` replaces data/auth.json: react at once (the 5 s timer below is the fallback).
  let authWatch: ReturnType<typeof watch> | undefined;
  try { authWatch = watch(paths.data, (_ev, f) => { if (f === "auth.json") auth.reload(); }); } catch {}
  const revalidateTimer = setInterval(() => {
    auth.reload();
    revalidate();
    for (const [ip, f] of failures) if (f.until <= Date.now()) failures.delete(ip);
  }, 5_000);

  const json = (status: number, body: unknown, extra: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers: { ...SECURITY_HEADERS, "content-type": "application/json", "cache-control": "private, no-store", ...extra } });
  const cookieOf = (req: Request) => {
    for (const part of (req.headers.get("cookie") ?? "").split(";")) {
      const [k, ...v] = part.trim().split("=");
      if (k === COOKIE) return v.join("=");
    }
    return undefined;
  };
  const bearerOf = (req: Request) => /^Bearer\s+(.+)$/i.exec(req.headers.get("authorization") ?? "")?.[1];
  const failures = new Map<string, { n: number; until: number }>();

  /** The default model (the stub model counts under PIAYN_STUB) with its effective thinking level, or null. */
  const defaultInfo = () => { const ref = agent.modelRef(); return ref ? { ...ref, thinkingLevel: agent.defaultThinking(ref) } : null; };
  /** Whether a default reference can be sent: ok, or the send-gate code (as sessionModelInfo). */
  const refState = async (ref: { provider: string; modelId: string } | undefined): Promise<string> => {
    if (!ref) return "provider_unconfigured";
    let m: any;
    try { m = agent.registry.getModel(ref.provider, ref.modelId); } catch { m = undefined; }
    if (!m) return "model_unavailable";
    if (!opts.stub || ref.provider !== "piayn-stub") { if (!(await directory.isConfigured(ref.provider))) return "provider_unconfigured"; }
    return directory.needsSignIn(ref.provider) ? "needs_sign_in" : "ok";
  };
  /** A coded error as JSON {error (English, masked), code, params?}; anything else is rethrown (500, logged). */
  const codedError = (e: unknown): Response => {
    if (e instanceof ProjectError) return json(e.status, refusalBody(e, "all"));
    if (e instanceof ProviderError) return json(e.status, refusalBody(e, "all"));
    if (e instanceof WorktreeError) return json(e.status, refusalBody(e, "all"));
    if (e instanceof SshError) return json(e.status, maskDeep(e.body())); // an SSH remote project's host refused (Stage 3.9e1)
    const le = e instanceof LoginError ? e : e instanceof ModelsError && (e as any).cause instanceof LoginError ? (e as any).cause as LoginError : undefined;
    if (le) return json(LOGIN_STATUS[le.code] ?? 400, { error: maskAll(le.message || le.code), code: le.code });
    throw e;
  };
  /**
   * The send gate: the model the session's next message uses (its own or the default) must be usable, else 409 with
   * the code the UI shows in its own language (params.model for model_unavailable, params.provider for needs_sign_in).
   * POST /messages and POST /compact (a summary is a model request too).
   */
  const modelGate = async (conv: any): Promise<{ next?: { provider: string; modelId: string }; refuse?: Response }> => {
    const info = await sessionModelInfo(agent, conv, directory);
    const next = info.model ?? undefined;
    if (info.state === "provider_unconfigured") return { refuse: json(409, { error: next ? "this model's provider is not set up" : "no provider is configured", code: "provider_unconfigured", ...(next ? { params: maskDeep({ model: next.modelId, provider: next.provider }) } : {}) }) };
    if (info.state === "model_unavailable") return { refuse: json(409, { error: next?.provider === PROVIDER_ID ? `CLIProxyAPI does not offer the selected model (${next.modelId})` : `the selected model is not available (${next?.provider}/${next?.modelId})`, code: "model_unavailable", params: maskDeep(next ? { model: next.modelId, provider: next.provider } : {}) }) };
    if (info.state === "needs_sign_in") return { refuse: json(409, { error: "sign-in expired; sign in again under Providers", code: "needs_sign_in", params: { provider: next!.provider } }) };
    return { next };
  };
  // (Stage 6.8j, D365) The sessions whose worktree is being made (newSession), by id: settles when it has ended (made or
  // not), and is gone before the session's lock is let go. Meanwhile the session counts as working in its folder (the
  // send gate below, occupying: sessionOccupied — a branch switch, a Changes revert, Remove worktree and a project delete
  // refuse as for a run); a send never sees it (sendMessage asks the gates under the lock the making holds), it waits.
  const prepares = new Map<string, Promise<void>>();
  registerSendGate((cid) => { const p = prepares.get(String(Number(cid))); return p ? new SendRefused("its worktree is being made", "worktree_preparing", 409, p) : undefined; });
  /** `event: worktree` on every open stream (Stage 6.8j): {id, branch, skipped?} once made, {id, failed: {error, code, params?}} once not. */
  const tellWorktree = (body: Record<string, unknown>) => { const d = JSON.stringify(maskDeep(body)); for (const st of streams) st.notify?.(d, "worktree"); };
  /**
   * A session's delete (POST /api/sessions/:id/delete; the archived sessions' cleanup, Stage 6.0l): hidden for good
   * (tombstone) and stopped (queued messages withdrawn); open streams get `event: gone`; then its worktree folder goes
   * (the branch stays). Throws SessionGone when it was deleted meanwhile.
   */
  const deleteWhole = async (conv: any, id: string) => {
    await prepares.get(String(Number(id))); // (Stage 6.8j) its worktree being made: once it is (then it goes too)
    const wt = await sessionWorktree(agent, conv), pid = await sessionProject(agent, conv);
    await deleteSession(conv);
    closeStreamsOf(id);
    log(`session ${id} deleted`);
    await dropWorktree(id, pid, wt);
  };
  /**
   * Deletes every session of a project (remove {sessions: "delete"}; inside the store's exclusive section, so none can be
   * created meanwhile). `expect` ({active, archived}, the counts the user confirmed): when the project's sessions no
   * longer match them (one created, unarchived or deleted elsewhere while the dialog was open), 409 project_changed with
   * the fresh {active, archived} and nothing is deleted; without it every session goes (API compatibility). Then every
   * session is checked: one working (a run, queued messages or a "!" command: agent.ts sessionOccupied, Stage 3.3a)
   * refuses the whole delete
   * (409 project_busy {busy}) before anything is deleted. Then each goes the way POST /api/sessions/:id/delete goes
   * (tombstone + abort, open streams get `event: gone`). A failure stops there (500 project_delete_failed {deleted,
   * total}): the sessions already deleted stay deleted, the project and the rest stay. A message sent between the check
   * and a session's delete is withdrawn by that delete, as with a single session delete, and a "!" command started
   * meanwhile is stopped by it (src/features/shell.ts onSessionDeleted). Returns the deleted ids.
   */
  const purgeSessions = async (pid: string, expect?: { active: number; archived: number }): Promise<string[]> => {
    const all = await projectSessions(agent, pid);
    if (expect) {
      const archived = all.filter((x) => x.archived).length, active = all.length - archived;
      if (active !== expect.active || archived !== expect.archived) throw new ProjectError(409, "project_changed", "the project's sessions changed since they were counted; nothing was deleted", { active, archived });
    }
    const convs = [];
    for (const { id: sid } of all) { const c = await getSession(agent, sid); if (c) convs.push(c); }
    let busy = 0;
    for (const c of convs) if (await sessionOccupied(c)) busy++;
    if (busy) throw new ProjectError(409, "project_busy", "a session of the project is working; stop it first", { busy });
    const deleted: string[] = [];
    for (const c of convs) {
      const sid = String(c.id);
      const wt = await sessionWorktree(agent, c);
      try { await deleteSession(c); } catch (e) {
        if (!(e instanceof SessionGone)) {
          log(`project ${pid}: deleting session ${sid} failed: ${String((e as any)?.message ?? e)}; ${deleted.length} of ${convs.length} deleted, the project stays`);
          throw new ProjectError(500, "project_delete_failed", "could not delete every session; the project was kept", { deleted: deleted.length, total: convs.length });
        }
      }
      closeStreamsOf(sid);
      deleted.push(sid);
      log(`session ${sid} deleted (project ${pid})`);
      await dropWorktree(sid, pid, wt);
    }
    return deleted;
  };
  type Made = Awaited<ReturnType<typeof createWorktree>>;
  /**
   * A new session in project `pid` (POST /api/sessions; PiP's session_start, Stage 3.3h). The project's folder is checked
   * first (409 project_unavailable {reason}), inside the store's exclusive section so a concurrent remove cannot slip
   * between. worktree (Stage 2.3b): the session works in a git worktree of its own (worktrees.ts); the repository is
   * checked before the session exists (400 worktree_unavailable {reason}); a worktree that then cannot be made deletes
   * the new session again (500 worktree_failed). Throws ProjectError / WorktreeError (codedError answers them).
   * `background` (Stage 6.8j, D365): answers once the session exists ({conv, preparing: true}); the worktree is made
   * after, as it would be, and `event: worktree` says how it ended (a failure: the session deleted, its streams `gone`).
   */
  const newSession = async (pid: string, o: { worktree?: boolean; background?: boolean } = {}): Promise<{ conv: any; made?: Made; preparing?: true }> => {
    let checked: WorktreeCheck | undefined;
    // (Stage 6.9a, D368) the make's claim: in the meta's first commit, so what a make that does not end in the session
    // leaves goes, now or at the next start (src/worktrees.ts dropClaim; src/features/worktree.ts sweepWorktreeClaims)
    const claim = o.worktree ? newClaim() : undefined;
    if (o.worktree) {
      const p = projects.resolveChecked(pid);
      checked = await checkWorktreeSupport(backends.get(p), p.path);
    }
    // With a worktree, the session's lock is taken the moment it exists (withSessionLock queues synchronously)
    // and held until it has moved into its worktree: a message sent to the new id meanwhile (another tab, the
    // list) waits instead of starting a run in the project root. A failure deletes the session under that lock.
    // (Stage 6.8j) The meta's first commit says it is being made (worktreePending): a server that stops meanwhile
    // deletes it at its next start (below), as a failure would.
    const { conv, attached } = await projects.exclusive(async () => {
      const p = projects.resolveChecked(pid);
      const c = await createSession(agent, p, { worktreePending: !!o.worktree, ...(claim ? { worktreeClaim: claim } : {}) });
      projects.touch(p.id);
      const sid = String(c.id);
      let ended!: () => void;
      if (o.worktree) prepares.set(sid, new Promise<void>((r) => { ended = r; }));
      const attached = !o.worktree ? undefined : withSessionLock(sid, async (): Promise<Made> => {
        let made: Made | undefined;
        // (Stage 6.9a) what a make that fails left goes at once over a backend that asks nobody (an SSH host not
        // connected: at the next start, the meta keeping the nonce); gone, the meta's nonce goes too
        let dropped = false;
        try {
          made = await createWorktree(backends.get(p), p.path, sid, p.path, { checked, claim, dropWith: () => quietBackend(p), dropped: (t, done) => { dropped = done; if (t) log(`session ${sid}: what its worktree make left: ${t}${done ? "" : "; the next start tries again"}`); } });
          await attachWorktree(c, made.worktree, made.skipped.length);
          void releaseClaim(backends.get(p), p.path, sid, made.worktree).catch(() => {});
          return made;
        } catch (e: any) {
          // (a session deleted meanwhile never had it: folder and branch go, then its claim)
          const m = made;
          if (m) await discardWorktree(backends.get(p), p.path, m.worktree).then(() => releaseClaim(backends.get(p), p.path, sid, m.worktree)).then(() => { dropped = true; }, () => {});
          await deleteSessionLocked(c).catch(() => {});
          if (dropped) await clearWorktreeClaim(c, claim!).catch(() => {});
          log(`session ${sid}: no worktree (${maskAll(String(e?.message ?? e))}); the session was deleted`);
          if (e instanceof WorktreeError) throw e;
          throw new WorktreeError(500, "worktree_failed", String(e?.message ?? e));
        } finally { prepares.delete(sid); ended(); } // (before the lock goes: a send then sees no gate of it)
      });
      attached?.catch(() => {}); // awaited below; never an unhandled rejection meanwhile
      return { conv: c, attached };
    });
    if (!attached) return { conv };
    const sid = String(conv.id);
    const madeLine = (made: Made) => log(`session ${sid} created in a worktree on branch ${maskAll(made.worktree.branch)}${made.skipped.length ? ` (${made.skipped.length} new file(s) too big to copy)` : ""} (${statsText(made.stats)})`);
    if (o.background) {
      void attached.then((made) => {
        madeLine(made);
        tellWorktree({ id: sid, branch: made.worktree.branch, ...(made.skipped.length ? { skipped: made.skipped.length } : {}) });
      }, (e) => {
        tellWorktree({ id: sid, failed: e instanceof WorktreeError ? refusalBody(e, "all") : { error: "the worktree could not be made", code: "worktree_failed" } });
        closeStreamsOf(sid);
      });
      return { conv, preparing: true };
    }
    const made = await attached;
    madeLine(made);
    return { conv, made };
  };
  /**
   * Stop (POST /abort; PiP's session_stop, Stage 3.3h; a spend limit's stop, 3.4i). pi-durable's Conversation.abort also
   * withdraws every queued message (steer and followUp; queued writes stay), so a person's Stop first holds them (Stage
   * 5.0d, D263; agent.held.hold, src/queue-hold.ts: in one commit out of the queue into HeldDoc, until a person sends,
   * edits or drops them; PiP's own conversation is not held). An Interrupt's stop (`only`) holds nothing: its task puts
   * the queue back. stopSession records the stopped task first (note "Stopped."). A Stop of a run also ends its goal loop (Stage 2.5j): a running check is
   * killed and the goal dropped (with a note). `id`: the session id as the caller spelled it (logs, refreshState).
   * `o.locked`: the caller holds the session lock (Stage 3.8b, D145's message Interrupt inside sendMessage; since Stage
   * 5.0a the Interrupt task stops with `only`, outside the lock).
   * `o.only` (Stage 3.8c, D146: the Interrupt task, a queued message's or the composer's): only that run; another one
   * (or none) is left alone.
   */
  const stopRun = async (conv: any, id: string, o: { locked?: boolean; only?: number } = {}): Promise<boolean> => {
    if (o.only === undefined) {
      const held = await agent.held.hold(conv).catch((e: any) => { log(`session ${id}: the queue was not held (${errLine(e)})`); return 0; });
      if (held) { log(`session ${id}: ${held} queued message${held === 1 ? "" : "s"} held by a Stop`); await refreshState(id, "held"); }
    }
    // (every hub of this session: hubs are keyed by the URL's id, and "07" opens the same session as "7")
    let ran = false;
    await stopSession(conv, async (task) => {
      ran = true;
      agent.cancelGoalCheck(String(conv.id));
      for (const [k, p] of hubs) if (Number(k) === Number(conv.id)) (await p.catch(() => undefined))?.stopped.add(task);
    }, o.only);
    if (ran) {
      const g = await clearGoal(conv, agent, !!o.locked).catch(() => undefined);
      if (g?.changed) { if (g.dropped) log(`session ${id} goal dropped by Stop`); await refreshState(id, "goal"); }
    }
    return ran;
  };
  // Global routes (Stage 3.0v): /api/<area>[/...] paths outside the session routes, one handler per exact path or path
  // tree (src/features/route.ts routeTable). A feature registers its paths from src/features/<x>.ts (providers, projects
  // and settings below) instead of adding a block to fetch(); fetch() looks the path up once, where the providers block
  // used to be: after the security preflight, the 413 / 415 / auth checks and the login / logout routes, which stay
  // ahead of every route.
  // fetch()'s own inline areas (INLINE_AREAS) cannot be registered, so a feature can never shadow them.
  const { route, find: findRoute } = routeTable(INLINE_AREAS);
  registerLspRoutes({ route, json, log, manager: lsp.manager, enabled: () => extensions.isEnabled(LSP_EXTENSION) }); // Settings > LSP (Stage 3.9p)
  registerAboutRoutes({ route, json, log, agent, directory, provider, refState, defaultInfo, auth: authMode, supervised, service: supervised && !!opts.service, boot: BOOT_ID, stub: !!opts.stub, pinned: !!opts.modelId, restart: () => void shutdown("restart", RESTART_CODE), cache: deviceCache, webBuild: () => (web.ok ? { ok: true } : { ok: false, error: web.error }) }); // /api/version, /api/me, /api/restart (Stage 3.4d); /api/me's cache (Stage 4.3d)
  registerDebugRoutes({ route, json, stub: !!opts.stub, streamCount: () => streams.size, hubStats, hubWork, agent }); // /api/debug/streams, /api/debug/tasks, PIAYN_STUB only (Stage 3.4e)
  registerProviderRoutes({ route, json, log, codedError, agent, directory, flows, credentials, provider, defaultInfo, stub: !!opts.stub });
  registerEndpointRoutes({ route, json, log, endpoints, directory }); // OpenAI-compatible endpoints of Settings > Providers (Stage 4.7q, D229)
  registerProjectRoutes({ route, json, log, codedError, agent, directory, projects, commands, refState, purgeSessions, uploadsCache, runners, backends, ssh: () => ssh.remote });
  registerCleanupRoutes({ route, json, log, codedError, agent, projects, backends, deleteWhole }); // what deleting sessions loses with their worktrees (Stage 6.0k, D333); the archived sessions' cleanup (Stage 6.0l, D334)
  registerSettingsRoutes({ route, json, codedError, provider });
  registerSubagentModelRoutes({ route, json, codedError, provider, agent }); // /api/settings/subagent-models (Stage 3.4r)
  registerSubagentBoardRoutes({ route, json, log, agent, stall }); // /api/subagents/board, /api/subagents/dismiss (Stage 3.8i), /api/subagents/settings (Stage 4.9i)
  registerExtensionRoutes({ route, json, log, settings: extensions, notify: (d, ev) => { for (const st of streams) st.notify?.(d, ev); } });
  registerMcpRoutes({ route, json, log, paths, extensions, projects, auth: authMode, manager: mcp, notify: (d, ev) => { for (const st of streams) st.notify?.(d, ev); }, ssh: () => ssh }); // Settings > MCP, approvals, event: mcp (Stage 3.7b)
  const ssh = registerSshRoutes({ route, json, log, home: paths.root, extensions, projects, backends, spillDir: paths.spill, globalCommands: () => commands.findGlobal(), auth: authMode, notify: (d, ev) => { for (const st of streams) st.notify?.(d, ev); } }); // SSH hosts, the transport, event: ssh (Stage 3.9c)
  // (Stage 6.9a) a project's backend for work nobody waits for (what a worktree make left): an SSH project's only while
  // its host is ready, and it asks no login question
  const quietBackend = (p: Project): ProjectBackend | undefined => (!p.host ? backends.get(p) : ssh.transport.state(p.host)?.state === "ready" ? ssh.remote.backend(p, false) : undefined);
  sshRemote = ssh.remote; // (the agent's prompt side of remote projects, Stage 3.9e2)
  memoryChanged = registerMemoryRoutes({ route, json, log, store: memory, projects, enabled: () => extensions.isEnabled(MEMORY_EXTENSION), sessionProject: (conv) => sessionProject(agent, conv), refreshStateAll, registerState: sessionState.register }).changed;
  registerPriceRoutes({ route, json, log, agent, prices }); // estimated prices (Stage 3.4f): /api/prices, /api/prices/refresh
  registerAllDesignsRoutes({ route, json, agent, store: designs, extensions }); // /api/design/all: every session's designs (Stage 4.5b, D209)
  // Webhooks (Stage 3.2g): Settings > Webhooks (/api/webhooks) and the posts of other services (/hook/..., fetch()'s one branch below)
  const webhooks = registerWebhookRoutes({ route, json, log, agent, file: join(paths.data, "webhooks.json"), extensions });
  const pipRoutes = registerPipRoutes({ route, json, log, agent, file: join(paths.data, "pip.json"), extensions, projects, newSession, stopRun, refreshState, registerState: sessionState.register, runners, uploadsDir: join(paths.data, "pip") }); // PiP (Stage 3.3h; its uploads: Stage 3.5f)
  // runs the server stopped go on from here (Stage 3.7m: after registerMcpRoutes's attach, above; nothing awaits between)
  agent.harness.resume();
  // (Stage 6.8j, D365) a session whose worktree the previous run was making when it stopped (meta.worktreePending; it
  // held the session's lock, so nothing ran in it): deleted before any request, as a failure would delete it. (Stage
  // 6.9a, D368) What its make left goes after (its claim): a local project's at once, an SSH project's once its host
  // is ready (no connection or login question for it).
  await sweepWorktreeClaims({
    log, agent, projects,
    backend: quietBackend,
    hostReady: (h) => ssh.transport.state(h)?.state === "ready",
    onHostReady: (fn) => ssh.transport.onState((s) => { if (s.state === "ready") fn(s.id); }),
  });

  // Session routes (Stage 3.0f): /api/sessions/<id>/<verb>[/<sub>], one handler per verb in sessionRoutes. A feature
  // registers its verb next to its handler (sessionRoute below) instead of extending one verb regex; fetch() matches
  // the path once, after the security preflight and the 413 / 415 / auth checks, which stay ahead of every route.
  // Uploads and tool-result images keep their own stricter regexes in fetch() (matched before this table). A feature
  // module registers its verbs from src/features/<x>.ts (Stage 3.0m: plan, goal, schedules), called below in the old place.
  const sessionRoutes = new Map<string, SessionRoute>();
  /**
   * Registers verbs (lower case and "-") of /api/sessions/<id>/<verb>. sub: the trailing segments the verb takes
   * (none when absent: a path with one is 404); subRequired: a path without one is 404. A bad shape is 404 "not found"
   * before the session is looked up (as an unknown verb).
   */
  const sessionRoute: SessionRouteFn = (verbs, opts, handle) => {
    for (const v of typeof verbs === "string" ? [verbs] : verbs) {
      if (!/^[a-z-]+$/.test(v) || sessionRoutes.has(v)) throw new Error(`session route ${v}: invalid or registered twice`);
      sessionRoutes.set(v, { handle, ...opts });
    }
  };
  // The session's model: GET -> {model, thinkingLevel, modelSet, pinned, available}; POST {provider, modelId,
  // thinkingLevel?} picks its own (the default no longer overwrites it), {follow: true} follows the default again.
  sessionRoute("model", {}, async ({ req, conv, id, smallJson, gone }) => {
    if (req.method !== "GET" && req.method !== "POST") return;
    try {
      if (req.method === "GET") return json(200, maskDeep(await sessionModelInfo(agent, conv, directory)));
      const { body, error } = await smallJson(1024);
      if (error) return error;
      const r = await setSessionModel(agent, conv, body, directory);
      log(`session ${id} model ${r.modelSet ? `${r.model?.provider}/${r.model?.modelId} (thinking ${r.thinkingLevel})` : "follows the default"}`);
      return json(200, maskDeep({ ok: true, ...r }));
    } catch (e) {
      if (e instanceof SessionGone) return gone();
      return codedError(e);
    }
  });
  /** The session's folder as the export names it (and the session menu's Copy folder path, Stage 4.1f): its worktree or
   * own folder (sessionFolder), else its project's root; an SSH remote project's "<host>:<path>" (Stage 3.9e2); with no
   * project its worktree's, if any. */
  const shownFolder = async (conv: any): Promise<string | undefined> => {
    const p = projects.get(await sessionProject(agent, conv));
    const folder = p ? (await sessionFolder(agent, conv, p.path, remotePaths(p))) ?? p.path : (await sessionWorktree(agent, conv))?.path;
    return p?.host && folder !== undefined ? `${sshRemote?.hostName(p.host) ?? p.host}:${folder}` : folder;
  };
  registerFilesRoutes({ sessionRoute, json, log, agent, codedError, projects, backends, archify, shownFolder, remotePaths, sessionCommands }); // export, folder, the viewer, files, commands (Stage 5.7s13: src/features/files.ts)
  // The Files tile's folder listing (Stage 3.1d): src/features/files-tree.ts.
  registerFilesTreeRoutes({ sessionRoute, json, codedError, agent, projects, backends });
  /**
   * A session's folder (its project, backend, root, and where it works: its worktree, else the root) and the projects
   * whose folder overlaps a root (inside it, outside its session worktrees, or holding it): for the branch picker
   * (features/branches.ts) and Changes revert's check of the other sessions working in the folder (folderSessions).
   */
  const sharedProjects = (pid: string, root: string): string[] => {
    const own = join(root, ".piayn");
    // only folders on the same machine overlap (Stage 3.9b3: a remote path equal to a local one is another folder)
    const host = projects.get(pid)?.host ?? "";
    return projects.listAll().filter((p) => p.id !== pid && (p.host ?? "") === host && ((within(p.path, root) && !within(p.path, own)) || within(root, p.path))).map((p) => p.id);
  };
  const folderOf = async (conv: any): Promise<BranchFolder> => {
    const p = projects.resolveFor({ conversationId: conv.id, projectId: (await sessionProject(agent, conv)) || null });
    const wt = await sessionWorktree(agent, conv);
    return { pid: p.id, runner: backends.get(p), root: p.path, cwd: wt?.path ?? p.path, worktree: !!wt, ...(wt?.owner ? { owner: wt.owner } : {}) };
  };
  const folderSessions = folderSharing(agent, sharedProjects);
  registerChangesRoutes({ sessionRoute, json, log, agent, codedError, projects, backends, folderOf, folderSessions }); // the Changes view (Stage 5.7s12: src/features/changes.ts)
  // Earlier items than the state holds (agent.ts historyItems): ?before=<entryId> (items of older entries; omitted:
  // from the newest), ?limit= (1..400, default 200). {items, hasMore}, masked and clipped like the state.
  sessionRoute("history", {}, async ({ req, url, conv }) => {
    if (req.method !== "GET") return;
    const b = url.searchParams.get("before"), l = url.searchParams.get("limit");
    if (b !== null && !/^[1-9]\d{0,14}$/.test(b)) return json(400, { error: "invalid before", code: "bad_before" });
    if (l !== null && !(/^\d{1,3}$/.test(l) && Number(l) >= 1 && Number(l) <= MAX_HISTORY_LIMIT)) return json(400, { error: "invalid limit", code: "bad_limit" });
    const stopped = await stoppedTasks(agent, conv);
    const live = (await viewOnce(conv, context))?.docs?.["pi.live"];
    return json(200, await historyItems(conv, b === null ? undefined : Number(b), l === null ? undefined : Number(l), stopped, live, await mcpCardFor(agent, conv)));
  });
  // Find in session (Stage 2.5i, agent.ts searchSession): ?q= (1..200 characters once trimmed) over the session's whole
  // stored history. {matches: [{entryId, type, n, snippet, from, len, at?, name?}], total}, newest first, at most 100,
  // display-masked. The query is never logged (it can be anything the reader typed).
  sessionRoute("search", {}, async ({ req, url, conv, gone }) => {
    if (req.method !== "GET") return;
    const q = (url.searchParams.get("q") ?? "").trim();
    if (!q || q.length > MAX_SEARCH_QUERY) return json(400, { error: "invalid query", code: "bad_find_query", params: { max: MAX_SEARCH_QUERY } });
    try { return json(200, await searchSession(agent, conv, q)); } catch (e) {
      if (e instanceof SessionGone) return gone();
      throw e;
    }
  });
  // The whole output of a clipped tool card (agent.ts toolResultText): {entryId, toolCallId, text, truncated}, masked,
  // at most 1 MiB. 404 for an id that is not one of this session's tool results.
  sessionRoute("entry", { sub: ID_SUB, subRequired: true }, async ({ req, conv, sub }) => {
    if (req.method !== "GET") return;
    const r = await toolResultText(conv, Number(sub));
    if (!r) return json(404, { error: "no such tool result" });
    return json(200, r);
  });
  sessionRoute("state", {}, async ({ req, conv }) => {
    if (req.method !== "GET") return;
    const stopped = await stoppedTasks(agent, conv);
    const view = await viewOnce(conv, context);
    const s = summarize(view, { ...summaryOpts(stopped, undefined, undefined, await mcpCardFor(agent, conv), String(conv.id)), runStartedAt: await runStartedAt(agent, view) });
    return json(200, { ...s, ...await sessionState.load(conv) });
  });
  // The session's project and fork source in /state (Stage 3.0w orders; branch, plan, goal, schedules: their own lines).
  sessionState.register("projectId", { order: 10, load: async (conv) => ({ projectId: await sessionProject(agent, conv) }) });
  sessionState.register("forkedFrom", { order: 70, load: async (conv) => { const forkedFrom = await forkedFromInfo(agent, conv); return forkedFrom ? { forkedFrom } : {}; } });
  // ?have=<cursor> (Stage 4.5c, D210): what the tab kept of the session (the cursor of a state it was sent); the first
  // state then leaves out what it kept when that is the session's own now (hubState). Bounded and checked by parseHave.
  // ?delta=1 (Stage 4.6a, D212): every later state as only what changed since the one before (src/state-cursor.ts
  // "every push"); without it every state is whole, as before. ?delta=2 (Stage 5.7t5, D311): that, and a growing item as
  // what it grew by (src/state-cursor.ts "a growing item"). ?win=N (Stage 8.6b, D425): the stream's states hold only the
  // newest N items (streamWindow; the rest through GET /history), so a long session's first state is small.
  sessionRoute("events", {}, async ({ req, srv, url, isValid, conv, id }) => {
    if (req.method !== "GET") return;
    const have = parseHave(url.searchParams.get("have"));
    const deltas = streamDeltas(url.searchParams.get("delta")), grows = streamGrows(url.searchParams.get("delta"));
    const win = streamWindow(url.searchParams.get("win"));
    srv.timeout(req, 0); // SSE: no idle timeout; we ping instead
    const enc = new TextEncoder();
    let cleanup: (() => void) | undefined;
    const stream = new ReadableStream({
      async start(controller) {
        let closed = false;
        let detach: (() => void) | undefined;
        let ping: ReturnType<typeof setInterval> | undefined;
        const entry: Stream = { valid: isValid, sessionId: id, close: (ev) => close(ev), notify: (d, ev = "sessions") => { try { controller.enqueue(enc.encode(`event: ${ev}\ndata: ${d}\n\n`)); } catch { close(); } } };
        const close = (ev = "logout") => {
          if (closed) return;
          closed = true;
          clearInterval(ping);
          streams.delete(entry);
          detach?.();
          try { controller.enqueue(enc.encode(`event: ${ev}\ndata: {}\n\n`)); } catch {}
          try { controller.close(); } catch {}
        };
        cleanup = close;
        const send = (s: string) => { try { controller.enqueue(enc.encode(`data: ${s}\n\n`)); } catch { close(); } };
        req.signal.addEventListener("abort", () => close(), { once: true }); // (not `close`: the Event would become ev)
        streams.add(entry);
        // (Stage 6.0f) the ping at once and every period from here on: a stream that dies before its first period, or
        // whose first state takes long to build, is watched too
        const pingNow = (first = false) => { try { controller.enqueue(enc.encode(first ? SSE_FIRST : SSE_PING)); } catch { close(); } };
        pingNow(true); // (Stage 7.9i: with the reconnection time)
        if (!closed) ping = setInterval(() => pingNow(), SSE_PING_MS);
        if (goneIds.has(id)) { close("gone"); return; }
        const d = await attach(id, conv, send, have, deltas, grows, win);
        if (closed) { d(); return; } // the client went away while the view was opening
        detach = d;
        entry.notify!(JSON.stringify(agent.activity.snapshot())); // what the list may have missed while this stream was down
        if (req.signal.aborted) close();
      },
      cancel() { cleanup?.(); },
    });
    return new Response(stream, { headers: { ...SECURITY_HEADERS, "content-type": "text/event-stream; charset=utf-8", "cache-control": "private, no-store, no-transform", "x-accel-buffering": "no" } });
  });
  registerMessageRoutes({ sessionRoute, json, log, agent, codedError, modelGate, uploadsFor, expandFor, pipRoutes, agentDefs, readBody, MAX_REQUEST_BODY, preparing: (id) => prepares.has(id) }); // a person's message (Stage 5.7s15: src/features/messages.ts)
  // Stop (stopRun, above: the queue held, Stage 5.0d; the goal loop ended) -> {ok, held: how many wait held now}.
  sessionRoute("abort", {}, async ({ req, conv, id }) => {
    if (req.method !== "POST") return;
    await stopRun(conv, id);
    return json(200, { ok: true, held: (await agent.held.view(agent.harness, conv.id)).length });
  });
  // Continue (Stage 4.7l, D224; pi-durable 1.5 submit({type: "continue"})): the idle session's last run, which ended
  // without an answer (pi.live.runFailure, a reason agent.ts CONTINUABLE lists: the transcript's line offers it), runs
  // again on the context as it is, without a message. The send gate as POST /messages (modelGate: a usable model), then
  // agent.ts continueSession (the session lock, the send gates: a "!" command, Spend's limits). {requestId?} (1-100
  // chars: a repeat finds the first one's continue) -> 202 {id}; 409 session_busy, not_continuable, the gates' codes.
  sessionRoute("continue", {}, async ({ req, smallJson, conv, id, gone }) => {
    if (req.method !== "POST") return;
    const { body, error } = await smallJson(1024);
    if (error) return error;
    const rid = isJsonObject(body) ? body.requestId : undefined;
    if (badRequestId(rid)) return json(400, { error: "invalid requestId", code: "bad_request_id" });
    try {
      const g = await modelGate(conv);
      if (g.refuse) return g.refuse;
      const r = await continueSession(agent, conv, rid);
      log(`session ${id}: its failed run continues`);
      return json(202, r);
    } catch (e) {
      if (e instanceof ContinueRefused) return json(e.status, refusalBody(e, "none"));
      if (e instanceof SendRefused) return json(e.status, refusalBody(e, "message"));
      if (e instanceof SessionGone) return gone();
      throw e;
    }
  });
  registerQueueRoutes({ sessionRoute, json, log, agent }); // withdraw, move and edit queued messages (Stage 5.7s9: src/features/queue.ts)
  registerContextOpsRoutes({ sessionRoute, json, log, agent, modelGate }); // compact, reset, instructions (Stage 5.7s10: src/features/context-ops.ts)
  sessionState.register("worktree", { order: 20, load: async (conv) => worktreeField({ worktree: await sessionWorktree(agent, conv), worktreePending: prepares.has(String(conv.id)) }) }); // in /state; worktreePending while it is being made (Stage 6.8j)
  registerWorktreeRoutes({ sessionRoute, json, log, agent, codedError, projects, backends }); // remove the session's worktree (Stage 5.7s11: src/features/worktree.ts)
  // The branch picker (Stage 3.1e, src/features/branches.ts): GET / POST /api/sessions/<id>/branches in the session's
  // folder (its worktree, else the project root); a switch drops the project's cached heads (headsChanged).
  registerBranchRoutes({ sessionRoute, json, log, agent, codedError, headsChanged, sharedProjects, folderOf });
  registerForkRoutes({ sessionRoute, json, log, agent, codedError, modelGate, projects, backends, quietBackend, directory, expandFor, uploadsFor, closeStreamsOf, MAX_REQUEST_BODY }); // fork and resend (Stage 5.7s14: src/features/fork.ts)
  // Plan mode, the "done when" goal and scheduled messages: src/features/{plan,goals,schedules}.ts (Stage 3.0m).
  registerPlanRoutes({ sessionRoute, json, log, agent, modelGate, registerState: sessionState.register, refreshState, extensions });
  registerGoalRoutes({ sessionRoute, json, log, agent, registerState: sessionState.register, refreshState });
  registerProgressRoutes({ sessionRoute, json, log, agent, registerState: sessionState.register, refreshState }); // plan progress (Stage 5.2d, D274)
  registerHeldRoutes({ sessionRoute, json, log, agent, registerState: sessionState.register, refreshState, modelGate, maxQueued: MAX_QUEUED }); // what a person's Stop held (Stage 5.0d)
  registerScheduleRoutes({ sessionRoute, json, log, agent, registerState: sessionState.register, refreshState });
  registerPrWatchRoutes({ sessionRoute, json, log, agent, extensions, folderOf, registerState: sessionState.register, refreshState }); // PR watch (Stage 3.3j)
  registerPrCommentRoutes({ sessionRoute, json, log, agent, extensions, folderOf, projects, dataDir: paths.data, registerState: sessionState.register, refreshState }); // PR comment (Stage 3.5b)
  registerPushRoutes({ sessionRoute, json, log, agent, extensions, folderOf, projects, gh: ghRunners, paths: { root: paths.root, data: paths.data, run: paths.run } }); // push a session's branch to GitHub (Stage 3.5e, D116)
  registerShellRoutes({ sessionRoute, json, log, agent, projects, backends, registerState: sessionState.register, refreshState }); // "!cmd" (Stage 3.1c)
  registerBackgroundRoutes({ route, sessionRoute, json, log, tasks: background.tasks, registerState: sessionState.register, refreshState, notify: (d, ev) => { for (const st of streams) st.notify?.(d, ev); }, notifySession: (sid, d, ev) => { for (const st of streams) if (st.sessionId !== undefined && String(Number(st.sessionId)) === sid) st.notify?.(d, ev); } }); // background tasks (Stage 3.9v, D180)
  registerSessionTagRoutes({ sessionRoute, json, log, agent, extensions, notify: (d, ev) => { for (const st of streams) st.notify?.(d, ev); } }); // session tags (Stage 3.8h, D151)
  registerDesignRoutes({ sessionRoute, json, log, codedError, store: designs, checker: designCheck, extensions, registerState: sessionState.register, archifyFolder: (cid) => archify.folderOf(cid), archifyJail: (cid) => archify.jail(cid), viewTarget: async (conv) => { const p = projects.resolveFor({ conversationId: conv.id, projectId: (await sessionProject(agent, conv)) || null }); return { runner: backends.get(p), root: p.path, cwd: await sessionFolder(agent, conv, p.path, remotePaths(p)) }; } }); // design mode (Stage 4.0a, D189)
  registerContextUsageRoutes({ sessionRoute, json, agent }); // the meter's context detail (Stage 3.9i, D171)
  registerAskRoutes({ sessionRoute, json, log, agent, extensions, registerState: sessionState.register, refreshState }); // the Ask card (Stage 4.1d, D192)
  registerPriority({ agent, log }); // the list rows' failed runs and failed subagents (Stage 4.1e, D193)
  registerRunningRoutes({ route, json, agent, folderOf: shownFolder }); // GET /api/running: the Running now board (Stage 4.5a, D208)
  registerStallWatch({ agent, log, stall }); // a linked session at work with no progress: its parent told once (Stage 5.0g, D265)
  registerStranded({ agent, log }); // followed messages left queued in a session gone idle, taken back (Stage 6.1m, D343)
  registerLimitRoutes({ route, sessionRoute, json, log, agent, limits, registerState: sessionState.register, refreshState, notify: (d, ev) => { for (const st of streams) st.notify?.(d, ev); } }); // waiting out provider limits (Stage 3.9u, D179)
  registerAgentDefRoutes({ route, sessionRoute, json, log, codedError, agent, defs: agentDefs, projects, extensions, globalWhere: (() => { const h = process.env.HOME || ""; return h && (paths.root === h || paths.root.startsWith(`${h}/`)) ? `~${paths.root.slice(h.length)}/agents` : join(paths.root, "agents"); })(), notify: (d, ev) => { for (const st of streams) st.notify?.(d, ev); } }); // Settings > Agent definitions, the @ list (Stage 3.9l, D174)
  subagentsChanged = registerSubagentRoutes({ log, agent, closeStreamsOf, refreshState, registerState: sessionState.register }).changed; // subagents (Stage 3.2h)
  workflowsChanged = registerWorkflowRoutes({ sessionRoute, json, log, agent, closeStreamsOf, refreshState, registerState: sessionState.register }).changed; // workflows' state, a person's retry and cancel (Stage 5.2h, D276)
  teamsChanged = registerTeamRoutes({ sessionRoute, json, log, agent, closeStreamsOf, refreshState, registerState: sessionState.register }).changed; // agent teams (Stage 3.3g)
  const spend = registerSpendRoutes({ route, sessionRoute, json, log, agent, extensions, prices, projects, registerState: sessionState.register, refreshState, refreshStateAll, stopRun }); // spend ledger (Stage 3.4g) and token limits (3.4i): /api/spend, /api/spend/settings, /api/sessions/:id/spend
  agent.cacheKeeper.setAllowed(spendAllows(spend.ledger, () => extensions.isEnabled(SPEND_EXTENSION))); // (Stage 3.9w) no prompt cache refresh past a token limit
  agent.activity.onChange(() => { void agent.cacheKeeper.recheck(); }); // (Stage 3.9w) a run that ended stops its refreshes at once
  // Rename / archive / delete: POST, so the global checks in fetch() apply (Origin required -> 403, application/json ->
  // 415, 1 MiB -> 413); each also caps its body at 4 KB. They answer with the changed list row (rename, archive).
  sessionRoute(["rename", "archive", "delete"], {}, async ({ req, smallJson, conv, id, verb, gone }) => {
    if (req.method !== "POST") return;
    const { body, error } = await smallJson(4096);
    if (error) return error;
    try {
      if (verb === "rename") {
        if (typeof body?.title !== "string") return json(400, { error: "title is required", code: "title_required" });
        return json(200, { ok: true, session: await renameSession(conv, body.title, agent) });
      }
      if (verb === "archive") {
        if (typeof body?.archived !== "boolean") return json(400, { error: "archived must be true or false" });
        return json(200, { ok: true, session: await archiveSession(conv, body.archived, agent) });
      }
      // delete: hidden for good (tombstone) and stopped (queued messages withdrawn); open streams get `event: gone`;
      // then its worktree folder goes (the branch stays)
      await deleteWhole(conv, id);
      return json(200, { ok: true });
    } catch (e) {
      if (e instanceof TitleInvalid) return json(400, { error: e.message, code: e.code, ...(e.params ? { params: e.params } : {}) });
      if (e instanceof SessionGone) return gone();
      throw e;
    }
  });

  let server: ReturnType<typeof Bun.serve>;
  // Stops what serve() started, in order. Shared by shutdown() and the failed Bun.serve below (started = false: there is
  // no server to stop yet, but resume has already restarted goal checks, title jobs and code-mode scripts).
  const teardown = async (started: boolean) => {
    clearInterval(pruneTimer);
    clearInterval(revalidateTimer);
    agent.activity.close();
    offAuth();
    authWatch?.close();
    hostKeys.close();
    flows.close();
    if (started) server.stop(true);
    agent.closeGoals(); // (a goal check the runners' stop kills is cut off, not counted: agent.ts shutdownCut)
    agent.closeTitles(); // (a title request still out is dropped; the session keeps its first-message title)
    agent.closeProgress(); // (Stage 5.2d) no new progress job; one under way is waited for below
    await lsp.close().catch(() => {}); // (Stage 3.9p) every language server asked to shut down, at most 3 s
    background.close(); // (Stage 3.9v) running background tasks marked lost: the runners' stop below ends them
    runners.stop();
    await mcp.close().catch(() => {}); // (Stage 3.7b) every MCP instance stopped, the config watch closed
    await ssh.close().catch(() => {}); // (Stage 3.9c) every SSH master stopped
    prices.close();
    limits.gate.close(); // (Stage 3.9u) the refusing gates' timers
    // the title jobs end at once now (aborted, or cut before their request); waited for so no commit lands on a closing
    // harness, at most 5 s (one may wait for a session lock)
    await Promise.race([agent.settleTitles(), new Promise((r) => setTimeout(r, 5000))]).catch(() => {});
    await Promise.race([agent.settleProgress(), new Promise((r) => setTimeout(r, 5000))]).catch(() => {});
    await agent.cacheKeeper.close().catch(() => {}); // (Stage 3.9w) no refresh after this; the ones out counted first
    await spend.close().catch(() => {}); // (Stage 3.4g) the queued bookings written before the harness closes
    await agent.harness.close(context).catch(() => {});
    // after the harness: a script still running is not decided by this (it resumes in the next process)
    await agent.codemode.close().catch(() => {});
    lock.release();
  };
  try { server = Bun.serve({
    hostname: opts.host,
    port: opts.port,
    idleTimeout: 60,
    // The largest body any route takes (one upload); every route still enforces its own cap (precheck + readBody).
    maxRequestBodySize: MAX_UPLOAD_BODY,
    async fetch(req, srv) {
      // These checks run in both auth modes, in this order, before anything else (static files included):
      // 1. Host must be present (missing/empty -> 400) and on the allowlist (DNS-rebinding guard) -> 421. Checked
      //    before the URL is parsed, and the parse itself cannot turn a malformed request into a 500.
      const rawHost = req.headers.get("host");
      if (rawHost === null || rawHost.trim() === "") return json(400, { error: "Host header required" });
      const host = normHostPort(rawHost);
      if (!host || !allowedHosts.has(host)) return json(421, { error: "unexpected Host header" });
      let url: URL;
      try { url = new URL(req.url); } catch { return json(400, { error: "bad request URL" }); }
      // 2. Auth off: the socket peer address (never a header) must be loopback or Tailscale -> 403.
      const ip = srv.requestIP(req)?.address ?? "?";
      if (authMode === "off" && !addrClass(ip)) return json(403, { error: "remote address not allowed (auth off: loopback or Tailscale peers only)" });
      // 2b. Webhooks (Stage 3.2g, src/features/webhooks.ts): every /hook/ path goes to its handler here, behind the Host and
      //     peer checks and ahead of the browser-oriented ones (Origin, 413 / 415, login), which another service's post
      //     cannot pass. It has its own: the switch, a pre-check before any body is read (404 for anything unknown), a 1 MiB cap.
      if (url.pathname.startsWith("/hook/")) return webhooks.handle(req, url);
      // 2c. The public library files under /vendor/ (Stage 4.7p, D228, src/vendor.ts): GET/HEAD of a fixed file list, any
      //     Origin (the render frame's module scripts come from its opaque origin, "Origin: null"); no state, no credentials.
      const vend = serveVendor(req, url.pathname);
      if (vend) return vend;
      // 3. An Origin header, when present (GET and SSE too), must be ours; state-changing requests (anything but
      //    GET/HEAD/OPTIONS, and any Upgrade such as WebSocket) must carry one -> 403. No Referer fallback: a client
      //    that sends no Origin (curl without -H Origin) cannot change state.
      const origin = req.headers.get("origin");
      const stateChanging = !["GET", "HEAD", "OPTIONS"].includes(req.method) || req.headers.has("upgrade");
      if (origin !== null && !allowedOrigins.has(origin)) return json(403, { error: "origin not allowed" });
      if (stateChanging && origin === null) return json(403, { error: "origin required" });
      const stat = serveStatic(req, url.pathname);
      if (stat) return stat;
      if (!url.pathname.startsWith("/api/")) return json(404, { error: "not found" });
      // Declared length against the route's cap before anything is read: 14 MiB for an upload, 1 MiB for everything else.
      const len = Number(req.headers.get("content-length") ?? 0);
      const cap = req.method === "POST" && UPLOAD_POST.test(url.pathname) ? MAX_UPLOAD_BODY : MAX_REQUEST_BODY;
      // (a message POST says "message_too_large": the web UI then tells "message too long", not "file too large")
      if (len > cap) return json(413, { error: "request too large", code: req.method === "POST" && MESSAGES_POST.test(url.pathname) ? "message_too_large" : "too_large" });
      // 4. State-changing API requests must be JSON (an HTML form cannot send application/json) -> 415.
      if (stateChanging && (req.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase() !== "application/json") return json(415, { error: "content-type must be application/json" });

      const bearer = bearerOf(req);
      // Failed token checks (login form AND Bearer header) share one per-IP limit: after 5 failures within the window
      // (60 s; PIAYN_RATE_WINDOW_MS for tests) every token check from that IP gets 429 WITHOUT comparing, so even the
      // correct token waits until the window ends (no oracle during lockout). Existing cookie sessions are not affected.
      const limited = () => { const f = failures.get(ip); return f !== undefined && f.until > Date.now() && f.n >= 5; };
      const failed = () => {
        const f = failures.get(ip);
        const cur = f && f.until > Date.now() ? f : { n: 0, until: Date.now() + RATE_WINDOW_MS };
        cur.n++;
        failures.set(ip, cur);
      };
      // The server never stores the token, only its hash; once it has seen it (a valid login / Bearer), the exact value
      // is registered for masking so it can never show up in logs, tool output or the UI.
      const tokenOk = (t: unknown) => { const ok = auth.checkToken(t); if (ok) registerSecret(t as string); return ok; };
      const cookie = cookieOf(req);
      // Auth off: no login, no cookie, no lockout; every request that passed the checks above is allowed.
      const isValid = authMode === "off" ? () => true : () => (bearer !== undefined ? auth.checkToken(bearer) : auth.checkSession(cookie)); // re-checked by SSE
      if (authMode === "off" && (url.pathname === "/api/login" || url.pathname === "/api/logout")) return json(404, { error: "login is disabled (auth off)" });
      if (authMode === "token" && url.pathname === "/api/login" && req.method === "POST") {
        const raw = await readBody(req, MAX_REQUEST_BODY);
        if (raw === undefined) return json(413, { error: "request too large" });
        const body = (() => { try { return JSON.parse(raw); } catch { return {}; } })();
        if (limited()) return json(429, { error: "too many attempts; wait a minute" });
        if (!tokenOk(body?.token)) {
          failed();
          return json(401, { error: "invalid token" });
        }
        const secure = opts.secureCookie || url.protocol === "https:" ? "; Secure" : "";
        return json(200, { ok: true }, { "set-cookie": `${COOKIE}=${auth.newSession()}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${30 * 24 * 3600}${secure}` });
      }
      if (authMode === "token" && bearer !== undefined) {
        if (limited()) return json(429, { error: "too many attempts; wait a minute" });
        if (!tokenOk(bearer)) {
          failed();
          return json(401, { error: "unauthorized" });
        }
      }
      if (!isValid()) return json(401, { error: "unauthorized" });
      // Small JSON bodies (provider page, rename / archive / delete): a per-route cap below the global 1 MiB, then a
      // parse; "" is {}.
      const smallJson = async (max: number): Promise<{ body?: any; error?: Response }> => {
        if (len > max) return { error: json(413, { error: "request too large", code: "too_large" }) };
        const raw = await readBody(req, max);
        if (raw === undefined) return { error: json(413, { error: "request too large", code: "too_large" }) };
        try { return { body: JSON.parse(raw || "{}") }; } catch { return { error: json(400, { error: "invalid JSON", code: "bad_json_body" }) }; }
      };

      if (url.pathname === "/api/logout" && req.method === "POST") {
        auth.endSession(cookieOf(req));
        return json(200, { ok: true }, { "set-cookie": `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0` });
      }
      // The global routes (routeTable, registered above Bun.serve: src/features/{about,debug,providers,projects,settings,...}.ts).
      const global = findRoute(url.pathname);
      if (global) return global({ req, url, smallJson, peer: ip });
      // ?archived=1: archived sessions only; anything else: active only. ?project=<id>: that project's only. Deleted
      // sessions are never listed. Every row carries projectId (the legacy project for sessions of the old default project; "" when
      // a session belongs to no project). busy: true while a session works, endedAt: when its last run ended (this
      // process's clock; activity.ts); now: the server's clock, which the browser's seen marks compare against.
      if (url.pathname === "/api/sessions" && req.method === "GET") {
        const pid = url.searchParams.get("project");
        if (pid !== null && (!PROJECT_ID.test(pid) || !projects.get(pid))) return json(404, { error: "no such project", code: "no_such_project" });
        // ?all=1: subagents too (Stage 3.2h; left out by default: their parent shows them)
        const page = await listSessionPage(agent, { archived: url.searchParams.get("archived") === "1", all: url.searchParams.get("all") === "1", ...(pid !== null ? { projectId: pid } : {}) });
        return json(200, { sessions: page.rows, more: page.more, now: Date.now() }); // (more: Stage 5.0b)
      }
      // The list's own feed (Stage 2.5c): only `event: sessions` (first the current activity, then each change), for a
      // tab with no session open (no session stream carries them then). Ends with `event: logout` as the session streams.
      if (url.pathname === "/api/sessions/events" && req.method === "GET") {
        srv.timeout(req, 0); // SSE: no idle timeout; we ping instead
        const enc = new TextEncoder();
        let cleanup: (() => void) | undefined;
        const stream = new ReadableStream({
          start(controller) {
            let closed = false;
            let ping: ReturnType<typeof setInterval> | undefined;
            const entry: Stream = { valid: isValid, close: (ev) => close(ev), notify: (d, ev = "sessions") => { try { controller.enqueue(enc.encode(`event: ${ev}\ndata: ${d}\n\n`)); } catch { close(); } } };
            const close = (ev = "logout") => {
              if (closed) return;
              closed = true;
              clearInterval(ping);
              streams.delete(entry);
              try { controller.enqueue(enc.encode(`event: ${ev}\ndata: {}\n\n`)); } catch {}
              try { controller.close(); } catch {}
            };
            cleanup = close;
            req.signal.addEventListener("abort", () => close(), { once: true });
            streams.add(entry);
            const pingNow = (first = false) => { try { controller.enqueue(enc.encode(first ? SSE_FIRST : SSE_PING)); } catch { close(); } };
            pingNow(true); // (Stage 6.0f) at once, then every period: the page sees it (public/lib.d/stream-watch.js); (7.9i) the first with the reconnection time
            entry.notify!(JSON.stringify(agent.activity.snapshot()));
            if (!closed) ping = setInterval(() => pingNow(), SSE_PING_MS);
            if (req.signal.aborted) close();
          },
          cancel() { cleanup?.(); },
        });
        return new Response(stream, { headers: { ...SECURITY_HEADERS, "content-type": "text/event-stream; charset=utf-8", "cache-control": "private, no-store, no-transform", "x-accel-buffering": "no" } });
      }
      // {projectId, worktree?} (projectId required: there is no default project; anything but a non-empty string is 400
      // project_required, an unknown id 404 no_such_project). The project's folder is checked first (409
      // project_unavailable {reason}), inside the store's exclusive section so a concurrent remove cannot slip between.
      // worktree: true (Stage 2.3b): the session works in a git worktree of its own (worktrees.ts). The repository is
      // checked before the session exists (400 worktree_unavailable {reason}); a worktree that then cannot be made
      // deletes the new session again (500 worktree_failed). -> 201 {id, projectId, worktree?: {branch}, skipped?}.
      // background: true with it (Stage 6.8j, D365): -> 201 {id, projectId, worktreePending: true} once the session
      // exists; the worktree is made after (newSession), `event: worktree` says how it ended.
      if (url.pathname === "/api/sessions" && req.method === "POST") {
        const { body, error } = await smallJson(1024);
        if (error) return error;
        const obj = body && typeof body === "object" && !Array.isArray(body) ? body : {};
        const raw = obj.projectId;
        if (typeof raw !== "string" || raw === "") return json(400, { error: "choose a project for the new session (projectId)", code: "project_required" });
        if (obj.worktree !== undefined && typeof obj.worktree !== "boolean") return json(400, { error: "worktree must be true or false", code: "bad_worktree" });
        if (obj.background !== undefined && typeof obj.background !== "boolean") return json(400, { error: "background must be true or false", code: "bad_worktree" });
        const pid = raw;
        await projects.freshen(); // (Stage 3.9o)
        try {
          // git worktree add, stash and the copy may each take up to 2 min on a large checkout: no idle timeout (a
          // client cut off at 60 s would retry and make a second session and branch)
          if (obj.worktree) srv.timeout(req, 0);
          const { conv, made, preparing } = await newSession(pid, { worktree: !!obj.worktree, background: obj.background === true });
          const sid = String(conv.id);
          if (preparing) return json(201, { id: sid, projectId: pid, worktreePending: true });
          if (!made) return json(201, { id: sid, projectId: pid });
          return json(201, { id: sid, projectId: pid, worktree: { branch: maskAll(made.worktree.branch) }, ...(made.skipped.length ? { skipped: maskDeep(made.skipped.slice(0, 50)) } : {}) });
        } catch (e) { return codedError(e); }
      }
      // Uploads (src/upload.ts): POST /api/sessions/:id/uploads {name, data(base64)} stores a new file in
      // <project>/.piayn/uploads/<id>/; GET /api/sessions/:id/uploads/<name> serves a stored IMAGE (thumbnails). Matched before
      // the generic route below; behind the Host, peer, Origin, 415 and auth checks like every /api route.
      const up = /^\/api\/sessions\/(\d+)\/uploads(?:\/([A-Za-z0-9][A-Za-z0-9._-]{0,99}))?$/.exec(url.pathname);
      if (up) {
        const conv = await getSession(agent, up[1]);
        if (!conv) return json(404, { error: "no such session" });
        let uploads: Uploads;
        try { uploads = await uploadsFor(conv); } catch (e) { return codedError(e); }
        if (up[2] === undefined && req.method === "POST") {
          if (uploadsInFlight >= UPLOAD_CONCURRENCY) return json(429, { error: "too many uploads in progress", code: "busy" });
          uploadsInFlight++;
          try {
            const raw = await readBody(req, MAX_UPLOAD_BODY);
            if (raw === undefined) return json(413, { error: "upload too large", code: "too_large" });
            let body: any;
            try { body = JSON.parse(raw); } catch { return json(400, { error: "invalid JSON", code: "bad_data" }); }
            if (typeof body?.name !== "string" || body.name.length > 1024 || typeof body?.data !== "string") return json(400, { error: "name and data (base64) are required", code: "bad_data" });
            if (body.data.length > Math.ceil(UPLOAD_MAX_BYTES / 3) * 4) return json(413, { error: "file too large (max 10 MiB)", code: "too_large" });
            // strict base64 (Buffer.from would silently skip anything else); one linear regex
            if (body.data.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(body.data)) return json(400, { error: "data is not base64", code: "bad_data" });
            const bytes = new Uint8Array(Buffer.from(body.data, "base64"));
            const saved = await uploads.save(up[1], body.name, bytes);
            log(`upload in session ${up[1]}: ${saved.path} (${saved.size} bytes, ${saved.mime})`);
            // (Stage 4.6b, D213) an image is made ready for the model of the session's next message while the person
            // still writes (in the background; src/model-images.ts): the send then finds it made
            if (saved.image) void modelGate(conv).then((g) => imageInput(agent, conv, g.next)).then((m) => uploads.prepareAhead(up[1], saved, bytes, m)).catch(() => {});
            return json(201, saved);
          } catch (e) {
            if (e instanceof UploadError) return json(e.status, refusalBody(e, "none"));
            throw e;
          } finally { uploadsInFlight--; }
        }
        if (up[2] === undefined && req.method === "GET") {
          // (Stage 4.6b, D213) ?names=a.png,b.txt (at most 10): which of a composer's kept attachments are still stored
          // files here -> {files: [{name, size}]} (a reload puts back only those)
          const names = (url.searchParams.get("names") ?? "").split(",").filter(Boolean);
          try { return json(200, { files: await uploads.present(up[1], names) }); }
          catch (e) { if (e instanceof UploadError) return json(e.status, refusalBody(e, "none")); throw e; }
        }
        if (up[2] !== undefined && req.method === "GET") {
          // An <img> GET carries no Origin: Sec-Fetch-Site, when the browser sends it, must say same-origin (or none: typed
          // into the address bar), so a foreign page cannot embed it (with auth off there is no cookie to stop it).
          const sfs = req.headers.get("sec-fetch-site");
          if (sfs !== null && sfs !== "same-origin" && sfs !== "none") return json(403, { error: "cross-site image request" });
          // ?from=<id>: an inherited message of a fork shows the source's file (state items say whose: owner). Only a
          // session this one was forked from (its project, so the same uploads), never any other session's folder.
          const from = url.searchParams.get("from");
          if (from !== null && from !== up[1] && !(NUM_ID.test(from) && await isForkAncestor(agent, conv, from))) return json(404, { error: "no such image" });
          const img = await uploads.readImage(from ?? up[1], up[2]); // sniffed again: only png/jpeg/gif/webp, never SVG
          if (!img) return json(404, { error: "no such image" });
          return new Response(img.bytes, { status: 200, headers: { ...SECURITY_HEADERS, "content-type": img.mime, "cache-control": "private, no-store", "cross-origin-resource-policy": "same-origin", "content-disposition": `inline; filename="${up[2]}"` } });
        }
        return json(405, { error: "method not allowed" });
      }
      // An image a tool returned (Stage 2.5m, agent.ts toolResultImage): GET /api/sessions/:id/image/<entryId>/<n> -> the
      // n-th image part of that stored tool result (sniffed png/jpeg/gif/webp, never SVG; size capped; refused when it
      // holds a known secret). Bound to the entry, not a path: only this session's own tool results (fork-aware entries).
      // Like the raw route, a request another site starts (Sec-Fetch-Site) is refused.
      const ti = /^\/api\/sessions\/(\d+)\/image\/(\d{1,15})\/(\d{1,3})$/.exec(url.pathname);
      if (ti) {
        if (req.method !== "GET") return json(405, { error: "method not allowed" });
        const sfs = req.headers.get("sec-fetch-site");
        if (sfs !== null && sfs !== "same-origin" && sfs !== "none") return json(403, { error: "cross-site image request" });
        const conv = await getSession(agent, ti[1]);
        if (!conv) return json(404, { error: "no such session" });
        const img = await toolResultImage(conv, Number(ti[2]), Number(ti[3]), (l) => log(`session ${ti[1]}: ${l}`));
        if (!img) return json(404, { error: "no such image" });
        return new Response(img.bytes, { status: 200, headers: { ...SECURITY_HEADERS, "content-type": img.mime, "cache-control": "private, no-store", "cross-origin-resource-policy": "same-origin", "content-disposition": "inline" } });
      }
      // The session routes (sessionRoutes, registered above Bun.serve). An unknown verb or a trailing segment the verb
      // does not take is 404 "not found" before the session is looked up; uploads / image paths that missed their own
      // regex above land here too and find no verb.
      const m = /^\/api\/sessions\/(\d+)\/([a-z-]+)(?:\/(.+))?$/.exec(url.pathname);
      const route = m ? sessionRoutes.get(m[2]) : undefined;
      const sub = m?.[3];
      if (!m || !route || (sub === undefined ? route.subRequired : !route.sub?.test(sub))) return json(404, { error: "not found" });
      const conv = await getSession(agent, m[1]);
      if (!conv) return json(404, { error: "no such session" });
      await projects.freshen(); // (Stage 3.9o: a remote folder made again is usable from this request; at once when none is marked)
      const id = m[1];
      const gone = () => json(404, { error: "no such session" }); // deleted between getSession and the action (SessionGone)
      const res = await route.handle({ req, srv, url, len, smallJson, isValid, conv, id, verb: m[2], sub, gone });
      if (res) return res;
      return json(405, { error: "method not allowed" });
    },
    error(e) {
      log("request error:", String((e as any)?.message ?? e));
      return new Response(JSON.stringify({ error: "internal error" }), { status: 500, headers: { "content-type": "application/json", "cache-control": "private, no-store" } });
    },
  }); } catch (e) {
    // the port was taken after checkPort: undo what started (resumed work stops as on a shutdown) and say why
    await teardown(false);
    throw listenError(e, opts.host, opts.port);
  }
  clock.mark("routes");
  const ver = versionInfo();
  log(`piayn listening on ${originFor("http", opts.host, opts.port)} (version ${ver.version}${ver.commit ? ` ${ver.commit}` : ""}, auth ${authMode}, model ${(() => { const r = agent.modelRef(); return r ? `${r.provider}/${r.modelId}` : "(provider not configured)"; })()}, thinking ${agent.thinkingLevel}, bun ${Bun.version}, execPath ${process.execPath})`);
  log(clock.line());

  prices.start(); // (Stage 3.4f) a first fetch in the background when the table is missing or a day old, then hourly looks
  void spend.start(); // (Stage 3.4g) read the spend doc and book what the ledger missed, in the background
  let closing = false;
  const shutdown = async (sig: string, code = 0) => {
    if (closing) return;
    closing = true;
    log(`${sig}: shutting down`);
    // (Stage 6.0c, D330) the supervisor hears the code first: a teardown or an exit that hangs is killed after its stop
    // watch and still restarts (75) or stops (0)
    if (supervised) await announceStopping(code);
    await teardown(true);
    process.exit(code);
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGHUP", () => void shutdown("SIGHUP")); // the terminal closed (Bun's default would end it mid-write)
  if (supervised) {
    // SIGUSR2: a restart from outside (the supervisor passes its own SIGUSR2 on). The IPC channel: "ready" tells the
    // supervisor this start worked; its end (the supervisor was killed) stops this process instead of orphaning it.
    process.on("SIGUSR2", () => void shutdown("SIGUSR2", RESTART_CODE));
    process.send!({ type: "ready" });
    process.on("disconnect", () => void shutdown("supervisor gone"));
  }
  return server;
}
