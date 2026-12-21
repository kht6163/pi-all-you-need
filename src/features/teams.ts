/**
 * Agent Teams in the server (Stage 3.3g, D97, src/teams.ts): the session state's field, live status and the deletes. Registered by registerTeamRoutes with src/server.ts sessionRoute / registerState / refreshState.
 *
 * State (/state and the SSE state, order 82, hub):
 * - a lead: {team: {role: "lead", members: [{name, id, status, asked?, askedAt?, model?}]}}
 *   (status working | idle | deleted; asked: the last message it was sent, display-masked, at most 300 characters; model
 *   (Stage 3.4t): {provider, modelId} of a live member whose own model is not the lead's current one, none under a
 *   --model pin; Stage 12.5d, D645, waking: true on an idle member one of its own background tasks will wake, pushed
 *   again when that turns), in start order; absent for a session that never started one.
 * - a member: {team: {role: "member", name, lead: {id, title, gone}, members: [{name, id, status}] (the others, not
 *   deleted)}} (title: the lead's, display-masked; gone: the lead was deleted, the team is over).
 * Pushed again to every session of the team when a member starts, a message is sent (src/agent.ts onTeams), a member is deleted, a person changes a team session's model (src/agent.ts onModelChanged, Stage
 * 3.5u), and when one of them starts or stops working (agent.activity: only for sessions a load has seen, so other
 * sessions' activity costs nothing).
 *
 * (Stage 12.6g, D656) No relay count any more (D97's MAX_RELAYED messages without a person paused a team; a person's
 * message or POST /team {action: "resume"} set it back): no `relay` in the state, no POST on /team.
 * Deleting a member marks it deleted in its lead's record (its name can be used again). Deleting the lead deletes the
 * members that work in its worktree (onSessionDeleted `after`, as a subagent's parent does: a worktree goes with its
 * owner, so none is left shared with nobody owning it; their open streams end with `event: gone`); the others stay, as
 * sessions of their own, their state saying the lead is gone (the tool refuses them), their link marked `ended` (Stage
 * 3.5v, D124: their list rows carry no `link`, so no team mark) — unless the delete asked for them too (Stage 11.2c,
 * D567: POST /delete {members: true}, its trash item's `members`; the browser's confirmation asks by default): then they
 * go as those in its worktree do, `by` the lead (the lead's restore brings them back). A lead back from the trash takes
 * its staying members' `ended` mark away again (their rows back in the team).
 * GET /api/sessions/:id/team (Stage 3.4w, D113) tells the browser's delete confirmation which members go with a lead
 * (`inLeadWorktree`, the same test as the delete) and (Stage 11.2c) which are at work (`busy`); a member's list row
 * carries its link (src/agent.ts linkField).
 */
import { DeletedDoc } from "../deleted-doc.ts";
import { context, getSession, onModelChanged, onSessionDeleted, onSessionRestored, SessionMeta, withSessionLock, type Agent } from "../agent.ts";
import { linkKind } from "../links.ts";
import { errLine, maskAll, maskClip, maskDeep } from "../mask.ts";
import { within } from "../projects.ts";
import { memberStatus, TeamDoc, type TeamMember, type TeamState } from "../teams.ts";
import { busyTouches, deleteLinked } from "./linked.ts";
import type { Json, Log, SessionRouteFn } from "./route.ts";
import type { RefreshStateFn, RegisterStateFn } from "./state.ts";
import { NUM_ID as ID } from "../ids.ts";

export type TeamRouteDeps = {
  log: Log; agent: Agent; sessionRoute: SessionRouteFn; json: Json;
  registerState: RegisterStateFn; refreshState: RefreshStateFn;
  /** src/server.ts closeStreamsOf: a deleted session's open streams end with `event: gone`. */
  closeStreamsOf: (id: string) => void;
};

const MAX_ASKED = 300;

export function registerTeamRoutes({ log, agent, sessionRoute, json, registerState, refreshState, closeStreamsOf }: TeamRouteDeps): { changed: (leadId: string) => void } {
  /** Team sessions a load has seen, by id: their lead's id (a lead maps to itself). */
  const seen = new Map<string, string>();
  const touches = busyTouches(seen);
  const metaOf = (id: unknown): Promise<any> => agent.harness.snapshot(SessionMeta, Number(id) as any, context).catch(() => undefined);
  const teamOf = (id: unknown): Promise<TeamState | undefined> => agent.harness.snapshot(TeamDoc, Number(id) as any, context).catch(() => undefined) as any;
  const alive = (m: any) => !!m?.createdAt && !m.deletedAt;
  const records = (doc: TeamState | undefined) => Object.entries((doc?.members ?? {}) as Record<string, TeamMember>).sort((a, b) => (a[1].startedAt ?? 0) - (b[1].startedAt ?? 0));

  /** Pushes the state of every session of `leadId`'s team (the lead, its live members). */
  const changed = (leadId: string) => {
    void (async () => {
      const lead = String(Number(leadId));
      const ids = [lead];
      for (const [, r] of records(await teamOf(lead))) if (!r.deletedAt) ids.push(String(r.sessionId));
      for (const id of ids) await refreshState(id, "team").catch(() => {});
    })().catch(() => {});
  };
  /** The lead of the team `id` is in (itself for a lead), or undefined. */
  const leadOf = async (id: string): Promise<string | undefined> => {
    const meta = await metaOf(id);
    const link = meta?.parent;
    if (link) return linkKind(link) === "team" && ID.test(String(link.sessionId)) ? String(Number(link.sessionId)) : undefined;
    return records(await teamOf(id)).length ? String(Number(id)) : undefined;
  };
  /**
   * Whether a live member works in its lead's worktree (its folder is the worktree's path, or since Stage 3.8f a folder
   * inside it: a start's cwd): it goes when the lead is deleted. One test for the delete below and for GET /team (Stage
   * 3.4w), so what the confirmation says is what happens.
   */
  const inLeadWorktree = async (leadMeta: any, member: any): Promise<boolean> => {
    // (Stage 12.9b, D662, user decision Q2: D567 partly reversed) a worktree the lead's own commands made (its
    // meta.madeWorktrees, not seen gone) counts as its worktree too: it goes at the lead's finish, its members with it
    const made: any[] = Array.isArray(leadMeta?.madeWorktrees) ? leadMeta.madeWorktrees : [];
    const wts = [leadMeta?.worktree?.path, ...made.filter((x) => x && x.gone === undefined).map((x) => x.path)].filter((p): p is string => typeof p === "string" && !!p);
    if (!wts.length) return false;
    const cwd = (await member.agent(context).catch(() => undefined))?.cwd;
    return typeof cwd === "string" && wts.some((wt) => within(cwd, wt));
  };
  registerState("team", {
    order: 82, hub: true,
    load: async (conv) => {
      const id = String(Number(conv.id));
      const meta = await metaOf(id);
      const link = meta?.parent;
      if (link && linkKind(link) !== "team") return {};
      const leadId = link ? String(Number(link.sessionId)) : id;
      if (link && !ID.test(String(link.sessionId))) return {};
      const lm = link ? await metaOf(leadId) : meta;
      const gone = !alive(lm);
      const doc = gone ? undefined : await teamOf(leadId);
      const recs = records(doc);
      if (!link && !recs.length) return {};
      seen.set(id, leadId);
      // the lead's model now (Stage 3.4t: a member on another one says which; a pin runs every session on the pin)
      const lead: any = link || agent.pinnedRef() ? undefined : (await conv.agent(context).catch(() => undefined))?.model;
      const other = (m: any) => !link && !agent.pinnedRef() && typeof m?.ownModel?.provider === "string" && typeof m.ownModel.modelId === "string" && (m.ownModel.provider !== lead?.provider || m.ownModel.modelId !== lead?.modelId);
      const members = [];
      for (const [name, r] of recs) {
        const m = await metaOf(r.sessionId);
        const deleted = !alive(m) || !!r.deletedAt;
        if (!deleted) seen.set(String(r.sessionId), leadId);
        if (link && (deleted || String(r.sessionId) === id)) continue; // a member sees the others still there
        const status = memberStatus(r, { deleted, busy: !deleted && agent.activity.field(String(r.sessionId)).busy === true });
        members.push({
          name, id: String(r.sessionId), status,
          // (Stage 12.5d, D645) an idle one its own background task will wake: the lead's plan node is still at work
          ...(!link && status === "idle" && agent.bgWaking.of(String(r.sessionId)) ? { waking: true } : {}),
          ...(!link && typeof r.asked === "string" ? { asked: maskClip(r.asked, MAX_ASKED) } : {}),
          ...(!link && r.askedAt ? { askedAt: r.askedAt } : {}),
          ...(!deleted && other(m) ? { model: { provider: maskAll(m.ownModel.provider), modelId: maskAll(m.ownModel.modelId) } } : {}),
        });
      }
      if (!link) return { team: { role: "lead", members, } };
      return { team: { role: "member", name: String(link.name ?? ""), lead: { id: leadId, title: gone ? "" : maskAll(String(lm.title ?? "")), gone }, members } };
    },
  });

  // a team session started or stopped working: every session of its team follows (the lead's cards, the others' lines)
  agent.activity.onChange((e) => {
    for (const lead of touches(e)) changed(lead);
  });
  // (Stage 12.5d, D645) a member's waking turned (its own background task started, ended, was told): the lead follows
  agent.bgWaking.on((id) => {
    const lead = seen.get(String(Number(id)));
    if (lead && lead !== String(Number(id))) changed(lead);
  });

  // a person changed a team session's model (Stage 3.5u, D123): the lead's chips compare its members with its model now,
  // so the team's state is loaded again (a lead's and a member's own change alike); unchanged fields push nothing
  onModelChanged(async (cid) => {
    const id = String(Number(cid));
    const lead = seen.get(id) ?? await leadOf(id);
    if (lead) changed(lead);
  });

  onSessionDeleted(async (cid) => {
    const id = String(Number(cid));
    const link = (await metaOf(id))?.parent;
    if (!link || linkKind(link) !== "team" || !ID.test(String(link.sessionId))) return;
    // a member: marked deleted in its lead's record (its name can be used again)
    seen.delete(id);
    const lead = String(Number(link.sessionId));
    const lconv = await agent.harness.conversation(Number(lead) as any, context).catch(() => undefined);
    await lconv?.commit(async (tx: any) => {
      const doc: TeamState = await tx.doc(TeamDoc, lconv.id);
      const r = Object.hasOwn(doc.members, link.name) ? doc.members[link.name] : undefined;
      if (r && r.sessionId === id) r.deletedAt = Date.now();
    }, context).catch((e: any) => log(`session ${id}: its lead's team record not updated: ${errLine(e)}`));
    changed(lead);
  });
  // (Stage 9.5g1, D449) a member back from the trash: its mark in its lead's record goes, while its name is still its own.
  // (Stage 11.2d, D568) Its lead there too (the orphans' cleanup deleted it `by` the lead, after the lead's delete marked
  // its link ended): the `ended` mark goes, under its own lock (the restore holds none)
  onSessionRestored(async (cid) => {
    const id = String(Number(cid));
    const link = (await metaOf(id))?.parent;
    if (!link || linkKind(link) !== "team" || !ID.test(String(link.sessionId))) return;
    const lead = String(Number(link.sessionId));
    const lconv = await getSession(agent, lead);
    const self = link.ended && lconv && alive(await metaOf(lead)) ? await getSession(agent, id) : undefined;
    if (self) {
      await withSessionLock(id, () => self.commit(async (tx: any) => {
        const m = await tx.doc(SessionMeta, self.id);
        if (m.parent && linkKind(m.parent) === "team" && String(Number(m.parent.sessionId)) === lead) delete m.parent.ended;
      }, context)).catch((e: any) => log(`session ${id}: its link not marked again: ${errLine(e)}`));
    }
    await lconv?.commit(async (tx: any) => {
      const doc: TeamState = await tx.doc(TeamDoc, lconv.id);
      const r = Object.hasOwn(doc.members, link.name) ? doc.members[link.name] : undefined;
      if (r && r.sessionId === id) delete r.deletedAt;
    }, context).catch((e: any) => log(`session ${id}: its lead's team record not updated: ${errLine(e)}`));
    changed(lead);
  });
  // (Stage 11.2c, D567) a lead back from the trash: the members that stayed (not deleted with it) are in its team again —
  // their link's `ended` mark goes, under each one's own lock (the restore holds none; those deleted with it come back
  // after this hook, by their own restore and the hook above)
  onSessionRestored(async (cid) => {
    const id = String(Number(cid));
    if ((await metaOf(id))?.parent) return;
    const recs = records(await teamOf(id));
    if (!recs.length) return;
    for (const [name, r] of recs) {
      if (r.deletedAt) continue;
      const member = await getSession(agent, String(r.sessionId));
      if (!member) continue;
      const back = await withSessionLock(String(member.id), () => member.commit(async (tx: any) => {
        const m = await tx.doc(SessionMeta, member.id);
        if (!m.createdAt || m.deletedAt || !m.parent || linkKind(m.parent) !== "team" || String(Number(m.parent.sessionId)) !== id || !m.parent.ended) return false;
        delete m.parent.ended;
        return true;
      }, context)).catch((e: any) => { log(`session ${r.sessionId} (team member ${name} of restored session ${id}): its link not marked again: ${errLine(e)}`); return false; });
      if (back) await refreshState(String(r.sessionId), "team").catch(() => {});
    }
    changed(id);
  });
  // a lead: the members working in its worktree go with it (after its lock is released: deleteSession takes each
  // member's); the others stay, told their lead is gone — unless its delete asked for them too (Stage 11.2c, D567: its
  // trash item's `members`, so a delete cut short and run again at the next start does the same). A member has no team
  // of its own (its start refuses one, D97) nor subagents; its own `after` hooks take its workflow nodes.
  onSessionDeleted(async (cid) => {
    const id = String(Number(cid));
    const meta = await metaOf(id);
    if (meta?.parent) return;
    const recs = records(await teamOf(id));
    if (!recs.length) return;
    seen.delete(id);
    const all = ((await agent.harness.snapshot(DeletedDoc, context).catch(() => undefined)) as any)?.items?.[id]?.members === true;
    for (const [name, r] of recs) {
      if (r.deletedAt) continue;
      const member = await getSession(agent, String(r.sessionId));
      if (!member) continue;
      if (await inLeadWorktree(meta, member)) {
        await deleteLinked(member, String(r.sessionId), { log, closeStreamsOf, of: `team member ${name} of ${id}`, deleted: `team member ${name} of deleted session ${id}, in its worktree` });
      } else if (all) {
        await deleteLinked(member, String(r.sessionId), { log, closeStreamsOf, of: `team member ${name} of ${id}`, deleted: `team member ${name} of deleted session ${id}, asked` });
      } else {
        // its link is marked ended (Stage 3.5v, D124): its list row loses the team mark (src/agent.ts linkField); the
        // link itself stays (the tool's refusal, leadOf). Written before the refresh, under the member's own lock.
        await withSessionLock(String(member.id), () => member.commit(async (tx: any) => {
          const m = await tx.doc(SessionMeta, member.id);
          if (m.parent && linkKind(m.parent) === "team" && String(Number(m.parent.sessionId)) === id && !m.parent.ended) m.parent.ended = Date.now();
        }, context)).catch((e: any) => log(`session ${r.sessionId} (team member ${name} of deleted session ${id}): its link not marked ended: ${errLine(e)}`));
        await refreshState(String(r.sessionId), "team").catch(() => {});
      }
    }
  }, { after: true });

  // GET (Stage 3.4w, D113: what a
  // lead's delete confirmation says): a lead's live members in start order, each with whether it works in the lead's
  // worktree (deleted with it) -> {role: "lead", members: [{name, id, inWorktree}]}; a member -> {role: "member"}; a
  // session in no team -> {role: null}.
  sessionRoute("team", {}, async ({ req, id }) => {
    if (req.method === "GET") {
      const meta = await metaOf(id);
      if (meta?.parent) return json(200, { role: linkKind(meta.parent) === "team" ? "member" : null });
      const members: { name: string; id: string; inWorktree: boolean; busy?: true }[] = [];
      const recs = records(await teamOf(id));
      for (const [name, r] of recs) {
        if (r.deletedAt) continue;
        const member = await getSession(agent, String(r.sessionId));
        if (!member) continue;
        const busy = agent.activity.field(String(r.sessionId)).busy === true;
        members.push({ name, id: String(r.sessionId), inWorktree: await inLeadWorktree(meta, member), ...(busy ? { busy: true as const } : {}) });
      }
      return json(200, maskDeep(recs.length ? { role: "lead", members } : { role: null }));
    }
  });

  return { changed };
}
