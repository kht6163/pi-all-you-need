// (Stage 11.9l, D595) The server's port, opened at the very start: bin/piayn.ts serveHere takes the home's lock, then
// listens here, before the dependency check (src/deps.ts ensureDeps, an install up to 5 minutes) and before the server's
// modules load (0.25-0.8 s); src/server.ts serve() goes on with the same Bun.serve and, where it used to call Bun.serve,
// hands it the real handler (adopt) — the port never closes in between. Until then every request gets a constant answer
// (startingResponse): the page (`/`) a 503 "piayn is starting" in the page's language that reloads itself every second
// (<meta http-equiv=refresh>, no script), /api/* a 503 server_starting with Retry-After: 1, the two event streams a 200
// that names the reconnection time and ends at once (an EventSource that gets a 503 closes for good; this one tries
// again a second later), anything else a short 503. The Host and (auth off) peer checks come first, as the server's
// own; no body is read, nothing is changed, no request value goes back, nothing is logged per request.
// A failed start exits as before (the port closes with the process): no page stays behind a start that cannot come up.
// This module and what it imports load before the packages are checked: no package import (tests/early-listen.test.ts).
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { addrClass, listenError, normHostPort, registerListen } from "./bind.ts";
import { I18N_LOCALES, pageLocale, SECURITY_HEADERS, type I18nLocale } from "./page-basics.ts";
import { Refusal, refusalReply, refuse } from "./refusal.ts";
import type { AuthMode } from "./serve-settings.ts";

/** JSON body of one upload: base64 of 10 MiB is 13,981,016 characters, plus the name and JSON slack (src/upload.ts's; Bun.serve's cap, set here once). */
export const MAX_UPLOAD_BODY = 14 * 1024 * 1024;
/**
 * (Stage 7.9i) The browser's reconnection time for the event streams, named in their first block (src/server.ts) and in
 * the starting answer: the next try comes at most this long after the server is back.
 */
export const SSE_RETRY_MS = 1000;
/** A start that has taken this long adds "see the server's log" to its page. */
export const START_LONG_MS = 30_000;

/** What the process is doing while it answers so: the dependency check, the server's start, its stop (Stage 11.9m). */
export type StartPhase = "deps" | "start" | "stop";
type Texts = Record<"start" | "deps" | "stop" | "long", string>;
export type StartTexts = Record<I18nLocale, Texts>;
/** en's words (public/i18n/en.js `starting.*`), when a dictionary cannot be read. */
const FALLBACK: Texts = {
  start: "piayn is starting. This page opens by itself when it is ready.",
  deps: "piayn is checking and installing its dependencies (this can take a few minutes). This page opens by itself when it is ready.",
  stop: "piayn is restarting. This page opens by itself when it is ready.",
  long: "If it takes long, see the server's log (as a service: piayn service logs).",
};
/** The page's words, from the dictionaries' `starting.*` keys (public/i18n/<locale>.js), each missing one en's. */
export function startTexts(root: string): StartTexts {
  const out = {} as StartTexts;
  for (const l of I18N_LOCALES) {
    let src = "";
    try { src = readFileSync(join(root, "public", "i18n", `${l}.js`), "utf8"); } catch {}
    const t = { ...FALLBACK };
    for (const k of Object.keys(t) as (keyof Texts)[]) {
      const m = new RegExp(`^\\s*"${`starting.${k}`.replace(".", "\\.")}":\\s*("(?:[^"\\\\\\n]|\\\\.)*"),?\\s*$`, "m").exec(src);
      try { const v = m && JSON.parse(m[1]!); if (typeof v === "string" && v) t[k] = v; } catch {}
    }
    out[l] = t;
  }
  return out;
}

const STYLE = ":root{color-scheme:light dark}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:1rem;box-sizing:border-box;font:16px/1.5 system-ui,sans-serif;text-align:center}p{margin:.5rem 0;max-width:36rem}";
/** The page's one inline style, allowed by its hash (the app's CSP has style-src 'self' only). */
export const STYLE_HASH = `sha256-${createHash("sha256").update(STYLE).digest("base64")}`;
const PAGE_CSP = `default-src 'none'; style-src '${STYLE_HASH}'; img-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`;
const html = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const SSE_PATH = /^\/api\/sessions\/(?:\d+\/)?events$/;

/**
 * The answer while the server is not ready. `now - since` (ms, the process's clock) past `longMs` adds the log line to
 * the page. Reads the Host, the peer, the cookie and Accept-Language only to choose among constants.
 */
export function startingResponse(req: Request, ip: string, s: { phase: StartPhase; since: number; now: number; longMs?: number; hosts: ReadonlySet<string>; authMode: AuthMode; texts: () => StartTexts }): Response {
  const json = (status: number, body: unknown, extra: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers: { ...SECURITY_HEADERS, "content-type": "application/json", "cache-control": "private, no-store", ...extra } });
  // the server's first two checks (src/server.ts fetch 1, 2): Host, then the peer with auth off
  const rawHost = req.headers.get("host");
  if (rawHost === null || rawHost.trim() === "") return json(400, { error: "Host header required" });
  const host = normHostPort(rawHost);
  if (!host || !s.hosts.has(host)) return json(421, { error: "unexpected Host header" });
  let path: string;
  try { path = new URL(req.url).pathname; } catch { return json(400, { error: "bad request URL" }); }
  if (s.authMode === "off" && !addrClass(ip)) return json(403, { error: "remote address not allowed (auth off: loopback or Tailscale peers only)" });
  const read = req.method === "GET" || req.method === "HEAD";
  if (read && SSE_PATH.test(path)) {
    return new Response(`retry: ${SSE_RETRY_MS}\n: starting\n\n`, { headers: { ...SECURITY_HEADERS, "content-type": "text/event-stream; charset=utf-8", "cache-control": "private, no-store, no-transform" } });
  }
  if (path.startsWith("/api/")) {
    const e = refuse(Refusal, "server_starting", s.phase === "stop" ? "piayn is restarting" : "piayn is starting", { status: 503 });
    return json(...refusalReply(e, "none", { phase: s.phase }), { "retry-after": "1" });
  }
  if (read && (path === "/" || path === "/index.html")) {
    const lang = pageLocale(req.headers.get("cookie"), req.headers.get("accept-language"));
    const t = s.texts()[lang];
    const long = s.now - s.since >= (s.longMs ?? START_LONG_MS) ? `<p>${html(t.long)}</p>` : "";
    const body = `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="1"><title>piayn</title><style>${STYLE}</style></head><body><main><p>${html(t[s.phase])}</p>${long}</main></body></html>`;
    return new Response(body, { status: 503, headers: { ...SECURITY_HEADERS, "content-security-policy": PAGE_CSP, "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "retry-after": "1", vary: "Cookie, Accept-Language" } });
  }
  return new Response("piayn is starting\n", { status: 503, headers: { ...SECURITY_HEADERS, "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "retry-after": "1" } });
}

type Server = ReturnType<typeof Bun.serve>;
export type Handler = { fetch: (req: Request, srv: Server) => Response | Promise<Response>; error: (e: Error) => Response | Promise<Response> };
export type Early = {
  server: Server;
  /** The page's words from here on (bin/piayn.ts: "deps" around the dependency check). */
  phase: (p: StartPhase) => void;
  /** The real handler from here on; how many requests the starting one answered. */
  adopt: (h: Handler) => number;
  /** (Stage 11.9m) The starting answer again, phase "stop", for every new request while the server stops. */
  stopping: () => void;
};

/**
 * Listens on host:port with the server's options for its life (idle timeout, body cap); a starting answer until adopt.
 * Throws listenError's error (PortInUse for EADDRINUSE). The port is this process's (registerListen; port 0, any free
 * port, records nothing: such a server answers every request 421, as its Host allowlist names port 0).
 */
export function openEarly(o: { host: string; port: number; hosts: ReadonlySet<string>; authMode: AuthMode; root: string; now?: () => number }): Early {
  const now = o.now ?? (() => performance.now());
  const since = now();
  let phase: StartPhase = "start", answered = 0, texts: StartTexts | undefined;
  const starting: Handler = {
    fetch: (req, srv) => {
      answered++;
      return startingResponse(req, srv.requestIP(req)?.address ?? "?", { phase, since, now: now(), hosts: o.hosts, authMode: o.authMode, texts: () => (texts ??= startTexts(o.root)) });
    },
    error: () => new Response("internal error\n", { status: 500, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } }),
  };
  let h = starting;
  let server: Server;
  try {
    server = Bun.serve({ hostname: o.host, port: o.port, idleTimeout: 60, maxRequestBodySize: MAX_UPLOAD_BODY, fetch: (req, srv) => h.fetch(req, srv), error: (e) => h.error(e) });
  } catch (e) { throw listenError(e, o.host, o.port); }
  if (o.port) registerListen(o.port);
  return {
    server,
    phase: (p) => { phase = p; },
    adopt: (real) => { h = real; return answered; },
    stopping: () => { phase = "stop"; h = starting; },
  };
}
