/**
 * Fork and resend: their routes (Stage 2.3e, 2.3f; moved out of src/server.ts in Stage 5.7s14, review R8 S9,
 * unchanged): POST /api/sessions/<id>/fork and /resend, and the new session's making (branchOff, in the project
 * store's exclusive section, with its own worktree on request) and undoing (undoFork), registered by
 * registerForkRoutes with src/server.ts sessionRoute where the handlers were. The sessions themselves are src/fork.ts
 * (agent.ts exports it).
 */
import { attachWorktree, branchSession, checkModelChoice, checkSendable, context, deleteSession, deleteSessionLocked, forkPoint, ForkRefused, forkSession, imageInput, InputRejected, resendFork, resendPoint, resendText, sendMessage, SessionGone, sessionProject, sessionWorktree, withSessionLock, worktreeField, type Agent, type ProviderChecks } from "../agent.ts";
import type { Backends, ProjectBackend } from "../backend.ts";
import { maskAll, maskDeep } from "../mask.ts";
import { personRequest } from "../mcp/tools.ts";
import type { Project, ProjectStore } from "../projects.ts";
import { ExpansionTooLarge, SkillOff, type Expanded } from "../prompts.ts";
import { badRequestId, refusalBody } from "../refusal.ts";
import { UploadError, type Uploads } from "../upload.ts";
import { fullWorktreeSettings } from "../worktree-settings.ts";
import { copyPlan, nameBranch, setupChoice, setupEnv } from "../worktree-finish.ts";
import { runSetupCommand } from "./shell.ts";
import { checkWorktreeSupport, createWorktree, discardWorktree, newClaim, releaseClaim, WorktreeError, type WorktreeCheck } from "../worktrees.ts";
import type { CodedError, Json, Log, SessionCtx, SessionRouteFn } from "./route.ts";

type Made = Awaited<ReturnType<typeof createWorktree>>;

export type ForkRouteDeps = {
  sessionRoute: SessionRouteFn; json: Json; log: Log; agent: Agent; codedError: CodedError;
  /** src/server.ts modelGate: the send gate (the model the next message uses must be usable, else its 409). */
  modelGate: (conv: any) => Promise<{ next?: { provider: string; modelId: string }; refuse?: Response }>;
  projects: Pick<ProjectStore, "resolveChecked" | "exclusive" | "touch">; backends: Pick<Backends, "get">;
  /** src/server.ts quietBackend: a backend for what a failed worktree make left (Stage 6.9a; undefined: not now). */
  quietBackend: (p: Project) => ProjectBackend | undefined;
  /** The provider directory (src/registry.ts ProviderDirectory): a resend's own model is checked as POST /model does. */
  directory: ProviderChecks;
  /** src/server.ts expandFor: a typed template or skill as the text it sends (an edited resend's "/name ..."). */
  expandFor: (conv: any, text: string) => Promise<Expanded | undefined>;
  /** src/server.ts uploadsFor: a session's uploads (a resend's attachments, read again from the session that sent them). */
  uploadsFor: (conv: any) => Promise<Uploads>;
  /** src/server.ts closeStreamsOf: an undone fork's open streams end. */
  closeStreamsOf: (id: string) => void;
  /** src/server.ts MAX_REQUEST_BODY: a resend's body cap, as a message's. */
  MAX_REQUEST_BODY: number;
};

export function registerForkRoutes({ sessionRoute, json, log, agent, codedError, modelGate, projects, backends, quietBackend, directory, expandFor, uploadsFor, closeStreamsOf, MAX_REQUEST_BODY }: ForkRouteDeps): void {
  // A new session branched off this one (POST /fork, /resend): made by `make` inside the project store's exclusive
  // section (the project checked as for a new session: 409 project_unavailable), with worktree: its own git worktree
  // made from this session's folder (its worktree while that folder exists, else the root), with the same lock,
  // checks (before anything exists: 400 worktree_unavailable) and undo (the session deleted) as POST /api/sessions.
  // (Stage 10.3f) `setupAsked`: the request's setup (true / false over the project's setup command; none without a
  // worktree: 400 bad_worktree {reason: not_worktree}), checked before anything exists (src/worktree-finish.ts setupChoice).
  const branchOff = async ({ req, srv, conv, id }: SessionCtx, pid: string, worktree: boolean, make: (p: Project) => Promise<any>, setupAsked?: unknown): Promise<{ forked: any; made?: Made }> => {
    if (!worktree && setupAsked !== undefined) throw new WorktreeError(400, "bad_worktree", "setup goes with a worktree", { reason: "not_worktree" });
    const srcWt = await sessionWorktree(agent, conv);
    // (Stage 3.9b3: checked by the project's backend, async, as its folder may be on an SSH host)
    const fromCwd = async (p: Project) => {
      const ok = !!srcWt && srcWt.path.startsWith(p.path + "/") && (await backends.get(p).pathKind(srcWt.path, { follow: true })) === "dir";
      return ok ? srcWt!.path : p.path;
    };
    // (Stage 6.9b) the check made once, as for a new session (src/server.ts newSession): createWorktree takes it
    let checked: WorktreeCheck | undefined, setup: ReturnType<typeof setupChoice>;
    if (worktree) {
      srv.timeout(req, 0); // as POST /api/sessions: git and the copy may take minutes
      const p = projects.resolveChecked(pid);
      setup = setupChoice(fullWorktreeSettings(p.worktree), setupAsked);
      checked = await checkWorktreeSupport(backends.get(p), p.path);
    }
    const { forked, attached } = await projects.exclusive(async () => {
      const p = projects.resolveChecked(pid);
      const c = await make(p);
      projects.touch(p.id);
      const fid = String(c.id);
      const attached = !worktree ? undefined : withSessionLock(fid, async (): Promise<Made> => {
        let made: Made | undefined;
        // (Stage 6.9a, D368) the make's claim (in memory: a fork's make is awaited; what one that fails left goes now)
        const claim = newClaim();
        try {
          // (Stage 10.3b) the plan: the source folder's HEAD and changes (as always), the project's ignored-file copy
          // from that folder (a source worktree's copies as they are there), the project's branch prefix
          const set = fullWorktreeSettings(p.worktree), copy = copyPlan(set);
          made = await createWorktree(backends.get(p), p.path, fid, await fromCwd(p), { checked, claim, ...(copy ? { plan: { base: { kind: "head" }, carry: true, copy } } : {}), dropWith: () => quietBackend(p), dropped: (t) => { if (t) log(`session ${fid}: what its worktree make left: ${t}`); } });
          await attachWorktree(c, { ...made.worktree, ...(made.copiedFiles?.length ? { copied: made.copiedFiles } : {}) }, made.skipped.length);
          void releaseClaim(backends.get(p), p.path, fid, made.worktree).catch(() => {});
          await nameBranch(backends.get(p), p.path, c, made, set, undefined, log);
          // (Stage 10.3f; design 02 §6) the project's setup command, as for a new session: under the lock (a resend's
          // message waits for it), its outcome its entry's, never the fork's
          if (setup) {
            const d = await runSetupCommand(c, setup.command, setup.timeoutS * 1000, setupEnv(p.path, made, fid));
            made = { ...made, setup: { status: d.status, code: d.code } };
          }
          return made;
        } catch (e: any) {
          const m = made;
          if (m) await discardWorktree(backends.get(p), p.path, m.worktree).then(() => releaseClaim(backends.get(p), p.path, fid, m.worktree)).catch(() => {});
          await deleteSessionLocked(c, { trash: false }).catch(() => {});
          log(`session ${fid} (fork of ${id}): no worktree (${maskAll(String(e?.message ?? e))}); the session was deleted`);
          if (e instanceof WorktreeError) throw e;
          throw new WorktreeError(500, "worktree_failed", String(e?.message ?? e));
        }
      });
      attached?.catch(() => {}); // awaited below
      return { forked: c, attached };
    });
    return { forked, ...(attached ? { made: await attached } : {}) };
  };
  /** Undo a branch this request made (its send failed): the session deleted, its worktree and branch discarded. */
  const undoFork = async (id: string, c: any, pid: string, made?: Made) => {
    await deleteSession(c, { trash: false }).catch(() => {}); // (Stage 9.5g1: never in the trash)
    closeStreamsOf(String(c.id));
    if (made) {
      try { const p = projects.resolveChecked(pid); await discardWorktree(backends.get(p), p.path, made.worktree); }
      catch (e: any) { log(`session ${c.id}: its worktree ${maskAll(made.worktree.path)} was not removed: ${maskAll(String(e?.message ?? e))}`); }
    }
    log(`session ${c.id} (resend of ${id}): the send failed; the session was deleted`);
  };
  /** The worktree part of a branch's answer: {worktree: {branch}, skipped?}, masked; nothing without a worktree. */
  const madeJson = (made?: Made) => made ? { worktree: { branch: maskAll(made.worktree.branch) }, ...(made.skipped.length ? { skipped: maskDeep(made.skipped.slice(0, 50)) } : {}), ...(made.setup ? { setup: made.setup } : {}) } : {};
  // Fork from an answer (Stage 2.3e; agent.ts forkSession): {entryId, worktree?} -> a new session of the same project
  // whose history is this one's through that entry, titled "<title> (fork)", meta.forkedFrom. entryId: one of this
  // session's stored answers that called no tools (400 bad_entry, 404 no_such_entry, 400 not_forkable). The project
  // and worktree: branchOff (Stage 10.3f: setup?, its setup command on / off). -> 201 {id, projectId, forkedFrom,
  // worktree?, skipped?, setup?}.
  sessionRoute("fork", {}, async (ctx) => {
    const { req, smallJson, conv, id, gone } = ctx;
    if (req.method !== "POST") return;
    const { body, error } = await smallJson(1024);
    if (error) return error;
    const obj = body && typeof body === "object" && !Array.isArray(body) ? body : {};
    if (obj.worktree !== undefined && typeof obj.worktree !== "boolean") return json(400, { error: "worktree must be true or false", code: "bad_worktree" });
    const entryId = typeof obj.entryId === "number" ? obj.entryId : NaN;
    try {
      await forkPoint(conv, entryId);
      const pid = await sessionProject(agent, conv);
      if (!pid) return json(400, { error: "this session belongs to no project", code: "project_required" });
      const { forked, made } = await branchOff(ctx, pid, !!obj.worktree, (p) => forkSession(agent, conv, entryId, p), obj.setup);
      const fid = String(forked.id), forkedFrom = { sessionId: id, entryId };
      log(`session ${fid} forked from session ${id} at entry ${entryId}${made ? `, in a worktree on branch ${maskAll(made.worktree.branch)}` : ""}`);
      return json(201, { id: fid, projectId: pid, forkedFrom, ...madeJson(made) });
    } catch (e) {
      if (e instanceof ForkRefused) return json(e.status, refusalBody(e, "none"));
      if (e instanceof SessionGone) return gone();
      return codedError(e);
    }
  });
  // Send a message again in a new session (Stage 2.3f; agent.ts resendPoint / branchSession; adapted from pi-pocket
  // (MIT) commands.ts resend): {entryId, text?, model?, worktree?, requestId?}. entryId: one of this session's user
  // messages, or an answer (Retry on its error / cut-off note: the newest user message before it); 400 bad_entry,
  // 404 no_such_entry, 400 not_resendable. The new session forks just before that message (none of the history when
  // it was the first) and is sent it: edited (text; unchanged or absent: as stored, with its attachments, 400
  // text_masked / text_required / bad_text), to this session's model or to `model` ({provider, modelId,
  // thinkingLevel?}, checked like POST /model: the fork's own model; the level defaults to this session's, clamped).
  // Everything is checked before the fork exists: the text (sendMessage's scan, 400 input_unscannable), the model
  // (the send gate's codes, as POST /messages), the attachments (re-read from the uploads folder of the session that
  // sent them); a send refused after all deletes the fork it made (undoFork). This session is not changed (only its
  // meta's resends). requestId (1-100 chars): a repeated request finds the fork made for it and sends nothing twice
  // (the send carries the same requestId; overlapping repeats are serialised) -> 200 instead of 201. Title
  // "<title> (edit)" / "(retry)". A typed template / skill (Stage 2.5e): sent again with its command (the stored
  // expansion) unless edited; an edited "/name ..." is expanded again in this session's folder (expandFor; 413
  // message_too_large), so the fork shows the command too.
  // -> 201 {id, projectId, forkedFrom, edited, model?, worktree?, skipped?, images: {sent, skipped}}.
  sessionRoute("resend", {}, async (ctx) => {
    const { req, smallJson, conv, id, gone } = ctx;
    if (req.method !== "POST") return;
    const { body, error } = await smallJson(MAX_REQUEST_BODY);
    if (error) return error;
    const obj = body && typeof body === "object" && !Array.isArray(body) ? body : {};
    if (obj.worktree !== undefined && typeof obj.worktree !== "boolean") return json(400, { error: "worktree must be true or false", code: "bad_worktree" });
    if (typeof obj.text === "string" && obj.text.length > 200_000) return json(413, { error: "message too large", code: "message_too_large" });
    if (badRequestId(obj.requestId)) return json(400, { error: "invalid requestId", code: "bad_request_id" });
    if (obj.model !== undefined && (obj.model === null || typeof obj.model !== "object" || Array.isArray(obj.model))) return json(400, { error: "that model is not available; reload the list", code: "unknown_model" });
    const entryId = typeof obj.entryId === "number" ? obj.entryId : NaN;
    const requestId: string | undefined = obj.requestId;
    try {
      const point = await resendPoint(conv, entryId);
      const { text, edited, command } = resendText(point, obj.text);
      const expanded: Expanded | undefined = command ? { ...command, text } : edited ? await expandFor(conv, text) : undefined;
      if (expanded) checkSendable(expanded.text); // (as resendText for the text: before the fork exists)
      const pid = await sessionProject(agent, conv);
      if (!pid) return json(400, { error: "this session belongs to no project", code: "project_required" });
      // the model: the one asked for (the fork's own), else this session's next (the send gate, as POST /messages)
      let own: { ref: { provider: string; modelId: string }; thinkingLevel: string } | undefined, next: { provider: string; modelId: string } | undefined;
      if (obj.model) {
        const level = obj.model.thinkingLevel ?? (await conv.agent(context))?.thinkingLevel;
        own = await checkModelChoice(agent, { ...obj.model, thinkingLevel: typeof level === "string" ? level : undefined }, directory);
        next = own.ref;
      } else {
        const g = await modelGate(conv);
        if (g.refuse) return g.refuse;
        next = g.next;
      }
      // a repeated request: its fork, which gets the same send again (pi-durable keeps one submission per requestId).
      // The lookup and the fork's creating commit (which records the requestId) run under one lock per source and
      // requestId: a repeat that overlaps the first (a double submit, a client retrying while the worktree is made)
      // waits for it and finds its fork, instead of making a second one.
      const fork = async () => {
        const again = requestId !== undefined ? await resendFork(agent, conv, requestId) : undefined;
        const absolute = again ? !!(await sessionWorktree(agent, again)) : !!obj.worktree;
        const prepared = point.attachments.length ? await (await uploadsFor(conv)).forMessage(point.owner ?? id, point.attachments, await imageInput(agent, conv, next), absolute) : undefined;
        if (again) return { again, forked: again, prepared };
        const suffix = edited ? " (edit)" : " (retry)";
        const b = await branchOff(ctx, pid, !!obj.worktree, (p) => branchSession(agent, conv, point.at, p, { suffix, ...(own ? { model: own } : {}), ...(requestId !== undefined ? { requestId } : {}) }), obj.setup);
        return { ...b, prepared };
      };
      const { again, forked, made, prepared } = requestId !== undefined ? await withSessionLock(`resend:${id}:${requestId}`, fork) : await fork();
      const fid = String(forked.id);
      // the fork has its own model (own) or the source's choice: chooseNext picks under the lock, as POST /messages.
      // A send refused after all (the checks above make that rare): a fork this request made goes again (no empty
      // "(edit)" session left behind; the source's resends keep its id, which then finds no live session).
      // (Stage 6.0g, D332) a person's message: its request id marked so (a repeat carries the same mark)
      try {
        await sendMessage(forked, expanded?.text ?? text, { requestId: personRequest(requestId), thinkingLevel: agent.thinkingLevel, whenBusy: "steer", attachments: prepared, model: own ? undefined : next, choose: agent.chooseNext, command: expanded });
      } catch (e) {
        if (!again) await undoFork(id, forked, pid, made);
        throw e;
      }
      const forkedFrom = { sessionId: id, entryId: point.at ?? 0 };
      log(`session ${fid} ${again ? "(again) " : ""}resends message ${point.entryId} of session ${id}${edited ? " (edited)" : ""}${own ? ` to ${own.ref.provider}/${own.ref.modelId}` : ""}${made ? `, in a worktree on branch ${maskAll(made.worktree.branch)}` : ""}`);
      const wt = again ? worktreeField({ worktree: await sessionWorktree(agent, again) }) : madeJson(made);
      return json(again ? 200 : 201, maskDeep({
        id: fid, projectId: pid, forkedFrom, edited, ...(own ? { model: own.ref } : {}), ...wt,
        images: { sent: prepared?.images.length ?? 0, skipped: prepared?.skipped ?? 0 },
      }));
    } catch (e) {
      if (e instanceof ForkRefused) return json(e.status, refusalBody(e, "none"));
      if (e instanceof UploadError) return json(e.status, refusalBody(e, "none"));
      if (e instanceof ExpansionTooLarge) return json(413, { error: e.message, code: e.code });
      if (e instanceof SkillOff) return json(e.status, refusalBody(e, "none")); // (Stage 11.1b) an edited /skill: of an off skill
      if (e instanceof InputRejected) return json(400, { error: e.message, code: e.code });
      if (e instanceof SessionGone) return gone();
      return codedError(e);
    }
  });
}
