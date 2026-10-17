// HTTP server (Bun.serve): static UI, cookie login, JSON API, SSE per session.
import { chmodSync, existsSync } from "node:fs";
import { join } from "node:path";
import { appendFileSync } from "node:fs";
import { ensureDirs, resolvePaths, sandboxMaskList } from "./home.ts";
import { context, createSession, getSession, listSessions, openAgent, sendMessage, summarize, type Agent } from "./agent.ts";
import { Auth } from "./auth.ts";
import { acquireLock } from "./lock.ts";
import { maskAll, registerSecret } from "./mask.ts";
import { resolveProviderKey } from "./models.ts";
import { bwrapAvailable, reapProcessGroups, writeSandboxShell } from "./sandbox.ts";
import { loadStatic, SECURITY_HEADERS } from "./static.ts";

export type ServeOptions = { host: string; port: number; home: string; modelId: string; allowedOrigins: string[] };

const COOKIE = "piayn_session";
let logFile: string | undefined;
const log = (...a: unknown[]) => {
  const line = `[${new Date().toISOString()}] [pid ${process.pid}] ${a.map((x) => maskAll(typeof x === "string" ? x : JSON.stringify(x))).join(" ")}`;
  console.log(line);
  if (logFile) try { appendFileSync(logFile, `${line}\n`, { mode: 0o600 }); } catch {}
};


export async function serve(opts: ServeOptions) {
  if (!["127.0.0.1", "100.101.102.103", "::1", "localhost"].includes(opts.host) && !process.env.PIAYN_ALLOW_HOST) {
    throw new Error(`refusing to bind ${opts.host}: use 127.0.0.1 or the Tailscale IP 100.101.102.103 (never 0.0.0.0)`);
  }
  if (opts.host === "0.0.0.0" || opts.host === "::" || opts.host === "") throw new Error("refusing to bind all interfaces");
  const paths = resolvePaths(opts.home);
  ensureDirs(paths);
  logFile = join(paths.logs, "server.log");
  const masks = sandboxMaskList(paths.root);
  const insideAny = (p: string, d: string) => p === d || p.startsWith(`${d}/`);
  if (insideAny(paths.workspace, paths.data) || insideAny(paths.data, paths.workspace) || masks.some((m) => m !== paths.root && insideAny(paths.workspace, m) && !insideAny(m, paths.root))) {
    throw new Error(`workspace ${paths.workspace} overlaps piayn data or a masked directory`);
  }
  const lock = acquireLock(join(paths.data, "piayn.lock"));
  if (lock.tookOverStale) log("took over a stale lock (previous process is gone)");

  // Secrets the server knows are masked exactly wherever they would appear.
  let apiKey: string;
  try { apiKey = resolveProviderKey(); } catch (e: any) { lock.release(); throw new Error(`model config: ${e.message}`); }
  registerSecret(apiKey);
  const auth = new Auth(paths.data);
  if (!auth.configured) { lock.release(); throw new Error("no login token yet: run `piayn token` first"); }
  if (!bwrapAvailable()) { lock.release(); throw new Error("bubblewrap (bwrap) is not usable here; refusing to run tools unsandboxed"); }

  const reaped = reapProcessGroups(paths.pgids);
  log(`startup: reaped ${reaped.killed.length} leftover sandbox process group(s) ${JSON.stringify(reaped.killed)}, pruned ${reaped.pruned} pidfile(s)`);
  const shellPath = writeSandboxShell(paths.run, paths.pgids, paths.workspace, masks);
  log(`PIAYN_HOME ${paths.root}; workspace ${paths.workspace}; sandbox masks ${JSON.stringify(masks)}`);

  const dbPath = join(paths.data, "piayn.sqlite");
  const agent: Agent = await openAgent({ dbPath, workspace: paths.workspace, shellPath, masks, modelId: opts.modelId, log });
  for (const f of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`]) if (existsSync(f)) chmodSync(f, 0o600);
  agent.harness.resume();
  const pruneTimer = setInterval(() => reapProcessGroups(paths.pgids, true), 60_000);

  const serveStatic = loadStatic(paths.public);
  const portSuffix = `:${opts.port}`;
  const allowedOrigins = new Set([`http://${opts.host}${portSuffix}`, `https://${opts.host}${portSuffix}`, ...opts.allowedOrigins]);
  if (opts.host === "127.0.0.1") allowedOrigins.add(`http://localhost${portSuffix}`);
  const allowedHosts = new Set([...allowedOrigins].map((o) => new URL(o).host));

  // One live view per watched session, shared by all its SSE clients.
  type Hub = { view: any; clients: Set<(s: string) => void>; latest: string; timer?: ReturnType<typeof setTimeout> };
  const hubs = new Map<string, Hub>();
  async function attach(id: string, conv: any, send: (s: string) => void) {
    let hub = hubs.get(id);
    if (!hub) {
      const view = await conv.viewState(context);
      const h: Hub = { view, clients: new Set(), latest: JSON.stringify(summarize(view.value)) };
      view.subscribe(() => {
        h.timer ??= setTimeout(() => {
          h.timer = undefined;
          const next = JSON.stringify(summarize(h.view.value));
          if (next === h.latest) return;
          h.latest = next;
          for (const c of h.clients) c(next);
        }, 80);
      });
      hubs.set(id, (hub = h));
    }
    hub.clients.add(send);
    send(hub.latest);
    return () => {
      hub!.clients.delete(send);
      if (hub!.clients.size === 0) { clearTimeout(hub!.timer); hub!.view.dispose?.(); hubs.delete(id); }
    };
  }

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
    async fetch(req, srv) {
      const url = new URL(req.url);
      const host = req.headers.get("host") ?? "";
      if (!allowedHosts.has(host)) return json(421, { error: "unexpected Host header" }); // DNS-rebinding guard
      const stat = serveStatic(req, url.pathname);
      if (stat) return stat;
      if (!url.pathname.startsWith("/api/")) return json(404, { error: "not found" });

      const stateChanging = !["GET", "HEAD", "OPTIONS"].includes(req.method);
      const origin = req.headers.get("origin");
      const bearer = bearerOf(req);
      if (stateChanging) {
        if (origin !== null ? !allowedOrigins.has(origin) : bearer === undefined) return json(403, { error: "origin not allowed" });
      }
      if (url.pathname === "/api/login" && req.method === "POST") {
        const ip = srv.requestIP(req)?.address ?? "?";
        const f = failures.get(ip);
        if (f && f.until > Date.now() && f.n >= 5) return json(429, { error: "too many attempts; wait a minute" });
        const body = await req.json().catch(() => ({}));
        if (!auth.checkToken(body?.token)) {
          const cur = f && f.until > Date.now() ? f : { n: 0, until: Date.now() + 60_000 };
          cur.n++; failures.set(ip, cur);
          return json(401, { error: "invalid token" });
        }
        failures.delete(ip);
        const secure = url.protocol === "https:" ? "; Secure" : "";
        return json(200, { ok: true }, { "set-cookie": `${COOKIE}=${auth.newSession()}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${30 * 24 * 3600}${secure}` });
      }
      const authed = bearer !== undefined ? auth.checkToken(bearer) : auth.checkSession(cookieOf(req));
      if (!authed) return json(401, { error: "unauthorized" });

      if (url.pathname === "/api/logout" && req.method === "POST") {
        auth.endSession(cookieOf(req));
        return json(200, { ok: true }, { "set-cookie": `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0` });
      }
      if (url.pathname === "/api/me" && req.method === "GET") return json(200, { ok: true, model: `${agent.model.provider}/${agent.model.modelId}` });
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
        let detach: (() => void) | undefined;
        let ping: ReturnType<typeof setInterval> | undefined;
        const enc = new TextEncoder();
        const stream = new ReadableStream({
          async start(controller) {
            const send = (s: string) => { try { controller.enqueue(enc.encode(`data: ${s}\n\n`)); } catch {} };
            detach = await attach(id, conv, send);
            ping = setInterval(() => { try { controller.enqueue(enc.encode(": ping\n\n")); } catch {} }, 15_000);
            req.signal.addEventListener("abort", () => { clearInterval(ping); detach?.(); try { controller.close(); } catch {} });
          },
          cancel() { clearInterval(ping); detach?.(); },
        });
        return new Response(stream, { headers: { ...SECURITY_HEADERS, "content-type": "text/event-stream; charset=utf-8", "cache-control": "private, no-cache, no-transform", "x-accel-buffering": "no" } });
      }
      if (m[2] === "messages" && req.method === "POST") {
        const raw = await req.text();
        if (raw.length > 200_000) return json(413, { error: "message too large" });
        let body: any;
        try { body = JSON.parse(raw); } catch { return json(400, { error: "invalid JSON" }); }
        if (typeof body?.text !== "string" || !body.text.trim()) return json(400, { error: "text is required" });
        const requestId = typeof body.requestId === "string" && body.requestId.length <= 100 ? body.requestId : undefined;
        return json(202, await sendMessage(conv, body.text, requestId));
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
  log(`piayn listening on http://${opts.host}:${opts.port} (model ${agent.model.provider}/${agent.model.modelId}, bun ${Bun.version}, execPath ${process.execPath})`);

  let closing = false;
  const shutdown = async (sig: string) => {
    if (closing) return;
    closing = true;
    log(`${sig}: shutting down`);
    clearInterval(pruneTimer);
    server.stop(true);
    await agent.harness.close(context).catch(() => {});
    lock.release();
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
  return server;
}
