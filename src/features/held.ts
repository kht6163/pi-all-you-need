/**
 * What a person's Stop held (Stage 5.0d, D263; src/queue-hold.ts, src/held.ts): the session state's `held` and the
 * routes of the bar above the composer. Registered by registerHeldRoutes with src/server.ts sessionRoute.
 *
 * - state `held` (order 71, hub): [{key, mode, text (display-masked, cut at 4000), from, editable}] while some are held.
 * - POST /api/sessions/<id>/held {action: "send"} -> 200 {sent}: the held messages, in their order, as they were queued,
 *   as many as the queue has room for (the rest stay held) (the model gate and the send gates first, as a message's);
 *   409 held_gone (none held), held_queue_full {max} (the queue is full: nothing sent), the gates' codes; 400
 *   bad_held_action.
 * - POST /api/sessions/<id>/held/<key> {mode: "send"} -> 200 {sent: 1}: that one; {mode: "edit"} -> 200 {text,
 *   attachments}: a person's own message back to the composer, out of the held list (409 held_gone, held_not_editable,
 *   held_text_masked: nothing changes).
 * - DELETE /api/sessions/<id>/held/<key> -> 200 {dropped: true}; 409 held_gone.
 * Every change pushes the state to the session's open streams (refreshState "held").
 */
import { sendHeld, SendRefused, SessionGone, type Agent } from "../agent.ts";
import type { Json, Log, SessionRouteFn } from "./route.ts";
import type { RefreshStateFn, RegisterStateFn } from "./state.ts";
import { Refusal, refusalReply, refuse } from "../refusal.ts";

export type HeldRouteDeps = {
  sessionRoute: SessionRouteFn; json: Json; log: Log; agent: Agent;
  registerState: RegisterStateFn; refreshState: RefreshStateFn;
  /** src/server.ts modelGate: no usable model refuses as a message would be refused. */
  modelGate: (conv: any) => Promise<{ refuse?: Response }>;
  maxQueued: number;
};

const KEY = /^[1-9]\d{0,15}$/;

export function registerHeldRoutes({ sessionRoute, json, log, agent, registerState, refreshState, modelGate, maxQueued }: HeldRouteDeps): void {
  registerState("held", {
    order: 71, hub: true,
    load: async (conv) => {
      const held = await agent.held.view(agent.harness, conv.id);
      return held.length ? { held } : {};
    },
  });
  const gone409 = () => json(...refusalReply(refuse(Refusal, "held_gone", "that message is no longer held", { status: 409 }), "none"));
  const send = async (conv: any, id: string, key?: string): Promise<Response> => {
    const g = await modelGate(conv);
    if (g.refuse) return g.refuse;
    let r: Awaited<ReturnType<typeof sendHeld>>;
    try { r = await sendHeld(agent, conv, key); } catch (e) {
      if (e instanceof SendRefused) return json(...refusalReply(e, "none"));
      throw e;
    }
    if (r === "gone") return gone409();
    if (r === "full") return json(...refusalReply(refuse(Refusal, "held_queue_full", `the queue would pass ${maxQueued} messages; wait or withdraw some`, { status: 409, params: { max: maxQueued } }), "none"));
    log(`session ${id}: ${r} held message${r === 1 ? "" : "s"} sent`);
    await refreshState(id, "held");
    return json(200, { sent: r });
  };
  sessionRoute("held", { sub: KEY }, async ({ req, len, smallJson, conv, sub, id, gone }) => {
    if (req.method !== "POST" && req.method !== "DELETE") return;
    if (len > 1024) return json(413, { error: "request too large" });
    try {
      if (req.method === "DELETE") {
        if (sub === undefined) return json(...refusalReply(refuse(Refusal, "bad_held_action", "say which held message", { status: 400 }), "none"));
        if (!(await agent.held.drop(conv, sub))) return gone409();
        log(`session ${id}: a held message dropped`);
        await refreshState(id, "held");
        return json(200, { dropped: true });
      }
      const { body, error } = await smallJson(1024);
      if (error) return error;
      if (sub === undefined) {
        if (body?.action !== "send") return json(...refusalReply(refuse(Refusal, "bad_held_action", 'say {action: "send"}', { status: 400 }), "none"));
        return await send(conv, id);
      }
      if (body?.mode === "send") return await send(conv, id, sub);
      if (body?.mode !== "edit") return json(...refusalReply(refuse(Refusal, "bad_held_action", 'mode must be "send" or "edit"', { status: 400 }), "none"));
      const r = await agent.held.edit(conv, sub);
      if (r === "gone") return gone409();
      if (r === "not_editable") return json(...refusalReply(refuse(Refusal, "held_not_editable", "only your own held messages can be edited", { status: 409 }), "none"));
      if (r === "masked") return json(...refusalReply(refuse(Refusal, "held_text_masked", "the message holds hidden ([REDACTED]) parts; drop it and type it again", { status: 409 }), "none"));
      await refreshState(id, "held");
      return json(200, r);
    } catch (e) {
      if (e instanceof SessionGone) return gone();
      throw e;
    }
  });
}
