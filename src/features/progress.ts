/**
 * Plan progress's state and route (Stage 5.2d, D274; src/progress.ts counts, src/agent.ts writes).
 * - The session state's `progress` (hub contributor, order 42): {done, total, blocked?, now?, nowBlocked?, source,
 *   steps, nodes?} while the session has a list (Stage 11.9r: the todo plan, source "todo" with its `nodes`, src/todo.ts;
 *   else its newest answer's checklist).
 * - POST /api/sessions/<id>/progress {clear: true} -> 200 {ok}: the lists hidden, the todo plan too (the head's popover
 *   "Hide"); the next checklist or plan shows again. 400 bad_progress for any other body.
 */
import { SessionGone, sessionProgress, type Agent } from "../agent.ts";
import type { Json, Log, SessionRouteFn } from "./route.ts";
import type { RefreshStateFn, RegisterStateFn } from "./state.ts";
import { isJsonObject, refuse, Refusal, refusalReply } from "../refusal.ts";

export type ProgressRouteDeps = { sessionRoute: SessionRouteFn; json: Json; log: Log; agent: Agent; registerState: RegisterStateFn; refreshState: RefreshStateFn };

export function registerProgressRoutes({ sessionRoute, json, log, agent, registerState }: ProgressRouteDeps): void {
  registerState("progress", { order: 42, hub: true, load: (conv) => sessionProgress(agent, conv) });
  sessionRoute("progress", {}, async ({ req, smallJson, conv, id, gone }) => {
    if (req.method !== "POST") return;
    const { body, error } = await smallJson(1024);
    if (error) return error;
    if (!isJsonObject(body) || body.clear !== true) return json(...refusalReply(refuse(Refusal, "bad_progress", "send {clear: true}", { status: 400 }), "none"));
    try {
      if (!(await agent.clearProgress(conv.id))) return gone();
    } catch (e) {
      if (e instanceof SessionGone) return gone();
      throw e;
    }
    log(`session ${id} progress hidden`);
    return json(200, { ok: true });
  });
}
