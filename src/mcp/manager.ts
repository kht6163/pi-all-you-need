/**
 * The MCP manager (Stage 3.7b skeleton, Stage 3.7c lifecycle; docs/mcp-design.md §3.1, §3.4-§3.6): the transport kind
 * registry, the instances (one per server id: a global server's one shared process, a project server's one), the
 * config gate in front of every start and call, and the runtime rules. Its switch `mcp` (Settings > Extensions, order
 * 47, off by default) is registered here, at the module's top level.
 *
 * What runs where:
 * - Transport kinds ("stdio" Stage 3.7c src/mcp/stdio.ts, "http" Stage 3.7e) register with registerTransport(kind,
 *   factory) at the top level of their own module; src/mcp/transports.ts imports those modules (one line each) and is
 *   itself loaded with a dynamic import() on the first start, with the SDK (a failed load: mcp_sdk_missing). Nothing
 *   loads the SDK at boot. A kind nobody registered answers 409 mcp_transport_missing.
 * - Every start and every call checks the config first (configStatus: the switch, the server's own switch, the files,
 *   configChanged, secrets, the approval, the host guards, the command, the install pin) and refuses with the state's
 *   code; a refused server's running instance is stopped at once (a project that now holds what MCP depends on, a
 *   revoked approval). The stdio transport checks the guards once more right before its spawn, a call once more after
 *   it got its slot.
 * - Lifecycle (Stage 3.7c, §3.6): lazy start (the first call, Test or Start; nothing at boot; Stage 3.7u: autoList, one
 *   start to list the tools when a person turns a server on, approves it or its install ends; Stage 3.7z: also a global
 *   server turned on in a project, and the switch turned on for each server never listed), concurrent starts of one
 *   id share one start, at most 16 calls in flight per instance (the rest wait), at most 8 instances running (a full
 *   table stops the least recently used idle one, else waits 30 s, then mcp_too_many_running), idle stop after
 *   idleMin, a crash backs off (nextMcpStep: 1, 2, 4 ... 60 s; 5 exits before initialize in a row or 8 crashes in 10
 *   minutes: broken until a person starts it or the config changes), calls in flight at a crash fail with mcp_exited,
 *   an instance running an older config is `stale` and replaced at its next idle use. (Stage 3.7j) The client's onerror
 *   keeps a ready instance's last code as its error (a repeat of the same code is not news; at most one change a second
 *   from it; cleared by the next call or tools/list that works); its onclose without a stop (http: past the
 *   reconnection budget; stdio: closed outside its exit path) makes the row "error" with that code and `closed` (the
 *   prompt does not call the server unavailable), and the next use connects again (§4.5: no backoff). A failed session
 *   renewal does not close: the row stays ready and the next request renews.
 * - The host guard (§3.5): guard(server), the argument guard (src/mcp/host.ts unsafeArg; Stage 6.5k, D354: the
 *   unsafe-project guard and unsafe() are gone); the command kind's pin (taken by statusOf at the approval, checked by
 *   installStatus);
 *   reapLeftovers() at boot sweeps the runs earlier processes left (src/mcp/procs.ts).
 * - The tools cache mcp/pkgs/<id>/tools.json (Stage 3.7f, src/mcp/tool-cache.ts): recorded after a start's tools/list,
 *   Test and a list_changed refresh.
 * - Installs (Stage 3.7d, src/mcp/install.ts): install(id) starts the job of an approved npm / pypi / docker server in
 *   needs_install (one at a time server-wide, 409 mcp_installing; the gate again before every spawn), the route answers
 *   202 and the job's state shows as a pseudo-instance ("installing", then "install_failed") and in installView /
 *   installs(); a stop of the server or its project (the switch off, a revoke, its own switch off) cancels the job, and
 *   a watch checks the gate at every change of the store (a revoke, a disable, an edit, a change seen on disk: at once,
 *   Stage 10.6av) and every second while a step runs (a refusal cancels it); check(id) (switch on) looks the
 *   newest version up in the registry; installStatus checks the pin; a finished job tells onConfigChange (the agent's
 *   tools follow the new state); an update's old folder goes once no instance runs it. reapLeftovers also removes
 *   leftover containers (install.ts reapContainers; a docker start waits for it). (Stage 7.7e, D407) A docker server of
 *   an SSH host is installed on its host the same way (src/mcp/remote-docker.ts installRemoteDocker, by the host's side
 *   a person's start gets: Attached.hosts.side); its image pin is install.json's `docker` (remote-env.ts remoteImageOf).
 * The store (src/mcp/store.ts McpStore) is attached by src/features/mcp.ts (the routes own every write); the manager
 * only reads it. Nothing here imports src/server.ts or src/agent.ts.
 */
import type { Client, Transport } from "@modelcontextprotocol/client";
import type { McpHost } from "../ssh/remote.ts";
import { mkdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { registerExtension } from "../features/extensions.ts";
import type { GuardedProject } from "../github.ts";
import { rotatingLog } from "../logfile.ts";
import { errLine, maskClip } from "../mask.ts";
import { Semaphore } from "../semaphore.ts";
import { commandMoved, configStatus, effectiveServers, isApproved, launchHash, MCP_TEST_TIMEOUT_MS, npmSpecOf, packagePinned, resolveRuntime, runtimesNow, statusRefusal, McpRefused, type SecretRow } from "./config.ts";
import { refuse } from "../refusal.ts";
import type { McpStore } from "./store.ts";
import { commandPin, commandPinned, mcpPaths, projectsFromFile, readInstall, unsafeArg, type McpPaths } from "./host.ts";
import { homeTagOf, INSTALL_OUTPUT_BYTES, INSTALL_TAIL_BYTES, installPackage, isPackageKind, latestVersion, packageKeyed, packagePin, pruneInstalls, pruneNpx, reapContainers, runtimesOf, runtimeUsable, specHash } from "./install.ts";
import { reapRuns } from "./procs.ts";
import { installRemoteDocker, remoteImageOf } from "./remote-docker.ts";
import { createToolCache } from "./tool-cache.ts"; // the tools cache (Stage 3.7f)
import { matchesTool, type McpEffectiveServer } from "./tools.ts";
import {
  MCP_ERRORS, MCP_ID, MCP_LIMITS, MCP_MODERN, MCP_REMOTE_STDIO_OS, type LaunchSpec, type McpConfigStatus, type McpErrorCode, type McpInstanceState, type McpInstanceView, type McpOrigin, type McpServer,
  type McpTestResult, type McpToolsView, type McpToolView, type McpView,
} from "./types.ts";
import { stubEnv } from "../stub-env.ts";

/**
 * The switch (Settings > Extensions): MCP runs nothing while it is off; config can still be edited. (Stage 10.5f, D518)
 * Linux and macOS alike: the host processes are named by pidfiles and a marker the lifeline ends (src/mcp/stdio.ts).
 */
export const MCP_EXTENSION = "mcp";
registerExtension(MCP_EXTENSION, { order: 47, default: false });

/**
 * A transport kind: this computer's "stdio" / "http", and (wave 7.6) a server of an SSH host's "ssh-stdio" / "ssh-http"
 * (kindOf: a server with `remote` never starts on a local kind; without its kind registered: mcp_transport_missing).
 */
export type McpKind = McpServer["transport"] | "ssh-stdio" | "ssh-http";
export const kindOf = (s: Pick<McpServer, "transport" | "remote">): McpKind => (s.remote ? (s.transport === "stdio" ? "ssh-stdio" : "ssh-http") : s.transport);
/** How a host process ended on its own (a stop by the manager is not reported). */
export type StdioExit = { code: number | null; signal: string | number | null; reason?: "mcp_message_too_large" | "mcp_protocol" };
/** What a host transport (stdio, Stage 3.7c) needs from the manager for one instance. */
export type HostContext = {
  /** The server's environment the child's is built from (never passed on as is). */
  env: Record<string, string | undefined>;
  mp: McpPaths;
  /** One stdout message's cap. */
  messageMax: number;
  /** The registered projects' folders (Stage 6.5k, D354: the PATH no longer leaves out the entries one holds). */
  projectPaths(): string[];
  /** The config gate and the guards again (throws the refusal): the transport's start, right before the spawn. */
  recheck(): void;
  /** One masked stderr line (the ring and logs/mcp/<id>.log). */
  stderr(line: string): void;
  /** The process ended on its own (a crash, or killed for a message too large / not JSON-RPC). */
  exited(e: StdioExit): void;
  /** close()'s graces: stdin end, then SIGTERM (teardown: 1 s each). */
  grace(): { stdinMs: number; termMs: number };
  /** Logs a line once per key. */
  once(key: string, line: string): void;
  /** (wave 7.6, D396) A server of an SSH host: its last start found the pinned program (false) or another one (true). */
  notePin?(changed: boolean): void;
};
/** What a transport factory gets: the server as saved, its project (project servers), its secret values, where to keep files. */
export type TransportContext = {
  server: McpServer;
  project: { id: string; path: string } | null;
  secrets: SecretRow;
  paths: ManagerPaths;
  log: (l: string) => void;
  signal?: AbortSignal;
  /** Stage 3.7c: the host side of one instance (the stdio kind). */
  host?: HostContext;
  /**
   * (wave 7.6) A server of an SSH host: its host's side for this instance (Attached.hosts.side, bound to the host and to
   * whether a person started it); none: the SSH side is not there (the ssh switch off).
   */
  ssh?: McpSshSide;
};
/** (wave 7.6) What a transport of a server of an SSH host gets of its host (src/features/mcp.ts makes it). */
export type McpSshSide = {
  /** (Stage 7.6e) the ssh-http kind's: the host's resolve and reach, the master's forward, (7.6i) the helper's relay */
  http?: () => import("./ssh-http.ts").SshHttpDeps;
  /**
   * (Stage 7.6d) the ssh-stdio kind's: the host's MCP side (src/ssh/remote.ts McpHost), interactive when a person
   * started it (Start, Test, Restart: a login question goes to the UI; a tool call or an auto-list does not ask)
   */
  stdio?: () => McpHost;
};
/** Makes the SDK transport of one instance (Stage 3.7c: HostStdioTransport; 3.7e: StreamableHTTPClientTransport + fetch). */
export type TransportFactory = (ctx: TransportContext) => Promise<Transport>;
const kinds = new Map<McpKind, TransportFactory>();
/** Registers a transport kind (a module's top level; throws when the kind is taken). */
export function registerTransport(kind: McpKind, factory: TransportFactory): void {
  if (kinds.has(kind)) throw new Error(`mcp transport ${kind} registered twice`);
  kinds.set(kind, factory);
}

export type InstanceStatus = Omit<McpInstanceView, "project"> & { id: string; project: string | null; tools: number };
export type CachedTools = { tools: unknown[]; at: number; instructions?: string };
/** server.ts passes resolvePaths()'s object: pgids and projectsFile are read from it when there (else derived). */
export type ManagerPaths = { root: string; data: string; run: string; logs: string; pgids?: string; projectsFile?: string };

// ---- crash backoff (§3.6; the shape of src/supervise.ts nextStep)

export const MCP_STABLE_MS = 600_000;
export const MCP_CRASH_WINDOW_MS = 600_000;
export const MCP_BACKOFF_MAX_MS = 60_000;
/** A call waits for a backoff this short (else mcp_backoff {retryInSec}). */
export const MCP_BACKOFF_WAIT_MS = 10_000;
/** (Stage 3.7j) A connection's errors announce a change (event: mcp) at most this often per instance. */
export const CONN_ERROR_NOTICE_MS = 1000;
export type CrashState = { failures: number; beforeInit: number; times: number[] };
export type McpStep = { action: "backoff"; delayMs: number; st: CrashState } | { action: "broken"; st: CrashState };
/**
 * What follows a crash (pure: the tests drive it). Delays 1, 2, 4 ... 60 s (base 1 s); a run of 10 minutes or more
 * starts the count again. Broken (no automatic start until a person starts it or the config changes) after 5 ends
 * before initialize in a row, or 8 crashes within 10 minutes.
 */
export function nextMcpStep(st: CrashState, exit: { ranMs: number; beforeInit: boolean; at: number }, base = 1000): McpStep {
  const times = [...st.times.filter((t) => exit.at - t < MCP_CRASH_WINDOW_MS), exit.at];
  const beforeInit = exit.beforeInit ? st.beforeInit + 1 : 0;
  const failures = !exit.beforeInit && exit.ranMs >= MCP_STABLE_MS ? 1 : st.failures + 1;
  const next = { failures, beforeInit, times };
  if (beforeInit >= 5 || times.length >= 8) return { action: "broken", st: next };
  return { action: "backoff", delayMs: Math.min(MCP_BACKOFF_MAX_MS, base * 2 ** (failures - 1)), st: next };
}

/**
 * The interface the routes (src/features/mcp.ts) and the agent (Stage 3.7f; its tests give a fake) use. Stage 3.7c-3.7e
 * fill the runtime parts without changing these signatures.
 */
export interface McpManager {
  /** A kind for this manager only (tests; it comes before the module-level registry's). */
  registerTransport(kind: McpKind, factory: TransportFactory): void;
  /**
   * The running instance's client, started when needed (lazy start: the first tool call, Test or Start). Its callTool
   * takes one of the instance's call slots, checks the config again, and fails with mcp_exited when the process ended
   * under it.
   */
  acquire(id: string, o?: { project?: string; signal?: AbortSignal; origin?: McpOrigin }): Promise<Client>;
  /** The last tools/list of a server (mcp/pkgs/<id>/tools.json, Stage 3.7c/3.7f); undefined when none was taken. */
  cachedTools(id: string): CachedTools | undefined;
  status(): InstanceStatus[];
  /** Calls fn after an instance's state changed; returns the unsubscribe. */
  onChange(fn: () => void): () => void;
  /** Calls fn(id) after a server's tool list changed (Stage 3.7f reinstalls the project extensions). */
  onToolsChanged(fn: (id: string) => void): () => void;
  test(id: string, project?: string): Promise<McpTestResult>;
  start(id: string, project?: string): Promise<void>;
  stop(id: string, project?: string): Promise<void>;
  restart(id: string, project?: string): Promise<void>;
  /** Stops a project's instances (a removed project). */
  stopProject(projectId: string): Promise<void>;
  /**
   * Starts the install job of an npm / pypi / docker server in needs_install (Stage 3.7d): resolves once it runs (the
   * route answers 202); nothing to do when it is installed already (ok). 409 mcp_installing while a job runs.
   */
  install(id: string, o?: { refresh?: boolean }): Promise<void>;
  /**
   * The newest exact version in the registry (npm, PyPI; Stage 3.7d): remembered for installView's `check`. (Stage 10.5v,
   * D522) A docker server written with a tag: its image pulled again (install's refresh job; `pulling`), the next start
   * runs what it got — no new approval.
   */
  check(id: string): Promise<{ latest: string; pulling?: true }>;
  /**
   * (Stage 3.7r) The newest exact version of a package not saved yet (the add form's [Find latest version]): the same
   * one GET as check, with the same gate (the switch on), remembered nowhere.
   */
  checkLaunch(l: LaunchSpec): Promise<{ latest: string }>;
  /** Every npm / pypi / docker server's install state (SSE `event: mcp` install; Stage 3.7d). */
  installs(): { id: string; state: McpView["install"]["state"]; version: string | null }[];
  close(): Promise<void>;
  reapLeftovers(): void;
  /** The config state of a server (configStatus with this manager's hooks). */
  statusOf(server: McpServer): McpConfigStatus;
  /** The host guard (Stage 3.7c): unsafe_arg, or null (Stage 6.5k, D354: no unsafe_project). */
  guard(server: McpServer): McpConfigStatus | null;
  /** The install pin (Stage 3.7d; command files 3.7c). */
  installStatus(server: McpServer): "needs_install" | "pin_changed" | null;
  /**
   * (wave 7.6, D396) A server of an SSH host's program pin as its last start found it: `changed` true when the host's
   * file was not the pinned one (config state pin_changed until a new pin), false when it was (the ssh-stdio kind tells).
   */
  notePin(id: string, changed: boolean): void;
  installView(server: McpServer): McpView["install"];
  toolsView(id: string): McpToolsView;
  instancesOf(id: string): McpInstanceView[];
  /** Clears the "changed" / "new" badges of these tools (Stage 3.7f): the current definitions become the acked ones. */
  ackTools(id: string, names: string[]): Promise<void>;
  /** The stderr tail (masked) and the last install output's tail (Stage 3.7c/3.7d). */
  logTail(id: string, project?: string): { stderr: string[]; install: string };
  /** A deleted server: stops it and removes its files (install folder, tools cache, neutral cwd, log). */
  forget(id: string): Promise<void>;
  /** The servers a project's sessions get (config.ts effectiveServers) with their config state; [] before attach (Stage 3.7f). */
  effective(projectId: string): McpEffectiveServer[];
  /** Calls fn after the MCP config changed (the store's writes and outside changes; Stage 3.7f rebuilds the tools). */
  onConfigChange(fn: () => void): () => void;
  /** The registered projects' ids (the attach's list; [] before attach): Stage 3.7j's agent syncs each once at attach. */
  projectIds(): string[];
  /** Lists a ready instance's tools again into the cache (Stage 3.7f: a call to a tool the server no longer has). */
  refreshTools(id: string): Promise<void>;
  /**
   * (Stage 3.7u, user decision 2026-10-23) One start to list a server's tools, after a person turned it on (Stage 3.7z:
   * also in one project) or approved it, its install ended, or (Stage 3.7z) the switch turned on and it was never listed
   * (`why`, logged; the caller src/features/mcp.ts picks the servers): only while the switch and the server are on and
   * its config state is ok (never before the approval, never needing an install or after a failed one), not while it is
   * broken or backs off.
   * It shares a start under way (startInst) and the idle stop takes the instance down. Never throws and never retries: a
   * failure is the server's "error" row until a list works, a person starts, tests or stops it, or its config changes.
   */
  autoList(id: string, why: string): Promise<void>;
}

export type Attached = {
  store: McpStore;
  enabled: () => boolean;
  /**
   * `list` (the registered projects: a config-shaped argument inside one is warned about; the routes give the server's in-memory one with ids, Stage 3.7j): when absent, the
   * store's protectedFolders(), then projects.json (Stage 3.7c, projectList; in-process tests).
   */
  projects: { get: (id: string) => { id: string; path: string; host?: string } | undefined; list?: () => readonly (GuardedProject & { id?: string })[]; ids?: () => readonly string[] };
  /**
   * (wave 7.6) The SSH side, for the servers of SSH hosts: the ssh switch, and a host by id (its name, and the os its
   * last probe found). Without it every such server is ssh_off.
   */
  hosts?: {
    sshOn(): boolean;
    get(hostId: string): { name: string; os?: string } | undefined;
    /** (wave 7.6) A server's host side for one instance start (`person`: a person started it); TransportContext.ssh. */
    side?(hostId: string, person: boolean): McpSshSide | undefined;
  };
};

type Inst = {
  id: string; project: string | null; state: McpInstanceState; since: number; lastUsedAt: number | null;
  client?: Client; proxy?: Client; transport?: Transport; error: McpInstanceView["error"]; serverInfo: McpInstanceView["serverInfo"];
  hash: string; starting?: Promise<void>;
  /** (Stage 9.6f) The server's protocol setting it started with (a change makes it stale, as a hashed field does). */
  protocol: "auto" | typeof MCP_MODERN;
  /** A tools/list into the cache running now (Stage 3.7f). */
  listing?: Promise<void>;
  /** Set by stopInst: a start still running closes what it made and does not report ready. */
  stopped?: boolean;
  /** The process ended on its own (StdioExit): calls in flight fail with mcp_exited. */
  crashed?: StdioExit;
  /**
   * (Stage 3.7j) The connection closed under a ready instance (an http transport past its reconnection budget, a stdio
   * transport closed outside its exit path): the row stays in the table as "error" with the last onerror's code until
   * the next use replaces it (a lazy reconnect, design §4.5; no crash, no backoff; the view's `closed`).
   */
  closed?: McpRefused;
  /** (Stage 3.7j) onConnError's throttle: when it last announced a change, and the change it holds back meanwhile. */
  errNoticeAt?: number;
  errTimer?: ReturnType<typeof setTimeout>;
  readyAt?: number;
  /** Its calls at work (Stage 5.5e: src/semaphore.ts; at most `inflight` of the options at once). */
  slots: Semaphore;
  idleTimer?: ReturnType<typeof setTimeout>;
  idleAt: number | null;
};
type Crash = { st: CrashState; until: number; broken: boolean; hash: string; error: NonNullable<McpInstanceView["error"]>; project: string | null };
type Ring = { lines: string[]; bytes: number; dropped: number };

const NOOP_VALIDATOR = { getValidator: () => (input: unknown) => ({ valid: true as const, data: input as any, errorMessage: undefined }) };
const withTimeout = <T>(p: Promise<T>, ms: number, code: McpErrorCode): Promise<T> =>
  new Promise<T>((res, rej) => {
    const t = setTimeout(() => rej(refuse(McpRefused, code, "timed out")), ms);
    p.then((v) => { clearTimeout(t); res(v); }, (e) => { clearTimeout(t); rej(e); });
  });
/** The codes of a start that ran a process which then failed (counted as crashes before initialize). */
const PROCESS_FAILURES: ReadonlySet<McpErrorCode> = new Set(["mcp_exited", "mcp_start_timeout", "mcp_message_too_large", "mcp_protocol"]);
/**
 * A refusal's params as an instance error carries them (Stage 3.7k): only the code's own (MCP_ERRORS[code].params), each
 * a finite number, a boolean or a masked string of at most 100 characters (a docker image reference, `pull`: 400, so an
 * image@sha256:<64 hex> is never cut, Stage 3.7m); none: no field.
 */
const PARAM_CHARS: Record<string, number> = { pull: 400 };
function errorParams(err: McpRefused): { params?: Record<string, unknown> } {
  const out: Record<string, unknown> = {};
  for (const k of MCP_ERRORS[err.code]?.params ?? []) {
    const v = err.params?.[k];
    if ((typeof v === "number" && Number.isFinite(v)) || typeof v === "boolean") out[k] = v;
    else if (typeof v === "string") out[k] = maskClip(v, PARAM_CHARS[k] ?? 100);
  }
  return Object.keys(out).length ? { params: out } : {};
}
/** An instance's error from a refusal: its code, the masked message (300) and its params (GET only; event: mcp sends the code). */
const errorOf = (err: McpRefused, at = Date.now()): NonNullable<McpInstanceView["error"]> =>
  ({ code: err.code, text: maskClip(String(err.message), 300), at, ...errorParams(err) });
/** How long a failed start waits for the exit of a process that is already ending (see the start's catch). */
const EXIT_SETTLE_MS = 2000;
/** How long a stop waits for a start in flight to settle before it answers (a factory that hangs is not waited for long). */
export const STOP_START_WAIT_MS = 5000;
/**
 * (Stage 10.8b) The stop's wait for a start in flight: STOP_START_WAIT_MS (5 s), but a stub server's (PIAYN_STUB=1)
 * PIAYN_MCP_STOP_WAIT_MS (a positive whole number of ms) when set, so a test that stops a start held back on purpose
 * (an SSH host's fourth server waiting for a channel) does not wait 5 s. Read nowhere else: a server that is not a stub
 * keeps 5 s whatever the variable says (D409's rule, sshBackoffFirstMs's shape).
 */
export function mcpStopWaitMs(env: Record<string, string | undefined> = process.env): number {
  const v = Number(stubEnv("PIAYN_MCP_STOP_WAIT_MS", env));
  return Number.isInteger(v) && v > 0 ? v : STOP_START_WAIT_MS;
}
/** The stderr ring (§3.2): 400 lines / 128 KiB; the log tail (§2.9): 40 lines / 8 KiB. */
const RING_LINES = 400, RING_BYTES = 128 * 1024, TAIL_LINES = 40, TAIL_BYTES = 8 * 1024;

/** The manager as server.ts makes it: attach() is for src/features/mcp.ts (the store is never reachable through the manager). */
export type McpManagerImpl = McpManager & { attach(a: Attached): void };
export type ManagerOptions = {
  paths: ManagerPaths;
  log: (l: string) => void;
  /** The server's environment (runtimes, HOME, PATH; process.env by default — in-process tests pass theirs). */
  env?: Record<string, string | undefined>;
  /** Instances running at once (8), calls in flight per instance (16), the wait for a free place (30 s). */
  maxRunning?: number; inflight?: number; waitRunningMs?: number;
  /** close()'s graces (2 s / 2 s; teardown 1 s / 1 s). */
  grace?: { stdinMs: number; termMs: number }; teardownGrace?: { stdinMs: number; termMs: number };
  /** The first backoff (1 s). */
  backoffBaseMs?: number;
  /** Replaces every server's idleMin (tests). */
  idleMs?: number;
  /** One stdout message's cap (16 MiB). */
  messageMax?: number;
  /** An install job's time limit (10 minutes). */
  installTimeoutMs?: number;
  /** The registry lookup's fetch (tests). */
  fetch?: typeof fetch;
  /** (Stage 3.7u) false: autoList does nothing (tests of the install job's own steps; true by default). */
  autoList?: boolean;
  /**
   * (Stage 9.6f) The waits before a 2026-07-28 server's subscriptions/listen stream is opened again after it ended, by
   * the ends in a row (1, 5, 30 s; one open longer than the last wait counts as the first end again).
   */
  listenRetryMs?: number[];
};

/** (Stage 9.6f) A server's protocol setting as an instance keeps it (anything but the stateless revision is auto). */
const protocolOf = (s: McpServer): "auto" | typeof MCP_MODERN => (s.protocol === MCP_MODERN ? MCP_MODERN : "auto");
/** (Stage 9.6f) The waits before a 2026-07-28 server's tool-change stream opens again (pi-coding-agent 1.8.0's). */
export const MCP_LISTEN_RETRY_MS = [1000, 5000, 30_000];

/**
 * (Stage 9.6f, D453) Whether a failed connect means the server refused `initialize` the way a server of the stateless
 * revision (2026-07-28) does, so the start tries that revision: on HTTP the 400 its header check answers; otherwise a
 * JSON-RPC error answer to initialize with the codes such a server gives (unsupported version -32022, the method or
 * request unknown or invalid: -32601 / -32600 / -32602) or that names a version from 2026 on (the spec's SHOULD).
 * Anything else (a crash, a timeout, -32603 from a 2025 server that failed) is not: that server is not started twice.
 */
export function initRefused(e: unknown): boolean {
  if (e instanceof McpRefused) return e.code === "mcp_http_error" && e.params?.status === 400;
  const x = e as { code?: unknown; message?: unknown; data?: { supported?: unknown } } | null;
  if (typeof x?.code !== "number" || !Number.isInteger(x.code)) return false;
  if ([-32022, -32600, -32601, -32602].includes(x.code)) return true;
  const modern = (v: unknown) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && v >= MCP_MODERN;
  const sup = x.data?.supported;
  return (Array.isArray(sup) && sup.some(modern)) || (String(x.message ?? "").match(/\b\d{4}-\d{2}-\d{2}\b/g) ?? []).some(modern);
}

/** The manager: made at boot from the paths alone (the store comes later through attach). */
export function createMcpManager(o: ManagerOptions): McpManagerImpl {
  let a: Attached | undefined;
  const env = o.env ?? process.env;
  const stopWaitMs = mcpStopWaitMs(env);
  const mp = mcpPaths(o.paths);
  const projectsFile = o.paths.projectsFile ?? join(o.paths.data, "projects.json");
  const maxRunning = o.maxRunning ?? 8, perInstance = o.inflight ?? 16, waitRunningMs = o.waitRunningMs ?? 30_000;
  const grace = o.grace ?? { stdinMs: 2000, termMs: 2000 }, teardown = o.teardownGrace ?? { stdinMs: 1000, termMs: 1000 };
  let closingAll = false;
  const insts = new Map<string, Inst>();
  const crashes = new Map<string, Crash>();
  const rings = new Map<string, Ring>();
  const logs = new Map<string, (line: string) => void>();
  const told = new Set<string>();
  const changeFns = new Set<() => void>();
  const toolFns = new Set<(id: string) => void>();
  const configFns = new Set<() => void>();
  const cache = createToolCache({ root: o.paths.root, log: o.log }); // mcp/pkgs/<id>/tools.json (Stage 3.7f)
  const changed = () => { for (const f of changeFns) { try { f(); } catch {} } };
  // ---- installs (Stage 3.7d, src/mcp/install.ts): one job at a time; a failure and a check are kept per server
  const tag = homeTagOf(o.paths.root);
  type Job = { id: string; abort: AbortController; started: number; project: string | null; done?: Promise<void>; refused?: McpRefused; watch?: () => void };
  let job: Job | undefined;
  /**
   * Cancels the running install job when `which` matches it (a stop, a revoke, a removed project, a delete): the wait
   * for its end, or undefined (no job of it: the caller goes on without an await, so a stop stays synchronous up to
   * stopInst's first await, as a start in flight relies on).
   */
  const cancelJob = (which: (j: Job) => boolean): Promise<unknown> | undefined => {
    const j = job;
    if (!j || !which(j)) return undefined;
    j.abort.abort();
    return Promise.race([j.done, Bun.sleep(5000)]);
  };
  /** The boot reap of containers (reapLeftovers): a docker start waits for it (it never removes one this process started). */
  let reaping: Promise<void> = Promise.resolve();
  /** The last failed install of a server, for the seq and specHash it was for (installView "failed", the pseudo-instance). */
  const failures = new Map<string, { code: McpErrorCode; text: string; at: number; key: string; params?: Record<string, unknown> }>();
  const checks = new Map<string, NonNullable<McpView["install"]["check"]>>();
  /** (wave 7.6, D396) Servers of SSH hosts whose last start found another program file than the pin (notePin). */
  const pinChanged = new Set<string>();
  /** The last install's output tail (masked, at most INSTALL_TAIL_BYTES; GET .../log). */
  const installOut = new Map<string, string>();
  const installKey = (s: McpServer) => `${s.install.seq}:${specHash(s)}`;
  /** (Stage 3.7u) autoList under way per server (one at a time), and the last one that failed, for the hash it ran. */
  const autoListing = new Map<string, Promise<void>>();
  const listFails = new Map<string, { hash: string; project: string | null; error: NonNullable<McpInstanceView["error"]> }>();
  /**
   * A person's stop, start, Test, restart or delete (and the switch off, a revoke, a removed project: they stop it) ends
   * that failure, and one of an auto-list under way meanwhile is not recorded (its "stopped while it started" is theirs).
   */
  const listEpoch = new Map<string, number>();
  const personActs = (id: string) => { listFails.delete(id); listEpoch.set(id, (listEpoch.get(id) ?? 0) + 1); };
  /** The config changed for the agent (a finished install changes a server's state: its tools follow, Stage 3.7f). */
  const tellConfig = () => { for (const f of configFns) { try { f(); } catch {} } };
  const once = (key: string, line: string) => { if (!told.has(key)) { told.add(key); o.log(line); } };
  const need = (): Attached => {
    if (!a) throw refuse(McpRefused, "mcp_file_unusable", "MCP is not ready");
    return a;
  };
  /** (Stage 10.7a, D531) launchHash with the runtime paths a person set as the store has them now (every hash here). */
  const hashOf = (s: McpServer) => launchHash(s, need().store.approvalCtx());
  let loaded: Promise<void> | undefined;
  /** The transports module and the SDK, on the first start only. */
  const load = () => (loaded ??= (async () => {
    await import("@modelcontextprotocol/client");
    await import("./transports.ts");
  })().catch((e) => { loaded = undefined; o.log(`mcp: the MCP SDK could not be loaded (${errLine(e)})`); throw refuse(McpRefused, "mcp_sdk_missing", "the MCP SDK is not installed (bun install)"); }));

  // ---- the registered projects (Stage 6.5k, D354: only the agent_writable_file warning reads them now). The attach's
  // `list` when it gives one (the routes do from Stage 3.7j: the server's in-memory ProjectStore). Else the folders an
  // in-memory ProjectStore gives the store (protectedFolders(): the projects, then $PIAYN_HOME last), named from
  // projects.json. Without either (in-process tests) projects.json; an unreadable one counts as a project "/" (every
  // config-shaped argument is warned about).
  let filed: { key: string; list: GuardedProject[]; unreadable: boolean } | undefined;
  const fromFile = () => {
    let key = "none";
    try { const s = statSync(projectsFile); key = `${s.ino}:${s.size}:${s.mtimeMs}`; } catch {}
    if (filed?.key !== key) filed = { key, ...(key === "none" ? { list: [], unreadable: false } : projectsFromFile(projectsFile)) };
    return filed;
  };
  const UNREADABLE: GuardedProject = { path: "/", name: "the project list (unreadable)" };
  const projectList = (): readonly GuardedProject[] => {
    const given = a?.projects.list;
    if (given) return given();
    const f = fromFile();
    const all = a?.store.protectedFolders?.();
    if (!all?.length || all[all.length - 1] !== o.paths.root) return f.unreadable ? [UNREADABLE] : f.list;
    const mem = all.slice(0, -1);
    const named = new Map(f.list.map((p) => [p.path, p.name] as const));
    return [...mem.map((path) => ({ path, name: named.get(path) ?? "" })), ...f.list.filter((p) => !mem.includes(p.path))];
  };
  const guardInput = () => ({ home: o.paths.root, env, uid: process.getuid?.(), mp });
  const projectPathOf = (s: McpServer) => (s.scope === "project" && s.projectId ? a?.projects.get(s.projectId)?.path ?? null : null);

  // ---- stderr ring and log
  const ringOf = (id: string) => { let r = rings.get(id); if (!r) rings.set(id, (r = { lines: [], bytes: 0, dropped: 0 })); return r; };
  const pushStderr = (id: string, line: string) => {
    const r = ringOf(id);
    r.lines.push(line);
    r.bytes += line.length + 1;
    while (r.lines.length > RING_LINES || r.bytes > RING_BYTES) { r.bytes -= r.lines.shift()!.length + 1; r.dropped++; }
    writeLog(id, line);
  };
  /** One masked line into logs/mcp/<id>.log (stderr lines, and Stage 3.7d's install output as "install: ..."). */
  const writeLog = (id: string, line: string) => {
    if (!MCP_ID.test(id)) return;
    let w = logs.get(id);
    if (!w) {
      try { mkdirSync(mp.logs, { recursive: true, mode: 0o700 }); } catch {}
      logs.set(id, (w = rotatingLog(join(mp.logs, `${id}.log`), { maxBytes: 1024 * 1024, keep: 1 })));
    }
    w(`${new Date().toISOString()} ${line}`);
  };

  const own = new Map<McpKind, TransportFactory>();
  const self: McpManagerImpl = {
    attach(x) {
      a = x;
      // (Stage 3.7f) config changes reach the agent's MCP tools; once now too: the agent opened before the store came
      x.store.onChange(tellConfig);
      // (Stage 10.6av) a running install's watch at every store change: a revoke, a disable or an edit cancels it at
      // once, not at the 1 s timer's next tick (macOS CI once saw that unref'd interval not run for 4 s). After the
      // change's own call (a microtask): the watch's store.check() may tell another change, never inside the first.
      x.store.onChange(() => { const j = job; if (j?.watch) queueMicrotask(() => { if (job === j) j.watch?.(); }); });
      tellConfig();
    },
    registerTransport(kind, factory) {
      if (own.has(kind)) throw new Error(`mcp transport ${kind} registered twice on this manager`);
      own.set(kind, factory);
    },
    guard(s) {
      // (Stage 6.5k, D354) no project is compared any more: D117's unsafe-project guard with MCP's folders ($PIAYN_HOME/mcp,
      // data/run/mcp, the home's config folders, a server's runtime and program folders, docker's) kept a SANDBOXED agent
      // from changing what a host MCP server runs through its project; every project's agent runs as the server's user
      // since 6.4a. The argument guard stays: what a server the owner approved is handed (piayn's own files) is his choice.
      // (wave 7.6) a project server not where its project is (a hand-edited file: a remote project's without `remote`)
      // never runs: on this computer it would get a host's path
      if (!s.remote && s.scope === "project" && a?.projects.get(s.projectId!)?.host) return { config: "no_host" };
      if (s.transport === "stdio" && !s.remote) { // (wave 7.6: a host's arguments name the host's files)
        const index = unsafeArg(s, projectPathOf(s), guardInput());
        if (index !== null) return { config: "unsafe_arg", params: { index } };
      }
      return null;
    },
    installStatus(s) {
      if (!s.stdio) return null;
      // (wave 7.6, D396) a server of an SSH host: its program pin, taken on the host at the approval
      // (mcp/pkgs/<id>/install.json {remote: true, seq, approval}); a start that found another file: pin_changed
      if (s.remote) {
        if (pinChanged.has(s.id)) return "pin_changed";
        const r = readInstall(mp, s.id);
        if (!(r?.remote === true && r.seq === s.install.seq && r.approval === s.approval?.hash)) return "needs_install";
        // (Stage 7.7e, D407) a docker server: its image too, pulled and pinned by its install there
        return s.stdio.launch.kind === "docker" && !remoteImageOf(s, r) ? "needs_install" : null;
      }
      if (s.stdio.launch.kind === "command") return commandPin(s, mp, projectPathOf(s));
      return packagePin(s, mp); // npm, pypi, docker (Stage 3.7d): install.json for this seq and specHash, its files
    },
    statusOf(server) {
      const { store, enabled } = need();
      // the command pin is taken at the approval (the approve route's answer reads this status), whatever the switches,
      // the server's own switch or the guards say; installStatus below checks it
      // (a server of an SSH host: its pin is the host's file, never this computer's, wave 7.6)
      if (server.stdio?.launch.kind === "command" && !server.remote && isApproved(server, store.approvalCtx())) { try { commandPin(server, mp, projectPathOf(server)); } catch {} }
      // ((Stage 10.5v, D522) an unpinned npm / PyPI server's npx / uvx is not pinned any more: found at every start)
      return configStatus(server, {
        approval: store.approvalCtx(),
        switchOn: enabled(), fileUnusable: !!store.problem, configChanged: !!store.configChanged,
        missing: (s) => store.missing(s), guard: (s) => self.guard(s), moved: commandMoved, install: (s) => self.installStatus(s),
        // (wave 7.6) memory only: the switch, the host list and the platform the host's last probe found (unknown: no
        // refusal here, the host's helper refuses at the start)
        // (a remote project server whose project is on another host, or gone from SSH: no_host as well)
        host: (s) => {
          if (!a?.hosts?.sshOn()) return "ssh_off";
          if (!a.hosts.get(s.remote!.hostId)) return "no_host";
          return s.scope === "project" && a.projects.get(s.projectId!)?.host !== s.remote!.hostId ? "no_host" : null;
        },
        unsupported: (s) => {
          if (s.transport !== "stdio") return null;
          const os = a?.hosts?.get(s.remote!.hostId)?.os;
          return os && !MCP_REMOTE_STDIO_OS.includes(os) ? os : null;
        },
      });
    },
    notePin(id, isChanged) {
      if (isChanged === pinChanged.has(id)) return;
      if (isChanged) pinChanged.add(id); else pinChanged.delete(id);
      changed();
    },
    installView(s) {
      if (s.remote && s.stdio?.launch.kind === "docker") {
        // (Stage 7.7e, D407) a docker server of an SSH host is installed there: this computer's docker states
        const image = remoteImageOf(s, readInstall(mp, s.id));
        const f = failures.get(s.id);
        const state = job?.id === s.id ? "installing" : image ? "installed" : f && f.key === installKey(s) ? "failed" : "needed";
        return {
          state, version: image ? image.tag : null, digest12: image ? image.digest.replace(/^sha256:/, "").slice(0, 12) : null, at: image ? image.at : null,
          error: state === "failed" ? f!.text : null, ...(state === "failed" && f!.params ? { params: f!.params } : {}), check: null,
        };
      }
      if (s.remote) {
        // (wave 7.6, D400) no install job on an SSH host: the version a package server runs, the pin's first file
        const l = s.stdio?.launch;
        const r = s.stdio ? readInstall(mp, s.id) : undefined;
        const pinned = !!r && r.remote === true && r.seq === s.install.seq && r.approval === s.approval?.hash;
        const sha = pinned && Array.isArray(r!.files) && typeof r!.files[0]?.sha256 === "string" ? String(r!.files[0].sha256).slice(0, 12) : null;
        return { state: "none", version: l && (l.kind === "npm" || l.kind === "pypi") ? l.version : null, digest12: sha, at: pinned && typeof r!.at === "number" ? r!.at : null, error: null, check: checks.get(s.id) ?? null };
      }
      if (s.stdio?.launch.kind === "command") {
        const r = readInstall(mp, s.id);
        const pinned = isApproved(s, need().store.approvalCtx()) && commandPinned(s, r);
        return { state: pinned ? "installed" : "none", version: null, digest12: pinned && typeof r!.sha256 === "string" ? r!.sha256.slice(0, 12) : null, at: pinned && typeof r!.at === "number" ? r!.at : null, error: null, check: null };
      }
      const l = s.stdio?.launch;
      if (!l || !isPackageKind(l.kind)) return { state: "none", version: null, digest12: null, at: null, error: null, check: null };
      if (!packagePinned(l)) {
        // (Stage 10.4c, D500) no install: the version as written ("" = the newest at every start); (Stage 10.5v) no pin
        return { state: "none", version: l.kind === "npm" || l.kind === "pypi" ? l.version : null, digest12: null, at: null, error: null, check: checks.get(s.id) ?? null };
      }
      // npm, pypi, docker (Stage 3.7d): the job running, the record for this seq and specHash, or a failure for them
      const rec = readInstall(mp, s.id);
      const keyed = packageKeyed(s, rec);
      const f = failures.get(s.id);
      const state = job?.id === s.id ? "installing" : keyed ? "installed" : f && f.key === installKey(s) ? "failed" : "needed";
      const digest = keyed ? String(rec.digest ?? rec.lockSha256 ?? "").replace(/^sha256:/, "").slice(0, 12) : "";
      return {
        state, version: keyed ? rec.version ?? rec.tag ?? null : null, digest12: digest || null, at: keyed ? rec.at : null,
        error: state === "failed" ? f!.text : null, ...(state === "failed" && f!.params ? { params: f!.params } : {}), check: checks.get(s.id) ?? null,
      };
    },
    installs() {
      const store = a?.store;
      if (!store) return [];
      return store.list().filter((s) => (!s.remote || s.stdio?.launch.kind === "docker") && isPackageKind(s.stdio?.launch.kind)).map((s) => { const v = self.installView(s); return { id: s.id, state: v.state, version: v.version }; });
    },
    toolsView: (id) => { const s = a?.store.get(id); return s ? cache.view(s) : { list: [], at: null }; },
    instancesOf: (id) => views().filter((v) => v.id === id).map(({ id: _id, tools: _t, ...v }) => v),
    ackTools: async (id, names) => { cache.ack(id, names, a?.store.get(id)?.name); changed(); },
    logTail(id) {
      const r = rings.get(id);
      const out: string[] = [];
      let bytes = 0;
      for (let i = (r?.lines.length ?? 0) - 1; i >= 0 && out.length < TAIL_LINES; i--) {
        const l = r!.lines[i]!;
        if (bytes + l.length + 1 > TAIL_BYTES) break;
        out.unshift(l);
        bytes += l.length + 1;
      }
      return { stderr: out, install: installOut.get(id) ?? "" };
    },
    cachedTools: (id) => cache.get(id),
    status: () => views(),
    onChange(fn) { changeFns.add(fn); return () => changeFns.delete(fn); },
    onToolsChanged(fn) { toolFns.add(fn); return () => toolFns.delete(fn); },
    onConfigChange(fn) { configFns.add(fn); return () => configFns.delete(fn); },
    // (wave 7.6, D391) every project's id, the SSH remote ones too (`ids`; `list` is the local folders the warnings read)
    projectIds: () => (a?.projects.ids ? [...a.projects.ids()] : (a?.projects.list?.() ?? []).flatMap((p) => (typeof p.id === "string" ? [p.id] : []))),
    effective(pid) {
      const p = a?.projects.get(pid);
      if (!a || !p) return []; // (a removed project: nothing)
      const { store, enabled } = a;
      // (wave 7.6, D391, D393) a remote project's sessions get this computer's global servers, its host's and its own;
      // their prompt section names where each runs (`place`; a local project's has none: its bytes stay)
      const where = p.host ? { hostId: p.host } : {};
      const hostName = (s: McpServer) => a!.hosts?.get(s.remote!.hostId)?.name ?? s.remote!.dest;
      return effectiveServers(store.doc(), pid, enabled(), where).map((e) => ({
        ...e, status: self.statusOf(e.server),
        ...(p.host ? { place: e.server.remote ? `host ${hostName(e.server)}` : "this computer" } : {}),
        ...(e.server.remote ? { host: hostName(e.server) } : {}),
      }));
    },
    async refreshTools(id) { const i = insts.get(id); if (i?.state === "ready" && i.client) await listInst(i); },
    autoList(id, why) {
      const under = autoListing.get(id);
      if (under) return under;
      const run = autoListOnce(id, why).finally(() => { if (autoListing.get(id) === run) autoListing.delete(id); });
      autoListing.set(id, run);
      return run;
    },

    async start(id) { personActs(id); await startInst(id, true); },
    async acquire(id) {
      const i = await startInst(id, false);
      i.lastUsedAt = Date.now();
      return i.proxy ?? i.client!;
    },
    async test(id) {
      const t0 = Date.now();
      personActs(id);
      const i = await startInst(id, true);
      const s = need().store.get(id)!;
      await (i.listing ?? listInst(i, true)); // the list into the cache (Stage 3.7f): the first one is the acked one
      const tools: McpToolView[] = cache.view(s).list;
      i.lastUsedAt = Date.now();
      scheduleIdle(i);
      return { ok: true, serverInfo: i.serverInfo, tools, ms: Date.now() - t0 };
    },
    // (Stage 3.7d) a stop (the switch off, a revoke, its own switch off, an accepted outside change) cancels its install
    async stop(id) { personActs(id); const c = cancelJob((j) => j.id === id); if (c) await c; await stopInst(id); crashes.delete(id); listFails.delete(id); changed(); },
    async restart(id) { personActs(id); await stopInst(id); await startInst(id, true); },
    async stopProject(pid) {
      const c = cancelJob((j) => j.project === pid);
      if (c) await c;
      const ids = [...insts.values()].filter((i) => i.project === pid).map((i) => i.id);
      for (const id of ids) personActs(id); // (before the stop: an auto-list it ends records no failure)
      await Promise.all(ids.map(stopInst));
      for (const [id, c] of crashes) if (c.project === pid) crashes.delete(id);
      for (const [id, f] of listFails) if (f.project === pid) personActs(id);
    },
    async install(id, io) {
      const { store } = need();
      if (closingAll) throw refuse(McpRefused, "mcp_spawn_failed", "MCP is stopping");
      store.check();
      const s = store.get(id);
      if (!s) throw refuse(McpRefused, "no_such_mcp", "no such MCP server");
      const l = s.stdio?.launch;
      if (!l || !isPackageKind(l.kind)) throw refuse(McpRefused, "bad_mcp", "only npm, PyPI and docker servers are installed", { params: { field: "kind" } });
      const pkg = l as Exclude<typeof l, { kind: "command" }>; // isPackageKind narrows l.kind, not l
      // (Stage 7.7e, D407) on an SSH host a docker server only (its image pulled there); npm and PyPI run unlocked (D400)
      // (Stage 10.4c, D500) an npm / PyPI server without an exact version is never installed: npx / uvx run it as written
      if (!s.remote && !packagePinned(l)) throw refuse(McpRefused, "bad_mcp", "a package without an exact version is not installed: it runs as written at every start", { params: { field: "version" } });
      if (s.remote && l.kind !== "docker") throw refuse(McpRefused, "mcp_remote_unsupported", "a server on an SSH host is not installed (its package runs by its exact version)", { params: { what: "install" } });
      if (job) throw refuse(McpRefused, "mcp_installing", job.id === id ? "this MCP server is being installed" : "another MCP server is being installed (one at a time)");
      // (Stage 10.5v, D522) [Check for updates] of a docker image written with a tag: the same job again on an installed
      // server (a new pull; the next start runs it)
      const refresh = io?.refresh === true && l.kind === "docker" && !l.digest;
      const st = self.statusOf(s);
      if (st.config === "ok" && !refresh) return; // installed for this approval already
      if (st.config !== "needs_install" && !(refresh && st.config === "ok")) throw statusRefusal(st)!;
      // (a host's runtimes are its files, never this computer's; its side, for a person: a login question may go to the UI)
      // (Stage 10.5v, D522) this computer's: found now, never the save's
      const run = s.remote ? s : runtimesNow(s, { env, runtimes: store.doc().runtimes, projectPaths: projectList().map((p) => p.path) });
      if (!s.remote) for (const [name, p] of runtimesOf(run)) if (!runtimeUsable(name, p)) throw refuse(McpRefused, "mcp_runtime_missing", `${name} is not there`, { params: { runtime: name } });
      const host = s.remote ? a?.hosts?.side?.(s.remote.hostId, true)?.stdio?.() : undefined;
      if (s.remote && !host) throw refuse(McpRefused, "mcp_ssh_unavailable", "SSH is not available", { params: { reason: "ssh_off" } });
      const hash = hashOf(s), key = installKey(s);
      const j: Job = { id, abort: new AbortController(), started: Date.now(), project: s.projectId ?? null };
      job = j;
      failures.delete(id);
      installOut.set(id, "");
      let tail = "", logged = 0, dropped = 0;
      const line = (t: string) => {
        tail += `${t}\n`;
        if (tail.length > INSTALL_TAIL_BYTES) { tail = tail.slice(tail.length - INSTALL_TAIL_BYTES); const nl = tail.indexOf("\n"); if (nl >= 0) tail = tail.slice(nl + 1); }
        installOut.set(id, tail);
        if (logged + t.length + 1 > INSTALL_OUTPUT_BYTES) { dropped++; return; }
        logged += t.length + 1;
        writeLog(id, `install: ${t}`);
      };
      o.log(`mcp ${id}: install started (${pkg.kind === "docker" ? `${pkg.image}:${pkg.tag}` : `${pkg.package}@${pkg.version}`})`);
      changed();
      // the gate and the guards while a step runs too (a step rechecks only before it starts): a refusal cancels the job
      const watch = (): void => {
        if (j.abort.signal.aborted) return;
        try { recheck(); } catch (e: any) { j.refused = e instanceof McpRefused ? e : refuse(McpRefused, "mcp_install_failed", "the install was cancelled"); j.abort.abort(); }
      };
      const recheck = () => {
        const { store: now } = need();
        now.check();
        const cur = now.get(id);
        if (!cur) throw refuse(McpRefused, "no_such_mcp", "no such MCP server");
        if (hashOf(cur) !== hash) throw refuse(McpRefused, "mcp_install_failed", "the server's config changed during the install");
        const c = self.statusOf(cur);
        if (c.config !== "needs_install" && c.config !== "ok") throw statusRefusal(c)!;
      };
      j.watch = watch;
      const watcher = setInterval(watch, 1000);
      (watcher as any).unref?.();
      let installed = false;
      j.done = (async () => {
        try {
          if (host) {
            const img = await installRemoteDocker({ server: s, mp, host, signal: j.abort.signal, timeoutMs: o.installTimeoutMs, line, recheck, notePin: (c) => self.notePin(id, c) });
            o.log(`mcp ${id}: installed on its SSH host (${img.digest.slice(0, 19)})`);
          } else {
            const rec = await installPackage({
              server: run, mp, env, projectPaths: () => projectList().map((p) => p.path), timeoutMs: o.installTimeoutMs, signal: j.abort.signal, line,
              // the gate again before every spawn and the record: the same approved config, still needs_install
              recheck,
            });
            o.log(`mcp ${id}: installed (${rec.kind === "docker" ? rec.digest!.slice(0, 19) : rec.version})`);
          }
          installed = true;
        } catch (e: any) {
          // a cancel by a person (stop, revoke, delete, close) is no failure; the watch's refusal is the reason it stopped
          const cancelled = j.abort.signal.aborted && !j.refused;
          const err = j.refused ?? (e instanceof McpRefused ? e : refuse(McpRefused, "mcp_install_failed", String(e?.message ?? e)));
          const text = maskClip(err.message, 300);
          if (!cancelled) failures.set(id, { code: err.code, text, at: Date.now(), key, ...errorParams(err) });
          line(`piayn: ${cancelled ? "the install was cancelled" : text}`);
          o.log(`mcp ${id}: install ${cancelled ? "cancelled" : `failed (${err.code})`}`);
        } finally {
          clearInterval(watcher);
          if (dropped) o.log(`mcp ${id}: ${dropped} install output line(s) past 1 MiB not logged`);
          if (job === j) job = undefined;
          if (!insts.has(id)) { try { pruneInstalls(mp, id); } catch {} }
          changed();
          tellConfig();
          // (Stage 3.7u) an approved server's install was the last step before it can run: its tools now (when it is on)
          if (installed) void self.autoList(id, "installed");
        }
      })();
    },
    async check(id) {
      const { store, enabled } = need();
      store.check();
      // MCP's switch is its kill switch: the registry GET (an egress) waits for it like a start does
      if (!enabled()) throw refuse(McpRefused, "mcp_off", "MCP is turned off (Settings > Extensions)");
      const s = store.get(id);
      if (!s) throw refuse(McpRefused, "no_such_mcp", "no such MCP server");
      const l = s.stdio?.launch;
      // (Stage 10.5v, D522) a docker image written with a tag: pulled again (the install's job; its state shows it)
      if (l?.kind === "docker" && !l.digest) {
        await self.install(id, { refresh: true });
        o.log(`mcp ${id}: update check: pulling ${l.image}:${l.tag}`);
        return { latest: "", pulling: true as const };
      }
      if (!l || (l.kind !== "npm" && l.kind !== "pypi")) throw refuse(McpRefused, "bad_mcp", "only npm and PyPI servers have a registry version to check", { params: { field: "kind" } });
      try {
        const latest = await latestVersion(l, env, { fetch: o.fetch });
        checks.set(id, { latest, at: Date.now(), error: null });
        o.log(`mcp ${id}: update check: ${latest}`);
        return { latest };
      } catch (e: any) {
        const err = e instanceof McpRefused ? e : refuse(McpRefused, "mcp_unreachable", "the registry could not be reached");
        checks.set(id, { latest: null, at: Date.now(), error: err.code });
        o.log(`mcp ${id}: update check failed (${err.code})`);
        throw err;
      } finally { changed(); }
    },
    async checkLaunch(l) {
      if (!need().enabled()) throw refuse(McpRefused, "mcp_off", "MCP is turned off (Settings > Extensions)");
      if (l.kind !== "npm" && l.kind !== "pypi") throw refuse(McpRefused, "bad_mcp", "only npm and PyPI packages have a registry version to look up", { params: { field: "kind" } });
      try {
        const latest = await latestVersion(l, env, { fetch: o.fetch });
        o.log(`mcp: version lookup (${l.kind}): ${latest}`);
        return { latest };
      } catch (e: any) {
        const err = e instanceof McpRefused ? e : refuse(McpRefused, "mcp_unreachable", "the registry could not be reached");
        o.log(`mcp: version lookup (${l.kind}) failed (${err.code})`);
        throw err;
      }
    },
    async close() {
      closingAll = true;
      job?.abort.abort();
      await Promise.race([Promise.all([...[...insts.keys()].map(stopInst), job?.done]), Bun.sleep(4000)]);
      a?.store.close?.();
    },
    reapLeftovers() {
      // (Stage 10.5e: the sweep reads ps asynchronously; the records it reads are named now, before any start)
      const runs = reapRuns(mp);
      // (Stage 3.7d) leftover containers: only with a docker install record, its docker, piayn's names and label
      // a start waits for it (startInst): `docker ps --filter label=` would list a container this process just started
      return (reaping = runs.then((r) => {
        if (r.records) o.log(`mcp: ${r.records} run record(s) left by an earlier process: ${r.killed} process(es) stopped`);
        const docker = resolveRuntime("docker", { env, runtimes: a?.store.doc().runtimes, projectPaths: [] })?.path;
        return reapContainers({ mp, tag, names: r.containers, from: env, projectPaths: projectList().map((p) => p.path), log: o.log, ...(docker ? { docker } : {}) });
      })
        .then(() => {}, (e) => o.log(`mcp: the container reap failed (${errLine(e, 120)})`)));
    },
    async forget(id) {
      const c = cancelJob((j) => j.id === id);
      if (c) await c;
      failures.delete(id);
      checks.delete(id);
      pinChanged.delete(id);
      installOut.delete(id);
      personActs(id);
      await stopInst(id);
      crashes.delete(id);
      rings.delete(id);
      logs.delete(id);
      if (!MCP_ID.test(id)) return;
      for (const p of [join(mp.pkgs, id), join(mp.cwds, id), join(mp.logs, `${id}.log`), join(mp.logs, `${id}.log.1`)]) rmSync(p, { recursive: true, force: true });
      cache.forget(id);
      tidyNpx();
    },
  };

  /**
   * The instance's tools/list into the cache (Stage 3.7f, src/mcp/tool-cache.ts): when it becomes ready, on Test, on the
   * server's tools/list_changed. A changed list tells onToolsChanged (the agent rebuilds the project extensions).
   * `strict`: a failure throws (Test); otherwise it is logged and the cache stays.
   */
  function listInst(i: Inst, strict = false): Promise<void> {
    const client = i.client;
    if (!client) return Promise.resolve();
    const run = (async () => {
      const r: any = await withTimeout(client.listTools(), MCP_TEST_TIMEOUT_MS, "mcp_timeout");
      connWorks(i);
      takeList(i.id, r?.tools, client);
    })();
    i.listing = run;
    void run.finally(() => { if (i.listing === run) i.listing = undefined; }).catch(() => {});
    return strict ? run : run.catch((e: any) => { if (!i.stopped) o.log(`mcp ${i.id}: tools/list failed (${maskClip(String(e?.code ?? e?.message ?? e), 120)})`); });
  }
  function takeList(id: string, tools: unknown, client?: Client) {
    const s = a?.store.get(id);
    if (!s) return;
    listFails.delete(id); // (Stage 3.7u) a list that worked ends an auto-list's failure
    const d = cache.record(id, s.name, tools, client?.getInstructions?.());
    if (d.first || d.added.length || d.changed.length || d.removed.length) for (const f of toolFns) { try { f(id); } catch {} }
    changed();
  }

  /**
   * (Stage 3.7r) A server's usable tools: the cached list less its turned-off ones (as the card counts from GET's
   * tools list, so event: mcp and a reload say the same number).
   */
  const usableTools = (id: string): number => {
    const tools = cache.get(id)?.tools ?? [];
    const s = a?.store.get(id);
    return s ? tools.filter((t: any) => !matchesTool(s.tools.disabled, typeof t?.name === "string" ? t.name : "")).length : tools.length;
  };
  /**
   * (Stage 3.7u) One auto-list (autoList): the checks, a start shared with any under way, the instance's tools/list
   * awaited as Test awaits it. An instance it started whose list failed stops at once (it ran only to list; a call or a
   * person's start meanwhile keeps it). Logged with the reason it ran; nothing retries.
   */
  async function autoListOnce(id: string, why: string): Promise<void> {
    if (!a || closingAll || o.autoList === false) return;
    let s: McpServer | undefined;
    try { a.store.check(); s = a.store.get(id); } catch { return; }
    if (!s || !a.enabled() || !s.enabled || self.statusOf(s).config !== "ok") return; // the card says why it does not run
    const hash = hashOf(s);
    const c = crashes.get(id);
    if (c && c.hash === hash && (c.broken || c.until > Date.now())) return; // broken, or backing off: no new try from here
    const before = insts.get(id);
    const wasUp = before?.state === "ready" || !!before?.starting;
    listFails.delete(id);
    const epoch = listEpoch.get(id) ?? 0;
    o.log(`mcp ${id}: started to list its tools (${why})`);
    try {
      const i = await startInst(id, false);
      await (i.listing ?? listInst(i, true));
      scheduleIdle(i); // (the idle time counts from the list, as after Test)
      o.log(`mcp ${id}: tools listed (${usableTools(id)})`);
    } catch (e: any) {
      // (startInst's own failures are McpRefused; anything else is the tools/list's: the server's JSON-RPC error)
      const err = e instanceof McpRefused ? e : refuse(McpRefused, "mcp_protocol", `tools/list failed: ${String(e?.message ?? e)}`);
      // (not when a person stopped, started or tested it meanwhile: theirs is the say, and a stop is no failure)
      // nor when its config refuses it now (the switch or the server turned off meanwhile, before a row of it showed for
      // the switch-off handler to stop): the card says that, and turning it on again starts afresh
      const cur = a?.store.get(id);
      const mine = (listEpoch.get(id) ?? 0) === epoch;
      const failed = mine && !!cur && self.statusOf(cur).config === "ok"; // (switch_off, disabled, needs_approval, ...)
      if (failed && hashOf(cur!) === hash) listFails.set(id, { hash, project: s.projectId ?? null, error: errorOf(err) });
      o.log(`mcp ${id}: listing its tools ${failed ? "failed" : "ended"} (${err.code})`);
      const i = insts.get(id);
      if (mine && !wasUp && i?.state === "ready" && i.slots.running === 0 && i.lastUsedAt === null) await stopInst(id);
      changed();
    }
  }
  /** Every instance and every backoff / broken server without one, as the view and SSE show them. */
  function views(): InstanceStatus[] {
    const store = a?.store;
    const out: InstanceStatus[] = [...insts.values()].map((i) => {
      const s = store?.get(i.id);
      return {
        id: i.id, project: i.project, state: i.state, since: i.since, lastUsedAt: i.lastUsedAt, idleStopAt: i.idleAt, error: i.error, serverInfo: i.serverInfo,
        stale: !!s && i.state === "ready" && (hashOf(s) !== i.hash || protocolOf(s) !== i.protocol), tools: usableTools(i.id),
        ...(i.closed ? { closed: true } : {}),
      };
    });
    const now = Date.now();
    for (const [id, c] of crashes) {
      if (insts.has(id)) continue;
      const backoff = !c.broken && c.until > now;
      if (!backoff && !c.broken) continue;
      out.push({
        id, project: c.project, state: c.broken ? "broken" : "backoff", since: c.error.at, lastUsedAt: null, idleStopAt: null, error: c.error,
        ...(backoff ? { retryInSec: Math.max(1, Math.ceil((c.until - now) / 1000)) } : {}), serverInfo: null, stale: false, tools: usableTools(id),
      });
    }
    // (Stage 3.7d) an install shows as a pseudo-instance: "installing" while its job runs, "install_failed" after a
    // failure for the server's current seq and specHash (event: mcp carries instances; its install list is the routes')
    const row = (id: string, project: string | null, state: McpInstanceState, since: number, error: McpInstanceView["error"]): InstanceStatus =>
      ({ id, project, state, since, lastUsedAt: null, idleStopAt: null, error, serverInfo: null, stale: false, tools: usableTools(id) });
    // (Stage 3.7u) an auto-list that failed: "error" with its reason while no instance, backoff or broken row says more,
    // for the config it ran (a change of a hashed field drops it), as a failed Test's instance shows
    for (const [id, f] of listFails) {
      const s = store?.get(id);
      if (!s || out.some((r) => r.id === id) || hashOf(s) !== f.hash) continue;
      out.push({ ...row(id, f.project, "error", f.error.at, f.error), autoList: true }); // (not "unavailable" in the prompt)
    }
    if (job && !out.some((r) => r.id === job!.id)) out.push(row(job.id, job.project, "installing", job.started, null));
    for (const [id, f] of failures) {
      const s = store?.get(id);
      if (!s || !isPackageKind(s.stdio?.launch.kind) || job?.id === id || out.some((r) => r.id === id) || f.key !== installKey(s)) continue;
      out.push(row(id, s.projectId ?? null, "install_failed", f.at, { code: f.code, text: f.text, at: f.at, ...(f.params ? { params: f.params } : {}) }));
    }
    return out;
  }
  /** The config gate (the state's refusal) for a server as stored now; a refused server's running instance stops. */
  function gate(id: string): McpServer {
    const { store } = need();
    store.check();
    const server = store.get(id);
    if (!server) throw refuse(McpRefused, "no_such_mcp", "no such MCP server");
    const r = statusRefusal(self.statusOf(server));
    if (r) {
      if (insts.has(id)) { o.log(`mcp ${id}: stopped (${r.code})`); void stopInst(id); }
      if (r.code === "mcp_not_installed" && job?.id === id) throw refuse(McpRefused, "mcp_installing", "this MCP server is being installed");
      throw r;
    }
    return server;
  }
  const exitedError = (e: StdioExit) => refuse(McpRefused, e.reason ?? "mcp_exited", e.reason ? "the MCP server was stopped" : `the MCP server exited (${e.signal ? `signal ${e.signal}` : `code ${e.code}`})`, { params: e.reason ? undefined : e.signal ? { signal: e.signal } : { code: e.code } });
  /** A crash (an end on its own, or a failed start of a spawned server): backoff or broken, from nextMcpStep. */
  function recordCrash(inst: Inst, err: McpRefused, beforeInit: boolean): void {
    const now = Date.now();
    const prev = crashes.get(inst.id);
    const step = nextMcpStep(prev?.st ?? { failures: 0, beforeInit: 0, times: [] }, { ranMs: inst.readyAt ? now - inst.readyAt : 0, beforeInit, at: now }, o.backoffBaseMs ?? 1000);
    const error = errorOf(err, now);
    crashes.set(inst.id, { st: step.st, until: step.action === "backoff" ? now + step.delayMs : now, broken: step.action === "broken", hash: inst.hash, error, project: inst.project });
    o.log(`mcp ${inst.id}: ${err.code}${step.action === "broken" ? ": broken (no automatic start until it is started in Settings > MCP or its config changes)" : `: next start in ${Math.ceil(step.delayMs / 1000)} s`}`);
  }
  function onExit(inst: Inst, e: StdioExit): void {
    if (inst.stopped || insts.get(inst.id) !== inst) return;
    inst.crashed = e;
    if (inst.state === "starting") return; // the start's own failure path records it
    insts.delete(inst.id);
    clearIdle(inst);
    pruneAfter(inst.id);
    inst.state = "error";
    inst.error = errorOf(exitedError(e));
    recordCrash(inst, exitedError(e), false);
    changed();
  }

  /**
   * (Stage 3.7j) An error the connection reported while ready: kept as the instance's error (its state stays). The
   * server decides how many there are (the SDK reports every event of a stream that is not JSON-RPC), so the same code
   * again only refreshes it, and a new one is announced at most once a second (event: mcp goes to every stream).
   */
  function onConnError(inst: Inst, e: unknown): void {
    if (!(e instanceof McpRefused) || inst.stopped || insts.get(inst.id) !== inst || inst.state !== "ready") return;
    const same = inst.error?.code === e.code;
    inst.error = errorOf(e); // (its params too: GET shows "HTTP 502", not "HTTP …")
    if (same || inst.errTimer) return;
    const wait = (inst.errNoticeAt ?? 0) + CONN_ERROR_NOTICE_MS - Date.now();
    if (wait <= 0) { inst.errNoticeAt = Date.now(); changed(); return; }
    inst.errTimer = setTimeout(() => { inst.errTimer = undefined; inst.errNoticeAt = Date.now(); changed(); }, wait);
    (inst.errTimer as any).unref?.();
  }
  /** (Stage 3.7j) A call or a tools/list worked: the connection's error of a ready instance is over. */
  function connWorks(inst: Inst): void {
    if (inst.state !== "ready" || !inst.error || inst.closed || insts.get(inst.id) !== inst) return;
    if (inst.errTimer) { clearTimeout(inst.errTimer); inst.errTimer = undefined; } // (this change announces it)
    inst.error = null;
    changed();
  }
  /**
   * (Stage 3.7j) The connection of a ready instance closed without a stop (a stop, a failed start and stdio's exit path
   * are no-ops here: stopped, not ready, or out of the table already): the row becomes "error" with the last code the
   * connection reported (else mcp_unreachable / mcp_exited), its calls fail with it, and the next use starts a new one.
   */
  function onClosed(inst: Inst, kind: McpKind): void {
    if (inst.stopped || insts.get(inst.id) !== inst || inst.state !== "ready") return;
    if (inst.errTimer) { clearTimeout(inst.errTimer); inst.errTimer = undefined; } // (this change announces it)
    const why = inst.error ?? { code: kind === "http" ? "mcp_unreachable" as const : "mcp_exited" as const, text: "the connection to the MCP server closed", at: Date.now() };
    inst.closed = refuse(McpRefused, why.code, why.text, { params: why.params });
    inst.state = "error";
    inst.error = why;
    inst.since = Date.now();
    clearIdle(inst);
    inst.client = inst.proxy = inst.transport = undefined;
    o.log(`mcp ${inst.id}: the connection closed (${why.code}); the next use connects again`);
    if (job?.id !== inst.id) { try { pruneInstalls(mp, inst.id); } catch {} } // (no process runs it any more)
    changed();
  }

  // ---- call slots, idle stop
  function clearIdle(i: Inst) { if (i.idleTimer) clearTimeout(i.idleTimer); i.idleTimer = undefined; i.idleAt = null; }
  function scheduleIdle(i: Inst) {
    clearIdle(i);
    if (i.slots.running > 0 || i.state !== "ready" || closingAll) return;
    const s = a?.store.get(i.id);
    const ms = o.idleMs ?? (s ? s.limits.idleMin * 60_000 : 0);
    if (ms <= 0) return;
    i.idleAt = Date.now() + ms;
    i.idleTimer = setTimeout(() => {
      if (insts.get(i.id) !== i || i.slots.running > 0 || i.state !== "ready") return;
      o.log(`mcp ${i.id}: stopped (idle)`);
      void stopInst(i.id).then(changed);
    }, ms);
    (i.idleTimer as any).unref?.();
  }
  async function takeSlot(i: Inst, signal?: AbortSignal): Promise<void> {
    await i.slots.take(signal);
    clearIdle(i);
  }
  function giveSlot(i: Inst): void {
    i.slots.give();
    i.lastUsedAt = Date.now();
    if (i.slots.running === 0) scheduleIdle(i);
  }
  /** The client the agent gets: callTool takes a slot, checks the config again, and maps a crash to mcp_exited. */
  function wrap(i: Inst, client: Client): Client {
    return new Proxy(client, {
      get(t, p, r) {
        if (p !== "callTool") return Reflect.get(t, p, r);
        return async (...args: any[]) => {
          await takeSlot(i, args[1]?.signal);
          try {
            gate(i.id); // the guards once more, now that the call has its slot (a refusal stops the instance)
            if (i.crashed) throw exitedError(i.crashed);
            if (i.closed) throw i.closed;
            const out = await (t.callTool as any).apply(r, args);
            connWorks(i);
            return out;
          } catch (e) {
            if (i.crashed && !(e instanceof McpRefused)) throw exitedError(i.crashed);
            throw e;
          } finally { giveSlot(i); }
        };
      },
    });
  }

  /**
   * Starts an instance or joins the one running or starting (§3.6: concurrent starts of one id share one start). After
   * the SDK's load (and, for a docker server, the boot reap of containers: the only awaits before the instance is in the
   * map) the gate and the map are read again, so two starts that both passed the first check make one transport.
   * `person`: Start, Test or Restart (a broken server or a backoff starts again); a call (acquire) waits for a short
   * backoff and is refused during a long one or while broken.
   */
  async function startInst(id: string, person: boolean): Promise<Inst> {
    const first = gate(id);
    await load();
    if (first.stdio?.launch.kind === "docker") await reaping; // (Stage 3.7d) the boot reap of containers first
    let waitedSince = 0;
    let server: McpServer;
    for (;;) {
      // (close() stops what is in the table: a start before it — the load, a reap, a backoff, the running cap — starts nothing)
      if (closingAll) throw refuse(McpRefused, "mcp_spawn_failed", "MCP is stopping");
      server = gate(id);
      const hash = hashOf(server);
      const cur = insts.get(id);
      if (cur?.state === "ready" && cur.client) {
        if ((cur.hash === hash && cur.protocol === protocolOf(server)) || cur.slots.running > 0) return cur;
        o.log(`mcp ${id}: restarted with its new config`);
        await stopInst(id); // stale and idle: the next use starts the new config
        continue;
      }
      if (cur?.starting) { await cur.starting; continue; }
      const c = crashes.get(id);
      if (c && (person || c.hash !== hash)) crashes.delete(id);
      else if (c?.broken) throw refuse(McpRefused, "mcp_broken", "the MCP server keeps failing; start it again in Settings > MCP");
      else if (c && c.until > Date.now()) {
        const left = c.until - Date.now();
        if (left > MCP_BACKOFF_WAIT_MS) throw refuse(McpRefused, "mcp_backoff", `the MCP server crashed; it can start again in ${Math.ceil(left / 1000)} s`, { params: { retryInSec: Math.ceil(left / 1000) } });
        await Bun.sleep(left);
        continue;
      }
      const running = [...insts.values()].filter((i) => i.id !== id && (i.state === "ready" || i.state === "starting"));
      if (running.length >= maxRunning) {
        const lru = running.filter((i) => i.state === "ready" && i.slots.running === 0).sort((x, y) => (x.lastUsedAt ?? x.since) - (y.lastUsedAt ?? y.since))[0];
        if (lru) { o.log(`mcp ${lru.id}: stopped (${maxRunning} servers running; it was the least recently used idle one)`); await stopInst(lru.id); continue; }
        waitedSince ||= Date.now();
        if (Date.now() - waitedSince >= waitRunningMs) throw refuse(McpRefused, "mcp_too_many_running", `${maxRunning} MCP servers are running and busy`);
        await Bun.sleep(50);
        continue;
      }
      break;
    }
    const kind = kindOf(server); // (wave 7.6) a server of an SSH host never starts on this computer's kinds
    const factory = own.get(kind) ?? kinds.get(kind);
    if (!factory) throw refuse(McpRefused, "mcp_transport_missing", `the ${kind} transport is not available in this build`);
    const { store, projects } = need();
    const project = server.scope === "project" ? projects.get(server.projectId!) ?? null : null;
    // (Stage 10.5v, D522) this computer's npm / PyPI / docker server: its runtimes as found now (an update or move of
    // node, npx, uvx or docker since the save needs no new approval)
    if (!server.remote) server = runtimesNow(server, { env, runtimes: store.doc().runtimes, projectPaths: projectList().map((p) => p.path) });
    const inst: Inst = { id, project: server.projectId ?? null, state: "starting", since: Date.now(), lastUsedAt: null, error: null, serverInfo: null, hash: hashOf(server), protocol: protocolOf(server), slots: new Semaphore(perInstance), idleAt: null };
    insts.set(id, inst);
    changed();
    const stoppedMeanwhile = () => refuse(McpRefused, "mcp_spawn_failed", "the MCP server was stopped while it started");
    // (Stage 9.6f) the connect attempt a transport belongs to: a first process that ends after refusing initialize is
    // not the instance's crash (its second attempt runs)
    let attempt = 0;
    const hostFor = (n: number): HostContext => ({ ...host, exited: (e) => { if (n === attempt) onExit(inst, e); } });
    const host: HostContext = {
      env, mp, messageMax: o.messageMax ?? MCP_LIMITS.stdioMessageBytes,
      projectPaths: () => projectList().map((p) => p.path),
      recheck: () => {
        store.check();
        const s = store.get(id);
        if (!s) throw refuse(McpRefused, "no_such_mcp", "no such MCP server");
        const r = statusRefusal(self.statusOf(s));
        if (r) throw r;
      },
      stderr: (line) => pushStderr(id, line),
      exited: (e) => onExit(inst, e),
      grace: () => (closingAll ? teardown : grace),
      once,
      notePin: (isChanged) => self.notePin(id, isChanged),
    };
    let spawned = false;
    inst.starting = (async () => {
      try {
        const { Client: ClientCtor } = await import("@modelcontextprotocol/client");
        const ssh = server.remote ? a?.hosts?.side?.(server.remote.hostId, person) : undefined;
        const deadline = Date.now() + server.limits.startSec * 1000;
        /**
         * One connect: a transport from the kind's factory and a client on it. `modern`: the stateless revision pinned
         * (Stage 9.6f, D453: server/discover instead of initialize, the per-request _meta; the SDK opens the tool-change
         * subscription when the server offers it); otherwise the 2025 initialize, byte for byte as before.
         */
        const connect = async (modern: boolean): Promise<{ client: Client; transport: Transport }> => {
          const n = ++attempt;
          const transport = await factory({ server, project, secrets: store.secretValues(id), paths: o.paths, log: o.log, host: hostFor(n), ...(ssh ? { ssh } : {}) });
          inst.transport = transport;
          spawned = true;
          if (inst.stopped) throw stoppedMeanwhile();
          const client: Client = new ClientCtor({ name: "piayn", version: "1" }, {
            capabilities: {}, jsonSchemaValidator: NOOP_VALIDATOR as any,
            // a server that advertises tools.listChanged: its new list into the cache (Stage 3.7f)
            listChanged: { tools: { debounceMs: 500, onChanged: (err: unknown, tools: unknown) => { if (!err && tools && insts.get(id) === inst && inst.client === client) takeList(id, tools, client); } } },
            ...(modern ? { versionNegotiation: { mode: { pin: MCP_MODERN } } } : {}),
          } as any);
          // (Stage 3.7j) the connection's own errors (piayn's codes: http.ts maps every one, stdio.ts's kill reasons) show
          // on the card and in event: mcp; its end outside a stop makes the row "error" and the next use connects again
          client.onerror = (e: unknown) => onConnError(inst, e);
          client.onclose = () => { if (inst.client === client) onClosed(inst, server.transport); };
          inst.client = client; // before connect: a stop meanwhile closes it (the connect then fails)
          await withTimeout(client.connect(transport), Math.max(1000, deadline - Date.now()), "mcp_start_timeout");
          return { client, transport };
        };
        let made: { client: Client; transport: Transport };
        try {
          made = await connect(inst.protocol === MCP_MODERN);
        } catch (e) {
          // (Stage 9.6f, D453) a server that refuses initialize as a 2026-07-28 server does: once more with that revision on
          // a new transport (stdio, docker and an SSH host's server start again: pi-coding-agent's restart; HTTP is a new
          // request). Its first error is the one reported when that fails too.
          if (inst.protocol === MCP_MODERN || inst.stopped || !initRefused(e)) throw e;
          o.log(`mcp ${id}: initialize refused (${maskClip(String((e as any)?.code ?? ""), 40)}); trying MCP ${MCP_MODERN}`);
          try { await inst.client?.close(); } catch {}
          try { await inst.transport?.close(); } catch {}
          inst.crashed = undefined;
          try {
            made = await connect(true);
          } catch (e2: any) {
            o.log(`mcp ${id}: MCP ${MCP_MODERN} failed too (${maskClip(String(e2?.code ?? e2?.message ?? e2), 120)})`);
            if (e2 instanceof McpRefused && e2.code !== "mcp_spawn_failed") throw e2; // (the second process's own failure: its exit, a timeout)
            throw e;
          }
        }
        const { client, transport } = made;
        if (inst.crashed) throw exitedError(inst.crashed); // it ended right after initialize (onExit left it to this path)
        // (Stage 7.6d, D397) the connection closed right after initialize (an SSH channel): the transport says so
        const closedMeanwhile = (transport as { failure?(): McpRefused | undefined }).failure?.();
        if (closedMeanwhile) throw closedMeanwhile;
        if (inst.stopped || insts.get(id) !== inst) throw stoppedMeanwhile();
        const info: any = client.getServerVersion?.() ?? null;
        // (Stage 3.7r) the protocol version initialize settled on (a date, YYYY-MM-DD; anything else is left out)
        const pv: unknown = (client as any).getNegotiatedProtocolVersion?.();
        const protocol = typeof pv === "string" && /^\d{4}-\d{2}-\d{2}$/.test(pv) ? pv : "";
        // (Stage 9.6f) a 2026-07-28 server's identity is optional (server/discover's _meta): the revision still shows
        inst.serverInfo = info || protocol >= MCP_MODERN ? { name: maskClip(String(info?.name ?? ""), 100), version: maskClip(String(info?.version ?? ""), 50), protocol } : null;
        inst.proxy = wrap(inst, client);
        inst.state = "ready";
        inst.since = inst.readyAt = Date.now();
        scheduleIdle(inst);
        void listInst(inst); // the tools into the cache (Stage 3.7f; a call does not wait for it)
        if ((client as any).getProtocolEra?.() === "modern" && client.getServerCapabilities?.()?.tools?.listChanged) void watchList(inst, client);
      } catch (e0: any) {
        // (Stage 4.7v) a process that ended before initialize can fail the connect (EPIPE, a closed connection) before
        // its exit lands: wait for that exit (bounded; only when the transport sees it ending) so the failure is
        // mcp_exited with its code, not mcp_spawn_failed from the first symptom
        if (spawned && !inst.stopped && !inst.crashed) {
          try { await (inst.transport as { exitedWithin?(ms: number): Promise<boolean> } | undefined)?.exitedWithin?.(EXIT_SETTLE_MS); } catch {}
        }
        // (Stage 7.6d, D397) the transport's own account of a connect that failed under it (an SSH connection that closed
        // before initialize: mcp_ssh_closed, a refusal, not a crash)
        const byTransport = spawned && !inst.stopped && !inst.crashed && !(e0 instanceof McpRefused) ? (inst.transport as { failure?(): McpRefused | undefined } | undefined)?.failure?.() : undefined;
        const e: any = byTransport ?? e0;
        const err: McpRefused = inst.stopped ? stoppedMeanwhile() : inst.crashed ? exitedError(inst.crashed) : e instanceof McpRefused ? e : refuse(McpRefused, "mcp_spawn_failed", String(e?.message ?? e));
        inst.state = "error";
        inst.error = errorOf(err);
        try { await inst.client?.close(); } catch {}
        try { await inst.transport?.close(); } catch {}
        inst.client = undefined;
        // a server that ran and did not come up counts as a crash before initialize (backoff, then broken); a refusal
        // before the spawn (the guards again, a missing program) is the config's, not a crash
        const ran = spawned && !inst.stopped && (!(e instanceof McpRefused) || !!inst.crashed || PROCESS_FAILURES.has(err.code));
        if (ran) { recordCrash(inst, err, true); if (insts.get(id) === inst) insts.delete(id); }
        throw e instanceof McpRefused || inst.stopped || inst.crashed ? err : refuse(McpRefused, "mcp_spawn_failed", "the MCP server did not start");
      } finally {
        inst.starting = undefined;
        changed();
      }
    })();
    await inst.starting;
    return inst;
  }
  /**
   * (Stage 9.6f, D453) A 2026-07-28 server sends tool-list changes only on a subscriptions/listen stream (the SDK opened
   * the first at connect: autoOpenedSubscription). While `client` is the instance's, one stays open: when it ends (the
   * server closed it, the stream broke, a cap cut it) it opens again after 1, 5, 30 s by the ends in a row and the tools
   * are listed again (changes in between were missed); after the last wait it is left until the next start, as
   * pi-coding-agent 1.8.0 does. A stop or a closed connection ends the loop.
   */
  async function watchList(i: Inst, client: Client): Promise<void> {
    const current = () => insts.get(i.id) === i && !i.stopped && !i.closed && i.client === client && i.state === "ready";
    const waits = o.listenRetryMs ?? MCP_LISTEN_RETRY_MS;
    const last = waits[waits.length - 1] ?? 0;
    let sub: any = (client as any).autoOpenedSubscription;
    let ends = 0;
    for (let opened = 0; current(); opened++) {
      const at = Date.now();
      try {
        sub ??= await (client as any).listen({ toolsListChanged: true }, { timeout: MCP_TEST_TIMEOUT_MS });
        if (!sub.honoredFilter?.toolsListChanged) { void sub.close().catch(() => {}); return; }
        if (opened > 0 && current()) void listInst(i);
        await sub.closed;
      } catch {} // (a listen that failed opens again like one that ended)
      sub = undefined;
      ends = Date.now() - at > last ? 1 : ends + 1;
      const wait = waits[ends - 1];
      if (wait === undefined || !current()) return;
      await new Promise<void>((r) => { const t = setTimeout(r, wait); (t as any).unref?.(); });
    }
  }
  /** Stops an instance (a running one, or one still starting: its start closes what it made and fails). */
  async function stopInst(id: string): Promise<void> {
    const i = insts.get(id);
    if (!i) return;
    insts.delete(id);
    i.stopped = true;
    i.state = "stopping";
    clearIdle(i);
    if (i.errTimer) { clearTimeout(i.errTimer); i.errTimer = undefined; }
    const starting = i.starting;
    try { await i.client?.close(); } catch {}
    try { await i.transport?.close(); } catch {}
    // a start in flight settles (closing what it made) before the stop answers; a factory that hangs is not waited for long
    if (starting) await Promise.race([starting.catch(() => {}), Bun.sleep(stopWaitMs)]);
    pruneAfter(id);
    changed();
  }
  /** (Stage 3.7d) An instance went: install folders but the recorded one go (an update's old version), unless a job runs. */
  function pruneAfter(id: string): void {
    tidyNpx();
    if (job?.id === id || insts.has(id)) return;
    try { pruneInstalls(mp, id); } catch {}
  }
  /**
   * (Stage 10.4u, SR4 O5) npx's folders of npm specs no server of this computer runs (a deleted server's, an old
   * version's) go after a server is deleted or an instance ends (install.ts pruneNpx). Nothing goes while a command
   * server is there (it may run npx itself with the same cache), a run of an older config (or of a server gone) is up
   * (its spec is not the list's), or the config cannot be read.
   */
  function tidyNpx(): void {
    try {
      if (!a) return;
      const local = a.store.list().filter((s) => !s.remote && s.transport === "stdio" && !!s.stdio);
      if (local.some((s) => s.stdio!.launch.kind === "command")) return;
      for (const i of insts.values()) { const s = a.store.get(i.id); if (!s || hashOf(s) !== i.hash) return; }
      const used = local.flatMap((s) => { const l = s.stdio!.launch; return l.kind === "npm" ? [npmSpecOf(l)] : []; });
      const n = pruneNpx(mp, used);
      if (n) o.log(`mcp: ${n} npx folder(s) no server runs removed`);
    } catch {}
  }
  return self;
}
