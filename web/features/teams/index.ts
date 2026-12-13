// Teams (Stage 8.6j; was app.d/teams.js, Stage 3.3g, D97; 3.4w, D113; adapted from pi-pocket (MIT)
// web/linked-sessions.js and transcript.js): the team's own parts. The start cards, the area and a member's line under
// the header are web/features/subagents' (linked sessions). Here: the team message item (./Team.tsx TeamMessageRow, a
// log row view since Stage 8.8a), the paused bar (#tm-bar, made before #notice, drawn by TeamBar), Continue (teamResume, provided for the
// subagents' list), the sidebar's marks (slot sessionRow 12) and a lead's delete confirmation (hook deleteConfirm 12,
// ./marks.tsx). A member of the open session's team that no list holds brings the list again, once per id (state 192; a deleted id leaves that set: sessionForget 74).
import { hook } from "../../core/hub.ts";
import { hostPart } from "../../core/places.tsx";
import { fill } from "../../core/ports.ts";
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

// (Stage 12.1e, W9) the message row, the paused card and Continue are a lazy chunk (Team.tsx), asked for at their first use
const team = () => chunk(import("./Team.tsx"));
const TeamMessageRow = lazyPart(() => team().then((m) => m.TeamMessageRow));
const TeamBar = lazyPart(() => team().then((m) => m.TeamBar));
registerTranscriptView("team-message", TeamMessageRow);
contribute("sessionRow", { order: 12, Component: TeamMark, id: "team" });
fill({ teamResume: (b?: HTMLButtonElement | null) => team().then((m) => m.teamResume(b)) });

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
  // (Stage 8.9f, D438) its own #tm-bar in the frame's #notice-host, before the composer's notice line (order 20)
  hostPart("notice-host", { tag: "div", id: "tm-bar", className: "tm-bar tm-card", hidden: true, role: "status" }, TeamBar, { order: 10 });
  onState(192, listMembers);
  onForget(74, (id: string) => listed.delete(id)); // (Stage 11.6g, RV4 #6)
  hook("deleteConfirm", 12, deleteConfirm);
}
