/**
 * Settings > Models' card "Subagent and team member models" (Stage 3.4r, D111): GET / POST
 * /api/settings/subagent-models, the owner's list of the models a subagent (subagent spawn) or a team member (team
 * start) may run on besides its session's own — data/provider.json's subagentModels (src/provider.ts
 * setSubagentModels). Empty (the default): linked sessions run on their session's model, as before. One exact path,
 * registered by registerSubagentModelRoutes with src/server.ts route (global route table, src/features/route.ts).
 * The agent reads the list through AgentOptions.linkedModels (src/linked-models.ts picks a model on a spawn / start).
 */
import type { Agent } from "../agent.ts";
import { maskDeep } from "../mask.ts";
import { MAX_SUBAGENT_MODELS, type ModelRef, type ProviderStore } from "../provider.ts";
import type { CodedError, Json, RouteFn } from "./route.ts";

export type SubagentModelRouteDeps = { route: RouteFn; json: Json; codedError: CodedError; provider: ProviderStore; agent: Pick<Agent, "registry"> };

export function registerSubagentModelRoutes({ route, json, codedError, provider, agent }: SubagentModelRouteDeps): void {
  // an addition must be a model of the live registry now (a removal takes any key: src/provider.ts setSubagentModels)
  const known = (r: ModelRef) => { try { return !!agent.registry.getModel(r.provider, r.modelId); } catch { return false; } };
  // GET: {subagentModels, max, pinned} (pinned: --model / PIAYN_MODEL pins every session, so the list is not used now).
  // POST {model: "provider/modelId", on} (one model) or {subagentModels: [...]} (the whole list): {ok, subagentModels}.
  route("/api/settings/subagent-models", {}, async ({ req, smallJson }) => {
    if (req.method === "GET") return json(200, maskDeep({ subagentModels: provider.subagentModels(), max: MAX_SUBAGENT_MODELS, pinned: provider.pinned }));
    if (req.method !== "POST") return json(405, { error: "method not allowed" });
    const { body, error } = await smallJson(64 * 1024);
    if (error) return error;
    try { return json(200, maskDeep({ ok: true, subagentModels: provider.setSubagentModels(body, known) })); } catch (e) { return codedError(e); }
  });
}
