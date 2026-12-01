/**
 * Test and smoke counters, only under PIAYN_STUB: GET /api/debug/tasks (Stage 6.1m, D343: the live durable tasks by
 * kind and state, and what src/durable-wait.ts's waits hold open: how many reporters hold an invocation and watches
 * while they wait), GET /api/debug/streams (open SSE streams and session hubs: leak checks
 * in tests/unit-sessions.test.ts, tests/extensions.test.ts, scripts/qa.sh; with ?work=1 also each open hub's work, Stage
 * 5.3g: the states it made and the JSON it made of them, tests/hub-push.test.ts) and GET /api/debug/sandboxes (the projects'
 * entries, the file helpers and their pids — Stage 6.4b: one pool, no budget —, code mode stats). Moved out of src/server.ts fetch() in Stage 3.4e,
 * unchanged: both paths are always registered and answer 404 "not found" without PIAYN_STUB or for a method other than
 * GET, as when the inline lines let such a request fall through (nothing tells a production server's caller they exist).
 * Registered by registerDebugRoutes with src/server.ts route (global route table, src/features/route.ts). The deps are
 * only read inside the handlers.
 */
import { context, type Agent } from "../agent.ts";
import { waitStats } from "../durable-wait.ts";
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
  /** (Stage 5.3g) src/server.ts hubWork: each open hub's states made and JSON texts made, by session id. */
  hubWork?: () => Promise<Record<string, { states: number; json: number }>>;
  sandboxes: ProjectSandboxes; agent: Agent;
};

export function registerDebugRoutes({ route, json, stub, streamCount, hubStats, hubWork, sandboxes, agent }: DebugRouteDeps): void {
  route("/api/debug/streams", {}, async ({ req, url }) => {
    if (!stub || req.method !== "GET") return json(404, { error: "not found" });
    return json(200, { streams: streamCount(), ...hubStats(), ...(hubWork && url.searchParams.get("work") === "1" ? { work: await hubWork() } : {}) });
  });
  route("/api/debug/sandboxes", {}, async ({ req }) => {
    if (!stub || req.method !== "GET") return json(404, { error: "not found" });
    return json(200, { pools: sandboxes.pools, helpers: sandboxes.helpers, pids: sandboxes.helperPids(), codemode: agent.codemode.stats() });
  });
  route("/api/debug/tasks", {}, async ({ req }) => {
    if (!stub || req.method !== "GET") return json(404, { error: "not found" });
    const tasks: Record<string, Record<string, number>> = {};
    for (const t of (await agent.harness.inspect(context)).tasks as any[]) {
      const by = (tasks[String(t.record?.kind)] ??= {});
      by[String(t.state?.kind)] = (by[String(t.state?.kind)] ?? 0) + 1;
    }
    return json(200, { tasks, waits: waitStats() });
  });
}
