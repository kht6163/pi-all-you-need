// HTTP server (Bun.serve): static UI, JSON API, SSE per session. Login (token -> cookie) only with --auth token; the
// default (--auth off) has no login and relies on the bind/peer-address rules below (loopback or Tailscale only).
import { chmodSync, existsSync, mkdirSync, rmSync, statSync, watch, writeFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { deviceId, ensureDirs, modelsJsonPath, prepareTranspilerCache, resolvePaths } from "./home.ts";
import type { CodeMode } from "./codemode.ts";
import type { AuthMode } from "./serve-settings.ts";
import { COMPACTION_FILE, compactionReader } from "./compaction.ts"; // data/compaction.json (Stage 3.9x, D182)
import { archiveSession, context, createSession, deleteSession, noteRemoved, settleDeleted, trashByProject, getSession, imageInput, listSessions, openAgent, projectSessions, renameSession, sessionModelInfo, sessionProject, sessionOccupied, setSessionModel, runStartedAt, stoppedTasks, stopSession, summarize, historyItems, toolResultText, toolResultImage, MAX_HISTORY_LIMIT, searchSession, MAX_SEARCH_QUERY, clearGoal, forkedFromInfo, isForkAncestor, sessionWorktree, worktreeField, worktreeSharers, sessionFolder, withSessionLock, SessionGone, TitleInvalid, type Agent, type ThinkingLevel } from "./agent.ts";
import { PROJECT_ID, ProjectError, ProjectStore, within, type Project } from "./projects.ts";
import { LEGACY_SCAN_FILE, migrateLegacyDefault } from "./legacy.ts";
import { git, ProjectRunners } from "./project-runner.ts";
import { Backends, shellArgv, type ProjectBackend } from "./backend.ts";
import { SshError } from "./ssh/errors.ts";
import type { SshRemote } from "./ssh/remote.ts";
import { SSH_PATHS } from "./ssh/types.ts";
import type { FolderIo, MemberWorktreeMade, MemberWorktreePlan } from "./teams.ts";
import { branchField, HeadCache, headFreshMs, headWithin, type Head } from "./branch.ts";
import { checkWorktreeSupport, removeWorktree, statsText, worktreeRootOf, WorktreeError, type WorktreeCheck } from "./worktrees.ts";
import { excludePiaynData, newClaim } from "./worktrees.ts"; // (a worktree make's claim, Stage 6.9a; /.piayn/ excluded for a session's temporary folder, 12.1v)
import { baseByName, planWorktree, type WorktreeMakeStep, type WorktreePlan } from "./worktrees.ts"; // (a new worktree's base and fetch, Stage 10.3a; its steps, 10.3f)
import { worktreeCapable } from "./worktree-capable.ts"; // (whether each project can have a worktree: its default env, Stage 12.4m)
import { fullWorktreeSettings, refShape, type WorktreeBase } from "./worktree-settings.ts"; // (a project's worktree settings, Stage 10.3a)
import { POSIX_PATHS } from "./path-flavor.ts"; // (a team member's worktree folder, Stage 11.9u)
import { serverTrack } from "./worktree-track.ts"; // (the worktrees agents make themselves, Stage 12.9a)
import { attachWorktree, handOverWorktree, setWorktreeClaim } from "./session-folder.ts"; // (a worktree node's worktree, Stage 12.0g)
import type { NodeWorktreeDeps } from "./workflows.ts"; // (Stage 12.0g, D615)
import { checkNewBranch, copyPlan, setupChoice } from "./worktree-finish.ts"; // (a new worktree's copy and branch name, Stage 10.3b)
import { worktreeSettingsRoutes } from "./features/worktree-settings.ts"; // (GET/POST /api/projects/:id/worktree, /branches, Stage 10.3a)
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
import { taskGraphState, viewOnce } from "./durable-views.ts"; // pi-durable 1.5 watches as followed values (Stage 4.7j)
import { parseHave, streamDeltas, streamGrows, streamWindow } from "./state-cursor.ts"; // only what is new for a tab that kept the session (Stage 4.5c, D210), every push (Stage 4.6a, D212), a growing item (Stage 5.7t5, D311)
import { createSessionHub } from "./session-hub.ts"; // the sessions' SSE hub (Stage 9.0g, D440)
import { sessionTmpDir, sessionTmpEnv, tmpFits } from "./session-tmp.ts"; // a session's temporary folder in its project (Stage 12.1v, D624)
import { setLspBinDir } from "./lsp/binaries.ts";
import { LSP_EXTENSION } from "./lsp/tool.ts";
import { createAgentDefs, projectPlace } from "./agent-defs.ts"; // agent definitions (Stage 3.9l, D174)
import { withGzip } from "./api-gzip.ts"; // gzip for the page's own JSON GET and SSE answers (Stage 11.9k, D594)
import { spendAllows } from "./cache-keeper.ts"; // prompt cache warming (Stage 3.9w, D181)
import { stallSettings } from "./stall.ts"; // when a linked session at work counts as stalled (Stage 4.9i, D254)
import { Auth, tokenModeRefusal } from "./auth.ts";
import { announceStopping, RESTART_CODE } from "./supervise.ts";
import { createSystemFiles, SYSTEM_FILES_EXTENSION } from "./system-files.ts"; // the owner's SYSTEM.md / APPEND_SYSTEM.md (Stage 11.1k, D564)
import { ensureDeps, prepareRestart } from "./deps.ts";
import { versionInfo } from "./version.ts";
import { toolCallArgs } from "./transcript.ts"; // a cut tool card's whole arguments (RV6 #2)
import "./mask-switch.ts"; // the switch "secret-masking" (Stage 13.0g, D669)
import { owes } from "./deleted-doc.ts";
import { errLine, maskAll, maskDeep, MASKING_EXTENSION, maskingOn, registerSecret, MIN_SECRET_LENGTH, savedMasking, setMasking, setMaskLog, setTokenHashSource, takeShortSecretWarnings } from "./mask.ts";
import { createGhTokenReader } from "./github.ts"; // gh's stored token, read for the masking only (Stage 6.4u, D352)
import { createHostKeys, GH_START_WAIT_MS, piAgentDir, piAgentLabel } from "./host-keys.ts"; // the owner's keys outside this home masked (Stage 6.4t, D352)
import { type ModelResult, PROVIDER_ID, thinkingWarning } from "./models.ts";
import { ProviderError, ProviderStore } from "./provider.ts";
import { startupPurge } from "./purge.ts";
import { rotatingLog } from "./logfile.ts";
import { createConfinedEnv } from "./confined-env.ts";
import { buildFsHelper } from "./fs-pool.ts";
import { reapProcessGroups } from "./reap.ts";
import { pruneDeadAsync } from "./reap-async.ts";
import { buildLifeline, lifelineDir, readNonces, startLifeline, writeNonces } from "./lifeline.ts";
import { psProblem, psWarning } from "./platform/proc.ts";
import { RunMark } from "./run-mark.ts";
import { loadStatic, SECURITY_HEADERS } from "./static.ts";
import { startupClock } from "./startup-time.ts"; // the start's steps in one log line (Stage 7.9g)
import { MAX_UPLOAD_BODY, UPLOAD_CONCURRENCY, UPLOAD_MAX_BYTES, UploadError, Uploads } from "./upload.ts";
import { SSE_RETRY_MS, type Early } from "./early-listen.ts"; // the port, open since bin/piayn.ts took the lock (Stage 11.9l, D595)
import { loadVendor } from "./vendor.ts";
import { webBundle, webCacheRoot, type WebBuild } from "./web-build.ts";
import { setRendererHome } from "./webtools/renderer.ts"; // web_fetch's renderer (Stage 12.4i, D637)
import { RendererInstaller } from "./webtools/install.ts"; // its install (Stage 12.4l)
import { createCommandSources, expandCommand, type Expanded } from "./prompts.ts";
import { skillJobRunning } from "./skills/job.ts";
import { createSkillModes } from "./skills/modes.ts";
// Feature modules (src/features/<x>.ts): one import each, alphabetical by path — parallel tracks insert at their slot (docs/coding-rules.md §4, server.ts format)
import { createRestartGate, registerAboutRoutes } from "./features/about.ts";
import { callableDefs, registerAgentDefRoutes } from "./features/agent-defs.ts";
import { registerAllDesignsRoutes } from "./features/all-designs.ts";
import { antigravityService, registerAntigravityRoutes } from "./features/antigravity.ts";
import { archifyFolders } from "./features/archify.ts";
import { askToolOptions, registerAskRoutes } from "./features/ask.ts";
import { backgroundService, registerBackgroundRoutes } from "./features/background.ts";
import { folderSharing, registerBranchRoutes, type BranchFolder } from "./features/branches.ts";
import { registerChangeCommentRoutes } from "./features/change-comments.ts";
import { registerChangesRoutes } from "./features/changes.ts";
import { registerCleanupRoutes } from "./features/cleanup.ts";
import { registerCommitRoutes } from "./features/commit.ts";
import { registerContextOpsRoutes } from "./features/context-ops.ts";
import { registerContextUsageRoutes } from "./features/context-usage.ts";
import { registerDebugRoutes } from "./features/debug.ts";
import { registerDeleted } from "./features/deleted.ts";
import { createDrain, registerDrainRoutes } from "./features/drain.ts";
import { designArchifyDelivered, registerDesignRoutes } from "./features/design.ts";
import { registerEndpointRoutes } from "./features/endpoints.ts";
import { extensionSettings, registerExtensionRoutes } from "./features/extensions.ts";
import { registerFastRoutes } from "./features/fast.ts";
import { registerFeedbackRoutes } from "./features/feedback.ts";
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
import { registerPrCreateRoutes } from "./features/pr-create.ts";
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
import { registerSeenRoutes } from "./features/seen.ts";
import { registerSessionTagRoutes } from "./features/session-tags.ts";
import { registerSettingsRoutes } from "./features/settings.ts";
import { registerShellRoutes, stopSessionCommand } from "./features/shell.ts";
import { registerSkillRoutes } from "./features/skills.ts";
import { registerSkillInstallRoutes } from "./features/skills-install.ts";
import { registerSkillNpxRoutes } from "./features/skills-npx.ts";
import { registerSpendRoutes, SPEND_EXTENSION } from "./features/spend.ts";
import { registerSshRoutes } from "./features/ssh.ts";
import { registerStallWatch } from "./features/stall-watch.ts";
import { stateTable } from "./features/state.ts";
import { logOldPhases, registerStranded } from "./features/stranded.ts";
import { registerSubagentModelRoutes } from "./features/subagent-models.ts";
import { registerSubagentBoardRoutes } from "./features/subagents-board.ts";
import { registerSubagentRoutes } from "./features/subagents.ts";
import { registerSystemFileRoutes } from "./features/system-files.ts";
import { registerTeamRoutes } from "./features/teams.ts";
import { createUpdateBook, createUpdater, packageInstaller, registerUpdateRoutes, updateRoot } from "./features/update.ts";
import { registerWebhookRoutes } from "./features/webhooks.ts";
import { registerWebtoolsRoutes } from "./features/webtools.ts";
import { registerWorkDetailRoutes } from "./features/work-detail.ts";
import { registerWorkflowRoutes } from "./features/workflows.ts";
import { makeSessionWorktree, registerWorktreeRoutes, sweepWorktreeClaims, type Made } from "./features/worktree.ts";
// core-module imports that came with features (Stage 3.1b/3.1c), alphabetical by path
import { SendRefused } from "./agent.ts"; // (a send gate's refusal: 409 shell_running while a "!" command runs, Stage 3.1c)
import { modelProblem } from "./agent.ts"; // (why a linked session's model cannot be used now, Stage 3.4r)
import { mcpCardFor } from "./agent.ts"; // (an MCP call's card from its start: the session project's tool index, Stage 3.7m)
import { continueSession, ContinueRefused } from "./agent.ts"; // (Continue a run that ended without an answer, Stage 4.7l)
import { listSessionPage } from "./agent.ts"; // (GET /api/sessions with `more`: the list stopped short, Stage 5.0b)
import { MAX_QUEUED } from "./agent.ts"; // (a Send of held messages passes no queue cap, Stage 5.0d)
import { diskFull } from "./agent.ts"; // (why the storage closed: a full disk, Stage 13.3g)
import { registerSendGate } from "./agent.ts"; // (a session that opens before its worktree is made, Stage 6.8j)
import { addrClass, bindRefusal, hostRules, normHostPort, originFor } from "./bind.ts"; // the bind and address rules (Stage 5.7s8, review R8 S9)
export { addrClass, bindRefusal, canonicalHost, ipv6Hextets, isWildcardHost, listenError, normHostPort, originFor, PortInUse } from "./bind.ts";
import { CHECK_MAX_BYTES } from "./goals.ts";
import { selfTargets } from "./mcp/fetch.ts"; // (the targets SearXNG may never be, Stage 12.4h)
import { createMcpManager } from "./mcp/manager.ts"; // (MCP servers, Stage 3.7b)
import { MEMORY_EXTENSION, MemoryStore } from "./memory.ts";
import { badRequestId, isJsonObject, Refusal, refusalBody, refusalReply, refuse } from "./refusal.ts";
import { readAllCapped } from "./stream-read.ts";
import { NUM_ID } from "./ids.ts";
import { stubEnv } from "./stub-env.ts";
import { WebtoolsStore } from "./webtools/store.ts"; // the web tools' settings: data/webtools.json (Stage 12.4h, D637)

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
  /** The supervised child of `serve` (its default since Stage 10.9l; env PIAYN_SUPERVISED=1, counts only with the IPC channel, process.send): POST /api/restart exits 75 and the supervisor starts it again. */
  supervised?: boolean;
  /** (Stage 6.7e, D363) That supervisor is a piayn systemd service's main process (env PIAYN_SUPERVISED_UNIT): a restart is the whole unit's (/api/me `service`). */
  service?: boolean;
  /** (Stage 7.9g) bin/piayn.ts's import of this module, ms: the first step of the `startup:` log line (src/startup-time.ts). */
  importMs?: number;
  /** (Stage 9.7a, D454) The piayn checkout bin/piayn.ts runs from (default: this file's): what a restart checks and installs in. */
  repo?: string;
  /**
   * (Stage 11.9l, D595) What bin/piayn.ts serveHere made before the dependency check and this module: the home's lock
   * (data/piayn.lock, src/lock.ts) and the port, answering "starting" (src/early-listen.ts) until serve() hands it the
   * real handler where it used to call Bun.serve.
   */
  started: { lock: { release: () => void; tookOverStale: boolean }; early: Early };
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
export { SSE_RETRY_MS }; // (src/early-listen.ts's: the starting answer names it too)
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
const RATE_WINDOW_MS = Math.max(1000, Number(stubEnv("PIAYN_RATE_WINDOW_MS")) || 60_000);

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
  setMasking(savedMasking(paths.data)); // (Stage 13.0g, D669) the switch "secret-masking", before the first line is logged
  writeLog = rotatingLog(join(paths.logs, "server.log"), { maxBytes: 10 * 1024 * 1024, keep: 2 });
  const { lock, early } = opts.started;
  if (lock.tookOverStale) log("took over a stale lock (previous process is gone)");
  // (Stage 8.1b, D414) the web build (src/web-build.ts): its cache folder, else built while the start goes on; pinned.
  // (Stage 8.8b, D431) PIAYN_WEB_EXTRA (tests only: the e2e's fixture feature folder) is read here, once
  const webBuilding = webBundle({ root: join(import.meta.dir, ".."), cacheRoot: webCacheRoot(paths.data), extra: stubEnv("PIAYN_WEB_EXTRA") || undefined, knownHash: stubEnv("PIAYN_WEB_HASH"), log }).catch((e): WebBuild => {
    log(`web: ${errLine(e)}`);
    return { ok: false, error: errLine(e), from: "none", ms: 0, compressed: Promise.resolve() };
  });
  try { const tc = prepareTranspilerCache(paths.transpilerCache); if (tc.cleared) log(`transpiler cache past its cap: emptied (${Math.round(tc.bytes / 1048576)} MB)`); } catch (e: any) { log(`transpiler cache: ${e?.code ?? e?.message ?? e}`); } // (Stage 7.9h, D413: the host children's shared bun cache)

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
    const why = tokenModeRefusal(auth, paths.data); // (bin/piayn.ts asked this already, before these modules: Stage 10.6as)
    if (why) { lock.release(); throw new Error(why); }
  } else if (auth.corrupt) {
    log(`warning: ${join(paths.data, "auth.json")} cannot be used (auth is off, so it is ignored for login; no login token is masked by hash)`);
  }
  auth.onWarn = (m) => log(m); // a later corrupt auth.json: warned once per version, the previous token stays active
  // The login token is masked by sha256 comparison (see mask.ts). Auth off: auth.json is never used for login, but a
  // token stored by an earlier token-mode run (or `piayn token` while this server runs) is still masked the same way;
  // with no stored token currentTokenHash() is undefined and the sliding-window scan is skipped entirely.
  setTokenHashSource(() => auth.currentTokenHash());
  setMaskLog((l) => log(l)); // token-scan budget exhaustion notices (lengths only)

  // (Stage 10.5b, D512) what a previous run left (its commands, MCP servers, host launches: src/reap.ts reapAll over
  // their pidfiles and the commands' markers of the runs that did not sweep them), then this run's marker and its
  // lifeline (src/lifeline.ts: it does the same the moment this server dies)
  const lifeDir = lifelineDir(paths.run);
  const oldNonces = readNonces(lifeDir);
  const reaped = reapProcessGroups(paths.pgids, false, { nonces: oldNonces });
  log(`startup: reaped ${reaped.killed.length} leftover process(es) (commands, MCP servers, host launches) ${JSON.stringify(reaped.killed)}, pruned ${reaped.pruned} pidfile(s)`);
  if (reaped.kept) log(`warning: ${reaped.kept}`);
  // (Stage 12.1k, D616) its value goes to what starts a process with it through give() only (src/run-mark.ts)
  const runMark = new RunMark((n) => writeNonces(lifeDir, reaped.kept ? [...oldNonces, n] : [n]));
  // (Stage 12.1k) PIAYN_NO_PS_CHECK=1: a tests' knob (tests/helpers/server.ts serverEnv sets it) — no synchronous ps of
  // every process at each test server's start for a warning no test reads
  if (stubEnv("PIAYN_NO_PS_CHECK") !== "1") { const why = psProblem(); if (why) log(`warning: ${psWarning(why)}`); }
  // (Stage 7.0c, D376) the kill of the sandboxes a dead server of this home left with PPID 1 (Stage 5.8h, D314) is gone,
  // and (Stage 7.0d, D377) the removal of the files an older version's sandbox kept in data/run (Stage 6.4f, D351);
  // (Stage 10.5b c2, D512) the warnings of the util-linux programs the commands and the file helpers needed are gone
  // with them (the helpers end by themselves, src/fs-helper.ts; the lifeline and the marker do the rest)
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
  const lifelineJs = join(lifeDir, "lifeline.js");
  try { await Promise.all([buildFsHelper(helperJs), buildLifeline(lifelineJs)]); } catch (e) { lock.release(); throw e; }
  const lifeline = startLifeline({ js: lifelineJs, dir: lifeDir, pgids: paths.pgids, log: (l) => log(l) });
  const hostHome = process.env.PIAYN_HOST_HOME || homedir(); // HOME of the projects' commands (PIAYN_HOST_HOME: another one, tests)
  const runners = new ProjectRunners({ runDir: paths.run, pgids: paths.pgids, helperJs, log: (l) => log(l), hostHome, mark: runMark });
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
  const archify = archifyFolders({ dataDir: paths.data, homesDir: paths.homes, transpilerCache: paths.transpilerCache, pgids: paths.pgids, projects, runners, log }); // each session's Archify folder on the server, removed with it (Stage 3.8p, 3.9m); its finalize on the host (6.3g)
  // (Stage 12.4h, D637) the web tools' settings (SearXNG's URL and address class) and the targets SearXNG may never be
  const webtools = new WebtoolsStore({ dataDir: paths.data, log: (l) => log(l) });
  const webSearchDeps = { saved: () => webtools.searxng(), self: () => selfTargets({ root: paths.root, data: paths.data }) };
  const designs = designStore({ dataDir: paths.data, log, changed: (cid) => { void refreshState(cid, "design").catch(() => {}); } }); // each session's designs on the server (Stage 4.0a, D189; refreshState is defined below, called only later)
  const designCheck = designChecker({ store: designs, log }); // an HTML design's self-check (Stage 4.0e, D189), measured in the user's piayn tab (10.5h, D521)
  const headFresh = headFreshMs(!!opts.stub); // HEAD_FRESH_MS; a stub server's PIAYN_HEAD_FRESH_MS (Stage 7.8d, D409)
  const heads = new HeadCache(undefined, undefined, headFresh); // the header's branch (src/branch.ts): /state and the SSE state
  // GET /state's fields after the summary, and the SSE state's after the branch (Stage 3.0w, src/features/state.ts):
  // each feature registers its key next to its code, in its old place (order); refreshState pushes a changed one.
  const sessionState = stateTable();
  log(`PIAYN_HOME ${paths.root}; ${projects.list().length} project(s)`);
  /** The tools' environment of one conversation: its project (checked on every build) in that project's folder. */
  // The conversation's cwd is its project's root, or its worktree inside the root (Stage 2.3b): the tools work there
  // (a cwd outside the root, or gone, falls back to the root), the context files' walk stops at the worktree's top.
  // (Stage 11.9p, D597) A worktree gone (removed outside piayn): every tool says so and nothing runs, never in the root
  // instead (src/confined-env.ts createConfinedEnv; an SSH project's src/ssh/env.ts).
  const isDir = (p: string) => { try { return statSync(p).isDirectory(); } catch { return false; } };
  const envFor = (t: { conversationId: unknown; cwd?: string; projectId?: string | null }) => {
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
    // (Stage 12.1v, D624) the session's temporary folder (made at its first command): src/session-tmp.ts
    const sid = String(t.conversationId);
    const tmp = { dir: sessionTmpDir(p.path, sid), fits: tmpFits(sessionTmpDir(p.path, sid), p.path, sid), env: () => sessionTmpEnv(p.path, sid, { log: (l) => log(`[${p.id}] ${l}`), exclude: () => excludePiaynData(backends.get(p)) }) };
    return createConfinedEnv(p.path, runner.shellPath, { fs: runner.fs, spillDir: paths.spill, homePath: runner.homePath, cwd, ...(contextRoot ? { contextRoot } : {}), unconfined: true, log: (l) => log(`[${p.id}] ${l}`), tmp });
  };
  // (Stage 9.5g1, D449) a deleted session's worktree folder goes when it is finished: src/features/deleted.ts

  const dbPath = join(paths.data, "piayn.sqlite");
  // No tool environment is built before the startup migration of the old default project's sessions (legacy.ts) is done:
  // a tool call resumed by Harness.open waits for it.
  let migrated!: () => void;
  const ready = new Promise<void>((r) => { migrated = r; });
  // Prompt templates and skills (src/prompts.ts, Stage 2.5e): the session folder's and $PIAYN_HOME's prompts/ and skills/
  // (+ the built-in Archify skill while its switch is on, src/archify.ts, and /skill:design while design's is, Stage 4.0e;
  // `extensions` is set below, before any find; Stage 11.1b, D558: then the account's ~/.agents/skills — not
  // ~/.pi/agent/skills since Stage 11.1k: pi's folder, not piayn's)
  // (Stage 11.1b, D559) each skill's mode: the owner's overrides in data/skill-modes.json (src/skills/modes.ts)
  const skillModes = createSkillModes(paths.data, (l) => log(l));
  const systemFiles = createSystemFiles(paths.root);
  const commands = createCommandSources(paths.root, () => [...archifySkills((id) => extensions.isEnabled(id)), ...designSkills((id) => extensions.isEnabled(id))], { account: { agents: join(homedir(), ".agents", "skills") }, modes: (pid) => skillModes.overrides(pid) });
  /**
   * A session's goal check (Stage 2.5j, goals.ts): `bash -c` in its project's folder (its worktree if any),
   * the project's network as the agent's own bash has it (a check that passes there must not fail here for want of it),
   * stderr into stdout, the output's end kept (CHECK_MAX_BYTES). RAW output: the goal hook exec-masks it.
   */
  const runGoalCheck = async (t: { conversationId: string; projectId?: string | null; cwd?: string }, command: string, o: { signal: AbortSignal; timeoutMs: number }) => {
    const p = projects.resolveFor({ conversationId: t.conversationId, projectId: t.projectId ?? null });
    const b = backends.get(p);
    // (Stage 11.9w, D605; design-fix §4.6) its worktree folder deleted outside piayn: no check (not counted, the agent not asked to go on)
    if (t.cwd && await b.pathKind(t.cwd).catch(() => undefined) === "missing") return { code: null, output: "", timedOut: false, gone: true as const };
    const r = await b.run(shellArgv(b, command), { cwd: t.cwd, net: true, userCommand: true, timeoutMs: o.timeoutMs, maxBytes: CHECK_MAX_BYTES, keepTail: true, signal: o.signal });
    return { code: r.code, output: r.stdout + r.stderr, timedOut: r.timedOut };
  };
  // (Stage 11.9x, D606) the todo waking's look at a session's worktree folder: gone as runGoalCheck sees it (D605)
  const worktreeGone = async (t: { conversationId: string; projectId?: string | null; cwd: string }): Promise<boolean> => {
    const b = backends.get(projects.resolveFor({ conversationId: t.conversationId, projectId: t.projectId ?? null }));
    return await b.pathKind(t.cwd).catch(() => undefined) === "missing";
  };
  // the goal hook changed a session's goal: its open streams get it (set once the hubs exist, below)
  let goalChanged = (_id: string) => {};
  const goalTimeoutMs = Number(stubEnv("PIAYN_GOAL_TIMEOUT_MS")) > 0 ? Number(stubEnv("PIAYN_GOAL_TIMEOUT_MS")) : undefined; // tests
  // a schedule task changed a session's schedules (Stage 2.5k): its open streams get them (set once the hubs exist)
  let schedulesChanged = (_id: string) => {};
  // a session's plan progress changed (Stage 5.2d, D274): its row numbers in the next `sessions` event, its open streams' state
  let progressChanged = (_id: string, _row: { done: number; total: number; blocked?: number; now?: string } | undefined) => {};
  // the model wrote a session's title (Stage 2.5r): set once the streams exist (below)
  let titleWritten = (_id: string, _title: string) => {};
  // (Stage 13.3g, D675) pi-durable closes its storage at the first error of it and refuses everything until it is opened
  // again: said once in the log and in /api/me (`storage`: "full", a full disk, or "failed"). Every event stream ends then,
  // so each tab asks /api/me and shows it (web/core/page/me.ts). No restart by itself: the cause may still be there.
  let storage: "failed" | "full" | undefined;
  let endStreams = () => {};
  const storageFailed = (e: unknown) => {
    storage = diskFull(e) ? "full" : "failed";
    log(`the storage is closed${storage === "full" ? " (the disk is full)" : ""}: no session is read or saved until piayn is restarted${storage === "full" ? "; free some space first" : ""}`);
    endStreams();
  };
  // a model request ended (Stage 2.5l): the provider directory, made after the agent, checks a sign-in it names (below)
  let modelResult = (_r: ModelResult) => {};
  // tests only (PIAYN_STUB=1): the harness clock this far ahead (a restart "later" sends what came due meanwhile), the schedules' look
  const knobs = process.env.PIAYN_STUB === "1";
  const clockOffset = knobs ? Number(process.env.PIAYN_CLOCK_OFFSET_MS) || 0 : 0;
  const scheduleTickMs = knobs && Number(process.env.PIAYN_SCHEDULE_TICK_MS) > 0 ? Number(process.env.PIAYN_SCHEDULE_TICK_MS) : undefined;
  // Settings > Extensions (Stage 3.1a): the owner's switches, data/extensions.json (600); the agent reads them per request
  const extensions = extensionSettings({ file: join(paths.data, "extensions.json"), log });
  // The projects' language servers (Stage 3.9p, D176, src/features/lsp.ts): the lsp tools' target and Settings > LSP
  setLspBinDir(join(paths.data, "lsp", "bin"), log); // rust-analyzer installed here (Stage 3.9s, src/lsp/binaries.ts)
  // web_fetch's renderer (Stage 12.4i, D637, src/webtools/renderer.ts): the owner's own path first (12.4l), its install (./webtools/install.ts)
  const webInstaller = new RendererInstaller({ dir: join(paths.data, "webtools"), log });
  const webRenderer = { renderer: setRendererHome({ dir: join(paths.data, "webtools"), pgids: paths.pgids, log, setting: () => webtools.rendererPath(), installed: () => webInstaller.pinned()?.path }), installer: webInstaller };
  const lsp = lspService({ projects, backends, extensions, log, agent: () => agent });
  // Background tasks (Stage 3.9v, D180, src/features/background.ts): the background tool's tasks in the projects' folders
  // (Stage 12.9a, D662) the worktrees agents make themselves, recorded on their sessions (src/worktree-track.ts): the
  // windows are the agent's bash calls, background tasks and "!cmd"; an SSH host's project only while its host is ready
  const worktreeTrack = serverTrack({ agent: () => agent, project: (id) => projects.get(id), backend: (p) => quietBackend(p), log });
  const background = backgroundService({ projects, backends, extensions, log, dataDir: paths.data, agent: () => agent, pgids: paths.pgids, track: worktreeTrack });
  // Antigravity (Stage 9.5j, D451, src/features/antigravity.ts): the owner's agy as background tasks of its own kind
  const antigravity = antigravityService({ tasks: background.tasks, extensions, log, dataDir: paths.data, agent: () => agent, hostHome, runDir: paths.run, pgids: paths.pgids });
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
  // (Stage 10.9o, D548) the update check (src/update.ts): GitHub's release list of the official repository (PIAYN_UPDATE_SOURCE)
  // in data/update.json (600), 60 s after listen and daily; the checkout it reads is this one (a stub server's: PIAYN_UPDATE_ROOT only;
  // PIAYN_UPDATE_FIRST_MS, stub only, moves the first look: the e2e's checks are not refused as too soon, Stage 11.4k)
  const update = createUpdateBook({ file: join(paths.data, "update.json"), log, stub: !!opts.stub, firstMs: opts.stub && Number(process.env.PIAYN_UPDATE_FIRST_MS) > 0 ? Number(process.env.PIAYN_UPDATE_FIRST_MS) : undefined, source: process.env.PIAYN_UPDATE_SOURCE, current: versionInfo, root: updateRoot(process.env.PIAYN_UPDATE_ROOT, !!opts.stub, opts.repo ?? join(import.meta.dir, "..")), supervised, service: supervised && !!opts.service });
  // The server's gh (Stage 3.5a, D115): one set of checks and one read runner (src/github.ts: gh's pinned file and
  // config), shared by every feature that runs the host's gh
  const ghRunners = githubRunners({ runDir: paths.run, log });
  // The owner's keys outside this home (Stage 6.4t, D352, src/host-keys.ts): Pi's files (~/.pi/agent) read now, before
  // any run resumes, and as they change; their secret values registered for masking (never logged; a file that will not
  // do is left unread, the server runs on). Stage 6.4u: and gh's tokens (hosts.yml's, and what gh keeps in the keyring:
  // `gh auth token` through the gh runners' checks); the start waits for gh's first answers at most GH_START_WAIT_MS
  // (Stage 13.0g, D669) only while the switch "secret-masking" is on: off, none of them is opened and gh is not asked;
  // turned on later, they are read then (the choice's listener, below), and turned off, no more
  const readHostKeys = () => createHostKeys({ piDir: piAgentDir(process.env), piLabel: piAgentLabel(process.env), log: (l) => log(l), ghConfigDir: ghRunners.checks.configDir, ghToken: createGhTokenReader({ checks: ghRunners.checks }), env: process.env });
  clock.mark("setup");
  let hostKeys: ReturnType<typeof readHostKeys> | undefined = maskingOn() ? readHostKeys() : undefined;
  if (hostKeys) {
    let waited: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([hostKeys.ready, new Promise<void>((r) => { waited = setTimeout(r, GH_START_WAIT_MS); })]);
    clearTimeout(waited);
  }
  clock.mark("gh wait");
  // Waiting out provider limits (Stage 3.9u, D179, src/features/limits.ts): the gate over data/limits.json (600)
  const limits = createLimits({ file: join(paths.data, "limits.json"), log, ...(clockOffset ? { now: () => Date.now() + clockOffset } : {}), tuning: limitTuning(stubEnv("PIAYN_LIMIT_TUNING")), simulate: stubEnv("PIAYN_LIMIT_SIMULATE") }); // (3.9u2) simulated limits armed at start
  // (Stage 9.5g2, D449) the rows of deleted sessions the trash finished go now, before the Harness opens (it caches
  // them while open); never throws, never stops the start (src/purge.ts)
  await startupPurge({ dbPath, dataDir: paths.data, log, now: Date.now() + clockOffset });
  clock.mark("purge");
  // openAgent's options: one option per line, alphabetical — parallel tracks insert at their slot (docs/coding-rules.md §4, server.ts format)
  const agent: Agent = await openAgent({
    agentDefs: (pid) => agentDefs.effective(pid || undefined), // the user's agent definitions (Stage 3.9l, D174)
    antigravity: antigravity.tool, // the antigravity tool (Stage 9.5j, D451)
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
    onStorageFailed: storageFailed, // (Stage 13.3g, D675)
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
    systemFiles, // $PIAYN_HOME's and the project's .piayn/ SYSTEM.md / APPEND_SYSTEM.md (Stage 11.1k, D564)
    teams: true,
    teamWorktree: (o) => memberWorktree(o), // a team member's own worktree (Stage 11.9u, D603); called only on a tool call, after memberWorktree exists
    thinkingLevel: opts.thinkingLevel,
    webSearch: webSearchDeps, // web_search's saved SearXNG (Stage 12.4h, D637)
    workflowWorktree: { check: (p) => nodeWorktrees.check(p), make: (o) => nodeWorktrees.make(o), take: (o) => nodeWorktrees.take(o), tip: (o) => nodeWorktrees.tip(o) }, // worktree nodes' worktrees (Stage 12.0g, D615); called only by a workflow, after nodeWorktrees exists
    worktreeGone, // the todo waking skips a session whose worktree folder is gone (Stage 11.9x, D606)
    worktreeTrack, // the worktrees its bash calls make, recorded on the session (Stage 12.9a, D662)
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
      return sshRemote ? sshRemote.prompt(p).commands(rcwd, p.path, worktreeRootOf(p.path, rcwd, backends.get(p).path)) : commands.findGlobal(p.id);
    }
    const cwd = (await sessionFolder(agent, conv, p.path)) ?? p.path;
    return commands.find(cwd, p.path, worktreeRootOf(p.path, cwd), p.id);
  };
  /**
   * The text a message sends when it is a typed template or holds skills ("/name args", "/skill:name" anywhere, Stage
   * 12.7b; prompts.ts expandCommand), else undefined (sent as typed, also "/name" that names none, or a project that
   * cannot be read now: the send reports a gone folder itself). ExpansionTooLarge and SessionGone are thrown.
   */
  const expandFor = async (conv: any, text: string): Promise<Expanded | undefined> => {
    if (!text.trimStart().startsWith("/") && !text.includes("/skill:")) return undefined;
    let set: Awaited<ReturnType<typeof sessionCommands>>;
    try { set = await sessionCommands(conv); } catch (e) {
      if (e instanceof SessionGone) throw e;
      return undefined;
    }
    const expanded = expandCommand(text, set);
    if (expanded) log(`session ${conv.id}: ${expanded.kind} ${maskAll(expanded.kind === "skill" ? expanded.skills.join(", ") : expanded.name)} expanded (${expanded.text.length} chars)`);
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
  if (maskingOn()) for (const label of takeShortSecretWarnings()) log(`warning: ${label} is shorter than ${MIN_SECRET_LENGTH} characters; it is not masked or refused by exact match (use a longer secret)`);
  for (const f of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`]) if (existsSync(f)) chmodSync(f, 0o600);
  // (Stage 3.7m) agent.harness.resume() runs after the global routes below: registerMcpRoutes attaches the MCP store and
  // the agent's MCP tools sync every registered project then, so a run resumed after a restart has piayn-mcp:<pid> from
  // its first request (the attach starts no server and loads no SDK; with the switch off the extension is empty)
  // The sidebar's row status (Stage 2.5c, src/activity.ts): one observer of the task graph for every session.
  agent.activity.follow(await taskGraphState(agent.harness, context), (task) => agent.harness.getTask(task as any, context).then((r: any) => r?.startedAt)); // (Stage 10.0e: a resumed run's start)
  await logOldPhases(agent, log); // the reporters still in a phase from before 6.1m–6.1q, counted before the runs go on (Stage 10.4f, D494)
  // (Stage 10.5l) the 60 s prune reads ps without blocking (src/reap-async.ts); one at a time
  let pruning = false;
  const pruneTimer = setInterval(() => { if (!pruning) { pruning = true; void pruneDeadAsync(paths.pgids).catch(() => {}).finally(() => { pruning = false; }); } }, 60_000);

  const serveStatic = loadStatic(paths.public, { log, web: web.bundle, webOlder: web.older });
  const serveVendor = loadVendor(paths.public); // (Stage 4.7p, D228: KaTeX, Mermaid and the render frame, src/vendor.ts)
  // Host allowlist (every request; DNS-rebinding guard) and Origin allowlist (state-changing requests, and any request
  // that carries an Origin): the bound host:port; with a loopback bind also localhost / 127.0.0.1 / [::1] on that port;
  // the --allowed-host / PIAYN_ALLOWED_HOSTS names (e.g. the MagicDNS name); hosts of PIAYN_ALLOWED_ORIGINS.
  // (src/bind.ts hostRules, Stage 11.9l: the starting answer checks the Host with the same)
  const { hosts: allowedHosts, origins: allowedOrigins } = hostRules({ host: opts.host, port: opts.port, extraHosts, allowedOrigins: opts.allowedOrigins });
  log(`auth ${authMode}; allowed Host values ${JSON.stringify([...allowedHosts])}`);

  // /api/me's cache {build, owner, device} (Stage 4.3d); the build and the owner also bind a state's cursor (Stage 4.5c)
  const deviceCache = deviceCacheInfo({ auth: authMode, tokenSha256: () => auth.currentTokenHash(), home: paths.root, device: deviceCacheOn() });
  // The sessions' SSE hub (src/session-hub.ts, Stage 9.0g, D440): one live view per watched session, shared by all its
  // SSE clients, and the `hub` state contributors' fields in its state (refreshState). billed: the spend ledger's part,
  // read late (the ledger is declared below).
  const { attach, pushAll, refreshState, refreshStateAll, headsChanged, summaryOpts, hubStats, hubWork, hubs } = createSessionHub({
    agent,
    billed: (cid) => (extensions.isEnabled(SPEND_EXTENSION) ? spend.ledger.costOf(cid) : undefined),
    deviceCache,
    headFor,
    headFresh,
    heads,
    sessionState,
  });
  // (Stage 13.0g, D669) the switch "secret-masking" acts at once: the masking, the keys read for it, every open session
  let failuresAgain = () => {}; // (registerPriority's, below)
  extensions.onChange((v) => {
    if (v.id !== MASKING_EXTENSION || v.on === maskingOn()) return;
    setMasking(v.on);
    if (v.on) hostKeys = readHostKeys();
    else { hostKeys?.close(); hostKeys = undefined; }
    pushAll();
    // (Stage 13.0i) the rows' texts, and `event: masking` {on}: the page asks again for the lists it keeps (web/features/transcript)
    failuresAgain();
    agent.activity.again();
    for (const st of streams) st.notify?.(JSON.stringify({ on: v.on }), "masking");
  });
  goalChanged = (id) => { void refreshState(id, "goal").catch(() => {}); };
  schedulesChanged = (id) => { void refreshState(id, "schedules").catch(() => {}); };
  progressChanged = (id, row) => { agent.activity.setProgress(id, row); /* (its text masked as it goes out, Stage 13.0i) */ void refreshState(id, "progress").catch(() => {}); };

  // Open SSE streams with the credential that opened them; re-validated every 5 s and at once on logout / token change.
  // close(ev) ends a stream with `event: <ev>`: "logout" (the default: the UI shows the login form) or "gone" (the
  // session was deleted: the UI drops it). Other features that end streams for their own reason pass their own event.
  // notify(data) sends `event: sessions` (Stage 2.5c): a session started or finished working (activity.ts); every open
  // stream carries it, so the sidebar of a tab with any session open follows every session, and a tab with none open
  // keeps GET /api/sessions/events (sessions events only; no sessionId) open instead.
  // notify(data, "providers") sends `event: providers` (Stage 2.5l): a provider's needs-sign-in mark came or went
  // (ProviderDirectory.onSignInChange; names and a count only), so every open tab shows the expiry and its badge at once.
  type Stream = { valid: () => boolean; close: (ev?: string | null) => void; sessionId?: string; notify?: (data: string, ev?: string) => void };
  const streams = new Set<Stream>();
  endStreams = () => { for (const st of [...streams]) st.close(null); }; // (Stage 13.3g)
  agent.activity.onChange((e) => { const d = JSON.stringify(maskDeep(e)); for (const st of streams) st.notify?.(d); });
  directory.onSignInChange((c) => {
    log(`provider ${c.providerId}: ${c.needsSignIn ? "sign-in expired (needs sign-in)" : "sign-in mark cleared"}`);
    const d = JSON.stringify(maskDeep({ provider: { id: c.providerId, name: c.name }, needsSignIn: c.needsSignIn, count: c.count }));
    for (const st of streams) st.notify?.(d, "providers");
  });
  // notify(data, "update") sends `event: update` {available, version?, applying?, restartNeeded} (Stage 10.9o, D548): what
  // the settings button's dot and the About card show changed (a check's result, the switch)
  update.onChange((b) => { const d = JSON.stringify(maskDeep(b)); for (const st of streams) st.notify?.(d, "update"); });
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
    if (e instanceof ProjectError) return json(...refusalReply(e, "all"));
    if (e instanceof ProviderError) return json(...refusalReply(e, "all"));
    if (e instanceof WorktreeError) return json(...refusalReply(e, "all"));
    if (e instanceof SshError) return json(...refusalReply(e, "all")); // an SSH remote project's host refused (Stage 3.9e1)
    const le = e instanceof LoginError ? e : e instanceof ModelsError && (e as any).cause instanceof LoginError ? (e as any).cause as LoginError : undefined;
    if (le) return json(...refusalReply(le)); // (its status: credentials.ts LOGIN_ERRORS; mask "message")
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
    if (info.state === "provider_unconfigured") return { refuse: json(...refusalReply(refuse(Refusal, "provider_unconfigured", next ? "this model's provider is not set up" : "no provider is configured", { status: 409, params: next ? maskDeep({ model: next.modelId, provider: next.provider }) : undefined }), "none")) };
    if (info.state === "model_unavailable") return { refuse: json(...refusalReply(refuse(Refusal, "model_unavailable", next?.provider === PROVIDER_ID ? `CLIProxyAPI does not offer the selected model (${next.modelId})` : `the selected model is not available (${next?.provider}/${next?.modelId})`, { status: 409, params: maskDeep(next ? { model: next.modelId, provider: next.provider } : {}) }), "none")) };
    if (info.state === "needs_sign_in") return { refuse: json(...refusalReply(refuse(Refusal, "needs_sign_in", "sign-in expired; sign in again under Providers", { status: 409, params: { provider: next!.provider } }), "none")) };
    return { next };
  };
  // (Stage 6.8j, D365) The sessions whose worktree is being made (newSession), by id: settles when it has ended (made or
  // not), and is gone before the session's lock is let go. Meanwhile the session counts as working in its folder (the
  // send gate below, occupying: sessionOccupied — a branch switch, a Changes revert, Remove worktree and a project delete
  // refuse as for a run); a send never sees it (sendMessage asks the gates under the lock the making holds), it waits.
  const prepares = new Map<string, Promise<void>>();
  /**
   * (Stage 10.3b) What a worktree being made does now ("add": git and the copies, "setup": its setup command): /state's
   * worktreeStep. (Stage 10.3f) "fetch" (its base fetched first) and "copy" (the ignored files copied one by one) too.
   */
  const worktreeSteps = new Map<string, WorktreeMakeStep | "setup">();
  registerSendGate((cid) => { const p = prepares.get(String(Number(cid))); return p ? refuse(SendRefused, "worktree_preparing", "its worktree is being made", { status: 409, extra: { until: p } }) : undefined; });
  /** `event: worktree` on every open stream (Stage 6.8j): {id, branch, skipped?} once made, {id, failed: {error, code, params?}} once not. */
  const tellWorktree = (body: Record<string, unknown>) => { const d = JSON.stringify(maskDeep(body)); for (const st of streams) st.notify?.(d, "worktree"); };
  /**
   * A session's delete (POST /api/sessions/:id/delete; the archived sessions' cleanup, Stage 6.0l): hidden for good
   * (tombstone) and stopped (queued messages withdrawn); open streams get `event: gone`. (Stage 9.5g1, D449) It is in
   * the trash: its worktree folder and uploads go when it is finished (src/features/deleted.ts). Throws SessionGone
   * when it was deleted meanwhile. `members` (Stage 11.2c, D567): a lead's members outside its worktree go too. `by`
   * (Stage 11.2d, D568: the orphans' cleanup): its trash item's, the parent it was left by.
   */
  const deleteWhole = async (conv: any, id: string, o: { members?: boolean; by?: string } = {}) => {
    if (prepares.has(String(Number(id)))) stopSessionCommand(id); // (Stage 10.3b, D487) its setup command first: the make then ends
    await prepares.get(String(Number(id))); // (Stage 6.8j) its worktree being made: once it is
    await deleteSession(conv, { ...(o.members ? { members: true } : {}), ...(o.by !== undefined ? { by: o.by } : {}) });
    closeStreamsOf(id);
    log(`session ${id} deleted (in the trash)`);
  };
  /**
   * Deletes every session of a project (remove {sessions: "delete"}; inside the store's exclusive section, so none can be
   * created meanwhile). `expect` ({active, archived}, the counts the user confirmed): when the project's sessions no
   * longer match them (one created, unarchived or deleted elsewhere while the dialog was open), 409 project_changed with
   * the fresh {active, archived, trash} and nothing is deleted (`trash`, Stage 13.1e; not given — a page of before it: 0, Stage 13.1r); without it every session goes (API compatibility). Then every
   * session is checked: one working (a run, queued messages or a "!" command: agent.ts sessionOccupied, Stage 3.3a)
   * refuses the whole delete
   * (409 project_busy {busy}) before anything is deleted. Then each goes the way POST /api/sessions/:id/delete goes
   * (tombstone + abort, open streams get `event: gone`). A failure stops there (500 project_delete_failed {deleted,
   * total}): the sessions already deleted stay deleted, the project and the rest stay. A message sent between the check
   * and a session's delete is withdrawn by that delete, as with a single session delete, and a "!" command started
   * meanwhile is stopped by it (src/features/shell.ts onSessionDeleted). (Stage 9.5g1) Never into the trash (the project
   * goes): they are finished before the project goes, their worktree folders and uploads gone (Stage 11.4m, AU2 #3: all
   * at once after the deletes, settleDeleted — one at a time walked every conversation twice a session). (Stage 13.1e, D672) The project's sessions
   * in the trash are finished with them: without the project they could not be restored, and their worktrees and uploads
   * would stay on disk. Not after a failure (the project stays, and they stay restorable). (Stage 13.1r) What they left is
   * looked at: a finishing that threw, or a step tried again later (deleted-doc.ts owes), would never go on without the
   * project — it stays (500 project_delete_failed), and its delete asked again goes on from there. At most
   * PURGE_REFUSALS times in a row for a project, so one that never works does not hold it for good. Returns the deleted
   * ids and (Stage 13.2a) how many of its deleted sessions may have left something on the disk (given up, a host not
   * connected, a worktree another session works in).
   */
  const PURGE_REFUSALS = 4; // (its made worktrees' and then its own removal, 3 tries each, end by the fifth)
  const purgeRefused = new Map<string, number>();
  const purgeSessions = async (pid: string, expect?: { active: number; archived: number; trash?: number }): Promise<{ deleted: string[]; left: number }> => {
    const all = await projectSessions(agent, pid);
    if (expect) {
      const archived = all.filter((x) => x.archived).length, active = all.length - archived;
      const gone = (await trashByProject(agent)).get(pid), trash = gone?.trash.length ?? 0, left = (gone?.open.length ?? 0) - trash;
      if (active !== expect.active || archived !== expect.archived || (expect.trash ?? 0) !== trash) throw refuse(ProjectError, "project_changed", "the project's sessions changed since they were counted; nothing was deleted", { status: 409, params: { active, archived, trash, ...(left ? { left } : {}) } });
    }
    const convs = [];
    for (const { id: sid } of all) { const c = await getSession(agent, sid); if (c) convs.push(c); }
    let busy = 0;
    for (const c of convs) if (await sessionOccupied(c)) busy++;
    if (busy) throw refuse(ProjectError, "project_busy", "a session of the project is working; stop it first", { status: 409, params: { busy } });
    const deleted: string[] = [], mine: string[] = []; // (mine: deleted here, not gone meanwhile — another delete's)
    let ends = mine;
    try {
      for (const c of convs) {
        const sid = String(c.id);
        try { await deleteSession(c, { trash: false, settle: false }); mine.push(sid); } catch (e) {
          if (!(e instanceof SessionGone)) {
            log(`project ${pid}: deleting session ${sid} failed: ${String((e as any)?.message ?? e)}; ${deleted.length} of ${convs.length} deleted, the project stays`);
            throw refuse(ProjectError, "project_delete_failed", "could not delete every session; the project was kept", { status: 500, params: { deleted: deleted.length, total: convs.length } });
          }
        }
        closeStreamsOf(sid);
        deleted.push(sid);
        log(`session ${sid} deleted (project ${pid})`);
      }
      const rest = (await trashByProject(agent)).get(pid)?.open.map(([x]) => x).filter((x) => !mine.includes(x)) ?? [];
      if (rest.length) log(`project ${pid}: ${rest.length} session(s) in the trash go with it`);
      ends = [...mine, ...rest];
    } finally { await settleDeleted(ends, (e) => log(`project ${pid}: finishing its deleted sessions failed: ${errLine(e)}`)); }
    // (Stage 13.3b: its folder not there now as its host not connected — what waits for it does not hold the project)
    const p = projects.get(pid), offline = !!p && (!projects.check(p).available || (!!p.host && !quietBackend(p)));
    const after = (await trashByProject(agent)).get(pid);
    const left = (after?.open ?? []).filter(([, it]) => owes(it, offline)).map(([x]) => x);
    const n = purgeRefused.get(pid) ?? 0;
    if (left.length && n < PURGE_REFUSALS) {
      purgeRefused.set(pid, n + 1);
      log(`project ${pid}: session(s) ${left.join(", ")} not all deleted (see their lines above); the project stays, its delete can be asked again (${n + 1} of ${PURGE_REFUSALS})`);
      throw refuse(ProjectError, "project_delete_failed", "could not delete every session; the project was kept, try again", { status: 500, params: { deleted: Math.max(0, ends.length - left.length), total: Math.max(ends.length, left.length) } });
    }
    if (left.length) log(`project ${pid}: session(s) ${left.join(", ")} still not all deleted; the project goes, what they left stays on disk`);
    if (p) await noteRemoved(agent, p); // (Stage 13.3a, D674: before it leaves the list; not written: it stays)
    purgeRefused.delete(pid);
    return { deleted, left: after?.left.length ?? 0 };
  };
  /**
   * A new session in project `pid` (POST /api/sessions; PiP's session_start, Stage 3.3h). The project's folder is checked
   * first (409 project_unavailable {reason}), inside the store's exclusive section so a concurrent remove cannot slip
   * between. worktree (Stage 2.3b): the session works in a git worktree of its own (worktrees.ts); the repository is
   * checked before the session exists (400 worktree_unavailable {reason}); a worktree that then cannot be made deletes
   * the new session again (500 worktree_failed). Throws ProjectError / WorktreeError (codedError answers them).
   * `background` (Stage 6.8j, D365): answers once the session exists ({conv, preparing: true}); the worktree is made
   * after, as it would be, and `event: worktree` says how it ended (a failure: the session deleted, its streams `gone`).
   */
  /**
   * (Stage 10.3a, D484, D485) `worktree` left out: the project's env (its worktree settings: a worktree only for
   * "worktree"). `base` / `baseName` (PiP's short name) / `fetch` / `carry` (only with a worktree, else 400 bad_worktree
   * {reason: not_worktree}) over the project's settings: a fetch needs a remote-tracking base (400 fetch_needs_remote
   * when asked, quietly off from the settings), carry only with base head (400 carry_needs_head when asked, quietly off
   * from the settings). The base is looked up before the session exists (src/worktrees.ts planWorktree).
   */
  /**
   * (Stage 10.3b, D486, D488) `copy` turns the project's ignored-file copy on (auto when the project's is off) or off;
   * `branch` names the new branch (checked first: 400 bad_branch, 409 branch_exists), else the project's prefix names it.
   */
  const newSession = async (pid: string, o: { worktree?: boolean; background?: boolean; base?: WorktreeBase; baseName?: string; fetch?: boolean; carry?: boolean; copy?: boolean; branch?: string; setup?: boolean } = {}): Promise<{ conv: any; made?: Made; preparing?: true }> => {
    let checked: WorktreeCheck | undefined, plan: WorktreePlan | undefined, set: ReturnType<typeof fullWorktreeSettings> | undefined, branch: string | undefined, setup: { command: string; timeoutS: number } | undefined;
    const asked = o.base !== undefined || o.baseName !== undefined || o.fetch !== undefined || o.carry !== undefined || o.copy !== undefined || o.branch !== undefined || o.setup !== undefined;
    const notWorktree = () => refuse(WorktreeError, "bad_worktree", "base, fetch, carry, copy and branch go with a worktree", { status: 400, params: { reason: "not_worktree" } });
    if (o.worktree === false && asked) throw notWorktree();
    let worktree = o.worktree === true;
    if (o.worktree === undefined || worktree) {
      const p = projects.resolveChecked(pid);
      set = fullWorktreeSettings(p.worktree);
      if (o.worktree === undefined) worktree = set.env === "worktree";
      if (!worktree && asked) throw notWorktree();
      if (worktree) {
        checked = await checkWorktreeSupport(backends.get(p), p.path);
        const base = o.baseName !== undefined ? await baseByName(backends.get(p), p.path, o.baseName) : o.base ?? set.base;
        const remote = base.kind === "default" || (base.kind === "ref" && base.ref.startsWith("refs/remotes/"));
        if (o.fetch === true && !remote) throw refuse(WorktreeError, "bad_worktree", "a fetch needs a remote-tracking base branch", { status: 400, params: { reason: "fetch_needs_remote" } });
        if (o.carry === true && base.kind !== "head") throw refuse(WorktreeError, "bad_worktree", "the source's changes go along only from its HEAD", { status: 400, params: { reason: "carry_needs_head" } });
        plan = await planWorktree(backends.get(p), p.path, { base, fetch: o.fetch ?? (set.fetch && remote), carry: base.kind === "head" ? (o.carry ?? set.carry) : false });
        const copy = copyPlan(set, o.copy);
        if (copy) plan = { ...plan, copy };
        if (o.branch !== undefined) branch = await checkNewBranch(backends.get(p), p.path, o.branch);
        // (Stage 10.3b, D487) the project's setup command, on unless the request turns it off (on: one must be set)
        if (o.setup === true && !set.setup) throw refuse(WorktreeError, "bad_worktree", "the project has no setup command", { status: 400, params: { reason: "no_setup" } });
        if (o.setup !== false && set.setup) setup = set.setup;
      }
    }
    // (Stage 6.9a, D368) the make's claim: in the meta's first commit, so what a make that does not end in the session
    // leaves goes, now or at the next start (src/worktrees.ts dropClaim; src/features/worktree.ts sweepWorktreeClaims)
    const claim = worktree ? newClaim() : undefined;
    o = { ...o, worktree };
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
      if (o.worktree) { prepares.set(sid, new Promise<void>((r) => { ended = r; })); worktreeSteps.set(sid, plan?.fetch ? "fetch" : "add"); }
      // (Stage 10.3f) each step as it starts: /state's worktreeStep, event: worktree {id, step}
      const stepTo = (step: WorktreeMakeStep | "setup") => {
        worktreeSteps.set(sid, step);
        tellWorktree({ id: sid, step });
        void refreshState(sid, "worktree").catch(() => {});
      };
      // (the setup command, still under the lock: a message sent meanwhile waits for it; src/features/worktree.ts)
      const attached = !o.worktree ? undefined : withSessionLock(sid, () => makeSessionWorktree({
        b: backends.get(p), root: p.path, conv: c, from: p.path, claim: claim!, log, who: sid, quiet: () => quietBackend(p),
        set: set!, checked, plan, branch, setup, step: stepTo,
        fetchFailed: (line) => log(`session ${sid}: fetch ${maskAll(`${plan?.fetch?.remote}/${plan?.fetch?.branch}`)} failed (${line}); made from the last fetched one`),
      }).finally(() => { prepares.delete(sid); worktreeSteps.delete(sid); ended(); })); // (before the lock goes: a send then sees no gate of it)
      attached?.catch(() => {}); // awaited below; never an unhandled rejection meanwhile
      return { conv: c, attached };
    });
    if (!attached) return { conv };
    const sid = String(conv.id);
    const madeLine = (made: Made) => log(`session ${sid} created in a worktree on branch ${maskAll(made.worktree.branch)}${made.base ? ` from ${maskAll(made.base)}` : ""}${made.skipped.length ? ` (${made.skipped.length} new file(s) too big to copy)` : ""}${made.copied ? `; ignored files: ${made.copied.count} copied, ${made.copied.skipped} skipped${made.copied.more ? ", more not looked at" : ""}${made.copied.failed ? `, ${made.copied.failed}` : ""}` : ""} (${statsText(made.stats)})`);
    if (o.background) {
      void attached.then((made) => {
        madeLine(made);
        tellWorktree({ id: sid, branch: made.worktree.branch, ...(made.base ? { base: made.base } : {}), ...(made.fetched ? { fetched: made.fetched } : {}), ...(made.copied ? { copied: made.copied } : {}), ...(made.branchKept ? { branchKept: made.branchKept } : {}), ...(made.setup ? { setup: made.setup } : {}), ...(made.skipped.length ? { skipped: made.skipped.length } : {}) });
      }, (e) => {
        tellWorktree({ id: sid, failed: e instanceof WorktreeError ? refusalBody(e, "all") : refusalBody(refuse(Refusal, "worktree_failed", "the worktree could not be made", { status: 500 }), "none") });
        closeStreamsOf(sid);
      });
      return { conv, preparing: true };
    }
    const made = await attached;
    madeLine(made);
    return { conv, made };
  };
  /**
   * (Stage 11.9u, D603; design-worktree-life §4.5) A team member's own worktree (teams.ts TeamDeps.memberWorktree): the
   * project checked as for a new session's worktree (a refusal: the tool's text, nothing made) and the lead's folder
   * `from` read (branch, short HEAD, uncommitted changes: they stay with the lead); then `attach`, called right after the
   * start's commit, takes the member's lock at once and makes the worktree from `from`'s HEAD without its changes
   * (decision 2 A), the project's ignored-file copy and setup command as for a new session, its steps on /state and
   * `event: worktree` as a new session's. A failure deletes the member (makeSessionWorktree: not in the trash).
   */
  const memberWorktree = async ({ projectId, from, who = "team member" }: { projectId: string; from: string; who?: string }): Promise<MemberWorktreePlan | { refuse: string }> => {
    let p: Project, checked: WorktreeCheck;
    try {
      p = projects.resolveChecked(projectId);
      checked = await checkWorktreeSupport(backends.get(p), p.path);
    } catch (e: any) { return { refuse: `A worktree cannot be made in this project: ${maskAll(String(e?.message ?? e))}.` }; }
    const b = backends.get(p), set = fullWorktreeSettings(p.worktree), copy = copyPlan(set), setup = setupChoice(set, undefined);
    const [br, head, st] = await Promise.all([["symbolic-ref", "-q", "--short", "HEAD"], ["rev-parse", "--short", "HEAD"], ["status", "--porcelain"]].map((a) => git(b, from, a).catch(() => undefined)));
    if (head?.code !== 0 || st?.code !== 0) return { refuse: `Your folder's git state could not be read (${maskAll((head?.code !== 0 ? head : st)?.stderr.trim().split("\n")[0] || "git failed")}).` };
    const changes = st.stdout.split("\n").filter((l) => l.trim()).length;
    const claim = newClaim();
    const attach = (memberId: string, sub?: string): Promise<MemberWorktreeMade | { refuse: string }> => {
      const sid = String(Number(memberId));
      // (synchronously, as newSession's: the send gate and the list see it being made, the lock is queued now)
      let ended!: () => void;
      prepares.set(sid, new Promise<void>((r) => { ended = r; }));
      worktreeSteps.set(sid, "add");
      const stepTo = (step: WorktreeMakeStep | "setup") => { worktreeSteps.set(sid, step); tellWorktree({ id: sid, step }); void refreshState(sid, "worktree").catch(() => {}); };
      return withSessionLock(sid, async (): Promise<MemberWorktreeMade> => {
        try {
          const conv = await getSession(agent, sid);
          if (!conv) throw new SessionGone("no such session");
          const made = await makeSessionWorktree({
            b, root: p.path, conv, from, claim, log, who: `${sid} (${who})`, quiet: () => quietBackend(p),
            set, checked, plan: { base: { kind: "head" }, carry: false, ...(copy ? { copy } : {}) }, setup, step: stepTo,
          });
          log(`session ${sid} (${who}) created in a worktree on branch ${maskAll(made.worktree.branch)} (${statsText(made.stats)})`);
          tellWorktree({ id: sid, branch: made.worktree.branch, ...(made.copied ? { copied: made.copied } : {}), ...(made.branchKept ? { branchKept: made.branchKept } : {}), ...(made.setup ? { setup: made.setup } : {}), ...(made.skipped.length ? { skipped: made.skipped.length } : {}) });
          // a cwd the start named: the same folder in the new worktree, when it is there (only committed files are)
          const P = b.path ?? POSIX_PATHS, want = sub ? P.join(made.worktree.path, sub) : "";
          const inSub = !!want && P.within(want, made.worktree.path) && (await b.pathKind(want, { follow: true }).catch(() => "missing")) === "dir";
          if (inSub) await conv.configure({ cwd: want }, context);
          return { branch: made.worktree.branch, path: made.worktree.path, inSub, ...(made.setup ? { setup: made.setup } : {}) };
        } finally { prepares.delete(sid); worktreeSteps.delete(sid); ended(); } // (before the lock goes: a send then sees no gate of it)
      }).catch((e: any) => {
        tellWorktree({ id: sid, failed: e instanceof WorktreeError ? refusalBody(e, "all") : refusalBody(refuse(Refusal, "worktree_failed", "the worktree could not be made", { status: 500 }), "none") });
        closeStreamsOf(sid);
        return { refuse: maskAll(String(e?.message ?? e)) };
      });
    };
    return { claim, from: { ...(br?.code === 0 && br.stdout.trim() ? { branch: br.stdout.trim() } : {}), head: head.stdout.trim(), changes }, attach };
  };
  /**
   * (Stage 12.0g, D615) A worktree node's worktree (src/workflows.ts NodeWorktreeDeps): the project's check (start and
   * check refuse with it), the make as a team member's (memberWorktree: the session folder's HEAD without its changes,
   * the claim in the node's meta first, D368), a retry's take-over of the earlier attempt's worktree (its folder still
   * there, that session idle: handed over, the new one attached), and a branch's short tip for the nodes after it.
   */
  const nodeWorktrees: NodeWorktreeDeps = {
    check: async (projectId) => {
      try { const p = projects.resolveChecked(projectId); await checkWorktreeSupport(backends.get(p), p.path); return undefined; }
      catch (e: any) { return maskAll(String(e?.message ?? e)); }
    },
    make: async ({ projectId, sessionId, from }) => {
      const plan = await memberWorktree({ projectId, from, who: "workflow node" });
      if ("refuse" in plan) return plan;
      const conv = await getSession(agent, sessionId);
      if (!conv) return { refuse: "its session was deleted" };
      await setWorktreeClaim(conv, plan.claim);
      const got = await plan.attach(sessionId);
      return "refuse" in got ? got : { path: got.path, branch: got.branch, from: plan.from };
    },
    take: async ({ projectId, from, to }) => {
      const [old, neu] = await Promise.all([getSession(agent, from), getSession(agent, to)]);
      if (!old || !neu) return undefined;
      const p = projects.resolveChecked(projectId), b = backends.get(p);
      const wt = await withSessionLock(String(old.id), async () => {
        const w = await sessionWorktree(agent, old);
        if (!w || w.shared || await sessionOccupied(old)) return undefined;
        if ((await b.pathKind(w.path).catch(() => undefined)) !== "dir") return undefined; // (its folder gone: a new one)
        return handOverWorktree(old, p.path);
      });
      if (!wt) return undefined;
      await withSessionLock(String(neu.id), () => attachWorktree(neu, wt));
      log(`session ${to} (workflow node) took over the worktree of session ${from} on branch ${maskAll(wt.branch)}`);
      return { path: wt.path, branch: wt.branch };
    },
    tip: async ({ projectId, branch }) => {
      const p = projects.resolveChecked(projectId);
      const r = await git(backends.get(p), p.path, ["rev-parse", "--short", "--verify", "-q", `refs/heads/${branch}^{commit}`]).catch(() => undefined);
      return r?.code === 0 && r.stdout.trim() ? r.stdout.trim() : undefined;
    },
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
    // (the session's one hub: hubs are keyed by the session's number, "07" and "7" are one hub, Stage 12.1c)
    let ran = false;
    await stopSession(conv, async (task) => {
      ran = true;
      (await hubs.get(String(Number(conv.id)))?.catch(() => undefined))?.stopped.add(task);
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
  const restartGate = createRestartGate(); // (Stage 10.9o) one restart's check or one update at a time
  // (Stage 11.2a, D565) [Update] / [Restart] "when idle": what a restart would cut off now, its state to every stream as `event: drain`
  const drain = createDrain({ gate: restartGate, log, counts: () => ({ sessions: storage ? 0 : agent.activity.working() /* (Stage 13.3g: none ends or goes on once the storage is closed) */, background: background.tasks.running().length, skills: skillJobRunning() ? 1 : 0 }), onChange: (v) => { const d = JSON.stringify(v); for (const st of streams) st.notify?.(d, "drain"); } });
  registerDrainRoutes({ route, json, drain }); // GET / POST /api/drain
  registerLspRoutes({ route, json, log, manager: lsp.manager, enabled: () => extensions.isEnabled(LSP_EXTENSION) }); // Settings > LSP (Stage 3.9p)
  registerAboutRoutes({ route, json, log, agent, directory, provider, refState, defaultInfo, auth: authMode, supervised, service: supervised && !!opts.service, boot: BOOT_ID, stub: !!opts.stub, pinned: !!opts.modelId, restart: () => void shutdown("restart", RESTART_CODE), prepareRestart: () => prepareRestart(opts.repo ?? join(import.meta.dir, ".."), { dataDir: paths.data, env: process.env, execPath: process.execPath, log: (l) => log(l), start: { home: paths.root, auth: authMode } }), cache: deviceCache, webBuild: () => (web.ok ? { ok: true } : { ok: false, error: web.error }), webMain: () => web.bundle?.main, update: () => update.badge(), storage: () => storage, gate: restartGate, drain }); // /api/version, /api/me, /api/restart (Stage 3.4d); /api/me's cache (Stage 4.3d), update (Stage 10.9o), storage (Stage 13.3g)
  // (Stage 10.9o, D549) [Update]: the checkout's own git (src/update-apply.ts), only with a source and a checkout to move
  const uRoot = update.root, uSource = update.source;
  const depsOpts = { dataDir: paths.data, env: process.env, execPath: process.execPath, log: (l: string) => log(l) };
  // (D551) a bun global package's [Update]: `bun add -g` by the server's bun (a stub server's: PIAYN_UPDATE_BUN and PIAYN_UPDATE_NPM, else off), cwd data/run/update
  const pkg = { installer: packageInstaller(process.env, !!opts.stub, process.execPath).installer, runDir: join(paths.data, "run", "update"), published: (tag: string) => { const s = update.status(); return (s.releases.find((r) => r.tag === tag) ?? (s.latest?.tag === tag ? s.latest : undefined))?.publishedAt; } };
  const updater = uRoot && uSource ? createUpdater({ root: uRoot, source: uSource, env: process.env, gitHome: join(paths.data, "run", "update-home"), mark: runMark, log: (l) => log(l), getJson: (u) => update.getJson(u), prepare: (onCheck) => prepareRestart(uRoot, { ...depsOpts, onCheck, start: { home: paths.root, auth: authMode } }), ensureDeps: () => ensureDeps(uRoot, { ...depsOpts, person: true, retryMs: 0 }), pkg }) : undefined; // (Stage 10.9u) the roll back's install: the old lock's packages again, never held back
  registerUpdateRoutes({ route, json, log, update, updater, gate: restartGate, dataDir: paths.data, supervised, service: supervised && !!opts.service, restart: () => void shutdown("update", RESTART_CODE), drain }); // the update check and [Update] (Stage 10.9o, D548, D549): /api/update, /api/update/check, /api/update/apply
  registerDebugRoutes({ route, json, stub: !!opts.stub, streamCount: () => streams.size, hubStats, hubWork, agent }); // /api/debug/streams, /api/debug/tasks, PIAYN_STUB only (Stage 3.4e)
  registerProviderRoutes({ route, json, log, codedError, agent, directory, flows, credentials, provider, defaultInfo, stub: !!opts.stub });
  registerEndpointRoutes({ route, json, log, endpoints, directory }); // OpenAI-compatible endpoints of Settings > Providers (Stage 4.7q, D229)
  registerWebtoolsRoutes({ route, json, log, store: webtools, searxng: webSearchDeps, renderer: webRenderer }); // Settings > Extensions > Web search: SearXNG (Stage 12.4h, D637)
  const capable = worktreeCapable(projects, backends); // (Stage 12.4m, D638: a row's env when none was picked)
  registerProjectRoutes({ route, json, log, codedError, agent, directory, projects, commands, refState, purgeSessions, uploadsCache, runners, backends, ssh: () => ssh.remote, worktree: worktreeSettingsRoutes({ json, log, projects, backends, capable }), capable });
  registerCleanupRoutes({ route, json, log, codedError, agent, projects, backends, deleteWhole, quietBackend: (p) => quietBackend(p) }); // what deleting sessions loses with their worktrees (Stage 6.0k, D333); the archived sessions' cleanup (Stage 6.0l, D334)
  registerSettingsRoutes({ route, json, codedError, provider });
  registerSubagentModelRoutes({ route, json, codedError, provider, agent }); // /api/settings/subagent-models (Stage 3.4r)
  registerSubagentBoardRoutes({ route, json, log, agent, stall }); // /api/subagents/board, /api/subagents/dismiss (Stage 3.8i), /api/subagents/settings (Stage 4.9i)
  registerExtensionRoutes({ route, json, log, settings: extensions, notify: (d, ev) => { for (const st of streams) st.notify?.(d, ev); } });
  registerMcpRoutes({ route, json, log, paths, extensions, projects, auth: authMode, manager: mcp, notify: (d, ev) => { for (const st of streams) st.notify?.(d, ev); }, ssh: () => ssh }); // Settings > MCP, approvals, event: mcp (Stage 3.7b)
  registerSkillInstallRoutes({ route, json, log, extensions, home: paths.root, env: process.env, mark: runMark, notify: (d, ev) => { for (const st of streams) st.notify?.(d, ev); } }); // skills from git: /api/skills/preview, /api/skills/install (Stage 11.1c, D560)
  registerSkillNpxRoutes({ route, json, log, extensions, home: paths.root, env: process.env, mark: runMark, notify: (d, ev) => { for (const st of streams) st.notify?.(d, ev); } }); // skills with the npx skills CLI: /api/skills/npx/preview, /api/skills/npx/install, the manager "npx" (Stage 11.1g, D562)
  const ssh = registerSshRoutes({ route, json, log, home: paths.root, extensions, projects, backends, spillDir: paths.spill, globalCommands: () => commands.findGlobal(), skillModes: (pid) => skillModes.overrides(pid), auth: authMode, notify: (d, ev) => { for (const st of streams) st.notify?.(d, ev); } }); // SSH hosts, the transport, event: ssh (Stage 3.9c)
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
  const trash = registerDeleted({ route, json, log, agent, projects, backends, quietBackend, uploadsOf, notify: (d, ev) => { for (const st of streams) st.notify?.(d, ev); }, revive: (id) => { goneIds.delete(id); }, onHostReady: (fn) => ssh.transport.onState((s) => { if (s.state === "ready") fn(s.id); }), dataDir: paths.data, dbPath }); // the trash, deleted sessions finished (Stage 9.5g1, D449)
  // runs the server stopped go on from here (Stage 3.7m: after registerMcpRoutes's attach, above; nothing awaits between)
  agent.harness.resume();
  await trash.syncPurged(); // (Stage 9.5g2) what the start's purge did: the items of the purged sessions go, Spend keeps their labels (before listen and Spend's load)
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
  // (Stage 9.5g1, D449) the trash: a delete cut short goes on, what is due is finished (not awaited: requests meanwhile)
  void trash.resume().catch((e: any) => log(`trash: ${String(e?.message ?? e)}`));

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
    return { pid: p.id, runner: backends.get(p), root: p.path, cwd: wt?.path ?? p.path, worktree: !!wt, ...(p.host ? { host: p.host } : {}), ...(wt?.owner ? { owner: wt.owner } : {}) };
  };
  const folderSessions = folderSharing(agent, sharedProjects);
  registerChangesRoutes({ sessionRoute, json, log, agent, codedError, projects, backends, hostLive: (h) => ssh.transport.live(h), folderOf, folderSessions }); // the Changes view (Stage 5.7s12: src/features/changes.ts)
  registerCommitRoutes({ sessionRoute, json, log, agent, codedError, projects, folderOf, folderSessions, dataDir: paths.data }); // the Changes view's commit (Stage 9.9e, D474-D476: src/features/commit.ts)
  registerChangeCommentRoutes({ sessionRoute, json, log, agent, registerState: sessionState.register, refreshState }); // the Changes view's line comments (Stage 9.9g, D479-D480: src/features/change-comments.ts)
  // Earlier items than the state holds (agent.ts historyItems): ?before=<entryId> (items of older entries; omitted:
  // from the newest), ?limit= (1..400, default 200). {items, hasMore}, masked and clipped like the state.
  sessionRoute("history", {}, async ({ req, url, conv }) => {
    if (req.method !== "GET") return;
    const b = url.searchParams.get("before"), l = url.searchParams.get("limit");
    if (b !== null && !/^[1-9]\d{0,14}$/.test(b)) return json(...refusalReply(refuse(Refusal, "bad_before", "invalid before", { status: 400 }), "none"));
    if (l !== null && !(/^\d{1,3}$/.test(l) && Number(l) >= 1 && Number(l) <= MAX_HISTORY_LIMIT)) return json(...refusalReply(refuse(Refusal, "bad_limit", "invalid limit", { status: 400 }), "none"));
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
    if (!q || q.length > MAX_SEARCH_QUERY) return json(...refusalReply(refuse(Refusal, "bad_find_query", "invalid query", { status: 400, params: { max: MAX_SEARCH_QUERY } }), "none"));
    try { return json(200, await searchSession(agent, conv, q)); } catch (e) {
      if (e instanceof SessionGone) return gone();
      throw e;
    }
  });
  // The whole output of a clipped tool card (agent.ts toolResultText): {entryId, toolCallId, text, truncated}, masked,
  // at most 1 MiB. 404 for an id that is not one of this session's tool results. (RV6 #2) ?call=<id>: that call's whole
  // arguments in the answer `entryId` ({entryId, args}, transcript.ts toolCallArgs; a card whose arguments the state cut).
  sessionRoute("entry", { sub: ID_SUB, subRequired: true }, async ({ req, conv, sub }) => {
    if (req.method !== "GET") return;
    const call = new URL(req.url).searchParams.get("call");
    const r = call !== null ? await toolCallArgs(conv, Number(sub), call) : await toolResultText(conv, Number(sub));
    if (!r) return json(404, { error: call !== null ? "no such tool call" : "no such tool result" });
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
        const close = (ev: string | null = "logout") => {
          if (closed) return;
          closed = true;
          clearInterval(ping);
          streams.delete(entry);
          detach?.();
          if (ev !== null) try { controller.enqueue(enc.encode(`event: ${ev}\ndata: {}\n\n`)); } catch {}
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
        entry.notify!(JSON.stringify(maskDeep(agent.activity.snapshot()))); // what the list may have missed while this stream was down
        if (req.signal.aborted) close();
      },
      cancel() { cleanup?.(); },
    });
    return new Response(stream, { headers: { ...SECURITY_HEADERS, "content-type": "text/event-stream; charset=utf-8", "cache-control": "private, no-store, no-transform", "x-accel-buffering": "no" } });
  });
  registerMessageRoutes({ sessionRoute, json, log, agent, codedError, modelGate, uploadsFor, expandFor, pipRoutes, callableAgents: (conv) => callableDefs({ agent, defs: agentDefs, extensions }, conv), readBody, MAX_REQUEST_BODY, preparing: (id) => prepares.has(id) }); // a person's message (Stage 5.7s15: src/features/messages.ts)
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
    if (badRequestId(rid)) return json(...refusalReply(refuse(Refusal, "bad_request_id", "invalid requestId", { status: 400 }), "none"));
    try {
      const g = await modelGate(conv);
      if (g.refuse) return g.refuse;
      const r = await continueSession(agent, conv, rid);
      log(`session ${id}: its failed run continues`);
      return json(202, r);
    } catch (e) {
      if (e instanceof ContinueRefused) return json(...refusalReply(e, "none"));
      if (e instanceof SendRefused) return json(...refusalReply(e, "message"));
      if (e instanceof SessionGone) return gone();
      throw e;
    }
  });
  registerQueueRoutes({ sessionRoute, json, log, agent }); // withdraw, move and edit queued messages (Stage 5.7s9: src/features/queue.ts)
  registerContextOpsRoutes({ sessionRoute, json, log, agent, modelGate }); // compact, reset, instructions (Stage 5.7s10: src/features/context-ops.ts)
  // in /state; worktreePending while it is being made (Stage 6.8j) — (Stage 10.6au) the whole make, its branch's name and
  // setup command too (attached already: piayn/<id> is not its last word; event: worktree says how it ended)
  sessionState.register("worktree", { order: 20, load: async (conv) => { const id = String(conv.id), step = worktreeSteps.get(id); return { ...worktreeField(prepares.has(id) ? { worktreePending: true } : { worktree: await sessionWorktree(agent, conv) }), ...(step ? { worktreeStep: step } : {}) }; } });
  registerWorktreeRoutes({ sessionRoute, json, log, agent, codedError, projects, backends, quiet: quietBackend, registerState: sessionState.register, refreshState }); // remove the session's worktree (Stage 5.7s11: src/features/worktree.ts); a gone one's state, remake and detach (Stage 11.9w)
  // The branch picker (Stage 3.1e, src/features/branches.ts): GET / POST /api/sessions/<id>/branches in the session's
  // folder (its worktree, else the project root); a switch drops the project's cached heads (headsChanged).
  registerBranchRoutes({ sessionRoute, json, log, agent, codedError, projects, headsChanged, sharedProjects, folderOf });
  registerForkRoutes({ sessionRoute, json, log, agent, codedError, modelGate, projects, backends, quietBackend, directory, expandFor, uploadsFor, closeStreamsOf, MAX_REQUEST_BODY }); // fork and resend (Stage 5.7s14: src/features/fork.ts)
  // Plan mode, the "done when" goal and scheduled messages: src/features/{plan,goals,schedules}.ts (Stage 3.0m).
  registerPlanRoutes({ sessionRoute, json, log, agent, modelGate, registerState: sessionState.register, refreshState, extensions });
  registerGoalRoutes({ sessionRoute, json, log, agent, registerState: sessionState.register, refreshState });
  registerProgressRoutes({ sessionRoute, json, log, agent, registerState: sessionState.register, refreshState }); // plan progress (Stage 5.2d, D274)
  registerFeedbackRoutes({ sessionRoute, json, log, agent, registerState: sessionState.register, refreshState }); // a person's Work map feedback (Stage 12.2d, D623)
  registerHeldRoutes({ sessionRoute, json, log, agent, registerState: sessionState.register, refreshState, modelGate, maxQueued: MAX_QUEUED }); // what a person's Stop held (Stage 5.0d)
  registerScheduleRoutes({ sessionRoute, json, log, agent, registerState: sessionState.register, refreshState });
  registerPrWatchRoutes({ sessionRoute, json, log, agent, extensions, folderOf, registerState: sessionState.register, refreshState }); // PR watch (Stage 3.3j)
  registerPrCommentRoutes({ sessionRoute, json, log, agent, extensions, folderOf, projects, dataDir: paths.data, registerState: sessionState.register, refreshState }); // PR comment (Stage 3.5b)
  const push = registerPushRoutes({ sessionRoute, json, log, agent, extensions, folderOf, projects, gh: ghRunners, paths: { root: paths.root, data: paths.data, run: paths.run } }); // push a session's branch to GitHub (Stage 3.5e, D116)
  registerPrCreateRoutes({ sessionRoute, json, log, agent, codedError, extensions, folderOf, projects, dataDir: paths.data, gh: ghRunners, push }); // a pull request from a pushed branch (Stage 9.9f, D477-D478)
  registerShellRoutes({ sessionRoute, json, log, agent, projects, backends, registerState: sessionState.register, refreshState, track: worktreeTrack }); // "!cmd" (Stage 3.1c)
  registerBackgroundRoutes({ route, sessionRoute, json, log, tasks: background.tasks, registerState: sessionState.register, refreshState, notify: (d, ev) => { for (const st of streams) st.notify?.(d, ev); }, notifySession: (sid, d, ev) => { for (const st of streams) if (st.sessionId !== undefined && String(Number(st.sessionId)) === sid) st.notify?.(d, ev); } }); // background tasks (Stage 3.9v, D180)
  registerAntigravityRoutes({ route, sessionRoute, json, log, agent, svc: antigravity.svc, extensions, registerState: sessionState.register, refreshState }); // Antigravity runs, their approval and cards (Stage 9.5j, D451)
  registerSessionTagRoutes({ sessionRoute, json, log, agent, extensions, notify: (d, ev) => { for (const st of streams) st.notify?.(d, ev); } }); // session tags (Stage 3.8h, D151)
  registerSeenRoutes({ sessionRoute, json, agent }); // seen marks shared between devices, in the `sessions` event (Stage 10.9j, D546)
  registerDesignRoutes({ sessionRoute, json, log, codedError, store: designs, checker: designCheck, extensions, registerState: sessionState.register, archifyFolder: (cid) => archify.folderOf(cid), archifyJail: (cid) => archify.jail(cid), viewTarget: async (conv) => { const p = projects.resolveFor({ conversationId: conv.id, projectId: (await sessionProject(agent, conv)) || null }); return { runner: backends.get(p), root: p.path, cwd: await sessionFolder(agent, conv, p.path, remotePaths(p)) }; } }); // design mode (Stage 4.0a, D189)
  registerContextUsageRoutes({ sessionRoute, json, agent }); // the meter's context detail (Stage 3.9i, D171)
  registerFastRoutes({ sessionRoute, json, log, agent }); // a session's Fast / Ultra Fast (Stage 10.4s, D505)
  registerAskRoutes({ sessionRoute, json, log, agent, extensions, registerState: sessionState.register, refreshState }); // the Ask card (Stage 4.1d, D192)
  failuresAgain = registerPriority({ agent, log }); // the list rows' failed runs and failed subagents (Stage 4.1e, D193)
  registerRunningRoutes({ route, json, agent, folderOf: shownFolder }); // GET /api/running: the Running now board (Stage 4.5a, D208)
  registerStallWatch({ agent, log, stall }); // a linked session at work with no progress: its parent told once (Stage 5.0g, D265)
  registerStranded({ agent, log }); // followed messages left queued in a session gone idle, taken back (Stage 6.1m, D343)
  registerLimitRoutes({ route, sessionRoute, json, log, agent, limits, registerState: sessionState.register, refreshState, notify: (d, ev) => { for (const st of streams) st.notify?.(d, ev); } }); // waiting out provider limits (Stage 3.9u, D179)
  registerSkillRoutes({ route, json, log, modes: skillModes, projects, skillsOf: async (p) => (p.host ? (sshRemote ? sshRemote.prompt(p).commands(p.path, p.path) : commands.findGlobal(p.id)) : commands.find(p.path, p.path, undefined, p.id)), own: () => commands.findGlobal(undefined, false), notify: (d, ev) => { for (const st of streams) st.notify?.(d, ev); } }); // the skills' list and load modes, event: skills (Stage 11.1b, D558, D559)
  registerSystemFileRoutes({ route, json, log, projects, files: systemFiles, enabled: () => extensions.isEnabled(SYSTEM_FILES_EXTENSION), remote: (p) => sshRemote?.prompt(p).system(p.path), remoteFile: (p, k) => sshRemote?.systemFile(p, k), notify: (d, ev) => { for (const st of streams) st.notify?.(d, ev); } }); // the SYSTEM.md / APPEND_SYSTEM.md in use (Stage 11.1l, D564), edited from the web (Stage 12.5h, D646; an SSH project's on its host, 12.5i, D647), event: system-files (Stage 12.5j)
  registerAgentDefRoutes({ route, sessionRoute, json, log, codedError, agent, defs: agentDefs, projects, extensions, globalWhere: (() => { const h = process.env.HOME || ""; return h && (paths.root === h || paths.root.startsWith(`${h}/`)) ? `~${paths.root.slice(h.length)}/agents` : join(paths.root, "agents"); })(), notify: (d, ev) => { for (const st of streams) st.notify?.(d, ev); } }); // Settings > Agent definitions, the @ list (Stage 3.9l, D174)
  subagentsChanged = registerSubagentRoutes({ log, agent, closeStreamsOf, refreshState, registerState: sessionState.register }).changed; // subagents (Stage 3.2h)
  workflowsChanged = registerWorkflowRoutes({ sessionRoute, json, log, agent, closeStreamsOf, refreshState, registerState: sessionState.register }).changed; // workflows' state, a person's retry and cancel (Stage 5.2h, D276)
  registerWorkDetailRoutes({ sessionRoute, json, agent }); // the Work map's card detail (Stage 12.2c, D622)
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
        if (typeof body?.title !== "string") return json(...refusalReply(refuse(Refusal, "title_required", "title is required", { status: 400 }), "none"));
        return json(200, { ok: true, session: await renameSession(conv, body.title, agent) });
      }
      if (verb === "archive") {
        if (typeof body?.archived !== "boolean") return json(400, { error: "archived must be true or false" });
        return json(200, { ok: true, session: await archiveSession(conv, body.archived, agent) });
      }
      // delete: hidden for good (tombstone) and stopped (queued messages withdrawn); open streams get `event: gone`;
      // then its worktree folder goes (the branch stays). (Stage 11.2c, D567) {members: true}: a lead's team members
      // outside its worktree go with it too (none: they stay, as before)
      if (body?.members !== undefined && typeof body.members !== "boolean") return json(...refusalReply(refuse(Refusal, "bad_delete", "members must be true or false", { status: 400 }), "none"));
      await deleteWhole(conv, id, { members: body?.members === true });
      return json(200, { ok: true });
    } catch (e) {
      if (e instanceof TitleInvalid) return json(...refusalReply(e));
      if (e instanceof SessionGone) return gone();
      throw e;
    }
  });

  const server = early.server;
  // Stops what serve() started, in order (shutdown()).
  const teardown = async () => {
    clearInterval(pruneTimer);
    clearInterval(revalidateTimer);
    agent.activity.close();
    drain.close();
    offAuth();
    authWatch?.close();
    hostKeys?.close();
    flows.close();
    agent.closeGoals(); // (a goal check the runners' stop kills is cut off: agent.ts GoalCheckTask)
    agent.closeTitles(); // (a title request still out is dropped; the session keeps its first-message title)
    agent.closeProgress(); // (Stage 5.2d) no new progress job; one under way is waited for below
    webhooks.store.close(); // (Stage 13.3h) the refused posts' counts not written yet
    await lsp.close().catch(() => {}); // (Stage 3.9p) every language server asked to shut down, at most 3 s
    await webRenderer.renderer.close().catch(() => {}); // (Stage 12.5c) renderings and canaries under way: their groups killed, their run folders removed
    await background.close(); // (Stage 3.9v) running background tasks marked lost: the runners' stop below ends them (Stage 9.5i: a kind's with interruptMs get SIGINT first, at most 3 s)
    await mcp.close().catch(() => {}); // (Stage 3.7b) every MCP instance stopped, the config watch closed
    await ssh.close().catch(() => {}); // (Stage 3.9c) every SSH master stopped
    prices.close();
    update.close(); // (Stage 10.9o) no look after this; a check under way is cut off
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
    // (Stage 10.5p) the projects' commands end after the harness has closed: a bash call the close cut off stays pending
    // and reads "interrupted" at the next start (pi-durable: a close is not a result). Killed before it, the call's exit 137
    // was its result whenever the harness committed it before the process exited — 7 of 12 times with the server on a
    // busy core (tests/service-stop.test.ts "the server's own SIGTERM").
    await runners.stop().catch(() => {}); // (Stage 10.5l: its reap off the event loop, waited for before the lifeline's bye)
    lifeline.stop(); // (Stage 10.5b) "bye": the runners' stop has reaped (a server killed now is the next start's)
    // (Stage 11.9m, D595) the port answered "piayn is restarting" all through the stop (shutdown: early.stopping()); it
    // closes last, and before the lock is let go: the next server takes the lock, then listens (a listener of this one
    // still there would be its exit 4). (Tests only) held here until PIAYN_STUB_STOP_GATE's file is there (at most 60 s).
    const gate = stubEnv("PIAYN_STUB_STOP_GATE");
    for (let i = 0; gate && i < 3000 && !existsSync(gate); i++) await Bun.sleep(20);
    server.stop(true);
    lock.release();
  };
  // (Stage 11.9l, tests only) the start held here, its port answering "starting", until PIAYN_STUB_READY_GATE's file is there (at most 60 s)
  const gate = stubEnv("PIAYN_STUB_READY_GATE");
  for (let i = 0; gate && i < 3000 && !existsSync(gate); i++) await Bun.sleep(20);
  // (Stage 11.9l, D595) the port bin/piayn.ts opened (src/early-listen.ts: hostname, port, idleTimeout 60, the largest
  // body any route takes — one upload, MAX_UPLOAD_BODY; every route still enforces its own cap) gets this handler now
  const startingAnswers = early.adopt({
    // (Stage 11.9k, D594) every answer passes src/api-gzip.ts: JSON GET answers and SSE streams gzipped for the page's own requests
    fetch: withGzip(async (req, srv) => {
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
      if (len > cap) return json(...refusalReply(refuse(Refusal, req.method === "POST" && MESSAGES_POST.test(url.pathname) ? "message_too_large" : "too_large", "request too large", { status: 413 }), "none"));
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
        if (len > max) return { error: json(...refusalReply(refuse(Refusal, "too_large", "request too large", { status: 413 }), "none")) };
        const raw = await readBody(req, max);
        if (raw === undefined) return { error: json(...refusalReply(refuse(Refusal, "too_large", "request too large", { status: 413 }), "none")) };
        try { return { body: JSON.parse(raw || "{}") }; } catch { return { error: json(...refusalReply(refuse(Refusal, "bad_json_body", "invalid JSON", { status: 400 }), "none")) }; }
      };

      if (url.pathname === "/api/logout" && req.method === "POST") {
        auth.endSession(cookieOf(req));
        return json(200, { ok: true }, { "set-cookie": `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0` });
      }
      // The global routes (routeTable, registered above Bun.serve: src/features/{about,debug,providers,projects,settings,...}.ts).
      const global = findRoute(url.pathname);
      if (global) return global({ req, url, smallJson, peer: ip, srv });
      // ?archived=1: archived sessions only; anything else: active only. ?project=<id>: that project's only. Deleted
      // sessions are never listed. Every row carries projectId (the legacy project for sessions of the old default project; "" when
      // a session belongs to no project). busy: true while a session works, endedAt: when its last run ended (this
      // process's clock; activity.ts); now: the server's clock, which the browser's seen marks compare against.
      if (url.pathname === "/api/sessions" && req.method === "GET") {
        const pid = url.searchParams.get("project");
        if (pid !== null && (!PROJECT_ID.test(pid) || !projects.get(pid))) return json(...refusalReply(refuse(Refusal, "no_such_project", "no such project", { status: 404 }), "none"));
        // ?all=1: subagents too (Stage 3.2h; left out by default: their parent shows them)
        const page = await listSessionPage(agent, { archived: url.searchParams.get("archived") === "1", all: url.searchParams.get("all") === "1", ...(pid !== null ? { projectId: pid } : {}) });
        // (Stage 10.6au) a row whose worktree is still being made says so, not the branch it attached first (as /state)
        const rows = page.rows.map((r) => (prepares.has(r.id) && r.worktree ? (({ worktree: _, ...rest }) => ({ ...rest, worktreePending: true as const }))(r) : r));
        return json(200, { sessions: rows, more: page.more, now: Date.now() }); // (more: Stage 5.0b)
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
            const close = (ev: string | null = "logout") => {
              if (closed) return;
              closed = true;
              clearInterval(ping);
              streams.delete(entry);
              if (ev !== null) try { controller.enqueue(enc.encode(`event: ${ev}\ndata: {}\n\n`)); } catch {}
              try { controller.close(); } catch {}
            };
            cleanup = close;
            req.signal.addEventListener("abort", () => close(), { once: true });
            streams.add(entry);
            const pingNow = (first = false) => { try { controller.enqueue(enc.encode(first ? SSE_FIRST : SSE_PING)); } catch { close(); } };
            pingNow(true); // (Stage 6.0f) at once, then every period: the page sees it (public/lib.d/stream-watch.js); (7.9i) the first with the reconnection time
            entry.notify!(JSON.stringify(maskDeep(agent.activity.snapshot())));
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
      // (Stage 10.3a, D484, D485) worktree left out: the project's env (its worktree settings). With a worktree: base
      // ("head" | "default" | {ref: "refs/heads/<b>" | "refs/remotes/<r>/<b>"}), fetch, carry over the project's
      // settings (newSession; 400 bad_worktree {reason}, 400 worktree_unavailable {reason: no_such_base}); the answer's
      // worktree.base (a ref base's short name) and fetched {failed} (made from the last fetched ref). (Stage 10.3b)
      // copy: true / false over the project's ignored-file copy (400 bad_worktree {reason: bad_copy}; the answer's
      // copied {count, skipped, more?, failed?}); branch: the new branch's name (400 bad_branch, 409 branch_exists; one
      // git then refuses keeps piayn/<id>: branchKept). setup: 400 unsupported_option {option} until it acts.
      if (url.pathname === "/api/sessions" && req.method === "POST") {
        const { body, error } = await smallJson(2048);
        if (error) return error;
        const obj = body && typeof body === "object" && !Array.isArray(body) ? body : {};
        const raw = obj.projectId;
        if (typeof raw !== "string" || raw === "") return json(...refusalReply(refuse(Refusal, "project_required", "choose a project for the new session (projectId)", { status: 400 }), "none"));
        if (obj.worktree !== undefined && typeof obj.worktree !== "boolean") return json(...refusalReply(refuse(Refusal, "bad_worktree", "worktree must be true or false", { status: 400 }), "none"));
        if (obj.background !== undefined && typeof obj.background !== "boolean") return json(...refusalReply(refuse(Refusal, "bad_worktree", "background must be true or false", { status: 400 }), "none"));
        const bw = (reason: string, error: string) => json(...refusalReply(refuse(Refusal, "bad_worktree", error, { status: 400, params: { reason } }), "none"));
        const b = obj.base;
        const base: WorktreeBase | undefined = b === undefined ? undefined : b === "head" || b === "default" ? { kind: b }
          : b && typeof b === "object" && !Array.isArray(b) && Object.keys(b).length === 1 && refShape(b.ref) ? { kind: "ref", ref: b.ref } : undefined;
        if (b !== undefined && !base) return bw("bad_base", 'base must be "head", "default" or {ref: "refs/heads/<b>" | "refs/remotes/<r>/<b>"}');
        if (obj.fetch !== undefined && typeof obj.fetch !== "boolean") return bw("bad_fetch", "fetch must be true or false");
        if (obj.carry !== undefined && typeof obj.carry !== "boolean") return bw("bad_carry", "carry must be true or false");
        if (obj.copy !== undefined && typeof obj.copy !== "boolean") return bw("bad_copy", "copy must be true or false");
        // (Stage 10.3b, D487) setup: on / off only; the command's text is the project's settings', never a request's
        if (obj.setup !== undefined && typeof obj.setup !== "boolean") return bw("bad_setup", "setup must be true or false (the command itself is set in the project's worktree settings)");
        if (obj.branch !== undefined && (typeof obj.branch !== "string" || obj.branch.length > 200)) return json(...refusalReply(refuse(Refusal, "bad_branch", "that is not a valid branch name", { status: 400 }), "none"));
        const pid = raw;
        await projects.freshen(); // (Stage 3.9o)
        await projects.retry(pid); // (Stage 10.6ao: a person's new session dials a failed host again, its backoff no bar)
        try {
          // git worktree add, stash and the copy may each take up to 2 min on a large checkout: no idle timeout (a
          // client cut off at 60 s would retry and make a second session and branch)
          if (obj.worktree !== false) srv.timeout(req, 0);
          const { conv, made, preparing } = await newSession(pid, { worktree: obj.worktree, background: obj.background === true, base, fetch: obj.fetch, carry: obj.carry, copy: obj.copy, branch: obj.branch, setup: obj.setup });
          const sid = String(conv.id);
          if (preparing) return json(201, { id: sid, projectId: pid, worktreePending: true });
          if (!made) return json(201, { id: sid, projectId: pid });
          return json(201, { id: sid, projectId: pid, worktree: { branch: maskAll(made.worktree.branch), ...(made.base ? { base: maskAll(made.base) } : {}) }, ...(made.fetched ? { fetched: made.fetched } : {}), ...(made.copied ? { copied: made.copied } : {}), ...(made.branchKept ? { branchKept: made.branchKept } : {}), ...(made.setup ? { setup: made.setup } : {}), ...(made.skipped.length ? { skipped: maskDeep(made.skipped.slice(0, 50)) } : {}) });
        } catch (e) { return codedError(e); }
      }
      // Uploads (src/upload.ts): POST /api/sessions/:id/uploads {name, data(base64)} stores a new file in
      // <project>/.piayn/uploads/<id>/; GET /api/sessions/:id/uploads/<name> serves a stored IMAGE (thumbnails). Matched before
      // the generic route below; behind the Host, peer, Origin, 415 and auth checks like every /api route.
      const up = /^\/api\/sessions\/(\d+)\/uploads(?:\/([A-Za-z0-9][A-Za-z0-9._-]{0,99}))?$/.exec(url.pathname);
      if (up) {
        const conv = await getSession(agent, up[1], true); // (Stage 13.3g: a read error is a 500 here too, 13.2w)
        if (!conv) return json(404, { error: "no such session" });
        let uploads: Uploads;
        try { uploads = await uploadsFor(conv); } catch (e) { return codedError(e); }
        if (up[2] === undefined && req.method === "POST") {
          if (uploadsInFlight >= UPLOAD_CONCURRENCY) return json(...refusalReply(refuse(Refusal, "busy", "too many uploads in progress", { status: 429 }), "none"));
          uploadsInFlight++;
          try {
            const raw = await readBody(req, MAX_UPLOAD_BODY);
            if (raw === undefined) return json(...refusalReply(refuse(Refusal, "too_large", "upload too large", { status: 413 }), "none"));
            let body: any;
            try { body = JSON.parse(raw); } catch { return json(...refusalReply(refuse(Refusal, "bad_data", "invalid JSON", { status: 400 }), "none")); }
            if (typeof body?.name !== "string" || body.name.length > 1024 || typeof body?.data !== "string") return json(...refusalReply(refuse(Refusal, "bad_data", "name and data (base64) are required", { status: 400 }), "none"));
            if (body.data.length > Math.ceil(UPLOAD_MAX_BYTES / 3) * 4) return json(...refusalReply(refuse(Refusal, "too_large", "file too large (max 10 MiB)", { status: 413 }), "none"));
            // strict base64 (Buffer.from would silently skip anything else); one linear regex
            if (body.data.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(body.data)) return json(...refusalReply(refuse(Refusal, "bad_data", "data is not base64", { status: 400 }), "none"));
            const bytes = new Uint8Array(Buffer.from(body.data, "base64"));
            const saved = await uploads.save(up[1], body.name, bytes);
            log(`upload in session ${up[1]}: ${saved.path} (${saved.size} bytes, ${saved.mime})`);
            // (Stage 4.6b, D213) an image is made ready for the model of the session's next message while the person
            // still writes (in the background; src/model-images.ts): the send then finds it made
            if (saved.image) void modelGate(conv).then((g) => imageInput(agent, conv, g.next)).then((m) => uploads.prepareAhead(up[1], saved, bytes, m)).catch(() => {});
            return json(201, saved);
          } catch (e) {
            if (e instanceof UploadError) return json(...refusalReply(e, "none"));
            throw e;
          } finally { uploadsInFlight--; }
        }
        if (up[2] === undefined && req.method === "GET") {
          // (Stage 4.6b, D213) ?names=a.png,b.txt (at most 10): which of a composer's kept attachments are still stored
          // files here -> {files: [{name, size}]} (a reload puts back only those)
          const names = (url.searchParams.get("names") ?? "").split(",").filter(Boolean);
          try { return json(200, { files: await uploads.present(up[1], names) }); }
          catch (e) { if (e instanceof UploadError) return json(...refusalReply(e, "none")); throw e; }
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
        const conv = await getSession(agent, ti[1], true); // (Stage 13.3g)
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
      // (Stage 13.2w) a read error is a 500, not "no such session": a tab believes that one and says the session was deleted
      const conv = await getSession(agent, m[1], true);
      if (!conv) return json(404, { error: "no such session" });
      await projects.freshen(); // (Stage 3.9o: a remote folder made again is usable from this request; at once when none is marked)
      const id = m[1];
      const gone = () => json(404, { error: "no such session" }); // deleted between getSession and the action (SessionGone)
      const res = await route.handle({ req, srv, url, len, smallJson, isValid, conv, id, verb: m[2], sub, gone });
      if (res) return res;
      return json(405, { error: "method not allowed" });
    }),
    error(e) {
      log("request error:", String((e as any)?.message ?? e));
      return new Response(JSON.stringify({ error: "internal error" }), { status: 500, headers: { "content-type": "application/json", "cache-control": "private, no-store" } });
    },
  });
  if (startingAnswers) log(`answered ${startingAnswers} request(s) while starting`);
  clock.mark("routes");
  let closing = false;
  const shutdown = async (sig: string, code = 0) => {
    if (closing) return;
    closing = true;
    // (Stage 11.9m, D595) first: every new request is answered "piayn is restarting" (src/early-listen.ts), and the open
    // event streams end with no event (not "logout": the page would show the login form) — a tab tries again in a
    // second (SSE_RETRY_MS) and meets that answer until the next server is ready
    early.stopping();
    for (const st of [...streams]) st.close(null);
    log(`${sig}: shutting down`);
    // (Stage 6.0c, D330) the supervisor hears the code first: a teardown or an exit that hangs is killed after its stop
    // watch and still restarts (75) or stops (0)
    if (supervised) await announceStopping(code);
    await teardown();
    process.exit(code);
  };
  // (Stage 10.9v) before the address line: whoever reads it (a terminal's Ctrl+C, the supervisor, a test) may signal at
  // once, and a signal between the line and its handler ended the process by the default action — no shutdown line,
  // no teardown (a busy core can pause a process right after its write). The handlers run after this synchronous
  // stretch, so prices / update / spend below have started by then.
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGHUP", () => void shutdown("SIGHUP")); // the terminal closed (Bun's default would end it mid-write)
  if (supervised) {
    // SIGUSR2: a restart from outside (the supervisor passes its own SIGUSR2 on). The IPC channel's end (the supervisor
    // was killed) stops this process instead of orphaning it.
    process.on("SIGUSR2", () => void shutdown("SIGUSR2", RESTART_CODE));
    process.on("disconnect", () => void shutdown("supervisor gone"));
  }
  const ver = versionInfo();
  log(`piayn listening on ${originFor("http", opts.host, opts.port)} (version ${ver.version}${ver.commit ? ` ${ver.commit}` : ""}, auth ${authMode}, model ${(() => { const r = agent.modelRef(); return r ? `${r.provider}/${r.modelId}` : "(provider not configured)"; })()}, thinking ${agent.thinkingLevel}, bun ${Bun.version}, execPath ${process.execPath})`);
  // (Stage 10.9v, tests only) the process paused right after its address line went out, as a busy core can (the
  // signal handlers must already be there: tests/supervise.test.ts "Ctrl+C in a terminal")
  if (opts.stub && Number(process.env.PIAYN_STUB_LISTEN_HOLD_MS) > 0) Bun.sleepSync(Number(process.env.PIAYN_STUB_LISTEN_HOLD_MS));
  log(clock.line());

  prices.start(); // (Stage 3.4f) a first fetch in the background when the table is missing or a day old, then hourly looks
  update.start(); // (Stage 10.9o, D548) the first update look a minute after listen, then hourly (a check when the last is a day old)
  void spend.start(); // (Stage 3.4g) read the spend doc and book what the ledger missed, in the background
  if (supervised) process.send!({ type: "ready" }); // tells the supervisor this start worked
  return server;
}
