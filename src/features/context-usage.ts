/**
 * The context detail's route (Stage 3.9i, D171; what it counts: src/context-usage.ts). Registered by
 * registerContextUsageRoutes with src/server.ts sessionRoute.
 *
 * - GET /api/sessions/<id>/context -> 200 ContextBreakdown: what fills the session's context now (numbers, tool and
 *   section names, short masked labels of the biggest tool outputs), scaled to the top-bar meter's total. Read only when
 *   the panel opens (the session's whole current context is scanned: never on the state ticks). 404 for a session that
 *   is not there.
 * Nothing here imports src/server.ts.
 */
import { context, mcpCardFor, SessionGone, usageSummary, type Agent } from "../agent.ts";
import { contextBreakdown } from "../context-usage.ts";
import { maskAll } from "../mask.ts";
import type { Json, SessionRouteFn } from "./route.ts";

export type ContextUsageRouteDeps = { sessionRoute: SessionRouteFn; json: Json; agent: Agent };

export function registerContextUsageRoutes({ sessionRoute, json, agent }: ContextUsageRouteDeps): void {
  // The context detail (Stage 3.9i, D171): GET, see the head of this file.
  sessionRoute("context", {}, async ({ req, conv, gone }) => {
    if (req.method !== "GET") return;
    try { return await read(conv); } catch (e) {
      if (e instanceof SessionGone) return gone(); // (deleted while it was read)
      throw e;
    }
  });
  async function read(conv: any): Promise<Response> {
    const view = await conv.viewState(context);
    let meter, model = "";
    try {
      meter = usageSummary(view.value, { contextWindow: agent.contextWindow, compaction: agent.compaction });
      model = String(view.value?.docs?.["pi.agent"]?.model?.modelId ?? "");
    } finally { view.dispose?.(); }
    const [ctx, card] = await Promise.all([conv.context(context), mcpCardFor(agent, conv)]);
    const out = contextBreakdown(ctx, meter, (tool) => card?.(tool)?.mcp?.server);
    return json(200, { model: maskAll(model).slice(0, 200), ...out });
  }
}
