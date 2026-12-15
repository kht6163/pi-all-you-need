/**
 * The web tools' settings (Stage 12.4h, D637; design .wt/notes/12.4/design-web-tools.md §2.1): /api/webtools.
 *   GET  /api/webtools                -> {searxng?: {url, net, savedAt, tested?}}
 *   POST /api/webtools/searxng        {url, allowLocal?} -> {ok, searxng} (an empty url forgets it: {ok})
 *                                     409 web_confirm_local {net} (loopback, private, tailnet: the card asks, then sends
 *                                     allowLocal), 400 web_bad_url / web_public_http / web_address_denied /
 *                                     web_address_mixed / web_self_target, 502 web_dns_failed, 409 web_net_off
 *   POST /api/webtools/searxng/test   -> {ok, results, unresponsive} (the saved URL, q=piayn): 409 web_searxng_none,
 *                                     502 web_searxng_failed / _json_off / _bad_answer / _redirect, 409 web_address_changed
 * (Stage 12.4l) The renderer (src/webtools/renderer.ts, ./install.ts):
 *   GET's renderer: {state: none|installing|installed|failed, source?: setting|piayn|path, path?, setting?, version?,
 *                    pinned, pinnedVersion?, got?, total?, canary: pass|fail|untested, why?}
 *   POST   /api/webtools/renderer/install -> 202 (GET follows it): 409 web_renderer_busy / web_renderer_no_asset
 *   DELETE /api/webtools/renderer         -> {ok} (piayn's install removed): 409 web_renderer_none / web_renderer_busy
 *   POST   /api/webtools/renderer {path}  -> {ok} (the owner's own Obscura; "" forgets it): 400 web_renderer_bad_path /
 *                                        web_renderer_not_obscura
 *   POST   /api/webtools/renderer/check   -> {canary, why?} (the canary again)
 * Behind the Host, peer, Origin, 415 and auth checks like every /api route. A change to where the server sends searches
 * is logged with the peer. Codes: src/webtools/errors.ts WEBTOOLS_ERRORS (each with err.<code> on the page).
 */
import { maskAll } from "../mask.ts";
import { refusalReply } from "../refusal.ts";
import { webRefuse, WebtoolsRefused } from "../webtools/errors.ts";
import { checkSearxngUrl, classifySearxng, searxngGet, shapeResults, type SearxngDeps } from "../webtools/searxng.ts";
import type { WebtoolsStore } from "../webtools/store.ts";
import { runnable, type Renderer } from "../webtools/renderer.ts";
import type { RendererInstaller } from "../webtools/install.ts";
import type { Json, Log, RouteFn } from "./route.ts";

export type WebtoolsRouteDeps = { route: RouteFn; json: Json; log: Log; store: WebtoolsStore; searxng?: SearxngDeps; renderer?: { renderer: Renderer; installer: RendererInstaller } };

/** GET's renderer: what renders now, the install's progress or failure, the canary. */
function rendererInfo(store: WebtoolsStore, r: { renderer: Renderer; installer: RendererInstaller }) {
  const st = r.renderer.state(), inst = r.installer.state(), pin = r.installer.pinned(), setting = store.rendererPath();
  const state = inst.state === "installing" ? "installing" : inst.state === "failed" ? "failed" : st.found ? "installed" : "none";
  return {
    state, ...(st.found ? { source: st.found.source, path: st.found.path } : {}), ...(setting ? { setting } : {}), ...(st.version ? { version: st.version } : {}),
    pinned: st.pinned, ...(pin ? { pinnedVersion: pin.version } : {}), ...(inst.state === "installing" ? { got: inst.got, total: inst.total } : {}),
    canary: st.canary, ...(inst.state === "failed" ? { why: inst.why } : st.why ? { why: st.why } : {}),
  };
}

const SMALL_MAX = 2 * 1024;

export function registerWebtoolsRoutes({ route, json, log, store, searxng = {}, renderer }: WebtoolsRouteDeps): void {
  route("/api/webtools", { tree: true }, async ({ req, url, smallJson, peer }) => {
    const sub = url.pathname.slice("/api/webtools".length);
    if (sub === "" && req.method === "GET") { const s = store.searxng(); return json(200, { ...(s ? { searxng: s } : {}), ...(renderer ? { renderer: rendererInfo(store, renderer) } : {}) }); }
    if (renderer && sub.startsWith("/renderer")) {
      try { return await rendererRoute(sub, req, smallJson, peer, renderer); }
      catch (e) { if (e instanceof WebtoolsRefused) return json(...refusalReply(e)); throw e; }
    }
    if (sub !== "/searxng" && sub !== "/searxng/test") return json(404, { error: "not found" });
    if (req.method !== "POST") return json(405, { error: "method not allowed" });
    try {
      if (sub === "/searxng") {
        const { body, error } = await smallJson(SMALL_MAX);
        if (error) return error;
        const b = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
        if (b.url === "" || b.url === null) {
          store.setSearxng(undefined);
          log(`webtools: SearXNG forgotten (by ${peer ?? "?"})`);
          return json(200, { ok: true });
        }
        const u = checkSearxngUrl(b.url);
        const net = await classifySearxng(u, b.allowLocal === true, searxng);
        const saved = { url: u, net, savedAt: Date.now() };
        store.setSearxng(saved);
        log(`webtools: SearXNG saved at ${maskAll(u)} (${net}, by ${peer ?? "?"})`);
        return json(200, { ok: true, searxng: saved });
      }
      const saved = store.searxng();
      if (!saved) throw webRefuse("web_searxng_none", "SearXNG is not saved");
      const s = shapeResults(await searxngGet(saved, { q: "piayn" }, searxng, req.signal), 20);
      store.tested(saved.url, s.results.length);
      return json(200, { ok: true, results: s.results.length, unresponsive: s.unresponsive });
    } catch (e) {
      if (e instanceof WebtoolsRefused) return json(...refusalReply(e));
      throw e;
    }
  });

  async function rendererRoute(sub: string, req: Request, smallJson: (max: number) => Promise<{ body?: unknown; error?: Response }>, peer: string | undefined, r: { renderer: Renderer; installer: RendererInstaller }): Promise<Response> {
    const by = `by ${peer ?? "?"}`;
    if (sub === "/renderer/install" && req.method === "POST") {
      const { done } = r.installer.start();
      log(`webtools: renderer install asked (${by})`);
      // (a fresh install is checked at once: the card shows the canary without a first page)
      void done.then(() => { if (r.installer.state().state === "idle") void r.renderer.check(); });
      return json(202, { ok: true });
    }
    if (sub === "/renderer/check" && req.method === "POST") {
      const c = await r.renderer.check();
      return json(200, c ? { canary: c.ok ? "pass" : "fail", ...(c.ok ? {} : { why: c.why }) } : { canary: "untested" });
    }
    if (sub !== "/renderer") return json(404, { error: "not found" });
    if (req.method === "DELETE") { r.installer.remove(); return json(200, { ok: true }); }
    if (req.method !== "POST") return json(405, { error: "method not allowed" });
    const { body, error } = await smallJson(1024);
    if (error) return error;
    const p = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>).path : undefined;
    if (p === "" || p === null) { store.setRendererPath(undefined); log(`webtools: the renderer path forgotten (${by})`); return json(200, { ok: true }); }
    if (typeof p !== "string" || !p.startsWith("/") || p.length > 1024 || p.includes("\0") || !runnable(p)) throw webRefuse("web_renderer_bad_path", "give the absolute path of a runnable file");
    const v = await r.renderer.version(p);
    if (!v) throw webRefuse("web_renderer_not_obscura", "its --version does not start with \"obscura \"");
    store.setRendererPath(p);
    log(`webtools: the renderer path saved: ${maskAll(p)} (Obscura ${v}, ${by})`);
    return json(200, { ok: true, version: v });
  }
}
