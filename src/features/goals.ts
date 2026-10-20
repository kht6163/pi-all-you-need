/**
 * The "done when" goal's session route (Stage 2.5j, src/goals.ts; moved out of src/server.ts in Stage 3.0m, unchanged).
 * POST /api/sessions/<id>/goal, registered by registerGoalRoutes with src/server.ts sessionRoute.
 */
import { clearGoal, SessionGone, sessionGoal, setGoal, type Agent } from "../agent.ts";
import { goalCommand, GoalRefused } from "../goals.ts";
import type { Json, Log, SessionRouteFn } from "./route.ts";
import type { RefreshStateFn, RegisterStateFn } from "./state.ts";

export type GoalRouteDeps = {
  sessionRoute: SessionRouteFn; json: Json; log: Log; agent: Agent;
  registerState: RegisterStateFn; refreshState: RefreshStateFn;
};

export function registerGoalRoutes({ sessionRoute, json, log, agent, registerState, refreshState }: GoalRouteDeps): void {
  // /state and the SSE state: {goal: {command (display-masked), tries, max, at, checking?}} (Stage 3.0w order 50). The
  // goal hook (agent.ts onGoal -> src/server.ts goalChanged) refreshes it too.
  registerState("goal", { order: 50, hub: true, load: (conv) => sessionGoal(agent, conv) });
  const pushGoal = (id: string) => refreshState(id, "goal");
  // "Done when" goal (Stage 2.5j, src/goals.ts; pi-pocket's setGoal / clearGoal): POST, 4 KB body.
  // - {command} -> 200 {ok, goal, session (the list row)}: replaces any goal (checks from 0); checked after the agent's
  //   next final answer. 400 bad_goal / input_unscannable / goal_secret, 413 text_too_long {max}. The display-masked
  //   command (state.goal.command) sent back unchanged keeps the stored one; an edit keeping [REDACTED]: 400 goal_masked.
  // - {clear: true} -> 200 {ok, changed, session}; changed false when there was none.
  // Every open stream of the session gets the new state. The command is never logged (it may hold anything).
  sessionRoute("goal", {}, async ({ req, smallJson, conv, id, gone }) => {
    if (req.method !== "POST") return;
    const { body, error } = await smallJson(4096);
    if (error) return error;
    if (body === null || typeof body !== "object" || Array.isArray(body)) return json(400, { error: "a JSON object is required", code: "bad_goal" });
    try {
      if (body.clear === true) {
        const r = await clearGoal(conv, agent);
        if (r.changed) { log(`session ${id} goal dropped`); await pushGoal(id); }
        return json(200, { ok: true, changed: r.changed, session: r.row });
      }
      const command = goalCommand(body.command);
      const r = await setGoal(conv, command, agent);
      log(`session ${id} goal set (${command.length} characters)`);
      await pushGoal(id);
      return json(200, { ok: true, goal: r.goal, session: r.row });
    } catch (e) {
      if (e instanceof GoalRefused) return json(e.status, { error: e.message, code: e.code, ...(e.params ? { params: e.params } : {}) });
      if (e instanceof SessionGone) return gone();
      throw e;
    }
  });
}
