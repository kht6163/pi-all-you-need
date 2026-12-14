/**
 * Workflows in the server (Stage 5.2h, D276; src/workflows.ts): the session state's field and a person's retry and
 * cancel. Registered by registerWorkflowRoutes with src/server.ts sessionRoute / registerState / refreshState.
 *
 * - state `workflows` (order 83, hub; a session that started one): its runs, oldest first, as src/workflows.ts
 *   workflowsView makes them ({id, name?, status, pauseWhy?, gen, createdAt, endedAt?, counts, waves {total, current},
 *   nodes [{id, state, wave, dependsOn, writes, toolset?, attempt, sessionId?, waitsFor?, scopeWith?, queuedAt?,
 *   startedAt?, endedAt?, error?, output?, skippedFor?, modelFailed?, retryable?}]}; names, writes, errors and answers
 *   display-masked). Pushed again whenever a run or a node moves on (src/agent.ts onWorkflows).
 * - GET /api/sessions/<id>/workflows/<run> -> 200 {run: <the state's run>, briefs: {<node>: <brief, display-masked,
 *   at most 4000 characters>}}; 404 no_such_workflow.
 * - POST /api/sessions/<id>/workflows/<run>/retry {nodes?: [ids]} -> 200 {ok, text}: those nodes (none: every failed,
 *   stopped and cancelled one) start again; 404 no_such_workflow / no_such_node, 409 node_not_retryable, 400 bad_workflow.
 * - POST /api/sessions/<id>/workflows/<run>/cancel {nodes?: [ids]} -> 200 {ok, text}: those nodes (none: the run);
 *   404 no_such_workflow / no_such_node, 409 workflow_ended, 400 bad_workflow.
 * - (Stage 12.2e, D623) POST /api/sessions/<id>/workflows/<run>/send {node, text, requestId, when?, redo?, tellParent?,
 *   to?} -> 202 as POST /api/sessions/<id>/feedback with key wf:<run>:<node> (src/features/feedback.ts): a person's
 *   feedback on that node — at work: steered in (when "after": after its current work); ended (completed, failed,
 *   stopped) with no node after it that used its result: run again in its own session, a new attempt. 409
 *   feedback_node_not_started / feedback_node_held / feedback_node_cancelled / feedback_node_redo_only /
 *   node_has_dependents (the page offers to send it to this session's agent: to "main").
 * A person's retry, cancel and feedback are told in the run's next report ("retried by the user: lint").
 */
import { context, getSession, onSessionDeleted, SessionMeta, type Agent } from "../agent.ts";
import { maskClip } from "../mask.ts";
import { WorkflowDefsDoc, WorkflowDoc, workflowsView } from "../workflows.ts";
import { deleteLinked } from "./linked.ts";
import type { Json, Log, SessionRouteFn } from "./route.ts";
import { isJsonObject, Refusal, refusalReply, refuse } from "../refusal.ts";
import { FEEDBACK_BODY_MAX, feedbackPoster } from "./feedback.ts";
import type { RefreshStateFn, RegisterStateFn } from "./state.ts";
import { NUM_ID } from "../ids.ts";

export type WorkflowRouteDeps = {
  sessionRoute: SessionRouteFn; json: Json; log: Log; agent: Agent;
  registerState: RegisterStateFn; refreshState: RefreshStateFn;
  /** src/server.ts closeStreamsOf: a deleted session's open streams end with `event: gone`. */
  closeStreamsOf: (id: string) => void;
};

const RUN_SUB = /^wf\d{1,9}(?:\/(?:retry|cancel|send))?$/;
const listeners: ((parentId: string) => void)[] = [];
/** (Stage 5.2l) Called whenever a session's workflows moved on (src/features/priority.ts: failed nodes once a run is over). */
export function onWorkflowsChanged(fn: (parentId: string) => void): void { listeners.push(fn); }
const MAX_BRIEF_SHOWN = 4000;

export function registerWorkflowRoutes({ sessionRoute, json, log, agent, registerState, refreshState, closeStreamsOf }: WorkflowRouteDeps): { changed: (parentId: string) => void } {
  const changed = (parentId: string) => {
    void refreshState(String(Number(parentId)), "workflows").catch(() => {});
    for (const fn of listeners) { try { fn(String(Number(parentId))); } catch {} }
  };
  const docs = async (id: any) => ({
    doc: (await agent.harness.snapshot(WorkflowDoc, id, context).catch(() => undefined)) as any,
    defs: (await agent.harness.snapshot(WorkflowDefsDoc, id, context).catch(() => undefined)) as any,
  });
  registerState("workflows", {
    order: 83, hub: true,
    load: async (conv) => {
      const { doc, defs } = await docs(conv.id);
      const workflows = workflowsView(doc, defs);
      return workflows.length ? { workflows } : {};
    },
  });
  const post = feedbackPoster({ json, log, agent });
  sessionRoute("workflows", { sub: RUN_SUB, subRequired: true }, async ({ req, smallJson, conv, sub, id, gone }) => {
    const [rid, verb] = String(sub).split("/") as [string, string | undefined];
    if (req.method === "GET" && verb === undefined) {
      const { doc, defs } = await docs(conv.id);
      const run = workflowsView(doc, defs).find((r) => r.id === rid);
      if (!run) return json(...refusalReply(refuse(Refusal, "no_such_workflow", `no workflow ${rid}`, { status: 404 }), "none"));
      const briefs: Record<string, string> = {};
      for (const n of defs?.runs?.[rid]?.def?.nodes ?? []) briefs[n.id] = maskClip(String(n.brief ?? ""), MAX_BRIEF_SHOWN);
      return json(200, { run, briefs });
    }
    if (req.method !== "POST" || verb === undefined) return undefined;
    if (verb === "send") {
      // (Stage 12.2e, D623) a person's feedback on one node: the feedback route's with key wf:<run>:<node>
      const { body, error } = await smallJson(FEEDBACK_BODY_MAX);
      if (error) return error;
      const node = isJsonObject(body) && typeof body.node === "string" ? body.node : "";
      return post({ conv, id, gone, body: isJsonObject(body) ? { ...body, key: `wf:${rid}:${node}` } : body });
    }
    const { body, error } = await smallJson(8192);
    if (error) return error;
    const r = verb === "retry" ? await agent.workflows.retry(conv, rid, body?.nodes) : await agent.workflows.cancel(conv, rid, body?.nodes);
    if (!r.ok) return json(...refusalReply(r.refusal));
    return json(200, { ok: true, text: r.text });
  });
  // (Stage 5.2i) a parent deleted: its nodes' earlier attempts go with it (src/features/subagents.ts deletes the children
  // its record names; an earlier attempt's session is in no record), after its lock is released; (Stage 11.4u, D575)
  // so do the sessions of the runs no longer kept (defs.pruned)
  onSessionDeleted(async (cid) => {
    if ((await agent.harness.snapshot(SessionMeta, Number(cid) as any, context).catch(() => undefined) as any)?.parent) return;
    const { doc, defs } = await docs(Number(cid));
    const ids = new Set<string>((defs?.pruned ?? []).filter((s: unknown) => NUM_ID.test(String(s))).map(String));
    for (const run of Object.values((doc?.runs ?? {}) as Record<string, any>)) for (const n of Object.values((run?.nodes ?? {}) as Record<string, any>)) for (const s of [...(n?.attempts ?? []), ...(n?.sessionId ? [n.sessionId] : [])]) if (NUM_ID.test(String(s))) ids.add(String(s));
    for (const sid of ids) {
      const child = await getSession(agent, sid);
      if (child) await deleteLinked(child, sid, { log, closeStreamsOf, of: `a workflow node of ${cid}`, deleted: `a workflow node of deleted session ${cid}` });
    }
  }, { after: true });
  return { changed };
}
