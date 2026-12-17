/**
 * A person's message: its route (moved out of src/server.ts in Stage 5.7s15, review R8 S9, unchanged): POST
 * /api/sessions/<id>/messages (its text and attachments, whenBusy steer / followUp / interrupt, PiP's quoted passages,
 * "@<agent>" asks to call a definition, the send gate, a typed template or skill), registered by registerMessageRoutes with
 * src/server.ts sessionRoute where the handler was. fetch()'s own checks of this path (MESSAGES_POST) stay there.
 */
import { imageInput, InputRejected, InterruptNotSent, notePersonMessage, QueueChanging, QueueFull, sendMessage, SendRefused, SessionGone, sessionWorktree, type Agent } from "../agent.ts";
import { ProjectError } from "../projects.ts";
import { ExpansionTooLarge, SkillOff, type expandCommand, type Expanded } from "../prompts.ts";
import { personRequest } from "../mcp/tools.ts";
import { looseRequestId, Refusal, refusalReply, refuse } from "../refusal.ts";
import { UploadError, type Uploads } from "../upload.ts";
import type { registerPipRoutes } from "./pip.ts";
import type { CodedError, Json, Log, SessionRouteFn } from "./route.ts";

export type MessageRouteDeps = {
  sessionRoute: SessionRouteFn; json: Json; log: Log; agent: Agent; codedError: CodedError;
  /** src/server.ts modelGate: the send gate (the model the next message uses must be usable, else its 409). */
  modelGate: (conv: any) => Promise<{ next?: { provider: string; modelId: string }; refuse?: Response }>;
  /** src/server.ts uploadsFor: the session's uploads (the message's attachments, checked and prepared again). */
  uploadsFor: (conv: any) => Promise<Uploads>;
  /** src/server.ts expandFor: a typed template or skill as the text it sends. */
  expandFor: (conv: any, text: string) => Promise<Expanded | undefined>;
  /** src/features/pip.ts registerPipRoutes' about: the quoted passages the owner sends PiP. */
  pipRoutes: Pick<ReturnType<typeof registerPipRoutes>, "about">;
  /** src/features/agent-defs.ts callableDefs: the definitions an "@<agent>" may name in this session (the @ list's; `subagent` / `team`: a subagent spawn / a team start may name it); undefined: gone. */
  callableAgents: (conv: any) => Promise<{ name: string; subagent: boolean; team: boolean }[] | undefined>;
  /** src/server.ts readBody and MAX_REQUEST_BODY: the body read with its cap (passed: importing server.ts would make a value-import cycle). */
  readBody: (req: Request, max: number) => Promise<string | undefined>;
  MAX_REQUEST_BODY: number;
  /** (Stage 6.8j, D365) src/server.ts: the session's worktree is being made (the send waits for it under the session lock). */
  preparing?: (id: string) => boolean;
};

/**
 * An "@<name>" where the composer's @ list opens (web/lib/core-composer.ts mentionAt: the text's start, after white space
 * or an opening bracket), the name as a definition's (src/agent-defs.ts), ending at white space or the end, punctuation
 * before them allowed ("@a, @b."; "@a.md" is not a).
 */
const AT_NAME = /(?:^|[\s([{])@([a-z0-9][a-z0-9-]{0,39})(?=[.,;:!?)\]}]*(?:\s|$))/g;

/**
 * (Stage 12.7a, D658) The line asking the model to call the definitions `text` names with "@<name>" (each once, in the
 * order written; only names in `callable`), or undefined when it names none. (Stage 12.7c, 12.7d) It names only the
 * calls this session can make with each (callableDefs): subagent spawn for those marked `subagent`, team start for those
 * marked `team`. All alike: one way for all; else each group by name.
 */
export function agentAsk(text: string, callable: readonly { name: string; subagent: boolean; team: boolean }[]): string | undefined {
  const names: string[] = [];
  for (const m of text.matchAll(AT_NAME)) if (callable.some((d) => d.name === m[1]) && !names.includes(m[1]!)) names.push(m[1]!);
  if (!names.length) return undefined;
  const of = (n: string) => callable.find((d) => d.name === n)!;
  const both = names.filter((n) => of(n).subagent && of(n).team), sub = names.filter((n) => !of(n).team), team = names.filter((n) => !of(n).subagent);
  const how = both.length === names.length ? "subagent spawn or team start with agent: <name>"
    : sub.length === names.length ? "subagent spawn with agent: <name>"
    : team.length === names.length ? "team start with agent: <name>"
    : !team.length ? `subagent spawn with agent: <name>; team start too for ${both.join(", ")}`
    : [both.length ? `subagent spawn or team start for ${both.join(", ")}` : "", sub.length ? `subagent spawn for ${sub.join(", ")}` : "", `team start for ${team.join(", ")}`].filter(Boolean).join("; ") + "; each with agent: <name>";
  return `The person asks you to call these agent definitions for this message: ${names.join(", ")} (${how}).`;
}

export function registerMessageRoutes({ sessionRoute, json, log, agent, codedError, modelGate, uploadsFor, expandFor, pipRoutes, callableAgents, readBody, MAX_REQUEST_BODY, preparing }: MessageRouteDeps): void {
  sessionRoute("messages", {}, async ({ req, srv, conv, id, gone }) => {
    if (req.method !== "POST") return;
    // (Stage 6.8j) a session whose worktree is being made: the send waits for it (git may take minutes on a large
    // checkout), so no idle timeout (a client cut off at 60 s would send again)
    if (preparing?.(String(conv.id))) srv.timeout(req, 0);
    const raw = await readBody(req, MAX_REQUEST_BODY);
    if (raw === undefined) return json(...refusalReply(refuse(Refusal, "message_too_large", "request too large", { status: 413 }), "none"));
    if (raw.length > 200_000) return json(...refusalReply(refuse(Refusal, "message_too_large", "message too large", { status: 413 }), "none"));
    // (so InputRejected below cannot happen over HTTP: 200 KB is far below the token-scan budget; see agent.ts. A
    // typed template / skill's expansion is capped too: prompts.ts EXPANDED_MAX, 413 message_too_large)
    let body: any;
    try { body = JSON.parse(raw); } catch { return json(...refusalReply(refuse(Refusal, "bad_json_body", "invalid JSON", { status: 400 }), "none")); }
    // attachments: references to files uploaded before (POST /uploads); text may be empty when there are some
    const atts = body?.attachments === undefined ? [] : body.attachments;
    if (!Array.isArray(atts) || atts.length > 10 || !atts.every((a: any) => typeof a?.name === "string" && a.name.length <= 200 && (a.display === undefined || (typeof a.display === "string" && a.display.length <= 1024)) && (a.token === undefined || (typeof a.token === "string" && a.token.length <= 32)))) {
      return json(...refusalReply(refuse(Refusal, Array.isArray(atts) && atts.length > 10 ? "too_many_attachments" : "bad_attachment", atts?.length > 10 ? "at most 10 attachments per message" : "invalid attachments", { status: 400 }), "none"));
    }
    if (typeof body?.text !== "string" || (!body.text.trim() && !atts.length)) return json(...refusalReply(refuse(Refusal, "text_required", "text is required", { status: 400 }), "none"));
    const requestId = looseRequestId(body.requestId);
    // (Stage 6.0g, D332) a person's message: the request id the send carries is marked a person's (the client's id, so a
    // retry is the same submission); the MCP unattended gate and ask take nothing else for a person's (fail closed)
    const mark = personRequest(requestId);
    // What happens when the session is busy (see WhenBusy in agent.ts). The default keeps the old behavior for every
    // existing client (QA, curl); an idle session ignores it. "interrupt" (Stage 3.8b, D145; HTTP only, a person's
    // message; Stage 5.0a, D262: the queue stays): once nothing refuses the message (model gate, uploads, expansion,
    // send gates), a working session's queue leaves with a task that stops the run (as POST /abort: the goal loop ended,
    // "Stopped."), sends the message, then queues the others again; the answer waits for that task (sendMessage's
    // how.interrupt, src/queue-move.ts). A retried requestId stops nothing; 409 interrupt_not_sent: the task sent nothing.
    const whenBusy = body.whenBusy ?? "steer";
    if (whenBusy !== "steer" && whenBusy !== "followUp" && whenBusy !== "interrupt") return json(400, { error: 'whenBusy must be "steer", "followUp" or "interrupt"' });
    const interrupt = whenBusy === "interrupt" ? agent.interrupter : undefined;
    // (Stage 5.0u, #17, D271; 5.6m, D296) about: {session} or {sessions}: the owner sends PiP quoted passages of those sessions (features/pip.ts)
    let about: string | undefined;
    if (body.about !== undefined) {
      const a = await pipRoutes.about(conv, body.about, body.text);
      if ("refuse" in a) return a.refuse;
      about = a.part;
    }
    // (Stage 12.7a, D658; was 3.9l D174's "@<agent> <work>" started at once by the server) every "@<name>" of a
    // definition this session may call (the @ list's), anywhere in the text and any number of them, asks this session's
    // model to call it: the message goes as any other, with one line for the model after the typed text (sendMessage's
    // context, as PiP's quoted passages: the transcript shows what the person wrote). Any other "@word" ("@file") is text.
    if (/(?:^|[\s([{])@[a-z0-9]/.test(body.text)) {
      const ask = agentAsk(body.text, (await callableAgents(conv).catch(() => [])) ?? []);
      if (ask) about = about ? `${about}\n\n${ask}` : ask;
    }
    // No usable model: refused up front (pi-durable would otherwise end the run with "model not available"). The
    // model is the session's own (POST /model) or the default; English messages, the web UI shows the codes in its
    // own language (params.model for model_unavailable, params.provider for needs_sign_in).
    let next: { provider: string; modelId: string } | undefined;
    try {
      const g = await modelGate(conv);
      if (g.refuse) return g.refuse;
      next = g.next;
    } catch (e) {
      if (e instanceof SessionGone) return gone();
      throw e;
    }
    let expanded: ReturnType<typeof expandCommand>;
    try {
      // re-checked and prepared now (exists, plain file, image sniffed again, image parts for a vision model), in
      // the session's project (409 project_unavailable when its folder cannot be used)
      // (a session in its worktree gets absolute paths: relative ones would resolve inside the worktree)
      const prepared = atts.length ? await (await uploadsFor(conv)).forMessage(id, atts, await imageInput(agent, conv, next), !!(await sessionWorktree(agent, conv))) : undefined;
      // a typed prompt template or skill is sent as the text it expands to (expandFor)
      expanded = await expandFor(conv, body.text);
      await notePersonMessage(String(conv.id)); // a person writes (agent.ts onPersonMessage)
      // (Stage 6.0t, D337) the time-gap note may follow it (not an Interrupt's; sendMessage decides: placed at once only)
      const timeGap = interrupt ? undefined : agent.timeGap(String(conv.id));
      const sent = await sendMessage(conv, expanded?.text ?? body.text, { requestId: mark, thinkingLevel: agent.thinkingLevel, whenBusy: interrupt ? "steer" : whenBusy, attachments: prepared, model: next, choose: agent.chooseNext, command: expanded, interrupt, context: about, ...(timeGap ? { timeGap } : {}) });
      return json(202, { ...sent, images: { sent: prepared?.images.length ?? 0, skipped: prepared?.skipped ?? 0 } });
    } catch (e) {
      if (e instanceof UploadError) return json(...refusalReply(e, "none"));
      if (e instanceof ExpansionTooLarge) return json(...refusalReply(e, "none"));
      if (e instanceof SkillOff) return json(...refusalReply(e, "none")); // (Stage 11.1b, D559) /skill: of an off skill: 409 skill_off
      if (e instanceof ProjectError) return codedError(e);
      if (e instanceof InputRejected) { log(`message rejected in session ${conv.id}: ${(expanded?.text ?? body.text).length} chars not fully scannable`); return json(...refusalReply(e, "none")); }
      if (e instanceof QueueFull) return json(...refusalReply(e, "none"));
      if (e instanceof QueueChanging || e instanceof InterruptNotSent) return json(...refusalReply(e, "none"));
      if (e instanceof SendRefused) return json(...refusalReply(e, "none"));
      if (e instanceof SessionGone) return gone();
      throw e;
    }
  });
}
