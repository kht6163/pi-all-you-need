/**
 * A person's feedback on the Work map in the server (Stage 12.2d, D623; src/feedback.ts): its route, its state field.
 *
 * POST /api/sessions/<parent>/feedback {key, text, requestId, when?, tellParent?, redo?} — a person's only (a browser's
 * request: no tool or MCP server reaches it; its message is marked a person's, D332). `key`: todo:<node> (the node's
 * owner gets it: this session's agent, its subagent or team member by name, a workflow's node — {workflow, node}, D614),
 * agent:<subagent|team>:<session> (a child's card; a workflow node's session: that node), wf:<run>:<node> (Stage 12.2e:
 * a workflow's node — src/workflows.ts send, under the person's request id: at work steered in, or after its current
 * work; ended with no node after it that used its result, run again in its session as a new attempt — redo, the only
 * way: refused feedback_node_redo_only with redo false; refused feedback_node_not_started / _held / _cancelled,
 * node_has_dependents; a done to-do node that follows it reopened). `to`: "owner" (the default) or "main" (Stage 12.2e:
 * to this session's agent instead, its model told what it is about — the page's alternative to an owner refusal;
 * nothing reopened). `text`: 1-FEEDBACK_TEXT
 * characters. `requestId`: the client's (a retry answers the feedback it made, sends nothing again). `when`: "pause"
 * (default: a steer, after its current tool call) or "after" (a followUp: after its current work); an idle receiver
 * starts a new run in its session at once. `tellParent` (default true): a child's answer is told to this session too.
 * `redo` (default true for a done or dropped node): the node is reopened (src/todo.ts reopenTodo: mine doing, a handed
 * one open) before the message goes; false on a done node: an opinion only; a dropped node takes redo only.
 * 202 {id, key, target: {kind: me | subagent | team | workflow, name?, run?, sessionId}, delivery: "steer" | "followUp" |
 * "now" | "rerun" (a workflow node run again) | "again", toMain?, reopened?, again?}.
 * Plan mode does not stop it (a person's message to a child, as the peek's composer sends; the agent's message action
 * is what plan mode refuses). A read-only child takes it as it is (it still changes nothing).
 *
 * GET /api/sessions/<parent>/feedback[?key=<key>]: {items: [...]} (oldest first, display-masked; no request ids).
 *
 * State (order 87, hub): {feedback: {[key]: {open, answered, failed?}}} — absent when the session has none; (Stage 12.3e)
 * in a session others sent feedback to, {feedbackGot: {"<sender>:<id>": {state, at, takenAt?, answeredAt?}}} (its
 * mirror, src/feedback-doc.ts FeedbackGotDoc: states and times only) — absent when it got none. Pushed again when a
 * commit changed it (onFeedbackChanged: the sender and the receivers its items mirrored into), no timer.
 */
import { LiveDoc } from "@earendil-works/pi-durable";
import { context, notePersonMessage, SessionGone, SessionMeta, type Agent } from "../agent.ts";
import { FEEDBACK_TEXT, FeedbackDoc, FeedbackGotDoc, feedbackCounts, feedbackOpen, FEEDBACK_OPEN, onFeedbackChanged, targetKind, targetName, type FeedbackDocState, type FeedbackGotState, type FeedbackItem, type FeedbackTarget, type FeedbackWhen } from "../feedback.ts";
import { maskAll } from "../mask.ts";
import { personRequest } from "../mcp/tools.ts";
import { ProgressDoc } from "../progress.ts";
import { badRequestId, isJsonObject, refuse, Refusal, refusalReply } from "../refusal.ts";
import { SubagentsDoc, type ChildRecord } from "../subagents.ts";
import { TeamDoc, type TeamMember } from "../teams.ts";
import { WorkflowDoc } from "../workflows.ts";
import type { TodoNode } from "../shared/todo.ts";
import type { Json, Log, SessionRouteFn } from "./route.ts";
import type { RefreshStateFn, RegisterStateFn } from "./state.ts";

export type FeedbackRouteDeps = { sessionRoute: SessionRouteFn; json: Json; log: Log; agent: Agent; registerState: RegisterStateFn; refreshState: RefreshStateFn };

/** The key forms. */
const TODO_KEY = /^todo:([a-z0-9][a-z0-9-]{0,29})$/;
const AGENT_KEY = /^agent:(subagent|team):(\d{1,12})$/;
/** (Stage 12.2e) wf:<run>:<node> (src/workflows.ts run ids, src/workflow-graph.ts WORKFLOW_NODE_ID). */
const WF_KEY = /^wf:(wf\d{1,9}):([a-z0-9][a-z0-9-]{0,29})$/;
/** The body's cap: FEEDBACK_TEXT characters, each up to a 6-byte JSON escape, and the rest. */
export const FEEDBACK_BODY_MAX = FEEDBACK_TEXT * 6 + 2048;

const no = (e: Refusal) => refusalReply(e, "none");

/** The state's fields of `conv`: what it sent (its counts by key), what it got (its mirror). */
export async function feedbackField(agent: Pick<Agent, "harness">, conv: any): Promise<Record<string, unknown>> {
  const [doc, got] = await Promise.all([
    agent.harness.snapshot(FeedbackDoc, conv.id, context).catch(() => undefined) as Promise<FeedbackDocState | undefined>,
    agent.harness.snapshot(FeedbackGotDoc, conv.id, context).catch(() => undefined) as Promise<FeedbackGotState | undefined>,
  ]);
  return {
    ...(doc?.items?.length ? { feedback: feedbackCounts(doc) } : {}),
    ...(got?.items && Object.keys(got.items).length ? { feedbackGot: got.items } : {}),
  };
}

/** One feedback as GET shows it (display-masked; no request id or task). */
export function feedbackView(i: FeedbackItem) {
  return {
    id: i.id, at: i.at, key: i.key, ...(i.node ? { node: { id: i.node.id, title: maskAll(i.node.title) } } : {}),
    target: { kind: targetKind(i.target), ...(targetName(i.target) ? { name: targetName(i.target) } : {}), ...("workflow" in i.target ? { run: i.target.workflow } : {}), ...("sessionId" in i.target ? { sessionId: i.target.sessionId } : {}) },
    ...(i.toMain ? { toMain: true } : {}), text: maskAll(i.text), when: i.when, tellParent: i.tellParent, redo: i.redo, ...(i.reopened ? { reopened: true } : {}), state: i.state,
    ...(i.takenAt !== undefined ? { takenAt: i.takenAt } : {}), ...(i.takenAfter ? { takenAfter: i.takenAfter } : {}),
    ...(i.answer ? { answer: { ...i.answer, text: maskAll(i.answer.text) } } : {}), ...(i.why ? { why: maskAll(i.why) } : {}), ...(i.endedAt !== undefined ? { endedAt: i.endedAt } : {}),
  };
}

/** (Stage 12.2e) Who gets it: a session (this one's agent, a child) or a workflow node; `about`: what it is about, as this session's agent is told when sent to it instead. */
type Found = { refuse: [number, unknown] }
  | { target: FeedbackTarget; node?: TodoNode; about: string }
  | { wf: { run: string; node: string; sessionId?: string }; node?: TodoNode; about: string };
/** A run's id from a to-do node's `by.workflow`: the newest run of that name, else the run with that id (src/shared/todo.ts todoOwner). */
const runIdOf = (runs: Record<string, { name?: string }>, name: string): string | undefined => {
  const num = (id: string) => Number(/(\d+)$/.exec(id)?.[1] ?? 0);
  const named = Object.entries(runs).filter(([, r]) => r?.name === name).map(([id]) => id);
  return named.length ? named.reduce((a, b) => (num(b) > num(a) ? b : a)) : Object.hasOwn(runs, name) ? name : undefined;
};

/** The POST's work (the feedback route's, and a workflow run's send verb: src/features/workflows.ts): body checked here. */
export type FeedbackPost = (a: { conv: any; id: string; gone: () => Response; body: unknown }) => Promise<Response>;

export function feedbackPoster({ json, log, agent }: { json: Json; log: Log; agent: Agent }): FeedbackPost {
  const snap = (doc: any, id: unknown): Promise<any> => agent.harness.snapshot(doc, Number(id) as any, context).catch(() => undefined);
  /** A live child of this session by kind and name or session (its record; gone: deleted). */
  const child = async (conv: any, kind: "subagent" | "team", pick: { name: string } | { sessionId: string }): Promise<{ name: string; sessionId: string; workflow?: { run: string; node: string } } | { gone: string; workflow?: { run: string; node: string } } | undefined> => {
    const recs: Record<string, ChildRecord | TeamMember> = kind === "subagent" ? ((await snap(SubagentsDoc, conv.id))?.agents ?? {}) : ((await snap(TeamDoc, conv.id))?.members ?? {});
    const hit = "name" in pick ? (Object.hasOwn(recs, pick.name) ? [pick.name, recs[pick.name]!] as const : undefined) : Object.entries(recs).find(([, r]) => String(r.sessionId) === pick.sessionId);
    if (!hit) return undefined;
    const [name, rec] = hit;
    const w = (rec as ChildRecord).workflow;
    const workflow = w ? { workflow: { run: String(w.run), node: String(w.node) } } : {};
    const m = rec.deletedAt ? undefined : await snap(SessionMeta, rec.sessionId);
    if (!m?.createdAt || m.deletedAt) return { gone: name, ...workflow };
    return { name, sessionId: String(rec.sessionId), ...workflow };
  };
  /** (Stage 12.2e) Workflow node `node` of run `run` (a to-do node `todo` follows it, D614). */
  const wfNode = async (conv: any, run: string, node: string, todo: TodoNode | undefined, main: boolean): Promise<Found> => {
    const r = (await snap(WorkflowDoc, conv.id))?.runs;
    const n = r && Object.hasOwn(r, run) && r[run]?.nodes && Object.hasOwn(r[run].nodes, node) ? r[run].nodes[node] : undefined;
    const about = `workflow ${run} node ${node}${todo ? ` (your to-do step ${todo.id} "${todo.title}")` : ""}`;
    if (!n) return main && todo ? { target: { me: true }, node: todo, about } : { refuse: no(refuse(Refusal, "feedback_no_node", `no node ${node} in workflow ${run} of this session`, { status: 404 })) };
    return { wf: { run, node, ...(n.sessionId ? { sessionId: String(n.sessionId) } : {}) }, ...(todo ? { node: todo } : {}), about };
  };
  /** Who gets feedback on `key` of session `conv` (`main`: sent to this session's agent instead — the key's node or agent must be there, not its owner). */
  const find = async (conv: any, key: string, main: boolean): Promise<Found> => {
    const w = WF_KEY.exec(key);
    if (w) return wfNode(conv, w[1]!, w[2]!, undefined, main);
    const a = AGENT_KEY.exec(key);
    if (a) {
      const kind = a[1] as "subagent" | "team";
      const c = await child(conv, kind, { sessionId: String(Number(a[2])) });
      if (!c) return { refuse: no(refuse(Refusal, "feedback_no_node", "no such agent of this session", { status: 404 })) };
      if (c.workflow) return wfNode(conv, c.workflow.run, c.workflow.node, undefined, main); // (a workflow node's session: that node)
      const about = `${kind === "subagent" ? "subagent" : "team member"} ${"gone" in c ? c.gone : c.name}'s work`;
      if ("gone" in c) return main ? { target: { me: true }, about } : { refuse: no(refuse(Refusal, "feedback_target_gone", `${c.gone} was deleted: send it to this session's agent instead`, { status: 409, params: { name: c.gone } })) };
      return { target: kind === "subagent" ? { subagent: c.name, sessionId: c.sessionId } : { team: c.name, sessionId: c.sessionId }, about };
    }
    const t = TODO_KEY.exec(key);
    if (!t) return { refuse: no(refuse(Refusal, "feedback_bad_key", "key is todo:<node>, agent:<subagent|team>:<session> or wf:<run>:<node>", { status: 400 })) };
    const nodes: TodoNode[] = (await snap(ProgressDoc, conv.id))?.todo?.nodes ?? [];
    const node = nodes.find((n) => n.id === t[1]);
    if (!node) return { refuse: no(refuse(Refusal, "feedback_no_node", "no such step in this session's plan", { status: 404 })) };
    const step = `step ${node.id} "${node.title}"`;
    const by = node.by;
    if (!by || "me" in by) return { target: { me: true }, node, about: `your to-do ${step}` };
    const mainOr = (about: string, r: Refusal): Found => (main ? { target: { me: true }, node, about } : { refuse: no(r) });
    if ("workflow" in by) {
      // (D614) a node handed to a workflow's node follows that node: feedback goes to it
      const about = `your to-do ${step} (handed to workflow ${by.workflow}${by.node ? ` node ${by.node}` : ""})`;
      if (!by.node) return mainOr(about, refuse(Refusal, "feedback_workflow_run", `${step} is handed to a whole workflow, not one node: send it to this session's agent instead`, { status: 409, params: { name: by.workflow } }));
      const run = runIdOf((await snap(WorkflowDoc, conv.id))?.runs ?? {}, by.workflow);
      if (!run) return mainOr(about, refuse(Refusal, "feedback_no_owner", `${by.workflow} has not started: send it to this session's agent instead`, { status: 409, params: { name: by.workflow } }));
      return wfNode(conv, run, by.node, node, main);
    }
    const kind = "subagent" in by ? "subagent" as const : "team" as const;
    const name = "subagent" in by ? by.subagent : by.team;
    const about = `your to-do ${step} (handed to ${kind === "subagent" ? "subagent" : "team member"} ${name})`;
    const c = await child(conv, kind, { name });
    if (!c) return mainOr(about, refuse(Refusal, "feedback_no_owner", `${name} has not started: send it to this session's agent instead`, { status: 409, params: { name } }));
    if ("gone" in c) return mainOr(about, refuse(Refusal, "feedback_target_gone", `${c.gone} was deleted: send it to this session's agent instead`, { status: 409, params: { name: c.gone } }));
    if (c.workflow) return wfNode(conv, c.workflow.run, c.workflow.node, node, main);
    return { target: kind === "subagent" ? { subagent: c.name, sessionId: c.sessionId } : { team: c.name, sessionId: c.sessionId }, node, about };
  };
  const reply = (conv: any, i: FeedbackItem, delivery: string, again?: boolean) => json(202, {
    id: i.id, key: i.key, target: { kind: targetKind(i.target), ...(targetName(i.target) ? { name: targetName(i.target) } : {}), ...("workflow" in i.target ? { run: i.target.workflow } : {}), sessionId: "sessionId" in i.target ? i.target.sessionId : String(conv.id) },
    delivery, ...(i.toMain ? { toMain: true } : {}), ...(i.reopened ? { reopened: true } : {}), ...(again ? { again: true } : {}),
  });

  return async ({ conv, id, gone, body }) => {
    if (!isJsonObject(body)) return json(...no(refuse(Refusal, "feedback_bad_body", "send {key, text, requestId}", { status: 400 })));
    if (typeof body.requestId !== "string" || badRequestId(body.requestId)) return json(...no(refuse(Refusal, "bad_request_id", "requestId is 1-100 characters of text", { status: 400 })));
    if (typeof body.key !== "string" || body.key.length > 80) return json(...no(refuse(Refusal, "feedback_bad_key", "key is todo:<node>, agent:<subagent|team>:<session> or wf:<run>:<node>", { status: 400 })));
    const text = typeof body.text === "string" ? body.text.trim() : "";
    if (!text) return json(...no(refuse(Refusal, "feedback_text_required", "text is required", { status: 400 })));
    if (text.length > FEEDBACK_TEXT) return json(...no(refuse(Refusal, "feedback_too_long", `the feedback is longer than ${FEEDBACK_TEXT} characters`, { status: 400, params: { max: FEEDBACK_TEXT } })));
    const when: FeedbackWhen | undefined = body.when === undefined ? "pause" : body.when === "pause" || body.when === "after" ? body.when : undefined;
    if (!when) return json(...no(refuse(Refusal, "feedback_bad_body", 'when is "pause" or "after"', { status: 400 })));
    if ((body.tellParent !== undefined && typeof body.tellParent !== "boolean") || (body.redo !== undefined && typeof body.redo !== "boolean")) return json(...no(refuse(Refusal, "feedback_bad_body", "tellParent and redo are true or false", { status: 400 })));
    if (body.to !== undefined && body.to !== "owner" && body.to !== "main") return json(...no(refuse(Refusal, "feedback_bad_body", 'to is "owner" or "main"', { status: 400 })));
    const main = body.to === "main";
    const meta = await snap(SessionMeta, conv.id);
    if (!meta?.createdAt || meta.deletedAt) return gone();
    // a retry: the feedback that request made (nothing sent again)
    const before = await snap(FeedbackDoc, conv.id) as FeedbackDocState | undefined;
    const same = before?.items.find((i) => i.requestId === body.requestId);
    if (same) return reply(conv, same, "again", true);
    const tooMany = () => json(...no(refuse(Refusal, "feedback_too_many", `${FEEDBACK_OPEN} feedbacks wait for their answers here: wait for them first`, { status: 409, params: { max: FEEDBACK_OPEN } })));
    if ((before?.items.filter(feedbackOpen).length ?? 0) >= FEEDBACK_OPEN) return tooMany();
    const f = await find(conv, body.key, main);
    if ("refuse" in f) return json(...(f.refuse as [number, unknown]));
    // (D332) a person's: the message goes out under this mark (the client's id in it, so a rerun is the same one)
    const mark = personRequest(`feedback:${body.requestId}`);
    const tellParent = body.tellParent !== false;
    const node = f.node ? { node: { id: f.node.id, title: f.node.title } } : {};
    const ended = f.node?.state === "done" || f.node?.state === "dropped";
    try {
      if ("wf" in f && !main) {
        // (Stage 12.2e) a workflow's node: the op's send under the person's request id (src/workflows.ts PersonSend) — at
        // work its follower steers it in; ended (no node after it used its result) it runs again in its session, a new attempt
        const redo = body.redo !== false;
        if (f.wf.sessionId) await notePersonMessage(f.wf.sessionId);
        const r = await agent.workflows.send(conv, f.wf.run, f.wf.node, {
          ask: { key: body.key, ...node, text, when, tellParent, redo, requestId: body.requestId, mark }, redo,
          steer: async (ask) => {
            const s = await agent.feedback.start(conv, ask);
            if ("gone" in s) throw new SessionGone();
            if ("refuse" in s) return { ok: false, refusal: refuse(Refusal, "feedback_too_many", `${FEEDBACK_OPEN} feedbacks wait for their answers here: wait for them first`, { status: 409, params: { max: FEEDBACK_OPEN } }) };
            return { ok: true, item: s.item, ...(s.again ? { again: true as const } : {}) };
          },
        });
        if (!r.ok) return json(...refusalReply(r.refusal));
        const made = r.made!;
        // (D614) its to-do node, done or dropped, is reopened with it (it is handed: open, following the node again)
        if (made.delivery === "rerun" && !made.again && f.node && ended) await agent.feedback.reopen(conv.id, f.node.id);
        if (!made.again) log(`session ${id}: a person's feedback ${made.id} on ${body.key} (workflow ${f.wf.run} node ${f.wf.node}, ${made.delivery})`);
        const item = ((await snap(FeedbackDoc, conv.id)) as FeedbackDocState | undefined)?.items.find((i) => i.id === made.id);
        if (!item) return gone();
        return reply(conv, item, made.again ? "again" : made.delivery, made.again);
      }
      const target: FeedbackTarget = main || "wf" in f ? { me: true } : f.target;
      // a dropped step takes redo only; sent to this session's agent instead: nothing reopened (it decides)
      const redo = !main && ended ? body.redo !== false : false;
      if (!main && f.node?.state === "dropped" && !redo) return json(...no(refuse(Refusal, "feedback_dropped", "a dropped step takes feedback only to redo it", { status: 409 })));
      // (read before it goes: its own message makes the receiver busy)
      const busy = (await snap(LiveDoc, "sessionId" in target ? target.sessionId : conv.id))?.run !== undefined;
      let reopened = false;
      if (redo && f.node) {
        const to = await agent.feedback.reopen(conv.id, f.node.id);
        if (to === undefined) return gone();
        reopened = to === "doing" || to === "open"; // (one reopened meanwhile, not_ended: sent as it is)
      }
      // a person writes there, as the peek's composer does (the relay count, Ask cards, the MCP gate's mark: src/session-send.ts
      // onPersonMessage); not for an opinion on this session's own ended step: its plan, all done, would be cleared
      if (!("me" in target) || reopened || !ended) await notePersonMessage("sessionId" in target ? target.sessionId : String(conv.id));
      const r = await agent.feedback.start(conv, {
        key: body.key, ...node, target, text, when, tellParent, redo, reopened, requestId: body.requestId, mark,
        ...(main ? { about: f.about } : {}),
      });
      if ("gone" in r) return gone();
      if ("refuse" in r) return tooMany();
      if (r.again) return reply(conv, r.item, "again", true);
      log(`session ${id}: a person's feedback ${r.item.id} on ${r.item.key}${main ? " (to this session's agent)" : ""}`);
      return reply(conv, r.item, !busy ? "now" : when === "after" ? "followUp" : "steer");
    } catch (e) {
      if (e instanceof SessionGone) return gone();
      throw e;
    }
  };
}

export function registerFeedbackRoutes({ sessionRoute, json, log, agent, registerState, refreshState }: FeedbackRouteDeps): void {
  registerState("feedback", { order: 87, hub: true, load: (conv) => feedbackField(agent, conv) });
  onFeedbackChanged((sid) => { void refreshState(sid, "feedback").catch(() => {}); });
  const post = feedbackPoster({ json, log, agent });
  sessionRoute("feedback", {}, async ({ req, url, smallJson, conv, id, gone }) => {
    if (req.method === "GET") {
      const key = url.searchParams.get("key");
      const doc = await agent.harness.snapshot(FeedbackDoc, Number(conv.id) as any, context).catch(() => undefined) as FeedbackDocState | undefined;
      return json(200, { items: (doc?.items ?? []).filter((i) => key === null || i.key === key).map(feedbackView) });
    }
    if (req.method !== "POST") return;
    const { body, error } = await smallJson(FEEDBACK_BODY_MAX);
    if (error) return error;
    return post({ conv, id, gone, body });
  });
}
