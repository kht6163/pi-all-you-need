/**
 * Project memory's routes and session state (Stage 3.1b, src/memory.ts; pi-pocket's Memory sheet). Settings > Memory
 * (public/app.d/memory.js) lists a project's notes, approves / edits / rejects the agent's proposals and adds, edits
 * and deletes the owner's own notes through /api/memory (registered with src/server.ts route). The session state carries
 * the counts of the session's project (`memory`, a hub contributor: the header's pill shows the proposals that wait); a
 * change pushes every open session's state again (refreshStateAll: a project's notes concern all its sessions).
 * Removing a project removes its notes (ProjectStore.onRemoved); at startup the files of projects that are gone go.
 * Nothing here imports src/server.ts.
 */
import { maskDeep } from "../mask.ts";
import { MEMORY_LIMITS, MemoryRefused, type MemoryStore, type NoteView } from "../memory.ts";
import { PROJECT_ID, type ProjectStore } from "../projects.ts";
import type { Json, Log, RouteFn } from "./route.ts";
import type { RegisterStateFn } from "./state.ts";

export type MemoryRouteDeps = {
  route: RouteFn; json: Json; log: Log;
  store: MemoryStore;
  projects: Pick<ProjectStore, "get" | "list" | "knownIds" | "onRemoved" | "unreadable">;
  /** The "memory" switch (Settings > Extensions): shown in the tab; the routes work either way. */
  enabled: () => boolean;
  /** A session's project id (src/agent.ts sessionProject; "" when none). */
  sessionProject: (conv: any) => Promise<string>;
  registerState: RegisterStateFn;
  /** Loads `key` again for every open session's stream and pushes the ones that changed (src/server.ts). */
  refreshStateAll: (key: string) => Promise<void>;
};

/** The note's id as a trailing segment (as ID_SUB). */
const NOTE_SUB = /^\d{1,15}$/;

export function registerMemoryRoutes({ route, json, log, store, projects, enabled, sessionProject, registerState, refreshStateAll }: MemoryRouteDeps): { changed: (pid: string) => void } {
  // /state and the SSE state (Stage 3.0w order 80): {memory: {projectId, pending, approved}} while the session's project
  // has notes (none: the key is absent, as before memory).
  registerState("memory", {
    order: 80, hub: true,
    load: async (conv) => {
      const pid = await sessionProject(conv).catch(() => "");
      if (!PROJECT_ID.test(pid)) return {};
      const c = store.counts(pid);
      return c.pending || c.approved ? { memory: { projectId: pid, ...c } } : {};
    },
  });
  const changed = (_pid: string) => { void refreshStateAll("memory").catch(() => {}); };
  // a removed project's notes go with it; at startup, those of projects removed meanwhile (never while the list is
  // unreadable; an entry the list skips for a bad path keeps its notes: knownIds has every id projects.json holds)
  projects.onRemoved((pid) => { store.removeProject(pid); log(`project ${pid}: its memory notes were removed`); });
  if (!projects.unreadable) {
    const gone = store.sweep(new Set(projects.knownIds()));
    if (gone.length) log(`memory: removed the notes of ${gone.length} project(s) that are gone`);
  }

  const refused = (e: unknown): Response => {
    if (e instanceof MemoryRefused) return json(e.status, { error: e.message, code: e.code, ...(e.params ? { params: e.params } : {}) });
    throw e;
  };
  const project = (pid: string) => {
    if (!PROJECT_ID.test(pid) || !projects.get(pid)) throw new MemoryRefused("no such project", "no_such_project", 404);
    return pid;
  };
  const answer = (pid: string, extra: Record<string, unknown> = {}) => maskDeep({ ok: true, ...extra, projectId: pid, enabled: enabled(), limits: MEMORY_LIMITS, notes: store.list(pid) });

  // Settings > Memory (Stage 3.1b). Note texts are never logged (only project and note ids).
  // - GET /api/memory -> 200 {enabled, limits, projects: [{id, pending, approved}]} (every listed project, list order).
  // - GET /api/memory/<project> -> 200 {projectId, enabled, limits {text, approved, pending}, notes: [{id, text, status
  //   "pending" | "approved", by "agent" | "user", createdAt, updatedAt?, session?}]} (oldest first).
  // - POST /api/memory/<project> {text} -> 201 {ok, note, ...}: the owner's note, approved at once (a waiting proposal's
  //   text: that proposal approved, 200).
  // - POST /api/memory/<project>/<id> {action: "approve", text?} (text: the owner's edit) | {action: "edit", text} ->
  //   200 {ok, note, ...}.
  // - DELETE /api/memory/<project>/<id> -> 200 {ok, note, ...} (a proposal rejected, or a note deleted).
  // 400 bad_memory / memory_too_long {max}, 404 no_such_project / no_such_memory, 409 too_many_memories {max} /
  // memory_exists (add, approve or edit to the text another note has). Every change pushes the open sessions' memory state.
  route("/api/memory", { tree: true }, async ({ req, url, smallJson }) => {
    const parts = url.pathname.split("/").slice(3); // after "", "api", "memory"
    const method = req.method;
    try {
      if (parts.length === 0) {
        if (method !== "GET") return json(405, { error: "method not allowed" });
        return json(200, { enabled: enabled(), limits: MEMORY_LIMITS, projects: projects.list().map((p) => ({ id: p.id, ...store.counts(p.id) })) });
      }
      if (parts.length > 2 || (parts.length === 2 && !NOTE_SUB.test(parts[1]!))) return json(404, { error: "not found" });
      const pid = project(parts[0]!);
      if (parts.length === 1) {
        if (method === "GET") return json(200, answer(pid));
        if (method !== "POST") return json(405, { error: "method not allowed" });
        const { body, error } = await smallJson(4096);
        if (error) return error;
        if (!body || typeof body !== "object" || Array.isArray(body)) return json(400, { error: "send {text}", code: "bad_memory" });
        const { approvedPending, ...note } = store.add(pid, body.text);
        log(`project ${pid}: memory note ${note.id} ${approvedPending ? "approved (the owner added its text)" : "added by the owner"}`);
        changed(pid);
        return json(approvedPending ? 200 : 201, answer(pid, { note }));
      }
      const id = Number(parts[1]);
      if (method === "DELETE") {
        const note = store.remove(pid, id);
        log(`project ${pid}: memory note ${note.id} ${note.status === "pending" ? "rejected" : "deleted"}`);
        changed(pid);
        return json(200, answer(pid, { note }));
      }
      if (method !== "POST") return json(405, { error: "method not allowed" });
      const { body, error } = await smallJson(4096);
      if (error) return error;
      if (!body || typeof body !== "object" || Array.isArray(body) || (body.action !== "approve" && body.action !== "edit") || (body.action === "edit" && body.text === undefined)) {
        return json(400, { error: 'send {action: "approve", text?} or {action: "edit", text}', code: "bad_memory" });
      }
      let note: NoteView;
      if (body.action === "approve") {
        note = store.approve(pid, id, body.text);
        log(`project ${pid}: memory note ${note.id} approved${body.text !== undefined ? " (edited)" : ""}`);
      } else {
        note = store.edit(pid, id, body.text);
        log(`project ${pid}: memory note ${note.id} edited`);
      }
      changed(pid);
      return json(200, answer(pid, { note }));
    } catch (e) {
      return refused(e);
    }
  });
  return { changed };
}
