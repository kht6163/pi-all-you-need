// The deleted sessions' record (Stage 9.5g1, D449; design .wt/notes/9.5/design-purge.md §9): one session-scope document
// `piayn.deleted`, an item per deleted session that is not purged yet. The item is written in the tombstone's commit
// (src/session-meta.ts deleteSessionLocked) and taken out in the restore's (restoreSessionLocked), so there is never a
// tombstone without its item (#34: a delete cut short goes on at the next start from it, src/features/deleted.ts).
// A deleted session is first in the trash (TRASH_DAYS: restorable), then, once its time is up or the user asked for it
// ("delete for good"), finished (`final`): the final hooks, the worktrees its commands made (Stage 12.9b), its worktree
// folder, its uploads; its rows wait for the
// next start (Stage 9.5g2, src/purge.ts). No dependencies on the rest of the server: session-meta.ts imports it.
import { defineDoc } from "@earendil-works/pi-durable";

/** How long a deleted session stays restorable (user decision 2026-12-05). A change applies to the items already there. */
export const TRASH_DAYS = 7;
export const TRASH_MS = TRASH_DAYS * 24 * 60 * 60 * 1000;

/**
 * What a finishing step left: done, kept (a fork or a linked session still reads it: looked at again), or why not
 * (Stage 13.2a: `kept` with it: others of its worktrees are kept, so it is looked at again as one kept; Stage 13.2k:
 * `why`, a worktree step's reason as the trash says it — `left` is git's own words, for the log and this record only).
 */
export type StepEnd = "done" | "kept" | { left: string; tries?: number; kept?: true; why?: LeftWhy };
/**
 * (Stage 13.2k) Why a deleted session's worktree was not removed, all the trash says of it: a session works in it, one
 * inside it has something to lose, its SSH host is not connected, a read failed, its project cannot be used, the removal
 * failed, (Stage 13.3a) it is (or holds) a project's folder.
 */
export type LeftWhy = "in_use" | "nested" | "offline" | "unread" | "no_project" | "failed" | "project";

export type Deleted = {
  /** the tombstone's time: in the trash until at + TRASH_MS */
  at: number;
  projectId?: string;
  /** meta.forkedFrom.sessionId: the chain the uploads (and, Stage 9.5g2, the rows) of an ancestor are kept for */
  forkedFrom?: string;
  /** a copy of meta.worktree (the folder that goes when it is finished; `made`, Stage 11.9t: the branch that may go with it) */
  worktree?: { path: string; branch: string; made?: string; shared?: true };
  /** archived when deleted (its archivedAt): the restore archives it again */
  archived?: number;
  /** deleted by that session's delete (a parent's, a lead's): restored and finished with it */
  by?: string;
  /** meta.parent.sessionId (a subagent, a team member, a workflow node): restored alone only while that one is not deleted */
  link?: string;
  /** (Stage 11.2c, D567) a lead's delete asked to take its members outside its worktree along (src/features/teams.ts
   *  reads it in its `after` hook, a delete cut short too) */
  members?: true;
  /** PiP's session: never in the trash */
  pip?: true;
  /** (Stage 9.5g2) a tombstone of before the trash, filled in once: not restorable */
  old?: true;
  /** what Spend shows for it once its rows are gone (Stage 9.5g2 moves it into piayn.spend's `gone`) */
  spend: GoneSpend;
  /** the delete's own hooks (the default and `after` ones) ended: without it the next start runs them again (#34) */
  stop?: number;
  /** finishing began (its time was up, "delete for good", or a delete that skips the trash): no restore after it */
  final?: number;
  /** the final hooks ended */
  hooks?: number;
  wt?: StepEnd;
  /** (Stage 11.9t, D601) what became of the branches when its worktree went: deleted (no commit of their own), kept and why */
  br?: { gone?: string[]; kept?: { name: string; why: string; unique?: number }[] };
  /** (Stage 12.9b, D662) the worktrees its own commands made (meta.madeWorktrees): all gone or left alone (done),
   *  one a session not deleted still works in (kept: looked at again; Stage 12.9f: not finished), or what stayed and why */
  mw?: StepEnd;
  /** (Stage 12.9b) what became of those worktrees' branches (`made` ones only; as `br`) */
  mbr?: { gone?: string[]; kept?: { name: string; why: string; unique?: number }[] };
  up?: StepEnd;
  /** (Stage 12.1v, D624) its temporary folder (<root>/.piayn/tmp/<id>): tried once, not part of `finished` (a start's
   *  sweep removes what is left: src/session-tmp.ts sweepOrphanTmp) */
  tmp?: StepEnd;
  /** (Stage 9.5g2) its rows: purged, or kept (an ancestor of a live session, busy work) */
  rows?: "purged" | "kept";
};
/**
 * A deleted session's label in Spend once its rows are gone (src/spend.ts ConvInfo): title, project, and how it folds
 * (parent: its hidden link's session, a subagent's; lead + team: a team member's), its link's name, PiP's.
 */
export type GoneSpend = { t: string; p?: string; parent?: string; lead?: string; team?: true; name?: string; pip?: true };
/**
 * `backfilled` (Stage 9.5g2): when the tombstones of before the trash got their items (once). `removed` (Stage 13.3a, D674):
 * the projects taken off the list while deleted sessions were not finished (src/session-meta.ts noteRemoved): their
 * folders stay, as that window said, also where one is a worktree of a session deleted before (src/features/deleted.ts).
 */
export type DeletedState = { v: 1; items: Record<string, Deleted>; backfilled?: number; removed?: { path: string; host?: string; at: number }[] };

export const DeletedDoc = defineDoc<DeletedState>({
  kind: "piayn.deleted",
  version: 1,
  scope: "session",
  initial: () => ({ v: 1, items: {} }),
  checkpointWhen: (_value, _ops, info) => info.deltasSinceBase >= 31,
});

/** A step that will not be tried again by itself (kept is looked at again when a fork or a sharer goes). */
export const stepEnded = (s: StepEnd | undefined, maxTries = 3): boolean => s === "done" || (typeof s === "object" && !s.kept && (s.tries ?? maxTries) >= maxTries);
/** A step that kept something a session uses: looked at again at every finish. */
export const stepKept = (s: StepEnd | undefined): boolean => s === "kept" || (typeof s === "object" && !!s.kept);
/** Whether it has a worktree of its own that goes with it (a linked session's in its parent's is the parent's). */
const ownWorktree = (it: Deleted): boolean => !!it.worktree && !it.worktree.shared;

export type TrashState = "trash" | "purging";
/** The item's state at `now`: in the trash (restorable) or being finished (its time up or asked for). */
export const trashState = (it: Deleted, now: number): TrashState => (it.final !== undefined || it.old || now >= it.at + TRASH_MS ? "purging" : "trash");
/**
 * (Stage 13.2v) Whether deleted session `id` may still be restored while `going` are finished: in the trash, not one of
 * them, and none it was deleted with (`by`) or belongs to (`link`: its restore needs that one) is, all the way up.
 */
export function restorable(items: Record<string, Deleted>, id: string, going: ReadonlySet<string>, now: number): boolean {
  if (!items[id]) return false;
  const up = [id];
  for (let i = 0; i < up.length; i++) {
    const x = up[i]!, it = items[x];
    if (going.has(x) || (it && trashState(it, now) !== "trash")) return false;
    for (const y of [it?.by, it?.link]) if (y !== undefined && !up.includes(y)) up.push(y);
  }
  return true;
}
/** The ids whose finishing is due at `now` (their time is up, or it began and has steps left). */
export function dueOf(items: Record<string, Deleted>, now: number): string[] {
  const out: string[] = [];
  for (const [id, it] of Object.entries(items)) {
    if (it.final === undefined ? now >= it.at + TRASH_MS : !finished(it)) out.push(id);
  }
  return out;
}
/**
 * Every finishing step ended (the uploads' kept counts: what keeps them is looked at again on its own). (Stage 12.9f,
 * D663) A worktree kept (its own, one it made) does not: its rows (and the meta's records of the worktrees it made) stay,
 * and dueOf gives it again at every finish (a start, each hour) until it goes — not lost from view at the next start.
 * (Stage 13.2b) Nor does one whose step is not written (it waited for a read, its host): before, it counted as ended, so
 * the next start took its rows and the records of the worktrees it made with them.
 */
export const finished = (it: Deleted): boolean => it.final !== undefined && it.hooks !== undefined && (it.wt === undefined ? !ownWorktree(it) : stepEnded(it.wt)) && stepEnded(it.mw) && (it.up === "kept" || stepEnded(it.up, 1));

/**
 * (Stage 13.1r, D672) Whether finishing it again may still do something its project's delete must wait for: not begun or
 * cut short (its hooks, a step never reached or waiting for a read), or a removal that failed and is tried again. Not one
 * that ended, was given up or is kept (a session works there); `offline` (its SSH host not ready; Stage 13.3b: its folder not there): only its begin.
 */
export function owes(it: Deleted, offline: boolean): boolean {
  if (it.final === undefined || it.hooks === undefined) return true;
  if (offline) return false;
  const again = (s: StepEnd | undefined) => s === undefined || (typeof s === "object" && (s.tries ?? 3) < 3);
  return again(it.mw) || (ownWorktree(it) && again(it.wt)) || it.up === undefined;
}
/** (Stage 13.2a) Whether a finished one may have left a worktree or uploads on the disk (a step given up, kept or never reached). */
export const mayLeave = (it: Deleted): boolean => it.mw !== "done" || (ownWorktree(it) && it.wt !== "done") || it.up !== "done";

/**
 * A test server's halt in the middle of a delete (PIAYN_DELETE_HALT=<point>, read only with PIAYN_STUB): the process
 * kills itself there, as a crash would, so a test sees the next start go on (#34).
 */
export function haltAt(point: string): void {
  if (process.env.PIAYN_STUB && process.env.PIAYN_DELETE_HALT === point) process.kill(process.pid, "SIGKILL");
}
