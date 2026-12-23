/**
 * Plan mode's session route (Stage 2.5f, src/plan.ts; moved out of src/server.ts in Stage 3.0m, unchanged).
 * POST /api/sessions/<id>/plan, registered by registerPlanRoutes with src/server.ts sessionRoute.
 */
import { clearGoal, context, QueueFull, SendRefused, SessionGone, sendMessage, sessionPlan, sessionWorking, setGoal, setPlanMode, submittedRequest, type Agent } from "../agent.ts";
import { errLine, maskingOn } from "../mask.ts";
import { wakeWorkflows } from "../workflows.ts";
import { goalCommand, GoalRefused } from "../goals.ts";
import { personRequest } from "../mcp/tools.ts";
import { PLAN_APPROVED, PLAN_APPROVED_TOOL } from "../plan.ts";
import { TODO_EXTENSION } from "../todo.ts";
import type { Json, Log, SessionRouteFn } from "./route.ts";
import type { RefreshStateFn, RegisterStateFn } from "./state.ts";
import { isJsonObject, looseRequestId, OBJECT_REQUIRED, Refusal, refusalReply, refuse } from "../refusal.ts";

export type PlanRouteDeps = {
  sessionRoute: SessionRouteFn; json: Json; log: Log; agent: Agent;
  /** src/server.ts modelGate: the send gate (the model the next message uses must be usable, else its 409). */
  modelGate: (conv: any) => Promise<{ next?: { provider: string; modelId: string }; refuse?: Response }>;
  registerState: RegisterStateFn; refreshState: RefreshStateFn;
  /** (Stage 5.2e; Stage 11.9r, D599: "todo") the switches: with "todo" on, the approval asks to keep the steps with the todo tool. */
  extensions?: { isEnabled(id: string): boolean };
};

export function registerPlanRoutes({ sessionRoute, json, log, agent, modelGate, registerState, refreshState, extensions }: PlanRouteDeps): void {
  // /state and the SSE state: {plan: {on, at}} while plan mode is on (Stage 3.0w order 40, after the branch).
  registerState("plan", { order: 40, hub: true, load: (conv) => sessionPlan(agent, conv) });
  // (Stage 10.4g, D495) plan mode changed: the session's workflow scheduler, asleep, passes again (writing nodes wait
  // for the plan's approval); a failure only delays it (its sleep's end)
  const wakeScheduler = (conv: any) => conv.commit((tx: any) => wakeWorkflows(tx, conv.id), context).catch((e: any) => log(`session ${conv.id}: its workflows not woken: ${errLine(e)}`));
  // Plan mode (Stage 2.5f, plan.ts; pi-pocket's setPlan / approvePlan): POST, 4 KB body.
  // - {on: true|false} -> 200 {ok, on, changed, session (the list row), plan?}; the same value again changes nothing.
  // - {approve: true, requestId?} -> plan mode goes off and PLAN_APPROVED is sent as the user's message (the send
  //   gate first, as POST /messages) -> 202 {ok, approved: true, ...the send's answer}. 409 plan_off when plan mode
  //   is not on (202 with that submission's id when the requestId's approval already went through: a retry), 409
  //   session_busy while the session works (approve once the plan is there). A send that then fails turns plan mode
  //   back on as it was (its `at` kept, so the plan is still there to approve).
  // - (Stage 5.6h, D292) {approve: true, goal: "<command>"} also sets the session's goal (as POST /goal {command}) before
  //   the approval goes, so the work the plan starts is checked: the command is checked first, as /goal does (400
  //   bad_goal / input_unscannable / goal_secret, 413 text_too_long {max}; 400 goal_masked when it holds [REDACTED]: there
  //   is no stored command it could stand for), and a refusal changes nothing. 202 {..., goal} (display-masked). A send
  //   that fails drops that goal again (not one set since) and puts back the one it replaced.
  // Every open stream of the session gets the new state (refreshState: the hubs load the plan again and push).
  sessionRoute("plan", {}, async ({ req, smallJson, conv, id, gone }) => {
    if (req.method !== "POST") return;
    const { body, error } = await smallJson(4096);
    if (error) return error;
    if (!isJsonObject(body)) return json(...refusalReply(refuse(Refusal, "bad_plan", OBJECT_REQUIRED, { status: 400 }), "none"));
    const approve = body.approve === true;
    if (!approve && typeof body.on !== "boolean") return json(...refusalReply(refuse(Refusal, "bad_plan", "on must be true or false (or approve: true)", { status: 400 }), "none"));
    const pushPlan = () => refreshState(conv.id, "plan");
    const pushGoal = () => refreshState(conv.id, "goal");
    try {
      // (Stage 5.6h) the goal is checked before anything changes
      let goal: string | undefined;
      if (approve && body.goal !== undefined) {
        goal = goalCommand(body.goal);
        if (maskingOn() && goal.includes("[REDACTED]")) throw refuse(GoalRefused, "goal_masked", "the command keeps hidden ([REDACTED]) parts", { status: 400 });
      }
      if (!approve) {
        const r = await setPlanMode(conv, body.on, agent);
        if (r.changed) { log(`session ${id} plan mode ${body.on ? "on" : "off"}`); await wakeScheduler(conv); await pushPlan(); }
        return json(200, { ok: true, on: body.on, changed: r.changed, session: r.row, ...(r.plan ? { plan: r.plan } : {}) });
      }
      const requestId = looseRequestId(body.requestId);
      // (Stage 6.0g, D332) the approval is a person's message: its request id marked so (it opens no gate, D141)
      const mark = personRequest(requestId);
      // plan mode off: an approval sent again with the requestId of one that went through gets that one's answer
      const planOff = async () => {
        const done = requestId !== undefined ? await submittedRequest(conv, mark) : undefined;
        return done !== undefined ? json(202, { ok: true, approved: true, id: done }) : json(...refusalReply(refuse(Refusal, "plan_off", "plan mode is not on", { status: 409 }), "none"));
      };
      const prev = (await sessionPlan(agent, conv)).plan;
      if (!prev) return await planOff();
      if (await sessionWorking(conv)) return json(...refusalReply(refuse(Refusal, "session_busy", "the session is working: approve the plan once it has answered", { status: 409 }), "none"));
      const g = await modelGate(conv);
      if (g.refuse) return g.refuse;
      const off = await setPlanMode(conv, false, agent);
      if (!off.changed) return await planOff(); // a second approval raced this one
      await wakeScheduler(conv);
      await pushPlan();
      // (Stage 5.6h) the goal before the approval goes: the run it starts is checked after its final answer
      const set = goal !== undefined ? await setGoal(conv, goal, agent) : undefined;
      if (set) { log(`session ${id} goal set with the plan's approval (${goal!.length} characters)`); await pushGoal(); }
      let sent: any;
      const approved = extensions?.isEnabled(TODO_EXTENSION) ? PLAN_APPROVED_TOOL : PLAN_APPROVED;
      try { sent = await sendMessage(conv, approved, { requestId: mark, thinkingLevel: agent.thinkingLevel, whenBusy: "followUp", model: g.next, choose: agent.chooseNext }); }
      catch (e) {
        // the plan mode it was, with its time (a new one would hide the plan answered before it: planProposed)
        const back = await setPlanMode(conv, true, agent, prev.at).catch(() => undefined);
        if (back?.plan) { await wakeScheduler(conv); await pushPlan(); }
        // the goal it set dropped (only that one), the one it replaced set again
        if (set?.goal) {
          const off = await clearGoal(conv, agent, false, set.goal.at).catch(() => undefined);
          if (off?.dropped && set.replaced) await setGoal(conv, set.replaced, agent).catch(() => undefined);
          if (off?.changed) await pushGoal();
        }
        throw e;
      }
      log(`session ${id} plan approved`);
      return json(202, { ok: true, approved: true, ...sent, ...(set?.goal ? { goal: set.goal } : {}) });
    } catch (e) {
      if (e instanceof QueueFull) return json(...refusalReply(e, "none"));
      if (e instanceof SendRefused) return json(...refusalReply(e, "none")); // (a "!" command runs: Stage 3.1c)
      if (e instanceof GoalRefused) return json(...refusalReply(e, "none"));
      if (e instanceof SessionGone) return gone();
      throw e;
    }
  });
}
