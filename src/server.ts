// HTTP server (Bun.serve): static UI, cookie login, JSON API, SSE per session.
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
};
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

const RATE_WINDOW_MS = Math.max(1000, Number(process.env.PIAYN_RATE_WINDOW_MS) || 60_000);

export async function serve(opts: ServeOptions) {
  installCrashHandlers();
  // Wildcard/unspecified addresses are refused even when PIAYN_ALLOW_HOST names them.
  if (isWildcardHost(opts.host)) throw new Error(`refusing to bind ${opts.host || "(empty)"}: that binds all interfaces (never 0.0.0.0)`);
  const extra = (process.env.PIAYN_ALLOW_HOST ?? "").trim();
  if (extra && isWildcardHost(extra)) throw new Error(`PIAYN_ALLOW_HOST=${extra} is a wildcard address; name one specific IP`);
  if (!["127.0.0.1", "100.101.102.103", "::1", "localhost"].map(canonicalHost).includes(canonicalHost(opts.host)) && (!extra || canonicalHost(opts.host) !== canonicalHost(extra))) {
    throw new Error(`refusing to bind ${opts.host}: use 127.0.0.1 or the Tailscale IP 100.101.102.103 (never 0.0.0.0); another specific IP needs PIAYN_ALLOW_HOST=<that IP>`);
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
  if (!auth.configured && auth.corrupt) { lock.release(); throw new Error(`${join(paths.data, "auth.json")} exists but cannot be used (unreadable, invalid JSON, or no valid tokenSha256): run \`piayn token\` to write a new login token`); }
  if (!auth.configured) { lock.release(); throw new Error("no login token yet: run `piayn token` first"); }
  auth.onWarn = (m) => log(m); // a later corrupt auth.json: warned once per version, the previous token stays active
  setTokenHashSource(() => auth.currentTokenHash()); // the login token is masked by sha256 comparison (see mask.ts)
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
  const allowedOrigins = new Set([originFor("http", opts.host, opts.port), originFor("https", opts.host, opts.port), ...opts.allowedOrigins]);
  if (opts.host === "127.0.0.1" || opts.host === "::1") allowedOrigins.add(originFor("http", "localhost", opts.port));
  const allowedHosts = new Set([...allowedOrigins].map((o) => new URL(o).host));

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
      const url = new URL(req.url);
      const host = req.headers.get("host") ?? "";
      if (!allowedHosts.has(host)) return json(421, { error: "unexpected Host header" }); // DNS-rebinding guard
      const stat = serveStatic(req, url.pathname);
      if (stat) return stat;
      if (!url.pathname.startsWith("/api/")) return json(404, { error: "not found" });
      const len = Number(req.headers.get("content-length") ?? 0);
      if (len > MAX_REQUEST_BODY) return json(413, { error: "request too large" });

      const stateChanging = !["GET", "HEAD", "OPTIONS"].includes(req.method);
      const origin = req.headers.get("origin");
      const bearer = bearerOf(req);
      if (stateChanging) {
        if (origin !== null ? !allowedOrigins.has(origin) : bearer === undefined) return json(403, { error: "origin not allowed" });
      }
      // Failed token checks (login form AND Bearer header) share one per-IP limit: after 5 failures within the window
      // (60 s; PIAYN_RATE_WINDOW_MS for tests) every token check from that IP gets 429 WITHOUT comparing, so even the
      // correct token waits until the window ends (no oracle during lockout). Existing cookie sessions are not affected.
      const ip = srv.requestIP(req)?.address ?? "?";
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
      if (url.pathname === "/api/login" && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        if (limited()) return json(429, { error: "too many attempts; wait a minute" });
        if (!tokenOk(body?.token)) {
          failed();
          return json(401, { error: "invalid token" });
        }
        const secure = opts.secureCookie || url.protocol === "https:" ? "; Secure" : "";
        return json(200, { ok: true }, { "set-cookie": `${COOKIE}=${auth.newSession()}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${30 * 24 * 3600}${secure}` });
      }
      if (bearer !== undefined) {
        if (limited()) return json(429, { error: "too many attempts; wait a minute" });
        if (!tokenOk(bearer)) {
          failed();
          return json(401, { error: "unauthorized" });
        }
      }
      const cookie = cookieOf(req);
      const isValid = () => (bearer !== undefined ? auth.checkToken(bearer) : auth.checkSession(cookie)); // re-checked by SSE
      if (!isValid()) return json(401, { error: "unauthorized" });

      if (url.pathname === "/api/logout" && req.method === "POST") {
        auth.endSession(cookieOf(req));
        return json(200, { ok: true }, { "set-cookie": `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0` });
      }
      if (url.pathname === "/api/me" && req.method === "GET") return json(200, { ok: true, model: `${agent.model.provider}/${agent.model.modelId}`, thinking: agent.thinkingLevel, sandboxNet: net });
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
  log(`piayn listening on ${originFor("http", opts.host, opts.port)} (model ${agent.model.provider}/${agent.model.modelId}, thinking ${agent.thinkingLevel}, bun ${Bun.version}, execPath ${process.execPath})`);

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
