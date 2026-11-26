// HTTP server (Bun.serve): static UI, JSON API, SSE per session. Login (token -> cookie) only with --auth token; the
// default (--auth off) has no login and relies on the bind/peer-address rules below (loopback or Tailscale only).
import { chmodSync, existsSync, mkdirSync, rmSync, statSync, watch, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isIP } from "node:net";
import { homedir } from "node:os";
import { deviceId, ensureDirs, modelsJsonPath, resolvePaths } from "./home.ts";
import type { CodeMode } from "./codemode.ts";
import { COMPACTION_FILE, compactionReader } from "./compaction.ts"; // data/compaction.json (Stage 3.9x, D182)
import { archiveSession, compactOutcome, compactSession, ContextRefused, resetSession, sessionInstructions, setSessionInstructions, context, createSession, deleteSession, deleteSessionLocked, exportSession, getSession, imageInput, listSessions, openAgent, projectSessions, renameSession, sendMessage, sessionModelInfo, sessionProject, sessionOccupied, sessionEdits, noteRevert, setSessionModel, runStartedAt, stoppedTasks, stopSession, summarize, historyItems, toolResultText, toolResultImage, MAX_HISTORY_LIMIT, searchSession, MAX_SEARCH_QUERY, withdrawQueued, editQueued, clearGoal, forkPoint, forkSession, branchSession, resendPoint, resendText, resendFork, checkSendable, checkModelChoice, forkedFromInfo, isForkAncestor, ForkRefused, attachWorktree, detachWorktree, sessionWorktree, worktreeField, worktreeSharers, sessionFolder, withSessionLock, sessionRow, InputRejected, QueueFull, SessionGone, TitleInvalid, type Agent, type ThinkingLevel } from "./agent.ts";
import { PROJECT_ID, ProjectError, ProjectStore, within, type Project } from "./projects.ts";
import { LEGACY_SCAN_FILE, migrateLegacyDefault } from "./legacy.ts";
import { ProjectSandboxes } from "./project-sandbox.ts";
import { createHostModes, HOST_PROJECTS_EXTENSION, type HostModes } from "./host-mode.ts"; // host-mode projects: a project's sandbox off (Stage 4.7c, D220)
import { Backends, shellArgv, type ProjectBackend } from "./backend.ts";
import { SshError } from "./ssh/errors.ts";
import type { SshRemote } from "./ssh/remote.ts";
import { SSH_PATHS } from "./ssh/types.ts";
import type { FolderIo } from "./teams.ts";
import { branchField, HeadCache, headWithin, sameHead, HEAD_FRESH_MS, type Head } from "./branch.ts";
import { checkWorktreeSupport, createWorktree, discardWorktree, removeWorktree, worktreeRootOf, WorktreeError } from "./worktrees.ts";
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
import { cursorBind, cursorMemo, cursorState, parseHave, pushMessage, revState, revToken, sameJson, streamDeltas, type CursorMemo, type PushBase, type StateHave } from "./state-cursor.ts"; // only what is new for a tab that kept the session (Stage 4.5c, D210), and every push (Stage 4.6a, D212)
import { setLspBinDir } from "./lsp/binaries.ts";
import { LSP_EXTENSION } from "./lsp/tool.ts";
import { createAgentDefs, projectPlace } from "./agent-defs.ts"; // agent definitions (Stage 3.9l, D174)
import { spendAllows } from "./cache-keeper.ts"; // prompt cache warming (Stage 3.9w, D181)
import { stallSettings } from "./stall.ts"; // when a linked session at work counts as stalled (Stage 4.9i, D254)
import { Auth } from "./auth.ts";
import { acquireLock } from "./lock.ts";
import { RESTART_CODE } from "./supervise.ts";
import { versionInfo } from "./version.ts";
import { createMaskMemo, maskAll, maskAllClipped, maskDeep, type MaskMemo, registerSecret, MIN_SECRET_LENGTH, setMaskLog, setTokenHashSource, takeShortSecretWarnings } from "./mask.ts";
import { type ModelResult, PROVIDER_ID, thinkingWarning } from "./models.ts";
import { ProviderError, ProviderStore } from "./provider.ts";
import { createAllowlist, startProxy } from "./netproxy.ts";
import { rotatingLog } from "./logfile.ts";
import { buildFsHelper, bwrapAvailable, createConfinedEnv, DEFAULT_SANDBOX_NET, reapProcessGroups, type SandboxNet } from "./sandbox.ts";
import { attachmentDisposition, exportFileName } from "./export.ts";
import { loadStatic, SECURITY_HEADERS } from "./static.ts";
import { MAX_UPLOAD_BODY, UPLOAD_CONCURRENCY, UPLOAD_MAX_BYTES, UploadError, Uploads } from "./upload.ts";
import { DOWNLOADS_PER_PROJECT, HTML_PREVIEW_HEADERS, openDownload, rawHtml, rawImage, viewFile, ViewError } from "./view.ts";
import { loadVendor } from "./vendor.ts";
import { FILES_QUERY_MAX, FileLists, filterFiles } from "./files.ts";
import { commandRows, createCommandSources, expandCommand, ExpansionTooLarge, type Expanded } from "./prompts.ts";
import { changesIn, ChangesError, diffOf, maskChanges, revertFile, type Changes } from "./changes.ts";
// Feature modules (src/features/<x>.ts): one import each, alphabetical by path — parallel tracks insert at their slot (docs/coding-rules.md §4, server.ts format)
import { registerAboutRoutes } from "./features/about.ts";
import { registerAgentDefRoutes } from "./features/agent-defs.ts";
import { registerAllDesignsRoutes } from "./features/all-designs.ts";
import { archifyFolders } from "./features/archify.ts";
import { createAskBoard, registerAskRoutes } from "./features/ask.ts";
import { backgroundService, registerBackgroundRoutes } from "./features/background.ts";
import { folderSharing, registerBranchRoutes, type BranchFolder } from "./features/branches.ts";
import { registerContextUsageRoutes } from "./features/context-usage.ts";
import { registerDebugRoutes } from "./features/debug.ts";
import { designArchifyDelivered, registerDesignRoutes } from "./features/design.ts";
import { registerEndpointRoutes } from "./features/endpoints.ts";
import { extensionSettings, registerExtensionRoutes } from "./features/extensions.ts";
import { registerFilesTreeRoutes } from "./features/files-tree.ts";
import { registerGoalRoutes } from "./features/goals.ts";
import { registerHeldRoutes } from "./features/held.ts";
import { createLimits, limitTuning, registerLimitRoutes } from "./features/limits.ts";
import { lspService, registerLspRoutes } from "./features/lsp.ts";
import { registerMcpRoutes } from "./features/mcp.ts";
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
import { ID_SUB, routeTable, type SessionCtx, type SessionRoute, type SessionRouteFn } from "./features/route.ts";
import { registerRunningRoutes } from "./features/running.ts";
import { registerScheduleRoutes } from "./features/schedules.ts";
import { registerSessionTagRoutes } from "./features/session-tags.ts";
import { registerSettingsRoutes } from "./features/settings.ts";
import { registerShellRoutes } from "./features/shell.ts";
import { registerSpendRoutes, SPEND_EXTENSION } from "./features/spend.ts";
import { registerSshRoutes } from "./features/ssh.ts";
import { registerStallWatch } from "./features/stall-watch.ts";
import { stateTable, type RefreshStateFn } from "./features/state.ts";
import { registerSubagentModelRoutes } from "./features/subagent-models.ts";
import { registerSubagentBoardRoutes } from "./features/subagents-board.ts";
import { registerSubagentRoutes } from "./features/subagents.ts";
import { registerTeamRoutes } from "./features/teams.ts";
import { registerWebhookRoutes } from "./features/webhooks.ts";
import { registerWorkflowRoutes } from "./features/workflows.ts";
// core-module imports that came with features (Stage 3.1b/3.1c), alphabetical by path
import { SendRefused } from "./agent.ts"; // (a send gate's refusal: 409 shell_running while a "!" command runs, Stage 3.1c)
import { notePersonMessage } from "./agent.ts"; // (a person's message taken: Agent Teams' relay count, Stage 3.3g)
import { modelProblem } from "./agent.ts"; // (why a linked session's model cannot be used now, Stage 3.4r)
import { mcpCardFor, type McpCardLookup } from "./agent.ts"; // (an MCP call's card from its start: the session project's tool index, Stage 3.7m)
import { continueSession, ContinueRefused } from "./agent.ts"; // (Continue a run that ended without an answer, Stage 4.7l)
import { InterruptNotSent, QueueChanging } from "./agent.ts"; // (the composer's Interrupt keeps the queue: 409s, Stage 5.0a)
import { listSessionPage } from "./agent.ts"; // (GET /api/sessions with `more`: the list stopped short, Stage 5.0b)
import { MAX_QUEUED } from "./agent.ts"; // (a Send of held messages passes no queue cap, Stage 5.0d)
import { CHECK_MAX_BYTES } from "./goals.ts";
import { createMcpManager } from "./mcp/manager.ts"; // (MCP servers, Stage 3.7b)
import { MEMORY_EXTENSION, MemoryStore } from "./memory.ts";

export type ServeOptions = {
  host: string; port: number; home: string;
  /** --model / PIAYN_MODEL: pins the model (the provider page cannot change it). Undefined: the page's choice. */
  modelId?: string; modelSource?: "flag" | "env";
  allowedOrigins: string[]; sandboxNet?: SandboxNet; stub?: boolean; thinkingLevel?: ThinkingLevel;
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
export type AuthMode = "off" | "token";
/** Parses --auth / PIAYN_AUTH: "off" (alias "none") or "token"; undefined/empty means "off". Throws on anything else. */
export function parseAuthMode(v: string | undefined): AuthMode {
  const m = (v ?? "").trim().toLowerCase();
  if (m === "" || m === "off" || m === "none") return "off";
  if (m === "token") return "token";
  throw new Error(`--auth must be "off" or "token" (got ${v})`);
}
export const MAX_REQUEST_BODY = 1024 * 1024; // 1 MiB; messages are capped at 200 KB below; uploads have their own cap

/**
 * Reads a request body as text, stopping at max bytes (undefined: over the cap; "" when there is no body). Bun's
 * maxRequestBodySize is server-wide and is now the upload cap (MAX_UPLOAD_BODY), so every route reads through this with
 * its own cap; a chunked body that declares no length is counted while it is read, never buffered past the cap.
 */
export async function readBody(req: Request, max: number): Promise<string | undefined> {
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    n += value.byteLength;
    if (n > max) { await reader.cancel().catch(() => {}); return undefined; }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks, n));
}

const COOKIE = "piayn_session";
// The one route whose body may exceed MAX_REQUEST_BODY (see readBody and the Content-Length precheck).
const UPLOAD_POST = /^\/api\/sessions\/\d+\/uploads$/;
const MESSAGES_POST = /^\/api\/sessions\/\d+\/messages$/;
let writeLog: ((line: string) => void) | undefined;
let writeProxyLog: ((line: string) => void) | undefined;
const stamp = () => `[${new Date().toISOString()}] [pid ${process.pid}]`;
const log = (...a: unknown[]) => {
  const line = `${stamp()} ${a.map((x) => maskAll(typeof x === "string" ? x : JSON.stringify(x))).join(" ")}`;
  console.log(line);
  writeLog?.(line);
};
/** Proxy decisions go to their own size-capped file (logs/proxy.log, 1 MiB, 2 old files kept), not the console. */
const proxyLog = (l: string) => writeProxyLog?.(`${stamp()} ${maskAll(l)}`);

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

/** "http://host:port" with IPv6 literals bracketed. */
export const originFor = (scheme: string, host: string, port: number) => `${scheme}://${host.includes(":") ? `[${host}]` : host}:${port}`;

const ALLOWLIST_TEMPLATE = `# piayn sandbox allowlist (used with --sandbox-net allowlist / PIAYN_SANDBOX_NET=allowlist).
# One host per line; "#" starts a comment. "example.com" allows exactly that host; "*.example.com" allows every
# subdomain (not example.com itself). The IP deny rules (private, loopback, CGNAT, this box, ...) still apply.
# Edits take effect immediately (no restart). Nothing is allowed until you add entries, for example:
# registry.npmjs.org
# *.github.com
`;

/** The 8 hextets of an IPv6 address (zone id dropped, embedded dotted IPv4 converted), or undefined if not IPv6. */
export function ipv6Hextets(host: string): number[] | undefined {
  let h = host.trim().replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  if (isIP(h) !== 6) return undefined;
  const v4 = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h);
  if (v4) {
    const [a, b, c, d] = v4.slice(1).map(Number);
    h = h.slice(0, -v4[0].length) + `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head, tail] = h.includes("::") ? h.split("::") : [h, undefined];
  const hs = (x: string) => (x ? x.split(":").map((p) => parseInt(p, 16)) : []);
  const a = hs(head), b = tail === undefined ? [] : hs(tail);
  const out = tail === undefined ? a : [...a, ...new Array(8 - a.length - b.length).fill(0), ...b];
  return out.length === 8 && out.every((n) => Number.isInteger(n) && n >= 0 && n <= 0xffff) ? out : undefined;
}

/** Canonical spelling for comparing bind addresses (IPv6 fully expanded, lowercase; anything else trimmed). */
export function canonicalHost(host: string): string {
  const v6 = ipv6Hextets(host);
  return v6 ? v6.map((n) => n.toString(16)).join(":") : host.trim().toLowerCase();
}

/**
 * True for addresses that bind every interface: "", "*", "0", "0.0.0", "0x0", 0.0.0.0, and every IPv6 spelling of the
 * unspecified address or of 0.0.0.0 mapped/compatible/translated (::, [::], ::0, 0:0:…:0, ::ffff:0.0.0.0, ::ffff:0:0,
 * 0:0:0:0:0:ffff:0:0, ::0.0.0.0, ::ffff:0:0:0, with or without a zone id).
 */
export function isWildcardHost(host: string): boolean {
  const h = host.trim().replace(/^\[|\]$/g, "");
  if (h === "" || h.includes("*")) return true;
  // inet_aton spellings of 0.0.0.0 that getaddrinfo accepts: "0", "0.0.0", "00", "0x0", "0.0x0.0.0"
  if (/^(0x0*|0+)(\.(0x0*|0+)){0,3}$/i.test(h)) return true;
  if (isIP(h) === 4) return h.split(".").every((o) => Number(o) === 0);
  const v6 = ipv6Hextets(h);
  if (v6) {
    // all zero, except possibly one 0xffff marker (IPv4-mapped at index 5, IPv4-translated at index 4)
    const nonZero = v6.map((n, i) => [n, i]).filter(([n]) => n !== 0);
    return nonZero.length === 0 || (nonZero.length === 1 && nonZero[0][0] === 0xffff && (nonZero[0][1] === 4 || nonZero[0][1] === 5));
  }
  return /^[0:.]+$/.test(h.replace(/%.*$/, "")) && h.includes(":"); // anything else made only of zeros and colons
}

/** The 4 octets of an IPv4 literal, or of an IPv4-mapped IPv6 address (::ffff:a.b.c.d / ::ffff:x:y) when allowMapped. */
function ipv4Octets(host: string, allowMapped: boolean): number[] | undefined {
  const h = host.trim().replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  if (isIP(h) === 4) return h.split(".").map(Number);
  const v6 = ipv6Hextets(h);
  if (allowMapped && v6 && v6.slice(0, 5).every((n) => n === 0) && v6[5] === 0xffff) return [v6[6] >> 8, v6[6] & 255, v6[7] >> 8, v6[7] & 255];
  return undefined;
}
/**
 * "loopback" (127.0.0.0/8, ::1), "tailscale" (100.64.0.0/10, fd7a:115c:a1e0::/48) or undefined for any other address
 * or a non-literal. IPv4-mapped IPv6 spellings count as their IPv4 address only when allowMapped (peer addresses).
 */
export function addrClass(host: string, allowMapped = true): "loopback" | "tailscale" | undefined {
  const v4 = ipv4Octets(host, allowMapped);
  if (v4) return v4[0] === 127 ? "loopback" : v4[0] === 100 && (v4[1] & 0xc0) === 64 ? "tailscale" : undefined;
  const v6 = ipv6Hextets(host);
  if (!v6) return undefined;
  if (v6.slice(0, 7).every((n) => n === 0) && v6[7] === 1) return "loopback";
  if (v6[0] === 0xfd7a && v6[1] === 0x115c && v6[2] === 0xa1e0) return "tailscale";
  return undefined;
}
/** A short description of why an address is not loopback/Tailscale (for the refusal message). */
function addrKind(host: string): string {
  const v4 = ipv4Octets(host, false);
  if (v4) {
    const [a, b] = v4;
    if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return "a private LAN address";
    if (a === 169 && b === 254) return "a link-local address";
    if (a === 100 && (b & 0xc0) === 64) return "a Tailscale address";
    return "a public or non-local address";
  }
  const v6 = ipv6Hextets(host);
  if (v6) {
    if (v6.slice(0, 5).every((n) => n === 0) && v6[5] === 0xffff) return "an IPv4-mapped IPv6 address (use the plain IPv4 address)";
    if ((v6[0] & 0xfe00) === 0xfc00) return "a unique-local (private) IPv6 address outside Tailscale's fd7a:115c:a1e0::/48";
    if ((v6[0] & 0xffc0) === 0xfe80) return "a link-local IPv6 address";
    return "a public or non-local IPv6 address";
  }
  return "not an IP literal";
}
/**
 * Bind policy. --auth off: only loopback (127.0.0.0/8, ::1, "localhost") or Tailscale (100.64.0.0/10,
 * fd7a:115c:a1e0::/48) literals; every hostname other than "localhost" is refused (no DNS lookup: a name could resolve
 * differently later). --auth token: the same loopback / Tailscale literals (any Tailscale address, not one fixed IP),
 * or the one IP named by PIAYN_ALLOW_HOST. Wildcards are refused in both modes. Returns the refusal message, or undefined if allowed.
 */
export function bindRefusal(host: string, mode: AuthMode, extra = (process.env.PIAYN_ALLOW_HOST ?? "").trim()): string | undefined {
  if (isWildcardHost(host)) return `refusing to bind ${host || "(empty)"}: that binds all interfaces (never 0.0.0.0)`;
  // 1.9a R3: whitespace or an IPv6 zone ("%eth0") would otherwise reach URL building at startup and crash there.
  if (/\s/.test(host)) return `refusing to bind ${JSON.stringify(host)}: the address contains whitespace`;
  if (host.includes("%")) return `refusing to bind ${host}: IPv6 zone ids (%iface) are not accepted; bind a loopback or Tailscale address (or a specific IP with --auth token)`;
  if (extra && isWildcardHost(extra)) return `PIAYN_ALLOW_HOST=${extra} is a wildcard address; name one specific IP`;
  if (mode === "off") {
    const h = host.trim().replace(/^\[|\]$/g, "");
    if (h.toLowerCase() === "localhost" || addrClass(h, false)) return undefined;
    const why = isIP(h.replace(/%.*$/, "")) ? addrKind(h) : "a hostname (only IP literals and \"localhost\" are accepted with auth off; names are not resolved)";
    return `refusing to bind ${host} without login (auth off): ${why}. Auth off only binds loopback (127.0.0.0/8, ::1, localhost) or Tailscale (100.64.0.0/10, fd7a:115c:a1e0::/48) addresses; to serve any other address use --auth token (PIAYN_AUTH=token) with a login token`;
  }
  const h = host.trim().replace(/^\[|\]$/g, "");
  if (h.toLowerCase() !== "localhost" && !addrClass(h, false) && (!extra || canonicalHost(host) !== canonicalHost(extra))) {
    return `refusing to bind ${host}: use a loopback (127.0.0.1, ::1, localhost) or Tailscale (100.64.0.0/10, fd7a:115c:a1e0::/48) address (never 0.0.0.0); another specific IP needs PIAYN_ALLOW_HOST=<that IP>`;
  }
  return undefined;
}
/** Normalized "host[:port]" of a Host header value or allowlist entry (lowercase; default port 80 dropped), or undefined. */
export function normHostPort(v: string, defaultPort?: number): string | undefined {
  const t = v.trim();
  if (!t || /[\/@?#\s*]/.test(t)) return undefined;
  try {
    const u = new URL(`http://${t}`);
    if (u.username || u.password || u.pathname !== "/") return undefined;
    if (!u.port && defaultPort !== undefined && !/:\d+$/.test(t)) u.port = String(defaultPort);
    return u.host;
  } catch { return undefined; }
}

/** The port is taken (EADDRINUSE): `piayn serve` exits 4 with this message. */
export class PortInUse extends Error {}
/** A clear error for a failed listen: PortInUse for EADDRINUSE, else the code and Bun's message. */
export function listenError(e: any, host: string, port: number): Error {
  if (e?.code === "EADDRINUSE") return new PortInUse(`port ${port} on ${host} is already in use (is piayn already running? pick another with --port)`);
  return new Error(`could not listen on ${host}:${port}: ${[e?.code, e?.message ?? String(e)].filter(Boolean).join(" ")}`);
}
/**
 * Bind host:port once and let go at once: run before the agent opens and resumes interrupted work (as pi-pocket binds
 * before opening its database, src/server/main.ts), so a server that cannot serve never starts resumed tool calls.
 * Bun.serve's own failure (the port taken in between) is turned into the same error.
 */
export function checkPort(host: string, port: number) {
  if (!port) return; // 0: any free port
  let l: { stop: (force?: boolean) => void };
  try { l = Bun.listen({ hostname: host, port, socket: { data() {} } }); } catch (e) { throw listenError(e, host, port); }
  l.stop(true);
}

/** This process's id in /api/me (boot): the web UI's restart waits for a different one. */
const BOOT_ID = crypto.randomUUID();
const RATE_WINDOW_MS = Math.max(1000, Number(process.env.PIAYN_RATE_WINDOW_MS) || 60_000);

export async function serve(opts: ServeOptions) {
  installCrashHandlers();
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
  writeProxyLog = rotatingLog(join(paths.logs, "proxy.log"), { maxBytes: 1024 * 1024, keep: 2 });
  const net: SandboxNet = opts.sandboxNet ?? DEFAULT_SANDBOX_NET;
  const lock = acquireLock(join(paths.data, "piayn.lock"));
  if (lock.tookOverStale) log("took over a stale lock (previous process is gone)");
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
  const projects = new ProjectStore({ file: paths.projectsFile, remoteFile: join(paths.root, SSH_PATHS.projects), log: (l) => log(l) });
  projects.load();
  for (const p of projects.list()) {
    const c = projects.check(p);
    if (!c.available) log(`project ${p.id} (${p.path}) is not available: ${c.reason} (kept in the list; its sessions' tools fail until it is fixed)`);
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
  if (!bwrapAvailable()) { lock.release(); throw new Error("bubblewrap (bwrap) is not usable here; refusing to run tools unsandboxed"); }

  const reaped = reapProcessGroups(paths.pgids);
  log(`startup: reaped ${reaped.killed.length} leftover sandbox process group(s) ${JSON.stringify(reaped.killed)}, pruned ${reaped.pruned} pidfile(s)`);
  const mcp = createMcpManager({ paths, log: (l) => log(l) }); // MCP servers (Stage 3.7b, src/mcp/manager.ts): the store comes with registerMcpRoutes
  mcp.reapLeftovers(); // MCP processes a previous run left (Stage 3.7c; whatever the switch says)
  // Spilled tool output never outlives a tool call; anything left from a crash is wiped here.
  rmSync(paths.spill, { recursive: true, force: true });
  mkdirSync(paths.spill, { recursive: true, mode: 0o700 });

  // Sandbox egress: the proxy listens only on a unix socket under data/run/proxy (700), bind-mounted into sandboxes.
  let proxy: { close: () => void } | undefined;
  const proxySocket = join(paths.proxyDir, "proxy.sock");
  const allowlistFile = join(paths.root, "sandbox-allowlist.txt");
  if (net !== "off") {
    let allowHost: ((h: string) => boolean) | undefined;
    if (net === "allowlist") {
      if (!existsSync(allowlistFile)) writeFileSync(allowlistFile, ALLOWLIST_TEMPLATE, { mode: 0o600 });
      const list = createAllowlist(allowlistFile, (w) => { log(w); proxyLog(w); });
      allowHost = (h) => list.allows(h);
      log(`sandbox allowlist ${allowlistFile}: ${list.size()} entr${list.size() === 1 ? "y" : "ies"} (re-read on change)`);
    }
    try { proxy = await startProxy(proxySocket, proxyLog, { allowHost, onDeny: (target, reason) => log(`sandbox proxy denied ${target}: ${reason}`) }); } catch (e: any) { lock.release(); throw new Error(`sandbox proxy: ${e.message}`); }
  } else rmSync(proxySocket, { force: true });
  // File tools run their I/O in a helper inside the same sandbox (no network), bundled once per start. One sandbox (shell
  // script + helper pool) per project, created on first use (project-sandbox.ts).
  const helperJs = join(paths.run, "fs-helper.js");
  try { await buildFsHelper(helperJs); } catch (e) { lock.release(); throw e; }
  // (Stage 4.7c, D220) whether a project runs without the sandbox: decided from the stored project (never the object a
  // caller passes), so a special sandbox (Archify, design, PiP) or a stale copy never flips a project's mode; set below,
  // once the switches exist (no sandbox is handed out before)
  let hostModes: HostModes | undefined;
  const hostMode = (p: { id: string; path: string }) => { const cur = projects.get(p.id); return !!cur && !cur.host && cur.path === p.path && hostModes?.active(cur) === true; };
  const hostHome = process.env.PIAYN_HOST_HOME || homedir(); // HOME of host-mode commands (PIAYN_HOST_HOME: another one, tests)
  const sandboxes = new ProjectSandboxes({ runDir: paths.run, pgids: paths.pgids, helperJs, net, proxySocket: net !== "off" ? proxySocket : undefined, homesDir: paths.homes, log: (l) => log(l), hostMode, hostHome });
  // a project's folder (Stage 3.9b2, src/backend.ts): every local project's backend is its sandbox
  const backends = new Backends(sandboxes);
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
  const archify = archifyFolders({ dataDir: paths.data, homesDir: paths.homes, projects, sandboxes, log }); // each session's Archify folder on the server, removed with it (Stage 3.8p, 3.9m)
  const designs = designStore({ dataDir: paths.data, log, changed: (cid) => { void refreshState(cid, "design").catch(() => {}); } }); // each session's designs on the server (Stage 4.0a, D189; refreshState is defined below, called only later)
  const designCheck = designChecker({ store: designs, sandboxes, homesDir: paths.homes, log }); // an HTML design's self-check in its own sandbox (Stage 4.0e, D189)
  const fileLists = new FileLists(); // GET /api/sessions/:id/files (src/files.ts)
  const changesLooks = new Map<string, Promise<Changes>>(); // GET /api/sessions/:id/changes under way, by session
  const heads = new HeadCache(); // the header's branch (src/branch.ts): /state and the SSE state
  // GET /state's fields after the summary, and the SSE state's after the branch (Stage 3.0w, src/features/state.ts):
  // each feature registers its key next to its code, in its old place (order); refreshState pushes a changed one.
  const sessionState = stateTable();
  log(`PIAYN_HOME ${paths.root}; ${projects.list().length} project(s); sandbox network ${net}`);
  /** The tools' environment of one conversation: its project (checked on every build) in that project's sandbox. */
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
    const sb = sandboxes.get(p);
    const contextRoot = t.cwd !== undefined ? worktreeRootOf(p.path, t.cwd) : undefined;
    // a team member's folder inside a worktree that is gone (Stage 3.8f): the worktree's top, not the project root's checkout
    const cwd = t.cwd !== undefined && contextRoot !== undefined && t.cwd !== contextRoot && !isDir(t.cwd) && isDir(contextRoot) ? contextRoot : t.cwd;
    return createConfinedEnv(p.path, sb.shellPath, { fs: sb.fs, spillDir: paths.spill, homePath: sb.homePath, cwd, ...(contextRoot ? { contextRoot } : {}), ...(sb.unsandboxed ? { unconfined: true } : {}) });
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

  const netNote = net === "proxy"
    ? "Network: only public HTTP(S) through a filtering proxy (already configured via HTTPS_PROXY); local/private addresses are blocked."
    : net === "allowlist"
      ? "Network: only HTTPS/HTTP to allowlisted public hosts through a filtering proxy (already configured via HTTPS_PROXY)."
      : "Network: none (sandbox networking is off).";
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
   * A session's goal check (Stage 2.5j, goals.ts): `bash -c` in its project's sandbox and folder (its worktree if any),
   * the project's network as the agent's own bash has it (a check that passes there must not fail here for want of it),
   * stderr into stdout, the output's end kept (CHECK_MAX_BYTES). RAW output: the goal hook exec-masks it.
   */
  const runGoalCheck = async (t: { conversationId: string; projectId?: string | null; cwd?: string }, command: string, o: { signal: AbortSignal; timeoutMs: number }) => {
    const p = projects.resolveFor({ conversationId: t.conversationId, projectId: t.projectId ?? null });
    const b = backends.get(p);
    const r = await b.run(shellArgv(b, command), { cwd: t.cwd, net: true, timeoutMs: o.timeoutMs, maxBytes: CHECK_MAX_BYTES, keepTail: true, signal: o.signal });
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
  hostModes = createHostModes({ isEnabled: () => extensions.isEnabled(HOST_PROJECTS_EXTENSION), projects: () => projects.list(), data: paths.data, home: hostHome });
  // the switch changed: every project set to run without the sandbox starts again in its new mode at once (its pool,
  // its language servers, background tasks and the commands it runs on this computer, the agent's bash too, stop)
  let hostSwitch = extensions.isEnabled(HOST_PROJECTS_EXTENSION);
  extensions.onChange((v) => {
    if (v.id !== HOST_PROJECTS_EXTENSION || v.on === hostSwitch) return;
    hostSwitch = v.on;
    for (const p of projects.list()) if (p.sandboxOff) sandboxes.release(p.id);
  });
  // The projects' language servers (Stage 3.9p, D176, src/features/lsp.ts): the lsp tools' target and Settings > LSP
  setLspBinDir(join(paths.data, "lsp", "bin"), log); // rust-analyzer installed here (Stage 3.9s, src/lsp/binaries.ts)
  const lsp = lspService({ projects, backends, extensions, log, agent: () => agent });
  // Background tasks (Stage 3.9v, D180, src/features/background.ts): the background tool's tasks in the projects' sandboxes
  const background = backgroundService({ projects, backends, extensions, log, dataDir: paths.data, agent: () => agent });
  // When a subagent at work counts as stalled (Stage 4.9i, D254, src/stall.ts): data/stall.json, Settings > Extensions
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
  // The server's gh (Stage 3.5a, D115): one set of checks and one read runner (src/github.ts; refused while a project
  // holds what gh depends on, 3.4z), shared by every feature that runs the host's gh
  const ghRunners = githubRunners({ runDir: paths.run, log, home: paths.root, projects: () => projects.list() });
  // Waiting out provider limits (Stage 3.9u, D179, src/features/limits.ts): the gate over data/limits.json (600)
  const limits = createLimits({ file: join(paths.data, "limits.json"), log, ...(clockOffset ? { now: () => Date.now() + clockOffset } : {}), tuning: limitTuning(process.env.PIAYN_LIMIT_TUNING), simulate: process.env.PIAYN_LIMIT_SIMULATE }); // (3.9u2) simulated limits armed at start
  const askBoard = createAskBoard(); // the Ask cards waiting for the person (Stage 4.1d, D192, src/features/ask.ts)
  // openAgent's options: one option per line, alphabetical — parallel tracks insert at their slot (docs/coding-rules.md §4, server.ts format)
  const agent: Agent = await openAgent({
    agentDefs: (pid) => agentDefs.effective(pid || undefined), // the user's agent definitions (Stage 3.9l, D174)
    archifyDelivered: designArchifyDelivered({ store: designs, extensions, archifyFolder: (cid) => archify.folderOf(cid), log }), // a delivered Archify diagram kept as a design version (Stage 4.0d, D189)
    archifyJail: (id) => archify.jail(id), // the session's Archify folder and its sandbox (Stage 3.9m, src/features/archify.ts)
    ask: askBoard, // the Ask cards waiting for the person (Stage 4.1d, D192)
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
    netNote,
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
    projectHostMode: (id) => { const p = projects.get(id); return !!p && hostModes!.active(p); }, // a host-mode project's preamble (Stage 4.7c, D220)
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
    stall, // list's stalled mark for subagents (Stage 4.9i, D254)
    stopRun: (conv, id, only) => stopRun(conv, id, { only }), // a queued message's Interrupt (Stage 3.8c): Stop of that run only
    stub: opts.stub,
    stubProviders: opts.stubProviders,
    subagents: true,
    teams: true,
    thinkingLevel: opts.thinkingLevel,
  });
  // (Stage 5.3f) data/legacy-scan.json: a scan that found none is not done again for the conversations it looked at
  try { await migrateLegacyDefault(agent, projects, { folder: paths.legacyWorkspace, log: (l) => log(l), mark: join(paths.data, LEGACY_SCAN_FILE) }); } finally { migrated(); }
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
    const sb = sandboxes.get(p);
    const hit = uploadsCache.get(p.id);
    if (hit && hit.fs === sb.fs) return hit.up;
    const up = new Uploads({ fs: sb.fs, workspace: p.path, prefix: ".piayn/uploads", ...(p.legacy ? { legacyPrefix: "uploads" } : {}), log: (l) => log(l), images: agent.images, prep: agent.modelImages });
    uploadsCache.set(p.id, { fs: sb.fs, up });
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

  const serveStatic = loadStatic(paths.public);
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
  // token and count for its states' `rev`.
  type HubClient = { send: (s: string) => void; deltas: boolean; base?: PushBase };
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
  const hubState = (h: Hub, have?: StateHave) => {
    h.work.states++;
    let all: any[] | undefined;
    const opts = { ...summaryOpts(h.stopped, h.view.value, h.runStart, h.mcpCard, String(h.conv.id)), maskMemo: h.maskMemo };
    const out: Record<string, any> = { ...summarize(h.view.value, have ? { ...opts, unwindowed: (items) => { all = items; } } : opts), ...branchField(h.head, h.headKnown) };
    for (const c of hubContributors()) Object.assign(out, h.state[c.key]);
    const { build, owner } = deviceCache();
    const first = cursorState(out, cursorBind(String(h.conv.id), build, owner, h.view.value), have, all, h.cursor);
    return { out, first };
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
  async function attach(id: string, conv: any, send: (s: string) => void, have?: StateHave, deltas = false) {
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
          // since its base (Stage 4.6a: one cut per base, and after a push they all share this one)
          const push = () => {
            const { out } = hubState(h);
            if (h.last !== undefined && sameJson(out, h.last)) return; // (Stage 5.3g) the same state: no JSON made
            h.last = out;
            const next = JSON.stringify(out);
            h.work.json++;
            if (next === h.latest) return;
            h.latest = next;
            let snap: PushBase | undefined;
            const cuts = new Map<PushBase | undefined, string>();
            for (const c of h.clients) {
              if (!c.deltas) { c.send(next); continue; }
              snap ??= { rev: nextRev(h), items: out.items };
              let m = cuts.get(c.base);
              if (m === undefined) cuts.set(c.base, (m = pushMessage(out, next, snap.rev, c.base)));
              c.base = snap;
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
            h.headTimer = setTimeout(() => { h.headTimer = undefined; void trackHead(); }, HEAD_FRESH_MS + 100);
          });
          h.unsubscribe = typeof unsub === "function" ? unsub : undefined;
          return h;
        });
      })();
      hubs.set(id, p);
      p.catch(() => hubs.delete(id));
    }
    const hub = await p;
    const client: HubClient = { send, deltas };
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
      const { out, first } = hubState(hub, have);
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
    if (e instanceof ProjectError) return json(e.status, { error: maskAll(e.message), code: e.code, ...(e.params ? { params: maskDeep(e.params) } : {}) });
    if (e instanceof ProviderError) return json(e.status, { error: maskAll(e.message), code: e.code, ...(e.params ? { params: maskDeep(e.params) } : {}) });
    if (e instanceof WorktreeError) return json(e.status, { error: maskAll(e.message), code: e.code, ...(e.params ? { params: maskDeep(e.params) } : {}) });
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
   */
  const newSession = async (pid: string, o: { worktree?: boolean } = {}): Promise<{ conv: any; made?: Made }> => {
    if (o.worktree) {
      const p = projects.resolveChecked(pid);
      await checkWorktreeSupport(backends.get(p), p.path);
    }
    // With a worktree, the session's lock is taken the moment it exists (withSessionLock queues synchronously)
    // and held until it has moved into its worktree: a message sent to the new id meanwhile (another tab, the
    // list) waits instead of starting a run in the project root. A failure deletes the session under that lock.
    const { conv, attached } = await projects.exclusive(async () => {
      const p = projects.resolveChecked(pid);
      const c = await createSession(agent, p);
      projects.touch(p.id);
      const sid = String(c.id);
      const attached = !o.worktree ? undefined : withSessionLock(sid, async (): Promise<Made> => {
        let made: Made | undefined;
        try {
          made = await createWorktree(backends.get(p), p.path, sid);
          await attachWorktree(c, made.worktree, made.skipped.length);
          return made;
        } catch (e: any) {
          // (a session deleted meanwhile never had it: folder and branch go)
          if (made) await discardWorktree(backends.get(p), p.path, made.worktree).catch(() => {});
          await deleteSessionLocked(c).catch(() => {});
          log(`session ${sid}: no worktree (${maskAll(String(e?.message ?? e))}); the session was deleted`);
          if (e instanceof WorktreeError) throw e;
          throw new WorktreeError(500, "worktree_failed", String(e?.message ?? e));
        }
      });
      attached?.catch(() => {}); // awaited below; never an unhandled rejection meanwhile
      return { conv: c, attached };
    });
    if (!attached) return { conv };
    const made = await attached;
    log(`session ${conv.id} created in a worktree on branch ${maskAll(made.worktree.branch)}${made.skipped.length ? ` (${made.skipped.length} new file(s) too big to copy)` : ""}`);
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
      const held = await agent.held.hold(conv).catch((e: any) => { log(`session ${id}: the queue was not held (${maskAll(String(e?.message ?? e)).slice(0, 200)})`); return 0; });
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
      if (g?.changed) { log(`session ${id} goal dropped by Stop`); await refreshState(id, "goal"); }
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
  registerAboutRoutes({ route, json, log, agent, directory, provider, refState, defaultInfo, auth: authMode, supervised, boot: BOOT_ID, sandboxNet: net, stub: !!opts.stub, pinned: !!opts.modelId, restart: () => void shutdown("restart", RESTART_CODE), cache: deviceCache }); // /api/version, /api/me, /api/restart (Stage 3.4d); /api/me's cache (Stage 4.3d)
  registerDebugRoutes({ route, json, stub: !!opts.stub, streamCount: () => streams.size, hubStats, hubWork, sandboxes, agent }); // /api/debug/streams, /api/debug/sandboxes, PIAYN_STUB only (Stage 3.4e)
  registerProviderRoutes({ route, json, log, codedError, agent, directory, flows, credentials, provider, defaultInfo, stub: !!opts.stub });
  registerEndpointRoutes({ route, json, log, endpoints, directory }); // OpenAI-compatible endpoints of Settings > Providers (Stage 4.7q, D229)
  registerProjectRoutes({ route, json, log, codedError, agent, directory, projects, commands, refState, purgeSessions, uploadsCache, sandboxes, backends, ssh: () => ssh.remote, hostModes });
  registerSettingsRoutes({ route, json, codedError, provider });
  registerSubagentModelRoutes({ route, json, codedError, provider, agent }); // /api/settings/subagent-models (Stage 3.4r)
  registerSubagentBoardRoutes({ route, json, log, agent, stall }); // /api/subagents/board, /api/subagents/dismiss (Stage 3.8i), /api/subagents/settings (Stage 4.9i)
  registerExtensionRoutes({ route, json, log, settings: extensions, notify: (d, ev) => { for (const st of streams) st.notify?.(d, ev); } });
  registerMcpRoutes({ route, json, log, paths, extensions, projects, auth: authMode, manager: mcp, notify: (d, ev) => { for (const st of streams) st.notify?.(d, ev); } }); // Settings > MCP, approvals, event: mcp (Stage 3.7b)
  const ssh = registerSshRoutes({ route, json, log, home: paths.root, extensions, projects, backends, spillDir: paths.spill, globalCommands: () => commands.findGlobal(), auth: authMode, notify: (d, ev) => { for (const st of streams) st.notify?.(d, ev); } }); // SSH hosts, the transport, event: ssh (Stage 3.9c)
  sshRemote = ssh.remote; // (the agent's prompt side of remote projects, Stage 3.9e2)
  memoryChanged = registerMemoryRoutes({ route, json, log, store: memory, projects, enabled: () => extensions.isEnabled(MEMORY_EXTENSION), sessionProject: (conv) => sessionProject(agent, conv), refreshStateAll, registerState: sessionState.register }).changed;
  registerPriceRoutes({ route, json, log, agent, prices }); // estimated prices (Stage 3.4f): /api/prices, /api/prices/refresh
  registerAllDesignsRoutes({ route, json, agent, store: designs, extensions }); // /api/design/all: every session's designs (Stage 4.5b, D209)
  // Webhooks (Stage 3.2g): Settings > Webhooks (/api/webhooks) and the posts of other services (/hook/..., fetch()'s one branch below)
  const webhooks = registerWebhookRoutes({ route, json, log, agent, file: join(paths.data, "webhooks.json"), extensions });
  const pipRoutes = registerPipRoutes({ route, json, log, agent, file: join(paths.data, "pip.json"), extensions, projects, newSession, stopRun, refreshState, registerState: sessionState.register, sandboxes, uploadsDir: join(paths.data, "pip") }); // PiP (Stage 3.3h; its uploads: Stage 3.5f)
  // runs the server stopped go on from here (Stage 3.7m: after registerMcpRoutes's attach, above; nothing awaits between)
  agent.harness.resume();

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
  // The whole transcript as a Markdown download (src/export.ts; every entry, not the state's 400-item window,
  // display-masked). Like an upload's image, a request another site starts (Sec-Fetch-Site other than same-origin /
  // none) is refused: with auth off there is no cookie to stop a foreign page's link.
  /** The session's folder as the export names it (and the session menu's Copy folder path, Stage 4.1f): its worktree or
   * own folder (sessionFolder), else its project's root; an SSH remote project's "<host>:<path>" (Stage 3.9e2); with no
   * project its worktree's, if any. */
  const shownFolder = async (conv: any): Promise<string | undefined> => {
    const p = projects.get(await sessionProject(agent, conv));
    const folder = p ? (await sessionFolder(agent, conv, p.path, remotePaths(p))) ?? p.path : (await sessionWorktree(agent, conv))?.path;
    return p?.host && folder !== undefined ? `${sshRemote?.hostName(p.host) ?? p.host}:${folder}` : folder;
  };
  sessionRoute("export", {}, async ({ req, conv, id, gone }) => {
    if (req.method !== "GET") return;
    const sfs = req.headers.get("sec-fetch-site");
    if (sfs !== null && sfs !== "same-origin" && sfs !== "none") return json(403, { error: "cross-site export request" });
    let title: string, markdown: string;
    const folder = await shownFolder(conv);
    try { ({ title, markdown } = await exportSession(agent, conv, folder)); } catch (e) {
      if (e instanceof SessionGone) return gone();
      throw e;
    }
    // (Stage 5.0p, D269) filename* percent-encodes ' ( ) * too (RFC 5987; encodeURIComponent left them)
    return new Response(markdown, { status: 200, headers: { ...SECURITY_HEADERS, "content-type": "text/markdown; charset=utf-8", "cache-control": "private, no-store", "content-disposition": attachmentDisposition(exportFileName(title, id), exportFileName(title, id, true)) } });
  });
  // The session's folder as text (Stage 4.1f, D194: the session menu's Copy folder path): GET /folder -> {path}
  // (shownFolder, display-masked as every path the browser gets; "" for none). Read-only, nothing logged; a JSON GET,
  // which another site's page cannot read (no CORS).
  sessionRoute("folder", {}, async ({ req, conv, gone }) => {
    if (req.method !== "GET") return;
    try { return json(200, { path: maskAll((await shownFolder(conv)) ?? "") }); } catch (e) {
      if (e instanceof SessionGone) return gone();
      throw e;
    }
  });
  // The file viewer (Stage 2.4a, src/view.ts): GET /view?path= -> a FileView of the session's file or folder (a
  // relative path from the session's folder, its worktree if any; confined to the project root by realpath; text
  // display-masked); GET /raw?path= -> an image's bytes (sniffed png/jpeg/gif/webp, never SVG), which an <img> loads:
  // like an upload's thumbnail, a request another site starts (Sec-Fetch-Site) is refused. GET /html?path= (Stage
  // 3.8o) -> an .html/.htm file's display-masked text for the viewer's preview <iframe>, as a sandboxed document with
  // an opaque origin and no network (view.ts HTML_PREVIEW_HEADERS); same-site only, like /raw. ?check=1 (Stage 4.7w,
  // D233): the same checks and read, 204 without the page (the viewer cannot read its sandboxed frame's answer, so it
  // asks this way why a frame stays blank). A file the server may not read: 403 file_no_access on /raw and /html too.
  // An absolute path inside the session's Archify folder on the server (Stage 3.9m) is read there instead, through that
  // folder's own sandbox (src/features/archify.ts viewTarget), whatever the project (an SSH host's too).
  /** Downloads under way per project (Stage 5.0p): at most DOWNLOADS_PER_PROJECT each. */
  const downloads = new Map<string, number>();
  // GET /download?path= (Stage 5.0p, D269; after pi-pocket (MIT) c94cbcf4, a698f7bb): a regular file's bytes as they
  // are (never masked: a person's own file, as opening the session's folder gives it; the inline /raw still refuses a
  // file holding a secret), read through the project's backend reader and streamed (view.ts openDownload: 404
  // not_a_file, 413 download_too_large over 512 MiB, 403 file_no_access), as an attachment named by its masked last part
  // (filename* RFC 5987). Same-site only, like /raw; ?check=1: the checks and the open, 204. At most DOWNLOADS_PER_PROJECT
  // at once per project (429 download_busy: the helpers left for the tools). Logged: the byte count only, no path.
  sessionRoute(["view", "raw", "html", "download"], {}, async ({ req, url, conv, id, verb, gone }) => {
    if (req.method !== "GET") return;
    if (verb === "raw" || verb === "html" || verb === "download") {
      const sfs = req.headers.get("sec-fetch-site");
      if (sfs !== null && sfs !== "same-origin" && sfs !== "none") return json(403, { error: "cross-site image request" });
    }
    try {
      const path = url.searchParams.get("path") ?? "";
      // the session's Archify folder on the server (Stage 3.9m: an artifact's Preview and links, local or remote project)
      const own = archify.viewTarget(conv.id, path);
      const p = own ? undefined : projects.resolveFor({ conversationId: conv.id, projectId: (await sessionProject(agent, conv)) || null });
      const target = own ?? { sb: backends.get(p!), root: p!.path, cwd: await sessionFolder(agent, conv, p!.path, remotePaths(p!)) };
      if (verb === "view") return json(200, maskDeep(await viewFile(target, path)));
      if (verb === "download") {
        const key = own ? `archify:${conv.id}` : `project:${p!.id}`;
        const check = url.searchParams.get("check") === "1";
        if (!check && (downloads.get(key) ?? 0) >= DOWNLOADS_PER_PROJECT) return json(429, { error: `at most ${DOWNLOADS_PER_PROJECT} downloads at once per project`, code: "download_busy" });
        if (!check) downloads.set(key, (downloads.get(key) ?? 0) + 1);
        let held = !check;
        const free = () => { if (!held) return; held = false; const n = (downloads.get(key) ?? 1) - 1; if (n > 0) downloads.set(key, n); else downloads.delete(key); };
        try {
          const d = await openDownload(target, path, check);
          if (check || !d.body) return new Response(null, { status: 204, headers: { ...SECURITY_HEADERS, "cache-control": "private, no-store" } });
          log(`session ${id}: file download (${d.size} bytes)`);
          // the slot is held until the stream ends, fails or the client goes
          const reader = d.body.getReader();
          const body = new ReadableStream<Uint8Array>({
            async pull(c) { try { const r = await reader.read(); if (r.done) { free(); c.close(); } else c.enqueue(r.value); } catch (e) { free(); c.error(e); } },
            async cancel(why) { free(); await reader.cancel(why).catch(() => {}); },
          }, { highWaterMark: 0 });
          return new Response(body, { status: 200, headers: { ...SECURITY_HEADERS, "content-type": "application/octet-stream", "content-length": String(d.size), "cache-control": "private, no-store", "cross-origin-resource-policy": "same-origin", "content-disposition": attachmentDisposition(maskAll(d.name)) } });
        } catch (e) { free(); throw e; }
      }
      if (verb === "html") {
        const page = await rawHtml(target, path);
        if (page === undefined) return json(404, { error: "no such page", code: "no_such_file" });
        if (url.searchParams.get("check") === "1") return new Response(null, { status: 204, headers: { ...SECURITY_HEADERS, "cache-control": "private, no-store" } });
        return new Response(page, { status: 200, headers: HTML_PREVIEW_HEADERS });
      }
      const img = await rawImage(target, path, (l) => log(`session ${id}: ${l}`));
      if (!img) return json(404, { error: "no such image", code: "no_such_file" });
      return new Response(img.bytes, { status: 200, headers: { ...SECURITY_HEADERS, "content-type": img.mime, "cache-control": "private, no-store", "cross-origin-resource-policy": "same-origin", "content-disposition": "inline" } });
    } catch (e) {
      if (e instanceof ViewError) return json(e.status, { error: e.message, code: e.code });
      if (e instanceof SessionGone) return gone();
      return codedError(e);
    }
  });
  // The session folder's files for @ mentions (Stage 2.4c, src/files.ts): GET /files -> {files, truncated, version,
  // source} (git ls-files in the project's sandbox, else a capped walk; kept a few seconds per folder). ?since=<version>
  // -> {same: true, version} while the list is unchanged. ?q= (optional): only the paths holding q (any case), a
  // prefilter for clients that do not want the whole list; the composer ranks the whole list itself (lib.js).
  sessionRoute("files", {}, async ({ req, url, conv, gone }) => {
    if (req.method !== "GET") return;
    const q = url.searchParams.get("q") ?? "", since = url.searchParams.get("since");
    if (q.length > FILES_QUERY_MAX || q.includes("\0")) return json(400, { error: "invalid q", code: "bad_query" });
    try {
      const p = projects.resolveFor({ conversationId: conv.id, projectId: (await sessionProject(agent, conv)) || null });
      const cwd = await sessionFolder(agent, conv, p.path, remotePaths(p));
      const list = await fileLists.get(`${p.id}\0${cwd ?? ""}`, { sb: backends.get(p), root: p.path, cwd });
      if (since !== null && since === list.version && !q) return json(200, { same: true, version: list.version });
      return json(200, maskDeep(filterFiles(list, q)));
    } catch (e) {
      if (e instanceof SessionGone) return gone();
      return codedError(e);
    }
  });
  // The Files tile's folder listing (Stage 3.1d): src/features/files-tree.ts.
  registerFilesTreeRoutes({ sessionRoute, json, codedError, agent, projects, backends });
  // Prompt templates and skills of the session's folder and $PIAYN_HOME (Stage 2.5e, src/prompts.ts), for the composer's
  // slash popup: GET /commands -> {commands: [{name, kind: template | skill, description, argumentHint?, source:
  // project | global}]} (a skill's name is "skill:<name>"; display-masked). Sending "/name args" or
  // "/skill:name text" expands it (POST /messages).
  sessionRoute("commands", {}, async ({ req, conv, gone }) => {
    if (req.method !== "GET") return;
    try {
      return json(200, maskDeep({ commands: commandRows(await sessionCommands(conv)) }));
    } catch (e) {
      if (e instanceof SessionGone) return gone();
      return codedError(e);
    }
  });
  /**
   * A session's folder (its project, sandbox, root, and where it works: its worktree, else the root) and the projects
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
    return { pid: p.id, sb: backends.get(p), root: p.path, cwd: wt?.path ?? p.path, worktree: !!wt, ...(wt?.owner ? { owner: wt.owner } : {}) };
  };
  const folderSessions = folderSharing(agent, sharedProjects);
  // The Changes view (Stage 2.5a, src/changes.ts): the session folder's uncommitted changes (git in the project's
  // sandbox, in the session's folder: its worktree if any) and the files the agent edited in the session (its tool
  // calls; also outside git). GET /changes -> {git, noCommits?, files: [{path, from?, status: M|A|D|R|??, added?,
  // removed?, byPi, masked?}], more, piOnly: [{path, entryId, masked?}]} (paths display-masked; a masked one cannot be
  // asked for). One look at a time per session (a second request shares it). GET /changes/diff?path= -> {path,
  // status, diff, truncated} (git diff HEAD / --no-index for a new file, --no-ext-diff --no-textconv, at most
  // MAX_DIFF bytes, display-masked). POST /changes/revert {path} -> {ok, path, kind: restored | deleted}: under the
  // session lock, refused while the session works (409 session_busy; an answer, queued messages or a "!" command:
  // agent.ts sessionOccupied, Stage 3.3a) and while another session working in the same folder does (409 sessions_busy
  // {busy}: the project root's sessions, or a worktree's owner and its linked sessions; features/branches.ts folderSharing).
  // Only the caller's lock is held (nested session locks are branches.ts' withLocks' alone): another session can start
  // work right after the check, as it could right after the revert. A transcript note tells the agent.
  // 404 no_such_change (not a path git lists as changed), 409 not_revertible {reason}, 400 bad_path, 500 git_failed.
  sessionRoute("changes", { sub: /^(?:diff|revert)$/ }, async ({ req, url, len, smallJson, conv, id, sub, gone }) => {
    if (!((req.method === "GET" && sub !== "revert") || (req.method === "POST" && sub === "revert"))) return;
    try {
      const p = projects.resolveFor({ conversationId: conv.id, projectId: (await sessionProject(agent, conv)) || null });
      const target = { sb: backends.get(p), root: p.path, cwd: (await sessionWorktree(agent, conv))?.path };
      if (sub === undefined) {
        let look = changesLooks.get(id);
        if (!look) {
          look = (async () => maskChanges(await changesIn(target, await sessionEdits(conv))))();
          changesLooks.set(id, look);
          look.finally(() => { if (changesLooks.get(id) === look) changesLooks.delete(id); }).catch(() => {});
        }
        return json(200, await look);
      }
      if (sub === "diff") {
        const d = await diffOf(target, url.searchParams.get("path"));
        const shown = maskAllClipped(d.diff);
        return json(200, { path: maskAll(d.path), status: d.status, diff: shown.text, truncated: d.truncated || shown.truncated });
      }
      if (len > 8192) return json(413, { error: "request too large" });
      const { body, error } = await smallJson(8192);
      if (error) return error;
      const path = (body as any)?.path;
      const kind = await withSessionLock(String(conv.id), async () => {
        if (await sessionOccupied(conv)) throw new ChangesError(409, "session_busy", "the session is working: stop it first");
        // One look at the folder for the check and the revert (a Remove worktree before the lock changes it).
        const f = await folderOf(conv);
        let busy = 0;
        for (const c of (await folderSessions(f, String(conv.id))).sessions) if (await sessionOccupied(c)) busy++;
        if (busy) throw new ChangesError(409, "sessions_busy", "another session working in this folder is busy: stop it first", { busy });
        const kind = await revertFile({ sb: f.sb, root: f.root, cwd: f.worktree ? f.cwd : undefined }, path);
        await noteRevert(conv, path, kind);
        return kind;
      });
      changesLooks.delete(id);
      log(`session ${id}: reverted ${maskAll(String(path))} (${kind})`);
      return json(200, { ok: true, path: maskAll(String(path)), kind });
    } catch (e) {
      if (e instanceof ChangesError) {
        if (e.code === "git_failed") log(`session ${id}: changes: ${maskAll(e.message)}`);
        return json(e.status, { error: maskAll(e.message), code: e.code, ...(e.params ? { params: e.params } : {}) });
      }
      if (e instanceof SessionGone) return gone();
      return codedError(e);
    }
  });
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
  // "every push"); without it every state is whole, as before.
  sessionRoute("events", {}, async ({ req, srv, url, isValid, conv, id }) => {
    if (req.method !== "GET") return;
    const have = parseHave(url.searchParams.get("have"));
    const deltas = streamDeltas(url.searchParams.get("delta"));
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
        if (goneIds.has(id)) { close("gone"); return; }
        const d = await attach(id, conv, send, have, deltas);
        if (closed) { d(); return; } // the client went away while the view was opening
        detach = d;
        entry.notify!(JSON.stringify(agent.activity.snapshot())); // what the list may have missed while this stream was down
        ping = setInterval(() => { try { controller.enqueue(enc.encode(": ping\n\n")); } catch { close(); } }, 15_000);
        if (req.signal.aborted) close();
      },
      cancel() { cleanup?.(); },
    });
    return new Response(stream, { headers: { ...SECURITY_HEADERS, "content-type": "text/event-stream; charset=utf-8", "cache-control": "private, no-store, no-transform", "x-accel-buffering": "no" } });
  });
  sessionRoute("messages", {}, async ({ req, conv, id, gone }) => {
    if (req.method !== "POST") return;
    const raw = await readBody(req, MAX_REQUEST_BODY);
    if (raw === undefined) return json(413, { error: "request too large", code: "message_too_large" });
    if (raw.length > 200_000) return json(413, { error: "message too large", code: "message_too_large" });
    // (so InputRejected below cannot happen over HTTP: 200 KB is far below the token-scan budget; see agent.ts. A
    // typed template / skill's expansion is capped too: prompts.ts EXPANDED_MAX, 413 message_too_large)
    let body: any;
    try { body = JSON.parse(raw); } catch { return json(400, { error: "invalid JSON", code: "bad_json_body" }); }
    // attachments: references to files uploaded before (POST /uploads); text may be empty when there are some
    const atts = body?.attachments === undefined ? [] : body.attachments;
    if (!Array.isArray(atts) || atts.length > 10 || !atts.every((a: any) => typeof a?.name === "string" && a.name.length <= 200 && (a.display === undefined || (typeof a.display === "string" && a.display.length <= 1024)))) {
      return json(400, { error: atts?.length > 10 ? "at most 10 attachments per message" : "invalid attachments", code: Array.isArray(atts) && atts.length > 10 ? "too_many_attachments" : "bad_attachment" });
    }
    if (typeof body?.text !== "string" || (!body.text.trim() && !atts.length)) return json(400, { error: "text is required", code: "text_required" });
    const requestId = typeof body.requestId === "string" && body.requestId.length <= 100 ? body.requestId : undefined;
    // What happens when the session is busy (see WhenBusy in agent.ts). The default keeps the old behavior for every
    // existing client (QA, curl); an idle session ignores it. "interrupt" (Stage 3.8b, D145; HTTP only, a person's
    // message; Stage 5.0a, D262: the queue stays): once nothing refuses the message (model gate, uploads, expansion,
    // send gates), a working session's queue leaves with a task that stops the run (as POST /abort: the goal loop ended,
    // "Stopped."), sends the message, then queues the others again; the answer waits for that task (sendMessage's
    // how.interrupt, src/queue-move.ts). A retried requestId stops nothing; 409 interrupt_not_sent: the task sent nothing.
    const whenBusy = body.whenBusy ?? "steer";
    if (whenBusy !== "steer" && whenBusy !== "followUp" && whenBusy !== "interrupt") return json(400, { error: 'whenBusy must be "steer", "followUp" or "interrupt"' });
    const interrupt = whenBusy === "interrupt" ? agent.interrupter : undefined;
    // (Stage 5.0u, #17, D271) about: {session}: the owner asks PiP about a quoted passage of that session (features/pip.ts)
    let about: string | undefined;
    if (body.about !== undefined) {
      const a = await pipRoutes.about(conv, body.about, body.text);
      if ("refuse" in a) return a.refuse;
      about = a.part;
    }
    // "@<agent> <work>" (Stage 3.9l, D174): a person calls one of the agent definitions at once (src/subagents.ts
    // spawnByPerson): its subagent starts with the rest as its work, nothing goes to this session's model now (the report
    // comes back to it as any child's). Only a name that is a definition this session may call: anything else ("@file",
    // "@./x") is a message as before.
    const call = /^@([a-z0-9][a-z0-9-]{0,39})(?=\s|$)([\s\S]*)$/.exec(body.text);
    if (call) {
      const pid = await sessionProject(agent, conv).catch(() => "");
      const def = (await agentDefs.effective(pid || undefined).catch(() => [])).find((d) => d.name === call[1] && d.use.includes("subagent"));
      if (def) {
        if (atts.length) return json(400, { error: "an @agent call takes no attachments", code: "agent_call_attachments" });
        const work = call[2]!.trim();
        if (!work) return json(400, { error: `say what ${def.name} should do after @${def.name}`, code: "agent_call_empty", params: { name: def.name } });
        try {
          const g = await modelGate(conv); // (no usable model: refused as a message would be; the child runs on this session's)
          if (g.refuse) return g.refuse;
          await notePersonMessage(String(conv.id)); // a person writes (Agent Teams' relay count, as a message)
          const r = await agent.callAgent(conv, def.name, work, body.text, `person:${requestId ?? crypto.randomUUID()}`);
          if ("refuse" in r) return json(409, { error: r.refuse, code: "agent_call_refused", params: { name: def.name } });
          return json(202, { agentCall: { name: r.name, sessionId: r.sessionId, agent: def.name } });
        } catch (e) {
          if (e instanceof SessionGone) return gone();
          throw e;
        }
      }
    }
    // No usable model: refused up front (pi-durable would otherwise end the run with "model not available"). The
    // model is the session's own (POST /model) or the default; English messages, the web UI shows the codes in its
    // own language (params.model for model_unavailable, params.provider for needs_sign_in).
    let next: { provider: string; modelId: string } | undefined;
    try {
      const g = await modelGate(conv);
      if (g.refuse) return g.refuse;
      next = g.next;
    } catch (e) {
      if (e instanceof SessionGone) return gone();
      throw e;
    }
    let expanded: ReturnType<typeof expandCommand>;
    try {
      // re-checked and prepared now (exists, plain file, image sniffed again, image parts for a vision model), in
      // the session's project (409 project_unavailable when its folder cannot be used)
      // (a session in its worktree gets absolute paths: relative ones would resolve inside the worktree)
      const prepared = atts.length ? await (await uploadsFor(conv)).forMessage(id, atts, await imageInput(agent, conv, next), !!(await sessionWorktree(agent, conv))) : undefined;
      // a typed prompt template or skill is sent as the text it expands to (expandFor)
      expanded = await expandFor(conv, body.text);
      await notePersonMessage(String(conv.id)); // a person writes (agent.ts onPersonMessage, Stage 3.3g: Agent Teams' relay count)
      const sent = await sendMessage(conv, expanded?.text ?? body.text, requestId, agent.thinkingLevel, interrupt ? "steer" : whenBusy, prepared, next, agent.chooseNext, expanded, undefined, undefined, { interrupt, context: about });
      return json(202, { ...sent, images: { sent: prepared?.images.length ?? 0, skipped: prepared?.skipped ?? 0 } });
    } catch (e) {
      if (e instanceof UploadError) return json(e.status, { error: e.message, code: e.code });
      if (e instanceof ExpansionTooLarge) return json(413, { error: e.message, code: e.code });
      if (e instanceof ProjectError) return codedError(e);
      if (e instanceof InputRejected) { log(`message rejected in session ${conv.id}: ${(expanded?.text ?? body.text).length} chars not fully scannable`); return json(400, { error: e.message, code: e.code }); }
      if (e instanceof QueueFull) return json(409, { error: e.message, code: e.code, params: e.params });
      if (e instanceof QueueChanging || e instanceof InterruptNotSent) return json(409, { error: e.message, code: e.code });
      if (e instanceof SendRefused) return json(e.status, { error: e.message, code: e.code });
      if (e instanceof SessionGone) return gone();
      throw e;
    }
  });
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
    const rid = body && typeof body === "object" && !Array.isArray(body) ? (body as any).requestId : undefined;
    if (rid !== undefined && (typeof rid !== "string" || !rid || rid.length > 100)) return json(400, { error: "invalid requestId", code: "bad_request_id" });
    try {
      const g = await modelGate(conv);
      if (g.refuse) return g.refuse;
      const r = await continueSession(agent, conv, rid);
      log(`session ${id}: its failed run continues`);
      return json(202, r);
    } catch (e) {
      if (e instanceof ContinueRefused) return json(e.status, { error: e.message, code: e.code });
      if (e instanceof SendRefused) return json(e.status, { error: maskAll(e.message), code: e.code });
      if (e instanceof SessionGone) return gone();
      throw e;
    }
  });
  // Withdraw queued messages: one (/queue/<submission id>) or all (/queue) -> {withdrawn: n}; 0 for one id means it
  // was already placed or withdrawn (not an error). DELETE is state-changing, so the global checks in fetch() apply
  // (Origin required, application/json content-type, else 403/415). No body is read; anything over 1 KB is refused.
  // Move one (Stage 3.8c, D146): POST /queue/<submission id> {mode: "steer" | "followUp" | "interrupt"} -> 200
  // {moved: true}; 409 queue_already_sent (placed, withdrawn, a write), queue_changing (the queue kept changing while it
  // was read), queue_not_movable (a report batch as an Interrupt); 400 bad_queue_move. Interrupt: the message and the
  // other queued ones leave the queue in one commit with a task that stops the run, sends it and queues the others again
  // (src/queue-move.ts). Only steer / followUp items move, as only those can be withdrawn.
  // Edit (Stage 4.1g, D195): POST /queue/<submission id> {mode: "edit"} -> 200 {text, attachments: [{name, display, size,
  // mime, image}]}: the message leaves the queue (as a withdraw) and its words and files come back for the composer, in
  // one commit (agent.ts editQueued); 409 queue_already_sent, queue_not_editable (a report batch, another entry kind,
  // another session's file), queue_text_masked (its words hold a part the display masks: nothing withdrawn).
  sessionRoute("queue", { sub: ID_SUB }, async ({ req, len, smallJson, conv, sub, id, gone }) => {
    if (req.method === "POST") {
      if (len > 1024) return json(413, { error: "request too large" });
      const sid = Number(sub);
      if (sub === undefined || !Number.isSafeInteger(sid) || sid <= 0) return json(400, { error: "say which queued message to move", code: "bad_queue_move" });
      const { body, error } = await smallJson(1024);
      if (error) return error;
      const mode = body?.mode;
      if (mode === "edit") {
        let r: Awaited<ReturnType<typeof editQueued>>;
        try { r = await editQueued(conv, sid); } catch (e) { if (e instanceof SessionGone) return gone(); throw e; }
        if (r === "gone") return json(409, { error: "that message has already gone to the agent", code: "queue_already_sent" });
        if (r === "not_editable") return json(409, { error: "only your own queued messages can be edited", code: "queue_not_editable" });
        if (r === "masked") return json(409, { error: "the message holds hidden ([REDACTED]) parts; cancel it and type it again", code: "queue_text_masked" });
        return json(200, r);
      }
      if (mode !== "steer" && mode !== "followUp" && mode !== "interrupt") return json(400, { error: 'mode must be "steer", "followUp", "interrupt" or "edit"', code: "bad_queue_move" });
      let r: Awaited<ReturnType<Agent["moveQueued"]>>;
      try { r = await agent.moveQueued(conv, sid, mode); } catch (e) { if (e instanceof SessionGone) return gone(); throw e; }
      if (r === "gone") return json(409, { error: "that message has already gone to the agent", code: "queue_already_sent" });
      if (r === "changing") return json(409, { error: "the queue keeps changing; try again", code: "queue_changing" });
      if (r === "not_movable") return json(409, { error: "reports cannot be sent as an Interrupt", code: "queue_not_movable" });
      if (mode === "interrupt") log(`session ${id} queued message ${sid} sent as an Interrupt`);
      return json(200, { moved: true });
    }
    if (req.method !== "DELETE") return;
    if (len > 1024) return json(413, { error: "request too large" });
    let sid: number | undefined;
    if (sub !== undefined) {
      sid = Number(sub);
      if (!Number.isSafeInteger(sid) || sid <= 0) return json(404, { error: "no such queued message" });
    }
    return json(200, { withdrawn: await withdrawQueued(conv, sid) });
  });
  // The session's context by hand (agent.ts compactSession / resetSession / setSessionInstructions; pi-pocket's
  // compact, reset, setInstructions). POST bodies: the size caps are in bytes, generous over the character limits
  // (a CJK character is 3 bytes, a JSON escape up to 6). Refusals are {error, code, params?} (ContextRefused).
  // - compact {instructions?}: the send gate first (a summary is a model request); waits up to 2.5 s for the
  //   outcome -> 200 {outcome: done|nothing|failed|aborted, error?}, else 202 {outcome: "started"} (the state's
  //   compacting / compactionFailure follow it). `task` on every outcome (Stage 3.5p): the compaction's task id,
  //   compactionFailure.taskId when it fails. 409 compacting while one runs.
  // - reset {handoff?}: a new context, with the handoff as its first message. While busy: at the next boundary.
  // - instructions: GET -> {text, masked} (display-masked; masked: parts are hidden, see setSessionInstructions);
  //   POST {text} -> {ok, text} ("" clears them). 400 instructions_masked: an edit kept hidden parts.
  sessionRoute(["compact", "reset", "instructions"], {}, async ({ req, smallJson, conv, id, verb, gone }) => {
    if (!((verb === "compact" || verb === "reset") && req.method === "POST" || verb === "instructions" && (req.method === "GET" || req.method === "POST"))) return;
    try {
      if (verb === "instructions" && req.method === "GET") return json(200, await sessionInstructions(conv));
      const { body, error } = await smallJson(verb === "reset" ? 128 * 1024 : 64 * 1024);
      if (error) return error;
      if (body === null || typeof body !== "object" || Array.isArray(body)) return json(400, { error: "a JSON object is required", code: "bad_text" });
      if (verb === "instructions") {
        const text = await setSessionInstructions(conv, body.text);
        log(`session ${id} instructions ${text ? `set (${text.length} chars)` : "cleared"}`);
        return json(200, { ok: true, text });
      }
      if (verb === "reset") {
        await resetSession(conv, body.handoff);
        log(`session ${id} new context${typeof body.handoff === "string" && body.handoff.trim() ? " with a handoff note" : ""}`);
        return json(200, { ok: true });
      }
      const g = await modelGate(conv);
      if (g.refuse) return g.refuse;
      const task = await compactSession(agent, conv, body.instructions);
      log(`session ${id} compaction started (task ${task})`);
      const r = await compactOutcome(agent, task);
      return json(r.outcome === "started" ? 202 : 200, { ok: true, ...r, task });
    } catch (e) {
      if (e instanceof ContextRefused) return json(e.status, { error: e.message, code: e.code, ...(e.params ? { params: e.params } : {}) });
      if (e instanceof SessionGone) return gone();
      throw e;
    }
  });
  // Remove the session's worktree (Stage 2.3b): DELETE, so the global checks apply (Origin, application/json); no
  // body. Under the session lock: refused while the session works (409 session_busy: an answer, queued messages or a
  // "!" command, agent.ts sessionOccupied, Stage 3.3a; its tools would lose their
  // folder), 409 subagents_in_worktree {count} while linked sessions of it work there (Stage 3.2h), 404 no_worktree, 409
  // project_unavailable. The folder goes (forced: uncommitted changes in it too) and
  // git prunes its record; the branch stays. The session works in the project root again, and a note says so.
  // -> 200 {ok, branch, session (the list row)}; 500 worktree_remove_failed (nothing changed in the session).
  sessionState.register("worktree", { order: 20, load: async (conv) => worktreeField({ worktree: await sessionWorktree(agent, conv) }) }); // in /state
  sessionRoute("worktree", {}, async ({ req, len, conv, id, gone }) => {
    if (req.method !== "DELETE") return;
    if (len > 1024) return json(413, { error: "request too large" });
    try {
      const wt = await withSessionLock(String(conv.id), async () => {
        const wt = await sessionWorktree(agent, conv);
        if (!wt || wt.shared) throw new WorktreeError(404, "no_worktree", "this session has no worktree"); // (shared: a linked session in its parent's, Stage 3.2h)
        if (await sessionOccupied(conv)) throw new WorktreeError(409, "session_busy", "the session is working: stop it first");
        // its linked sessions (subagents, Stage 3.2h; team members, 3.3g) working in it: their folder would go under them; moving them out would
        // take their locks while this one's is held. None can be spawned meanwhile: only this session's model spawns (not working).
        const kids = (await worktreeSharers(agent, String(conv.id), wt.path)).length;
        if (kids) throw new WorktreeError(409, "subagents_in_worktree", "linked sessions of this session work in its worktree: delete them first", { count: kids });
        const p = projects.resolveFor({ conversationId: conv.id, projectId: (await sessionProject(agent, conv)) || null });
        try { await removeWorktree(backends.get(p), p.path, wt); } catch (e: any) {
          log(`session ${id}: removing its worktree failed: ${maskAll(String(e?.message ?? e))}`);
          throw new WorktreeError(500, "worktree_remove_failed", String(e?.message ?? e));
        }
        await detachWorktree(conv, p.path, wt);
        return wt;
      });
      log(`session ${id}: worktree removed (branch ${maskAll(wt.branch)} kept)`);
      return json(200, { ok: true, branch: maskAll(wt.branch), session: await sessionRow(agent, conv) });
    } catch (e) {
      if (e instanceof SessionGone) return gone();
      return codedError(e);
    }
  });
  // The branch picker (Stage 3.1e, src/features/branches.ts): GET / POST /api/sessions/<id>/branches in the session's
  // folder (its worktree, else the project root); a switch drops the project's cached heads (headsChanged).
  registerBranchRoutes({ sessionRoute, json, log, agent, codedError, headsChanged, sharedProjects, folderOf });
  // A new session branched off this one (POST /fork, /resend): made by `make` inside the project store's exclusive
  // section (the project checked as for a new session: 409 project_unavailable), with worktree: its own git worktree
  // made from this session's folder (its worktree while that folder exists, else the root), with the same lock,
  // checks (before anything exists: 400 worktree_unavailable) and undo (the session deleted) as POST /api/sessions.
  const branchOff = async ({ req, srv, conv, id }: SessionCtx, pid: string, worktree: boolean, make: (p: Project) => Promise<any>): Promise<{ forked: any; made?: Made }> => {
    const srcWt = await sessionWorktree(agent, conv);
    // (Stage 3.9b3: checked by the project's backend, async, as its folder may be on an SSH host)
    const fromCwd = async (p: Project) => {
      const ok = !!srcWt && srcWt.path.startsWith(p.path + "/") && (await backends.get(p).pathKind(srcWt.path, { follow: true })) === "dir";
      return ok ? srcWt!.path : p.path;
    };
    if (worktree) {
      srv.timeout(req, 0); // as POST /api/sessions: git and the copy may take minutes
      const p = projects.resolveChecked(pid);
      await checkWorktreeSupport(backends.get(p), p.path);
    }
    const { forked, attached } = await projects.exclusive(async () => {
      const p = projects.resolveChecked(pid);
      const c = await make(p);
      projects.touch(p.id);
      const fid = String(c.id);
      const attached = !worktree ? undefined : withSessionLock(fid, async (): Promise<Made> => {
        let made: Made | undefined;
        try {
          made = await createWorktree(backends.get(p), p.path, fid, await fromCwd(p));
          await attachWorktree(c, made.worktree, made.skipped.length);
          return made;
        } catch (e: any) {
          if (made) await discardWorktree(backends.get(p), p.path, made.worktree).catch(() => {});
          await deleteSessionLocked(c).catch(() => {});
          log(`session ${fid} (fork of ${id}): no worktree (${maskAll(String(e?.message ?? e))}); the session was deleted`);
          if (e instanceof WorktreeError) throw e;
          throw new WorktreeError(500, "worktree_failed", String(e?.message ?? e));
        }
      });
      attached?.catch(() => {}); // awaited below
      return { forked: c, attached };
    });
    return { forked, ...(attached ? { made: await attached } : {}) };
  };
  /** Undo a branch this request made (its send failed): the session deleted, its worktree and branch discarded. */
  const undoFork = async (id: string, c: any, pid: string, made?: Made) => {
    await deleteSession(c).catch(() => {});
    closeStreamsOf(String(c.id));
    if (made) {
      try { const p = projects.resolveChecked(pid); await discardWorktree(backends.get(p), p.path, made.worktree); }
      catch (e: any) { log(`session ${c.id}: its worktree ${maskAll(made.worktree.path)} was not removed: ${maskAll(String(e?.message ?? e))}`); }
    }
    log(`session ${c.id} (resend of ${id}): the send failed; the session was deleted`);
  };
  /** The worktree part of a branch's answer: {worktree: {branch}, skipped?}, masked; nothing without a worktree. */
  const madeJson = (made?: Made) => made ? { worktree: { branch: maskAll(made.worktree.branch) }, ...(made.skipped.length ? { skipped: maskDeep(made.skipped.slice(0, 50)) } : {}) } : {};
  // Fork from an answer (Stage 2.3e; agent.ts forkSession): {entryId, worktree?} -> a new session of the same project
  // whose history is this one's through that entry, titled "<title> (fork)", meta.forkedFrom. entryId: one of this
  // session's stored answers that called no tools (400 bad_entry, 404 no_such_entry, 400 not_forkable). The project
  // and worktree: branchOff. -> 201 {id, projectId, forkedFrom, worktree?, skipped?}.
  sessionRoute("fork", {}, async (ctx) => {
    const { req, smallJson, conv, id, gone } = ctx;
    if (req.method !== "POST") return;
    const { body, error } = await smallJson(1024);
    if (error) return error;
    const obj = body && typeof body === "object" && !Array.isArray(body) ? body : {};
    if (obj.worktree !== undefined && typeof obj.worktree !== "boolean") return json(400, { error: "worktree must be true or false", code: "bad_worktree" });
    const entryId = typeof obj.entryId === "number" ? obj.entryId : NaN;
    try {
      await forkPoint(conv, entryId);
      const pid = await sessionProject(agent, conv);
      if (!pid) return json(400, { error: "this session belongs to no project", code: "project_required" });
      const { forked, made } = await branchOff(ctx, pid, !!obj.worktree, (p) => forkSession(agent, conv, entryId, p));
      const fid = String(forked.id), forkedFrom = { sessionId: id, entryId };
      log(`session ${fid} forked from session ${id} at entry ${entryId}${made ? `, in a worktree on branch ${maskAll(made.worktree.branch)}` : ""}`);
      return json(201, { id: fid, projectId: pid, forkedFrom, ...madeJson(made) });
    } catch (e) {
      if (e instanceof ForkRefused) return json(e.status, { error: e.message, code: e.code });
      if (e instanceof SessionGone) return gone();
      return codedError(e);
    }
  });
  // Send a message again in a new session (Stage 2.3f; agent.ts resendPoint / branchSession; adapted from pi-pocket
  // (MIT) commands.ts resend): {entryId, text?, model?, worktree?, requestId?}. entryId: one of this session's user
  // messages, or an answer (Retry on its error / cut-off note: the newest user message before it); 400 bad_entry,
  // 404 no_such_entry, 400 not_resendable. The new session forks just before that message (none of the history when
  // it was the first) and is sent it: edited (text; unchanged or absent: as stored, with its attachments, 400
  // text_masked / text_required / bad_text), to this session's model or to `model` ({provider, modelId,
  // thinkingLevel?}, checked like POST /model: the fork's own model; the level defaults to this session's, clamped).
  // Everything is checked before the fork exists: the text (sendMessage's scan, 400 input_unscannable), the model
  // (the send gate's codes, as POST /messages), the attachments (re-read from the uploads folder of the session that
  // sent them); a send refused after all deletes the fork it made (undoFork). This session is not changed (only its
  // meta's resends). requestId (1-100 chars): a repeated request finds the fork made for it and sends nothing twice
  // (the send carries the same requestId; overlapping repeats are serialised) -> 200 instead of 201. Title
  // "<title> (edit)" / "(retry)". A typed template / skill (Stage 2.5e): sent again with its command (the stored
  // expansion) unless edited; an edited "/name ..." is expanded again in this session's folder (expandFor; 413
  // message_too_large), so the fork shows the command too.
  // -> 201 {id, projectId, forkedFrom, edited, model?, worktree?, skipped?, images: {sent, skipped}}.
  sessionRoute("resend", {}, async (ctx) => {
    const { req, smallJson, conv, id, gone } = ctx;
    if (req.method !== "POST") return;
    const { body, error } = await smallJson(MAX_REQUEST_BODY);
    if (error) return error;
    const obj = body && typeof body === "object" && !Array.isArray(body) ? body : {};
    if (obj.worktree !== undefined && typeof obj.worktree !== "boolean") return json(400, { error: "worktree must be true or false", code: "bad_worktree" });
    if (typeof obj.text === "string" && obj.text.length > 200_000) return json(413, { error: "message too large", code: "message_too_large" });
    if (obj.requestId !== undefined && (typeof obj.requestId !== "string" || !obj.requestId || obj.requestId.length > 100)) return json(400, { error: "invalid requestId", code: "bad_request_id" });
    if (obj.model !== undefined && (obj.model === null || typeof obj.model !== "object" || Array.isArray(obj.model))) return json(400, { error: "that model is not available; reload the list", code: "unknown_model" });
    const entryId = typeof obj.entryId === "number" ? obj.entryId : NaN;
    const requestId: string | undefined = obj.requestId;
    try {
      const point = await resendPoint(conv, entryId);
      const { text, edited, command } = resendText(point, obj.text);
      const expanded: Expanded | undefined = command ? { ...command, text } : edited ? await expandFor(conv, text) : undefined;
      if (expanded) checkSendable(expanded.text); // (as resendText for the text: before the fork exists)
      const pid = await sessionProject(agent, conv);
      if (!pid) return json(400, { error: "this session belongs to no project", code: "project_required" });
      // the model: the one asked for (the fork's own), else this session's next (the send gate, as POST /messages)
      let own: { ref: { provider: string; modelId: string }; thinkingLevel: string } | undefined, next: { provider: string; modelId: string } | undefined;
      if (obj.model) {
        const level = obj.model.thinkingLevel ?? (await conv.agent(context))?.thinkingLevel;
        own = await checkModelChoice(agent, { ...obj.model, thinkingLevel: typeof level === "string" ? level : undefined }, directory);
        next = own.ref;
      } else {
        const g = await modelGate(conv);
        if (g.refuse) return g.refuse;
        next = g.next;
      }
      // a repeated request: its fork, which gets the same send again (pi-durable keeps one submission per requestId).
      // The lookup and the fork's creating commit (which records the requestId) run under one lock per source and
      // requestId: a repeat that overlaps the first (a double submit, a client retrying while the worktree is made)
      // waits for it and finds its fork, instead of making a second one.
      const fork = async () => {
        const again = requestId !== undefined ? await resendFork(agent, conv, requestId) : undefined;
        const absolute = again ? !!(await sessionWorktree(agent, again)) : !!obj.worktree;
        const prepared = point.attachments.length ? await (await uploadsFor(conv)).forMessage(point.owner ?? id, point.attachments, await imageInput(agent, conv, next), absolute) : undefined;
        if (again) return { again, forked: again, prepared };
        const suffix = edited ? " (edit)" : " (retry)";
        const b = await branchOff(ctx, pid, !!obj.worktree, (p) => branchSession(agent, conv, point.at, p, { suffix, ...(own ? { model: own } : {}), ...(requestId !== undefined ? { requestId } : {}) }));
        return { ...b, prepared };
      };
      const { again, forked, made, prepared } = requestId !== undefined ? await withSessionLock(`resend:${id}:${requestId}`, fork) : await fork();
      const fid = String(forked.id);
      // the fork has its own model (own) or the source's choice: chooseNext picks under the lock, as POST /messages.
      // A send refused after all (the checks above make that rare): a fork this request made goes again (no empty
      // "(edit)" session left behind; the source's resends keep its id, which then finds no live session).
      try {
        await sendMessage(forked, expanded?.text ?? text, requestId, agent.thinkingLevel, "steer", prepared, own ? undefined : next, agent.chooseNext, expanded);
      } catch (e) {
        if (!again) await undoFork(id, forked, pid, made);
        throw e;
      }
      const forkedFrom = { sessionId: id, entryId: point.at ?? 0 };
      log(`session ${fid} ${again ? "(again) " : ""}resends message ${point.entryId} of session ${id}${edited ? " (edited)" : ""}${own ? ` to ${own.ref.provider}/${own.ref.modelId}` : ""}${made ? `, in a worktree on branch ${maskAll(made.worktree.branch)}` : ""}`);
      const wt = again ? worktreeField({ worktree: await sessionWorktree(agent, again) }) : madeJson(made);
      return json(again ? 200 : 201, maskDeep({
        id: fid, projectId: pid, forkedFrom, edited, ...(own ? { model: own.ref } : {}), ...wt,
        images: { sent: prepared?.images.length ?? 0, skipped: prepared?.skipped ?? 0 },
      }));
    } catch (e) {
      if (e instanceof ForkRefused) return json(e.status, { error: e.message, code: e.code });
      if (e instanceof UploadError) return json(e.status, { error: e.message, code: e.code });
      if (e instanceof ExpansionTooLarge) return json(413, { error: e.message, code: e.code });
      if (e instanceof InputRejected) return json(400, { error: e.message, code: e.code });
      if (e instanceof SessionGone) return gone();
      return codedError(e);
    }
  });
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
  registerDesignRoutes({ sessionRoute, json, log, codedError, store: designs, checker: designCheck, extensions, registerState: sessionState.register, archifyFolder: (cid) => archify.folderOf(cid), archifyJail: (cid) => archify.jail(cid), viewTarget: async (conv) => { const p = projects.resolveFor({ conversationId: conv.id, projectId: (await sessionProject(agent, conv)) || null }); return { sb: backends.get(p), root: p.path, cwd: await sessionFolder(agent, conv, p.path, remotePaths(p)) }; } }); // design mode (Stage 4.0a, D189)
  registerContextUsageRoutes({ sessionRoute, json, agent }); // the meter's context detail (Stage 3.9i, D171)
  registerAskRoutes({ sessionRoute, json, log, agent, board: askBoard, registerState: sessionState.register, refreshState }); // the Ask card (Stage 4.1d, D192)
  registerPriority({ agent, log }); // the list rows' failed runs and failed subagents (Stage 4.1e, D193)
  registerRunningRoutes({ route, json, agent, folderOf: shownFolder }); // GET /api/running: the Running now board (Stage 4.5a, D208)
  registerStallWatch({ agent, log, stall }); // a linked session at work with no progress: its parent told once (Stage 5.0g, D265)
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
      const wt = await sessionWorktree(agent, conv), pid = await sessionProject(agent, conv);
      await deleteSession(conv);
      closeStreamsOf(id);
      log(`session ${id} deleted`);
      await dropWorktree(id, pid, wt);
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
    flows.close();
    if (started) server.stop(true);
    agent.closeGoals(); // (a goal check the sandbox stop kills is cut off, not counted: agent.ts shutdownCut)
    agent.closeTitles(); // (a title request still out is dropped; the session keeps its first-message title)
    agent.closeProgress(); // (Stage 5.2d) no new progress job; one under way is waited for below
    await lsp.close().catch(() => {}); // (Stage 3.9p) every language server asked to shut down, at most 3 s
    background.close(); // (Stage 3.9v) running background tasks marked lost: the sandbox stop below ends them
    sandboxes.stop();
    await mcp.close().catch(() => {}); // (Stage 3.7b) every MCP instance stopped, the config watch closed
    await ssh.close().catch(() => {}); // (Stage 3.9c) every SSH master stopped
    proxy?.close();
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
            entry.notify!(JSON.stringify(agent.activity.snapshot()));
            ping = setInterval(() => { try { controller.enqueue(enc.encode(": ping\n\n")); } catch { close(); } }, 15_000);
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
      if (url.pathname === "/api/sessions" && req.method === "POST") {
        const { body, error } = await smallJson(1024);
        if (error) return error;
        const obj = body && typeof body === "object" && !Array.isArray(body) ? body : {};
        const raw = obj.projectId;
        if (typeof raw !== "string" || raw === "") return json(400, { error: "choose a project for the new session (projectId)", code: "project_required" });
        if (obj.worktree !== undefined && typeof obj.worktree !== "boolean") return json(400, { error: "worktree must be true or false", code: "bad_worktree" });
        const pid = raw;
        await projects.freshen(); // (Stage 3.9o)
        try {
          // git worktree add, stash and the copy may each take up to 2 min on a large checkout: no idle timeout (a
          // client cut off at 60 s would retry and make a second session and branch)
          if (obj.worktree) srv.timeout(req, 0);
          const { conv, made } = await newSession(pid, { worktree: !!obj.worktree });
          const sid = String(conv.id);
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
            if (e instanceof UploadError) return json(e.status, { error: e.message, code: e.code });
            throw e;
          } finally { uploadsInFlight--; }
        }
        if (up[2] === undefined && req.method === "GET") {
          // (Stage 4.6b, D213) ?names=a.png,b.txt (at most 10): which of a composer's kept attachments are still stored
          // files here -> {files: [{name, size}]} (a reload puts back only those)
          const names = (url.searchParams.get("names") ?? "").split(",").filter(Boolean);
          try { return json(200, { files: await uploads.present(up[1], names) }); }
          catch (e) { if (e instanceof UploadError) return json(e.status, { error: e.message, code: e.code }); throw e; }
        }
        if (up[2] !== undefined && req.method === "GET") {
          // An <img> GET carries no Origin: Sec-Fetch-Site, when the browser sends it, must say same-origin (or none: typed
          // into the address bar), so a foreign page cannot embed it (with auth off there is no cookie to stop it).
          const sfs = req.headers.get("sec-fetch-site");
          if (sfs !== null && sfs !== "same-origin" && sfs !== "none") return json(403, { error: "cross-site image request" });
          // ?from=<id>: an inherited message of a fork shows the source's file (state items say whose: owner). Only a
          // session this one was forked from (its project, so the same uploads), never any other session's folder.
          const from = url.searchParams.get("from");
          if (from !== null && from !== up[1] && !(/^\d{1,15}$/.test(from) && await isForkAncestor(agent, conv, from))) return json(404, { error: "no such image" });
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
  const ver = versionInfo();
  log(`piayn listening on ${originFor("http", opts.host, opts.port)} (version ${ver.version}${ver.commit ? ` ${ver.commit}` : ""}, auth ${authMode}, model ${(() => { const r = agent.modelRef(); return r ? `${r.provider}/${r.modelId}` : "(provider not configured)"; })()}, thinking ${agent.thinkingLevel}, bun ${Bun.version}, execPath ${process.execPath})`);

  prices.start(); // (Stage 3.4f) a first fetch in the background when the table is missing or a day old, then hourly looks
  void spend.start(); // (Stage 3.4g) read the spend doc and book what the ledger missed, in the background
  let closing = false;
  const shutdown = async (sig: string, code = 0) => {
    if (closing) return;
    closing = true;
    log(`${sig}: shutting down`);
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
