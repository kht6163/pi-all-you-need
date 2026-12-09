/**
 * MCP contract (Stage 3.7a, D133; docs/mcp-design.md §2.2, §2.4, §2.7, §2.9, §2.11): the shapes and constants every
 * MCP stage builds on — server ids and names, the stored config (`McpServer`, `McpDoc`), the defaults and ranges of the
 * per-server limits, the fixed caps (`MCP_LIMITS`), the config and runtime states, the UI view (`McpView`), the SSE
 * `event: mcp` payload, the route bodies, and the full list of error codes (`MCP_ERRORS`, i18n `err.<code>`).
 *
 * Types and constants only: no runtime code, and no import of the MCP SDK (the modules that use the SDK load it with a
 * dynamic `import()` when the first instance starts, so a checkout without the dependency still serves; §2.1). Later
 * stages use only the codes listed here; a new code goes through log-pending and the integrator (§2.11, §8.2).
 */

// ---- ids and names (§2.2)

/** A server's immutable id ("m" + 10 of [a-z0-9], the shape of PROJECT_ID in src/projects.ts): every file, process and cache key. */
export const MCP_ID = /^m[a-z0-9]{10}$/;
/**
 * A server's name (1-20 characters, checked with MCP_NAME_MAX): lowercase words joined by single "-"; no "_" and no
 * "--", so the tool prefix key (the name with "-" -> "_") never holds "__" and `mcp__<key>__<tool>` parses one way.
 */
export const MCP_NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
export const MCP_NAME_MAX = 20;
/** Tool filter entries (`tools.disabled`, `tools.readOnly`): an original tool name, or a prefix ending in "*". */
export const MCP_TOOL_PATTERN = /^[A-Za-z0-9_.-]{1,128}\*?$/;
/** The one project placeholder in args and plain env values (project servers only; §2.8). */
export const MCP_PROJECT_PLACEHOLDER = "${project}";

// ---- stored config (§2.4: data/mcp.json, no secret values)

/** An env entry: plain (the value lives in mcp.json and in the launch hash) or secret (the value only in mcp-secrets.json). */
export type EnvEntry =
  | { name: string; secret: false; value: string }
  | { name: string; secret: true };

/** What is launched. npm / pypi versions are exact versions; a docker digest is the one the user gave. */
export type LaunchSpec =
  | { kind: "npm"; package: string; version: string; bin?: string; args: string[] }
  | { kind: "pypi"; package: string; version: string; bin?: string; with: string[]; python?: string; args: string[] }
  | { kind: "docker"; image: string; tag: string; digest?: string; flags: string[]; args: string[] }
  | { kind: "command"; command: string; args: string[] };
export type LaunchKind = LaunchSpec["kind"];
export const LAUNCH_KINDS = ["npm", "pypi", "docker", "command"] as const satisfies readonly LaunchKind[];

/**
 * (wave 7.6, D392) "host": a server of one SSH host (McpServer.remote), offered to every remote project on it; a
 * "project" server of a remote project runs on its host too (remote set). "global" servers run on this computer.
 */
export type McpScope = "global" | "host" | "project";
export const MCP_SCOPES = ["global", "host", "project"] as const satisfies readonly McpScope[];
/**
 * (wave 7.6, D392) Where a server of an SSH host runs: the host's id and its destination as it was when the server was
 * made (a host's destination never changes: a new destination is a new host), so the approval hash needs no host list.
 */
export type McpRemote = { hostId: string; dest: string };
/**
 * (wave 7.6, D401 as the user turned it, 2026-12-03) The host platforms a remote stdio server runs on; another one is
 * the config state remote_unsupported {what: <os>}. (Stage 7.6h) Windows too: the helper spawns it directly in a job
 * object (src/ssh/remote-mcp.ts, src/ssh/remote-winjob.ts).
 */
export const MCP_REMOTE_STDIO_OS: readonly string[] = ["linux", "darwin", "windows"];
export type McpTransport = "stdio" | "http";
/** The address class an http server's origin resolved to, fixed when it is saved or approved (§4.2). */
export type McpNet = "public" | "loopback" | "tailnet" | "private";
export const MCP_NETS = ["public", "loopback", "tailnet", "private"] as const satisfies readonly McpNet[];
/**
 * The host paths the server resolved and recorded (realpaths; in the launch hash). A remote server's (wave 7.6) are its
 * host's realpaths; npx and uvx only there (the remote npm / pypi kinds run them, D400).
 */
export type ResolvedPaths = { command?: string; node?: string; npm?: string; uv?: string; docker?: string; npx?: string; uvx?: string };
export const RESOLVED_KEYS = ["command", "node", "npm", "uv", "docker", "npx", "uvx"] as const satisfies readonly (keyof ResolvedPaths)[];
export type McpLimitValues = { startSec: number; callSec: number; callMaxMin: number; idleMin: number; outputKiB: number };
export type ToolExposure = "auto" | "inline" | "deferred";

export type McpStdio = {
  launch: LaunchSpec;
  env: EnvEntry[];
  /** Server env variables handed on by name (a denylist applies, §3.3). */
  passEnv: string[];
  /** "project" only for a project server. */
  cwd: "neutral" | "project";
  /** npm lifecycle scripts at install (default false: --ignore-scripts). */
  allowInstallScripts: boolean;
  /** uv sdist builds at install (default false: UV_NO_BUILD=1). */
  allowBuild: boolean;
  /** git fsmonitor and hooks in repositories the server opens (default false). */
  allowRepoHooks: boolean;
  /** The user's acknowledgement that args or mounts reach $PIAYN_HOME and the like (default false; never unattended). */
  reachesHome: boolean;
  resolved: ResolvedPaths;
};

export type McpHttp = {
  /** scheme://host:port (shown and hashed); the full URL with path and query is a secret (mcp-secrets.json). */
  origin: string;
  net: McpNet;
  auth: "none" | "bearer";
  /** Header names only: the values are secrets bound to the origin. */
  headers: { name: string }[];
  /** Legacy SSE transport: always false in the first phase (§4.6). */
  legacySse: boolean;
};

export type McpServer = {
  id: string;
  name: string;
  /** Immutable. */
  scope: McpScope;
  /** Set exactly when scope is "project". Immutable. */
  projectId?: string;
  /**
   * (wave 7.6, D392) Set exactly when scope is "host", or scope is "project" and the project is an SSH remote one (the
   * routes fill it from the host; a request never gives it). Immutable; in the approval hash.
   */
  remote?: McpRemote;
  /** Immutable. */
  transport: McpTransport;
  /** false for a new server. */
  enabled: boolean;
  stdio?: McpStdio;
  http?: McpHttp;
  /** +1 on reinstall, update and "trust the current file" (§3.7): in the hash, so each needs a new approval. */
  install: { seq: number };
  limits: McpLimitValues;
  tools: { exposure: ToolExposure; disabled: string[]; readOnly: string[] };
  /** Offered in turns a person did not start (default false, §5.9). */
  unattended: boolean;
  /** The server's initialize instructions go into the prompt (default true for stdio, false for http). */
  instructions: boolean;
  /** Pattern masking of results (default true, §5.5). */
  maskPatterns: boolean;
  /**
   * (Stage 9.6f, D453) "2026-07-28": speak only the stateless MCP revision with this server (no initialize). Absent: auto
   * (initialize first; a server that refuses it is spoken to with 2026-07-28). Outside the hash (the same launch).
   */
  protocol?: typeof MCP_MODERN;
  /**
   * The confirm-dialog approval (both auth modes; written only by the approve route; outside the hash; cleared by ack).
   * (Stage 10.7a, D531) `runtimes`: the runtime paths a person set that this approval covers (approvalRuntimes: Settings
   * > MCP's node / uv / docker, an SSH host's runtime as `helper`), written by every approval since 10.7a ({} when none);
   * absent on one an older piayn wrote (taken as {} until the upgrade's mark, the store's markApprovals (src/mcp/store.ts)).
   * (Stage 10.7g, SR8 F1, SR5b O2) `legacy`: written only by that mark (once per record), the rule its hash is under when
   * that is not the hash of now with these runtimes — "bare" (D522's), "older" (before 10.5v), "changed" (none held at
   * the mark: only the hash of now can approve it). Absent: the hash of now (every approval since 10.7a).
   */
  approval?: { hash: string; at: number; runtimes?: Record<string, string>; legacy?: ApprovalLegacy };
  createdAt: number;
  updatedAt: number;
  rev: number;
};
/** (Stage 10.7g) McpServer.approval.legacy's values. */
export const APPROVAL_LEGACY = ["bare", "older", "changed"] as const;
export type ApprovalLegacy = (typeof APPROVAL_LEGACY)[number];

/** (Stage 9.6f, D453) The stateless MCP revision (no initialize, per-request _meta, server/discover, subscriptions/listen). */
export const MCP_MODERN = "2026-07-28" as const;

export type McpProjectPrefs = { disabledGlobals: string[] };
export type McpRuntimes = { node?: string; uv?: string; docker?: string };
/**
 * (Stage 10.7a, D531) What an approval reads besides the server: the runtime paths a person set — Settings > MCP's
 * (McpDoc.runtimes) and an SSH host's `runtime` (src/ssh/types.ts SshHost.runtime; undefined: none set, or no such host).
 */
export type ApprovalCtx = { runtimes: McpRuntimes; hostRuntime: (hostId: string) => string | undefined };
export type McpDoc = { version: 1; servers: McpServer[]; projects: Record<string, McpProjectPrefs>; runtimes: McpRuntimes };
export const MCP_DOC_VERSION = 1;

/** data/mcp-secrets.json (600, never backed up, §2.3). The values never leave the server. */
export type McpSecretsDoc = {
  version: 1;
  servers: Record<string, { env?: Record<string, string>; headers?: Record<string, string>; bearer?: string; url?: string; origin?: string }>;
};
/** data/mcp-state.json: the sha256 of the two files the server last wrote or accepted (configChanged, §2.3). */
export type McpStateDoc = { mcpSha: string; secretsSha: string };

// ---- per-server limits: defaults and ranges (§2.4, one table every area uses)

export const MCP_LIMIT_DEFAULTS: McpLimitValues = { startSec: 30, callSec: 120, callMaxMin: 30, idleMin: 10, outputKiB: 64 };
/** initialize timeout of a docker server (pulls and starts a container). */
export const MCP_DOCKER_START_SEC = 120;
/** Inclusive ranges. idleMin 0 = keep the server running while piayn runs. */
export const MCP_LIMIT_RANGES: { [K in keyof McpLimitValues]: { min: number; max: number } } = {
  startSec: { min: 1, max: 180 },
  callSec: { min: 1, max: 1800 },
  callMaxMin: { min: 1, max: 30 },
  idleMin: { min: 0, max: 1440 },
  outputKiB: { min: 8, max: 512 },
};

// ---- fixed caps (§2.4 MCP_LIMITS, with the fixed message and result caps of the defaults table)

const KiB = 1024;
const MiB = 1024 * KiB;
export const MCP_LIMITS = {
  /** global + project servers together. */
  servers: 64,
  args: 64,
  argChars: 4096,
  commandChars: 4096,
  env: 64,
  envValueBytes: 32 * KiB,
  passEnv: 32,
  headers: 16,
  headerValueBytes: 8 * KiB,
  /** A header name is an RFC 7230 token of at most this many characters. */
  headerNameChars: 64,
  originChars: 2048,
  secretsPerServer: 32,
  secretsTotal: 512,
  /** tools.disabled and tools.readOnly, each (entries match MCP_TOOL_PATTERN). */
  toolFilters: 256,
  requestBodyBytes: 256 * KiB,
  importTextBytes: 64 * KiB,
  importServers: 20,
  /** One JSON-RPC message (a line on a stdio server's stdout, §3.2). */
  stdioMessageBytes: 16 * MiB,
  /** One JSON-RPC message from an http server, after decompression (§4.3). */
  httpMessageBytes: 10 * MiB,
  /** The text of one tool result, summed, before conversion (§5.5). */
  rawResultBytes: 4 * MiB,
} as const;

// ---- states (§2.7)

/**
 * configStatus(server, ctx): the first that holds, in this order (approval comes before install). (Stage 6.5k, D354:
 * unsafe_project, with McpView.unsafe and the code mcp_unsafe_project, is no longer produced — the unsafe-project guard
 * is gone; Stage 6.6q took the names, and McpListResponse.unsafe, out of the contract and the UI: no stored state holds
 * them.)
 */
/**
 * (wave 7.6) A server of an SSH host: ssh_off (the ssh switch is off), no_host (its host is gone; the server goes with
 * it, D403), remote_unsupported {what} (a stdio server on a platform MCP_REMOTE_STDIO_OS does not name). Its
 * needs_install is "no program pin" and pin_changed "the last start found another file" (the pin is taken at the
 * approval, D396); unsafe_arg and command_moved never hold for it (nothing of it is on this computer).
 */
export const MCP_CONFIG_STATES = [
  "switch_off", "disabled", "ssh_off", "no_host", "file_unusable", "config_changed", "needs_value", "needs_approval",
  "remote_unsupported", "unsafe_arg", "command_moved", "needs_install", "pin_changed", "ok",
] as const;
export type McpConfigState = (typeof MCP_CONFIG_STATES)[number];
/** configStatus's answer; params by state: needs_value {names}, unsafe_arg {index}, command_moved {what}, remote_unsupported {what}. */
export type McpConfigStatus =
  | { config: "needs_value"; params: { names: string[] } }
  | { config: "unsafe_arg"; params: { index: number } }
  | { config: "command_moved"; params: { what: string } }
  | { config: "remote_unsupported"; params: { what: string } }
  | { config: Exclude<McpConfigState, "needs_value" | "unsafe_arg" | "command_moved" | "remote_unsupported">; params?: undefined };

/** A running instance's state (McpManager). http uses "starting" for connecting and "stopped" for idle (one enum). */
export const MCP_INSTANCE_STATES = [
  "stopped", "starting", "ready", "stopping", "backoff", "broken", "installing", "install_failed", "error",
] as const;
export type McpInstanceState = (typeof MCP_INSTANCE_STATES)[number];

/** Where a turn came from (§5.9 mcpOrigin): anything but "person" closes the unattended gate. */
/** ("background": a background task's message when it ended, Stage 3.9z, D184; no person sent it.) */
/** ("unknown": a message no path marked, Stage 6.0g, D332: fail closed, never a person's.) */
export type McpOrigin = "person" | "webhook" | "pr-watch" | "schedule" | "team" | "subagent" | "pip" | "background" | "unknown";

// ---- the view the UI reads (§2.9 McpView; no OS pid, path, URL path or query, session id or secret value)

export type SecretRef = { name: string; set: boolean; short: boolean };
export const MCP_WARNINGS = [
  "agent_writable_file", "docker_privileged", "docker_host_mount", "docker_socket", "docker_host_net", "cleartext", "shared_global",
  "shared_host", // (wave 7.6) a host's stdio server: one process every remote project on the host shares
] as const;
export type McpWarning = (typeof MCP_WARNINGS)[number];
export type McpEffective = "on" | "off" | "off-here" | "shadowed" | "switch-off";
export type McpToolState = "ok" | "changed" | "new" | "schema_rejected" | "duplicate";
export type McpInstallState = "none" | "needed" | "installing" | "installed" | "failed";

export type McpInstanceView = {
  project: string | null;
  state: McpInstanceState;
  since: number;
  lastUsedAt: number | null;
  idleStopAt: number | null;
  /**
   * `params`: the code's own params as the manager recorded them (mcp_runtime_missing {runtime}, mcp_exited {code} or
   * {signal}, mcp_http_error {status}; Stage 3.7k) — GET only: event: mcp carries the code alone.
   */
  error: null | { code: McpErrorCode; text: string; at: number; params?: Record<string, unknown> };
  /** Seconds until the next start; set only in "backoff" (§2.7 backoff {retryInSec}, the card shows "in n s"). */
  retryInSec?: number;
  serverInfo: null | { name: string; version: string; protocol: string };
  /** Runs an older config: applied on restart. */
  stale: boolean;
  reconnects?: { used: number; budget: number };
  /**
   * (Stage 3.7j) Set on an "error" row whose connection closed while it ran (not a failed start): the next use connects
   * again, so the model's prompt does not call the server unavailable.
   */
  closed?: true;
  /**
   * (Stage 3.7u) Set on the "error" row of an auto-list that failed (manager.autoList, GET only): the card shows it as a
   * failed Test, but the model's prompt does not call the server unavailable for it (the next call starts it as usual).
   */
  autoList?: true;
};

export type McpToolView = {
  name: string;
  original: string;
  title: string;
  /** At most 300 characters; shown as textContent only. */
  description: string;
  readOnlyHint: boolean;
  destructiveHint: boolean;
  openWorldHint: boolean;
  disabled: boolean;
  readOnly: boolean;
  /** changed and new tools are offered too: the state is only a badge (§5.10). */
  state: McpToolState;
  reason?: string;
  /** The definition a person last saw (acked). */
  previous?: { description: string; schemaChanged: boolean };
};

/** The tools' list from the cache (src/mcp/tool-cache.ts view). */
export type McpToolsView = { list: McpToolView[]; at: number | null };

export type McpView = {
  id: string;
  name: string;
  scope: McpScope;
  projectId: string | null;
  projectName: string | null;
  /** (wave 7.6) Where a server of an SSH host runs (name null: the host is gone); null for this computer's. */
  host: { id: string; name: string | null; dest: string } | null;
  transport: McpTransport;
  enabled: boolean;
  launch?: {
    kind: LaunchKind;
    /** e.g. "npx @scope/pkg@1.2.3 --flag": no secret. */
    display: string;
    package: string | null;
    version: string | null;
    image: string | null;
    /** (Stage 10.5v) a docker image: its tag, and its digest when written @sha256 (null: runs the tag) */
    tag?: string | null;
    digest?: string | null;
    args: string[];
    cwd: "neutral" | "project";
    flags: string[];
    /**
     * (Stage 10.4u, SR4 O1) npm / PyPI: the bin, `--with` and `--python` (else null, [], null) — the edit form shows the
     * line a typed version makes (web/lib/mcp.ts mcpLaunchLine, as src/mcp/import.ts launchDisplay).
     */
    bin: string | null;
    with: string[];
    python: string | null;
  };
  http?: { origin: string; net: McpNet; cleartext: boolean; auth: "none" | "bearer" };
  secrets: { env: SecretRef[]; headers: SecretRef[]; bearer?: SecretRef };
  /** Plain entries only. */
  env: { name: string; value: string }[];
  passEnv: string[];
  opts: { allowInstallScripts: boolean; allowBuild: boolean; allowRepoHooks: boolean; reachesHome: boolean };
  warnings: McpWarning[];
  /**
   * The full hash and spec come from GET /api/mcp/<id>/approve (when the confirm dialog opens). "changed": an approval
   * is recorded but for another hash (a hashed field changed since; Stage 3.7k) — revoke and ack remove the record.
   */
  approval: { state: "approved" | "changed" | "needed" | "not_needed"; at?: number; hash12: string };
  status: McpConfigStatus;
  install: {
    state: McpInstallState;
    version: string | null;
    digest12: string | null;
    at: number | null;
    error: string | null;
    /** (Stage 3.7m) The failure's params ("failed" only): mcp_install_failed {pull} for a docker image no registry served. */
    params?: Record<string, unknown>;
    check: null | { latest: string | null; at: number; error: string | null };
  };
  effective?: McpEffective;
  shadowedBy?: string;
  projectsOff: string[];
  instances: McpInstanceView[];
  /** `disabled` / `readOnly`: the stored filter entries as they are (names and `x*` prefixes; Stage 3.7k). */
  tools: McpToolsView & { disabled: string[]; readOnly: string[] };
  unattended: boolean;
  instructions: boolean;
  maskPatterns: boolean;
  /** (Stage 9.6f, D453) "auto" or "2026-07-28" (the stateless revision only). */
  protocol: "auto" | typeof MCP_MODERN;
  limits: McpLimitValues;
  rev: number;
};

export type McpRuntimeName = "node" | "npm" | "uv" | "docker";
/** Where a runtime came from (§3.7.2 resolveRuntime): PIAYN_MCP_<NAME>, McpDoc.runtimes, or the server's PATH. */
export type McpRuntimeView = { path: string; version: string | null; source: "env" | "doc" | "path" };

/** (wave 7.6) An SSH host as Settings > MCP lists it: no secret, its transport state (and reason) only. */
export type McpHostView = { id: string; name: string; dest: string; os: string | null; state: string; reason?: string };

/**
 * GET /api/mcp[?project=<pid> | ?host=<hostId>]. (wave 7.6) ?project= of a remote project: the global servers, its host's
 * and its own, `effective` over the three; ?host=: the global servers (to read) and the host's, no `effective`.
 */
export type McpListResponse = {
  enabled: boolean;
  auth: "off" | "token";
  fileProblem?: "unreadable" | "newer";
  configChanged?: { at: number };
  limits: typeof MCP_LIMITS;
  rev: number;
  boot: string;
  /** The runtime binaries found (realpaths are hashed, so the approver sees them here and in the approve spec). */
  runtimes: Record<McpRuntimeName, McpRuntimeView | null>;
  /**
   * (Stage 10.7a, D531) The runtime paths set in Settings > MCP (absent: none) and how many approved servers of this
   * computer have each in their approval (changing or clearing it: that many need approving again).
   */
  runtimeSet?: Partial<Record<"node" | "uv" | "docker", { path: string; servers: number }>>;
  servers: McpView[];
  effective?: { id: string; source: McpScope; shadows?: string }[];
  /** (wave 7.6) The ssh switch. */
  ssh: boolean;
  /** (wave 7.6) The SSH hosts (only while the ssh switch is on). */
  hosts?: McpHostView[];
};

/**
 * GET /api/mcp/<id>/approve: what the confirm dialog shows. `spec` is approvalSpec(server, doc) exactly as hashed
 * (no secret value), `hash` the full sha256 of its canonical JSON; `notes` is display-only and outside the hash.
 */
export type McpApproveInfo = {
  hash: string;
  spec: Record<string, unknown>;
  /** host (wave 7.6): the SSH host a remote server runs on (name null: gone). */
  notes: { projectName: string | null; warnings: McpWarning[]; needed: boolean; host?: { name: string | null; dest: string } };
};
/** POST /api/mcp/<id>/approve: the hash the dialog got, or null to revoke. */
export type McpApproveBody = { hash: string | null };
/** POST /api/mcp/ack: accept a change the server did not write (clears every approval). */
export type McpAckBody = { at: number };
/** POST /api/mcp/<id>/test. */
export type McpTestResult = { ok: boolean; serverInfo: McpInstanceView["serverInfo"]; tools: McpToolView[]; ms: number };

/** SSE `event: mcp` (global, both streams): no stderr, description or error sentence. config:true -> GET when the tab shows. */
export type McpEvent = {
  rev: number;
  boot: string;
  config: boolean;
  /** retryInSec: set only in "backoff", as in McpInstanceView; closed (Stage 3.7m): as McpInstanceView's, on an "error" row. */
  instances: { id: string; project: string | null; state: McpInstanceState; tools: number; error: McpErrorCode | null; retryInSec?: number; closed?: true }[];
  install: { id: string; state: McpInstallState; version: string | null }[];
};

// ---- error codes (§2.11, fixed here in full; the body is {error, code, params?})

type E = { status: 400 | 404 | 409 | 413 | null; group: "config" | "not_found" | "conflict" | "size" | "runtime" | "remote" | "ssh"; params: readonly string[] };
const c400 = (...params: string[]): E => ({ status: 400, group: "config", params });
const c409 = (...params: string[]): E => ({ status: 409, group: "conflict", params });
const run = (...params: string[]): E => ({ status: null, group: "runtime", params });
const rem = (...params: string[]): E => ({ status: null, group: "remote", params });
/** (wave 7.6) A server of an SSH host: its host or the way there (a route answers 409 for one, as a runtime code). */
const ssh = (...params: string[]): E => ({ status: null, group: "ssh", params });

/**
 * Every MCP error code with its HTTP status (null: a runtime or remote code, carried in a state or a tool result) and
 * its params. One name per meaning: mcp_changed is a rev conflict only, a pin mismatch is mcp_pin_changed. No MCP 403:
 * approve and ack are UI confirm dialogs in both auth modes; Origin and auth refusals are the front checks' own codes.
 */
export const MCP_ERRORS = {
  // config 400
  bad_mcp: c400("field"),
  mcp_bad_name: c400("max"),
  mcp_bad_command: c400(),
  mcp_bad_args: c400("max"),
  mcp_bad_env: c400("max"),
  mcp_env_must_be_plain: c400("name"),
  mcp_env_reserved: c400("name"),
  mcp_bad_pass_env: c400("name"),
  mcp_plain_looks_secret: c400("name"),
  mcp_secret_not_secret: c400("name"),
  mcp_secret_in_args: c400("index"),
  mcp_unpinnable: c400(),
  mcp_version_needed: c400(),
  mcp_bad_url: c400(),
  mcp_url_userinfo: c400(),
  mcp_url_scheme: c400(),
  mcp_bad_header: c400("name"),
  mcp_header_reserved: c400("name"),
  mcp_secret_required: c400("names"),
  mcp_project_only: c400(),
  mcp_immutable: c400("field"),
  mcp_bad_limits: c400("field", "min", "max"),
  mcp_bad_tools: c400("max"),
  mcp_import_empty: c400(),
  mcp_shell_syntax: c400(),
  // (wave 7.6) servers of SSH hosts: scope host's hostId names no host (or a remote project's host is gone); a host's
  // server turned on or off in a project not on that host; what a remote server cannot be or do ({what}: "install" —
  // an npm or PyPI server's, D400 — or a platform's os for a stdio server; "docker" until Stage 7.7e, D407)
  mcp_no_host: c400(),
  mcp_not_here: c400(),
  mcp_remote_unsupported: c400("what"),
  // 404
  no_such_mcp: { status: 404, group: "not_found", params: [] },
  mcp_no_project: { status: 404, group: "not_found", params: [] },
  // 409
  mcp_name_taken: c409(),
  mcp_too_many: c409("max"),
  mcp_changed: c409(),
  mcp_approval_stale: c409(),
  mcp_file_unusable: c409(),
  mcp_config_changed: c409(),
  mcp_needs_approval: c409(),
  mcp_needs_value: c409("names"),
  mcp_off: c409(),
  mcp_disabled: c409(),
  mcp_installing: c409(),
  mcp_not_installed: c409(),
  mcp_pin_changed: c409(),
  mcp_command_moved: c409("what"),
  mcp_unsafe_arg: c409("index"),
  mcp_too_many_running: c409(),
  mcp_transport_missing: c409(),
  mcp_installer_missing: c409(),
  // 413 (the server's existing request-size code)
  too_large: { status: 413, group: "size", params: [] },
  // runtime (states and tool results)
  mcp_sdk_missing: run(),
  mcp_runtime_missing: run("runtime"),
  mcp_spawn_failed: run(),
  mcp_start_timeout: run(),
  mcp_exited: run("code", "signal"),
  mcp_message_too_large: run(),
  mcp_protocol: run(),
  mcp_backoff: run("retryInSec"),
  mcp_broken: run(),
  mcp_install_failed: run("pull"), // pull (Stage 3.7m): the docker image a registry did not serve
  mcp_timeout: run(),
  mcp_busy: run(),
  // remote
  mcp_address_denied: rem(),
  mcp_address_mixed: rem(),
  mcp_address_class_changed: rem(),
  mcp_self_target: rem(),
  mcp_dns_failed: rem(),
  mcp_cross_origin: rem(),
  mcp_redirect: rem(),
  mcp_tls: rem(),
  mcp_unreachable: rem(),
  mcp_too_large: rem(),
  mcp_event_too_large: rem(),
  mcp_stream_flood: rem(),
  mcp_request_too_large: rem(),
  mcp_unauthorized: rem(),
  mcp_http_error: rem("status"),
  mcp_bad_content_type: rem(),
  mcp_bad_session_id: rem(),
  mcp_session_expired: rem(),
  mcp_reconnect_budget: rem(),
  // (wave 7.6) ssh: the host cannot be reached ({reason}: ssh_<reason> of the transport, ssh_off, ssh_auth_needed) at a
  // save, an approval or a start; the host's channels or its remote stdio servers (3 a host) are all in use; the SSH
  // connection under a running server closed (not a crash: the next use starts it again, D397); the helper's TCP relay
  // failed ({reason}, D405: it stands in when the host's sshd refuses the port forward, D398 — Stage 7.6j removed
  // mcp_forward_refused, which nothing made since)
  mcp_ssh_unavailable: ssh("reason"),
  mcp_ssh_busy: ssh(),
  mcp_ssh_closed: ssh(),
  mcp_relay_failed: ssh("reason"),
  // (Stage 7.7e, D407) a docker server of an SSH host: the host's docker CLI cannot reach its daemon ({reason}: "down" —
  // not running, Docker Desktop stopped; "denied" — the account may not use it) at a start's sweep or an install's pull
  mcp_docker_unavailable: ssh("reason"),
} as const satisfies Record<string, E>;
export type McpErrorCode = keyof typeof MCP_ERRORS;
/** A refusal's JSON body (McpRefused in src/features/mcp.ts, Stage 3.7b). */
export type McpErrorBody = { error: string; code: McpErrorCode; params?: Record<string, unknown> };
