/**
 * PiP in the server (Stage 3.3h, D98; src/pip.ts has the tools, the follow and the courier). Registered by
 * registerPipRoutes from src/server.ts (one line after the webhooks'), which hands it the server's own pieces: newSession
 * (POST /api/sessions' body) and stopRun (POST /abort's).
 *
 * - One PiP per server: a real piayn session (meta.pip, projectId "pip", title "PiP" set) made on the first
 *   POST /api/pip/open, its id kept in $PIAYN_HOME/data/pip.json {conversationId} (600). Every later open finds it again
 *   (and puts its agent back to [piayn-pip] if anything changed it); one deleted through the generic route is made anew
 *   by the next open. Everything else the panel does (stream, send, stop, queue, model, compact, reset) goes through the
 *   generic session verbs on its id; project-bound verbs (tree, files, changes, shell, uploads, fork, worktree, branches)
 *   fail closed with 409 project_unavailable (its project does not exist).
 * - GET /api/pip -> 200 {enabled, id?, busy?, endedAt?} (id only when PiP exists; nothing is made).
 * - POST /api/pip/open -> 200 {id, enabled: true}; 409 pip_off while the "pip" switch is off.
 * - The send gate pip_off (409, `until` the switch is on again): while off, nothing starts a run in PiP's conversation
 *   (the panel's messages, its reports, its own schedules: those wait).
 * - State pipCompact (Stage 3.4m, order 84, hub; PiP's session only): {taskId, error} of the newest compaction whose
 *   own summary failed (src/pip-compact.ts), until a later one is written. POST /compact says "failed" for it too.
 * - The tools' server part (PipServer): the session list, reads, new sessions, stop, archive, rename and schedules, with
 *   the same functions the HTTP routes use.
 * - PiP's own uploads (Stage 3.5f, D118): images the owner attaches in the panel. uploadsFor (returned; server.ts's
 *   uploadsFor asks it first) gives PiP's session the generic upload, thumbnail and message routes on its own folder,
 *   $PIAYN_HOME/data/pip/uploads/<PiP's id>/: an Uploads (src/upload.ts) on the file helper pool "pip" (the same bwrap
 *   helpers as a project's, rooted at data/pip alone), images only, a note without paths, 4 a message, the newest
 *   PIP_UPLOADS_KEEP kept; deleting PiP removes its folder.
 * Nothing here imports src/server.ts.
 */
import { existsSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { configure } from "@earendil-works/pi-durable";
import type { ConversationId } from "@earendil-works/pi-durable";
import { addSchedule, archiveSession, cancelSchedule, context, getSession, historyItems, listSessions, mcpCardFor, onSessionDeleted, registerSendGate, renameSession, SendRefused, SessionMeta, sessionSchedules, sessionWorktree, stoppedTasks, TITLE_MAX, type Agent } from "../agent.ts";
import { writeFileAtomic } from "../home.ts";
import { errLine, maskAll, maskClip } from "../mask.ts";
import { ABOUT_MAX, aboutContext, PIP_EXTENSION, PIP_PROJECT, PIP_TITLE, PIP_TOOL_EXT, PIP_UPLOADS_KEEP, type PipServer } from "../pip.ts";
import type { ProjectRunners } from "../project-runner.ts";
import { ProjectError, type ProjectStore } from "../projects.ts";
import { scheduleRequest } from "../schedules.ts";
import { childStatus, SubagentsDoc, type ChildRecord } from "../subagents.ts";
import { MAX_MODEL_IMAGES, Uploads } from "../upload.ts";
import type { ExtensionSettings } from "./extensions.ts";
import type { Json, Log, RouteFn } from "./route.ts";
import type { RefreshStateFn, RegisterStateFn } from "./state.ts";
import { NUM_ID } from "../ids.ts";
import { Refusal, refusalReply, refuse } from "../refusal.ts";

export type PipRouteDeps = {
  route: RouteFn; json: Json; log: Log; agent: Agent;
  /** $PIAYN_HOME/data/pip.json. */
  file: string;
  extensions: Pick<ExtensionSettings, "isEnabled" | "onChange">;
  projects: ProjectStore;
  /** src/server.ts newSession (POST /api/sessions). */
  newSession: (pid: string, o: { worktree?: boolean; baseName?: string }) => Promise<{ conv: any; made?: { worktree: { branch: string } } }>;
  /** src/server.ts stopRun (POST /abort): whether a run was stopped. */
  stopRun: (conv: any, id: string) => Promise<boolean>;
  refreshState: RefreshStateFn;
  registerState: RegisterStateFn;
  /** The server's projects: PiP's uploads use their file helpers (Stage 3.5f; Stage 6.4b: the one pool, ProjectRunners.fs). */
  runners: Pick<ProjectRunners, "fs">;
  /** $PIAYN_HOME/data/pip (Stage 3.5f): PiP's uploads are in its uploads/<PiP's id>/. */
  uploadsDir: string;
};

export function registerPipRoutes({ route, json, log, agent, file, extensions, projects, newSession, stopRun, refreshState, registerState, runners, uploadsDir }: PipRouteDeps): { pipId: () => string | undefined; uploadsFor: (pid: string | undefined) => Uploads | undefined; about: (conv: any, raw: any, text: string) => Promise<{ part: string } | { refuse: Response }> } {
  const pip = agent.pip;
  if (!pip) throw new Error("registerPipRoutes: the agent has no PiP (openAgent pip: true)");
  const enabled = () => extensions.isEnabled(PIP_EXTENSION);
  /** PiP's id (data/pip.json), read once; checked against its meta when used. */
  let pipId: string | undefined;
  try {
    if (existsSync(file)) {
      const v = JSON.parse(readFileSync(file, "utf8"));
      if (typeof v?.conversationId === "string" && NUM_ID.test(v.conversationId)) pipId = v.conversationId;
    }
  } catch (e: any) { log(`PiP: ${file} not read: ${errLine(e)}`); }
  const save = () => writeFileAtomic(file, `${JSON.stringify(pipId ? { conversationId: pipId } : {}, null, 2)}\n`);

  /** PiP's conversation when it exists (a live session whose meta says pip), else undefined. */
  const current = async (): Promise<any> => {
    if (!pipId) return undefined;
    const conv = await getSession(agent, pipId);
    if (!conv) return undefined;
    const meta: any = await agent.harness.snapshot(SessionMeta, conv.id, context).catch(() => undefined);
    return meta?.pip === true ? conv : undefined;
  };
  /** Makes PiP: the conversation, its agent (the default model; only PiP's extension) and its meta in one commit. */
  const create = async (): Promise<string> => {
    const d = agent.defaultFor(undefined);
    const model = d.model ?? agent.model;
    const thinkingLevel = d.thinkingLevel ?? agent.defaultThinking(model);
    const now = Date.now();
    const id: string = await agent.harness.commit(async (tx: any) => {
      const created = await tx.createConversation({ ownership: { kind: "ownerless" } });
      await configure(tx, created.id, { model, thinkingLevel: thinkingLevel as any, extensions: [pip.toolExtension as any] });
      Object.assign(await tx.doc(SessionMeta, created.id), { title: PIP_TITLE, titleSet: true, createdAt: now, updatedAt: now, projectId: PIP_PROJECT, pip: true });
      return String(created.id);
    }, context);
    pipId = id;
    save();
    log(`PiP session ${id} created`);
    return id;
  };
  /** Puts PiP's agent back to its own extension alone (a code mode change or an older server may have changed it). */
  const tune = async (conv: any) => {
    const cur: any = await conv.agent(context).catch(() => undefined);
    const names = (cur?.extensions ?? []).map((e: any) => e?.name);
    if (names.length === 1 && names[0] === PIP_TOOL_EXT) return;
    await conv.configure({ extensions: [pip.toolExtension as any], tools: null, modelTools: null }, context);
    log(`PiP session ${conv.id}: its extensions were set back to ${PIP_TOOL_EXT}`);
  };
  let creating: Promise<string> | undefined;
  /** PiP's id, made on first use (two opens at once make one). */
  const ensure = (): Promise<string> => (creating ??= (async () => {
    try {
      const conv = await current();
      if (conv) { await tune(conv); return String(conv.id); }
      return await create();
    } finally { creating = undefined; }
  })());

  // ---- the switch: off, nothing starts a run in PiP's conversation; the wait ends when it is on again ----
  let waitOn: { p: Promise<void>; resolve: () => void } | undefined;
  const untilOn = (): Promise<void> => {
    if (!waitOn) { let resolve!: () => void; const p = new Promise<void>((r) => { resolve = r; }); waitOn = { p, resolve }; }
    return waitOn.p;
  };
  const endWait = () => { if (waitOn) { waitOn.resolve(); waitOn = undefined; } };
  extensions.onChange((v) => {
    if (v.id !== PIP_EXTENSION) return;
    if (v.on) { endWait(); return; }
    // off: a report batch already in PiP's queue goes back to wait (it would start a turn at PiP's next pause)
    if (pipId !== undefined) {
      const id = pipId;
      void pip.hold(id, context).then((held) => { if (held) log(`PiP session ${id}: its waiting reports are held while it is off`); })
        .catch((e: any) => log(`PiP session ${id}: reports not held: ${errLine(e)}`));
    }
  });
  registerSendGate((cid) => (pipId !== undefined && String(Number(cid)) === pipId && !enabled()
    ? refuse(SendRefused, "pip_off", "PiP is turned off in Settings > Extensions", { status: 409, extra: { until: untilOn() } }) : undefined));
  // PiP deleted through the generic route: the next open makes a new one (its follows and courier end themselves: a
  // courier waiting for the switch is let go, finds the session gone and ends). Its uploads folder goes after the
  // session's lock (an `after` hook: the helper's start and remove never hold up the delete or the abort of its run)
  let removing: string | undefined;
  onSessionDeleted(async (cid) => {
    if (pipId !== undefined && String(Number(cid)) === pipId) {
      pipId = undefined; save(); endWait(); log(`PiP session ${cid} deleted; the next open makes a new one`);
      removing = String(Number(cid));
    }
  });
  onSessionDeleted(async (cid) => {
    if (removing === undefined || String(Number(cid)) !== removing) return;
    removing = undefined;
    await removeUploads(String(Number(cid)));
  }, { after: true });

  // ---- PiP's own uploads (Stage 3.5f, D118): data/pip/uploads/<PiP's id>/, through the server's file helpers (Stage
  // 6.4b, D351: the projects' one pool on this computer; Uploads confines each path to data/pip by real path first; a
  // bwrap helper that bound data/pip alone kept a link swapped in after that check from being followed out of it) ----
  let uploadsHit: { fs: unknown; up: Uploads } | undefined;
  /** PiP's Uploads for a session whose project is PiP's (else undefined: a project's own). ProjectError 409 when data/pip is not a plain folder. */
  const uploadsFor = (pid: string | undefined): Uploads | undefined => {
    if (pid !== PIP_PROJECT) return undefined;
    // made on first use; then, as a project's stored realpath, the folder itself (never a symlink swapped in for it)
    let plain = false;
    try {
      mkdirSync(uploadsDir, { recursive: true, mode: 0o700 });
      plain = realpathSync(uploadsDir) === join(realpathSync(dirname(uploadsDir)), basename(uploadsDir));
    } catch {}
    if (!plain) throw refuse(ProjectError, "project_unavailable", "PiP's uploads folder is not a plain folder", { status: 409, params: { reason: "project_replaced" } });
    const fs = runners.fs;
    if (uploadsHit && uploadsHit.fs === fs) return uploadsHit.up;
    const up = new Uploads({ fs, workspace: uploadsDir, prefix: "uploads", imagesOnly: true, noPaths: true, maxAttachments: MAX_MODEL_IMAGES, keep: PIP_UPLOADS_KEEP, images: agent.images, prep: agent.modelImages, log: (l) => log(l) });
    uploadsHit = { fs, up };
    return up;
  };
  /** A deleted PiP's folder goes (its thumbnails have no session left); a failure is only logged. */
  const removeUploads = async (cid: string) => {
    if (!existsSync(join(uploadsDir, "uploads", cid))) return;
    try {
      if (!(await uploadsFor(PIP_PROJECT)!.removeAll(cid))) log(`PiP session ${cid}: its uploads were not removed`);
    } catch (e: any) { log(`PiP session ${cid}: its uploads were not removed: ${errLine(e)}`); }
  };

  // ---- PiP's own compaction summary (Stage 3.4m, src/pip-compact.ts): state pipCompact {taskId, error} = the newest
  // one that failed (declined: no summary of pi-durable's), until one is written; PiP's session only (others: absent; a
  // deleted PiP's failure is not the next one's) ----
  registerState("pipCompact", {
    order: 84, hub: true,
    load: async (conv) => {
      const l = pipId !== undefined && String(Number(conv?.id)) === pipId ? pip.compactLast() : undefined;
      return l && l.conversationId === pipId ? { pipCompact: { taskId: l.taskId, error: maskClip(l.error, 300) } } : {};
    },
  });
  pip.onCompact(() => { if (pipId !== undefined) void refreshState(pipId, "pipCompact").catch(() => {}); });

  // ---- the tools' server part ----
  const sessionOf = async (id: string) => {
    const conv = await getSession(agent, id);
    if (!conv) throw refuse(Refusal, "no_session", `no session #${id}`, { status: 404 });
    return conv;
  };
  const server: PipServer = {
    list: (o) => listSessions(agent, { archived: o.archived }),
    projects: () => projects.listAll().map((p) => ({ id: p.id, name: maskAll(p.name || basename(p.path) || p.id), available: projects.check(p).available })),
    read: async (id, n) => {
      const conv = await getSession(agent, id);
      if (!conv) return undefined;
      const { items, hasMore } = await historyItems(conv, undefined, n, await stoppedTasks(agent, conv), undefined, await mcpCardFor(agent, conv)); // (Stage 3.7m: an MCP call's card from its start)
      const wt = await sessionWorktree(agent, conv);
      const doc: any = await agent.harness.snapshot(SubagentsDoc, conv.id, context).catch(() => undefined);
      const subagents = [];
      for (const [name, r] of Object.entries((doc?.agents ?? {}) as Record<string, ChildRecord>)) {
        const m: any = await agent.harness.snapshot(SessionMeta, Number(r.sessionId) as any, context).catch(() => undefined);
        const deleted = !m?.createdAt || !!m.deletedAt;
        subagents.push({ name, id: String(r.sessionId), status: childStatus(r, { deleted, busy: !deleted && agent.activity.field(String(r.sessionId)).busy === true }) });
      }
      return { items, hasMore, ...(wt ? { branch: maskAll(wt.branch) } : {}), schedules: (await sessionSchedules(agent, conv)).schedules ?? [], subagents };
    },
    newSession: async (pid, o) => {
      const { conv, made } = await newSession(pid, { ...(o.worktree !== undefined ? { worktree: o.worktree } : {}), ...(o.base !== undefined ? { baseName: o.base } : {}) }); // (Stage 10.3a: base by its short name)
      return { id: String(conv.id), ...(made ? { branch: maskAll(made.worktree.branch) } : {}) };
    },
    // (cut to TITLE_MAX: a longer title would be refused)
    rename: async (id, title) => {
      const t = title.length > TITLE_MAX ? title.slice(0, TITLE_MAX - 1).trimEnd() + "…" : title;
      await renameSession(await sessionOf(id), t, agent);
      return t;
    },
    stop: async (id) => stopRun(await sessionOf(id), id),
    archive: async (id, archived) => { await archiveSession(await sessionOf(id), archived, agent); },
    scheduleAdd: async (id, when, text, compactBefore) => {
      const v = await addSchedule(agent, await sessionOf(id), scheduleRequest({ when, text, ...(compactBefore ? { compactBefore: true } : {}) }, agent.now()));
      await refreshState(id, "schedules").catch(() => {});
      return v;
    },
    scheduleList: async (id) => (await sessionSchedules(agent, await sessionOf(id))).schedules ?? [],
    scheduleCancel: async (id, sid) => {
      const ok = await cancelSchedule(agent, await sessionOf(id), sid);
      if (ok) await refreshState(id, "schedules").catch(() => {});
      return ok;
    },
  };
  pip.attach(server);

  // GET /api/pip, POST /api/pip/open (behind the usual Origin / 415 / auth checks of fetch())
  route("/api/pip", { tree: true }, async ({ req, url }) => {
    if (url.pathname === "/api/pip") {
      if (req.method !== "GET") return json(405, { error: "method not allowed" });
      const conv = await current();
      const id = conv ? String(conv.id) : undefined;
      return json(200, { enabled: enabled(), ...(id ? { id, ...agent.activity.field(id) } : {}) });
    }
    if (url.pathname === "/api/pip/open") {
      if (req.method !== "POST") return json(405, { error: "method not allowed" });
      if (!enabled()) return json(...refusalReply(refuse(Refusal, "pip_off", "PiP is turned off in Settings > Extensions", { status: 409 }), "none"));
      return json(200, { id: await ensure(), enabled: true });
    }
    return json(404, { error: "not found" });
  });
  /**
   * (Stage 5.0u, #17, D271; Stage 5.6m, D296) POST /messages' `about`: the owner sends PiP passages of sessions' answers
   * (quoted at the start of `text`, in order). `{sessions: ["<id>", …]}`: each quote's session, one per quote (1 to
   * ABOUT_MAX, an id may come again); `{session: "<id>"}`: one quote (as before). Only PiP's conversation takes it (400
   * about_not_pip); the shape is exactly one of those, 1-15 digits each, with words to send (400 bad_about); each session
   * lives and is not PiP (404 no_such_session, params.session: the first that is not). Gives the part to send after the
   * text (src/pip.ts aboutContext: per session its number, its title and which quotes are its).
   */
  const about = async (conv: any, raw: any, text: string): Promise<{ part: string } | { refuse: Response }> => {
    const id = (x: unknown): x is string => typeof x === "string" && /^[1-9]\d{0,14}$/.test(x);
    const one = !!raw && typeof raw === "object" && !Array.isArray(raw) && Object.keys(raw).length === 1;
    const ids: string[] | null = !one ? null : "session" in raw ? (id(raw.session) ? [raw.session] : null)
      : Array.isArray(raw.sessions) && raw.sessions.length >= 1 && raw.sessions.length <= ABOUT_MAX && raw.sessions.every(id) ? raw.sessions.slice() : null;
    if (!ids || !text.trim()) return { refuse: json(...refusalReply(refuse(Refusal, "bad_about", `about must be {"session": "<id>"} or {"sessions": ["<id>", …]} (1 to ${ABOUT_MAX}) with a message`, { status: 400 }), "none")) };
    const self: any = await agent.harness.snapshot(SessionMeta, conv.id, context).catch(() => undefined);
    if (self?.pip !== true) return { refuse: json(...refusalReply(refuse(Refusal, "about_not_pip", "only PiP's messages take about", { status: 400 }), "none")) };
    const titles = new Map<string, string>();
    for (const sid of ids) {
      if (titles.has(sid)) continue;
      const m: any = await agent.harness.snapshot(SessionMeta, Number(sid) as ConversationId, context).catch(() => undefined);
      if (!m?.createdAt || m.deletedAt || m.pip) return { refuse: json(...refusalReply(refuse(Refusal, "no_such_session", "no such session", { status: 404, params: { session: sid } }), "none")) };
      titles.set(sid, maskAll(String(m.title ?? "")));
    }
    return { part: aboutContext(ids, titles) };
  };
  return { pipId: () => pipId, uploadsFor, about };
}
