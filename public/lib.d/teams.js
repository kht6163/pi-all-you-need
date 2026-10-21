"use strict";
// Agent Teams (Stage 3.3g, D97; adapted from pi-pocket (MIT) web/linked-sessions.js): the session state's `team`, read
// safely. A lead's members join its subagents in the header pill, the list and the cards (public/app.d/subagents.js); a
// member's lead and peers make its line under the header; the relay bar and the team message cards: public/app.d/teams.js.
(function (root) {
  const api = root.PiaynLib;
  const STATUSES = ["working", "idle", "deleted"];
  const ID = /^\d{1,15}$/;
  const member = (m) => ({ name: m.name, id: m.id, status: STATUSES.includes(m.status) ? m.status : "idle" });
  const valid = (m) => m && typeof m.name === "string" && typeof m.id === "string" && ID.test(m.id);
  /** The state's team: {role: "lead"|"member", members, relay: {sent, max, paused}, name?, lead?}, or null. */
  function teamOf(state) {
    const t = state && state.team;
    if (!t || (t.role !== "lead" && t.role !== "member")) return null;
    const r = t.relay || {};
    const max = Number(r.max) > 0 ? Number(r.max) : 20;
    const sent = Math.max(0, Math.min(Number(r.sent) || 0, max));
    const out = { role: t.role, members: (Array.isArray(t.members) ? t.members : []).filter(valid).map(member), relay: { sent, max, paused: r.paused === true } };
    if (t.role === "member") {
      const l = t.lead || {};
      if (typeof l.id !== "string" || !ID.test(l.id)) return null;
      out.name = String(t.name || "");
      out.lead = { id: l.id, title: String(l.title || ""), gone: l.gone === true };
    }
    return out;
  }
  /**
   * A lead's members as the open session's linked sessions (kind "team"), each {kind, name, id, status, asked?, model?};
   * [] for a member or a session with no team. model (Stage 3.4t): {provider, modelId} of a member on another model than
   * the lead's (its card and list row show it as a subagent's, public/app.d/subagents.js saModelChip).
   */
  function teamMembers(state) {
    const t = teamOf(state);
    if (!t || t.role !== "lead") return [];
    const raw = state.team.members.filter(valid);
    const ref = (m) => m && typeof m.provider === "string" && m.provider && typeof m.modelId === "string" && m.modelId ? { provider: m.provider, modelId: m.modelId } : null;
    return t.members.map((m, i) => ({
      kind: "team", ...m,
      ...(typeof raw[i].asked === "string" && raw[i].asked ? { asked: raw[i].asked } : {}),
      ...(ref(raw[i].model) ? { model: ref(raw[i].model) } : {}),
    }));
  }
  /** A member's line: {kind: "team", sessionId (its lead), name, title (the lead's), gone, peers: [{name, id, status}]}, or null. */
  function teamParent(state) {
    const t = teamOf(state);
    if (!t || t.role !== "member") return null;
    return { kind: "team", sessionId: t.lead.id, name: t.name, title: t.lead.title, gone: t.lead.gone, peers: t.lead.gone ? [] : t.members.filter((m) => m.status !== "deleted") };
  }
  /** The relay count while the team is paused ({sent, max}), else null. */
  function teamPaused(state) {
    const t = teamOf(state);
    return t && t.relay.paused && !(t.lead && t.lead.gone) ? { sent: t.relay.sent, max: t.relay.max } : null;
  }
  /** The i18n key of a member's status (an unknown one reads as idle). */
  function teamStatusKey(status) { return `team.status.${STATUSES.includes(status) ? status : "idle"}`; }
  Object.assign(api, { teamOf, teamMembers, teamParent, teamPaused, teamStatusKey });
})(typeof window !== "undefined" ? window : globalThis);
