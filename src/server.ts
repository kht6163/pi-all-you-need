// HTTP server (Bun.serve): static UI, JSON API, SSE per session. Login (token -> cookie) only with --auth token; the
// default (--auth off) has no login and relies on the bind/peer-address rules below (loopback or Tailscale only).
import { chmodSync, existsSync, mkdirSync, rmSync, watch, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isIP } from "node:net";
import { ensureDirs, resolvePaths, sandboxMaskList } from "./home.ts";
import { context, createSession, getSession, listSessions, openAgent, sendMessage, summarize, InputRejected, type Agent, type ThinkingLevel } from "./agent.ts";
import { Auth } from "./auth.ts";
import { acquireLock } from "./lock.ts";
import { maskAll, registerSecret, MIN_SECRET_LENGTH, setMaskLog, setTokenHashSource, takeShortSecretWarnings } from "./mask.ts";
import { validateModelsConfig, thinkingWarning } from "./models.ts";
import { createAllowlist, startProxy } from "./netproxy.ts";
import { rotatingLog } from "./logfile.ts";
import { buildFsHelper, bwrapAvailable, DEFAULT_SANDBOX_NET, reapProcessGroups, SandboxFs, type SandboxNet, writeSandboxShell } from "./sandbox.ts";
import { loadStatic, SECURITY_HEADERS } from "./static.ts";

export type ServeOptions = {
  host: string; port: number; home: string; modelId: string; allowedOrigins: string[]; sandboxNet?: SandboxNet; stub?: boolean; thinkingLevel?: ThinkingLevel;
  /** Always mark the session cookie Secure (use behind an https front end). Otherwise Secure only on https requests. */
  secureCookie?: boolean;
  /** "off" (default): no login; bind and peer addresses must be loopback or Tailscale. "token": login token + cookie. */
  auth?: AuthMode;
  /** Extra names accepted in the Host header (e.g. the MagicDNS name), "name" or "name:port" (no port: the bound port). */
  allowedHosts?: string[];
};
export type AuthMode = "off" | "token";
/** Parses --auth / PIAYN_AUTH: "off" (alias "none") or "token"; undefined/empty means "off". Throws on anything else. */
export function parseAuthMode(v: string | undefined): AuthMode {
  const m = (v ?? "").trim().toLowerCase();
  if (m === "" || m === "off" || m === "none") return "off";
  if (m === "token") return "token";
  throw new Error(`--auth must be "off" or "token" (got ${v})`);
}
export const MAX_REQUEST_BODY = 1024 * 1024; // 1 MiB; messages are capped at 200 KB below

const COOKIE = "piayn_session";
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
 * differently later). --auth token: unchanged from 1.7 (127.0.0.1, ::1, localhost, 100.101.102.103, or the one IP named
 * by PIAYN_ALLOW_HOST). Wildcards are refused in both modes. Returns the refusal message, or undefined if allowed.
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
  if (!["127.0.0.1", "100.101.102.103", "::1", "localhost"].map(canonicalHost).includes(canonicalHost(host)) && (!extra || canonicalHost(host) !== canonicalHost(extra))) {
    return `refusing to bind ${host}: use 127.0.0.1 or the Tailscale IP 100.101.102.103 (never 0.0.0.0); another specific IP needs PIAYN_ALLOW_HOST=<that IP>`;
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

const RATE_WINDOW_MS = Math.max(1000, Number(process.env.PIAYN_RATE_WINDOW_MS) || 60_000);

export async function serve(opts: ServeOptions) {
  installCrashHandlers();
  const authMode: AuthMode = opts.auth ?? "off";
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
  const masks = sandboxMaskList(paths.root);
  const insideAny = (p: string, d: string) => p === d || p.startsWith(`${d}/`);
  if (insideAny(paths.workspace, paths.data) || insideAny(paths.data, paths.workspace) || masks.some((m) => m !== paths.root && insideAny(paths.workspace, m) && !insideAny(m, paths.root))) {
    throw new Error(`workspace ${paths.workspace} overlaps piayn data or a masked directory`);
  }
  const net: SandboxNet = opts.sandboxNet ?? DEFAULT_SANDBOX_NET;
  const lock = acquireLock(join(paths.data, "piayn.lock"));
  if (lock.tookOverStale) log("took over a stale lock (previous process is gone)");

  // Secrets the server knows (API key, $ENV header values) are registered and masked exactly wherever they appear.
  if (!opts.stub) {
    try { validateModelsConfig(); } catch (e: any) { lock.release(); throw new Error(`model config: ${e.message}`); }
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
  const layout = { workspace: paths.workspace, masks, net, proxySocket: net !== "off" ? proxySocket : undefined, runDir: paths.run };
  const shellPath = writeSandboxShell(paths.run, paths.pgids, layout);

  // File tools run their I/O in a helper inside the same sandbox (no network), bundled once per start.
  const helperJs = join(paths.run, "fs-helper.js");
  try { await buildFsHelper(helperJs); } catch (e) { lock.release(); throw e; }
  const fs = new SandboxFs(helperJs, layout, (l) => log(l));
  log(`PIAYN_HOME ${paths.root}; workspace ${paths.workspace}; sandbox masks ${JSON.stringify(masks)}; sandbox network ${net}`);

  const netNote = net === "proxy"
    ? "Network: only public HTTP(S) through a filtering proxy (already configured via HTTPS_PROXY); local/private addresses are blocked."
    : net === "allowlist"
      ? "Network: only HTTPS/HTTP to allowlisted public hosts through a filtering proxy (already configured via HTTPS_PROXY)."
      : "Network: none (sandbox networking is off).";
  const dbPath = join(paths.data, "piayn.sqlite");
  const agent: Agent = await openAgent({ dbPath, workspace: paths.workspace, shellPath, masks, modelId: opts.modelId, log, fs, spillDir: paths.spill, stub: opts.stub, netNote, thinkingLevel: opts.thinkingLevel });
  if (!opts.stub) { const w = thinkingWarning(opts.modelId, agent.thinkingLevel); if (w) log(w); }
  for (const label of takeShortSecretWarnings()) log(`warning: ${label} is shorter than ${MIN_SECRET_LENGTH} characters; it is not masked or refused by exact match (use a longer secret)`);
  for (const f of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`]) if (existsSync(f)) chmodSync(f, 0o600);
  agent.harness.resume();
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
  type Hub = { view: any; clients: Set<(s: string) => void>; latest: string; timer?: ReturnType<typeof setTimeout>; unsubscribe?: () => void };
  const hubs = new Map<string, Promise<Hub>>();
  async function attach(id: string, conv: any, send: (s: string) => void) {
    let p = hubs.get(id);
    if (!p) {
      p = (async () => {
        const view = await conv.viewState(context);
        const h: Hub = { view, clients: new Set(), latest: JSON.stringify(summarize(view.value)) };
        const unsub = view.subscribe(() => {
          h.timer ??= setTimeout(() => {
            h.timer = undefined;
            const next = JSON.stringify(summarize(h.view.value));
            if (next === h.latest) return;
            h.latest = next;
            for (const c of h.clients) c(next);
          }, 80);
        });
        h.unsubscribe = typeof unsub === "function" ? unsub : undefined;
        return h;
      })();
      hubs.set(id, p);
      p.catch(() => hubs.delete(id));
    }
    const hub = await p;
    hub.clients.add(send);
    send(hub.latest);
    let done = false;
    return () => {
      if (done) return;
      done = true;
      hub.clients.delete(send);
      if (hub.clients.size === 0 && hubs.get(id) === p) {
        clearTimeout(hub.timer);
        hub.unsubscribe?.();
        hub.view.dispose?.();
        hubs.delete(id);
      }
    };
  }
  const hubStats = () => ({ hubs: hubs.size });

  // Open SSE streams with the credential that opened them; re-validated every 5 s and at once on logout / token change.
  type Stream = { valid: () => boolean; close: () => void };
  const streams = new Set<Stream>();
  const revalidate = () => { for (const st of [...streams]) if (!st.valid()) st.close(); };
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

  const server = Bun.serve({
    hostname: opts.host,
    port: opts.port,
    idleTimeout: 60,
    maxRequestBodySize: MAX_REQUEST_BODY,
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
      //    that sends no Origin (curl without -H Origin) cannot change state. Exception (1.9a, token mode only): a
      //    VALID Bearer token on a request without any Cookie header is a script, not a browser riding on ambient
      //    credentials, so it needs no Origin. An invalid Bearer gets no exemption (and no comparison during lockout).
      const origin = req.headers.get("origin");
      const stateChanging = !["GET", "HEAD", "OPTIONS"].includes(req.method) || req.headers.has("upgrade");
      const bearer = bearerOf(req);
      const lockedOut = () => { const f = failures.get(ip); return f !== undefined && f.until > Date.now() && f.n >= 5; };
      const bearerOnly = authMode === "token" && bearer !== undefined && !req.headers.has("cookie") && !lockedOut() && auth.checkToken(bearer);
      if (!bearerOnly) {
        if (origin !== null && !allowedOrigins.has(origin)) return json(403, { error: "origin not allowed" });
        if (stateChanging && origin === null) return json(403, { error: "origin required" });
      }
      const stat = serveStatic(req, url.pathname);
      if (stat) return stat;
      if (!url.pathname.startsWith("/api/")) return json(404, { error: "not found" });
      const len = Number(req.headers.get("content-length") ?? 0);
      if (len > MAX_REQUEST_BODY) return json(413, { error: "request too large" });
      // 4. State-changing API requests must be JSON (an HTML form cannot send application/json) -> 415.
      if (stateChanging && (req.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase() !== "application/json") return json(415, { error: "content-type must be application/json" });

      // Failed token checks (login form AND Bearer header) share one per-IP limit: after 5 failures within the window
      // (60 s; PIAYN_RATE_WINDOW_MS for tests) every token check from that IP gets 429 WITHOUT comparing, so even the
      // correct token waits until the window ends (no oracle during lockout). Existing cookie sessions are not affected.
      const limited = lockedOut;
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
        const body = await req.json().catch(() => ({}));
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

      if (url.pathname === "/api/logout" && req.method === "POST") {
        auth.endSession(cookieOf(req));
        return json(200, { ok: true }, { "set-cookie": `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0` });
      }
      if (url.pathname === "/api/me" && req.method === "GET") return json(200, { ok: true, auth: authMode, model: `${agent.model.provider}/${agent.model.modelId}`, thinking: agent.thinkingLevel, sandboxNet: net });
      if (url.pathname === "/api/debug/streams" && req.method === "GET" && opts.stub) return json(200, { streams: streams.size, ...hubStats() });
      if (url.pathname === "/api/sessions" && req.method === "GET") return json(200, { sessions: await listSessions(agent) });
      if (url.pathname === "/api/sessions" && req.method === "POST") {
        const conv = await createSession(agent, paths.workspace);
        return json(201, { id: String(conv.id) });
      }
      const m = /^\/api\/sessions\/(\d+)\/(events|messages|abort|state)$/.exec(url.pathname);
      if (!m) return json(404, { error: "not found" });
      const conv = await getSession(agent, m[1]);
      if (!conv) return json(404, { error: "no such session" });
      const id = m[1];

      if (m[2] === "state" && req.method === "GET") {
        const view = await conv.viewState(context);
        const s = summarize(view.value);
        view.dispose?.();
        return json(200, s);
      }
      if (m[2] === "events" && req.method === "GET") {
        srv.timeout(req, 0); // SSE: no idle timeout; we ping instead
        const enc = new TextEncoder();
        let cleanup: (() => void) | undefined;
        const stream = new ReadableStream({
          async start(controller) {
            let closed = false;
            let detach: (() => void) | undefined;
            let ping: ReturnType<typeof setInterval> | undefined;
            const entry: Stream = { valid: isValid, close: () => close() };
            const close = () => {
              if (closed) return;
              closed = true;
              clearInterval(ping);
              streams.delete(entry);
              detach?.();
              try { controller.enqueue(enc.encode("event: logout\ndata: {}\n\n")); } catch {}
              try { controller.close(); } catch {}
            };
            cleanup = close;
            const send = (s: string) => { try { controller.enqueue(enc.encode(`data: ${s}\n\n`)); } catch { close(); } };
            req.signal.addEventListener("abort", close, { once: true });
            streams.add(entry);
            const d = await attach(id, conv, send);
            if (closed) { d(); return; } // the client went away while the view was opening
            detach = d;
            ping = setInterval(() => { try { controller.enqueue(enc.encode(": ping\n\n")); } catch { close(); } }, 15_000);
            if (req.signal.aborted) close();
          },
          cancel() { cleanup?.(); },
        });
        return new Response(stream, { headers: { ...SECURITY_HEADERS, "content-type": "text/event-stream; charset=utf-8", "cache-control": "private, no-store, no-transform", "x-accel-buffering": "no" } });
      }
      if (m[2] === "messages" && req.method === "POST") {
        const raw = await req.text();
        if (raw.length > 200_000) return json(413, { error: "message too large" });
        // (so InputRejected below cannot happen over HTTP: 200 KB is far below the token-scan budget; see agent.ts)
        let body: any;
        try { body = JSON.parse(raw); } catch { return json(400, { error: "invalid JSON" }); }
        if (typeof body?.text !== "string" || !body.text.trim()) return json(400, { error: "text is required" });
        const requestId = typeof body.requestId === "string" && body.requestId.length <= 100 ? body.requestId : undefined;
        try { return json(202, await sendMessage(conv, body.text, requestId, agent.thinkingLevel)); } catch (e) {
          if (e instanceof InputRejected) { log(`message rejected in session ${conv.id}: ${body.text.length} chars not fully scannable`); return json(400, { error: e.message }); }
          throw e;
        }
      }
      if (m[2] === "abort" && req.method === "POST") {
        await conv.abort(context);
        return json(200, { ok: true });
      }
      return json(405, { error: "method not allowed" });
    },
    error(e) {
      log("request error:", String((e as any)?.message ?? e));
      return new Response(JSON.stringify({ error: "internal error" }), { status: 500, headers: { "content-type": "application/json", "cache-control": "private, no-store" } });
    },
  });
  log(`piayn listening on ${originFor("http", opts.host, opts.port)} (auth ${authMode}, model ${agent.model.provider}/${agent.model.modelId}, thinking ${agent.thinkingLevel}, bun ${Bun.version}, execPath ${process.execPath})`);

  let closing = false;
  const shutdown = async (sig: string) => {
    if (closing) return;
    closing = true;
    log(`${sig}: shutting down`);
    clearInterval(pruneTimer);
    clearInterval(revalidateTimer);
    offAuth();
    authWatch?.close();
    server.stop(true);
    fs.stop();
    proxy?.close();
    await agent.harness.close(context).catch(() => {});
    lock.release();
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
  return server;
}
