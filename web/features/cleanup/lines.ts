// What a delete loses with a worktree (Stage 6.0k, D333; React side since Stage 8.2j). A session in its own git worktree
// loses the folder when it is deleted (src/worktrees.ts removeWorktree, forced): its uncommitted changes and the files
// git ignores, env files among them, go with it. The delete confirmation says so before Delete (hook deleteConfirm 6:
// GET /api/sessions/:id/worktree), and a project delete's says it for all its sessions (settings-projects.js
// deleteProject, through bridgeCall: GET /api/cleanup/worktrees?project=). Delete still deletes (the user's decision):
// the lines warn, they do not refuse. A confirmation waits CLEANUP_WAIT_MS for the answer, then opens with a "checking"
// line that the answer redraws (app.js renderConfirm); a look that failed or a part that could not be checked says so.
import { api } from "../../core/api.ts";
import { t } from "../../core/i18n.ts";
import { cleanupSessionLines, cleanupTotalLines, type Line } from "./plan.ts";
import { renderConfirm } from "../frame/confirm.ts";

/** How long a confirmation waits for the worktree's answer before it opens (deleteConfirm's own limit is 1.5 s). */
export const CLEANUP_WAIT_MS = 1200;

/** A look: `r` is undefined until it answers, then its body (false: the error `absent`; null: another failure). */
export type Look = { r: unknown; done: Promise<void> };

/** GET `path` for a confirmation; the open confirmation is drawn again when it answers. */
export function cleanupAsk(path: string, absent?: string): Look {
  const me = { r: undefined } as Look;
  me.done = api(path).then(
    (r) => { me.r = r; },
    (err: unknown) => { me.r = absent && (err as { code?: string })?.code === absent ? false : null; },
  ).then(() => { renderConfirm(); });
  return me;
}
/** The look's answer, or CLEANUP_WAIT_MS, whichever comes first. */
export const cleanupSoon = (me: Look): Promise<unknown> => Promise.race([me.done, new Promise((r) => setTimeout(r, CLEANUP_WAIT_MS))]);
const line = ([cls, key, params]: Line): [string, string] => [cls, t(key, params)];

/**
 * hook deleteConfirm: a session in its own worktree gets four line slots (what goes with the folder; the fourth, Stage
 * 11.9p, the worktrees inside it), each a line or none.
 */
export function cleanupDeleteLines(s: { id: string; worktree?: { branch?: string } } | null, add: (p: Promise<() => [string, string] | null>) => void): void {
  if (!(s && s.worktree && s.worktree.branch)) return;
  const me = cleanupAsk(`/api/sessions/${encodeURIComponent(s.id)}/worktree`, "no_worktree"), soon = cleanupSoon(me);
  for (let i = 0; i < 4; i++) add(soon.then(() => () => { const l = cleanupSessionLines(me.r)[i]; return l ? line(l) : null; }));
}
/** A project delete's look (deleteProject): every session's worktree, added up. */
export const cleanupProjectAsk = (pid: string): Look => cleanupAsk(`/api/cleanup/worktrees?project=${encodeURIComponent(pid)}`);
/** Its lines, drawn again when the answer comes. */
export const cleanupProjectLines = (me: Look): [string, string][] => cleanupTotalLines(me.r).map(line);
