// HTTP server (Bun.serve): static UI, JSON API, SSE per session. Login (token -> cookie) only with --auth token; the
// default (--auth off) has no login and relies on the bind/peer-address rules below (loopback or Tailscale only).
import { chmodSync, existsSync, mkdirSync, rmSync, statSync, watch, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isIP } from "node:net";
import { deviceId, ensureDirs, modelsJsonPath, resolvePaths } from "./home.ts";
import type { CodeMode } from "./codemode.ts";
import { archiveSession, compactOutcome, compactSession, ContextRefused, resetSession, sessionInstructions, setSessionInstructions, context, countByProject, createSession, deleteSession, deleteSessionLocked, exportSession, getSession, imageInput, listSessions, openAgent, projectSessions, renameSession, sendMessage, sessionModelInfo, sessionProject, sessionWorking, sessionEdits, noteRevert, setSessionModel, runStartedAt, stoppedTasks, stopSession, summarize, historyItems, toolResultText, toolResultImage, MAX_HISTORY_LIMIT, searchSession, MAX_SEARCH_QUERY, withdrawQueued, sessionPlan, setPlanMode, sessionGoal, setGoal, clearGoal, sessionSchedules, addSchedule, cancelSchedule, submittedRequest, forkPoint, forkSession, branchSession, resendPoint, resendText, resendFork, checkSendable, checkModelChoice, forkedFromInfo, isForkAncestor, ForkRefused, attachWorktree, detachWorktree, sessionWorktree, worktreeField, withSessionLock, sessionRow, InputRejected, QueueFull, SessionGone, TitleInvalid, type Agent, type ThinkingLevel } from "./agent.ts";
import { browseDirs, makeDir, PROJECT_COLORS, PROJECT_ID, ProjectError, ProjectStore, type Project, type ProjectRow } from "./projects.ts";
import { migrateLegacyDefault } from "./legacy.ts";
import { ProjectSandboxes, run as sandboxRun } from "./project-sandbox.ts";
import { branchField, HeadCache, headWithin, sameHead, HEAD_FRESH_MS, type Head } from "./branch.ts";
import { checkWorktreeSupport, createWorktree, discardWorktree, removeWorktree, worktreeRootOf, WorktreeError } from "./worktrees.ts";
import { ModelsError } from "@earendil-works/pi-ai/models";
import { FileCredentialStore, LoginError } from "./credentials.ts";
import { FLOW_ID, LoginFlows, type FlowSnapshot } from "./login-flow.ts";
import { HIDDEN_PROVIDERS, preferredDefault, ProviderDirectory } from "./registry.ts";
import { Auth } from "./auth.ts";
import { acquireLock } from "./lock.ts";
import { RESTART_CODE } from "./supervise.ts";
import { versionInfo } from "./version.ts";
import { maskAll, maskAllClipped, maskDeep, registerSecret, MIN_SECRET_LENGTH, setMaskLog, setTokenHashSource, takeShortSecretWarnings } from "./mask.ts";
import { type ModelResult, PROVIDER_ID, thinkingWarning } from "./models.ts";
import { ProviderError, ProviderStore } from "./provider.ts";
import { createAllowlist, startProxy } from "./netproxy.ts";
import { rotatingLog } from "./logfile.ts";
import { buildFsHelper, bwrapAvailable, createConfinedEnv, DEFAULT_SANDBOX_NET, reapProcessGroups, type SandboxFs, type SandboxNet } from "./sandbox.ts";
import { exportFileName } from "./export.ts";
import { loadStatic, SECURITY_HEADERS } from "./static.ts";
import { MAX_UPLOAD_BODY, UPLOAD_CONCURRENCY, UPLOAD_MAX_BYTES, UploadError, Uploads } from "./upload.ts";
import { rawImage, viewFile, ViewError } from "./view.ts";
import { FILES_QUERY_MAX, FileLists, filterFiles } from "./files.ts";
import { commandRows, createCommandSources, expandCommand, ExpansionTooLarge, type Expanded } from "./prompts.ts";
import { changesIn, ChangesError, diffOf, maskChanges, revertFile, type Changes } from "./changes.ts";
import { PLAN_APPROVED, type PlanState } from "./plan.ts";
import { CHECK_MAX_BYTES, goalCommand, GoalRefused, type GoalView } from "./goals.ts";
import { scheduleKind, ScheduleRefused, scheduleRequest, type ScheduleView } from "./schedules.ts";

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
/** Route ids of the providers routes. */
const PROVIDER_ROUTE_ID = /^[a-z0-9-]{1,64}$/;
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
  const projects = new ProjectStore({ file: paths.projectsFile, log: (l) => log(l) });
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
  const sandboxes = new ProjectSandboxes({ runDir: paths.run, pgids: paths.pgids, helperJs, net, proxySocket: net !== "off" ? proxySocket : undefined, homesDir: paths.homes, log: (l) => log(l) });
  const fileLists = new FileLists(); // GET /api/sessions/:id/files (src/files.ts)
  const changesLooks = new Map<string, Promise<Changes>>(); // GET /api/sessions/:id/changes under way, by session
  const heads = new HeadCache(); // the header's branch (src/branch.ts): /state and the SSE state
  log(`PIAYN_HOME ${paths.root}; ${projects.list().length} project(s); sandbox network ${net}`);
  /** The tools' environment of one conversation: its project (checked on every build) in that project's sandbox. */
  // The conversation's cwd is its project's root, or its worktree inside the root (Stage 2.3b): the tools work there
  // (a cwd outside the root, or gone, falls back to the root), the context files' walk stops at the worktree's top.
  const envFor = (t: { conversationId: unknown; cwd?: string; projectId?: string }) => {
    const p = projects.resolveFor(t); // throws ProjectError project_unavailable: the tool call ends with a clean error
    const sb = sandboxes.get(p);
    const contextRoot = t.cwd !== undefined ? worktreeRootOf(p.path, t.cwd) : undefined;
    return createConfinedEnv(p.path, sb.shellPath, { fs: sb.fs, spillDir: paths.spill, homePath: sb.homePath, cwd: t.cwd, ...(contextRoot ? { contextRoot } : {}) });
  };
  /**
   * After a session is deleted: its worktree folder goes (forced; git prunes its record), its branch stays. Best effort:
   * a failure (project gone or unavailable, git refusing) is logged, never the delete's failure.
   */
  const dropWorktree = async (sid: string, pid: string, wt: { path: string; branch: string } | undefined) => {
    if (!wt) return;
    try {
      const p = projects.resolveFor({ conversationId: sid, projectId: pid || null });
      await removeWorktree(sandboxes.get(p), p.path, wt);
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
  const commands = createCommandSources(paths.root);
  /**
   * A session's goal check (Stage 2.5j, goals.ts): `bash -c` in its project's sandbox and folder (its worktree if any),
   * the project's network as the agent's own bash has it (a check that passes there must not fail here for want of it),
   * stderr into stdout, the output's end kept (CHECK_MAX_BYTES). RAW output: the goal hook exec-masks it.
   */
  const runGoalCheck = async (t: { conversationId: string; projectId?: string | null; cwd?: string }, command: string, o: { signal: AbortSignal; timeoutMs: number }) => {
    const p = projects.resolveFor({ conversationId: t.conversationId, projectId: t.projectId ?? null });
    const r = await sandboxRun(sandboxes.get(p), ["/bin/bash", "-c", `exec 2>&1\n${command}`], { cwd: t.cwd, net: true, timeoutMs: o.timeoutMs, maxBytes: CHECK_MAX_BYTES, keepTail: true, signal: o.signal });
    return { code: r.code, output: r.stdout + r.stderr, timedOut: r.timedOut };
  };
  // the goal hook changed a session's goal: its open streams get it (set once the hubs exist, below)
  let goalChanged = (_id: string) => {};
  const goalTimeoutMs = Number(process.env.PIAYN_GOAL_TIMEOUT_MS) > 0 ? Number(process.env.PIAYN_GOAL_TIMEOUT_MS) : undefined; // tests
  // a schedule task changed a session's schedules (Stage 2.5k): its open streams get them (set once the hubs exist)
  let schedulesChanged = (_id: string) => {};
  // the model wrote a session's title (Stage 2.5r): set once the streams exist (below)
  let titleWritten = (_id: string, _title: string) => {};
  // a model request ended (Stage 2.5l): the provider directory, made after the agent, checks a sign-in it names (below)
  let modelResult = (_r: ModelResult) => {};
  // tests only: the harness clock this far ahead (a restart "later" sends what came due meanwhile), the schedules' look
  const clockOffset = Number(process.env.PIAYN_CLOCK_OFFSET_MS) || 0;
  const scheduleTickMs = Number(process.env.PIAYN_SCHEDULE_TICK_MS) > 0 ? Number(process.env.PIAYN_SCHEDULE_TICK_MS) : undefined;
  const agent: Agent = await openAgent({ ...(clockOffset ? { now: () => Date.now() + clockOffset } : {}), scheduleTickMs, onSchedule: (id) => schedulesChanged(id), onModelResult: (r) => modelResult(r), runGoalCheck, goalTimeoutMs, onGoal: (id) => goalChanged(id), onTitle: (id, title) => titleWritten(id, title), commands, dbPath, envFor, legacyProject: () => projects.legacyId, projectModel: (id) => projects.get(id)?.defaultModel, ready, provider, log, spillDir: paths.spill, stub: opts.stub, netNote, thinkingLevel: opts.thinkingLevel, credentials, stubProviders: opts.stubProviders });
  try { await migrateLegacyDefault(agent, projects, { folder: paths.legacyWorkspace, log: (l) => log(l) }); } finally { migrated(); }
  // Status rows, the expired-sign-in sweep and model rows (registry.ts); sign-in flows (login-flow.ts).
  const directory = new ProviderDirectory({ models: agent.registry, store: credentials, log });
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
  const uploadsCache = new Map<string, { fs: SandboxFs; up: Uploads }>();
  const uploadsOf = (p: Project): Uploads => {
    const sb = sandboxes.get(p);
    const hit = uploadsCache.get(p.id);
    if (hit && hit.fs === sb.fs) return hit.up;
    const up = new Uploads({ fs: sb.fs, workspace: p.path, prefix: ".piayn/uploads", ...(p.legacy ? { legacyPrefix: "uploads" } : {}), log: (l) => log(l), images: agent.images });
    uploadsCache.set(p.id, { fs: sb.fs, up });
    return up;
  };
  /** The session's project, checked (ProjectError 409 project_unavailable), and its Uploads. */
  const uploadsFor = async (conv: any): Promise<Uploads> => {
    const pid = await sessionProject(agent, conv);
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
      return await heads.get(`${p.id}\0${cwd ?? ""}`, { fs: sandboxes.get(p).fs, root: p.path, cwd });
    } catch { return undefined; }
  };
  /**
   * A session's templates and skills (prompts.ts find): from its folder (its worktree or the root) up to its worktree's
   * top or the project's root.
   */
  const sessionCommands = async (conv: any) => {
    const p = projects.resolveFor({ conversationId: conv.id, projectId: (await sessionProject(agent, conv)) || null });
    const cwd = (await sessionWorktree(agent, conv))?.path ?? p.path;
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
  agent.harness.resume();
  // The sidebar's row status (Stage 2.5c, src/activity.ts): one observer of the task graph for every session.
  agent.activity.follow(await agent.harness.taskGraph(context));
  const pruneTimer = setInterval(() => reapProcessGroups(paths.pgids, true), 60_000);

  const serveStatic = loadStatic(paths.public);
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
  // plan: the session's plan mode (meta.plan, not in the view; sessionPlan), loaded once and kept current by the plan
  // route, which pushes (push: the hub's own, also used by the view subscription). goal: its goal (meta.goal,
  // sessionGoal), likewise, kept current by the goal route and the goal hook (goalChanged). schedules: its scheduled
  // messages (sessionSchedules), kept current by the schedules routes and the schedule tasks (schedulesChanged).
  type Hub = { view: any; stopped: Set<number>; plan: { plan?: PlanState }; goal: { goal?: GoalView }; schedules: { schedules?: ScheduleView[] }; push?: () => void; runStart?: RunStart; head?: Head; headKnown: boolean; headSeq: number; clients: Set<(s: string) => void>; latest: string; timer?: ReturnType<typeof setTimeout>; headTimer?: ReturnType<typeof setTimeout>; unsubscribe?: () => void };
  const runTaskOf = (value: any) => value?.docs?.["pi.live"]?.run?.taskId;
  const summaryOpts = (stopped: ReadonlySet<number>, value?: any, runStart?: RunStart) => ({
    contextWindow: agent.contextWindow, stopped,
    runStartedAt: runStart && runStart.taskId === runTaskOf(value) ? runStart.at : undefined,
  });
  const hubs = new Map<string, Promise<Hub>>();
  /** A hub's state for its clients: the summary, the branch, plan mode, the goal and the scheduled messages. */
  const hubState = (h: Hub) => JSON.stringify({ ...summarize(h.view.value, summaryOpts(h.stopped, h.view.value, h.runStart)), ...branchField(h.head, h.headKnown), ...h.plan, ...h.goal, ...h.schedules });
  /** Read a session's goal again for its hubs and push it (the goal route, the goal hook). */
  const pushGoal = async (id: string) => {
    for (const [k, p] of hubs) {
      if (Number(k) !== Number(id)) continue;
      const h = await p.catch(() => undefined);
      if (h) { h.goal = await sessionGoal(agent, { id: Number(id) }); h.push?.(); }
    }
  };
  goalChanged = (id) => { void pushGoal(id).catch(() => {}); };
  /** Read a session's scheduled messages again for its hubs and push them (the schedules routes, the schedule tasks). */
  const pushSchedules = async (id: string) => {
    for (const [k, p] of hubs) {
      if (Number(k) !== Number(id)) continue;
      const h = await p.catch(() => undefined);
      if (h) { h.schedules = await sessionSchedules(agent, { id: Number(id) }); h.push?.(); }
    }
  };
  schedulesChanged = (id) => { void pushSchedules(id).catch(() => {}); };
  async function attach(id: string, conv: any, send: (s: string) => void) {
    let p = hubs.get(id);
    if (!p) {
      p = (async () => {
        const stopped = await stoppedTasks(agent, conv);
        const plan = await sessionPlan(agent, conv);
        const goal = await sessionGoal(agent, conv);
        const schedules = await sessionSchedules(agent, conv);
        const view = await conv.viewState(context);
        const firstHead = headFor(conv);
        const first = await headWithin(firstHead);
        const h: Hub = { view, stopped, plan, goal, schedules, clients: new Set(), latest: "", head: first.head, headKnown: first.known, headSeq: 0 };
        const push = () => {
          const next = hubState(h);
          if (next === h.latest) return;
          h.latest = next;
          for (const c of h.clients) c(next);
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
        void firstHead.then((head) => { if (h.headSeq === 0) setHead(head); });
        await trackRun();
        h.latest = hubState(h);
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
      })();
      hubs.set(id, p);
      p.catch(() => hubs.delete(id));
    }
    const hub = await p;
    hub.clients.add(send);
    // a fresh summary, not hub.latest: that one carries live.now from the last view change, which can be seconds old
    // during a backoff or a long tool run (the client takes live.now as the server's current time)
    send(hubState(hub));
    let done = false;
    return () => {
      if (done) return;
      done = true;
      hub.clients.delete(send);
      if (hub.clients.size === 0 && hubs.get(id) === p) {
        clearTimeout(hub.timer);
        clearTimeout(hub.headTimer);
        hub.unsubscribe?.();
        hub.view.dispose?.();
        hubs.delete(id);
      }
    };
  }
  const hubStats = () => ({ hubs: hubs.size });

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
  /** A flow snapshot for the browser: display-masked, except the event URLs (validated when the event was taken). */
  const flowJson = (snap: FlowSnapshot) => {
    const out: any = maskDeep(snap);
    snap.events.forEach((ev: any, i: number) => {
      const o = out.events[i];
      if (ev.kind !== "event") return;
      if (ev.type === "auth_url") o.url = ev.url;
      if (ev.type === "device_code") o.verificationUri = ev.verificationUri;
      if (ev.type === "info" && Array.isArray(ev.links)) ev.links.forEach((l: any, j: number) => { o.links[j].url = l.url; });
    });
    if (snap.defaultSet) out.default = maskDeep(defaultInfo());
    return out;
  };
  const providersBody = async (sweep: { at: number | null; running: boolean; timedOut?: boolean }) => {
    const rows = await directory.list();
    return maskDeep({ providers: rows, sweep, anyConfigured: rows.some((r) => r.configured) });
  };
  type SmallJson = (max: number) => Promise<{ body?: any; error?: Response }>;
  /** /api/providers*, /api/models* (see the route table in README "HTTP"). */
  async function providerRoutes(url: URL, req: Request, smallJson: SmallJson): Promise<Response> {
    const p = url.pathname, method = req.method;
    const post = async (max: number) => {
      const r = await smallJson(max);
      if (r.error) return { error: r.error };
      return { body: r.body && typeof r.body === "object" && !Array.isArray(r.body) ? r.body : {} };
    };
    if (p === "/api/providers") {
      if (method !== "GET") return json(405, { error: "method not allowed" });
      directory.maybeSweep();
      return json(200, await providersBody(directory.sweepStatus()));
    }
    if (p === "/api/providers/check") {
      if (method !== "POST") return json(405, { error: "method not allowed" });
      const { error } = await post(1024);
      if (error) return error;
      const sweep = await directory.sweep({ budgetMs: 20_000 });
      return json(200, await providersBody(sweep));
    }
    const flow = /^\/api\/providers\/login\/([^/]+)(?:\/(answer|cancel))?$/.exec(p);
    if (flow) {
      if (!FLOW_ID.test(flow[1])) return json(404, { error: "This sign-in has ended", code: "flow_gone" });
      if (flow[2] === undefined) {
        if (method !== "GET") return json(405, { error: "method not allowed" });
        const a = Number(url.searchParams.get("after") ?? 0);
        const after = Number.isSafeInteger(a) && a >= 0 ? a : 0;
        return json(200, flowJson(await flows.wait(flow[1], after, 25_000)));
      }
      if (method !== "POST") return json(405, { error: "method not allowed" });
      if (flow[2] === "answer") {
        const { body, error } = await post(8192);
        if (error) return error;
        flows.answer(flow[1], typeof body.promptId === "string" ? body.promptId : "", body.value);
        return json(200, { ok: true });
      }
      const { error } = await post(1024);
      if (error) return error;
      flows.cancel(flow[1]);
      return json(200, { ok: true });
    }
    const act = /^\/api\/providers\/([^/]+)\/(login|logout)$/.exec(p);
    if (act) {
      if (method !== "POST") return json(405, { error: "method not allowed" });
      const pid = act[1];
      const { body, error } = await post(1024);
      if (error) return error;
      if (!PROVIDER_ROUTE_ID.test(pid) || HIDDEN_PROVIDERS.includes(pid) || !agent.registry.getProvider(pid)) return json(404, { error: "Unknown provider", code: "unknown_provider" });
      if (act[2] === "login") {
        if (body.type !== "api_key" && body.type !== "oauth") return json(400, { error: "This provider does not support that sign-in method", code: "login_unsupported" });
        return json(202, flows.start(pid, body.type));
      }
      // logout: only a credential stored here; a key from the server's environment or local credentials stays
      if (pid === PROVIDER_ID) return json(404, { error: "Nothing is stored for this provider (CLIProxyAPI is set on its own page)", code: "not_stored" });
      if (await credentials.read(pid)) {
        await credentials.delete(pid);
        directory.markSignedIn(pid);
        const still = await directory.isConfigured(pid);
        log(`logout ${pid}${still ? " (an environment key is used instead)" : ""}`);
        return json(200, { ok: true, ...(still ? { warnings: ["env_fallback"] } : {}) });
      }
      if (await directory.isConfigured(pid)) return json(409, { error: "Set by a server environment variable or local credentials; cannot log out here", code: "env_managed" });
      return json(404, { error: "Nothing is stored for this provider", code: "not_stored" });
    }
    if (p === "/api/models") {
      if (method !== "GET") return json(405, { error: "method not allowed" });
      // codeMode: the setting (Settings > Models); codeModePinned: set by --code-mode (the setting is read-only then)
      return json(200, maskDeep({ models: await directory.availableModels(), default: defaultInfo(), pinned: provider.pinned, thinkingDefault: agent.thinkingLevel, codeMode: agent.codeModeSetting(), codeModePinned: provider.codeModePinned, autoTitles: provider.autoTitles(), favorites: provider.favorites() }));
    }
    if (p === "/api/models/default") {
      if (method !== "POST") return json(405, { error: "method not allowed" });
      const { body, error } = await post(1024);
      if (error) return error;
      const r = "model" in body && body.model === null ? await provider.setDefault(null, async () => true)
        : await provider.setDefault({ provider: body.provider, modelId: body.modelId, thinkingLevel: body.thinkingLevel }, (id) => id === "piayn-stub" && !!opts.stub ? Promise.resolve(true) : directory.isConfigured(id));
      return json(200, maskDeep({ ok: true, ...r, default: defaultInfo() }));
    }
    return json(404, { error: "not found" });
  }

  /**
   * Deletes every session of a project (remove {sessions: "delete"}; inside the store's exclusive section, so none can be
   * created meanwhile). `expect` ({active, archived}, the counts the user confirmed): when the project's sessions no
   * longer match them (one created, unarchived or deleted elsewhere while the dialog was open), 409 project_changed with
   * the fresh {active, archived} and nothing is deleted; without it every session goes (API compatibility). Then every
   * session is checked: one working (a run or queued messages) refuses the whole delete
   * (409 project_busy {busy}) before anything is deleted. Then each goes the way POST /api/sessions/:id/delete goes
   * (tombstone + abort, open streams get `event: gone`). A failure stops there (500 project_delete_failed {deleted,
   * total}): the sessions already deleted stay deleted, the project and the rest stay. A message sent between the check
   * and a session's delete is withdrawn by that delete, as with a single session delete. Returns the deleted ids.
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
    for (const c of convs) if (await sessionWorking(c)) busy++;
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
  /** Session counts per project (one scan); undefined when the scan hit its cap (remove then refuses). */
  const sessionCounts = async () => { const r = await countByProject(agent); return r; };
  /**
   * /api/projects*, /api/fs* (README "HTTP"): the project list, add / rename / recolor / remove, and the folder picker's
   * browse and mkdir (host-side). Behind every global check; small bodies; responses display-masked.
   */
  /**
   * A project row with defaultModelState when it has a default model: refState of it ("ok", or the send gate's code;
   * model_unavailable: the registry does not know it, so its sessions follow the global default, agent.ts projectRef).
   */
  const withModelState = async (row: ProjectRow): Promise<ProjectRow & { defaultModelState?: string }> => row.defaultModel ? { ...row, defaultModelState: await refState(row.defaultModel) } : row;
  async function projectRoutes(url: URL, req: Request, smallJson: SmallJson): Promise<Response> {
    const p = url.pathname, method = req.method;
    const body = async (max: number) => {
      const r = await smallJson(max);
      if (r.error) return { error: r.error };
      return { body: r.body && typeof r.body === "object" && !Array.isArray(r.body) ? r.body : {} };
    };
    if (p === "/api/projects") {
      if (method === "GET") {
        const withCounts = url.searchParams.get("counts") === "1";
        const counts = withCounts ? await sessionCounts() : undefined;
        const rows = await Promise.all(projects.list().map((x) => withModelState(projects.row(x, counts ? (counts.counts.get(x.id) ?? { active: 0, archived: 0 }) : undefined))));
        return json(200, maskDeep({ projects: rows, colors: PROJECT_COLORS, unreadable: projects.unreadable, ...(counts ? { countsComplete: counts.complete } : {}) }));
      }
      if (method !== "POST") return json(405, { error: "method not allowed" });
      const { body: b, error } = await body(8192);
      if (error) return error;
      const added = await projects.add({ path: b.path, name: b.name, color: b.color });
      log(`project ${added.id} added: ${added.path}`);
      return json(201, maskDeep(projects.row(added)));
    }
    // A project's prompt templates and skills (Stage 2.5e, prompts.ts), for the slash popup before a session exists (a
    // first message in the project): those of its root, as GET /api/sessions/:id/commands has them (display-masked).
    const cmds = /^\/api\/projects\/([^/]+)\/commands$/.exec(p);
    if (cmds) {
      if (!PROJECT_ID.test(cmds[1])) return json(404, { error: "no such project", code: "no_such_project" });
      if (method !== "GET") return json(405, { error: "method not allowed" });
      const proj = projects.resolveChecked(cmds[1]);
      return json(200, maskDeep({ commands: commandRows(commands.find(proj.path, proj.path)) }));
    }
    const act = /^\/api\/projects\/([^/]+)\/(rename|recolor|model|remove)$/.exec(p);
    if (act) {
      if (!PROJECT_ID.test(act[1])) return json(404, { error: "no such project", code: "no_such_project" });
      if (method !== "POST") return json(405, { error: "method not allowed" });
      const id = act[1];
      if (act[2] === "rename") {
        const { body: b, error } = await body(4096);
        if (error) return error;
        return json(200, maskDeep(projects.row(projects.rename(id, b.name))));
      }
      if (act[2] === "recolor") {
        const { body: b, error } = await body(1024);
        if (error) return error;
        if (!("color" in b)) throw new ProjectError(400, "bad_color", "color is required");
        return json(200, maskDeep(projects.row(projects.recolor(id, b.color))));
      }
      // The project's default model (Stage 2.4d): {provider, modelId, thinkingLevel?} checked like a session's own pick
      // (checkModelChoice: model_pinned 409 under --model, unknown_model 400, bad_thinking 400, provider_unconfigured /
      // needs_sign_in 409), the level clamped to the model and stored only when given; {model: null} clears it (back to
      // the global default). Applies from each following session's next message.
      if (act[2] === "model") {
        const { body: b, error } = await body(1024);
        if (error) return error;
        if (!projects.get(id)) throw new ProjectError(404, "no_such_project", "no such project");
        let next: { provider: string; modelId: string; thinkingLevel?: string } | null = null;
        if (!("model" in b && b.model === null)) {
          const { ref, thinkingLevel } = await checkModelChoice(agent, { provider: b.provider, modelId: b.modelId, thinkingLevel: b.thinkingLevel }, directory);
          next = { ...ref, ...(typeof b.thinkingLevel === "string" ? { thinkingLevel } : {}) };
        } else if (agent.pinnedRef()) throw new ProviderError("model_pinned", 409, "the model is pinned with --model / PIAYN_MODEL");
        const row = await withModelState(projects.row(projects.setDefaultModel(id, next)));
        log(`project ${id}: default model ${next ? `${next.provider}/${next.modelId}${next.thinkingLevel ? ` (thinking ${next.thinkingLevel})` : ""}` : "cleared (global default)"}`);
        return json(200, maskDeep(row));
      }
      // {} : only a project without sessions (409 project_in_use); {sessions: "delete"}: together with its sessions;
      // + expect {active, archived} (optional): only when the project still has exactly those (409 project_changed)
      const { body: b, error } = await body(1024);
      if (error) return error;
      if (b.sessions !== undefined && b.sessions !== "delete") throw new ProjectError(400, "bad_remove_mode", 'sessions must be "delete" or absent');
      const n = (v: unknown) => Number.isSafeInteger(v) && (v as number) >= 0;
      const ex = b.expect;
      if (ex !== undefined && (b.sessions !== "delete" || !ex || typeof ex !== "object" || !n(ex.active) || !n(ex.archived))) throw new ProjectError(400, "bad_remove_mode", 'expect must be {active, archived} (non-negative integers) with sessions "delete"');
      const deleted = await projects.remove(id, async () => { const r = await sessionCounts(); return r.complete ? (r.counts.get(id) ?? { active: 0, archived: 0 }) : undefined; },
        b.sessions === "delete" ? (pid) => purgeSessions(pid, ex === undefined ? undefined : { active: ex.active, archived: ex.archived }) : undefined);
      uploadsCache.delete(id);
      sandboxes.release(id);
      log(`project ${id} removed from the list${deleted?.length ? ` with ${deleted.length} session(s)` : ""} (its folder is kept)`);
      return json(200, { ok: true, deleted: deleted ?? [] });
    }
    if (/^\/api\/projects\/[^/]+$/.test(p)) return json(404, { error: "not found" });
    if (p === "/api/fs") {
      if (method !== "GET") return json(405, { error: "method not allowed" });
      const path = url.searchParams.get("path");
      return json(200, maskDeep(browseDirs(path ?? undefined, url.searchParams.get("hidden") === "1", projects.byPath())));
    }
    if (p === "/api/fs/mkdir") {
      if (method !== "POST") return json(405, { error: "method not allowed" });
      const { body: b, error } = await body(8192);
      if (error) return error;
      const r = makeDir(b.path, projects.byPath());
      log(`folder created: ${r.path}`);
      return json(201, maskDeep(r));
    }
    return json(404, { error: "not found" });
  }

  // Session routes (Stage 3.0f): /api/sessions/<id>/<verb>[/<sub>], one handler per verb in sessionRoutes. A feature
  // registers its verb next to its handler (sessionRoute below) instead of extending one verb regex; fetch() matches
  // the path once, after the security preflight and the 413 / 415 / auth checks, which stay ahead of every route.
  // Uploads and tool-result images keep their own stricter regexes in fetch() (matched before this table).
  type SessionCtx = {
    req: Request; srv: ReturnType<typeof Bun.serve>; url: URL;
    /** The declared content-length (0 when absent). */
    len: number;
    smallJson: SmallJson; isValid: () => boolean; conv: any;
    /** The session id as the URL spells it (hubs and logs use it; "07" opens session 7). */
    id: string;
    /** The verb the path named (one handler can take several). */
    verb: string;
    /** The trailing segment, already checked against the route's `sub`. */
    sub?: string;
    gone: () => Response;
  };
  /** undefined: the method (or method and sub) is not one the verb takes -> 405. */
  type SessionHandler = (c: SessionCtx) => Promise<Response | undefined>;
  type SessionRoute = { handle: SessionHandler; sub?: RegExp; subRequired?: boolean };
  const sessionRoutes = new Map<string, SessionRoute>();
  /**
   * Registers verbs (lower case and "-") of /api/sessions/<id>/<verb>. sub: the trailing segments the verb takes
   * (none when absent: a path with one is 404); subRequired: a path without one is 404. A bad shape is 404 "not found"
   * before the session is looked up (as an unknown verb).
   */
  const sessionRoute = (verbs: string | string[], opts: { sub?: RegExp; subRequired?: boolean }, handle: SessionHandler) => {
    for (const v of typeof verbs === "string" ? [verbs] : verbs) {
      if (!/^[a-z-]+$/.test(v) || sessionRoutes.has(v)) throw new Error(`session route ${v}: invalid or registered twice`);
      sessionRoutes.set(v, { handle, ...opts });
    }
  };
  const ID_SUB = /^\d{1,15}$/; // a queue item / entry / schedule id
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
  sessionRoute("export", {}, async ({ req, conv, id, gone }) => {
    if (req.method !== "GET") return;
    const sfs = req.headers.get("sec-fetch-site");
    if (sfs !== null && sfs !== "same-origin" && sfs !== "none") return json(403, { error: "cross-site export request" });
    const p = projects.get(await sessionProject(agent, conv));
    let title: string, markdown: string;
    try { ({ title, markdown } = await exportSession(agent, conv, (await sessionWorktree(agent, conv))?.path ?? p?.path)); } catch (e) {
      if (e instanceof SessionGone) return gone();
      throw e;
    }
    const name = exportFileName(title, id, true), utf8 = encodeURIComponent(exportFileName(title, id));
    return new Response(markdown, { status: 200, headers: { ...SECURITY_HEADERS, "content-type": "text/markdown; charset=utf-8", "cache-control": "private, no-store", "content-disposition": `attachment; filename="${name}"; filename*=UTF-8''${utf8}` } });
  });
  // The file viewer (Stage 2.4a, src/view.ts): GET /view?path= -> a FileView of the session's file or folder (a
  // relative path from the session's folder, its worktree if any; confined to the project root by realpath; text
  // display-masked); GET /raw?path= -> an image's bytes (sniffed png/jpeg/gif/webp, never SVG), which an <img> loads:
  // like an upload's thumbnail, a request another site starts (Sec-Fetch-Site) is refused.
  sessionRoute(["view", "raw"], {}, async ({ req, url, conv, id, verb, gone }) => {
    if (req.method !== "GET") return;
    if (verb === "raw") {
      const sfs = req.headers.get("sec-fetch-site");
      if (sfs !== null && sfs !== "same-origin" && sfs !== "none") return json(403, { error: "cross-site image request" });
    }
    try {
      const p = projects.resolveFor({ conversationId: conv.id, projectId: (await sessionProject(agent, conv)) || null });
      const target = { fs: sandboxes.get(p).fs, root: p.path, cwd: (await sessionWorktree(agent, conv))?.path };
      const path = url.searchParams.get("path") ?? "";
      if (verb === "view") return json(200, maskDeep(await viewFile(target, path)));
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
      const cwd = (await sessionWorktree(agent, conv))?.path;
      const list = await fileLists.get(`${p.id}\0${cwd ?? ""}`, { sb: sandboxes.get(p), root: p.path, cwd });
      if (since !== null && since === list.version && !q) return json(200, { same: true, version: list.version });
      return json(200, maskDeep(filterFiles(list, q)));
    } catch (e) {
      if (e instanceof SessionGone) return gone();
      return codedError(e);
    }
  });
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
  // The Changes view (Stage 2.5a, src/changes.ts): the session folder's uncommitted changes (git in the project's
  // sandbox, in the session's folder: its worktree if any) and the files the agent edited in the session (its tool
  // calls; also outside git). GET /changes -> {git, noCommits?, files: [{path, from?, status: M|A|D|R|??, added?,
  // removed?, byPi, masked?}], more, piOnly: [{path, entryId, masked?}]} (paths display-masked; a masked one cannot be
  // asked for). One look at a time per session (a second request shares it). GET /changes/diff?path= -> {path,
  // status, diff, truncated} (git diff HEAD / --no-index for a new file, --no-ext-diff --no-textconv, at most
  // MAX_DIFF bytes, display-masked). POST /changes/revert {path} -> {ok, path, kind: restored | deleted}: under the
  // session lock, refused while the session works (409 session_busy); a transcript note tells the agent.
  // 404 no_such_change (not a path git lists as changed), 409 not_revertible {reason}, 400 bad_path, 500 git_failed.
  sessionRoute("changes", { sub: /^(?:diff|revert)$/ }, async ({ req, url, len, smallJson, conv, id, sub, gone }) => {
    if (!((req.method === "GET" && sub !== "revert") || (req.method === "POST" && sub === "revert"))) return;
    try {
      const p = projects.resolveFor({ conversationId: conv.id, projectId: (await sessionProject(agent, conv)) || null });
      const target = { sb: sandboxes.get(p), root: p.path, cwd: (await sessionWorktree(agent, conv))?.path };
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
        if (await sessionWorking(conv)) throw new ChangesError(409, "session_busy", "the session is working: stop it first");
        const kind = await revertFile(target, path);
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
    const view = await conv.viewState(context);
    const live = view.value?.docs?.["pi.live"];
    view.dispose?.();
    return json(200, await historyItems(conv, b === null ? undefined : Number(b), l === null ? undefined : Number(l), stopped, live));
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
    const view = await conv.viewState(context);
    const s = summarize(view.value, { ...summaryOpts(stopped), runStartedAt: await runStartedAt(agent, view.value) });
    view.dispose?.();
    const forkedFrom = await forkedFromInfo(agent, conv);
    return json(200, { ...s, projectId: await sessionProject(agent, conv), ...worktreeField({ worktree: await sessionWorktree(agent, conv) }), ...await headState(conv), ...await sessionPlan(agent, conv), ...await sessionGoal(agent, conv), ...await sessionSchedules(agent, conv), ...(forkedFrom ? { forkedFrom } : {}) });
  });
  sessionRoute("events", {}, async ({ req, srv, isValid, conv, id }) => {
    if (req.method !== "GET") return;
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
        const d = await attach(id, conv, send);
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
    // existing client (QA, curl); an idle session ignores it.
    const whenBusy = body.whenBusy ?? "steer";
    if (whenBusy !== "steer" && whenBusy !== "followUp") return json(400, { error: 'whenBusy must be "steer" or "followUp"' });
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
      const sent = await sendMessage(conv, expanded?.text ?? body.text, requestId, agent.thinkingLevel, whenBusy, prepared, next, agent.chooseNext, expanded);
      return json(202, { ...sent, images: { sent: prepared?.images.length ?? 0, skipped: prepared?.skipped ?? 0 } });
    } catch (e) {
      if (e instanceof UploadError) return json(e.status, { error: e.message, code: e.code });
      if (e instanceof ExpansionTooLarge) return json(413, { error: e.message, code: e.code });
      if (e instanceof ProjectError) return codedError(e);
      if (e instanceof InputRejected) { log(`message rejected in session ${conv.id}: ${(expanded?.text ?? body.text).length} chars not fully scannable`); return json(400, { error: e.message, code: e.code }); }
      if (e instanceof QueueFull) return json(409, { error: e.message, code: e.code, params: e.params });
      if (e instanceof SessionGone) return gone();
      throw e;
    }
  });
  // Stop. pi-durable's Conversation.abort also withdraws every queued message (steer and followUp; queued writes
  // stay), so Stop discards the queue too; the UI says so. stopSession records the stopped task first (note "Stopped.").
  // A Stop of a run also ends its goal loop (Stage 2.5j): a running check is killed and the goal dropped (with a note).
  sessionRoute("abort", {}, async ({ req, conv, id }) => {
    if (req.method !== "POST") return;
    // (every hub of this session: hubs are keyed by the URL's id, and "07" opens the same session as "7")
    let ran = false;
    await stopSession(conv, async (task) => {
      ran = true;
      agent.cancelGoalCheck(String(conv.id));
      for (const [k, p] of hubs) if (Number(k) === Number(conv.id)) (await p.catch(() => undefined))?.stopped.add(task);
    });
    if (ran) {
      const g = await clearGoal(conv, agent).catch(() => undefined);
      if (g?.changed) { log(`session ${id} goal dropped by Stop`); await pushGoal(id); }
    }
    return json(200, { ok: true });
  });
  // Withdraw queued messages: one (/queue/<submission id>) or all (/queue) -> {withdrawn: n}; 0 for one id means it
  // was already placed or withdrawn (not an error). DELETE is state-changing, so the global checks in fetch() apply
  // (Origin required, application/json content-type, else 403/415). No body is read; anything over 1 KB is refused.
  sessionRoute("queue", { sub: ID_SUB }, async ({ req, len, conv, sub }) => {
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
  //   compacting / compactionFailure follow it; `task` is the compaction's task id, compactionFailure.taskId when it
  //   fails). 409 compacting while one runs.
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
      return json(r.outcome === "started" ? 202 : 200, { ok: true, ...r, ...(r.outcome === "started" ? { task } : {}) });
    } catch (e) {
      if (e instanceof ContextRefused) return json(e.status, { error: e.message, code: e.code, ...(e.params ? { params: e.params } : {}) });
      if (e instanceof SessionGone) return gone();
      throw e;
    }
  });
  // Remove the session's worktree (Stage 2.3b): DELETE, so the global checks apply (Origin, application/json); no
  // body. Under the session lock: refused while the session works (409 session_busy: its tools would lose their
  // folder), 404 no_worktree, 409 project_unavailable. The folder goes (forced: uncommitted changes in it too) and
  // git prunes its record; the branch stays. The session works in the project root again, and a note says so.
  // -> 200 {ok, branch, session (the list row)}; 500 worktree_remove_failed (nothing changed in the session).
  sessionRoute("worktree", {}, async ({ req, len, conv, id, gone }) => {
    if (req.method !== "DELETE") return;
    if (len > 1024) return json(413, { error: "request too large" });
    try {
      const wt = await withSessionLock(String(conv.id), async () => {
        const wt = await sessionWorktree(agent, conv);
        if (!wt) throw new WorktreeError(404, "no_worktree", "this session has no worktree");
        if (await sessionWorking(conv)) throw new WorktreeError(409, "session_busy", "the session is working: stop it first");
        const p = projects.resolveFor({ conversationId: conv.id, projectId: (await sessionProject(agent, conv)) || null });
        try { await removeWorktree(sandboxes.get(p), p.path, wt); } catch (e: any) {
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
  // A new session branched off this one (POST /fork, /resend): made by `make` inside the project store's exclusive
  // section (the project checked as for a new session: 409 project_unavailable), with worktree: its own git worktree
  // made from this session's folder (its worktree while that folder exists, else the root), with the same lock,
  // checks (before anything exists: 400 worktree_unavailable) and undo (the session deleted) as POST /api/sessions.
  type Made = Awaited<ReturnType<typeof createWorktree>>;
  const branchOff = async ({ req, srv, conv, id }: SessionCtx, pid: string, worktree: boolean, make: (p: Project) => Promise<any>): Promise<{ forked: any; made?: Made }> => {
    const srcWt = await sessionWorktree(agent, conv);
    const fromCwd = (p: { path: string }) => {
      let ok = false;
      try { ok = !!srcWt && statSync(srcWt.path).isDirectory() && srcWt.path.startsWith(p.path + "/"); } catch {}
      return ok ? srcWt!.path : p.path;
    };
    if (worktree) {
      srv.timeout(req, 0); // as POST /api/sessions: git and the copy may take minutes
      const p = projects.resolveChecked(pid);
      await checkWorktreeSupport(sandboxes.get(p), p.path);
    }
    const { forked, attached } = await projects.exclusive(async () => {
      const p = projects.resolveChecked(pid);
      const c = await make(p);
      projects.touch(p.id);
      const fid = String(c.id);
      const attached = !worktree ? undefined : withSessionLock(fid, async (): Promise<Made> => {
        let made: Made | undefined;
        try {
          made = await createWorktree(sandboxes.get(p), p.path, fid, fromCwd(p));
          await attachWorktree(c, made.worktree, made.skipped.length);
          return made;
        } catch (e: any) {
          if (made) await discardWorktree(sandboxes.get(p), p.path, made.worktree).catch(() => {});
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
      try { const p = projects.resolveChecked(pid); await discardWorktree(sandboxes.get(p), p.path, made.worktree); }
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
  // Plan mode (Stage 2.5f, plan.ts; pi-pocket's setPlan / approvePlan): POST, 4 KB body.
  // - {on: true|false} -> 200 {ok, on, changed, session (the list row), plan?}; the same value again changes nothing.
  // - {approve: true, requestId?} -> plan mode goes off and PLAN_APPROVED is sent as the user's message (the send
  //   gate first, as POST /messages) -> 202 {ok, approved: true, ...the send's answer}. 409 plan_off when plan mode
  //   is not on (202 with that submission's id when the requestId's approval already went through: a retry), 409
  //   session_busy while the session works (approve once the plan is there). A send that then fails turns plan mode
  //   back on as it was (its `at` kept, so the plan is still there to approve).
  // Every open stream of the session gets the new state (the hub's plan, pushed).
  sessionRoute("plan", {}, async ({ req, smallJson, conv, id, gone }) => {
    if (req.method !== "POST") return;
    const { body, error } = await smallJson(4096);
    if (error) return error;
    if (body === null || typeof body !== "object" || Array.isArray(body)) return json(400, { error: "a JSON object is required", code: "bad_plan" });
    const approve = body.approve === true;
    if (!approve && typeof body.on !== "boolean") return json(400, { error: "on must be true or false (or approve: true)", code: "bad_plan" });
    const pushPlan = async (plan: { plan?: PlanState }) => {
      for (const [k, p] of hubs) if (Number(k) === Number(conv.id)) { const h = await p.catch(() => undefined); if (h) { h.plan = plan; h.push?.(); } }
    };
    try {
      if (!approve) {
        const r = await setPlanMode(conv, body.on, agent);
        if (r.changed) { log(`session ${id} plan mode ${body.on ? "on" : "off"}`); await pushPlan(r.plan ? { plan: r.plan } : {}); }
        return json(200, { ok: true, on: body.on, changed: r.changed, session: r.row, ...(r.plan ? { plan: r.plan } : {}) });
      }
      const requestId = typeof body.requestId === "string" && body.requestId.length <= 100 ? body.requestId : undefined;
      // plan mode off: an approval sent again with the requestId of one that went through gets that one's answer
      const planOff = async () => {
        const done = requestId !== undefined ? await submittedRequest(conv, requestId) : undefined;
        return done !== undefined ? json(202, { ok: true, approved: true, id: done }) : json(409, { error: "plan mode is not on", code: "plan_off" });
      };
      const prev = (await sessionPlan(agent, conv)).plan;
      if (!prev) return await planOff();
      if (await sessionWorking(conv)) return json(409, { error: "the session is working: approve the plan once it has answered", code: "session_busy" });
      const g = await modelGate(conv);
      if (g.refuse) return g.refuse;
      const off = await setPlanMode(conv, false, agent);
      if (!off.changed) return await planOff(); // a second approval raced this one
      await pushPlan({});
      let sent: any;
      try { sent = await sendMessage(conv, PLAN_APPROVED, requestId, agent.thinkingLevel, "followUp", undefined, g.next, agent.chooseNext); }
      catch (e) {
        // the plan mode it was, with its time (a new one would hide the plan answered before it: planProposed)
        const back = await setPlanMode(conv, true, agent, prev.at).catch(() => undefined);
        if (back?.plan) await pushPlan({ plan: back.plan });
        throw e;
      }
      log(`session ${id} plan approved`);
      return json(202, { ok: true, approved: true, ...sent });
    } catch (e) {
      if (e instanceof QueueFull) return json(409, { error: e.message, code: e.code, params: e.params });
      if (e instanceof SessionGone) return gone();
      throw e;
    }
  });
  // "Done when" goal (Stage 2.5j, src/goals.ts; pi-pocket's setGoal / clearGoal): POST, 4 KB body.
  // - {command} -> 200 {ok, goal, session (the list row)}: replaces any goal (checks from 0); checked after the agent's
  //   next final answer. 400 bad_goal / input_unscannable / goal_secret, 413 text_too_long {max}. The display-masked
  //   command (state.goal.command) sent back unchanged keeps the stored one; an edit keeping [REDACTED]: 400 goal_masked.
  // - {clear: true} -> 200 {ok, changed, session}; changed false when there was none.
  // Every open stream of the session gets the new state. The command is never logged (it may hold anything).
  sessionRoute("goal", {}, async ({ req, smallJson, conv, id, gone }) => {
    if (req.method !== "POST") return;
    const { body, error } = await smallJson(4096);
    if (error) return error;
    if (body === null || typeof body !== "object" || Array.isArray(body)) return json(400, { error: "a JSON object is required", code: "bad_goal" });
    try {
      if (body.clear === true) {
        const r = await clearGoal(conv, agent);
        if (r.changed) { log(`session ${id} goal dropped`); await pushGoal(id); }
        return json(200, { ok: true, changed: r.changed, session: r.row });
      }
      const command = goalCommand(body.command);
      const r = await setGoal(conv, command, agent);
      log(`session ${id} goal set (${command.length} characters)`);
      await pushGoal(id);
      return json(200, { ok: true, goal: r.goal, session: r.row });
    } catch (e) {
      if (e instanceof GoalRefused) return json(e.status, { error: e.message, code: e.code, ...(e.params ? { params: e.params } : {}) });
      if (e instanceof SessionGone) return gone();
      throw e;
    }
  });
  // Scheduled messages (Stage 2.5k, src/schedules.ts; pi-pocket's Schedules.add / cancel). /state and the SSE state
  // carry them (schedules: [{id, text (display-masked), next, every?, zone, createdAt, runs}], soonest first).
  // - POST /schedules {when, text?, zone?} (4 KB + the text) -> 201 {ok, schedule, schedules}: `when` starts with the
  //   time (when.ts: in 30m, 7:00, tomorrow 9am, fri 17:30, every 2h, every weekday 8:00, ...), followed by the message
  //   unless `text` is given; zone: the browser's time zone. 400 bad_schedule / bad_zone / bad_when / when_too_often
  //   {min} / when_too_far / when_passed {at} / when_ambiguous / schedule_text_required / input_unscannable, 413
  //   text_too_long {max}, 409 too_many_schedules {max}.
  // - DELETE /schedules/<id> -> 200 {ok, schedules}; 404 no_such_schedule.
  // Neither the text nor the time is logged (only the schedule's id and kind).
  sessionRoute("schedules", { sub: ID_SUB }, async ({ req, len, smallJson, conv, id, sub, gone }) => {
    if (req.method === "POST" && sub === undefined) {
      const { body, error } = await smallJson(4096 + 4 * 4000);
      if (error) return error;
      if (body === null || typeof body !== "object" || Array.isArray(body)) return json(400, { error: "a JSON object is required", code: "bad_schedule" });
      try {
        const s = await addSchedule(agent, conv, scheduleRequest(body, agent.now()));
        log(`session ${id} scheduled message ${s.id} set (${scheduleKind(s)})`);
        await pushSchedules(id);
        return json(201, { ok: true, schedule: s, ...await sessionSchedules(agent, conv) });
      } catch (e) {
        if (e instanceof ScheduleRefused) return json(e.status, { error: e.message, code: e.code, ...(e.params ? { params: e.params } : {}) });
        if (e instanceof InputRejected) return json(400, { error: e.message, code: e.code });
        if (e instanceof SessionGone) return gone();
        throw e;
      }
    }
    if (req.method === "DELETE" && sub !== undefined) {
      if (len > 1024) return json(413, { error: "request too large" });
      if (!(await cancelSchedule(agent, conv, String(Number(sub))))) return json(404, { error: "no such scheduled message", code: "no_such_schedule" });
      log(`session ${id} scheduled message ${Number(sub)} cancelled`);
      await pushSchedules(id);
      return json(200, { ok: true, ...await sessionSchedules(agent, conv) });
    }
  });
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
    sandboxes.stop();
    proxy?.close();
    // the title jobs end at once now (aborted, or cut before their request); waited for so no commit lands on a closing
    // harness, at most 5 s (one may wait for a session lock)
    await Promise.race([agent.settleTitles(), new Promise((r) => setTimeout(r, 5000))]).catch(() => {});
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
      // Settings > General > About: package.json's version, the git commit, Bun's version (src/version.ts; no paths)
      if (url.pathname === "/api/version") {
        if (req.method !== "GET") return json(405, { error: "method not allowed" });
        return json(200, maskDeep(versionInfo()));
      }
      if (url.pathname === "/api/me" && req.method === "GET") {
        // model: the next message's model ("" when no provider is configured). vision: it takes images (attached images
        // are then also sent as images, not only as paths). provider: whether sending works at all.
        // provider.configured: any provider is configured (CLIProxyAPI or a built-in); providers: counts for the badge.
        const ref = agent.modelRef();
        let vision = false;
        try { vision = !!ref && !!(agent.models as any).getModel(ref.provider, ref.modelId)?.input?.includes("image"); } catch {}
        const sum = await directory.summary();
        const configured = !!opts.stub || sum.configured > 0;
        const st = await refState(ref);
        return json(200, maskDeep({
          ok: true, auth: authMode, supervised, boot: BOOT_ID, model: ref ? `${ref.provider}/${ref.modelId}` : "", thinking: agent.thinkingLevel, sandboxNet: net, vision, uploadMax: UPLOAD_MAX_BYTES,
          provider: {
            configured, status: opts.stub ? "ready" : provider.status, modelAvailable: st === "ok", modelState: st, pinned: !!opts.modelId,
            modelSource: opts.stub && !provider.modelSource() ? "default" : provider.modelSource(), default: defaultInfo(),
          },
          providers: { configured: sum.configured, needsSignIn: sum.needsSignIn },
        }));
      }
      // Built-in providers, sign-in flows and models (registry.ts, login-flow.ts): behind the Host, peer, Origin, 415 and
      // auth checks like every /api route; small bodies (smallJson caps); request bodies are never logged; every response
      // is display-masked except the sign-in event URLs (validated instead, see login-flow.ts safeEventUrl).
      if (url.pathname === "/api/providers" || url.pathname.startsWith("/api/providers/") || url.pathname === "/api/models" || url.pathname.startsWith("/api/models/")) {
        try { return await providerRoutes(url, req, smallJson); } catch (e) { return codedError(e); }
      }
      // Provider page (src/provider.ts): behind the Host, peer, Origin, 415 and auth checks like every /api route. The
      // key is never returned (only whether one is stored); request bodies are never logged.
      if (url.pathname === "/api/provider" || url.pathname.startsWith("/api/provider/")) {
        const sub = url.pathname.slice("/api/provider".length);
        const status = () => maskDeep(provider.publicStatus());
        const fail = (e: unknown) => {
          if (e instanceof ProviderError) return json(e.status, { error: maskAll(e.message), code: e.code, ...(e.params ? { params: maskDeep(e.params) } : {}) });
          throw e;
        };
        if (sub === "" && req.method === "GET") return json(200, status());
        if (req.method !== "POST" || !["", "/refresh", "/model"].includes(sub)) return json(sub === "" || sub === "/refresh" || sub === "/model" ? 405 : 404, { error: sub === "" || sub === "/refresh" || sub === "/model" ? "method not allowed" : "not found" });
        const { body, error } = await smallJson(sub === "" ? 4096 : 1024);
        if (error) return error;
        try {
          if (sub === "") { const r = await provider.save({ baseUrl: body?.baseUrl, apiKey: body?.apiKey }); directory.invalidate(); return json(200, { ok: true, ...status(), ...r }); }
          if (sub === "/refresh") { const r = await provider.refresh(); directory.invalidate(); return json(200, { ok: true, ...status(), ...r }); }
          if (!body || !("model" in body)) return json(400, { error: "model is required", code: "unknown_model" });
          const r = await provider.setModel(body.model);
          return json(200, { ok: true, model: provider.modelRef()?.modelId ?? null, ...r });
        } catch (e) { return fail(e); }
      }
      // Settings > Models' code mode {mode: off|on|only|auto}: data/provider.json; applies from each session's next message.
      if (url.pathname === "/api/settings/codemode") {
        if (req.method !== "POST") return json(405, { error: "method not allowed" });
        const { body, error } = await smallJson(256);
        if (error) return error;
        try { return json(200, { ok: true, codeMode: provider.setCodeMode(body?.mode) }); } catch (e) { return codedError(e); }
      }
      // Settings > Models' session titles by the model (Stage 2.5r, titles.ts) {on: boolean}: data/provider.json; applies
      // from the next first answer (a session already past its first answer keeps its title).
      if (url.pathname === "/api/settings/titles") {
        if (req.method !== "POST") return json(405, { error: "method not allowed" });
        const { body, error } = await smallJson(256);
        if (error) return error;
        try { return json(200, { ok: true, autoTitles: provider.setAutoTitles(body?.on) }); } catch (e) { return codedError(e); }
      }
      // Every model menu's favorites (Stage 2.5s) {favorites: [...]} or {model: "provider/modelId", on}: data/provider.json.
      if (url.pathname === "/api/settings/favorites") {
        if (req.method !== "POST") return json(405, { error: "method not allowed" });
        const { body, error } = await smallJson(64 * 1024);
        if (error) return error;
        try { return json(200, maskDeep({ ok: true, favorites: provider.setFavorites(body) })); } catch (e) { return codedError(e); }
      }
      // Restart (Stage 2.5g): only under `serve --supervise` (else 409 not_supervised: nothing would start it again).
      // Answers first, then the usual shutdown with exit 75 (RESTART_CODE); the supervisor starts a new process, which
      // resumes what the shutdown leaves (as after a SIGTERM). Behind the Host, peer, Origin, 415 and auth checks.
      if (url.pathname === "/api/restart") {
        if (req.method !== "POST") return json(405, { error: "method not allowed" });
        if (!supervised) return json(409, { error: "not running under `piayn serve --supervise`; restart the server by hand", code: "not_supervised" });
        log("restart requested from the web UI");
        setTimeout(() => void shutdown("restart", RESTART_CODE), 100); // after the answer has gone out
        return json(200, { ok: true });
      }
      if (url.pathname === "/api/debug/streams" && req.method === "GET" && opts.stub) return json(200, { streams: streams.size, ...hubStats() });
      if (url.pathname === "/api/debug/sandboxes" && req.method === "GET" && opts.stub) return json(200, { pools: sandboxes.pools, helpers: sandboxes.helpers, budget: sandboxes.budget.used, pids: sandboxes.helperPids(), codemode: agent.codemode.stats() });
      if (url.pathname === "/api/projects" || url.pathname.startsWith("/api/projects/") || url.pathname === "/api/fs" || url.pathname.startsWith("/api/fs/")) {
        try { return await projectRoutes(url, req, smallJson); } catch (e) { return codedError(e); }
      }
      // ?archived=1: archived sessions only; anything else: active only. ?project=<id>: that project's only. Deleted
      // sessions are never listed. Every row carries projectId (the legacy project for sessions of the old default project; "" when
      // a session belongs to no project). busy: true while a session works, endedAt: when its last run ended (this
      // process's clock; activity.ts); now: the server's clock, which the browser's seen marks compare against.
      if (url.pathname === "/api/sessions" && req.method === "GET") {
        const pid = url.searchParams.get("project");
        if (pid !== null && (!PROJECT_ID.test(pid) || !projects.get(pid))) return json(404, { error: "no such project", code: "no_such_project" });
        return json(200, { sessions: await listSessions(agent, { archived: url.searchParams.get("archived") === "1", ...(pid !== null ? { projectId: pid } : {}) }), now: Date.now() });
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
        try {
          if (obj.worktree) {
            // git worktree add, stash and the copy may each take up to 2 min on a large checkout: no idle timeout (a
            // client cut off at 60 s would retry and make a second session and branch)
            srv.timeout(req, 0);
            const p = projects.resolveChecked(pid);
            await checkWorktreeSupport(sandboxes.get(p), p.path);
          }
          type Made = Awaited<ReturnType<typeof createWorktree>>;
          // With a worktree, the session's lock is taken the moment it exists (withSessionLock queues synchronously)
          // and held until it has moved into its worktree: a message sent to the new id meanwhile (another tab, the
          // list) waits instead of starting a run in the project root. A failure deletes the session under that lock.
          const { conv, attached } = await projects.exclusive(async () => {
            const p = projects.resolveChecked(pid);
            const c = await createSession(agent, p);
            projects.touch(p.id);
            const sid = String(c.id);
            const attached = !obj.worktree ? undefined : withSessionLock(sid, async (): Promise<Made> => {
              let made: Made | undefined;
              try {
                made = await createWorktree(sandboxes.get(p), p.path, sid);
                await attachWorktree(c, made.worktree, made.skipped.length);
                return made;
              } catch (e: any) {
                // (a session deleted meanwhile never had it: folder and branch go)
                if (made) await discardWorktree(sandboxes.get(p), p.path, made.worktree).catch(() => {});
                await deleteSessionLocked(c).catch(() => {});
                log(`session ${sid}: no worktree (${maskAll(String(e?.message ?? e))}); the session was deleted`);
                if (e instanceof WorktreeError) throw e;
                throw new WorktreeError(500, "worktree_failed", String(e?.message ?? e));
              }
            });
            attached?.catch(() => {}); // awaited below; never an unhandled rejection meanwhile
            return { conv: c, attached };
          });
          const sid = String(conv.id);
          if (!attached) return json(201, { id: sid, projectId: pid });
          const made = await attached;
          log(`session ${sid} created in a worktree on branch ${maskAll(made.worktree.branch)}${made.skipped.length ? ` (${made.skipped.length} new file(s) too big to copy)` : ""}`);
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
            const saved = await uploads.save(up[1], body.name, new Uint8Array(Buffer.from(body.data, "base64")));
            log(`upload in session ${up[1]}: ${saved.path} (${saved.size} bytes, ${saved.mime})`);
            return json(201, saved);
          } catch (e) {
            if (e instanceof UploadError) return json(e.status, { error: e.message, code: e.code });
            throw e;
          } finally { uploadsInFlight--; }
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
