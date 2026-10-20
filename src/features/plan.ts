/**
 * Plan mode's session route (Stage 2.5f, src/plan.ts; moved out of src/server.ts in Stage 3.0m, unchanged).
 * POST /api/sessions/<id>/plan, registered by registerPlanRoutes with src/server.ts sessionRoute.
 */
import { QueueFull, SessionGone, sendMessage, sessionPlan, sessionWorking, setPlanMode, submittedRequest, type Agent } from "../agent.ts";
import { PLAN_APPROVED, type PlanState } from "../plan.ts";
import type { Json, Log, SessionRouteFn } from "./route.ts";

export type PlanRouteDeps = {
  sessionRoute: SessionRouteFn; json: Json; log: Log; agent: Agent;
  /** src/server.ts modelGate: the send gate (the model the next message uses must be usable, else its 409). */
  modelGate: (conv: any) => Promise<{ next?: { provider: string; modelId: string }; refuse?: Response }>;
  /** Sets the plan state of the session's open hubs (by its numeric id) and pushes it to their streams. */
  pushPlan: (convId: number, plan: { plan?: PlanState }) => Promise<void>;
};

export function registerPlanRoutes({ sessionRoute, json, log, agent, modelGate, pushPlan: pushTo }: PlanRouteDeps): void {
  // Plan mode (Stage 2.5f, plan.ts; pi-pocket's setPlan / approvePlan): POST, 4 KB body.
  // - {on: true|false} -> 200 {ok, on, changed, session (the list row), plan?}; the same value again changes nothing.
  // - {approve: true, requestId?} -> plan mode goes off and PLAN_APPROVED is sent as the user's message (the send
  //   gate first, as POST /messages) -> 202 {ok, approved: true, ...the send's answer}. 409 plan_off when plan mode
  //   is not on (202 with that submission's id when the requestId's approval already went through: a retry), 409
  //   session_busy while the session works (approve once the plan is there). A send that then fails turns plan mode
  //   back on as it was (its `at` kept, so the plan is still there to approve).
  // Every open stream of the session gets the new state (the hub's plan, pushed).
  sessionRoute("plan", {}, async ({ req, smallJson, conv, id, gone }) => {
    if (req.method !== "POST") return;
    const { body, error } = await smallJson(4096);
    if (error) return error;
    if (body === null || typeof body !== "object" || Array.isArray(body)) return json(400, { error: "a JSON object is required", code: "bad_plan" });
    const approve = body.approve === true;
    if (!approve && typeof body.on !== "boolean") return json(400, { error: "on must be true or false (or approve: true)", code: "bad_plan" });
    const pushPlan = (plan: { plan?: PlanState }) => pushTo(Number(conv.id), plan);
    try {
      if (!approve) {
        const r = await setPlanMode(conv, body.on, agent);
        if (r.changed) { log(`session ${id} plan mode ${body.on ? "on" : "off"}`); await pushPlan(r.plan ? { plan: r.plan } : {}); }
        return json(200, { ok: true, on: body.on, changed: r.changed, session: r.row, ...(r.plan ? { plan: r.plan } : {}) });
      }
      const requestId = typeof body.requestId === "string" && body.requestId.length <= 100 ? body.requestId : undefined;
      // plan mode off: an approval sent again with the requestId of one that went through gets that one's answer
      const planOff = async () => {
        const done = requestId !== undefined ? await submittedRequest(conv, requestId) : undefined;
        return done !== undefined ? json(202, { ok: true, approved: true, id: done }) : json(409, { error: "plan mode is not on", code: "plan_off" });
      };
      const prev = (await sessionPlan(agent, conv)).plan;
      if (!prev) return await planOff();
      if (await sessionWorking(conv)) return json(409, { error: "the session is working: approve the plan once it has answered", code: "session_busy" });
      const g = await modelGate(conv);
      if (g.refuse) return g.refuse;
      const off = await setPlanMode(conv, false, agent);
      if (!off.changed) return await planOff(); // a second approval raced this one
      await pushPlan({});
      let sent: any;
      try { sent = await sendMessage(conv, PLAN_APPROVED, requestId, agent.thinkingLevel, "followUp", undefined, g.next, agent.chooseNext); }
      catch (e) {
        // the plan mode it was, with its time (a new one would hide the plan answered before it: planProposed)
        const back = await setPlanMode(conv, true, agent, prev.at).catch(() => undefined);
        if (back?.plan) await pushPlan({ plan: back.plan });
        throw e;
      }
      log(`session ${id} plan approved`);
      return json(202, { ok: true, approved: true, ...sent });
    } catch (e) {
      if (e instanceof QueueFull) return json(409, { error: e.message, code: e.code, params: e.params });
      if (e instanceof SessionGone) return gone();
      throw e;
    }
  });
}
