// Agent Teams (Stage 3.3g, D97; adapted from pi-pocket (MIT) web/linked-sessions.js): the session state's `team`, read
// safely. A lead's members join its subagents in the header pill, the list and the cards (public/app.d/subagents.js); a
// member's lead and peers make its line under the header; the team message rows: web/features/teams.
const STATUSES = ["working", "idle", "deleted"];
const ID = /^\d{1,15}$/;
const member = (m: any) => ({ name: m.name, id: m.id, status: STATUSES.includes(m.status) ? m.status : "idle" });
const valid = (m: any) => m && typeof m.name === "string" && typeof m.id === "string" && ID.test(m.id);
/** The state's team: {role: "lead"|"member", members, name?, lead?}, or null. */
export function teamOf(state: any) {
  const t = state && state.team;
  if (!t || (t.role !== "lead" && t.role !== "member")) return null;
  const out: any = { role: t.role, members: (Array.isArray(t.members) ? t.members : []).filter(valid).map(member) };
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
export function teamMembers(state: any) {
  const t = teamOf(state);
  if (!t || t.role !== "lead") return [];
  const raw = state.team.members.filter(valid);
  const ref = (m: any) => m && typeof m.provider === "string" && m.provider && typeof m.modelId === "string" && m.modelId ? { provider: m.provider, modelId: m.modelId } : null;
  return t.members.map((m: any, i: any) => ({
    kind: "team", ...m,
    ...(typeof raw[i].asked === "string" && raw[i].asked ? { asked: raw[i].asked } : {}),
    // (Stage 12.5d, D645) an idle member its own background task will wake (the plan's node stays handed off)
    ...(raw[i].waking === true && m.status === "idle" ? { waking: true } : {}),
    ...(ref(raw[i].model) ? { model: ref(raw[i].model) } : {}),
  }));
}
/** A member's line: {kind: "team", sessionId (its lead), name, title (the lead's), gone, peers: [{name, id, status}]}, or null. */
export function teamParent(state: any) {
  const t: any = teamOf(state);
  if (!t || t.role !== "member") return null;
  return { kind: "team", sessionId: t.lead.id, name: t.name, title: t.lead.title, gone: t.lead.gone, peers: t.lead.gone ? [] : t.members.filter((m: any) => m.status !== "deleted") };
}
/** The i18n key of a member's status (an unknown one reads as idle). */
export function teamStatusKey(status: any) { return `team.status.${STATUSES.includes(status) ? status : "idle"}`; }
