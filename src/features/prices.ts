/**
 * Estimated prices (Stage 3.4f, D105; src/prices.ts): the price list's status and switch, its refresh, and which price
 * each available model gets. Registered by registerPriceRoutes with src/server.ts route (global route table).
 *   GET  /api/prices          {status, models: [{provider, modelId, src: "catalog" | "models.dev" | "none", key?, how?, rates?}], counts}
 *   POST /api/prices          {on: boolean} -> {status}: the switch (Settings > Spend), kept in data/prices.json; another
 *                             body: 400 prices_bad_body
 *   POST /api/prices/refresh  -> {status}; 409 prices_off (switched off, or this server does not fetch), 429 prices_busy
 *                             (a refresh less than a minute ago), 502 {code} when the fetch failed (the old table stays)
 * Numbers and ids only (ids masked like every browser-bound text).
 */
import { errLine, maskDeep } from "../mask.ts";
import { PROVIDER_ID, zeroCost } from "../models.ts";
import { createPriceBook, PriceError, type PriceBook, type Rates } from "../prices.ts";
import type { Json, Log, RouteFn } from "./route.ts";
import { isJsonObject, refuse, refusalReply } from "../refusal.ts";

export { createPriceBook };

/** Most model rows GET /api/prices lists (the registry's available chat models; more are left out, counts stay whole). */
export const MAX_PRICE_ROWS = 2000;

export type PriceRouteDeps = {
  route: RouteFn; json: Json; log: Log;
  /** The agent's registry (getAvailable: the chat models of configured providers, CLIProxyAPI included). */
  agent: { registry: { getAvailable(): Promise<readonly any[]> } };
  prices: PriceBook;
};

const rates = (c: Rates) => ({ input: c.input, output: c.output, cacheRead: c.cacheRead, cacheWrite: c.cacheWrite, ...(c.tiers?.length ? { tiers: c.tiers.length } : {}) });

export function registerPriceRoutes({ route, json, log, agent, prices }: PriceRouteDeps): void {
  const failed = (e: unknown) => {
    if (e instanceof PriceError) return json(...refusalReply(e));
    throw e;
  };
  route("/api/prices", {}, async ({ req, smallJson }) => {
    if (req.method === "POST") {
      const { body, error } = await smallJson(256);
      if (error) return error;
      if (!isJsonObject(body) || typeof body.on !== "boolean") return json(...refusalReply(refuse(PriceError, "prices_bad_body", "send {on: true | false}", { status: 400 })));
      return json(200, { ok: true, status: prices.setOn(body.on) });
    }
    if (req.method !== "GET") return json(405, { error: "method not allowed" });
    let list: readonly any[] = [];
    try { list = await agent.registry.getAvailable(); } catch (e: any) { log(`prices: model list unavailable (${errLine(e, 120)})`); }
    const counts = { models: 0, catalog: 0, modelsDev: 0, none: 0, cliproxy: 0, cliproxyPriced: 0 };
    const models: any[] = [];
    for (const m of list) {
      if (typeof m?.provider !== "string" || typeof m?.id !== "string") continue;
      counts.models++;
      const cli = m.provider === PROVIDER_ID;
      if (cli) counts.cliproxy++;
      let row: any;
      if (!zeroCost(m.cost)) { counts.catalog++; if (cli) counts.cliproxyPriced++; row = { provider: m.provider, modelId: m.id, src: "catalog", rates: rates(m.cost) }; }
      else {
        const hit = prices.lookup(m.provider, m.id);
        if (hit) { counts.modelsDev++; if (cli) counts.cliproxyPriced++; row = { provider: m.provider, modelId: m.id, src: "models.dev", key: hit.key, how: hit.how, rates: rates(hit.cost) }; }
        else { counts.none++; row = { provider: m.provider, modelId: m.id, src: "none" }; }
      }
      if (models.length < MAX_PRICE_ROWS) models.push(row);
    }
    return json(200, maskDeep({ status: prices.status(), counts, models }));
  });
  route("/api/prices/refresh", {}, async ({ req }) => {
    if (req.method !== "POST") return json(405, { error: "method not allowed" });
    try { return json(200, { ok: true, status: await prices.refresh() }); } catch (e) { return failed(e); }
  });
}
