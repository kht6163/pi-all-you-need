/**
 * Built-in providers, sign-in flows and models (/api/providers*, /api/models*: registry.ts, login-flow.ts) and the
 * CLIProxyAPI provider page (/api/provider*: src/provider.ts). Moved out of src/server.ts fetch() in Stage 3.0v,
 * unchanged; registered by registerProviderRoutes with src/server.ts route (global route table, src/features/route.ts).
 */
import type { Agent } from "../agent.ts";
import type { FileCredentialStore } from "../credentials.ts";
import { FLOW_ID, type FlowSnapshot, type LoginFlows } from "../login-flow.ts";
import { maskDeep } from "../mask.ts";
import { PROVIDER_ID } from "../models.ts";
import { ProviderError, type ProviderStore } from "../provider.ts";
import { HIDDEN_PROVIDERS, type ProviderDirectory } from "../registry.ts";
import type { CodedError, Json, Log, RouteContext, RouteFn } from "./route.ts";
import { refuse, Refusal, refusalReply } from "../refusal.ts";

export type ProviderRouteDeps = {
  route: RouteFn; json: Json; log: Log; codedError: CodedError;
  agent: Agent; directory: ProviderDirectory; flows: LoginFlows; credentials: FileCredentialStore; provider: ProviderStore;
  /** src/server.ts defaultInfo: the default model with its effective thinking level, or null (/api/me uses it too). */
  defaultInfo: () => unknown;
  /** PIAYN_STUB: the stub provider counts as configured for the default model. */
  stub: boolean;
};

/** Route ids of the providers routes. */
const PROVIDER_ROUTE_ID = /^[a-z0-9-]{1,64}$/;

export function registerProviderRoutes({ route, json, log, codedError, agent, directory, flows, credentials, provider, defaultInfo, stub }: ProviderRouteDeps): void {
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
  /** /api/providers*, /api/models* (see the route table in GUIDE.md "HTTP"). */
  async function providerRoutes({ req, url, smallJson }: RouteContext): Promise<Response> {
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
      if (!FLOW_ID.test(flow[1])) return json(...refusalReply(refuse(Refusal, "flow_gone", "This sign-in has ended", { status: 404 }), "none"));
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
      if (!PROVIDER_ROUTE_ID.test(pid) || HIDDEN_PROVIDERS.includes(pid) || !agent.registry.getProvider(pid)) return json(...refusalReply(refuse(Refusal, "unknown_provider", "Unknown provider", { status: 404 }), "none"));
      if (act[2] === "login") {
        if (body.type !== "api_key" && body.type !== "oauth") return json(...refusalReply(refuse(Refusal, "login_unsupported", "This provider does not support that sign-in method", { status: 400 }), "none"));
        return json(202, flows.start(pid, body.type));
      }
      // logout: only a credential stored here; a key from the server's environment or local credentials stays
      if (pid === PROVIDER_ID) return json(...refusalReply(refuse(Refusal, "not_stored", "Nothing is stored for this provider (CLIProxyAPI is set on its own page)", { status: 404 }), "none"));
      if (await credentials.read(pid)) {
        await credentials.delete(pid);
        directory.markSignedIn(pid);
        const still = await directory.isConfigured(pid);
        log(`logout ${pid}${still ? " (an environment key is used instead)" : ""}`);
        return json(200, { ok: true, ...(still ? { warnings: ["env_fallback"] } : {}) });
      }
      if (await directory.isConfigured(pid)) return json(...refusalReply(refuse(Refusal, "env_managed", "Set by a server environment variable or local credentials; cannot log out here", { status: 409 }), "none"));
      return json(...refusalReply(refuse(Refusal, "not_stored", "Nothing is stored for this provider", { status: 404 }), "none"));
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
        : await provider.setDefault({ provider: body.provider, modelId: body.modelId, thinkingLevel: body.thinkingLevel }, (id) => id === "piayn-stub" && stub ? Promise.resolve(true) : directory.isConfigured(id));
      return json(200, maskDeep({ ok: true, ...r, default: defaultInfo() }));
    }
    return json(404, { error: "not found" });
  }
  // Built-in providers, sign-in flows and models (registry.ts, login-flow.ts): behind the Host, peer, Origin, 415 and
  // auth checks like every /api route; small bodies (smallJson caps); request bodies are never logged; every response
  // is display-masked except the sign-in event URLs (validated instead, see login-flow.ts safeEventUrl).
  route(["/api/providers", "/api/models"], { tree: true }, async (c) => {
    try { return await providerRoutes(c); } catch (e) { return codedError(e); }
  });
  // Provider page (src/provider.ts): behind the Host, peer, Origin, 415 and auth checks like every /api route. The
  // key is never returned (only whether one is stored); request bodies are never logged.
  route("/api/provider", { tree: true }, async ({ req, url, smallJson }) => {
    const sub = url.pathname.slice("/api/provider".length);
    const status = () => maskDeep(provider.publicStatus());
    const fail = (e: unknown) => {
      if (e instanceof ProviderError) return json(...refusalReply(e));
      throw e;
    };
    if (sub === "" && req.method === "GET") return json(200, status());
    // /responses (Stage 10.4r, D506): Settings > Providers' "Send GPT through Responses" {on}
    const SUBS = ["", "/refresh", "/model", "/responses"];
    if (req.method !== "POST" || !SUBS.includes(sub)) return json(SUBS.includes(sub) ? 405 : 404, { error: SUBS.includes(sub) ? "method not allowed" : "not found" });
    const { body, error } = await smallJson(sub === "" ? 4096 : 1024);
    if (error) return error;
    try {
      if (sub === "") { const r = await provider.save({ baseUrl: body?.baseUrl, apiKey: body?.apiKey }); directory.invalidate(); return json(200, { ok: true, ...status(), ...r }); }
      if (sub === "/refresh") { const r = await provider.refresh(); directory.invalidate(); return json(200, { ok: true, ...status(), ...r }); }
      if (sub === "/responses") { provider.setResponses(body?.on); directory.invalidate(); return json(200, { ok: true, ...status() }); }
      if (!body || !("model" in body)) return json(...refusalReply(refuse(ProviderError, "unknown_model", "model is required", { status: 400 }), "none"));
      const r = await provider.setModel(body.model);
      return json(200, { ok: true, model: provider.modelRef()?.modelId ?? null, ...r });
    } catch (e) { return fail(e); }
  });
}
