/**
 * A person's feedback on the Work map in the server (Stage 12.2d, D623; src/feedback.ts): its route, its state field.
 *
 * POST /api/sessions/<parent>/feedback {key, text, requestId, when?, tellParent?, redo?} — a person's only (a browser's
 * request: no tool or MCP server reaches it; its message is marked a person's, D332). `key`: todo:<node> (the node's
 * owner gets it: this session's agent, its subagent or team member by name), agent:<subagent|team>:<session> (a
 * child's card), wf:… (a workflow node: refused feedback_workflow_later until track D2). `text`: 1-FEEDBACK_TEXT
 * characters. `requestId`: the client's (a retry answers the feedback it made, sends nothing again). `when`: "pause"
 * (default: a steer, after its current tool call) or "after" (a followUp: after its current work); an idle receiver
 * starts a new run in its session at once. `tellParent` (default true): a child's answer is told to this session too.
 * `redo` (default true for a done or dropped node): the node is reopened (src/todo.ts reopenTodo: mine doing, a handed
 * one open) before the message goes; false on a done node: an opinion only; a dropped node takes redo only.
 * 202 {id, key, target: {kind, name?, sessionId}, delivery: "steer" | "followUp" | "now", reopened?, again?}.
 * Plan mode does not stop it (a person's message to a child, as the peek's composer sends; the agent's message action
 * is what plan mode refuses). A read-only child takes it as it is (it still changes nothing).
 *
 * GET /api/sessions/<parent>/feedback[?key=<key>]: {items: [...]} (oldest first, display-masked; no request ids).
 *
 * State (order 87, hub): {feedback: {[key]: {open, answered, failed?}}} — absent when the session has none.
 */
import { LiveDoc } from "@earendil-works/pi-durable";
import { context, notePersonMessage, SessionGone, SessionMeta, type Agent } from "../agent.ts";
import { FEEDBACK_TEXT, FeedbackDoc, feedbackCounts, feedbackOpen, FEEDBACK_OPEN, onFeedbackChanged, targetKind, targetName, type FeedbackDocState, type FeedbackItem, type FeedbackTarget, type FeedbackWhen } from "../feedback.ts";
import { maskAll } from "../mask.ts";
import { personRequest } from "../mcp/tools.ts";
import { ProgressDoc } from "../progress.ts";
import { badRequestId, isJsonObject, refuse, Refusal, refusalReply } from "../refusal.ts";
import { SubagentsDoc, type ChildRecord } from "../subagents.ts";
import { TeamDoc, type TeamMember } from "../teams.ts";
import type { TodoNode } from "../shared/todo.ts";
import type { Json, Log, SessionRouteFn } from "./route.ts";
import type { RefreshStateFn, RegisterStateFn } from "./state.ts";

export type FeedbackRouteDeps = { sessionRoute: SessionRouteFn; json: Json; log: Log; agent: Agent; registerState: RegisterStateFn; refreshState: RefreshStateFn };

/** The key forms. */
const TODO_KEY = /^todo:([a-z0-9][a-z0-9-]{0,29})$/;
const AGENT_KEY = /^agent:(subagent|team):(\d{1,12})$/;
const WF_KEY = /^wf:/;
/** The body's cap: FEEDBACK_TEXT characters, each up to a 6-byte JSON escape, and the rest. */
const BODY_MAX = FEEDBACK_TEXT * 6 + 2048;

const no = (e: Refusal) => refusalReply(e, "none");

/** The state's field of `conv`. */
export async function feedbackField(agent: Pick<Agent, "harness">, conv: any): Promise<Record<string, unknown>> {
  const doc = await agent.harness.snapshot(FeedbackDoc, conv.id, context).catch(() => undefined) as FeedbackDocState | undefined;
  if (!doc?.items?.length) return {};
  return { feedback: feedbackCounts(doc) };
}

/** One feedback as GET shows it (display-masked; no request id or task). */
export function feedbackView(i: FeedbackItem) {
  return {
    id: i.id, at: i.at, key: i.key, ...(i.node ? { node: { id: i.node.id, title: maskAll(i.node.title) } } : {}),
    target: { kind: targetKind(i.target), ...(targetName(i.target) ? { name: targetName(i.target) } : {}), ...("sessionId" in i.target ? { sessionId: i.target.sessionId } : {}) },
    text: maskAll(i.text), when: i.when, tellParent: i.tellParent, redo: i.redo, ...(i.reopened ? { reopened: true } : {}), state: i.state,
    ...(i.takenAt !== undefined ? { takenAt: i.takenAt } : {}), ...(i.takenAfter ? { takenAfter: i.takenAfter } : {}),
    ...(i.answer ? { answer: { ...i.answer, text: maskAll(i.answer.text) } } : {}), ...(i.why ? { why: maskAll(i.why) } : {}), ...(i.endedAt !== undefined ? { endedAt: i.endedAt } : {}),
  };
}

type Found = { target: FeedbackTarget; node?: TodoNode } | { refuse: [number, unknown] };

export function registerFeedbackRoutes({ sessionRoute, json, log, agent, registerState, refreshState }: FeedbackRouteDeps): void {
  registerState("feedback", { order: 87, hub: true, load: (conv) => feedbackField(agent, conv) });
  onFeedbackChanged((pid) => { void refreshState(pid, "feedback").catch(() => {}); });
  const snap = (doc: any, id: unknown): Promise<any> => agent.harness.snapshot(doc, Number(id) as any, context).catch(() => undefined);
  /** A live child of this session by kind and name or session (its record; gone: deleted). */
  const child = async (conv: any, kind: "subagent" | "team", pick: { name: string } | { sessionId: string }): Promise<{ name: string; sessionId: string; workflow: boolean } | { gone: string } | undefined> => {
    const recs: Record<string, ChildRecord | TeamMember> = kind === "subagent" ? ((await snap(SubagentsDoc, conv.id))?.agents ?? {}) : ((await snap(TeamDoc, conv.id))?.members ?? {});
    const hit = "name" in pick ? (Object.hasOwn(recs, pick.name) ? [pick.name, recs[pick.name]!] as const : undefined) : Object.entries(recs).find(([, r]) => String(r.sessionId) === pick.sessionId);
    if (!hit) return undefined;
    const [name, rec] = hit;
    const m = rec.deletedAt ? undefined : await snap(SessionMeta, rec.sessionId);
    if (!m?.createdAt || m.deletedAt) return { gone: name };
    return { name, sessionId: String(rec.sessionId), workflow: !!(rec as ChildRecord).workflow };
  };
  /** Who gets feedback on `key` of session `conv`. */
  const find = async (conv: any, key: string): Promise<Found> => {
    if (WF_KEY.test(key)) return { refuse: no(refuse(Refusal, "feedback_workflow_later", "feedback on a workflow's node is not here yet: send it to this session's agent", { status: 409 })) };
    const a = AGENT_KEY.exec(key);
    if (a) {
      const kind = a[1] as "subagent" | "team";
      const c = await child(conv, kind, { sessionId: String(Number(a[2])) });
      if (!c) return { refuse: no(refuse(Refusal, "feedback_no_node", "no such agent of this session", { status: 404 })) };
      if ("gone" in c) return { refuse: no(refuse(Refusal, "feedback_target_gone", `${c.gone} was deleted: send it to this session's agent instead`, { status: 409, params: { name: c.gone } })) };
      if (c.workflow) return { refuse: no(refuse(Refusal, "feedback_workflow_later", "feedback on a workflow's node is not here yet: send it to this session's agent", { status: 409 })) };
      return { target: kind === "subagent" ? { subagent: c.name, sessionId: c.sessionId } : { team: c.name, sessionId: c.sessionId } };
    }
    const t = TODO_KEY.exec(key);
    if (!t) return { refuse: no(refuse(Refusal, "feedback_bad_key", "key is todo:<node>, agent:<subagent|team>:<session> or wf:<run>:<node>", { status: 400 })) };
    const nodes: TodoNode[] = (await snap(ProgressDoc, conv.id))?.todo?.nodes ?? [];
    const node = nodes.find((n) => n.id === t[1]);
    if (!node) return { refuse: no(refuse(Refusal, "feedback_no_node", "no such step in this session's plan", { status: 404 })) };
    const by = node.by;
    if (!by || "me" in by) return { target: { me: true }, node };
    if ("workflow" in by) return { refuse: no(refuse(Refusal, "feedback_workflow_later", "feedback on a workflow's node is not here yet: send it to this session's agent", { status: 409 })) };
    const kind = "subagent" in by ? "subagent" as const : "team" as const;
    const name = "subagent" in by ? by.subagent : by.team;
    const c = await child(conv, kind, { name });
    if (!c) return { refuse: no(refuse(Refusal, "feedback_no_owner", `${name} has not started: send it to this session's agent instead`, { status: 409, params: { name } })) };
    if ("gone" in c) return { refuse: no(refuse(Refusal, "feedback_target_gone", `${c.gone} was deleted: send it to this session's agent instead`, { status: 409, params: { name: c.gone } })) };
    if (c.workflow) return { refuse: no(refuse(Refusal, "feedback_workflow_later", "feedback on a workflow's node is not here yet: send it to this session's agent", { status: 409 })) };
    return { target: kind === "subagent" ? { subagent: c.name, sessionId: c.sessionId } : { team: c.name, sessionId: c.sessionId }, node };
  };
  const reply = (conv: any, i: FeedbackItem, delivery: string, again?: boolean) => json(202, {
    id: i.id, key: i.key, target: { kind: targetKind(i.target), ...(targetName(i.target) ? { name: targetName(i.target) } : {}), sessionId: "sessionId" in i.target ? i.target.sessionId : String(conv.id) },
    delivery, ...(i.reopened ? { reopened: true } : {}), ...(again ? { again: true } : {}),
  });

  sessionRoute("feedback", {}, async ({ req, url, smallJson, conv, id, gone }) => {
    if (req.method === "GET") {
      const key = url.searchParams.get("key");
      const doc = await snap(FeedbackDoc, conv.id) as FeedbackDocState | undefined;
      return json(200, { items: (doc?.items ?? []).filter((i) => key === null || i.key === key).map(feedbackView) });
    }
    if (req.method !== "POST") return;
    const { body, error } = await smallJson(BODY_MAX);
    if (error) return error;
    if (!isJsonObject(body)) return json(...no(refuse(Refusal, "feedback_bad_body", "send {key, text, requestId}", { status: 400 })));
    if (typeof body.requestId !== "string" || badRequestId(body.requestId)) return json(...no(refuse(Refusal, "bad_request_id", "requestId is 1-100 characters of text", { status: 400 })));
    if (typeof body.key !== "string" || body.key.length > 80) return json(...no(refuse(Refusal, "feedback_bad_key", "key is todo:<node>, agent:<subagent|team>:<session> or wf:<run>:<node>", { status: 400 })));
    const text = typeof body.text === "string" ? body.text.trim() : "";
    if (!text) return json(...no(refuse(Refusal, "feedback_text_required", "text is required", { status: 400 })));
    if (text.length > FEEDBACK_TEXT) return json(...no(refuse(Refusal, "feedback_too_long", `the feedback is longer than ${FEEDBACK_TEXT} characters`, { status: 400, params: { max: FEEDBACK_TEXT } })));
    const when: FeedbackWhen | undefined = body.when === undefined ? "pause" : body.when === "pause" || body.when === "after" ? body.when : undefined;
    if (!when) return json(...no(refuse(Refusal, "feedback_bad_body", 'when is "pause" or "after"', { status: 400 })));
    if ((body.tellParent !== undefined && typeof body.tellParent !== "boolean") || (body.redo !== undefined && typeof body.redo !== "boolean")) return json(...no(refuse(Refusal, "feedback_bad_body", "tellParent and redo are true or false", { status: 400 })));
    const meta = await snap(SessionMeta, conv.id);
    if (!meta?.createdAt || meta.deletedAt) return gone();
    // a retry: the feedback that request made (nothing sent again)
    const before = await snap(FeedbackDoc, conv.id) as FeedbackDocState | undefined;
    const same = before?.items.find((i) => i.requestId === body.requestId);
    if (same) return reply(conv, same, "again", true);
    if ((before?.items.filter(feedbackOpen).length ?? 0) >= FEEDBACK_OPEN) return json(...no(refuse(Refusal, "feedback_too_many", `${FEEDBACK_OPEN} feedbacks wait for their answers here: wait for them first`, { status: 409, params: { max: FEEDBACK_OPEN } })));
    const f = await find(conv, body.key);
    if ("refuse" in f) return json(...(f.refuse as [number, unknown]));
    const ended = f.node?.state === "done" || f.node?.state === "dropped";
    const redo = ended ? body.redo !== false : false;
    if (f.node?.state === "dropped" && !redo) return json(...no(refuse(Refusal, "feedback_dropped", "a dropped step takes feedback only to redo it", { status: 409 })));
    // (read before it goes: its own message makes the receiver busy)
    const busy = (await snap(LiveDoc, "sessionId" in f.target ? f.target.sessionId : conv.id))?.run !== undefined;
    try {
      let reopened = false;
      if (redo && f.node) {
        const to = await agent.feedback.reopen(conv.id, f.node.id);
        if (to === undefined) return gone();
        reopened = to === "doing" || to === "open"; // (one reopened meanwhile, not_ended: sent as it is)
      }
      // a person writes there, as the peek's composer does (the relay count, Ask cards, the MCP gate's mark: src/session-send.ts
      // onPersonMessage); not for an opinion on this session's own ended step: its plan, all done, would be cleared
      const already = before?.items.some((i) => i.requestId === body.requestId);
      if (!already && (!("me" in f.target) || reopened || !ended)) await notePersonMessage("sessionId" in f.target ? f.target.sessionId : String(conv.id));
      const r = await agent.feedback.start(conv, {
        key: body.key, ...(f.node ? { node: { id: f.node.id, title: f.node.title } } : {}), target: f.target, text, when,
        tellParent: body.tellParent !== false, redo, reopened, requestId: body.requestId,
        // (D332) a person's: the message goes out under this mark (the client's id in it, so a rerun is the same one)
        mark: personRequest(`feedback:${body.requestId}`),
      });
      if ("gone" in r) return gone();
      if ("refuse" in r) return json(...no(refuse(Refusal, "feedback_too_many", `${FEEDBACK_OPEN} feedbacks wait for their answers here: wait for them first`, { status: 409, params: { max: FEEDBACK_OPEN } })));
      if (r.again) return reply(conv, r.item, "again", true);
      log(`session ${id}: a person's feedback ${r.item.id} on ${r.item.key}`);
      return reply(conv, r.item, !busy ? "now" : when === "after" ? "followUp" : "steer");
    } catch (e) {
      if (e instanceof SessionGone) return gone();
      throw e;
    }
  });
}
