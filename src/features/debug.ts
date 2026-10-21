/**
 * Test and smoke counters, only under PIAYN_STUB: GET /api/debug/streams (open SSE streams and session hubs: leak checks
 * in tests/unit-sessions.test.ts, tests/extensions.test.ts, scripts/qa.sh) and GET /api/debug/sandboxes (sandbox pools,
 * fs helpers, the helper budget, helper pids, code mode stats). Moved out of src/server.ts fetch() in Stage 3.4e,
 * unchanged: both paths are always registered and answer 404 "not found" without PIAYN_STUB or for a method other than
 * GET, as when the inline lines let such a request fall through (nothing tells a production server's caller they exist).
 * Registered by registerDebugRoutes with src/server.ts route (global route table, src/features/route.ts). The deps are
 * only read inside the handlers.
 */
import type { Agent } from "../agent.ts";
import type { ProjectSandboxes } from "../project-sandbox.ts";
import type { Json, RouteFn } from "./route.ts";

export type DebugRouteDeps = {
  route: RouteFn; json: Json;
  /** PIAYN_STUB: only then do the paths answer. */
  stub: boolean;
  /** The number of open SSE streams (src/server.ts streams.size). */
  streamCount: () => number;
  /** src/server.ts hubStats: the number of session hubs. */
  hubStats: () => { hubs: number };
  sandboxes: ProjectSandboxes; agent: Agent;
};

export function registerDebugRoutes({ route, json, stub, streamCount, hubStats, sandboxes, agent }: DebugRouteDeps): void {
  route("/api/debug/streams", {}, async ({ req }) => {
    if (!stub || req.method !== "GET") return json(404, { error: "not found" });
    return json(200, { streams: streamCount(), ...hubStats() });
  });
  route("/api/debug/sandboxes", {}, async ({ req }) => {
    if (!stub || req.method !== "GET") return json(404, { error: "not found" });
    return json(200, { pools: sandboxes.pools, helpers: sandboxes.helpers, budget: sandboxes.budget.used, pids: sandboxes.helperPids(), codemode: agent.codemode.stats() });
  });
}
