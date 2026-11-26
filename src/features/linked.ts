/**
 * What the feature modules of linked sessions share (Stage 5.5b, review S7): src/features/subagents.ts,
 * src/features/teams.ts and src/features/workflows.ts each had a copy of deleting a deleted parent's (or lead's) linked
 * session, and the first two of which parents a change of the sessions at work touches. No routes of its own.
 */
import { deleteSession, SessionGone } from "../agent.ts";
import { maskAll } from "../mask.ts";
import type { Log } from "./route.ts";

/**
 * Deletes `child` (session `sid`, a linked session of a deleted one; after that one's lock is released: deleteSession
 * takes the child's). One already gone counts as deleted. Logged: `session <sid> (<of>) not deleted: <why>`, or
 * `session <id> deleted (<deleted>)`, after its open streams end.
 */
export async function deleteLinked(child: any, sid: string, o: { log: Log; closeStreamsOf: (id: string) => void; of: string; deleted: string }): Promise<void> {
  try { await deleteSession(child); } catch (e) { if (!(e instanceof SessionGone)) { o.log(`session ${sid} (${o.of}) not deleted: ${maskAll(String((e as any)?.message ?? e)).slice(0, 200)}`); return; } }
  o.closeStreamsOf(String(child.id));
  o.log(`session ${child.id} deleted (${o.deleted})`);
}

/**
 * Which owners a change of the sessions at work touches (agent.activity.onChange): `ownerOf` maps a linked session seen
 * to its parent or lead; an owner is touched when one of its sessions started or stopped working, or ended a run.
 */
export function busyTouches(ownerOf: Map<string, string>): (e: { busy: readonly string[]; ended?: Record<string, unknown> }) => Set<string> {
  let before = new Set<string>();
  return (e) => {
    const busy = new Set(e.busy.filter((id) => ownerOf.has(id)));
    const touched = new Set<string>();
    for (const id of busy) if (!before.has(id)) touched.add(ownerOf.get(id)!);
    for (const id of before) if (!busy.has(id) && ownerOf.has(id)) touched.add(ownerOf.get(id)!);
    for (const id of Object.keys(e.ended ?? {})) if (ownerOf.has(id)) touched.add(ownerOf.get(id)!);
    before = busy;
    return touched;
  };
}
