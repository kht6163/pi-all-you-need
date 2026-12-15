/**
 * The web tools' settings (Stage 12.4h, D637; design .wt/notes/12.4/design-web-tools.md §2.1): /api/webtools.
 *   GET  /api/webtools                -> {searxng?: {url, net, savedAt, tested?}}
 *   POST /api/webtools/searxng        {url, allowLocal?} -> {ok, searxng} (an empty url forgets it: {ok})
 *                                     409 web_confirm_local {net} (loopback, private, tailnet: the card asks, then sends
 *                                     allowLocal), 400 web_bad_url / web_public_http / web_address_denied /
 *                                     web_address_mixed / web_self_target, 502 web_dns_failed, 409 web_net_off
 *   POST /api/webtools/searxng/test   -> {ok, results, unresponsive} (the saved URL, q=piayn): 409 web_searxng_none,
 *                                     502 web_searxng_failed / _json_off / _bad_answer / _redirect, 409 web_address_changed
 * Behind the Host, peer, Origin, 415 and auth checks like every /api route. A change to where the server sends searches
 * is logged with the peer. Codes: src/webtools/errors.ts WEBTOOLS_ERRORS (each with err.<code> on the page).
 */
import { maskAll } from "../mask.ts";
import { refusalReply } from "../refusal.ts";
import { webRefuse, WebtoolsRefused } from "../webtools/errors.ts";
import { checkSearxngUrl, classifySearxng, searxngGet, shapeResults, type SearxngDeps } from "../webtools/searxng.ts";
import type { WebtoolsStore } from "../webtools/store.ts";
import type { Json, Log, RouteFn } from "./route.ts";

export type WebtoolsRouteDeps = { route: RouteFn; json: Json; log: Log; store: WebtoolsStore; searxng?: SearxngDeps };

const SMALL_MAX = 2 * 1024;

export function registerWebtoolsRoutes({ route, json, log, store, searxng = {} }: WebtoolsRouteDeps): void {
  route("/api/webtools", { tree: true }, async ({ req, url, smallJson, peer }) => {
    const sub = url.pathname.slice("/api/webtools".length);
    if (sub === "" && req.method === "GET") { const s = store.searxng(); return json(200, { ...(s ? { searxng: s } : {}) }); }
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
}
