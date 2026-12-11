/**
 * The session's queue route (Stage 2.2b's withdraw, 3.8c's move, 4.1g's edit; moved out of src/server.ts in Stage
 * 5.7s9, review R8 S9, unchanged): DELETE / POST /api/sessions/<id>/queue[/<submission id>], registered by
 * registerQueueRoutes with src/server.ts sessionRoute where the handler was.
 */
import { editQueued, SessionGone, withdrawQueued, type Agent } from "../agent.ts";
import { Refusal, refusalReply, refuse } from "../refusal.ts";
import { ID_SUB, type Json, type Log, type SessionRouteFn } from "./route.ts";

export type QueueRouteDeps = { sessionRoute: SessionRouteFn; json: Json; log: Log; agent: Agent };

export function registerQueueRoutes({ sessionRoute, json, log, agent }: QueueRouteDeps): void {
  // Withdraw queued messages: one (/queue/<submission id>) or all (/queue) -> {withdrawn: n}; 0 for one id means it
  // was already placed or withdrawn (not an error). DELETE is state-changing, so the global checks in fetch() apply
  // (Origin required, application/json content-type, else 403/415). No body is read; anything over 1 KB is refused.
  // Move one (Stage 3.8c, D146): POST /queue/<submission id> {mode: "steer" | "followUp" | "interrupt"} -> 200
  // {moved: true}; 409 queue_already_sent (placed, withdrawn, a write), queue_changing (the queue kept changing while it
  // was read), queue_not_movable (a report batch as an Interrupt); 400 bad_queue_move. Interrupt: the message and the
  // other queued ones leave the queue in one commit with a task that stops the run, sends it and queues the others again
  // (src/queue-move.ts). Only steer / followUp items move, as only those can be withdrawn.
  // Edit (Stage 4.1g, D195): POST /queue/<submission id> {mode: "edit"} -> 200 {text, attachments: [{name, display, size,
  // mime, image}]}: the message leaves the queue (as a withdraw) and its words and files come back for the composer, in
  // one commit (agent.ts editQueued); 409 queue_already_sent, queue_not_editable (a report batch, another entry kind,
  // another session's file), queue_text_masked (its words hold a part the display masks: nothing withdrawn).
  sessionRoute("queue", { sub: ID_SUB }, async ({ req, len, smallJson, conv, sub, id, gone }) => {
    if (req.method === "POST") {
      if (len > 1024) return json(413, { error: "request too large" });
      const sid = Number(sub);
      if (sub === undefined || !Number.isSafeInteger(sid) || sid <= 0) return json(...refusalReply(refuse(Refusal, "bad_queue_move", "say which queued message to move", { status: 400 }), "none"));
      const { body, error } = await smallJson(1024);
      if (error) return error;
      const mode = body?.mode;
      if (mode === "edit") {
        let r: Awaited<ReturnType<typeof editQueued>>;
        try { r = await editQueued(conv, sid); } catch (e) { if (e instanceof SessionGone) return gone(); throw e; }
        if (r === "gone") return json(...refusalReply(refuse(Refusal, "queue_already_sent", "that message has already gone to the agent", { status: 409 }), "none"));
        if (r === "not_editable") return json(...refusalReply(refuse(Refusal, "queue_not_editable", "only your own queued messages can be edited", { status: 409 }), "none"));
        if (r === "masked") return json(...refusalReply(refuse(Refusal, "queue_text_masked", "the message holds hidden ([REDACTED]) parts; cancel it and type it again", { status: 409 }), "none"));
        return json(200, r);
      }
      if (mode !== "steer" && mode !== "followUp" && mode !== "interrupt") return json(...refusalReply(refuse(Refusal, "bad_queue_move", 'mode must be "steer", "followUp", "interrupt" or "edit"', { status: 400 }), "none"));
      let r: Awaited<ReturnType<Agent["moveQueued"]>>;
      try { r = await agent.moveQueued(conv, sid, mode); } catch (e) { if (e instanceof SessionGone) return gone(); throw e; }
      if (r === "gone") return json(...refusalReply(refuse(Refusal, "queue_already_sent", "that message has already gone to the agent", { status: 409 }), "none"));
      if (r === "changing") return json(...refusalReply(refuse(Refusal, "queue_changing", "the queue keeps changing; try again", { status: 409 }), "none"));
      if (r === "not_movable") return json(...refusalReply(refuse(Refusal, "queue_not_movable", "reports cannot be sent as an Interrupt", { status: 409 }), "none"));
      if (mode === "interrupt") log(`session ${id} queued message ${sid} sent as an Interrupt`);
      return json(200, { moved: true });
    }
    if (req.method !== "DELETE") return;
    if (len > 1024) return json(413, { error: "request too large" });
    let sid: number | undefined;
    if (sub !== undefined) {
      sid = Number(sub);
      if (!Number.isSafeInteger(sid) || sid <= 0) return json(404, { error: "no such queued message" });
    }
    return json(200, { withdrawn: await withdrawQueued(conv, sid) });
  });
}
