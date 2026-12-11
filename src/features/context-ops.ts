/**
 * The session's context by hand: its routes (Stage 2.2d; moved out of src/server.ts in Stage 5.7s10, review R8 S9,
 * unchanged): POST /api/sessions/<id>/compact, /reset, GET / POST /instructions, registered by registerContextOpsRoutes
 * with src/server.ts sessionRoute where the handler was. The work itself is src/context-ops.ts (agent.ts exports it).
 */
import { compactOutcome, compactSession, ContextRefused, resetSession, SessionGone, sessionInstructions, setSessionInstructions, type Agent } from "../agent.ts";
import { isJsonObject, OBJECT_REQUIRED, Refusal, refusalReply, refuse } from "../refusal.ts";
import type { Json, Log, SessionRouteFn } from "./route.ts";

export type ContextOpsRouteDeps = {
  sessionRoute: SessionRouteFn; json: Json; log: Log; agent: Agent;
  /** src/server.ts modelGate: a compaction is a model request, refused as a message would be without a usable model. */
  modelGate: (conv: any) => Promise<{ refuse?: Response }>;
};

export function registerContextOpsRoutes({ sessionRoute, json, log, agent, modelGate }: ContextOpsRouteDeps): void {
  // The session's context by hand (agent.ts compactSession / resetSession / setSessionInstructions; pi-pocket's
  // compact, reset, setInstructions). POST bodies: the size caps are in bytes, generous over the character limits
  // (a CJK character is 3 bytes, a JSON escape up to 6). Refusals are {error, code, params?} (ContextRefused).
  // - compact {instructions?}: the send gate first (a summary is a model request); waits up to 2.5 s for the
  //   outcome -> 200 {outcome: done|nothing|failed|aborted, error?}, else 202 {outcome: "started"} (the state's
  //   compacting / compactionFailure follow it). `task` on every outcome (Stage 3.5p): the compaction's task id,
  //   compactionFailure.taskId when it fails. 409 compacting while one runs.
  // - reset {handoff?}: a new context, with the handoff as its first message. While busy: at the next boundary.
  // - instructions: GET -> {text, masked} (display-masked; masked: parts are hidden, see setSessionInstructions);
  //   POST {text} -> {ok, text} ("" clears them). 400 instructions_masked: an edit kept hidden parts.
  sessionRoute(["compact", "reset", "instructions"], {}, async ({ req, smallJson, conv, id, verb, gone }) => {
    if (!((verb === "compact" || verb === "reset") && req.method === "POST" || verb === "instructions" && (req.method === "GET" || req.method === "POST"))) return;
    try {
      if (verb === "instructions" && req.method === "GET") return json(200, await sessionInstructions(conv));
      const { body, error } = await smallJson(verb === "reset" ? 128 * 1024 : 64 * 1024);
      if (error) return error;
      if (!isJsonObject(body)) return json(...refusalReply(refuse(Refusal, "bad_text", OBJECT_REQUIRED, { status: 400 }), "none"));
      if (verb === "instructions") {
        const text = await setSessionInstructions(conv, body.text);
        log(`session ${id} instructions ${text ? `set (${text.length} chars)` : "cleared"}`);
        return json(200, { ok: true, text });
      }
      if (verb === "reset") {
        await resetSession(conv, body.handoff);
        log(`session ${id} new context${typeof body.handoff === "string" && body.handoff.trim() ? " with a handoff note" : ""}`);
        return json(200, { ok: true });
      }
      const g = await modelGate(conv);
      if (g.refuse) return g.refuse;
      const task = await compactSession(agent, conv, body.instructions);
      log(`session ${id} compaction started (task ${task})`);
      const r = await compactOutcome(agent, task);
      return json(r.outcome === "started" ? 202 : 200, { ok: true, ...r, task });
    } catch (e) {
      if (e instanceof ContextRefused) return json(...refusalReply(e, "none"));
      if (e instanceof SessionGone) return gone();
      throw e;
    }
  });
}
