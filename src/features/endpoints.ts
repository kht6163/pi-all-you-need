/**
 * OpenAI-compatible endpoints of Settings > Providers (Stage 4.7q, D229; src/endpoints.ts): /api/endpoints.
 *   GET  /api/endpoints               -> {endpoints: [{id, name, baseUrl, net, key: "set" | "none" | "missing", models}], max}
 *   POST /api/endpoints               {name, baseUrl, apiKey | noKey, models, allowLocal?} -> {endpoint, warning?}
 *   POST /api/endpoints/check         {baseUrl, id?} -> {net, confirm} (the address class, DNS only: the form asks first)
 *   POST /api/endpoints/discover      {baseUrl, apiKey? | noKey?, id?, allowLocal?} -> {models, net} (Find models; nothing saved)
 *   POST /api/endpoints/<id>          {name?, baseUrl?, apiKey? | noKey?, models?, allowLocal?} -> {endpoint, warning?}
 *   POST /api/endpoints/<id>/delete   -> {ok}
 * Behind the Host, peer, Origin, 415 and auth checks like every /api route; request bodies are never logged; a key is
 * never answered (only key: "set"). A change to what the server may reach is logged with the peer.
 */
import { maskDeep } from "../mask.ts";
import { EndpointError, ENDPOINT_LIMITS, isEndpointId, type EndpointStore } from "../endpoints.ts";
import type { ProviderDirectory } from "../registry.ts";
import type { Json, Log, RouteFn } from "./route.ts";
import { refuse, refusalReply } from "../refusal.ts";

export type EndpointRouteDeps = { route: RouteFn; json: Json; log: Log; endpoints: EndpointStore; directory: ProviderDirectory };

/** Body caps: a create / update carries up to 500 models, each with its meta (Stage 5.0e: 1 MiB). */
const BODY_MAX = 1024 * 1024, SMALL_MAX = 16 * 1024;

export function registerEndpointRoutes({ route, json, endpoints, directory }: EndpointRouteDeps): void {
  const fail = (e: unknown) => {
    if (e instanceof EndpointError) return json(...refusalReply(e));
    throw e;
  };
  const changed = () => directory.invalidate();
  route("/api/endpoints", { tree: true }, async ({ req, url, smallJson, peer }) => {
    const sub = url.pathname.slice("/api/endpoints".length);
    const one = /^\/([a-z0-9-]{1,64})(\/delete)?$/.exec(sub);
    if (sub === "" && req.method === "GET") return json(200, maskDeep({ endpoints: endpoints.list(), max: ENDPOINT_LIMITS.endpoints, maxModels: ENDPOINT_LIMITS.models }));
    const known = sub === "" || sub === "/discover" || sub === "/check" || (!!one && isEndpointId(one[1]));
    if (!known) return one ? json(...refusalReply(refuse(EndpointError, "ep_not_found", "not found", { status: 404 }), "none")) : json(404, { error: "not found" });
    if (req.method !== "POST") return json(405, { error: "method not allowed" });
    const { body, error } = await smallJson(sub === "/discover" || sub === "/check" || one?.[2] ? SMALL_MAX : BODY_MAX);
    if (error) return error;
    const b = body && typeof body === "object" && !Array.isArray(body) ? body : {};
    try {
      if (sub === "") { const r = await endpoints.create(b, peer ?? ""); changed(); return json(200, maskDeep({ ok: true, ...r })); }
      if (sub === "/check") return json(200, { ok: true, ...(await endpoints.check(b)) });
      if (sub === "/discover") return json(200, maskDeep({ ok: true, ...(await endpoints.discover(b)) }));
      const id = one![1]!;
      if (one![2]) { await endpoints.remove(id, peer ?? ""); changed(); return json(200, { ok: true }); }
      const r = await endpoints.update(id, b, peer ?? ""); changed();
      return json(200, maskDeep({ ok: true, ...r }));
    } catch (e) { return fail(e); }
  });
}
