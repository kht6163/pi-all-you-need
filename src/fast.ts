/**
 * Fast and Ultra Fast (Stage 10.4s, D505; design .wt/notes/design-10.4-cpa-responses.md §3.5): CLIProxyAPI's service
 * tiers, chosen per session.
 * - Which models: CLIProxyAPI's with `fast: true` (src/provider.ts mapCatalog: the rich list's `service_tiers` is not
 *   empty — the pure Codex models). Any other model (Claude through the proxy, an endpoint's, a built-in provider's)
 *   never gets the field.
 * - Where it is chosen: SessionMeta.speed ("fast" | "ultrafast"; absent: standard), set from the model chip's menu
 *   (web/features/model-chip Speed.tsx) through POST /api/sessions/<id>/speed (src/features/fast.ts). A subagent, a
 *   team member, a fork and a resend start without it (standard; the cost multiplies, user 2026-12-07).
 * - Where it goes out: tierRequest, a GenerationTask beforeProviderRequest hook (src/agent.ts's piayn extension), puts
 *   `service_tier: "priority" | "ultrafast"` first in the request body (openai-completions and openai-responses both
 *   take it as a top-level field; CPA passes it on, translator/common/codex_service_tier.go). Only a run's generation
 *   calls that hook: pi-durable's compaction summary and the title / PiP summary requests go out standard. +26 bytes
 *   (`"service_tier":"priority",`) or +27 (ultrafast) per request; the prompt and the tools are the same bytes.
 * - What it costs (src/models.ts pricingModels, fastRates): models.dev's fast price of the matched model, else pi-ai's
 *   multiplier (openai-responses getServiceTierCostMultiplier: ×2, gpt-5.5 ×2.5); Ultra Fast has no published price:
 *   Fast's, marked an estimate ("est.", user 2026-12-07). The tier priced and shown is the one asked for (pi-ai keeps no record of
 *   the tier the answer came with).
 * - What shows: the answer's speed gets a "Fast" tag (src/models.ts responseSpeed `fast`), the overview's model line
 *   "· Fast" (src/features/context-usage.ts `speed`).
 */
// (types only: src/models.ts imports this, and the CLI's light paths import that)
import type { PriceMatch, Rates } from "./prices.ts";

export type Speed = "fast" | "ultrafast";
export type Tier = "priority" | "ultrafast";
/** The request body's service_tier of each speed. */
export const TIERS: Record<Speed, Tier> = { fast: "priority", ultrafast: "ultrafast" };
export const isSpeed = (v: unknown): v is Speed => v === "fast" || v === "ultrafast";
export const isTier = (v: unknown): v is Tier => v === "priority" || v === "ultrafast";

/** Whether `model` takes a service tier: CLIProxyAPI's (provider id "cliproxyapi", src/models.ts PROVIDER_ID) with fast: true. */
export const takesTier = (model: any): boolean => model?.provider === "cliproxyapi" && model?.fast === true;

/** `payload` with `service_tier: tier` as its first field (any it had replaced); not an object: as it is. */
export function withTier(payload: unknown, tier: Tier): unknown {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return payload;
  const { service_tier: _had, ...rest } = payload as Record<string, unknown>;
  return { service_tier: tier, ...rest };
}

/** The session's speed for `model` (undefined: standard, or a model without tiers). */
export function speedFor(meta: any, model: any): Speed | undefined {
  return takesTier(model) && isSpeed(meta?.speed) ? meta.speed : undefined;
}

/**
 * The GenerationTask beforeProviderRequest hook's work (src/agent.ts registers it: `meta` reads the conversation's
 * SessionMeta): the request body with the session's tier, undefined to leave it as it is.
 */
export async function tierRequest(request: { model: any; payload: unknown }, meta: () => Promise<any>): Promise<{ payload: unknown } | undefined> {
  if (!takesTier(request.model)) return undefined;
  const s = speedFor(await meta().catch(() => undefined), request.model);
  return s ? { payload: withTier(request.payload, TIERS[s]) } : undefined;
}

/**
 * `options` with its onPayload watched: `tier()` is the service_tier of the body that went out (what every
 * beforeProviderRequest hook made of it), undefined before it went or without one. No onPayload: nothing to watch.
 */
export function watchTier(options: any): [any, () => Tier | undefined] {
  let tier: Tier | undefined;
  const inner = options?.onPayload;
  if (typeof inner !== "function") return [options, () => undefined];
  const onPayload = async (payload: any, model: any) => {
    const out = await inner(payload, model);
    const t = (out === undefined ? payload : out)?.service_tier;
    tier = isTier(t) ? t : undefined;
    return out;
  };
  return [{ ...options, onPayload }, () => tier];
}

const scale = (r: Rates, k: number): Rates => ({
  input: r.input * k, output: r.output * k, cacheRead: r.cacheRead * k, cacheWrite: r.cacheWrite * k,
  ...(r.tiers ? { tiers: r.tiers.map((t) => ({ ...t, input: t.input * k, output: t.output * k, cacheRead: t.cacheRead * k, cacheWrite: t.cacheWrite * k })) } : {}),
});
/**
 * The rates of a `tier` request priced by `m` (a models.dev match) and its stamp's word: models.dev's fast price ("fast";
 * for Ultra Fast "fast est."), else pi-ai's multiplier over the standard rates ("fast×2 est."; gpt-5.5 ×2.5).
 */
export function fastRates(m: PriceMatch, tier: Tier): { cost: Rates; label: string } {
  if (m.fast) return { cost: m.fast, label: tier === "ultrafast" ? "fast est." : "fast" };
  const k = m.key.split("/").pop() === "gpt-5.5" ? 2.5 : 2;
  return { cost: scale(m.cost, k), label: `fast×${k} est.` };
}
