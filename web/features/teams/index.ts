// Teams (Stage 8.6j; was app.d/teams.js, Stage 3.3g, D97; 3.4w, D113; adapted from pi-pocket (MIT)
// web/linked-sessions.js and transcript.js): the team's own parts. The start cards, the area and a member's line under
// the header are web/features/subagents' (linked sessions). Here: the team message item (./Team.tsx TeamMessageRow, a
// log row view since Stage 8.8a; Stage 12.6g, D656: the paused bar #tm-bar and Continue are gone), the sidebar's marks (slot sessionRow 12) and a lead's delete confirmation (hook deleteConfirm 12,
// ./marks.tsx). A member of the open session's team that no list holds brings the list again, once per id (state 192; a deleted id leaves that set: sessionForget 74).
import { hook } from "../../core/hub.ts";
import { page } from "../../core/page-ref.ts";
import { onForget, onState } from "../../core/lifecycle.ts";
import { contribute } from "../../core/slots.ts";
import { pageStores } from "../../core/stores.ts";
import { deleteConfirm, TeamMark } from "./marks.tsx";
import { registerTranscriptView } from "../transcript/views.ts";
import { teamOf } from "../../lib/teams.ts";
import { chunk } from "../../core/chunk.ts";
import { lazyPart } from "../../core/lazy-part.tsx";

type Team = { members: { id: string; status: string }[]; lead?: { id: string; gone?: boolean } | null };

// (Stage 12.1e, W9) the message row is a lazy chunk (Team.tsx), asked for at their first use
const team = () => chunk(import("./Team.tsx"));
const TeamMessageRow = lazyPart(() => team().then((m) => m.TeamMessageRow));
registerTranscriptView("team-message", TeamMessageRow);
contribute("sessionRow", { order: 12, Component: TeamMark, id: "team" });

/**
 * Members are listed like any session, but a member that started and finished at once was never seen working (the
 * sessions event that brings an unknown session's row): a member of the open session's team that no list holds brings
 * the list again, once per id.
 */
const listed = new Set<string>();
export function listMembers(state: unknown): void {
  const tm = pageStores().session.getState().sid ? (teamOf as (s: unknown) => Team | null)(state) : null;
  if (!tm) return;
  const known = new Set(((page.knownSessions() as { id: string }[] | undefined) ?? []).map((s) => s.id));
  const fresh = tm.members.filter((m) => m.status !== "deleted" && !known.has(m.id) && !listed.has(m.id)).map((m) => m.id);
  if (tm.lead && !tm.lead.gone && !known.has(tm.lead.id) && !listed.has(tm.lead.id)) fresh.push(tm.lead.id);
  if (!fresh.length) return;
  for (const id of fresh) listed.add(id);
  page.refreshSessions().catch(() => {});
}

if (page.has("on")) {
  onState(192, listMembers);
  onForget(74, (id: string) => listed.delete(id)); // (Stage 11.6g, RV4 #6)
  hook("deleteConfirm", 12, deleteConfirm);
}
