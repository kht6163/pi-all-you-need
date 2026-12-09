/**
 * The same-file note (Stage 10.9h, D544; after pi-pocket (MIT) 0.33 e7157c74, 3157fa17, 4342550b, its "a note when two
 * change one file" part only: piayn's members have no worktree of their own). A team's members work in the lead's
 * checkout (src/teams.ts memberFolder), so two of them, or a member and its lead, can change one file at once. When a
 * session of a team changes a file with edit or write and another session of the same team changed that file in the
 * last hour, the tool's result gets one line that names the other: once for each file and pair (A after B, B after A).
 *
 * - A team: a member (meta.parent.kind "team") belongs to its lead's (parent.sessionId); a session with no parent counts
 *   as a lead, its own id (pi-pocket's `linkedFrom?.id ?? source`: the lead is in it too, and a change it made before it
 *   started a member counts). A subagent, a workflow's node and PiP have none: nothing is recorded, no line.
 * - A file: the path the call names, resolved against the session's cwd (no realpath: one checkout, and an SSH
 *   project's path is not this machine's), so two members in different folders of the checkout match.
 * - Memory only (a restart forgets: at worst one line less), at most SAME_FILE_KEEP changes and as many notes kept,
 *   the oldest dropped first; nothing older than SAME_FILE_MS counts.
 * - The hook is in the team tool's extension (src/teams.ts): with the teams switch off it is not installed, nothing is
 *   recorded. It runs after piayn's masking afterTool (the extension is selected after piayn's, src/agent.ts): the line
 *   is ours (a member's name, a session number, minutes). The tool's description and schema are not touched: only the
 *   result of the call that gets the line changes (a new message's text; no prompt or tool bytes).
 */
import { isAbsolute, normalize, resolve } from "node:path";
import { AgentDoc, hook, ToolTask } from "@earendil-works/pi-durable";

/** How long a change counts (pi-pocket CHANGED_MS). */
export const SAME_FILE_MS = 60 * 60 * 1000;
/** Changes, and notes given, kept in memory (pi-pocket KEEP_CHANGES). */
export const SAME_FILE_KEEP = 2000;

/** Who changed a file: the session and its name in the team (a member's name, or the lead's address). */
export type Changer = { id: string; name: string };

/** Drops the oldest (a map in insertion order, newest last) while over the cap or older than the window. */
function trim<T>(m: Map<string, T>, now: number, at: (v: T) => number): void {
  for (const [k, v] of m) {
    if (m.size <= SAME_FILE_KEEP && now - at(v) <= SAME_FILE_MS) break;
    m.delete(k);
  }
}

/**
 * The record: `changed(team, path, who)` notes that `who` changed `path` in `team` and returns the other session that
 * changed it in the last hour, once for each file and pair; else undefined.
 */
export function sameFileTracker(o: { now?: () => number } = {}) {
  const now = o.now ?? Date.now;
  const changes = new Map<string, Changer & { at: number }>();
  const noted = new Map<string, number>();
  return {
    changed(team: string, path: string, who: Changer): (Changer & { at: number }) | undefined {
      const key = `${team}\0${path}`, t = now(), last = changes.get(key);
      changes.delete(key); // (newest last: trim drops the oldest first)
      changes.set(key, { ...who, at: t });
      trim(changes, t, (v) => v.at);
      trim(noted, t, (v) => v);
      if (!last || last.id === who.id || t - last.at > SAME_FILE_MS) return undefined;
      const pair = `${key}\0${who.id}\0${last.id}`;
      if (noted.has(pair)) return undefined;
      noted.set(pair, t);
      return last;
    },
    /** Its clock (the line's minutes). */
    now,
    /** How many changes and notes are kept (tests). */
    size: () => ({ changes: changes.size, noted: noted.size }),
  };
}
export type SameFileTracker = ReturnType<typeof sameFileTracker>;

/** The line: who else changed the file and how long ago; `toMember`: the session that gets it is a member (it has a lead to tell). */
export function sameFileNote(other: Changer & { at: number }, now: number, lead: string, toMember: boolean): string {
  const ago = Math.max(1, Math.round((now - other.at) / 60_000));
  const who = other.name === lead ? `your lead (session ${other.id})` : `team member "${other.name}" (session ${other.id})`;
  return `\nNote: ${who} also changed this file ${ago} min ago. Agree with it (the team tool, send) before you change more${toMember && other.name !== lead ? ", or tell your lead" : ""}.`;
}

/**
 * The afterTool hook (in the team tool's extension): an edit or a write that did not fail, by a session of a team, is
 * recorded; when the tracker names another session, a text part with the line goes after the result's output.
 */
export function sameFileHook(o: { meta: any; lead: string; tracker: SameFileTracker }) {
  return hook(ToolTask, {
    afterTool: (async (call: any, result: any, api: any, context: any) => {
      if ((call?.name !== "edit" && call?.name !== "write") || result?.isError === true) return undefined;
      // (a result with no output shows its tool's text: a part added here would replace it)
      if (!Array.isArray(result?.output)) return undefined;
      const path = call.arguments?.path;
      if (typeof path !== "string" || !path.trim() || path.includes("\0")) return undefined;
      const id = api?.conversationId;
      const meta: any = await api?.snapshot?.(o.meta, id, context).catch(() => undefined);
      if (!meta || meta.pip || meta.workflow) return undefined;
      if (meta.parent && meta.parent.kind !== "team") return undefined; // (a subagent: outside any team)
      const team = meta.parent ? String(meta.parent.sessionId) : String(id);
      const who: Changer = { id: String(id), name: meta.parent ? String(meta.parent.name) : o.lead };
      let file = path;
      if (!isAbsolute(file)) {
        const cwd = (await api.snapshot(AgentDoc, id, context).catch(() => undefined))?.cwd;
        if (typeof cwd !== "string" || !cwd) return undefined;
        file = resolve(cwd, file);
      }
      const other = o.tracker.changed(team, normalize(file), who);
      if (!other) return undefined;
      return { ...result, output: [...result.output, { type: "text", text: sameFileNote(other, o.tracker.now(), o.lead, !!meta.parent) }] };
    }) as any,
  });
}
