"use strict";
// Subagents (Stage 3.2h; adapted from pi-pocket (MIT) web/ subagent views): the session state's children and parent
// link, read safely, and how a status or a report reads. The cards, the list and the parent link: public/app.d/subagents.js.
(function (root) {
  const api = root.PiaynLib;
  const STATUSES = ["working", "idle", "failed", "stopped", "deleted"];
  const REPORTS = ["answered", "failed", "stopped", "stalled"]; // ("stalled": the stall watch's word, Stage 5.0j)
  /**
   * The open session's children from its state (`subagents`), each {name, id, status, asked?, error?, model?, toolset?};
   * [] when none. model (Stage 3.4s): {provider, modelId} of a child on another model than the session's; toolset
   * (Stage 3.4v): "read-only" for a child spawned so (any other value is left out).
   */
  function subagentList(state) {
    const list = state && Array.isArray(state.subagents) ? state.subagents : [];
    const ref = (m) => m && typeof m.provider === "string" && m.provider && typeof m.modelId === "string" && m.modelId ? { provider: m.provider, modelId: m.modelId } : null;
    return list.filter((s) => s && typeof s.name === "string" && typeof s.id === "string" && /^\d{1,15}$/.test(s.id)).map((s) => ({
      name: s.name, id: s.id, status: STATUSES.includes(s.status) ? s.status : "idle",
      ...(typeof s.asked === "string" && s.asked ? { asked: s.asked } : {}),
      ...(typeof s.error === "string" && s.error ? { error: s.error } : {}),
      ...(ref(s.model) ? { model: ref(s.model) } : {}),
      ...(s.toolset === "read-only" ? { toolset: "read-only" } : {}),
    }));
  }
  /** The i18n key of a child's status (an unknown one reads as idle). */
  function subagentStatusKey(status) { return `sa.status.${STATUSES.includes(status) ? status : "idle"}`; }
  /** The i18n key of one report's outcome. */
  function subagentReportKey(status) { return `sa.reportStatus.${REPORTS.includes(status) ? status : "answered"}`; }
  /** The header pill's numbers: how many children are not deleted and how many work; null when none. */
  function subagentCounts(list) {
    const live = (list || []).filter((s) => s.status !== "deleted");
    return live.length ? { count: live.length, working: live.filter((s) => s.status === "working").length } : null;
  }
  /**
   * A child's link to its parent from its state (`subagentOf`): {sessionId, name, title (the parent's), ownTitle (its
   * own: its name until a rename), gone, toolset? ("read-only", Stage 3.4v)}, or null.
   */
  function subagentParent(state) {
    const p = state && state.subagentOf;
    if (!p || typeof p.sessionId !== "string" || !/^\d{1,15}$/.test(p.sessionId)) return null;
    return { sessionId: p.sessionId, name: String(p.name || ""), title: String(p.title || ""), ownTitle: String(p.ownTitle || ""), gone: p.gone === true, ...(p.toolset === "read-only" ? { toolset: "read-only" } : {}) };
  }
  // Remove worktree while subagents of the session work in it (src/server.ts worktree route)
  api.registerErrors({ subagents_in_worktree: "err.subagents_in_worktree" });
  Object.assign(api, { subagentList, subagentStatusKey, subagentReportKey, subagentCounts, subagentParent });
})(typeof window !== "undefined" ? window : globalThis);
