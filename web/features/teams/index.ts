// Teams (Stage 8.6j; was app.d/teams.js, Stage 3.3g, D97; 3.4w, D113; adapted from pi-pocket (MIT)
// web/linked-sessions.js and transcript.js): the team's own parts. The start cards, the area and a member's line under
// the header are web/features/subagents' (linked sessions). Here: the team message item (./Team.tsx TeamMessage, an
// item view), the paused bar (#tm-bar, made before #notice, drawn by TeamBar), Continue (teamResume, provided for the
// subagents' list), the sidebar's marks (slot sessionRow 12) and a lead's delete confirmation (hook deleteConfirm 12,
// ./marks.tsx). A member of the open session's team that no list holds brings the list again, once per id (state 192).
import { hook, mountComponentNow, provide } from "../../core/bridge.ts";
import { legacy, pageLib } from "../../core/globals.ts";
import { registerItemView } from "../../core/item-views.ts";
import { onState } from "../../core/lifecycle.ts";
import { contribute } from "../../core/slots.ts";
import { pageStores } from "../../core/stores.ts";
import { deleteConfirm, TeamMark } from "./marks.tsx";
import { TeamBar, TeamMessage, teamResume } from "./Team.tsx";

type Team = { members: { id: string; status: string }[]; lead?: { id: string; gone?: boolean } | null };

registerItemView("team-message", TeamMessage, { row: (n) => { n.className = "tm-msg"; n.dataset.from = "team"; } });
contribute("sessionRow", { order: 12, Component: TeamMark, id: "team" });
provide("teamResume", (b?: HTMLButtonElement | null) => teamResume(b));

/**
 * Members are listed like any session, but a member that started and finished at once was never seen working (the
 * sessions event that brings an unknown session's row): a member of the open session's team that no list holds brings
 * the list again, once per id.
 */
const listed = new Set<string>();
export function listMembers(state: unknown): void {
  const tm = pageStores().session.getState().sid ? (pageLib().teamOf as (s: unknown) => Team | null)(state) : null;
  if (!tm) return;
  const known = new Set(((legacy().knownSessions as (() => { id: string }[]) | undefined)?.() ?? []).map((s) => s.id));
  const fresh = tm.members.filter((m) => m.status !== "deleted" && !known.has(m.id) && !listed.has(m.id)).map((m) => m.id);
  if (tm.lead && !tm.lead.gone && !known.has(tm.lead.id) && !listed.has(tm.lead.id)) fresh.push(tm.lead.id);
  if (!fresh.length) return;
  for (const id of fresh) listed.add(id);
  (legacy().refreshSessions as (() => Promise<unknown>) | undefined)?.().catch(() => {});
}

if (legacy().on) {
  const notice = typeof document !== "undefined" ? document.getElementById("notice") : null;
  if (notice) {
    const bar = document.createElement("div");
    bar.className = "tm-bar";
    bar.id = "tm-bar";
    bar.hidden = true;
    bar.setAttribute("role", "status");
    notice.before(bar);
    mountComponentNow(bar, TeamBar, { host: bar });
  }
  onState(192, listMembers);
  hook("deleteConfirm", 12, deleteConfirm);
}
