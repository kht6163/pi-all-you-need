"use strict";
// Settings > Memory (Stage 3.1b; pi-pocket's Memory sheet): a project's notes, from GET /api/memory/<project>
// (src/features/memory.ts). The agent's proposals wait for the owner (approve / edit / reject); approved notes go into
// the project's sessions' system prompt. The tab (before general), its error codes, and the helpers
// public/app.d/memory.js renders with.
(function (root) {
  const api = root.PiaynLib;
  const t = (key, params) => (root.PiaynI18n ? root.PiaynI18n.t(key, params) : key);
  api.registerSettingsTab("memory");
  api.registerErrors({
    bad_memory: "err.bad_memory", memory_too_long: "err.memory_too_long", no_such_memory: "err.no_such_memory",
    too_many_memories: "err.too_many_memories", too_many_proposals: "err.too_many_proposals", memory_exists: "err.memory_exists",
  });

  const MEMORY_DEFAULT_LIMITS = { text: 300, approved: 40, pending: 20 };
  /** One note from the server (a malformed one is null). */
  function memoryNote(n) {
    if (!n || !Number.isSafeInteger(n.id) || n.id <= 0 || typeof n.text !== "string" || (n.status !== "pending" && n.status !== "approved")) return null;
    return {
      id: n.id, text: n.text, status: n.status, by: n.by === "user" ? "user" : "agent",
      createdAt: Number(n.createdAt) || 0, updatedAt: Number(n.updatedAt) || 0,
      session: typeof n.session === "string" && /^\d{1,15}$/.test(n.session) ? n.session : "",
    };
  }
  /**
   * A project's notes as the tab shows them: {projectId, enabled, limits, pending: [...], approved: [...]} (each oldest
   * first, as the server sends them). A body without notes gives empty lists.
   */
  function memoryView(body) {
    const notes = body && Array.isArray(body.notes) ? body.notes.map(memoryNote).filter(Boolean) : [];
    const l = body && body.limits && typeof body.limits === "object" ? body.limits : {};
    const limits = {};
    for (const k of Object.keys(MEMORY_DEFAULT_LIMITS)) limits[k] = Number.isSafeInteger(l[k]) && l[k] > 0 ? l[k] : MEMORY_DEFAULT_LIMITS[k];
    return {
      projectId: body && typeof body.projectId === "string" ? body.projectId : "",
      enabled: !(body && body.enabled === false), limits,
      pending: notes.filter((n) => n.status === "pending"), approved: notes.filter((n) => n.status === "approved"),
    };
  }
  /** The session state's memory field ({projectId, pending, approved}) as the header pill needs it; null: no pill. */
  function memoryChip(state) {
    const m = state && state.memory;
    if (!m || typeof m.projectId !== "string" || !(Number(m.pending) > 0)) return null;
    return { projectId: m.projectId, pending: Number(m.pending) };
  }
  /** The project chooser's line: its name and, when proposals wait, how many. */
  const memoryProjectText = (name, pending) => (pending > 0 ? t("mem.projectPending", { name, count: pending }) : name);
  /** Who wrote a note and when (`when`: the date as the page formats it). */
  const memoryNoteMeta = (n, when) => t(n.by === "user" ? "mem.byUser" : "mem.byAgent", { when });
  /**
   * The project the tab opens on: the one asked for (the pill, a project's menu), else the open session's, else the
   * one shown last, else the first with proposals waiting, else the first. Only ids in `projects` count.
   */
  function memoryPick(ids, { want, session, last, counts } = {}) {
    const has = (id) => typeof id === "string" && ids.includes(id);
    if (has(want)) return want;
    if (has(session)) return session;
    if (has(last)) return last;
    const waiting = ids.find((id) => counts && counts[id] && counts[id].pending > 0);
    return waiting || ids[0] || "";
  }
  Object.assign(api, { memoryView, memoryChip, memoryProjectText, memoryNoteMeta, memoryPick });
})(typeof window !== "undefined" ? window : globalThis);
